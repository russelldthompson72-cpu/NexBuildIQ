param(
  [string]$DataDirectory = "",
  [ValidateRange(1, 65535)][int]$Port = 3000,
  [string]$ExpectedProjectId = "",
  [switch]$KeepTestProject
)
$ErrorActionPreference = "Stop"
$launchLocation = (Get-Location).Path
Set-Location $PSScriptRoot
Import-Module (Join-Path $PSScriptRoot "scripts\windows-local.psm1") -Force -DisableNameChecking
Write-Host "NexBuildIQ Windows verification"
Write-Host "Install folder: $PSScriptRoot"
Write-Host "Node.js: $(& node -p 'process.version')  Git: $(& git --version)"
if ($ExpectedProjectId) {
  if ($ExpectedProjectId -notmatch '^[a-f0-9-]{36}$') { throw "ExpectedProjectId must be a project UUID." }
  Write-Host "`nRead-only search for project $ExpectedProjectId in known data folders:"
  $candidates = @(
    $DataDirectory,
    (Get-NexBuildIQDefaultDataDirectory),
    (Join-Path $PSScriptRoot "data"),
    (Join-Path $launchLocation "data"),
    (Join-Path $env:USERPROFILE "data"),
    (Join-Path (Split-Path -Parent $PSScriptRoot) "data")
  ) | Where-Object { $_ }
  & node (Join-Path $PSScriptRoot "scripts\find-project-data.mjs") $ExpectedProjectId @candidates
  Write-Host ""
}

$entry = Join-Path $PSScriptRoot "artifacts\api-server\dist\index.mjs"
if (-not (Test-Path -LiteralPath $entry -PathType Leaf) -or
    -not (Test-Path -LiteralPath (Join-Path $PSScriptRoot "artifacts\nexbuildiq\dist\public\index.html") -PathType Leaf)) {
  throw "Built application files are missing. Run setup-windows.ps1 first."
}
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { throw "Node.js was not found. Install the required Node.js version and reopen PowerShell." }

Assert-NexBuildIQNotRunning
Assert-NexBuildIQPortAvailable $Port
$resolvedDataDirectory = Resolve-NexBuildIQDataDirectory $DataDirectory $PSScriptRoot
$databaseFile = Join-Path $resolvedDataDirectory "nexbuildiq.sqlite"
$legacyProjectPath = if ($ExpectedProjectId) {
  Join-Path (Join-Path (Join-Path $PSScriptRoot "data") "projects") $ExpectedProjectId
} else { $null }
$base = "http://127.0.0.1:$Port"
$runId = [guid]::NewGuid().ToString("N")
$stdoutPath = Join-Path $env:TEMP "nexbuildiq-verify-$runId.stdout.log"
$stderrPath = Join-Path $env:TEMP "nexbuildiq-verify-$runId.stderr.log"
$oldPort = $env:PORT
$server = $null
$testProjectId = $null
$failure = $null

function Start-NexBuildIQTestServer {
  $arguments = '--enable-source-maps "' + $entry + '" --local --data-dir "' + $resolvedDataDirectory + '"'
  $startOptions = @{
    FilePath = $node.Source; ArgumentList = $arguments; WorkingDirectory = $PSScriptRoot; PassThru = $true
    RedirectStandardOutput = $stdoutPath; RedirectStandardError = $stderrPath
  }
  # Hidden windows exist only on Windows; this keeps the script runnable in Linux CI.
  if (-not $IsLinux -and -not $IsMacOS) { $startOptions.WindowStyle = "Hidden" }
  $process = Start-Process @startOptions
  Write-Host "Started local server PID $($process.Id) on port $Port using:"
  Write-Host "  Data: $resolvedDataDirectory"
  Write-Host "  SQLite: $databaseFile"
  return $process
}

function Stop-NexBuildIQTestServer($Process) {
  if ($Process -and -not $Process.HasExited) {
    # Only the child process launched by this verification script is stopped.
    # The test writes complete SQLite transactions before restarting it.
    Stop-Process -Id $Process.Id -Force -ErrorAction SilentlyContinue
    try { Wait-Process -Id $Process.Id -Timeout 10 -ErrorAction SilentlyContinue } catch {}
  }
}

function Wait-NexBuildIQReady($Process) {
  for ($attempt = 0; $attempt -lt 100; $attempt++) {
    $Process.Refresh()
    if ($Process.HasExited) {
      $stdout = if (Test-Path $stdoutPath) { Get-Content -LiteralPath $stdoutPath -Raw } else { "" }
      $stderr = if (Test-Path $stderrPath) { Get-Content -LiteralPath $stderrPath -Raw } else { "" }
      throw "Local server PID $($Process.Id) exited with code $($Process.ExitCode).`nSTDOUT:`n$stdout`nSTDERR:`n$stderr"
    }
    try {
      $health = Invoke-RestMethod -Uri "$base/api/healthz" -TimeoutSec 2
      if ($health.status -eq "ok") { return }
    } catch {}
    Start-Sleep -Milliseconds 150
  }
  throw "Local server PID $($Process.Id) did not become healthy on port $Port. Review $stdoutPath and $stderrPath."
}

