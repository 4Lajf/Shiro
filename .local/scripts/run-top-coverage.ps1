<#
.SYNOPSIS
  Launch the headline MAL-top discovery run in its own window, with a live progress window
  beside it.

.DESCRIPTION
  Three windows you can actually watch, plus a minimized indexer:
    CERT     audit-progress.ps1 — certification gates and the % that only counts
             entries where every applicable check passed
    NOW      audit-now.ps1 — current title and pass/fail per gate, no query spam
    JOB      export-mal-top.mjs then library-search-audit.mjs --probe-all (visible retries)

  The crawl reads MyAnimeList's member ranking directly. It preserves complete 50-row raw
  pages and builds the benchmark from each MAL ID's first occurrence, so an interrupted crawl
  resumes at the next raw page without skipping or double-counting a title.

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

.EXAMPLE
  # archive this run's prior source snapshot and probe ledger, then build a fresh corpus
  powershell -NoProfile -File .\.local\scripts\run-top-coverage.ps1 -Limit 10000 -Name mal-top-10000 -Reset
#>
[CmdletBinding()]
param(
  [int]$Limit = 1000,
  [string]$Name = 'mal-top-1000',
  [int]$RefreshSec = 4,
  # Snapshot every N probed entries into stats.jsonl. The window's numbers vanish with the
  # window; this is the record that outlives it.
  [int]$StatsEvery = 50,
  # How long to keep retrying a bounded ranking crawl before giving up, in minutes.
  [int]$WaitForUpstreamMin = 240,
  # Optional credential file kept outside an isolated benchmark worktree. Its contents are
  # read only by the child job and never copied into the corpus or source snapshot.
  [string]$AniListTokenFile = '',
  # A fresh experiment: retain the former source snapshot under source-archive-*, re-export
  # with --refresh, validate that new library, then let the strict runner archive old probes.
  [switch]$Reset,
  [switch]$ExportOnly,
  [switch]$NoProgressWindow
)

$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
Set-Location $root

# $Name is interpolated into a small child PowerShell program as well as used as a directory
# component.  Restrict it to a portable slug before either use: quotes, whitespace, slashes,
# wildcards and `..` would otherwise make a directory escape or alter the generated program.
function Assert-SafeRunName([string]$RunName) {
  if ([string]::IsNullOrWhiteSpace($RunName) -or $RunName.Length -gt 80 -or
      $RunName -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]*$' -or $RunName.Contains('..') -or
      $RunName.EndsWith('.') -or $RunName -match '^(?i:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)') {
    throw "Invalid -Name '$RunName'. Use a 1-80 character slug beginning with a letter or digit; only letters, digits, '.', '_' and '-' are allowed; '..', trailing dots, and Windows device names are not allowed."
  }
}
Assert-SafeRunName $Name

# A top-N result is meaningful only with the code revision and raw-MAL provenance captured by
# its library. Fail early so a background job is never launched from a shared, dirty tree.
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
$resetRequestedLiteral = if ($Reset.IsPresent) { '$true' } else { '$false' }
$launcherLockPath = Join-Path $prog 'benchmark-launch.lock'
$launcherLockToken = [guid]::NewGuid().ToString('N')
$launcherLockPathLiteral = $launcherLockPath.Replace("'", "''")
$launcherLockHandedOff = $false
$launcherJobStoppedForFailedStartup = $false

# The strict Node lock begins only once source export has completed. Hold a distinct, atomic
# launch lock across source archive + refresh + the hand-off so two same-name PowerShell
# windows cannot race through mutable caches before the runner gets its own lock.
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
    throw "Benchmark launch refused: benchmark-launch.lock already exists at $launcherLockPath. Inspect that owner or use a different -Name; no source files were moved. ($detail)"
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
    # Do not erase an unreadable/replaced lock: the next launch must fail closed and expose it.
  }
}

# A reset moves source artifacts before the strict runner acquires its own lock.  Refuse if a
# runner lock is already present rather than racing an active (or operationally significant
# stale) corpus.  The strict lock module likewise requires explicit human inspection of stale
# locks instead of silently recovering them.
if (Test-Path -LiteralPath (Join-Path $prog 'benchmark-run.lock')) {
  throw "Cannot launch '$Name' while benchmark-run.lock exists in $prog. Inspect/resolve that lock before starting or resuming a corpus."
}
Acquire-LauncherLock

