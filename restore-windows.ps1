param(
  [Parameter(Mandatory = $true)][string]$BackupDirectory,
  [string]$DataDirectory = ""
)
$ErrorActionPreference = "Stop"
Import-Module (Join-Path $PSScriptRoot "scripts\windows-local.psm1") -Force -DisableNameChecking

$backup = [System.IO.Path]::GetFullPath($BackupDirectory)
$target = [System.IO.Path]::GetFullPath((Resolve-NexBuildIQDataDirectory $DataDirectory $PSScriptRoot))
if (-not (Test-Path -LiteralPath $backup -PathType Container)) { throw "Backup folder does not exist: $backup" }
if ($target.Equals([System.IO.Path]::GetPathRoot($target), [System.StringComparison]::OrdinalIgnoreCase)) {
  throw "Choose the NexBuildIQ data folder itself, not a drive root."
}
$backupData = $backup
if (-not (Test-Path -LiteralPath (Join-Path $backupData "nexbuildiq.sqlite") -PathType Leaf)) {
  $candidates = @(Get-ChildItem -LiteralPath $backup -Directory -Force |
    Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName "nexbuildiq.sqlite") -PathType Leaf })
  if ($candidates.Count -eq 1) { $backupData = $candidates[0].FullName }
}
$backupPrefix = $backupData.TrimEnd([char[]]@('\', '/'))
$targetPrefix = $target.TrimEnd([char[]]@('\', '/'))
if ($backupPrefix.Equals($targetPrefix, [System.StringComparison]::OrdinalIgnoreCase) -or
    $backupPrefix.StartsWith($targetPrefix + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase) -or
    $targetPrefix.StartsWith($backupPrefix + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw "Backup and live data folders must be separate and cannot contain one another."
}
if (-not (Test-Path -LiteralPath (Join-Path $backupData "nexbuildiq.sqlite") -PathType Leaf)) {
  throw "Choose a NexBuildIQ data backup folder that contains nexbuildiq.sqlite."
}
Assert-NexBuildIQStopped
& node (Join-Path $PSScriptRoot "scripts\validate-local-data.mjs") $backupData
if ($LASTEXITCODE -ne 0) { throw "The selected backup failed SQLite and project-history validation. The live data was not changed." }
$parent = Split-Path -Parent $target
New-Item -ItemType Directory -Path $parent -Force | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss-fff"
$old = "$target.before-restore-$stamp-$([guid]::NewGuid().ToString('N').Substring(0, 8))"
$hadPreviousData = Test-Path -LiteralPath $target
if ($hadPreviousData) {
  Assert-NexBuildIQStopped
}
if ($hadPreviousData) { Move-Item -LiteralPath $target -Destination $old }
try {
  New-Item -ItemType Directory -Path $target | Out-Null
  foreach ($item in Get-ChildItem -LiteralPath $backupData -Force) {
    Copy-Item -LiteralPath $item.FullName -Destination $target -Recurse -Force
  }
  Assert-NexBuildIQStopped
  & node (Join-Path $PSScriptRoot "scripts\validate-local-data.mjs") $target
  if ($LASTEXITCODE -ne 0) { throw "The restored data failed SQLite and project-history validation." }
} catch {
  if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force }
  if ($hadPreviousData -and (Test-Path -LiteralPath $old)) { Move-Item -LiteralPath $old -Destination $target }
  if ($hadPreviousData) {
    throw "Restore failed. The previous live data directory was put back. $($_.Exception.Message)"
  }
  throw "Restore failed. The incomplete copy was removed; no previous data folder existed. $($_.Exception.Message)"
}
Write-Host "Restored data from: $backup"
if ($hadPreviousData -and (Test-Path -LiteralPath $old)) { Write-Host "Previous live data preserved at: $old" }
