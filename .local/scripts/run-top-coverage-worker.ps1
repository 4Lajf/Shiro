<#
.SYNOPSIS
  Execute one MAL-top benchmark job from a launcher-owned JSON configuration.

.DESCRIPTION
  This is the checked-in worker used by run-top-coverage.ps1. It is not a public
  launcher: the worker only starts after validating the exact run directory,
  its own source hash, and the launch-lock handoff token written by the parent.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$Config
)

$ErrorActionPreference = 'Stop'
$utf8NoBom = [System.Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = $utf8NoBom
[Console]::OutputEncoding = $utf8NoBom
$OutputEncoding = $utf8NoBom

function Test-SamePath([string]$Left, [string]$Right) {
  return [string]::Equals($Left, $Right, [StringComparison]::OrdinalIgnoreCase)
}

function Assert-ConfigProperty([object]$Object, [string]$Name) {
  if ($null -eq $Object -or $Object.PSObject.Properties.Name -notcontains $Name) {
    throw "Worker config is missing required property '$Name'."
  }
}

$configPath = (Resolve-Path -LiteralPath $Config -ErrorAction Stop).Path
if ([IO.Path]::GetFileName($configPath) -ne 'benchmark-launch-config.json') {
  throw 'Worker config must be named benchmark-launch-config.json.'
}

try {
  $settings = Get-Content -LiteralPath $configPath -Raw -ErrorAction Stop |
    ConvertFrom-Json -ErrorAction Stop
} catch {
  throw "Worker config is not readable JSON: $($_.Exception.Message)"
}

$requiredProperties = @(
  'version', 'root', 'progressDir', 'name', 'limit', 'waitForUpstreamMin',
  'tokenFile', 'resetProbes', 'exportOnly', 'runnerToken',
  'launcherLockToken', 'parentPid', 'workerSha256'
)
foreach ($property in $requiredProperties) {
  Assert-ConfigProperty $settings $property
}

if ([string]$settings.version -ne 'benchmark-worker-config-v2') {
  throw "Unsupported worker config version '$($settings.version)'."
}
if ([string]$settings.name -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]*$' -or
    ([string]$settings.name).Length -gt 80 -or ([string]$settings.name).Contains('..') -or
    ([string]$settings.name).EndsWith('.') -or
    [string]$settings.name -match '^(?i:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)') {
  throw 'Worker config contains an invalid run name.'
}
if ([int]$settings.limit -lt 1) { throw 'Worker config limit must be positive.' }
if ([int]$settings.waitForUpstreamMin -lt 1) {
  throw 'Worker config waitForUpstreamMin must be positive.'
}
foreach ($booleanName in @('resetProbes', 'exportOnly')) {
  if ($settings.$booleanName -isnot [bool]) {
    throw "Worker config property '$booleanName' must be a boolean."
  }
}
if ([string]$settings.runnerToken -notmatch '^[a-f0-9]{32}$' -or
    [string]$settings.launcherLockToken -notmatch '^[a-f0-9]{32}$') {
  throw 'Worker config contains an invalid launch token.'
}
if ([int]$settings.parentPid -lt 1) { throw 'Worker config parentPid must be positive.' }
if ([string]$settings.workerSha256 -notmatch '^[a-f0-9]{64}$') {
  throw 'Worker config contains an invalid worker source hash.'
}

$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..') -ErrorAction Stop).Path
$configuredRoot = (Resolve-Path -LiteralPath ([string]$settings.root) -ErrorAction Stop).Path
if (-not (Test-SamePath $root $configuredRoot)) {
  throw "Worker config root does not match this checkout: $configuredRoot"
}
$workerPath = (Resolve-Path -LiteralPath $PSCommandPath -ErrorAction Stop).Path
$actualWorkerSha256 = (Get-FileHash -LiteralPath $workerPath -Algorithm SHA256 -ErrorAction Stop).Hash.ToLowerInvariant()
if ($actualWorkerSha256 -ne [string]$settings.workerSha256) {
  throw 'Worker source changed after the launcher created its config.'
}

