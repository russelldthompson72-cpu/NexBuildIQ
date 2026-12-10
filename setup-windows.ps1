$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

Write-Host "NexBuildIQ - local setup"
Write-Host "This installs free open-source packages from npm. No paid API or model is activated."
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Install Node.js 24+ from https://nodejs.org then reopen PowerShell."
}
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  throw "Install Git from https://git-scm.com/download/win then reopen PowerShell."
}
$gitVersion = (& git --version) -replace '[^0-9.]', ''
$gitParts = $gitVersion.Split('.')
if ([int]$gitParts[0] -lt 2 -or ([int]$gitParts[0] -eq 2 -and [int]$gitParts[1] -lt 28)) {
  throw "NexBuildIQ requires Git 2.28 or newer for recoverable project history. Detected Git $gitVersion."
}
$nodeVersion = & node -p "process.versions.node"
$parts = $nodeVersion.Split('.')
$major = [int]$parts[0]
$minor = [int]$parts[1]
if ($major -lt 24 -or ($major -eq 24 -and $minor -lt 10)) { throw "NexBuildIQ requires Node.js 24.10 or newer for the restricted SQLite workspace." }

# Build tools print progress on stderr. With "Stop", PowerShell can treat any
# redirected stderr line as fatal, so the exit code alone decides success.
function Invoke-SetupStep([string]$Failure, [string[]]$Arguments) {
  $previous = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try { & npx --yes pnpm@10.26.1 @Arguments 2>&1 | ForEach-Object { "$_" } | Out-Host }
  finally { $ErrorActionPreference = $previous }
  if ($LASTEXITCODE -ne 0) { throw "$Failure Read the output above." }
}
Invoke-SetupStep "Dependency installation failed." @("install")
Invoke-SetupStep "API build failed." @("--filter", "@workspace/api-server", "run", "build")
Invoke-SetupStep "Frontend build failed." @("--filter", "@workspace/nexbuildiq", "run", "build")

Write-Host ""
Write-Host "Setup finished. No AI model was downloaded."
Write-Host "Run: powershell -ExecutionPolicy Bypass -File .\start-windows.ps1"
