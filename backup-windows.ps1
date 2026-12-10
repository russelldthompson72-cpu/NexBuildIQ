param(
  [string]$DataDirectory = "",
  [string]$BackupParent = (Join-Path $PSScriptRoot "backups")
)
$ErrorActionPreference = "Stop"
Import-Module (Join-Path $PSScriptRoot "scripts\windows-local.psm1") -Force -DisableNameChecking

$source = [System.IO.Path]::GetFullPath((Resolve-NexBuildIQDataDirectory $DataDirectory $PSScriptRoot))
$destinationRoot = [System.IO.Path]::GetFullPath($BackupParent)
if (-not (Test-Path -LiteralPath $source -PathType Container)) {
  throw "Data directory does not exist: $source"
}
$sourcePrefix = $source.TrimEnd([char[]]@('\', '/'))
if (-not $sourcePrefix) { $sourcePrefix = [System.IO.Path]::GetPathRoot($source) }
$destinationPrefix = $destinationRoot.TrimEnd([char[]]@('\', '/'))
if ($source.Equals([System.IO.Path]::GetPathRoot($source), [System.StringComparison]::OrdinalIgnoreCase)) {
  throw "Choose the NexBuildIQ data folder itself, not a drive root."
}
if ($destinationPrefix.Equals($sourcePrefix, [System.StringComparison]::OrdinalIgnoreCase) -or
    $destinationPrefix.StartsWith($sourcePrefix + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw "Backup destination cannot be inside the data directory."
}
function Assert-ValidData([string]$Path) {
  & node (Join-Path $PSScriptRoot "scripts\validate-local-data.mjs") $Path
  if ($LASTEXITCODE -ne 0) { throw "The data folder did not pass its SQLite and project-history checks." }
}
Assert-NexBuildIQStopped
Assert-ValidData $source
New-Item -ItemType Directory -Path $destinationRoot -Force | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss-fff"
$destination = Join-Path $destinationRoot "data-$stamp"
New-Item -ItemType Directory -Path $destination | Out-Null
try {
  foreach ($item in Get-ChildItem -LiteralPath $source -Force) {
    Copy-Item -LiteralPath $item.FullName -Destination $destination -Recurse -Force
  }
  Assert-NexBuildIQStopped
  Assert-ValidData $destination
} catch {
  Remove-Item -LiteralPath $destination -Recurse -Force -ErrorAction SilentlyContinue
  throw "Backup failed validation. The incomplete copy was removed. $($_.Exception.Message)"
}
Write-Host "Backup copied to: $destination"
Write-Host "SQLite integrity and project Git folders were checked. Keep a copy on a separate drive."
