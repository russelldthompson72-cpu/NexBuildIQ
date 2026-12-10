param(
  [string]$DataDirectory = "",
  [string]$OllamaEndpoint = "",
  [ValidateRange(1, 65535)][int]$Port = 3000
)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
Import-Module (Join-Path $PSScriptRoot "scripts\windows-local.psm1") -Force -DisableNameChecking
if (-not (Test-Path "artifacts/api-server/dist/index.mjs") -or -not (Test-Path "artifacts/nexbuildiq/dist/public/index.html")) {
  throw "Run setup-windows.ps1 first."
}
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  throw "Git was not found. Install Git for Windows, reopen PowerShell, then run setup-windows.ps1."
}
$gitVersion = (& git --version) -replace '[^0-9.]', ''
$gitParts = $gitVersion.Split('.')
if ($LASTEXITCODE -ne 0 -or [int]$gitParts[0] -lt 2 -or ([int]$gitParts[0] -eq 2 -and [int]$gitParts[1] -lt 28)) {
  throw "NexBuildIQ requires Git 2.28 or newer. Detected Git $gitVersion."
}
$nodeVersion = & node -p "process.versions.node"
$parts = $nodeVersion.Split('.')
$major = [int]$parts[0]
$minor = [int]$parts[1]
if ($major -lt 24 -or ($major -eq 24 -and $minor -lt 10)) { throw "NexBuildIQ requires Node.js 24.10 or newer." }
Assert-NexBuildIQNotRunning
Assert-NexBuildIQPortAvailable $Port
$resolvedDataDirectory = Resolve-NexBuildIQDataDirectory $DataDirectory $PSScriptRoot
Write-Host "NexBuildIQ: http://127.0.0.1:$Port"
Write-Host "Data directory: $resolvedDataDirectory"
Write-Host "SQLite database: $(Join-Path $resolvedDataDirectory 'nexbuildiq.sqlite')"
Write-Host "Local access only. Press Ctrl+C to stop before copying the data folder for backup."
# Prevent an inherited PORT from changing the selected local URL.
$previousPort = $env:PORT
$env:PORT = [string]$Port
$launchArguments = @("--enable-source-maps", "artifacts/api-server/dist/index.mjs", "--local")
if ($resolvedDataDirectory) { $launchArguments += @("--data-dir", $resolvedDataDirectory) }
if ($OllamaEndpoint) { $launchArguments += @("--ollama-endpoint", $OllamaEndpoint) }
try {
  & node @launchArguments
  if ($LASTEXITCODE -ne 0) {
    Write-Error "NexBuildIQ exited with code $LASTEXITCODE. Startup diagnostics above include the selected data folder and listener details."
  }
} finally {
  if ($null -eq $previousPort) { Remove-Item Env:PORT -ErrorAction SilentlyContinue }
  else { $env:PORT = $previousPort }
}
