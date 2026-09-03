<#
.SYNOPSIS
  Launch the headline MAL-top discovery run in its own window, with a live progress window
  beside it.

.DESCRIPTION
  Two windows you actually watch, plus a minimized indexer:
    CERT     audit-progress.ps1 — certification gates and the % that only counts
             entries where every applicable check passed
    NOW      audit-now.ps1 — current title and pass/fail per gate, no query spam
    JOB      export-mal-top.mjs then library-search-audit.mjs --probe-all

  The crawl goes through Jikan, which proxies MyAnimeList live and returns 504 on its list
  routes whenever MAL is unhappy — independently of the rest of the API being fine. Rather
  than fail the launch, the job window waits and retries, so it can be started during an
  outage and will pick up on its own. Partial crawls are cached and resumed.

  The default 1,000-entry probe is a long job and it leans hard on the indexers. Nothing
  here is throttled beyond what the audit already does; start it deliberately.

.EXAMPLE
  powershell -NoProfile -File .\.local\scripts\run-top-coverage.ps1

.EXAMPLE
  # smaller run, faster feedback
  powershell -NoProfile -File .\.local\scripts\run-top-coverage.ps1 -Limit 500 -Name mal-top-500

.EXAMPLE
  # build the library but do not probe
  powershell -NoProfile -File .\.local\scripts\run-top-coverage.ps1 -ExportOnly
#>
[CmdletBinding()]
param(
  [int]$Limit = 1000,
  [string]$Name = 'mal-top-1000',
  [int]$RefreshSec = 4,
  # Snapshot every N probed entries into stats.jsonl. The window's numbers vanish with the
  # window; this is the record that outlives it.
  [int]$StatsEvery = 50,
  # How long to keep retrying the Jikan crawl before giving up, in minutes.
  [int]$WaitForUpstreamMin = 240,
  # Optional credential file kept outside an isolated benchmark worktree. Its contents are
  # read only by the child job and never copied into the corpus or source snapshot.
  [string]$AniListTokenFile = '',
  [switch]$ExportOnly,
  [switch]$NoProgressWindow
)

$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
Set-Location $root

# A top-1000 result is only meaningful for one immutable source state. The audit itself
# rechecks this before every probe; fail early here so a background job is never launched
# from the shared, dirty tree that invalidated the historic coverage runs.
if (-not $ExportOnly) {
  $gitHead = (& git rev-parse HEAD 2>$null).Trim()
  if ($LASTEXITCODE -ne 0 -or -not $gitHead) {
    throw 'Benchmark launch requires a Git worktree with a resolvable HEAD.'
  }
  $gitDirty = @(& git status --porcelain=v1 2>$null)
  if ($gitDirty.Count -gt 0) {
    throw 'Benchmark launch refused: working tree is dirty. Commit/stash changes and run from a clean pinned worktree so the report has one source revision.'
  }
}

$prog = Join-Path $root ".local\downloads\$Name"
New-Item -ItemType Directory -Force -Path $prog | Out-Null
$lib = Join-Path $prog 'library-all.json'
$log = Join-Path $prog 'probe-all.log'
$runnerStatePath = Join-Path $prog 'benchmark-runner-state.json'
$runnerToken = [guid]::NewGuid().ToString('N')

# A benchmark worktree must not inherit credentials by copying untracked configuration into
# its source tree.  Permit an explicit, external token file instead; the child reads it into
# its process environment only.  The generated job records the file path, never its secret.
$tokenFileForJob = ''
if ($AniListTokenFile) {
  $tokenFileForJob = (Resolve-Path -LiteralPath $AniListTokenFile -ErrorAction Stop).Path.Replace("'", "''")
}