$progressDir = (Resolve-Path -LiteralPath ([string]$settings.progressDir) -ErrorAction Stop).Path
$configDir = (Resolve-Path -LiteralPath (Split-Path -Parent $configPath) -ErrorAction Stop).Path
$downloadsDir = (Resolve-Path -LiteralPath (Join-Path $root '.local\downloads') -ErrorAction Stop).Path
$expectedProgressDir = (Resolve-Path -LiteralPath (Join-Path $downloadsDir ([string]$settings.name)) -ErrorAction Stop).Path
if (-not (Test-SamePath $progressDir $configDir) -or
    -not (Test-SamePath $progressDir $expectedProgressDir)) {
  throw 'Worker config is not inside the exact named benchmark directory.'
}
if ([string]$settings.tokenFile) {
  if (-not [IO.Path]::IsPathRooted([string]$settings.tokenFile)) {
    throw 'Worker tokenFile must be an absolute path.'
  }
}

Set-Location $root
$host.UI.RawUI.WindowTitle = "Shiru coverage JOB - $($settings.name) (limit $($settings.limit))"

$limit = [int]$settings.limit
$waitForUpstreamMin = [int]$settings.waitForUpstreamMin
$probeReset = [bool]$settings.resetProbes
$exportOnly = [bool]$settings.exportOnly
$runnerToken = [string]$settings.runnerToken
$launcherLockToken = [string]$settings.launcherLockToken
$parentPid = [int]$settings.parentPid
$tokenFile = [string]$settings.tokenFile
$lib = Join-Path $progressDir 'library-all.json'
$log = Join-Path $progressDir 'probe-all.log'
$exportLog = Join-Path $progressDir 'export.log'
$runnerStatePath = Join-Path $progressDir 'benchmark-runner-state.json'
$launcherLockPath = Join-Path $progressDir 'benchmark-launch.lock'
$runnerStartedAt = (Get-Date).ToUniversalTime().ToString('o')
$script:retryableProbeKey = $null

function Take-LauncherLock {
  if (-not (Test-Path -LiteralPath $launcherLockPath)) {
    throw "Benchmark launch lock disappeared before JOB startup: $launcherLockPath"
  }
  try {
    $current = Get-Content -LiteralPath $launcherLockPath -Raw -ErrorAction Stop |
      ConvertFrom-Json -ErrorAction Stop
  } catch {
    throw "Benchmark launch lock is unreadable: $launcherLockPath"
  }
  $lockProgressDir = ''
  try {
    $lockProgressDir = (Resolve-Path -LiteralPath ([string]$current.progressDir) -ErrorAction Stop).Path
  } catch {
    throw "Benchmark launch lock has an invalid progress directory: $launcherLockPath"
  }
  if ($current.version -ne 'benchmark-launch-lock-v1' -or
      $current.token -ne $launcherLockToken -or
      $current.owner -ne 'launcher_parent' -or
      [int]$current.pid -ne $parentPid -or
      -not (Test-SamePath $lockProgressDir $progressDir) -or
      [bool]$current.resetRequested -ne $probeReset) {
    throw "Benchmark launch lock is not the exact parent lease for this job: $launcherLockPath"
  }

  $next = [ordered]@{
    version = 'benchmark-launch-lock-v1'
    token = $launcherLockToken
    pid = $PID
    progressDir = $progressDir
    startedAt = $current.startedAt
    owner = 'benchmark_job'
    resetRequested = $probeReset
  }
  $tmp = "$launcherLockPath.$PID.tmp"
  $backup = "$launcherLockPath.$PID.bak"
  try {
    [IO.File]::WriteAllText($tmp, ($next | ConvertTo-Json -Compress), $utf8NoBom)
    try { if (Test-Path -LiteralPath $backup) { [IO.File]::Delete($backup) } } catch { }
    [IO.File]::Replace($tmp, $launcherLockPath, $backup, $true)
    try { if (Test-Path -LiteralPath $backup) { [IO.File]::Delete($backup) } } catch { }
  } catch {
    try { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue } catch { }
    throw "Benchmark JOB could not take launch lock: $($_.Exception.Message)"
  }
}

