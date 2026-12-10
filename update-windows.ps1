# NexBuildIQ one-command Windows updater.
# Downloads the latest platform source from GitHub, verifies it, backs up data,
# rebuilds, runs the Phase 1 check, and rolls back automatically on failure.
param(
  [string]$Repository = "russelldthompson72-cpu/NexBuildIQ",
  [string]$Ref = "main",
  [string]$SourceZip = "",
  [string]$ExpectedProjectId = "",
  [string]$LegacyInstall = "",
  [switch]$SkipVerification
)
# Works in Windows PowerShell 5.1 and PowerShell 7. Source comes from the public
# GitHub repository (free, no sign-in); every file is checked against the
# release manifest before anything is installed. Any download failure stops here.
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$launchLocation = (Get-Location).Path
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}

function Invoke-ChildScript([string[]]$Arguments) {
  # Child output may use stderr; only the exit code decides success.
  $previous = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try { & $powershellExe -NoProfile -ExecutionPolicy Bypass @Arguments 2>&1 | ForEach-Object { "$_" } | Out-Host }
  finally { $ErrorActionPreference = $previous }
  return $LASTEXITCODE
}
function Step([string]$Text) { Write-Host "`n==> $Text" -ForegroundColor Cyan }
$powershellExe = (Get-Process -Id $PID).Path

if ($Repository -notmatch '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$') { throw "Repository must look like owner/name." }
if ($Ref -notmatch '^[A-Za-z0-9_./-]+$') { throw "Ref must be a branch name or commit SHA." }

# ---- Locations: everything is managed under one per-user folder. ----
$base = if ($env:LOCALAPPDATA) { $env:LOCALAPPDATA } elseif ($env:USERPROFILE) { Join-Path $env:USERPROFILE "AppData\Local" } else { throw "Cannot find the per-user application folder (LOCALAPPDATA)." }
$InstallRoot = [System.IO.Path]::GetFullPath((Join-Path $base "NexBuildIQ"))
$appDir = Join-Path $InstallRoot "app"
$dataDir = Join-Path $InstallRoot "data"
$backupRoot = Join-Path $InstallRoot "backups"
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$stagingDir = Join-Path $InstallRoot "update-$stamp"
$previousApp = Join-Path $InstallRoot "app.previous-$stamp"
$logPath = Join-Path $InstallRoot "update-$stamp.log"
New-Item -ItemType Directory -Path $InstallRoot, $backupRoot -Force | Out-Null
# Never run from inside the folder that is about to be replaced.
Set-Location -LiteralPath $InstallRoot
try { Start-Transcript -LiteralPath $logPath -Append | Out-Null } catch {}
Write-Host "NexBuildIQ updater (PowerShell $($PSVersionTable.PSVersion))"
Write-Host "Install folder: $appDir"
Write-Host "Data folder:    $dataDir"
Write-Host "Update source:  $(if ($SourceZip) { $SourceZip } else { "https://github.com/$Repository ($Ref)" })"

# ---- Prerequisites ----
Step "Checking Node.js and Git"
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw "Install Node.js 24.10+ from https://nodejs.org, reopen PowerShell, and rerun." }
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw "Install Git 2.28+ from https://git-scm.com/download/win, reopen PowerShell, and rerun." }
$nodeParts = (& node -p "process.versions.node").Split('.')
if ([int]$nodeParts[0] -lt 24 -or ([int]$nodeParts[0] -eq 24 -and [int]$nodeParts[1] -lt 10)) { throw "NexBuildIQ requires Node.js 24.10 or newer." }
Write-Host "Node.js $(& node -v); $(& git --version)"

