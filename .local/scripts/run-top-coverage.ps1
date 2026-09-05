<#
.SYNOPSIS
  Launch the strict MAL-top benchmark and its live verification windows.

.DESCRIPTION
  The visible JOB process runs a checked-in worker. The launcher passes a small,
  validated JSON config instead of generating PowerShell source in the result
  directory. CERT and NOW show the strict verifier's progress when enabled.

.EXAMPLE
  powershell -NoProfile -File .\.local\scripts\run-top-coverage.ps1

.EXAMPLE
  powershell -NoProfile -File .\.local\scripts\run-top-coverage.ps1 -Limit 500 -Name mal-top-500

.EXAMPLE
  powershell -NoProfile -File .\.local\scripts\run-top-coverage.ps1 -ExportOnly

.NOTES
  Re-running the same command resumes exporter and probe checkpoints. To take a genuinely
  fresh MAL snapshot, use a new -Name (or archive/remove the old run directory while no
  benchmark process owns it). -ResetProbes deliberately keeps the source export.
#>
[CmdletBinding()]
param(
  [int]$Limit = 1000,
  [string]$Name = '',
  [int]$RefreshSec = 4,
  [int]$StatsEvery = 50,
  [int]$WaitForUpstreamMin = 240,
  [string]$AniListTokenFile = '',
  [switch]$ResetProbes,
  [switch]$ExportOnly,
  [switch]$NoProgressWindow
)

$ErrorActionPreference = 'Stop'
$utf8NoBom = [System.Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = $utf8NoBom
[Console]::OutputEncoding = $utf8NoBom
$OutputEncoding = $utf8NoBom
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..') -ErrorAction Stop).Path
Set-Location $root

if (-not $PSBoundParameters.ContainsKey('Name')) { $Name = "mal-top-$Limit" }
if ($Limit -lt 1) { throw '-Limit must be a positive integer.' }
if ($RefreshSec -lt 1) { throw '-RefreshSec must be a positive integer.' }
if ($StatsEvery -lt 1) { throw '-StatsEvery must be a positive integer.' }
if ($WaitForUpstreamMin -lt 1) { throw '-WaitForUpstreamMin must be a positive integer.' }

function Assert-SafeRunName([string]$RunName) {
  if ([string]::IsNullOrWhiteSpace($RunName) -or $RunName.Length -gt 80 -or
      $RunName -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]*$' -or $RunName.Contains('..') -or
      $RunName.EndsWith('.') -or
      $RunName -match '^(?i:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)') {
    throw "Invalid -Name '$RunName'. Use a portable 1-80 character slug without '..'."
  }
}
Assert-SafeRunName $Name

# Exported source data is later reused by the certifying runner, so every launcher mode must
# bind it to one committed implementation. Use the exporter selftest for dirty-tree smoke tests.
$gitHead = (& git rev-parse HEAD 2>$null).Trim()
if ($LASTEXITCODE -ne 0 -or -not $gitHead) {
  throw 'Benchmark launch requires a Git worktree with a resolvable HEAD.'
}
$gitDirty = @(& git status --porcelain=v1 2>$null)
if ($gitDirty.Count -gt 0) {
  throw 'Benchmark launch refused: commit or stash changes so the report has one source revision.'
}

$downloadsDir = Join-Path $root '.local\downloads'
New-Item -ItemType Directory -Force -Path $downloadsDir | Out-Null
$prog = Join-Path $downloadsDir $Name
New-Item -ItemType Directory -Force -Path $prog | Out-Null
$prog = (Resolve-Path -LiteralPath $prog -ErrorAction Stop).Path
$lib = Join-Path $prog 'library-all.json'
$log = Join-Path $prog 'probe-all.log'
$exportLog = Join-Path $prog 'export.log'
$runnerToken = [guid]::NewGuid().ToString('N')
$launcherLockPath = Join-Path $prog 'benchmark-launch.lock'
$launcherLockToken = [guid]::NewGuid().ToString('N')
$launcherLockHandedOff = $false
$launcherJobStoppedForFailedStartup = $false

