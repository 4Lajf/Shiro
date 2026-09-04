<#
.SYNOPSIS
  Probe an existing MAL-top corpus against its frozen library, skipping the export step.

.DESCRIPTION
  `run-top-coverage.ps1` always re-runs `export-mal-top.mjs` unless it finds probes *and* a
  manifest already in the directory, which a genuinely fresh run never has. That export maps
  10,000 MAL ids through AniList in 200 batches and holds the whole mapping in memory: a
  single `AniList GraphQL failed: 502` throws the batch loop, the launcher's retry starts the
  mapping again from batch 1, and none of the earlier batches are kept. Observed on
  2026-09-02 — a 502 at batch 130 discarded 6,353 mapped ids and began again.

  When the library is already on disk and trusted, that whole phase buys nothing. This script
  runs the probe directly against it. Reusing the *same* library file also keeps the run
  comparable to the archived one: the manifest records `library.sha256`, so an identical file
  means identical scope and the two runs can be diffed entry for entry.

  Use `run-top-coverage.ps1` when the library must actually be built. Use this one to restart
  probing over a library that already exists.

.EXAMPLE
  powershell -NoProfile -File .\.local\scripts\run-top-coverage-frozen.ps1
#>
[CmdletBinding()]
param(
  [string]$Name = 'mal-top-10000',
  [int]$RefreshSec = 4,
  [int]$StatsEvery = 50,
  # Discard any existing probes and start the corpus over. Off by default: without it the
  # audit resumes, which is what you want after an interruption and emphatically not what you
  # want when the ledger shape has changed underneath the old rows.
  [switch]$Reset,
  [switch]$NoProgressWindow
)

$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
Set-Location $root

# $Name is embedded into the child PowerShell program and used as a directory component.  Keep
# it a simple portable slug so it cannot escape the benchmark directory or terminate a quoted
# literal in the generated job script.
function Assert-SafeRunName([string]$RunName) {
  if ([string]::IsNullOrWhiteSpace($RunName) -or $RunName.Length -gt 80 -or
      $RunName -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]*$' -or $RunName.Contains('..') -or
      $RunName.EndsWith('.') -or $RunName -match '^(?i:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)') {
    throw "Invalid -Name '$RunName'. Use a 1-80 character slug beginning with a letter or digit; only letters, digits, '.', '_' and '-' are allowed; '..', trailing dots, and Windows device names are not allowed."
  }
}
Assert-SafeRunName $Name

# Never attach a new measurement to the shared development checkout. The audit records and
# continuously verifies this exact source fingerprint, but refusing before the child process
# starts makes the reason actionable instead of discovering it hours into a top-1000 run.
$gitHead = (& git rev-parse HEAD 2>$null).Trim()
if ($LASTEXITCODE -ne 0 -or -not $gitHead) {
  throw 'Benchmark launch requires a Git worktree with a resolvable HEAD.'
}
$gitDirty = @(& git status --porcelain=v1 2>$null)
if ($gitDirty.Count -gt 0) {
  throw 'Benchmark launch refused: working tree is dirty. Commit/stash changes and run from a clean pinned worktree so the report has one source revision.'
}

$prog = Join-Path $root ".local\downloads\$Name"
$lib = Join-Path $prog 'library-all.json'
$log = Join-Path $prog 'probe-all.log'
$runnerStatePath = Join-Path $prog 'benchmark-runner-state.json'
$runnerToken = [guid]::NewGuid().ToString('N')
$resetRequestedLiteral = if ($Reset.IsPresent) { '$true' } else { '$false' }
$launcherLockPath = Join-Path $prog 'benchmark-launch.lock'
$launcherLockToken = [guid]::NewGuid().ToString('N')
$launcherLockPathLiteral = $launcherLockPath.Replace("'", "''")
$launcherLockHandedOff = $false
$launcherJobStoppedForFailedStartup = $false

if (-not (Test-Path -LiteralPath $lib)) {
  throw "No frozen library at $lib. Build one with run-top-coverage.ps1 first."
}