# ---- Download, verify and unpack into a staging folder (nothing live changes yet) ----
Step "Downloading the latest NexBuildIQ"
$zipPath = Join-Path $InstallRoot "update-$stamp.zip"
$sourceCommit = ""
if ($SourceZip) {
  Copy-Item -LiteralPath $SourceZip -Destination $zipPath -Force
} else {
  try {
    $headers = @{ Accept = "application/vnd.github+json"; "User-Agent" = "NexBuildIQ-updater" }
    $commit = Invoke-RestMethod -UseBasicParsing -Headers $headers -TimeoutSec 60 -Uri "https://api.github.com/repos/$Repository/commits/$Ref"
    $sourceCommit = [string]$commit.sha
    if ($sourceCommit -notmatch '^[0-9a-f]{40}$') { throw "GitHub did not return a commit for $Ref." }
    Write-Host "Latest commit on ${Ref}: $sourceCommit"
    Invoke-WebRequest -UseBasicParsing -Headers @{ "User-Agent" = "NexBuildIQ-updater" } -TimeoutSec 300 -Uri "https://codeload.github.com/$Repository/zip/$sourceCommit" -OutFile $zipPath
  } catch {
    Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue
    throw "Download failed, so nothing was changed: $($_.Exception.Message)"
  }
}
if (-not (Test-Path -LiteralPath $zipPath) -or (Get-Item -LiteralPath $zipPath).Length -lt 1000) { throw "The downloaded update is missing or too small. Nothing was changed." }
try { Expand-Archive -LiteralPath $zipPath -DestinationPath $stagingDir -Force }
catch { throw "The downloaded update is not a valid ZIP file. Nothing was changed. $($_.Exception.Message)" }
$topFolders = @(Get-ChildItem -LiteralPath $stagingDir -Directory)
if ($topFolders.Count -ne 1) { throw "The update package has an unexpected layout. Nothing was changed." }
$newSource = Join-Path $stagingDir "NexBuildIQ"
if ($topFolders[0].FullName -ne $newSource) { Rename-Item -LiteralPath $topFolders[0].FullName -NewName "NexBuildIQ" }

Step "Verifying every downloaded file"
$manifestPath = Join-Path $newSource "release-manifest.json"
if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) { throw "The update has no release manifest, so it cannot be verified. Nothing was changed." }
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
$expected = @($manifest.files.PSObject.Properties)
if ($expected.Count -lt 50) { throw "The release manifest is incomplete. Nothing was changed." }
foreach ($entry in $expected) {
  if ($entry.Name -match '(^|/)\.\.(/|$)' -or $entry.Name.StartsWith("/")) { throw "The release manifest contains an unsafe path. Nothing was changed." }
  $file = Join-Path $newSource $entry.Name
  if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Verification failed: $($entry.Name) is missing. Nothing was changed." }
  $hash = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($hash -ne [string]$entry.Value) { throw "Verification failed: $($entry.Name) does not match the release manifest. Nothing was changed." }
}
$actualCount = @(Get-ChildItem -LiteralPath $newSource -Recurse -File -Force).Count
if ($actualCount -ne $expected.Count + 1) { throw "Verification failed: the package has $actualCount files but the manifest lists $($expected.Count). Nothing was changed." }
Write-Host "Verified $($expected.Count) files against the release manifest."
foreach ($required in @("start-windows.ps1", "setup-windows.ps1", "verify-windows.ps1", "update-windows.ps1", "scripts\windows-local.psm1", "scripts\validate-local-data.mjs", "scripts\find-project-data.mjs", "artifacts\api-server\package.json")) {
  if (-not (Test-Path -LiteralPath (Join-Path $newSource $required))) { throw "The update package is incomplete (missing $required). Nothing was changed." }
}
$versionFile = Join-Path $newSource "VERSION.json"
$newVersion = if (Test-Path -LiteralPath $versionFile) { Get-Content -LiteralPath $versionFile -Raw | ConvertFrom-Json } else { $null }
if ($newVersion) { Write-Host "Downloaded version: $($newVersion.commit) exported $($newVersion.exportedAt)" }
Import-Module (Join-Path $newSource "scripts\windows-local.psm1") -Force -DisableNameChecking