function Release-LauncherLock {
  try {
    if (-not (Test-Path -LiteralPath $launcherLockPath)) { return }
    $current = Get-Content -LiteralPath $launcherLockPath -Raw -ErrorAction Stop |
      ConvertFrom-Json -ErrorAction Stop
    if ($current.token -eq $launcherLockToken -and $current.owner -eq 'benchmark_job' -and
        [int]$current.pid -eq $PID) {
      Remove-Item -LiteralPath $launcherLockPath -Force -ErrorAction Stop
    }
  } catch {
    # Leave an unreadable or replaced lock for explicit inspection.
  }
}

function Write-RunnerState([string]$Status, [string]$Phase, [int]$ExitCode = -1) {
  $state = [ordered]@{
    version = 'benchmark-runner-state-v1'
    status = $Status
    phase = $Phase
    pid = $PID
    progressDir = $progressDir
    launchToken = $runnerToken
    startedAt = $runnerStartedAt
    heartbeatAt = (Get-Date).ToUniversalTime().ToString('o')
  }
  if ($ExitCode -ge 0) { $state.exitCode = $ExitCode }
  $tmp = "$runnerStatePath.$PID.tmp"
  for ($attempt = 0; $attempt -lt 6; $attempt++) {
    try {
      [IO.File]::WriteAllText($tmp, ($state | ConvertTo-Json -Compress), $utf8NoBom)
      Move-Item -LiteralPath $tmp -Destination $runnerStatePath -Force -ErrorAction Stop
      return
    } catch {
      Start-Sleep -Milliseconds 80
    }
  }
  try { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue } catch { }
}

function Test-CanonicalProbeFilename([string]$Filename) {
  if ($Filename -notmatch '^probe-(\d+)\.json$') { return $false }
  $id = [int64]0
  if (-not [int64]::TryParse($Matches[1], [ref]$id)) { return $false }
  return $id -gt 0 -and $Matches[1] -eq "$id"
}

function Test-VisibleChildLine([string]$Line, [string]$Mode) {
  $text = $Line.Trim()
  if (-not $text) { return $false }
  if ($Mode -eq 'probe') {
    # Machine retry markers stay in the file; the RETRYING lines below are the visible form.
    if ($text -match '^(RETRYABLE_PROBE\b|RetryableUpstreamError:|\(retry later\))') {
      return $false
    }
    if ($text -match '^\[cascade\]') { return $false }
    # The binary verdict headline under Probe complete starts with PASS / UNREACHABLE.
    return $text -match '^(CHECK\b|RESULT\b|RETRYING\b|NOT PASS #|PASS \d+ / reachable|UNREACHABLE \d+ \(not in %\)|All entries terminal\.|Probe complete|Re-probe complete|Batch stopped|(?:\w*Error|FATAL|Unhandled):)' -or
      $text -match '(?i)^(Refusing\b|Fatal\b|Unhandled\b)'
  }
  # Never hide actionable failures or retry state from the visible JOB window.
  if ($text -match '(?i)(error|failed|fatal|unhandled|refus|invalid|timed? ?out|rate.?limit|retry|warning|warn)') {
    return $true
  }
  switch ($Mode) {
    'export' {
      return $text -match '^(Fetching|Mapping|Using|Resuming|Wrote|MAL page|AniList batch|AniList fallback|ani\.zip fallback|resuming direct MAL)'
    }
    default { return $true }
  }
}

function Format-VisibleChildLine([string]$Line, [string]$Mode) {
  $text = $Line.Trim()
  if ($Mode -ne 'probe') { return $text }
  if ($text -match '^CHECK\s+(\d+)\s+(.+?)\s+ep\s+(\d+)\s+') {
    $title = $Matches[2]
    if ($title.Length -gt 85) { $title = $title.Substring(0, 82) + '...' }
    return "CHECKING $($Matches[1])  $title | episode $($Matches[3])"
  }
  if ($text -match '^RETRYING\s+(\d+)\s+(.+?)\s+\S+\s+resume exact selected metadata only') {
    $title = $Matches[2]
    if ($title.Length -gt 85) { $title = $title.Substring(0, 82) + '...' }
    return "RETRYING $($Matches[1])  $title | resuming torrent metadata"
  }
  # Runner verdict lines (scripts/benchmark-verdict.mjs formatResultLine):
  #   RESULT <id> PASS | RESULT <id> NOT PASS reason=<code> | <label> | UNREACHABLE … | RETRYING …
  if ($text -match '^RESULT\s+\d+\s+PASS\b') { return '  PASS | selected file verified, live seeders measured' }
  if ($text -match '^RESULT\s+\d+\s+(NOT PASS|UNREACHABLE|RETRYING)\s+reason=(\S+)\s+\|\s+(.*)$') {
    $state = $Matches[1]
    $code = $Matches[2]
    $label = $Matches[3]
    if ($label.Length -gt 100) { $label = $label.Substring(0, 97) + '...' }
    $group = if ($state -eq 'NOT PASS') { " [$(Get-NotPassGroup $code)]" } else { '' }
    return "  $state$group`n      $label ($code)"
  }
  return $text
}