# The strict Node lock begins only once the child starts probing. Hold a distinct, atomic
# launcher lock from the parent preflight through the child hand-off so two same-name frozen
# launches cannot race a reset, overwrite runner state, or attach competing watchers.
function Acquire-LauncherLock {
  $payload = [ordered]@{
    version = 'benchmark-launch-lock-v1'
    token = $launcherLockToken
    pid = $PID
    progressDir = $prog
    startedAt = (Get-Date).ToUniversalTime().ToString('o')
    owner = 'launcher_parent'
    resetRequested = [bool]$Reset.IsPresent
  }
  try {
    $stream = [System.IO.File]::Open(
      $launcherLockPath,
      [System.IO.FileMode]::CreateNew,
      [System.IO.FileAccess]::Write,
      [System.IO.FileShare]::None
    )
  } catch [System.IO.IOException] {
    $detail = 'unreadable lock'
    try { $detail = (Get-Content -LiteralPath $launcherLockPath -Raw -ErrorAction Stop).Trim() } catch { }
    throw "Frozen benchmark launch refused: benchmark-launch.lock already exists at $launcherLockPath. Inspect that owner or use a different -Name; no benchmark state was changed. ($detail)"
  }
  try {
    $bytes = [Text.Encoding]::UTF8.GetBytes(($payload | ConvertTo-Json -Compress))
    $stream.Write($bytes, 0, $bytes.Length)
    $stream.Flush($true)
  } finally {
    $stream.Dispose()
  }
}

function Release-LauncherLock([switch]$AllowJobOwner) {
  try {
    if (-not (Test-Path -LiteralPath $launcherLockPath)) { return }
    $current = Get-Content -LiteralPath $launcherLockPath -Raw | ConvertFrom-Json -ErrorAction Stop
    if ($current.token -eq $launcherLockToken -and
      ($current.owner -eq 'launcher_parent' -or $AllowJobOwner)) {
      Remove-Item -LiteralPath $launcherLockPath -Force -ErrorAction Stop
    }
  } catch {
    # Do not erase an unreadable or replaced lock: the next launch must fail closed and show it.
  }
}

# Do not let this launcher get far enough to start a child beside an active strict runner.
# The node-side lock intentionally requires an explicit human decision for stale locks too.
if (Test-Path -LiteralPath (Join-Path $prog 'benchmark-run.lock')) {
  throw "Cannot launch '$Name' while benchmark-run.lock exists in $prog. Inspect/resolve that lock before starting or resuming a corpus."
}
Acquire-LauncherLock