function Stop-NexBuildIQServers {
  # Stops only NexBuildIQ's own local server (node running api-server\dist\index.mjs
  # with --local). Other programs, even on port 3000, are never stopped.
  $running = @(Get-NexBuildIQServerProcesses)
  foreach ($process in $running) {
    Write-Host "Stopping running NexBuildIQ server: $(Format-NexBuildIQProcess $process.ProcessId)"
    Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
    try { Wait-Process -Id $process.ProcessId -Timeout 15 -ErrorAction SilentlyContinue } catch {}
  }
  if (@(Get-NexBuildIQServerProcesses).Count -gt 0) { throw "A NexBuildIQ server could not be stopped. Close its window and rerun the update." }
  return $running.Count
}

# ---- Stop a running NexBuildIQ (only NexBuildIQ's own server) ----
Step "Making sure NexBuildIQ is stopped"
$stopped = Stop-NexBuildIQServers
if ($stopped -gt 0) { Write-Host "Stopped $stopped NexBuildIQ server(s)." } else { Write-Host "No NexBuildIQ server was running." }

# ---- Find older installs that kept data beside the source ----
function Find-LegacyDataFolders {
  $roots = @($LegacyInstall, $launchLocation, (Join-Path $env:USERPROFILE "Downloads"), (Join-Path $env:USERPROFILE "Desktop"), (Join-Path $env:USERPROFILE "Documents"), $env:USERPROFILE) |
    Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Container) }
  $found = New-Object System.Collections.Generic.List[string]
  # Older builds put data beside whichever folder the server was started from.
  foreach ($direct in @((Join-Path $launchLocation "data"), (Join-Path $env:USERPROFILE "data"))) {
    $full = [System.IO.Path]::GetFullPath($direct)
    if (-not $full.StartsWith($InstallRoot, [System.StringComparison]::OrdinalIgnoreCase) -and (Test-NexBuildIQDataLayout $full) -and -not $found.Contains($full)) { $found.Add($full) }
  }
  foreach ($root in $roots) {
    $scripts = @(Get-Item -LiteralPath (Join-Path $root "start-windows.ps1") -ErrorAction SilentlyContinue)
    if ($root -ne $env:USERPROFILE) {
      $scripts += @(Get-ChildItem -LiteralPath $root -Filter "start-windows.ps1" -Recurse -Depth 4 -File -ErrorAction SilentlyContinue)
    }
    foreach ($script in $scripts) {
      $candidate = Join-Path $script.DirectoryName "data"
      $full = [System.IO.Path]::GetFullPath($candidate)
      if ($full.StartsWith($InstallRoot, [System.StringComparison]::OrdinalIgnoreCase)) { continue }
      if ((Test-NexBuildIQDataLayout $full) -and -not $found.Contains($full)) { $found.Add($full) }
    }
  }
  return $found.ToArray()
}

$hadStableData = Test-NexBuildIQDataLayout $dataDir
$legacyData = ""
Step "Locating existing projects"
$legacyFolders = @(Find-LegacyDataFolders)
$probeId = if ($ExpectedProjectId) { $ExpectedProjectId } else { "00000000-0000-0000-0000-000000000000" }
$searchTargets = @($dataDir) + $legacyFolders
$report = (& node (Join-Path $newSource "scripts\find-project-data.mjs") --json $probeId @searchTargets) | ConvertFrom-Json
foreach ($entry in $report) {
  if (-not $entry.database) { continue }
  $note = if ($ExpectedProjectId -and $entry.projectRow) { "  <- contains $ExpectedProjectId" } else { "" }
  Write-Host "  $($entry.directory): $($entry.projectCount) project(s)$note"
}
if (-not $hadStableData -and $legacyFolders.Count -gt 0) {
  $withProject = @($report | Where-Object { $_.database -and $_.projectRow -and $_.directory -ne $dataDir })
  if ($withProject.Count -gt 0) { $legacyData = $withProject[0].directory }
  else {
    $legacyData = ($legacyFolders | Sort-Object {
      $files = @(Get-ChildItem -LiteralPath $_ -Filter "nexbuildiq.sqlite*" -File -ErrorAction SilentlyContinue)
      ($files | Measure-Object -Property LastWriteTimeUtc -Maximum).Maximum
    } -Descending | Select-Object -First 1)
  }
  Write-Host "Existing projects will be copied (after validation) from: $legacyData"
  if ($legacyFolders.Count -gt 1) { Write-Host "Other older data folders are left untouched and can be imported later with -LegacyInstall." }
} elseif ($hadStableData) {
  Write-Host "Using the existing managed data folder."
} else {
  Write-Host "No existing projects found; a new data folder will be created."
}