# Mirrors notPassGroup in scripts/benchmark-verdict.mjs, only to pick a colour.
function Get-NotPassGroup([string]$Code) {
  $stem = ($Code -split ':')[0]
  if ($stem -match '^(wrong_sibling|wrong_named_arc|movie_for_tv_target|release_year_mismatch|wrong_title_qualifier|catalog_reference_wrong_work|title_contradicted|files_contradicted)$' -or
      $stem -match '^(wrong_episode|wrong_season|candidate_wrong_|manifest_wrong_)') { return 'wrong series' }
  if ($stem -match '^(source_timeout|unproven_source_failure|source_failure_retryable)$') { return 'source timeout' }
  if ($stem -eq 'over_size_band') { return 'blocked by size' }
  if ($stem -match '^(no_result|no_match|candidate_pool_exhausted|not_trusted|raw_disc|junk_extra|invalid_candidate_hash|torrent_safety_dangerous_files)$') { return 'no acceptable release' }
  return 'insufficient evidence'
}

function Get-VisibleChildLineColor([string]$Line, [string]$Mode) {
  $text = $Line.Trim()
  # Binary verdict colours first: PASS green, NOT PASS red (yellow when only evidence is
  # missing), UNREACHABLE gray, and in-flight CHECKING / RETRYING cyan.
  if ($text -match '^RESULT\s+\d+\s+PASS\b') { return 'Green' }
  if ($text -match '^RESULT\s+\d+\s+NOT PASS\s+reason=(\S+)') {
    if ((Get-NotPassGroup $Matches[1]) -eq 'insufficient evidence') { return 'Yellow' }
    return 'Red'
  }
  if ($text -match '^NOT PASS #') { return 'Red' }
  if ($text -match '^RESULT\s+\d+\s+UNREACHABLE\b') { return 'Gray' }
  if ($text -match '^(RESULT\s+\d+\s+RETRYING\b|RETRYING\b|CHECK\b)') { return 'Cyan' }
  if ($text -match '^PASS \d+ / reachable') { return 'Green' }
  if ($text -match '(?i)(fatal|unhandled|\berror\b|\brefus(?:e|ed|ing)\b|\binvalid\b|\bcorrupt(?:ed|ion)?\b|\bcontradict(?:ion|ed)?\b)') {
    return 'Red'
  }
  if ($text -match '(?i)(retry|rate.?limit|timed? ?out|timeout|\bwarning\b|\bwarn\b|\bunproven\b|\bunavailable\b|ambiguous=[1-9])') {
    return 'Yellow'
  }
  if ($text -match '(?i)(\bcertification READY\b|\blibrary ready\b|^Wrote\b|^All entries terminal\.|^Probe complete\b|^Re-probe complete\b)') {
    return 'Green'
  }
  if ($text -match '^CHECK\b' -or
      $text -match '^(Fetching|Mapping|Using|Resuming|AniList fallback|resuming direct MAL)\b') {
    return 'Cyan'
  }
  if ($text -match '^(MAL page|AniList batch|ani\.zip fallback)\b' -or
      $text -match '^\[cascade\](?:\s|$)') {
    return 'DarkCyan'
  }
  if ($Mode -eq 'probe') { return 'Gray' }
  return 'White'
}