function Invoke-NexBuildIQApi {
  param([string]$Method, [string]$Route, [object]$Body = $null)
  $request = @{ Method = $Method; Uri = "$base/api$Route"; TimeoutSec = 10 }
  if ($null -ne $Body) {
    $request.ContentType = "application/json"
    $request.Body = $Body | ConvertTo-Json -Depth 8 -Compress
  }
  return Invoke-RestMethod @request
}

try {
  $env:PORT = [string]$Port
  $server = Start-NexBuildIQTestServer
  Wait-NexBuildIQReady $server

  $expectedProjectFound = $false
  if ($ExpectedProjectId) {
    try {
      $existingProject = Invoke-NexBuildIQApi "GET" "/projects/$ExpectedProjectId"
      $expectedProjectFound = $true
      Write-Host "Found earlier project in the active data folder: $($existingProject.name) ($ExpectedProjectId)"
    } catch {
      $legacyHint = if ($legacyProjectPath -and (Test-Path -LiteralPath $legacyProjectPath -PathType Container)) {
        " Its project folder exists in the install-local data path: $legacyProjectPath"
      } else { "" }
      Write-Warning "Earlier project $ExpectedProjectId is not in the active data folder '$resolvedDataDirectory'.$legacyHint See the read-only search above. The fresh persistence check continues; nothing was deleted."
    }
  }

  $fixtureName = "Windows persistence check $runId"
  $fixture = Invoke-NexBuildIQApi "POST" "/projects" @{
    name = $fixtureName
    templateId = "blank"
    framework = "html"
  }
  $testProjectId = $fixture.id
  $marker = "nexbuildiq-persistence-$runId"
  [void](Invoke-NexBuildIQApi "PUT" "/projects/$testProjectId/files" @{
    path = "phase1-persistence-check.txt"
    content = $marker
  })
  $initialFiles = Invoke-NexBuildIQApi "GET" "/projects/$testProjectId/files"
  $initialFile = $initialFiles | Where-Object { $_.path -eq "phase1-persistence-check.txt" } | Select-Object -First 1
  if (-not $initialFile -or $initialFile.content -ne $marker) {
    throw "The test project or marker file was not readable before restart."
  }
  Write-Host "Created project $testProjectId and verified its saved marker file."

  Stop-NexBuildIQTestServer $server
  $server = $null
  Start-Sleep -Milliseconds 400
  Assert-NexBuildIQPortAvailable $Port

  $server = Start-NexBuildIQTestServer
  Wait-NexBuildIQReady $server
  $persistedProject = Invoke-NexBuildIQApi "GET" "/projects/$testProjectId"
  $persistedFiles = Invoke-NexBuildIQApi "GET" "/projects/$testProjectId/files"
  $persistedFile = $persistedFiles | Where-Object { $_.path -eq "phase1-persistence-check.txt" } | Select-Object -First 1
  if ($persistedProject.name -ne $fixtureName -or -not $persistedFile -or $persistedFile.content -ne $marker) {
    throw "Project metadata or its saved file changed across restart."
  }
  if ($expectedProjectFound) {
    [void](Invoke-NexBuildIQApi "GET" "/projects/$ExpectedProjectId")
  }
  Write-Host "PASS: the project and saved file survived a Windows server restart using the same database path."

  if (-not $KeepTestProject) {
    [void](Invoke-NexBuildIQApi "DELETE" "/projects/$testProjectId")
    $testProjectId = $null
    Write-Host "Removed only the temporary verification project."
  } else {
    Write-Host "Kept the verification project at $testProjectId."
  }
} catch {
  $failure = $_.Exception.Message
} finally {
  Stop-NexBuildIQTestServer $server
  if ($null -eq $oldPort) { Remove-Item Env:PORT -ErrorAction SilentlyContinue }
  else { $env:PORT = $oldPort }
}

if ($failure) {
  Write-Host "Verification failed. No existing project was deleted."
  Write-Host "Active data: $resolvedDataDirectory"
  Write-Host "SQLite file: $databaseFile"
  if ($testProjectId) { Write-Host "Temporary project retained for inspection: $testProjectId" }
  if (Test-Path $stdoutPath) { Write-Host "`n--- server stdout ---"; Get-Content -LiteralPath $stdoutPath -Tail 60 }
  if (Test-Path $stderrPath) { Write-Host "`n--- server stderr ---"; Get-Content -LiteralPath $stderrPath -Tail 60 }
  throw $failure
}

Write-Host "Windows Phase 1 persistence verification passed."