# ---- Back up data before anything changes ----
$dataBackup = ""
if ($hadStableData) {
  Step "Backing up projects and databases"
  Invoke-NexBuildIQDataValidation $dataDir
  $dataBackup = Join-Path $backupRoot "data-$stamp"
  New-Item -ItemType Directory -Path $dataBackup | Out-Null
  foreach ($item in Get-ChildItem -LiteralPath $dataDir -Force) { Copy-Item -LiteralPath $item.FullName -Destination $dataBackup -Recurse -Force }
  Invoke-NexBuildIQDataValidation $dataBackup
  Write-Host "Backup: $dataBackup"
}

# ---- Install, build and verify; roll back on any failure ----
$swapped = $false
$migrated = $false
$dataTouched = $false
# Rollback must not depend on files inside the app folder it is replacing.
$rollbackValidator = Join-Path $stagingDir "validate-local-data.mjs"
Copy-Item -LiteralPath (Join-Path $newSource "scripts\validate-local-data.mjs") -Destination $rollbackValidator
try {
  Step "Installing the new version"
  $swapped = $true
  if (Test-Path -LiteralPath $appDir) { Move-Item -LiteralPath $appDir -Destination $previousApp }
  Move-Item -LiteralPath $newSource -Destination $appDir

  Step "Installing dependencies and building (free npm packages; no AI model download)"
  $code = Invoke-ChildScript @("-File", (Join-Path $appDir "setup-windows.ps1"))
  if ($code -ne 0) { throw "Setup or build failed (exit code $code)." }

  Step "Preparing the data folder"
  $dataTouched = $true
  Import-Module (Join-Path $appDir "scripts\windows-local.psm1") -Force -DisableNameChecking
  if ($legacyData -and -not $hadStableData) {
    $migrated = $true
    $resolved = Resolve-NexBuildIQDataDirectory "" $appDir $legacyData
  } else {
    $resolved = Resolve-NexBuildIQDataDirectory "" $appDir
  }
  if (-not $resolved.Equals([System.IO.Path]::GetFullPath($dataDir), [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "The app resolved an unexpected data folder: $resolved"
  }
  Write-Host "Active data folder: $resolved"

  if (-not $SkipVerification) {
    Step "Running Phase 1 verification (create, save, restart, re-read)"
    # Use a free port so another program on 3000 cannot block verification.
    $verifyPort = 3000
    while ($verifyPort -lt 3050 -and @(Get-NexBuildIQPortListeners $verifyPort).Count -gt 0) {
      Write-Host "Port $verifyPort is in use by $((Get-NexBuildIQPortListeners $verifyPort | Select-Object -First 1).Details); trying the next port."
      $verifyPort++
    }
    $verifyArgs = @("-File", (Join-Path $appDir "verify-windows.ps1"), "-DataDirectory", $resolved, "-Port", $verifyPort)
    if ($ExpectedProjectId) { $verifyArgs += @("-ExpectedProjectId", $ExpectedProjectId) }
    $code = Invoke-ChildScript $verifyArgs
    if ($code -ne 0) { throw "Phase 1 verification failed (exit code $code)." }
  }
} catch {
  $reason = $_.Exception.Message
  if (-not $reason) { $reason = ($_ | Out-String).Trim() }
  Write-Host "`nUPDATE FAILED: $reason" -ForegroundColor Red
  Step "Rolling back"
  try {
    if ($swapped) {
      if (Test-Path -LiteralPath $appDir) { Move-Item -LiteralPath $appDir -Destination (Join-Path $InstallRoot "app.failed-$stamp") }
      if (Test-Path -LiteralPath $previousApp) { Move-Item -LiteralPath $previousApp -Destination $appDir; Write-Host "Restored the previous NexBuildIQ version." }
    }
    if ($dataTouched -and $dataBackup -and (Test-Path -LiteralPath $dataBackup)) {
      Move-Item -LiteralPath $dataDir -Destination (Join-Path $InstallRoot "data.failed-update-$stamp")
      New-Item -ItemType Directory -Path $dataDir | Out-Null
      foreach ($item in Get-ChildItem -LiteralPath $dataBackup -Force) { Copy-Item -LiteralPath $item.FullName -Destination $dataDir -Recurse -Force }
      & node $rollbackValidator $dataDir | Out-Host
      if ($LASTEXITCODE -ne 0) { throw "The restored data did not validate. The backup is still at $dataBackup" }
      Write-Host "Restored projects and databases from $dataBackup"
    } elseif (-not $dataTouched) {
      Write-Host "Projects and databases were not changed by this update."
    } elseif ($dataTouched -and $migrated -and (Test-Path -LiteralPath $dataDir)) {
      Move-Item -LiteralPath $dataDir -Destination (Join-Path $InstallRoot "data.failed-update-$stamp")
      Write-Host "Your original projects were never modified and remain at $legacyData"
    }
    $failedApp = Join-Path $InstallRoot "app.failed-$stamp"
    if (Test-Path -LiteralPath $failedApp) { Remove-Item -LiteralPath $failedApp -Recurse -Force -ErrorAction SilentlyContinue }
  } catch {
    Write-Host "Rollback needs attention: $($_.Exception.Message)" -ForegroundColor Yellow
    Write-Host "Data backup: $dataBackup  Previous app: $previousApp"
  }
  Write-Host "Full log: $logPath"
  try { Stop-Transcript | Out-Null } catch {}
  exit 1
} finally {
  Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue
  if (Test-Path -LiteralPath $stagingDir) { Remove-Item -LiteralPath $stagingDir -Recurse -Force -ErrorAction SilentlyContinue }
}

# ---- Success: record version, keep one previous version, prune old backups ----
Step "Finishing"
@{ installedAt = (Get-Date).ToString("o"); commit = $sourceCommit; exportedAt = $newVersion.exportedAt; repository = $Repository; ref = $Ref } |
  ConvertTo-Json | Set-Content -LiteralPath (Join-Path $InstallRoot "installed.json") -Encoding UTF8
Get-ChildItem -LiteralPath $InstallRoot -Directory -Filter "app.previous-*" | Sort-Object Name -Descending | Select-Object -Skip 1 |
  ForEach-Object { Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }
Get-ChildItem -LiteralPath $backupRoot -Directory -Filter "data-*" | Sort-Object Name -Descending | Select-Object -Skip 5 |
  ForEach-Object { Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }
$startCmd = Join-Path $InstallRoot "Start NexBuildIQ.cmd"
$updateCmd = Join-Path $InstallRoot "Update NexBuildIQ.cmd"
Set-Content -LiteralPath $startCmd -Encoding ASCII -Value "@echo off`r`npowershell -NoProfile -ExecutionPolicy Bypass -File `"%~dp0app\start-windows.ps1`" %*"
# The updater replaces app\, so it runs from a temporary copy.
Set-Content -LiteralPath $updateCmd -Encoding ASCII -Value "@echo off`r`ncopy /y `"%~dp0app\update-windows.ps1`" `"%TEMP%\nexbuildiq-update.ps1`" >nul`r`npowershell -NoProfile -ExecutionPolicy Bypass -File `"%TEMP%\nexbuildiq-update.ps1`" %*"
Write-Host "`nUPDATE SUCCEEDED" -ForegroundColor Green
if (-not $SkipVerification) { Write-Host "Windows Phase 1 persistence verification passed." -ForegroundColor Green }
Write-Host "Start NexBuildIQ:   & `"$startCmd`"   then open http://127.0.0.1:3000"
Write-Host "Update next time:   & `"$updateCmd`""
Write-Host "Log: $logPath"
try { Stop-Transcript | Out-Null } catch {}