try {

# This is intentionally before the -Reset branch and before the watcher starts. A legacy
# library must never get the chance to archive a resumable probe set and only then be rejected
# by the strict runner for missing source facts.
function Get-CertifiedLibraryInfo([string]$LibraryPath) {
  $lines = @(& node --import './scripts/shiru-node-hooks.mjs' --experimental-default-type=module `
    './.local/scripts/library-search-audit.mjs' --library $LibraryPath --validate-certified-library --require-mal-universe 2>&1)
  $exit = $LASTEXITCODE
  foreach ($line in $lines) { Write-Host "$line" }
  if ($exit -ne 0) {
    throw "Frozen library failed certified-schema preflight (exit $exit). Re-export it; no benchmark state was changed."
  }
  try {
    $info = ([string]$lines[$lines.Count - 1] | ConvertFrom-Json -ErrorAction Stop)
  } catch {
    throw "Frozen library validator returned no readable summary; no benchmark state was changed. $_"
  }
  if ([int]$info.entries -le 0) { throw 'Frozen library has no certified entries; no benchmark state was changed.' }
  return $info
}

$libraryInfo = Get-CertifiedLibraryInfo $lib
$certifiedEntryCount = [int]$libraryInfo.entries
if ($null -ne $libraryInfo.malRows) {
  Write-Host ("MAL source universe: {0} rows | certified AniList targets: {1} | unmapped/excluded: {2}" -f `
    $libraryInfo.malRows, $certifiedEntryCount, $libraryInfo.unmappedMalIds) -ForegroundColor Cyan
} else {
  Write-Host ("Certified AniList targets: {0}" -f $certifiedEntryCount) -ForegroundColor Cyan
}

$existingProbes = @(Get-ChildItem -LiteralPath $prog -File -Filter 'probe-*.json' -EA SilentlyContinue | Where-Object { $_.Name -match '^probe-\d+\.json$' }).Count
$manifestPath = Join-Path $prog 'benchmark-manifest.json'
if ($existingProbes -gt 0 -and -not $Reset -and -not (Test-Path -LiteralPath $manifestPath)) {
  throw 'Existing probes have no immutable run manifest. Refusing to mix them with this run; choose a new -Name or rerun with -Reset.'
}

$libHash = (Get-FileHash -LiteralPath $lib -Algorithm SHA256).Hash.ToLower()
$resetFlag = if ($Reset) { "`$probeArgs += '--reset'" } else { '' }

# Baked in as literals: a child window does not inherit this scope.
$jobScript = @"
`$ErrorActionPreference = 'Continue'
Set-Location '$root'
`$host.UI.RawUI.WindowTitle = 'Shiru coverage JOB — $Name (frozen library)'
`$runnerStatePath = '$runnerStatePath'
`$runnerStartedAt = (Get-Date).ToUniversalTime().ToString('o')
`$launcherLockPath = '$launcherLockPathLiteral'
`$launcherLockToken = '$launcherLockToken'
function Take-LauncherLock {
  if (-not (Test-Path -LiteralPath `$launcherLockPath)) {
    throw "Benchmark launch lock disappeared before JOB startup: `$launcherLockPath"
  }
  try {
    `$current = Get-Content -LiteralPath `$launcherLockPath -Raw | ConvertFrom-Json -ErrorAction Stop
  } catch {
    throw "Benchmark launch lock is unreadable: `$launcherLockPath"
  }
  if (`$current.token -ne `$launcherLockToken -or `$current.owner -ne 'launcher_parent') {
    throw "Benchmark launch lock is not owned by this parent: `$launcherLockPath"
  }
  `$next = [ordered]@{
    version = 'benchmark-launch-lock-v1'
    token = `$launcherLockToken
    pid = `$PID
    progressDir = '$prog'
    startedAt = `$current.startedAt
    owner = 'benchmark_job'
    resetRequested = $resetRequestedLiteral
  }
  `$tmp = "`$launcherLockPath.`$PID.tmp"
  `$backup = "`$launcherLockPath.`$PID.bak"
  try {
    Set-Content -LiteralPath `$tmp -Value (`$next | ConvertTo-Json -Compress) -Encoding UTF8 -ErrorAction Stop
    # File.Replace keeps a valid lock pathname throughout the ownership transfer. Do not fall
    # back to remove/move: a missing pathname would let a competing parent CreateNew a lock.
    # Windows requires a non-empty backup pathname. It is only an atomic-replace byproduct,
    # never a second lock owner, and is removed after the destination has been replaced.
    try { if (Test-Path -LiteralPath `$backup) { [System.IO.File]::Delete(`$backup) } } catch {}
    [System.IO.File]::Replace(`$tmp, `$launcherLockPath, `$backup, `$true)
    try { if (Test-Path -LiteralPath `$backup) { [System.IO.File]::Delete(`$backup) } } catch {}
  } catch {
    try { Remove-Item -LiteralPath `$tmp -Force -ErrorAction SilentlyContinue } catch {}
    throw "Benchmark JOB could not take launch lock: `$(`$_.Exception.Message)"
  }
}
function Release-LauncherLock {
  try {
    if (-not (Test-Path -LiteralPath `$launcherLockPath)) { return }
    `$current = Get-Content -LiteralPath `$launcherLockPath -Raw | ConvertFrom-Json -ErrorAction Stop
    if (`$current.token -eq `$launcherLockToken -and `$current.owner -eq 'benchmark_job') {
      Remove-Item -LiteralPath `$launcherLockPath -Force -ErrorAction Stop
    }
  } catch { }
}
function Write-RunnerState([string]`$Status, [string]`$Phase, [int]`$ExitCode = -1) {
  `$state = [ordered]@{
    version = 'benchmark-runner-state-v1'
    status = `$Status
    phase = `$Phase
    pid = `$PID
    progressDir = '$prog'
    launchToken = '$runnerToken'
    startedAt = `$runnerStartedAt
    heartbeatAt = (Get-Date).ToUniversalTime().ToString('o')
  }
  if (`$ExitCode -ge 0) { `$state.exitCode = `$ExitCode }
  `$tmp = "`$runnerStatePath.`$PID.tmp"
  for (`$attempt = 0; `$attempt -lt 6; `$attempt++) {
    try {
      Set-Content -LiteralPath `$tmp -Value (`$state | ConvertTo-Json -Compress) -Encoding UTF8
      Move-Item -LiteralPath `$tmp -Destination `$runnerStatePath -Force
      return
    } catch {
      Start-Sleep -Milliseconds 80
    }
  }
  try { Remove-Item -LiteralPath `$tmp -Force -ErrorAction SilentlyContinue } catch {}
}
trap {
  `$trapMessage = "Unhandled launcher error: {0}" -f `$_
  try { Add-Content -LiteralPath '$log' -Value `$trapMessage -Encoding UTF8 } catch {}
  Release-LauncherLock
  Write-RunnerState 'failed' 'powershell_exception' 1
  Write-Host `$trapMessage -ForegroundColor Red
  exit 1
}
Take-LauncherLock
try {
Write-RunnerState 'running' 'starting'

# Same shape as Invoke-Logged in run-coverage.ps1, and for the same reason: under Windows
# PowerShell a native exe's stderr comes back as ErrorRecords, so ``2>&1 | Tee-Object`` wraps
# every progress line node prints on stderr in a NativeCommandError block and writes the file
# as UTF-16. Flattening to strings first keeps the log readable and the exit code honest.
function Invoke-Logged([string[]]`$ArgsList) {
  & node @ArgsList 2>&1 | ForEach-Object {
    `$line = "`$_"
    Write-Host `$line
    Add-Content -LiteralPath '$log' -Value `$line -Encoding UTF8
  }
  return `$LASTEXITCODE
}

Write-Host '=== Shiru benchmark: MAL top by members — $Name ===' -ForegroundColor Cyan
Write-Host 'Target dir: $prog'
Write-Host 'Library:    $lib'
Write-Host 'library sha256: $libHash'
Write-Host 'Export skipped: the library already exists and the AniList mapping has no resume.'
Write-Host ''

`$probeArgs = @(
  '--import', './scripts/shiru-node-hooks.mjs', '--experimental-default-type=module',
  './.local/scripts/library-search-audit.mjs',
  '--library', '$lib', '--progress', '$prog', '--mode', 'strict-autograb', '--require-mal-universe'
)
$resetFlag
`$probeArgs += '--probe-all'
Write-RunnerState 'running' 'probing'
Write-Host ("[{0:HH:mm:ss}] probing — this runs for hours" -f (Get-Date)) -ForegroundColor Yellow
`$probeCode = Invoke-Logged `$probeArgs
Write-Host ''
Write-Host ("[{0:HH:mm:ss}] probe finished (exit {1})" -f (Get-Date), `$probeCode) -ForegroundColor Green

`$reportPath = Join-Path '$prog' 'benchmark-verification-report.json'
Write-Host ("[{0:HH:mm:ss}] generating immutable verification report" -f (Get-Date)) -ForegroundColor Cyan
Write-RunnerState 'running' 'reporting'
`$reportCode = Invoke-Logged @(
  '--experimental-default-type=module', './scripts/seasonal-benchmark-report.mjs',
  '--dir', '$prog', '--library', '$lib', '--expect', '$certifiedEntryCount', '--out', `$reportPath, '--require-current-source', '--require-mal-universe', '--strict'
)
Write-Host ("report exit {0}" -f `$reportCode)
`$finalCode = if (`$probeCode -ne 0) { `$probeCode } else { `$reportCode }
if (`$finalCode -eq 0) {
  Write-RunnerState 'completed' 'finished' 0
} else {
  Write-RunnerState 'failed' 'finished' `$finalCode
}
exit `$finalCode
} finally {
  Release-LauncherLock
}
"@

$jobFile = Join-Path $env:TEMP "shiru-coverage-job-$Name.ps1"
$jobScript | Out-File -FilePath $jobFile -Encoding utf8

function Start-StrictStatsWatcher([string]$ProgressDir) {
  $nodeExe = (Get-Command node -ErrorAction Stop).Source
  $watchScript = Join-Path $root '.local\scripts\stats-watch.mjs'
  # Start node itself rather than a hidden `powershell -NoExit -Command` wrapper. The PID in
  # stats-watch-state.json is therefore the actual watcher whose heartbeat the dashboard
  # renders, and a node startup failure cannot masquerade as an open hidden PowerShell.
  $watchArgs = "`"$watchScript`" --dir `"$ProgressDir`" --every $StatsEvery --interval 10"
  $watch = Start-Process -FilePath $nodeExe -ArgumentList $watchArgs -WorkingDirectory $root -WindowStyle Hidden -PassThru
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
        $state = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
        $stateDir = (Resolve-Path -LiteralPath ([string]$state.progressDir) -ErrorAction Stop).Path
        if ($state.pid -eq $watch.Id -and $stateDir -eq $expectedDir -and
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

function Wait-ForStrictRunner([System.Diagnostics.Process]$Runner, [string]$ProgressDir, [string]$Token) {
  $statePath = Join-Path $ProgressDir 'benchmark-runner-state.json'
  $expectedDir = (Resolve-Path -LiteralPath $ProgressDir).Path
  $deadline = (Get-Date).AddSeconds(15)
  while ((Get-Date) -lt $deadline) {
    $Runner.Refresh()
    if ($Runner.HasExited) {
      throw "Benchmark runner exited before becoming ready (exit $($Runner.ExitCode)). See $(Join-Path $ProgressDir 'probe-all.log')."
    }
    if (Test-Path -LiteralPath $statePath) {
      try {
        $state = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
        $stateDir = (Resolve-Path -LiteralPath ([string]$state.progressDir) -ErrorAction Stop).Path
        if ($state.launchToken -eq $Token -and $state.pid -eq $Runner.Id -and $stateDir -eq $expectedDir -and
          $state.status -in @('starting', 'running')) {
          return
        }
      } catch { }
    }
    Start-Sleep -Milliseconds 150
  }
  throw "Benchmark runner did not bind to $expectedDir within 15 seconds."
}

$watchProcess = $null
if (-not $NoProgressWindow) {
  Write-Host "Starting stats watcher bound to this run…" -ForegroundColor Cyan
  $watchProcess = Start-StrictStatsWatcher $prog
  Write-Host "Stats watcher ready (PID $($watchProcess.Id))." -ForegroundColor Green
}

# The JOB window exposes export/retry/ID-resolution errors directly. The watcher remains
# hidden because CERT and NOW render its state more usefully than a third Node console.
Write-Host "Launching strict probe in a visible JOB window…" -ForegroundColor Cyan
$jobProcess = $null
try {
  $jobProcess = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $jobFile) `
    -WorkingDirectory $root -WindowStyle Normal -PassThru
  Wait-ForStrictRunner $jobProcess $prog $runnerToken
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
  # This watcher belongs only to the launch that just failed. Do not leave a duplicate monitor
  # behind for the next launch after the parent releases its still-unhanded-off lock.
  if ($watchProcess -and -not $watchProcess.HasExited) {
    Stop-Process -Id $watchProcess.Id -Force -ErrorAction SilentlyContinue
  }
  throw
}
Write-Host "Runner ready (PID $($jobProcess.Id))." -ForegroundColor Green

if (-not $NoProgressWindow) {
  $progressArgs = @(
    '-NoProfile', '-NoExit', '-ExecutionPolicy', 'Bypass', '-File',
    (Join-Path $root '.local\scripts\audit-progress.ps1'),
    '-Dir', $prog, '-RefreshSec', "$RefreshSec", '-Ranked'
  )
  Start-Process -FilePath 'powershell.exe' -ArgumentList $progressArgs -WorkingDirectory $root

  $nowArgs = @(
    '-NoProfile', '-NoExit', '-ExecutionPolicy', 'Bypass', '-File',
    (Join-Path $root '.local\scripts\audit-now.ps1'),
    '-Dir', $prog, '-RefreshSec', '2'
  )
  Start-Process -FilePath 'powershell.exe' -ArgumentList $nowArgs -WorkingDirectory $root
}

Write-Host "Launched. Three windows: job, cert, and now." -ForegroundColor Green
Write-Host "  dir: $prog"
Write-Host "  log: $log"
} finally {
  # Before the readiness handshake completes the parent is the only safe owner. Once it has
  # succeeded, the visible JOB owns the same token and releases it in its own finally block.
  # A Ctrl+C during the narrow hand-off window must not erase a lock that the child already
  # took; only a child we deliberately stopped after a failed startup is safe to clean up here.
  if (-not $launcherLockHandedOff) {
    if ($launcherJobStoppedForFailedStartup) {
      Release-LauncherLock -AllowJobOwner
    } else {
      Release-LauncherLock
    }
  }
}