function Invoke-Logged([string[]]$ArgsList, [string]$LogPath, [string]$DisplayMode = 'all') {
  $previousPreference = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  $writer = $null
  try {
    # Keep one buffered file handle for the child lifetime. Add-Content used to reopen and
    # synchronously append the log for every stdout line, which dominated long probe runs.
    $writer = [IO.StreamWriter]::new($LogPath, $true, $utf8NoBom)
    $lineCount = 0
    & node @ArgsList 2>&1 | ForEach-Object {
      $line = "$_"
      if ($DisplayMode -eq 'probe' -and $line -match '^(CHECK|RETRYING)\s+\d+\s') {
        $script:lastSourceIssue = $null
      }
      # A RETRYING verdict keeps the source issue for the parent's RETRYING summary line.
      if ($DisplayMode -eq 'probe' -and $line -match '^RESULT\b' -and $line -notmatch '^RESULT\s+\d+\s+RETRYING\b') {
        $script:lastSourceIssue = $null
      }
      if ($DisplayMode -eq 'probe' -and $line -match '^RetryableUpstreamError: ani_zip_') {
        $script:lastSourceIssue = 'episode mapping service unavailable'
      }
      if ($DisplayMode -eq 'probe' -and $line -match '^\[cascade\]\s+(\S+)\s+TIMEOUT after (\d+)ms(?:\s+[^\d]+(\d+) partial item\(s\))?') {
        $hostName = $Matches[1]
        $elapsedSeconds = [Math]::Round(([double]$Matches[2] / 1000), 1)
        $partialCount = if ($Matches[3]) { [int]$Matches[3] } else { 0 }
        $script:lastSourceIssue = "$hostName search budget reached (${elapsedSeconds}s; $partialCount results retained)"
      }
      if ($DisplayMode -eq 'probe' -and $line -match '^RETRYABLE_PROBE id=(\d+) status=([a-z0-9_]+)$') {
        $script:retryableProbeKey = "$($Matches[1]):$($Matches[2])"
      }
      $writer.WriteLine($line)
      $lineCount++
      $visible = Test-VisibleChildLine $line $DisplayMode
      # CHECK/RESULT lines drive the live NOW pane, so publish those immediately while
      # retaining buffered writes for noisy diagnostics that only belong in the full log.
      if ($visible -or ($lineCount % 32) -eq 0) { $writer.Flush() }
      if ($visible) {
        if ($DisplayMode -eq 'probe' -and $line -match '^(CHECK|RETRYING)\s+\d+\s') { Write-Host '' }
        Write-Host (Format-VisibleChildLine $line $DisplayMode) -ForegroundColor (Get-VisibleChildLineColor $line $DisplayMode)
      }
    }
    return $LASTEXITCODE
  } finally {
    if ($writer) {
      try { $writer.Flush() } finally { $writer.Dispose() }
    }
    $ErrorActionPreference = $previousPreference
  }
}

function Read-CertifiedLibraryInfo {
  $validatorArgs = @(
    '--import', './scripts/shiru-node-hooks.mjs', '--experimental-default-type=module',
    './.local/scripts/library-search-audit.mjs', '--library', $lib,
    '--validate-certified-library', '--require-mal-universe'
  )
  $previousPreference = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $lines = @(& node @validatorArgs 2>&1)
    $validationCode = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previousPreference
  }
  $textLines = @($lines | ForEach-Object { "$_" })
  foreach ($text in $textLines) {
    Write-Host $text -ForegroundColor (Get-VisibleChildLineColor $text 'all')
  }
  if ($textLines.Count -gt 0) {
    [IO.File]::AppendAllText(
      $exportLog,
      (($textLines -join [Environment]::NewLine) + [Environment]::NewLine),
      $utf8NoBom
    )
  }
  if ($validationCode -ne 0) {
    throw "Certified-library preflight failed (exit $validationCode). No probe state was reset."
  }
  try {
    $info = [string]$lines[$lines.Count - 1] | ConvertFrom-Json -ErrorAction Stop
  } catch {
    throw 'Certified-library validator returned no readable summary. No probe state was reset.'
  }
  if ([int]$info.mappedEntries -le 0) {
    throw 'Certified library has no entries. No probe state was reset.'
  }
  return $info
}