function Acquire-LauncherLock {
  $payload = [ordered]@{
    version = 'benchmark-launch-lock-v1'
    token = $launcherLockToken
    pid = $PID
    progressDir = $prog
    startedAt = (Get-Date).ToUniversalTime().ToString('o')
    owner = 'launcher_parent'
    resetRequested = [bool]$ResetProbes.IsPresent
  }
  $stream = $null
  for ($attempt = 0; $attempt -lt 2; $attempt++) {
    try {
      $stream = [IO.File]::Open(
        $launcherLockPath,
        [IO.FileMode]::CreateNew,
        [IO.FileAccess]::Write,
        [IO.FileShare]::None
      )
      break
    } catch [IO.IOException] {
      if ($attempt -eq 0) {
        $recoveryScript = "import { recoverStaleBenchmarkLaunchLock as recover } from './.local/scripts/strict-benchmark-lock.mjs'; console.log(JSON.stringify(recover(process.argv[1])))"
        $recoveryOutput = @(& node --input-type=module -e $recoveryScript $prog 2>&1)
        $recoveryExit = $LASTEXITCODE
        if ($recoveryExit -eq 0 -and $recoveryOutput.Count -gt 0) {
          try {
            $recovery = [string]$recoveryOutput[$recoveryOutput.Count - 1] | ConvertFrom-Json -ErrorAction Stop
            if ($recovery.status -in @('recovered', 'absent')) { continue }
            $recoveryDetail = [string]$recovery.reason
          } catch {
            $recoveryDetail = 'lock recovery returned unreadable output'
          }
        } else {
          $recoveryDetail = "lock recovery helper failed (exit $recoveryExit)"
        }
      }
      if (-not $recoveryDetail) {
        $recoveryDetail = 'lock owner is live, malformed, mismatched, or unverifiable'
      }
      throw "Benchmark launch refused: benchmark-launch.lock already exists at $launcherLockPath. ($recoveryDetail)"
    }
  }
  if (-not $stream) {
    throw "Benchmark launch refused: could not acquire $launcherLockPath."
  }
  try {
    $bytes = [Text.Encoding]::UTF8.GetBytes(($payload | ConvertTo-Json -Compress))
    $stream.Write($bytes, 0, $bytes.Length)
    $stream.Flush($true)
  } catch {
    $stream.Dispose()
    try { Remove-Item -LiteralPath $launcherLockPath -Force -ErrorAction SilentlyContinue } catch { }
    throw
  } finally {
    $stream.Dispose()
  }
}

function Release-LauncherLock([switch]$AllowJobOwner) {
  try {
    if (-not (Test-Path -LiteralPath $launcherLockPath)) { return }
    $current = Get-Content -LiteralPath $launcherLockPath -Raw -ErrorAction Stop |
      ConvertFrom-Json -ErrorAction Stop
    $allowedOwner = $current.owner -eq 'launcher_parent' -or
      ($AllowJobOwner -and $current.owner -eq 'benchmark_job')
    if ($current.token -eq $launcherLockToken -and $allowedOwner) {
      Remove-Item -LiteralPath $launcherLockPath -Force -ErrorAction Stop
    }
  } catch {
    # Do not erase an unreadable or replaced lock.
  }
}

function Write-AtomicJson([string]$Path, [object]$Value) {
  $temporaryPath = "$Path.$PID.$([guid]::NewGuid().ToString('N')).tmp"
  $backupPath = "$Path.$PID.$([guid]::NewGuid().ToString('N')).bak"
  try {
    $json = $Value | ConvertTo-Json -Depth 5 -Compress
    [IO.File]::WriteAllText($temporaryPath, $json, [Text.UTF8Encoding]::new($false))
    if (Test-Path -LiteralPath $Path) {
      [IO.File]::Replace($temporaryPath, $Path, $backupPath, $true)
      try { [IO.File]::Delete($backupPath) } catch { }
    } else {
      [IO.File]::Move($temporaryPath, $Path)
    }
  } catch {
    try { Remove-Item -LiteralPath $temporaryPath -Force -ErrorAction SilentlyContinue } catch { }
    throw
  }
}