# The job runs in its own process so this launcher returns immediately. Everything it needs
# is baked in as literals — a child window does not inherit this scope.
$jobScript = @"
`$ErrorActionPreference = 'Continue'
Set-Location '$root'
`$host.UI.RawUI.WindowTitle = 'Shiru coverage JOB — $Name (limit $Limit)'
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
`$deadline = (Get-Date).AddMinutes($WaitForUpstreamMin)
`$attempt = 0
`$tokenFile = '$tokenFileForJob'
if (-not `$env:AL_TOKEN -and -not `$env:ANILIST_TOKEN -and `$tokenFile) {
  if (-not (Test-Path -LiteralPath `$tokenFile)) {
    Write-Host "AniList token file disappeared: `$tokenFile" -ForegroundColor Red
    Write-RunnerState 'failed' 'token' 1
    exit 1
  }
  `$env:AL_TOKEN = [IO.File]::ReadAllText(`$tokenFile).Trim()
}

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

Write-Host '=== Shiru benchmark: MAL top $Limit by members ===' -ForegroundColor Cyan
Write-Host 'Target dir: $prog'
Write-Host ''

`$already = @(Get-ChildItem -LiteralPath '$prog' -Filter 'probe-*.json' -EA SilentlyContinue).Count
`$manifestPath = Join-Path '$prog' 'benchmark-manifest.json'
`$resumeFrozen = `$already -gt 0 -and (Test-Path -LiteralPath '$lib') -and (Test-Path -LiteralPath `$manifestPath)
if (`$already -gt 0 -and -not `$resumeFrozen) {
  Write-Host 'Existing probes have no complete immutable run manifest/library. Refusing to overwrite or mix them.' -ForegroundColor Red
  Write-Host 'Use a new -Name or run the audit with --reset to archive the old output.' -ForegroundColor Yellow
  Write-RunnerState 'failed' 'manifest' 1
  exit 1
}

if (`$resumeFrozen) {
  Write-Host ("[{0:HH:mm:ss}] resuming immutable run — keeping its frozen MAL export ({1} probes)" -f (Get-Date), `$already) -ForegroundColor Green
} else {
  Write-RunnerState 'running' 'export'
  while (`$true) {
    `$attempt++
    Write-Host ("[{0:HH:mm:ss}] export attempt {1}" -f (Get-Date), `$attempt) -ForegroundColor Yellow
    `$code = Invoke-Logged @(
      '--import', './scripts/shiru-node-hooks.mjs',
      './.local/scripts/export-mal-top.mjs',
      '--limit', '$Limit', '--progress', '$prog', '--out', '$lib'
    )
    if (`$code -eq 0 -and (Test-Path -LiteralPath '$lib')) { break }
    if ((Get-Date) -gt `$deadline) {
      Write-Host 'Gave up waiting for Jikan/MyAnimeList.' -ForegroundColor Red
      Write-RunnerState 'failed' 'export' 1
      exit 1
    }
    Write-Host ''
    Write-Host 'Jikan list routes are refusing (MyAnimeList unreachable through it).' -ForegroundColor DarkYellow
    Write-Host 'Any pages already fetched are cached and will be resumed. Retrying in 5 minutes.' -ForegroundColor DarkYellow
    Write-Host ("Waiting until {0:HH:mm} at the latest." -f `$deadline) -ForegroundColor DarkGray
    Start-Sleep -Seconds 300
  }
}

Write-Host ''
Write-Host ("[{0:HH:mm:ss}] library ready" -f (Get-Date)) -ForegroundColor Green
"@

