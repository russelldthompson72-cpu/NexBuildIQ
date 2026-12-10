function Get-NexBuildIQDefaultDataDirectory {
  $base = $env:LOCALAPPDATA
  if (-not $base -and $env:USERPROFILE) {
    $base = Join-Path $env:USERPROFILE "AppData\Local"
  }
  if (-not $base) {
    throw "Could not determine the Windows per-user data location. Set LOCALAPPDATA or pass -DataDirectory with an absolute path."
  }
  return [System.IO.Path]::GetFullPath((Join-Path (Join-Path $base "NexBuildIQ") "data"))
}

function Test-NexBuildIQDataLayout([string]$Path) {
  return (Test-Path -LiteralPath (Join-Path $Path "nexbuildiq.sqlite") -PathType Leaf) -and
    (Test-Path -LiteralPath (Join-Path $Path "projects") -PathType Container)
}

function Invoke-NexBuildIQDataValidation([string]$Path, [string]$InstallRoot = "") {
  # The validator ships beside this module, so older installs without it can still be migrated.
  $validator = Join-Path $PSScriptRoot "validate-local-data.mjs"
  if (-not (Test-Path -LiteralPath $validator -PathType Leaf)) {
    throw "Cannot validate NexBuildIQ data because the validator is missing: $validator"
  }
  # Send validator text to the console, never into this pipeline: callers use
  # Resolve-NexBuildIQDataDirectory's return value as the data path.
  & node $validator $Path | Out-Host
  if ($LASTEXITCODE -ne 0) {
    throw "NexBuildIQ data validation failed at '$Path'. The original data was not changed."
  }
}

function Resolve-NexBuildIQDataDirectory(
  [string]$DataDirectory = "",
  [string]$InstallRoot,
  [string]$LegacyDataDirectory = ""
) {
  if ($DataDirectory) {
    if (-not [System.IO.Path]::IsPathRooted($DataDirectory)) {
      throw "DataDirectory must be an existing absolute path."
    }
    if (-not (Test-Path -LiteralPath $DataDirectory -PathType Container)) {
      throw "DataDirectory does not exist. Create it first, or omit the option to use the stable per-user data folder."
    }
    return [System.IO.Path]::GetFullPath($DataDirectory)
  }

  $target = Get-NexBuildIQDefaultDataDirectory
  $legacy = if ($LegacyDataDirectory) { [System.IO.Path]::GetFullPath($LegacyDataDirectory) }
    else { [System.IO.Path]::GetFullPath((Join-Path $InstallRoot "data")) }
  if ($target.Equals($legacy, [System.StringComparison]::OrdinalIgnoreCase)) {
    New-Item -ItemType Directory -Path (Join-Path $target "projects") -Force | Out-Null
    return $target
  }

  if (Test-Path -LiteralPath $target -PathType Container) {
    if (Test-NexBuildIQDataLayout $target) {
      if ((Test-NexBuildIQDataLayout $legacy)) {
        Write-Warning "An older install-local data folder also exists and was left untouched: $legacy. The active data folder is: $target"
      }
      return $target
    }

    $targetContents = @(Get-ChildItem -LiteralPath $target -Force -ErrorAction Stop)
    if ($targetContents.Count -gt 0) {
      throw "The stable data folder exists but is incomplete: $target. Nothing was overwritten. Inspect or restore this folder before starting."
    }

    if (-not (Test-NexBuildIQDataLayout $legacy)) {
      New-Item -ItemType Directory -Path (Join-Path $target "projects") -Force | Out-Null
      return $target
    }
  }

  if (Test-NexBuildIQDataLayout $legacy) {
    Write-Host "Found existing install-local data. Validating it before copying; the source folder will be retained."
    Invoke-NexBuildIQDataValidation $legacy $InstallRoot
    $parent = Split-Path -Parent $target
    New-Item -ItemType Directory -Path $parent -Force | Out-Null
    $staging = "$target.migration-$([guid]::NewGuid().ToString('N'))"
    try {
      New-Item -ItemType Directory -Path $staging | Out-Null
      foreach ($item in Get-ChildItem -LiteralPath $legacy -Force) {
        Copy-Item -LiteralPath $item.FullName -Destination $staging -Recurse -Force
      }
      Invoke-NexBuildIQDataValidation $staging $InstallRoot
      if (Test-Path -LiteralPath $target) {
        $remaining = @(Get-ChildItem -LiteralPath $target -Force -ErrorAction Stop)
        if ($remaining.Count -gt 0) {
          throw "The stable data folder changed during migration. Both source and target were preserved."
        }
        Remove-Item -LiteralPath $target
      }
      Move-Item -LiteralPath $staging -Destination $target
      Write-Host "Copied existing data to the stable per-user location: $target"
      Write-Host "The original data remains untouched at: $legacy"
    } catch {
      if (Test-Path -LiteralPath $staging) {
        Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue
      }
      throw "Could not safely migrate the existing data. The original remains at '$legacy'. $($_.Exception.Message)"
    }
    return $target
  }

  New-Item -ItemType Directory -Path (Join-Path $target "projects") -Force | Out-Null
  return $target
}