function Test-ExactNativeArgument(
  [string]$CommandLine,
  [string]$ArgumentName,
  [string]$ArgumentValue
) {
  if ([string]::IsNullOrWhiteSpace($CommandLine) -or
      [string]::IsNullOrWhiteSpace($ArgumentValue)) {
    return $false
  }
  $namePattern = if ($ArgumentName) {
    [regex]::Escape($ArgumentName) + '(?:\s+|:)'
  } else { '' }
  $valuePattern = [regex]::Escape($ArgumentValue)
  return [regex]::IsMatch(
    $CommandLine,
    "(?i)(?:^|\s)$namePattern(?:`"$valuePattern`"|$valuePattern)(?=\s|$)"
  )
}

function Stop-PriorAuditMonitors([string]$ProgressDir, [object[]]$MonitorSpecs) {
  $expectedDir = (Resolve-Path -LiteralPath $ProgressDir -ErrorAction Stop).Path
  $boundMonitorKind = {
    param([object]$NativeProcess)
    $processName = [string]$NativeProcess.Name
    $commandLine = [string]$NativeProcess.CommandLine
    foreach ($spec in $MonitorSpecs) {
      if ($processName -in @('powershell.exe', 'pwsh.exe') -and
          (Test-ExactNativeArgument $commandLine '-File' $spec.PowerShellScript) -and
          (Test-ExactNativeArgument $commandLine '-Dir' $expectedDir)) { return 'shell' }
      if ($processName -eq 'node.exe' -and
          (Test-ExactNativeArgument $commandLine '' $spec.NodeScript) -and
          (Test-ExactNativeArgument $commandLine '--dir' $expectedDir)) { return 'node' }
    }
    return $null
  }
  $candidates = @(Get-CimInstance Win32_Process `
    -Filter "Name = 'powershell.exe' OR Name = 'pwsh.exe' OR Name = 'node.exe'" `
    -ErrorAction Stop)
  $matches = @(
    foreach ($candidate in $candidates) {
      $kind = & $boundMonitorKind $candidate
      if ($kind) {
        [pscustomobject]@{ ProcessId = [int]$candidate.ProcessId; Kind = $kind }
      }
    }
  )
  # Stop the exact Node dashboards first. Their waiting PowerShell hosts normally exit too;
  # any host still alive is revalidated and stopped below. JOB/exporter processes cannot
  # match either monitor script pair and are never selected.
  $orderedMatches = @($matches | Sort-Object @{ Expression = { if ($_.Kind -eq 'node') { 0 } else { 1 } } }, ProcessId)
  $stopped = @()
  foreach ($match in $orderedMatches) {
    try {
      # Re-read the command line immediately before Stop-Process so a recycled PID cannot
      # turn a stale enumeration result into an unrelated process termination.
      $current = Get-CimInstance Win32_Process -Filter "ProcessId = $($match.ProcessId)" -ErrorAction Stop
      if (-not $current -or
          (& $boundMonitorKind $current) -ne $match.Kind) {
        continue
      }
      Stop-Process -Id $match.ProcessId -Force -ErrorAction Stop
      $stopped += $match.ProcessId
    } catch {
      # A monitor may exit after its Node child is stopped. A failure never broadens the match.
    }
  }
  if ($stopped.Count -gt 0) {
    try { Wait-Process -Id $stopped -Timeout 5 -ErrorAction SilentlyContinue } catch { }
    Write-Host "Stopped $($stopped.Count) prior CERT/NOW monitor process(es) bound to this run." -ForegroundColor Yellow
  }
}

function Find-LiveStatsWatcher([string]$ProgressDir) {
  $statePath = Join-Path $ProgressDir 'stats-watch-state.json'
  $lockPath = Join-Path $ProgressDir 'stats-watch.lock'
  if (-not (Test-Path -LiteralPath $statePath) -or -not (Test-Path -LiteralPath $lockPath)) {
    return $null
  }
  try {
    $state = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json -ErrorAction Stop
    $lock = Get-Content -LiteralPath $lockPath -Raw | ConvertFrom-Json -ErrorAction Stop
    $expectedDir = (Resolve-Path -LiteralPath $ProgressDir -ErrorAction Stop).Path
    $expectedScript = (Resolve-Path -LiteralPath (Join-Path $root '.local\scripts\stats-watch.mjs') -ErrorAction Stop).Path
    $expectedHash = (Get-FileHash -LiteralPath $expectedScript -Algorithm SHA256 -ErrorAction Stop).Hash.ToLowerInvariant()
    $stateDir = (Resolve-Path -LiteralPath ([string]$state.progressDir) -ErrorAction Stop).Path
    $lockDir = (Resolve-Path -LiteralPath ([string]$lock.progressDir) -ErrorAction Stop).Path
    $watchPid = [int]$state.pid
    if ($state.version -ne 'stats-watch-state-v2' -or $lock.version -ne 'stats-watch-state-v2' -or
        [string]$state.scriptSha256 -ne $expectedHash -or
        [string]$lock.scriptSha256 -ne $expectedHash -or
        $watchPid -le 0 -or $watchPid -ne [int]$lock.pid -or
        $stateDir -ne $expectedDir -or $lockDir -ne $expectedDir -or
        [int]$state.checkpointEvery -ne $StatsEvery -or [int]$state.intervalSec -ne 10 -or
        $state.status -notin @('starting', 'running', 'waiting_for_library', 'waiting_for_fresh_run', 'degraded')) {
      return $null
    }
    $heartbeat = [DateTimeOffset]::Parse([string]$state.heartbeatAt).ToUniversalTime()
    $maxAgeSeconds = [Math]::Max(30, ([int]$state.intervalSec * 3))
    if (([DateTimeOffset]::UtcNow - $heartbeat).TotalSeconds -gt $maxAgeSeconds) { return $null }
    $watch = Get-Process -Id $watchPid -ErrorAction Stop
    if ($watch.ProcessName -ne 'node') { return $null }
    $nativeProcess = Get-CimInstance Win32_Process -Filter "ProcessId = $watchPid" -ErrorAction Stop
    $commandLine = [string]$nativeProcess.CommandLine
    if ($commandLine.IndexOf($expectedScript, [StringComparison]::OrdinalIgnoreCase) -lt 0 -or
        $commandLine.IndexOf($expectedDir, [StringComparison]::OrdinalIgnoreCase) -lt 0) {
      return $null
    }
    return $watch
  } catch {
    return $null
  }
}

function Stop-IncompatibleStatsWatcher([string]$ProgressDir) {
  $statePath = Join-Path $ProgressDir 'stats-watch-state.json'
  $lockPath = Join-Path $ProgressDir 'stats-watch.lock'
  if (-not (Test-Path -LiteralPath $statePath) -or -not (Test-Path -LiteralPath $lockPath)) { return }
  try {
    $state = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json -ErrorAction Stop
    $lock = Get-Content -LiteralPath $lockPath -Raw | ConvertFrom-Json -ErrorAction Stop
    $watchPid = [int]$state.pid
    if ($watchPid -le 0 -or $watchPid -ne [int]$lock.pid) { return }
    $expectedDir = (Resolve-Path -LiteralPath $ProgressDir -ErrorAction Stop).Path
    $stateDir = (Resolve-Path -LiteralPath ([string]$state.progressDir) -ErrorAction Stop).Path
    $lockDir = (Resolve-Path -LiteralPath ([string]$lock.progressDir) -ErrorAction Stop).Path
    if ($stateDir -ne $expectedDir -or $lockDir -ne $expectedDir) { return }
    $expectedScript = (Resolve-Path -LiteralPath (Join-Path $root '.local\scripts\stats-watch.mjs') -ErrorAction Stop).Path
    $watch = Get-Process -Id $watchPid -ErrorAction Stop
    $nativeProcess = Get-CimInstance Win32_Process -Filter "ProcessId = $watchPid" -ErrorAction Stop
    $commandLine = [string]$nativeProcess.CommandLine
    if ($watch.ProcessName -ne 'node' -or
        $commandLine.IndexOf($expectedScript, [StringComparison]::OrdinalIgnoreCase) -lt 0 -or
        $commandLine.IndexOf($expectedDir, [StringComparison]::OrdinalIgnoreCase) -lt 0) { return }
    Write-Host "Replacing incompatible or stale stats watcher PID $watchPid..." -ForegroundColor Yellow
    Stop-Process -Id $watchPid -Force -ErrorAction Stop
    try { Wait-Process -Id $watchPid -Timeout 5 -ErrorAction SilentlyContinue } catch { }
  } catch {
    # Never stop a process without matching state, lock, command, and run directory.
  }
}

function Start-StrictStatsWatcher([string]$ProgressDir) {
  $existing = Find-LiveStatsWatcher $ProgressDir
  if ($existing) {
    # Watcher startup samples the current launch/reset lease. Restart this exact,
    # fully-validated process on every launch so failed prior attempts cannot leave it
    # waiting on an obsolete manifest transition.
    Write-Host "Restarting stats watcher PID $($existing.Id) for this launch..." -ForegroundColor Yellow
    Stop-Process -Id $existing.Id -Force -ErrorAction Stop
    try { Wait-Process -Id $existing.Id -Timeout 5 -ErrorAction SilentlyContinue } catch { }
  }
  Stop-IncompatibleStatsWatcher $ProgressDir
  $nodeExe = (Get-Command node -ErrorAction Stop).Source
  $watchScript = Join-Path $root '.local\scripts\stats-watch.mjs'
  $watchArgs = "`"$watchScript`" --dir `"$ProgressDir`" --every $StatsEvery --interval 10"
  $watch = Start-Process -FilePath $nodeExe -ArgumentList $watchArgs -WorkingDirectory $root `
    -WindowStyle Hidden -PassThru
  $statePath = Join-Path $ProgressDir 'stats-watch-state.json'
  $expectedDir = (Resolve-Path -LiteralPath $ProgressDir).Path
  $deadline = (Get-Date).AddSeconds(15)
  while ((Get-Date) -lt $deadline) {
    $watch.Refresh()
    if ($watch.HasExited) {
      throw "Stats watcher exited before becoming ready (exit $($watch.ExitCode)). See $(Join-Path $ProgressDir 'stats-watch.log')."
    }
    if (Test-Path -LiteralPath $statePath) {
      try {
        $state = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json -ErrorAction Stop
        $stateDir = (Resolve-Path -LiteralPath ([string]$state.progressDir) -ErrorAction Stop).Path
        $scriptHash = (Get-FileHash -LiteralPath $watchScript -Algorithm SHA256 -ErrorAction Stop).Hash.ToLowerInvariant()
        if ($state.version -eq 'stats-watch-state-v2' -and $state.scriptSha256 -eq $scriptHash -and
            $state.pid -eq $watch.Id -and $stateDir -eq $expectedDir -and
            [int]$state.checkpointEvery -eq $StatsEvery -and [int]$state.intervalSec -eq 10 -and
            $state.status -in @('starting', 'running', 'waiting_for_library', 'waiting_for_fresh_run')) {
          return $watch
        }
      } catch { }
    }
    Start-Sleep -Milliseconds 150
  }
  if (-not $watch.HasExited) { Stop-Process -Id $watch.Id -Force -ErrorAction SilentlyContinue }
  throw "Stats watcher did not bind to $expectedDir within 15 seconds."
}

function Wait-ForStrictRunner([Diagnostics.Process]$Runner, [string]$ProgressDir, [string]$Token) {
  $statePath = Join-Path $ProgressDir 'benchmark-runner-state.json'
  $expectedDir = (Resolve-Path -LiteralPath $ProgressDir).Path
  $deadline = (Get-Date).AddSeconds(15)
  while ((Get-Date) -lt $deadline) {
    if (Test-Path -LiteralPath $statePath) {
      try {
        $state = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json -ErrorAction Stop
        $stateDir = (Resolve-Path -LiteralPath ([string]$state.progressDir) -ErrorAction Stop).Path
        if ($state.version -eq 'benchmark-runner-state-v1' -and
            $state.launchToken -eq $Token -and [int]$state.pid -eq $Runner.Id -and
            $stateDir -eq $expectedDir -and
            $state.status -in @('starting', 'running', 'completed', 'failed')) {
          return $state
        }
      } catch { }
    }
    $Runner.Refresh()
    if ($Runner.HasExited) {
      throw "Benchmark runner exited before publishing a matching state (exit $($Runner.ExitCode))."
    }
    Start-Sleep -Milliseconds 150
  }
  throw "Benchmark runner did not bind to $expectedDir within 15 seconds."
}

Acquire-LauncherLock
try {
  $tokenFileForJob = ''
  if ($AniListTokenFile) {
    $tokenFileForJob = (Resolve-Path -LiteralPath $AniListTokenFile -ErrorAction Stop).Path
  }
  $workerFile = (Resolve-Path -LiteralPath (Join-Path $root '.local\scripts\run-top-coverage-worker.ps1') -ErrorAction Stop).Path
  $workerHash = (Get-FileHash -LiteralPath $workerFile -Algorithm SHA256 -ErrorAction Stop).Hash.ToLowerInvariant()
  $launchConfigPath = Join-Path $prog 'benchmark-launch-config.json'
  $launchConfig = [ordered]@{
    version = 'benchmark-worker-config-v2'
    root = $root
    progressDir = $prog
    name = $Name
    limit = $Limit
    waitForUpstreamMin = $WaitForUpstreamMin
    tokenFile = $tokenFileForJob
    resetProbes = [bool]$ResetProbes.IsPresent
    exportOnly = [bool]$ExportOnly.IsPresent
    runnerToken = $runnerToken
    launcherLockToken = $launcherLockToken
    parentPid = $PID
    workerSha256 = $workerHash
  }
  Write-AtomicJson $launchConfigPath $launchConfig

  $watchProcess = $null
  $watchStartedHere = $false
  $jobProcess = $null
  try {
    if (-not $NoProgressWindow) {
      Write-Host 'Starting stats watcher bound to this run...' -ForegroundColor Cyan
      $watchProcess = Start-StrictStatsWatcher $prog
      $watchStartedHere = $true
      Write-Host "Stats watcher started (PID $($watchProcess.Id))." -ForegroundColor Green
    }

    Write-Host 'Launching strict probe in a visible JOB window...' -ForegroundColor Cyan
    $jobArguments = @(
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$workerFile`"",
      '-Config', "`"$launchConfigPath`""
    )
    $jobProcess = Start-Process -FilePath 'powershell.exe' -WindowStyle Normal `
      -WorkingDirectory $root -PassThru -ArgumentList $jobArguments
    $runnerState = Wait-ForStrictRunner $jobProcess $prog $runnerToken
    if ($runnerState.status -eq 'failed') {
      throw "Benchmark runner failed during startup (phase $($runnerState.phase), exit $($runnerState.exitCode))."
    }
    $launcherLockHandedOff = $true
  } catch {
    if ($jobProcess -and -not $jobProcess.HasExited) {
      Stop-Process -Id $jobProcess.Id -Force -ErrorAction SilentlyContinue
      try { Wait-Process -Id $jobProcess.Id -Timeout 5 -ErrorAction SilentlyContinue } catch { }
    }
    if ($jobProcess) {
      try {
        $jobProcess.Refresh()
        $launcherJobStoppedForFailedStartup = $jobProcess.HasExited
      } catch { }
    }
    if ($watchStartedHere -and $watchProcess -and -not $watchProcess.HasExited) {
      Stop-Process -Id $watchProcess.Id -Force -ErrorAction SilentlyContinue
    }
    throw
  }

  if ($runnerState.status -eq 'completed') {
    Write-Host "Runner completed before the readiness poll (PID $($jobProcess.Id))." -ForegroundColor Green
  } else {
    Write-Host "Runner ready (PID $($jobProcess.Id))." -ForegroundColor Green
  }

  if (-not $NoProgressWindow) {
    Write-Host 'Launching certification window...' -ForegroundColor Cyan
    $progressScript = (Resolve-Path -LiteralPath (Join-Path $root '.local\scripts\audit-progress.ps1') -ErrorAction Stop).Path
    $nowScript = (Resolve-Path -LiteralPath (Join-Path $root '.local\scripts\audit-now.ps1') -ErrorAction Stop).Path
    $monitorSpecs = @(
      [pscustomobject]@{
        PowerShellScript = $progressScript
        NodeScript = (Resolve-Path -LiteralPath (Join-Path $root '.local\scripts\audit-cert.mjs') -ErrorAction Stop).Path
      },
      [pscustomobject]@{
        PowerShellScript = $nowScript
        NodeScript = (Resolve-Path -LiteralPath (Join-Path $root '.local\scripts\audit-now.mjs') -ErrorAction Stop).Path
      }
    )
    Stop-PriorAuditMonitors $prog $monitorSpecs
    $progressArguments = @(
      '-NoProfile', '-NoExit', '-ExecutionPolicy', 'Bypass',
      '-File', "`"$progressScript`"",
      '-Dir', "`"$prog`"", '-RefreshSec', $RefreshSec
    )
    Start-Process powershell -WindowStyle Normal -WorkingDirectory $root `
      -ArgumentList $progressArguments | Out-Null

    Write-Host 'Launching quiet now window...' -ForegroundColor Cyan
    $nowArguments = @(
      '-NoProfile', '-NoExit', '-ExecutionPolicy', 'Bypass',
      '-File', "`"$nowScript`"",
      '-Dir', "`"$prog`"", '-RefreshSec', 2
    )
    Start-Process powershell -WindowStyle Normal -WorkingDirectory $root `
      -ArgumentList $nowArguments | Out-Null
  }

  Write-Host ''
  Write-Host "Job dir : $prog" -ForegroundColor Green
  Write-Host "Log     : $log" -ForegroundColor Green
  Write-Host "Export  : $exportLog" -ForegroundColor Green
  Write-Host "Library : $lib" -ForegroundColor Green
  Write-Host ("Stats   : {0} (certified percent; every {1} entries)" -f (Join-Path $prog 'stats.jsonl'), $StatsEvery) -ForegroundColor Green
  Write-Host ("Verify  : {0}" -f (Join-Path $prog 'benchmark-verification-report.json')) -ForegroundColor Green
  Write-Host ''
  Write-Host "The JOB retries transient exports for up to $WaitForUpstreamMin minutes." -ForegroundColor DarkGray
  Write-Host 'Only the final verifier report may support an accuracy claim.' -ForegroundColor DarkGray
  if (-not $NoProgressWindow) {
    Write-Host 'Visible windows: JOB (export/probe), CERT (gates), NOW (latest proof).' -ForegroundColor DarkGray
  }
} finally {
  if (-not $launcherLockHandedOff) {
    if ($launcherJobStoppedForFailedStartup) {
      Release-LauncherLock -AllowJobOwner
    } else {
      Release-LauncherLock
    }
  }
}