if ($ExportOnly) {
  $jobScript += @"
Write-Host 'ExportOnly — not probing.' -ForegroundColor Yellow
Write-RunnerState 'completed' 'export_only' 0
exit 0
"@
} else {
  $jobScript += @"
# --reset only on a genuinely fresh run. `nextPending` skips entries that already reached a
# terminal status, so re-running resumes — but --reset throws that away. The manifest makes
# that resume safe only when the corpus, policy, and code are the same experiment.
`$probeArgs = @(
  '--import', './scripts/shiru-node-hooks.mjs', '--experimental-default-type=module',
  './.local/scripts/library-search-audit.mjs',
  '--library', '$lib', '--progress', '$prog', '--mode', 'strict-autograb'
)
if (`$already -eq 0) {
  `$probeArgs += '--reset'
  Write-Host ("[{0:HH:mm:ss}] probing all entries — this runs for hours" -f (Get-Date)) -ForegroundColor Yellow
} else {
  Write-Host ("[{0:HH:mm:ss}] resuming — {1} entries already probed, not resetting" -f (Get-Date), `$already) -ForegroundColor Yellow
}
`$probeArgs += '--probe-all'
Write-RunnerState 'running' 'probing'
`$probeCode = Invoke-Logged `$probeArgs
Write-Host ''
Write-Host ("[{0:HH:mm:ss}] probe finished (exit {1})" -f (Get-Date), `$probeCode) -ForegroundColor Green
`$reportPath = Join-Path '$prog' 'benchmark-verification-report.json'
Write-Host ("[{0:HH:mm:ss}] generating immutable verification report" -f (Get-Date)) -ForegroundColor Cyan
Write-RunnerState 'running' 'reporting'
`$reportCode = Invoke-Logged @(
  '--experimental-default-type=module', './scripts/seasonal-benchmark-report.mjs',
  '--dir', '$prog', '--library', '$lib', '--expect', '$Limit', '--out', `$reportPath, '--require-current-source', '--strict'
)
if (`$reportCode -eq 0) {
  Write-Host "Verification certification READY → `$reportPath" -ForegroundColor Green
} else {
  Write-Host "Verification certification NOT READY (exit `$reportCode) → `$reportPath" -ForegroundColor Yellow
  Write-Host 'This is an honest gate: resolve ambiguity/contradictions before making a public accuracy claim.' -ForegroundColor Yellow
}
`$finalCode = if (`$probeCode -ne 0) { `$probeCode } else { `$reportCode }
if (`$finalCode -eq 0) {
  Write-RunnerState 'completed' 'finished' 0
} else {
  Write-RunnerState 'failed' 'finished' `$finalCode
}
exit `$finalCode
"@
}

$jobFile = Join-Path $prog '_job.ps1'
Set-Content -LiteralPath $jobFile -Value $jobScript -Encoding UTF8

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

Write-Host "Launching strict probe (hidden)…" -ForegroundColor Cyan
$jobProcess = $null
try {
  $jobProcess = Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -WorkingDirectory $root -PassThru `
    -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $jobFile)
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
  Write-Host "Launching certification window…" -ForegroundColor Cyan
  $progArgs = @(
    '-NoProfile', '-NoExit', '-ExecutionPolicy', 'Bypass',
    '-File', (Join-Path $root '.local\scripts\audit-progress.ps1'),
    '-Dir', $prog, '-RefreshSec', $RefreshSec, '-Ranked'
  )
  Start-Process powershell -ArgumentList $progArgs | Out-Null

  Write-Host "Launching quiet now window…" -ForegroundColor Cyan
  $nowArgs = @(
    '-NoProfile', '-NoExit', '-ExecutionPolicy', 'Bypass',
    '-File', (Join-Path $root '.local\scripts\audit-now.ps1'),
    '-Dir', $prog, '-RefreshSec', 2
  )
  Start-Process powershell -ArgumentList $nowArgs | Out-Null
}

Write-Host ''
Write-Host "Job dir : $prog" -ForegroundColor Green
Write-Host "Log     : $log" -ForegroundColor Green
Write-Host "Library : $lib" -ForegroundColor Green
Write-Host ("Stats   : {0} (certified %; every {1} entries)" -f (Join-Path $prog 'stats.jsonl'), $StatsEvery) -ForegroundColor Green
Write-Host ("Verify  : {0}" -f (Join-Path $prog 'benchmark-verification-report.json')) -ForegroundColor Green
Write-Host ''
Write-Host "The job window retries the crawl every 5 minutes for up to $WaitForUpstreamMin minutes while MAL is unreachable." -ForegroundColor DarkGray
Write-Host "Only the final verifier report may be used for an accuracy claim; the live views are progress diagnostics." -ForegroundColor DarkGray