try {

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
`$freshReset = $resetRequestedLiteral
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

# Validate the exact on-disk export after every fresh build and before the strict runner's
# --reset can archive a probe/evidence ledger. The recoverable source-artifact move happens
# before the export; this validator gates the destructive/provenance-changing probe reset.
# The Node validator owns the schema rules. Read the three aggregate fields with Node too:
# Windows PowerShell's case-insensitive JSON object conversion rejects legitimate AniList
# payloads which contain case-variant API keys, then includes the entire input in its error.
# Keeping the handoff as three scalar fields prevents that false failure and console flood.
function Read-CertifiedLibraryInfo {
  `$validationCode = Invoke-Logged @(
    '--import', './scripts/shiru-node-hooks.mjs', '--experimental-default-type=module',
    './.local/scripts/library-search-audit.mjs', '--library', '$lib', '--validate-certified-library', '--require-mal-universe'
  )
  if (`$validationCode -ne 0) {
    throw "Certified-library preflight failed (exit `$validationCode). No probe state was reset."
  }

  try {
    `$summaryScript = @'
const fs = require('node:fs')
const library = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'))
const entries = Array.isArray(library.entries) ? library.entries.length : 0
const declaredCount = Number(library.count)
if (!Number.isSafeInteger(declaredCount) || declaredCount !== entries || entries <= 0) {
  throw new Error('invalid entry count')
}
const malRows = library.malRows == null ? null : Number(library.malRows)
if (malRows !== null && (!Number.isSafeInteger(malRows) || malRows < entries)) {
  throw new Error('invalid MAL row count')
}
const unmappedMalIds = Array.isArray(library.unmappedMalIds) ? library.unmappedMalIds.length : -1
if (!Number.isSafeInteger(unmappedMalIds) || unmappedMalIds < 0) {
  throw new Error('invalid unmapped MAL ID count')
}
process.stdout.write([entries, malRows === null ? 'null' : malRows, unmappedMalIds].join('|'))
'@
    `$summaryOutput = @(& node --input-type=commonjs -e `$summaryScript '$lib' 2>&1 | ForEach-Object { "`$_" })
    if (`$LASTEXITCODE -ne 0) {
      `$detail = (`$summaryOutput -join ' ').Trim()
      throw "Certified-library Node summary failed (exit `$LASTEXITCODE): `$detail"
    }
    `$summaryFields = ((`$summaryOutput -join '')).Split('|')
    if (`$summaryFields.Count -ne 3 -or
        `$summaryFields[0] -notmatch '\A\d+\z' -or
        (`$summaryFields[1] -ne 'null' -and `$summaryFields[1] -notmatch '\A\d+\z') -or
        `$summaryFields[2] -notmatch '\A\d+\z') {
      throw 'invalid Node summary shape'
    }
    `$entryCount = [int]`$summaryFields[0]
    `$malRows = if (`$summaryFields[1] -eq 'null') { `$null } else { [int]`$summaryFields[1] }
    `$unmappedMalIds = [int]`$summaryFields[2]
    if (`$entryCount -le 0 -or (`$null -ne `$malRows -and `$malRows -lt `$entryCount)) {
      throw 'invalid Node summary values'
    }
    `$summaryLine = "Certified library: entries=`$entryCount | MAL rows=`$malRows | unmapped/excluded=`$unmappedMalIds"
    Write-Host `$summaryLine
    Add-Content -LiteralPath '$log' -Value `$summaryLine -Encoding UTF8
    return [pscustomobject]@{
      entries = `$entryCount
      malRows = `$malRows
      unmappedMalIds = `$unmappedMalIds
    }
  } catch {
    throw "Certified-library summary could not be read after validation: `$(`$_.Exception.Message)"
  }
}

# A reset preserves the former source snapshot separately from the strict runner's probe/evidence
# archive.  It deliberately moves only exporter-owned artifacts: probe files remain in place until
# the freshly exported library has passed Read-CertifiedLibraryInfo and the runner can archive them
# as one coherent old ledger.  The archive is recoverable even if a later upstream request fails.
function Archive-SourceArtifactsForFreshExport([string]`$ProgressDir) {
  `$sourceItems = @(
    Get-ChildItem -LiteralPath `$ProgressDir -Force -ErrorAction Stop |
      Where-Object {
        `$_.Name -eq 'library-all.json' -or
        `$_.Name -eq 'mal-unmapped.json' -or
        `$_.Name -like 'top-members-*.json' -or
        `$_.Name -eq 'anilist-idmal-batches' -or
        `$_.Name -like 'anilist-idmal-batches-v*' -or
        `$_.Name -eq 'anilist-id-batches' -or
        `$_.Name -like 'anilist-id-batches-v*' -or
        `$_.Name -eq 'anizip-fallback' -or
        `$_.Name -like 'anizip-fallback-v*' -or
        `$_.Name -like '*source-anomalies-v*' -or
        `$_.Name -like 'source-attempt-archive-v*'
      }
  )
  if (`$sourceItems.Count -eq 0) { return `$null }

  `$stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssfffZ')
  `$archiveDir = Join-Path `$ProgressDir ("source-archive-`$stamp-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
  New-Item -ItemType Directory -Path `$archiveDir -ErrorAction Stop | Out-Null
  `$moved = @()
  try {
    foreach (`$item in `$sourceItems) {
      `$destination = Join-Path `$archiveDir `$item.Name
      Move-Item -LiteralPath `$item.FullName -Destination `$destination -ErrorAction Stop
      `$moved += [pscustomobject]@{ name = `$item.Name; source = `$item.FullName; archived = `$destination }
    }
    `$receipt = [ordered]@{
      version = 'source-archive-v1'
      reason = 'regular_launcher_reset_before_fresh_export'
      createdAt = (Get-Date).ToUniversalTime().ToString('o')
      items = @(`$moved | ForEach-Object { `$_.name })
    }
    Set-Content -LiteralPath (Join-Path `$archiveDir 'archive-manifest.json') -Value (`$receipt | ConvertTo-Json -Depth 4) -Encoding UTF8
    return `$archiveDir
  } catch {
    # Do not start a new export after a partial move.  Best-effort rollback restores the prior
    # layout; any remaining archive is still explicit, recoverable evidence rather than deletion.
    for (`$index = `$moved.Count - 1; `$index -ge 0; `$index--) {
      `$move = `$moved[`$index]
      try {
        if ((Test-Path -LiteralPath `$move.archived) -and -not (Test-Path -LiteralPath `$move.source)) {
          Move-Item -LiteralPath `$move.archived -Destination `$move.source -ErrorAction Stop
        }
      } catch { }
    }
    throw "Could not archive existing exporter artifacts before reset: `$(`$_.Exception.Message)"
  }
}

Write-Host '=== Shiru benchmark: MAL popularity top $Limit ===' -ForegroundColor Cyan
Write-Host 'Target dir: $prog'
Write-Host ''

`$already = @(Get-ChildItem -LiteralPath '$prog' -File -Filter 'probe-*.json' -EA SilentlyContinue | Where-Object { `$_.Name -match '^probe-\d+\.json$' }).Count
`$manifestPath = Join-Path '$prog' 'benchmark-manifest.json'
if (`$freshReset) {
  `$lockPath = Join-Path '$prog' 'benchmark-run.lock'
  if (Test-Path -LiteralPath `$lockPath) {
    throw "Cannot reset while strict benchmark lock exists: `$lockPath"
  }
  Write-RunnerState 'running' 'archiving_source'
  `$sourceArchive = Archive-SourceArtifactsForFreshExport '$prog'
  if (`$sourceArchive) {
    Write-Host "Archived prior exporter source artifacts → `$sourceArchive" -ForegroundColor Yellow
  } else {
    Write-Host 'No prior exporter source artifacts to archive.' -ForegroundColor DarkGray
  }
}
`$resumeFrozen = -not `$freshReset -and `$already -gt 0 -and (Test-Path -LiteralPath '$lib') -and (Test-Path -LiteralPath `$manifestPath)
if (`$already -gt 0 -and -not `$freshReset -and -not `$resumeFrozen) {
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
    `$exportArgs = @(
      '--import', './scripts/shiru-node-hooks.mjs',
      './.local/scripts/export-mal-top.mjs',
      '--limit', '$Limit', '--progress', '$prog', '--out', '$lib'
    )
    # The first fresh-reset attempt must not inherit a moving ranking or AniList checkpoint.
    # Subsequent attempts intentionally resume this new attempt's checkpoints after an upstream
    # outage, rather than starting ten thousand mappings from batch one again.
    if (`$freshReset -and `$attempt -eq 1) { `$exportArgs += '--refresh' }
    `$code = Invoke-Logged `$exportArgs
    if (`$code -eq 0 -and (Test-Path -LiteralPath '$lib')) { break }
    Write-Host ''
    if (`$code -eq 4) {
      Write-Host 'The bounded duplicate-ID budget was exhausted; inspect the saved MAL receipt before changing the budget.' -ForegroundColor Red
      Write-RunnerState 'failed' 'dedup_budget' 4
      exit 4
    }
    if ((Get-Date) -gt `$deadline) {
      Write-Host 'Gave up waiting for a complete direct-MAL benchmark corpus.' -ForegroundColor Red
      Write-RunnerState 'failed' 'export' 1
      exit 1
    }
    Write-Host 'Direct MAL was incomplete or unavailable; preserving its raw-page checkpoint before retry.' -ForegroundColor DarkYellow
    Write-Host 'Any complete pages already fetched are cached and will be resumed. Retrying in 5 minutes.' -ForegroundColor DarkYellow
    Write-Host ("Waiting until {0:HH:mm} at the latest." -f `$deadline) -ForegroundColor DarkGray
    Start-Sleep -Seconds 300
  }
}

`$libraryInfo = Read-CertifiedLibraryInfo
`$certifiedEntryCount = [int]`$libraryInfo.entries
if (`$null -ne `$libraryInfo.malRows) {
  Write-Host ("MAL source universe: {0} rows | certified AniList targets: {1} | unmapped/excluded: {2}" -f `
    `$libraryInfo.malRows, `$certifiedEntryCount, `$libraryInfo.unmappedMalIds) -ForegroundColor Cyan
} else {
  Write-Host ("Certified AniList targets: {0}" -f `$certifiedEntryCount) -ForegroundColor Cyan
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
  '--library', '$lib', '--progress', '$prog', '--mode', 'strict-autograb', '--require-mal-universe'
)
if (`$already -eq 0 -or `$freshReset) {
  `$probeArgs += '--reset'
  if (`$freshReset) {
    Write-Host ("[{0:HH:mm:ss}] fresh reset: certified library validated; archiving old probe ledger before probing" -f (Get-Date)) -ForegroundColor Yellow
  } else {
    Write-Host ("[{0:HH:mm:ss}] probing all entries — this runs for hours" -f (Get-Date)) -ForegroundColor Yellow
  }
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
  '--dir', '$prog', '--library', '$lib', '--expect', "`$certifiedEntryCount", '--out', `$reportPath, '--require-current-source', '--require-mal-universe', '--strict'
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

$jobScript += @"
} finally {
  Release-LauncherLock
}
"@

$jobFile = Join-Path $prog '_job.ps1'
Set-Content -LiteralPath $jobFile -Value $jobScript -Encoding UTF8 -ErrorAction Stop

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
$jobProcess = $null
try {
  if (-not $NoProgressWindow) {
    Write-Host "Starting stats watcher bound to this run…" -ForegroundColor Cyan
    $watchProcess = Start-StrictStatsWatcher $prog
    Write-Host "Stats watcher ready (PID $($watchProcess.Id))." -ForegroundColor Green
  }

  # The user can watch resolution, retry, and report failures in JOB. The node watcher remains
  # hidden because CERT and NOW already expose its health and progress.
  Write-Host "Launching strict probe in a visible JOB window…" -ForegroundColor Cyan
  $jobProcess = Start-Process -FilePath 'powershell.exe' -WindowStyle Normal -WorkingDirectory $root -PassThru `
    -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $jobFile)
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
Write-Host "Visible windows: JOB (export/probe), CERT (gates), NOW (latest proof)." -ForegroundColor DarkGray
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
