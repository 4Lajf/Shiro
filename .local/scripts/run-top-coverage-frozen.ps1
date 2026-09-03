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

if (-not (Test-Path -LiteralPath $lib)) {
  throw "No frozen library at $lib. Build one with run-top-coverage.ps1 first."
}

$existingProbes = @(Get-ChildItem -LiteralPath $prog -Filter 'probe-*.json' -EA SilentlyContinue).Count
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
  Write-RunnerState 'failed' 'powershell_exception' 1
  Write-Host ("Unhandled launcher error: {0}" -f `$_) -ForegroundColor Red
  exit 1
}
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
  '--library', '$lib', '--progress', '$prog', '--mode', 'strict-autograb'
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
  '--dir', '$prog', '--library', '$lib', '--out', `$reportPath, '--require-current-source', '--strict'
)
Write-Host ("report exit {0}" -f `$reportCode)
`$finalCode = if (`$probeCode -ne 0) { `$probeCode } else { `$reportCode }
if (`$finalCode -eq 0) {
  Write-RunnerState 'completed' 'finished' 0
} else {
  Write-RunnerState 'failed' 'finished' `$finalCode
}
exit `$finalCode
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
          $state.status -in @('starting', 'running', 'waiting_for_library')) {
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

# Hidden: the two windows worth watching are cert and now. The process state is persisted
# before the work begins, so a hidden runner that exits cannot be mistaken for a live one.
Write-Host "Launching strict probe (hidden)…" -ForegroundColor Cyan
$jobProcess = $null
try {
  $jobProcess = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $jobFile) `
    -WorkingDirectory $root -WindowStyle Hidden -PassThru
  Wait-ForStrictRunner $jobProcess $prog $runnerToken
} catch {
  if ($jobProcess -and -not $jobProcess.HasExited) {
    Stop-Process -Id $jobProcess.Id -Force -ErrorAction SilentlyContinue
  }
  # This watcher belongs only to the launch that just failed. Do not leave it holding the
  # per-corpus lock and make the user's next fresh launch look like a duplicate monitor.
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

Write-Host "Launched. Probe is running in the background. Two windows: cert and now." -ForegroundColor Green
Write-Host "  dir: $prog"
Write-Host "  log: $log"