function Invoke-BenchmarkJob {
  Write-RunnerState 'running' 'starting'
  $env:SHIRU_BENCHMARK_LAUNCH_TOKEN = $launcherLockToken
  $deadline = (Get-Date).AddMinutes($waitForUpstreamMin)
  $attempt = 0

  if (-not $env:AL_TOKEN -and -not $env:ANILIST_TOKEN -and $tokenFile) {
    if (-not (Test-Path -LiteralPath $tokenFile)) {
      throw "AniList token file disappeared: $tokenFile"
    }
    $env:AL_TOKEN = [IO.File]::ReadAllText($tokenFile).Trim()
  }

  Write-Host "=== Shiru benchmark: MAL popularity top $limit ===" -ForegroundColor Cyan
  Write-Host "Target dir: $progressDir"
  Write-Host ''

  $already = @(
    Get-ChildItem -LiteralPath $progressDir -File -Filter 'probe-*.json' -ErrorAction SilentlyContinue |
      Where-Object { Test-CanonicalProbeFilename $_.Name }
  ).Count
  $manifestPath = Join-Path $progressDir 'benchmark-manifest.json'
  # A published library is reusable only when a completed run manifest already binds it to
  # this source implementation. Export-only/crash leftovers and ResetProbes are regenerated
  # by the current exporter from the versioned raw checkpoints before any new manifest can
  # attribute them to the current commit.
  $reuseLibrary = (Test-Path -LiteralPath $lib) -and
    (Test-Path -LiteralPath $manifestPath) -and -not $probeReset
  if ($already -gt 0 -and -not $probeReset -and -not $reuseLibrary) {
    Write-Host 'Existing probes have no complete immutable run manifest/library. Refusing to overwrite or mix them.' -ForegroundColor Red
    Write-Host 'Use a new -Name, or -ResetProbes only when intentionally retaining this source export.' -ForegroundColor Yellow
    Write-RunnerState 'failed' 'manifest' 1
    return 1
  }

  if ($reuseLibrary) {
    if ($already -gt 0) {
      Write-Host ("[{0:HH:mm:ss}] resuming immutable run - keeping its MAL export ({1} probes)" -f (Get-Date), $already) -ForegroundColor Green
    } else {
      Write-Host ("[{0:HH:mm:ss}] reusing the completed on-disk MAL export after launcher recovery" -f (Get-Date)) -ForegroundColor Green
    }
  } else {
    Write-RunnerState 'running' 'export'
    while ($true) {
      $attempt++
      Write-Host ("[{0:HH:mm:ss}] export attempt {1}" -f (Get-Date), $attempt) -ForegroundColor Yellow
      $exportArgs = @(
        '--import', './scripts/shiru-node-hooks.mjs',
        './.local/scripts/export-mal-top.mjs',
        '--limit', "$limit", '--progress', $progressDir, '--out', $lib
      )
      $code = Invoke-Logged $exportArgs $exportLog 'export'
      if ($code -eq 0 -and (Test-Path -LiteralPath $lib)) { break }
      Write-Host ''
      if ($code -eq 4) {
        Write-Host 'The bounded duplicate-ID budget was exhausted; inspect the saved MAL receipt before changing the budget.' -ForegroundColor Red
        Write-RunnerState 'failed' 'dedup_budget' 4
        return 4
      }
      if ($code -notin @(2, 75)) {
        Write-Host "Exporter failed deterministically (exit $code); refusing to hide it behind an outage retry loop." -ForegroundColor Red
        Write-RunnerState 'failed' 'export_invalid' $code
        return $code
      }
      $remainingSeconds = [int][Math]::Floor(($deadline - (Get-Date)).TotalSeconds)
      if ($remainingSeconds -le 0) {
        Write-Host 'Gave up waiting for a complete direct-MAL benchmark corpus.' -ForegroundColor Red
        Write-RunnerState 'failed' 'export' 1
        return 1
      }
      $retryDelaySeconds = [Math]::Min(300, $remainingSeconds)
      Write-Host 'Direct MAL was incomplete or unavailable; preserving its raw-page checkpoint before retry.' -ForegroundColor DarkYellow
      Write-Host ("Complete pages and mapped batches remain cached. Retrying in {0}s." -f $retryDelaySeconds) -ForegroundColor DarkYellow
      Write-Host ("Waiting until {0:HH:mm} at the latest." -f $deadline) -ForegroundColor DarkGray
      Start-Sleep -Seconds $retryDelaySeconds
      if ((Get-Date) -ge $deadline) {
        Write-Host 'Gave up waiting for a complete direct-MAL benchmark corpus.' -ForegroundColor Red
        Write-RunnerState 'failed' 'export' 1
        return 1
      }
    }
  }

  $libraryInfo = Read-CertifiedLibraryInfo
  $certifiedEntryCount = [int]$libraryInfo.mappedEntries
  if ([int]$libraryInfo.sourceRows -ne $limit) {
    throw "Certified library contains $($libraryInfo.sourceRows) MAL rows, but this launch requested $limit. Use the matching -Limit/-Name or a new run name."
  }
  $ambiguousRowCount = [int]$libraryInfo.ambiguousRows
  Write-Host ("MAL source universe: {0} rows | mapped targets: {1} | no equivalent: {2} | ambiguous: {3}" -f
    $libraryInfo.sourceRows, $certifiedEntryCount, $libraryInfo.unmappedRows,
    $ambiguousRowCount) -ForegroundColor Cyan
  Write-Host ''
  if ($ambiguousRowCount -gt 0) {
    Write-Host ("Source mapping is quarantined: {0} MAL row(s) have multiple AniList candidates." -f $ambiguousRowCount) -ForegroundColor Red
    Write-Host 'No probe state was reset and no release probing was started. Inspect the saved library/evidence, resolve the ambiguous mappings, then rerun.' -ForegroundColor Yellow
    Write-RunnerState 'failed' 'source_ambiguity' 3
    return 3
  }
  Write-Host ("[{0:HH:mm:ss}] library ready" -f (Get-Date)) -ForegroundColor Green

  if ($exportOnly) {
    if ($probeReset) {
      Write-RunnerState 'running' 'resetting_probes'
      Write-Host 'ExportOnly - archiving the old probe ledger after source validation.' -ForegroundColor Yellow
      $resetCode = Invoke-Logged @(
        '--import', './scripts/shiru-node-hooks.mjs', '--experimental-default-type=module',
        './.local/scripts/library-search-audit.mjs', '--library', $lib,
        '--progress', $progressDir, '--require-mal-universe', '--reset'
      ) $log 'reset'
      if ($resetCode -ne 0) {
        Write-RunnerState 'failed' 'resetting_probes' $resetCode
        return $resetCode
      }
    }
    Write-Host 'ExportOnly - not probing.' -ForegroundColor Yellow
    Write-RunnerState 'completed' 'export_only' 0
    return 0
  }

  $probeArgs = @(
    '--import', './scripts/shiru-node-hooks.mjs', '--experimental-default-type=module',
    './.local/scripts/library-search-audit.mjs',
    '--library', $lib, '--progress', $progressDir, '--require-mal-universe'
  )
  if (-not $reuseLibrary) {
    $probeArgs += '--reset'
    if ($probeReset) {
      Write-Host ("[{0:HH:mm:ss}] probe reset: retaining source; archiving the old probe ledger" -f (Get-Date)) -ForegroundColor Yellow
    } else {
      Write-Host ("[{0:HH:mm:ss}] probing all entries - this runs for hours" -f (Get-Date)) -ForegroundColor Yellow
    }
  } else {
    Write-Host ("[{0:HH:mm:ss}] resuming - {1} entries already probed, not resetting" -f (Get-Date), $already) -ForegroundColor Yellow
  }
  $probeArgs += '--probe-all'
  # A retry window belongs to the exact entry/status pair. Remember every key seen during
  # this run so alternating source/metadata failures cannot reset either deadline forever.
  $probeRetryStates = @{}
  while ($true) {
    Write-RunnerState 'running' 'probing'
    $script:retryableProbeKey = $null
    $script:lastSourceIssue = $null
    $probeCode = Invoke-Logged $probeArgs $log 'probe'
    # Reset is a one-shot initialization. Reusing it here would archive the checkpoint that
    # tells the resumed runner exactly which entry still needs source or metadata evidence.
    $probeArgs = @($probeArgs | Where-Object { $_ -ne '--reset' })
    if ($probeCode -ne 75) { break }
    $currentRetryKey = if ($script:retryableProbeKey) { $script:retryableProbeKey } else { 'unknown' }
    if (-not $probeRetryStates.ContainsKey($currentRetryKey)) {
      $probeRetryStates[$currentRetryKey] = [pscustomobject]@{
        Deadline = (Get-Date).AddMinutes($waitForUpstreamMin)
        Attempt = 0
      }
    }
    $retryState = $probeRetryStates[$currentRetryKey]
    $retryState.Attempt++
    $retryDelaySec = [int][Math]::Min(60, 15 * [Math]::Pow(2, [Math]::Min(2, $retryState.Attempt - 1)))
    $retryId = ($currentRetryKey -split ':')[0]
    if ((Get-Date).AddSeconds($retryDelaySec) -gt $retryState.Deadline) {
      # Retries are spent: this is the point a source or metadata hole becomes NOT PASS.
      $retryStatus = ($currentRetryKey -split ':', 2)[1]
      $verdictCode = if ($retryStatus -eq 'unproven_metadata_failure') { 'metadata_unavailable' } else { 'source_timeout' }
      $verdictMessage = "  NOT PASS #$retryId reason=$verdictCode | retry deadline reached; checkpoint stays resumable"
      Write-Host $verdictMessage -ForegroundColor Red
      [IO.File]::AppendAllText($log, ($verdictMessage + [Environment]::NewLine), $utf8NoBom)
      Write-Host 'Probe evidence remained unavailable through the retry deadline; valid checkpoints remain resumable.' -ForegroundColor Red
      break
    }
    Write-RunnerState 'running' 'waiting_for_probe_evidence'
    $retryReason = if ($script:lastSourceIssue) { $script:lastSourceIssue } else { 'source or metadata evidence unavailable' }
    $retryMessage = "  RETRYING #$retryId in ${retryDelaySec}s | $retryReason | attempt $($retryState.Attempt + 1)"
    Write-Host $retryMessage -ForegroundColor Cyan
    [IO.File]::AppendAllText($log, ($retryMessage + [Environment]::NewLine), $utf8NoBom)
    Start-Sleep -Seconds $retryDelaySec
  }
  Write-Host ''
  Write-Host ("[{0:HH:mm:ss}] probe finished (exit {1})" -f (Get-Date), $probeCode) -ForegroundColor Green

  $reportPath = Join-Path $progressDir 'benchmark-verification-report.json'
  Write-Host ("[{0:HH:mm:ss}] generating immutable verification report" -f (Get-Date)) -ForegroundColor Cyan
  Write-RunnerState 'running' 'reporting'
  $reportCode = Invoke-Logged @(
    '--experimental-default-type=module', './scripts/seasonal-benchmark-report.mjs',
    '--dir', $progressDir, '--library', $lib,
    '--out', $reportPath, '--require-current-source', '--require-mal-universe', '--expect', "$limit"
  ) $log 'report'
  if ($reportCode -eq 0) {
    Write-Host "Verification certification READY -> $reportPath" -ForegroundColor Green
  } else {
    Write-Host "Verification certification NOT READY (exit $reportCode) -> $reportPath" -ForegroundColor Yellow
    Write-Host 'Resolve ambiguity or contradictions before making a public accuracy claim.' -ForegroundColor Yellow
  }
  # Exit 2 from --probe-all means the completed corpus contains ordinary misses; coverage
  # is measured by the report and is not itself a runner failure. Unexpected probe failures
  # still take precedence because their corpus may be incomplete.
  $finalCode = if ($probeCode -eq 0 -or $probeCode -eq 2) { $reportCode } else { $probeCode }
  if ($finalCode -eq 0) {
    Write-RunnerState 'completed' 'finished' 0
  } else {
    Write-RunnerState 'failed' 'finished' $finalCode
  }
  return $finalCode
}

$jobExitCode = 1
$lockTaken = $false
try {
  Take-LauncherLock
  $lockTaken = $true
  $jobExitCode = [int](Invoke-BenchmarkJob)
} catch {
  $message = "Unhandled launcher error: $_"
  try { Add-Content -LiteralPath $log -Value $message -Encoding UTF8 } catch { }
  if ($lockTaken) { Write-RunnerState 'failed' 'powershell_exception' 1 }
  Write-Host $message -ForegroundColor Red
  $jobExitCode = 1
} finally {
  if ($lockTaken) { Release-LauncherLock }
}
exit $jobExitCode
