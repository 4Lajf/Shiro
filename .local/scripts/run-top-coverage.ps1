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
`$deadline = (Get-Date).AddMinutes($WaitForUpstreamMin)
`$attempt = 0
`$tokenFile = '$tokenFileForJob'
if (-not `$env:AL_TOKEN -and -not `$env:ANILIST_TOKEN -and `$tokenFile) {
  if (-not (Test-Path -LiteralPath `$tokenFile)) {
    Write-Host "AniList token file disappeared: `$tokenFile" -ForegroundColor Red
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
  Write-Host 'Press Enter to close.'; Read-Host | Out-Null
  exit 1
}

if (`$resumeFrozen) {
  Write-Host ("[{0:HH:mm:ss}] resuming immutable run — keeping its frozen MAL export ({1} probes)" -f (Get-Date), `$already) -ForegroundColor Green
} else {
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
      Write-Host 'Press Enter to close.'; Read-Host | Out-Null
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
Write-Host 'Press Enter to close.'; Read-Host | Out-Null
"@
} else {
  $jobScript += @"
# --reset only on a genuinely fresh run. `nextPending` skips entries that already reached a
# terminal status, so re-running resumes — but --reset throws that away. The manifest makes
# that resume safe only when the corpus, policy, and code are the same experiment.
`$probeArgs = @(
  '--import', './scripts/shiru-node-hooks.mjs', '--experimental-default-type=module',
  './.local/scripts/library-search-audit.mjs',
  '--library', '$lib', '--progress', '$prog'
)
if (`$already -eq 0) {
  `$probeArgs += '--reset'
  Write-Host ("[{0:HH:mm:ss}] probing all entries — this runs for hours" -f (Get-Date)) -ForegroundColor Yellow
} else {
  Write-Host ("[{0:HH:mm:ss}] resuming — {1} entries already probed, not resetting" -f (Get-Date), `$already) -ForegroundColor Yellow
}
`$probeArgs += '--probe-all'
`$probeCode = Invoke-Logged `$probeArgs
Write-Host ''
Write-Host ("[{0:HH:mm:ss}] probe finished (exit {1})" -f (Get-Date), `$probeCode) -ForegroundColor Green
`$reportPath = Join-Path '$prog' 'benchmark-verification-report.json'
Write-Host ("[{0:HH:mm:ss}] generating immutable verification report" -f (Get-Date)) -ForegroundColor Cyan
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
Write-Host 'Press Enter to close.'; Read-Host | Out-Null
"@
}

$jobFile = Join-Path $prog '_job.ps1'
Set-Content -LiteralPath $jobFile -Value $jobScript -Encoding UTF8

Write-Host "Launching probe (hidden)…" -ForegroundColor Cyan
Start-Process powershell -WindowStyle Hidden -ArgumentList @('-NoProfile', '-NoExit', '-ExecutionPolicy', 'Bypass', '-File', $jobFile) | Out-Null

if (-not $NoProgressWindow) {
  # stats-watch.mjs owns the index and the checkpoints. Hidden, not minimized: a
  # minimized window still sits on the taskbar. Visible windows are cert and now.
  Write-Host "Launching stats watcher (hidden)…" -ForegroundColor Cyan
  $watchArgs = @(
    '-NoProfile', '-NoExit', '-ExecutionPolicy', 'Bypass', '-Command',
    "node `"$(Join-Path $root '.local\scripts\stats-watch.mjs')`" --dir `"$prog`" --every $StatsEvery --interval 10"
  )
  Start-Process powershell -WindowStyle Hidden -ArgumentList $watchArgs | Out-Null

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