function Get-NexBuildIQServerProcesses {
  $processes = @(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction Stop |
    Where-Object {
      $_.CommandLine -match '(?i)api-server[\\/]+dist[\\/]+index\.mjs' -and
      $_.CommandLine -match '(?i)(^|\s)--local(\s|$)'
    })
  return $processes
}

function Format-NexBuildIQProcess([uint32]$Id) {
  $process = Get-CimInstance Win32_Process -Filter "ProcessId = $Id" -ErrorAction SilentlyContinue
  if (-not $process) { return "PID $Id (process details unavailable)" }
  $commandLine = $process.CommandLine
  if ($commandLine -and $commandLine.Length -gt 400) {
    $commandLine = $commandLine.Substring(0, 400) + "..."
  }
  return "PID $Id ($($process.Name)); command: $commandLine"
}

function Assert-NexBuildIQNotRunning {
  $running = @(Get-NexBuildIQServerProcesses)
  if ($running.Count -gt 0) {
    $details = ($running | ForEach-Object { Format-NexBuildIQProcess $_.ProcessId }) -join "`n"
    throw "A NexBuildIQ local server is already running:`n$details`nStop that instance with Ctrl+C in its server window before starting another. No process was terminated."
  }
}

function Get-NexBuildIQPortListeners([int]$Port) {
  $connections = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
  $owners = @($connections | Select-Object -ExpandProperty OwningProcess -Unique)
  return @($owners | ForEach-Object {
    $ownerId = [uint32]$_
    [pscustomobject]@{
      ProcessId = $ownerId
      LocalAddresses = (($connections | Where-Object { $_.OwningProcess -eq $ownerId } | Select-Object -ExpandProperty LocalAddress -Unique) -join ", ")
      Details = Format-NexBuildIQProcess $ownerId
    }
  })
}

function Assert-NexBuildIQPortAvailable([int]$Port) {
  $owners = @(Get-NexBuildIQPortListeners $Port)
  if ($owners.Count -eq 0) { return }
  $details = ($owners | ForEach-Object { "$($_.Details); listening on $($_.LocalAddresses)" }) -join "`n"
  throw "Port $Port is already in use:`n$details`nStop the listed process or choose another port with -Port (for example, -Port 3001). NexBuildIQ did not stop it."
}

function Assert-NexBuildIQStopped {
  $running = @(Get-NexBuildIQServerProcesses)
  if ($running.Count -gt 0) {
    $details = ($running | ForEach-Object { Format-NexBuildIQProcess $_.ProcessId }) -join "`n"
    throw "Stop NexBuildIQ before copying or restoring data:`n$details"
  }
}

Export-ModuleMember -Function Get-NexBuildIQDefaultDataDirectory, Test-NexBuildIQDataLayout, Invoke-NexBuildIQDataValidation, Resolve-NexBuildIQDataDirectory, Get-NexBuildIQServerProcesses, Format-NexBuildIQProcess, Assert-NexBuildIQNotRunning, Get-NexBuildIQPortListeners, Assert-NexBuildIQPortAvailable, Assert-NexBuildIQStopped
