<#
.SYNOPSIS
  Frozen-library certified targeted run: strict probe of a list of AniList IDs, then the strict
  report and its binary PASS / NOT PASS headline. Never re-exports the MAL list.

.DESCRIPTION
  Runs on Windows PowerShell 5.1 and PowerShell 7. Validates everything first, then opens a
  visible window that runs, from the pinned -Workspace:

    1. .local/scripts/library-search-audit.mjs --certified-probe-ids, retried automatically on
       exit 75 (deferred rows remain; a rerun resumes from the checkpoints), on transient
       errors (EPERM/EACCES/EBUSY/ETIMEDOUT/ECONNRESET/... in that pass's last 15 lines) and on V8 heap
       exhaustion (its FATAL line anywhere in the pass), up to -MaxProbeAttempts passes;
    2. scripts/seasonal-benchmark-report.mjs --require-current-source (READY exits 0, NOT READY
       exits 2; both write the report), retried only on transient errors;
    3. the binary headline (scripts/benchmark-certified-targets.mjs headline).

  With -ParentLedger it also writes the reconcile config template (<Progress>-reconcile.json
  with its scope and READY receipt) before probing, which refuses any ID the reconcile could
  not promote. The reconcile itself stays a separate, deliberate step:
    node scripts/benchmark-targeted-ledger-reconcile.mjs <Progress>-reconcile.json

  -Scope full is the whole catalog: every mapped entry of the frozen library (9,655). Without
  -Ids the launcher builds the list as <Progress>-ids.json (benchmark-certified-targets.mjs
  full-ids); with -Ids the list must be exactly that set. The runner still gets it through
  --certified-probe-ids, so the strict report carries run.targetedScope, and the reconcile
  template is mode full_run: every mapped row's status comes from this run, retained proofs
  included (a retained proof that fails is a regression, not an abort). A full scope probes
  with a larger heap (-ProbeHeapMb 3072) and up to 24 passes unless told otherwise.

  -Lanes N (1-4, default 1) probes with N worker processes (.local/scripts/benchmark-lanes.mjs): one
  row's search cascade at a time, as in a serial run, with the other rows' target build, delivery walk,
  metadata and retry waits overlapping it. Rows, evidence and verdicts do not depend on N; it only pays
  when the machine has spare CPU (the cascade holder keeps normal priority, the others run below it).

  -Concurrency N (1-16, default 1) probes up to N shows at once in ONE process (one copy of the
  modules and the library; each show in its own AsyncLocalStorage context, scripts/strict-show-context.mjs).
  nyaa keeps the run's one politeness budget and Anime Tosho's feed is bounded to 1 attempt/s; rows,
  evidence and verdicts do not depend on N. Use either -Lanes or -Concurrency, not both.

  -EgressPool decodo-dc (benchmark only, opt-in) sends nyaa, sukebei and feed.animetosho.net through
  -EgressSize K (1-100, default 20) fixed Decodo datacenter IPs (credentials from the gitignored
  .local\decodo\credentials-dc.json, never printed), each IP at the laptop's own politeness (nyaa: at most
  2 in flight and 600 ms between starts per IP); each request goes out on the IP that can start it soonest,
  and a run (and each resumed pass) leases the NEXT free block of K ports, so consecutive runs use
  different IPs. If nyaa's not-served rate (429, 5xx, its search backend's error 400, timeouts) rises clearly
  above its baseline the run lowers the number of active IPs (and shows in flight) step by step, and raises
  it again after a clean window (logged as [egress-adapt]); a 429 or Retry-After steps down at once and holds
  every IP's new nyaa requests until the throttled IP may start again (a throttled request never moves to
  another IP). -EgressNyaaRate (1-20, default 5) caps nyaa starts per second across ALL IPs of the run. It runs with -Concurrency (not -Lanes), keeps a run traffic cap
  (-EgressTrafficCapMB, default 300; the probe exits 76 when it is reached and the run resumes with
  -Resume and a higher cap), keeps each .torrent in the cross-run store D:\Projekty\Shiru\.local\torrent-store
  and lists SeaDex once per run. Rows and verdicts do not depend on it. The Electron app never uses a proxy.
  The traffic ledger (<Progress>\egress-traffic.json) is written as the meter grows, so a pass that dies
  (out of heap, killed) still counts toward the cap. Each fixed-IP port is leased machine-wide
  (.local\decodo\leases): a second pooled run at the same time simply takes the next free block (an
  explicit -EgressFirstPort range fails closed on a held port). -TorrentStore <dir> gives the run family
  its own .torrent store.

  -Processes P (1-8) probes with P processes, each a full engine with -Concurrency shows at once and its
  own disjoint block of the run's IPs (.local/scripts/benchmark-processes.mjs): the pending IDs are split
  once (position i goes to process i mod P), one coordinator keeps the derived views and paces the hosts
  that leave from this machine's own IP (ani.zip, trackers, releases.moe, TsukiHime, Torrentio, AT
  storage: at most 4 in flight per host, with a start gap) for every process at once. A crashed process
  never stops the others; the pass exits 75 and the next pass resumes the pending rows. With -EgressPool
  and no explicit -Processes/-Concurrency/-EgressSize the measured fast defaults apply (P=2,
  N=12 per process, K=20).

  -ReuseFrom <dir> (pinned mode) answers every probe request from an earlier run's response store
  (<that run's Progress>, or its responses\ directory) before asking the network, so a rerun on any
  commit sees identical answers; -MaxResponseAge (e.g. 7d, 12h, 90m) reuses only answers younger than
  that, fixed when this run's store is created. Every run keeps its own store in <Progress>\responses\
  (each answer it was served, content-addressed), so a resumed pass refetches only what is missing.

  -ReportWorkers N (1-32; default: logical CPUs minus 1, at most 8) splits the strict report's per-row
  work over N processes (seasonal-benchmark-report.mjs --workers N): N replay workers beside at least N
  offline re-execution lanes. The report itself does not depend on N; it is byte-identical apart from
  its timing and scheduling fields (generatedAt, run.strictReexecution.durationMs and .lanes) and its
  progress lines. -ReportWorkers 1 is the single-process report.
  -ReportWhere daytona runs the strict report on one Daytona box instead of this machine
  (.local/daytona/tools/shiru_bench/report_remote.py: the workspace's HEAD with its own line endings,
  the progress directory uploaded, the same report command and flags; workers capped at the box's 4
  vCPU). The report re-executes stored answers only, so its verdicts do not depend on where it runs
  (proof: final-fe110004-snap, .local/daytona/README-pool.md). Same three attempts; a box-side
  infrastructure failure (exit 75) or no Daytona headroom (exit 3) is retried like a transient error.
  -DaytonaTools / -DaytonaPython name the tools directory and its venv python. Default: local.

  Outputs sit beside the progress directory: <Progress>-probe.log, -probe.exit,
  -report.json, -report.log, -report.exit. Monitor a running window read-only with
    node scripts/benchmark-certified-targets.mjs status --progress <Progress> --ids <ids.json>

  See docs/benchmark-completion-plan.md, "Live targeted run" and "Full live run".

.EXAMPLE
  ./scripts/run-certified-targets.ps1 -Workspace D:/Projekty/Shiru-live-b0296df9 `
    -Library D:/Projekty/Shiru-benchmark-seeder-proof/.local/downloads/mal-top-seeder-proof-v4/library-all.json `
    -Ids D:/runs/promotable-ids.json -Progress D:/runs/promotable-v1 `
    -ParentLedger D:/Projekty/Shiru/.local/tv-remediation-2026-09-09/full-mal-ledger-after-oversize-nonext4-v1.json

.EXAMPLE
  ./scripts/run-certified-targets.ps1 -Scope full -Workspace D:/Projekty/Shiru-live-b0296df9 `
    -Library D:/Projekty/Shiru-benchmark-seeder-proof/.local/downloads/mal-top-seeder-proof-v4/library-all.json `
    -Progress D:/runs/full-v1 `
    -ParentLedger D:/Projekty/Shiru/.local/tv-remediation-2026-09-09/full-mal-ledger-after-oversize-nonext4-v1.json
#>
param(
    [Parameter(Mandatory = $true)][string]$Workspace,
    [Parameter(Mandatory = $true)][string]$Library,
    # Required for -Scope targeted; for -Scope full it defaults to <Progress>-ids.json.
    [string]$Ids = '',
    [Parameter(Mandatory = $true)][string]$Progress,
    [ValidateSet('targeted', 'full')][string]$Scope = 'targeted',
    [string]$ParentLedger = '',
    # Continue an interrupted run in its existing progress directory.
    [switch]$Resume,
    # Validate and print the plan; create nothing and start nothing.
    [switch]$Check,
    [ValidateRange(1, 50)][int]$MaxProbeAttempts = 8,
    [ValidateRange(512, 8192)][int]$ProbeHeapMb = 1536,
    # Probe worker processes (.local/scripts/benchmark-lanes.mjs). Lanes overlap each row's
    # non-search work (target build, delivery walk, metadata, scrapes, retry waits) while
    # search cascades still run one at a time; rows and verdicts do not depend on it.
    [ValidateRange(1, 4)][int]$Lanes = 1,
    # Shows probed at once in one process (library-search-audit.mjs --concurrency); rows and verdicts do not depend on it.
    [ValidateRange(1, 16)][int]$Concurrency = 1,
    # Probe processes (speed pass S2): each a full engine with -Concurrency shows at once and its own IPs.
    [ValidateRange(1, 8)][int]$Processes = 1,
    # Benchmark-only egress pool (library-search-audit.mjs --egress-pool): '' (none, the default) or decodo-dc.
    [ValidateSet('', 'decodo-dc')][string]$EgressPool = '',
    [ValidateRange(1, 100)][int]$EgressSize = 20,
    [ValidateRange(1, 100000)][int]$EgressTrafficCapMB = 300,
    # The run-wide ceiling on nyaa/sukebei starts per second across every egress IP (nyaa's search backend is one).
    [ValidateRange(1, 20)][int]$EgressNyaaRate = 5,
    # The first fixed-IP port of this run's range (default: the credentials' first). Each port is leased
    # machine-wide, so a second pooled run at once must use a disjoint range (e.g. 10011 for K=10).
    [ValidateRange(0, 65535)][int]$EgressFirstPort = 0,
    # The cross-run .torrent store (default: SHIRU_TORRENT_STORE, else D:\Projekty\Shiru\.local\torrent-store).
    [string]$TorrentStore = '',
    # Pinned mode: an earlier run's progress directory (or its responses\ store) answers first.
    [string]$ReuseFrom = '',
    # With -ReuseFrom: reuse only answers younger than this (an integer with ms, s, m, h or d).
    [string]$MaxResponseAge = '',
    # The frozen 10,000-row MAL library every ledger is pinned to. Change only for a new freeze.
    [string]$LibrarySha256 = '6bf041733d45bb7b349ff3f81e6255e1ef436a9d77aeeae1756f394b1984f9a4',
    # Strict report processes (seasonal-benchmark-report.mjs --workers); default: logical CPUs minus 1, at most 8.
    [ValidateRange(1, 32)][int]$ReportWorkers = 1,
    # Where the strict report runs: local (this machine) or daytona (one Daytona box, report_remote.py).
    [ValidateSet('local', 'daytona')][string]$ReportWhere = 'local',
    [string]$DaytonaTools = 'D:\Projekty\Shiru\.local\daytona\tools',
    [string]$DaytonaPython = 'D:\Projekty\Shiru\.local\daytona\venv\Scripts\python.exe',
    # Skip the end-of-run transient retry (a live run probes its silent-swarm misses once more by default).
    [switch]$NoTransientRetry,
    [switch]$WorkerWindow
)
$ErrorActionPreference = 'Stop'
$transient = 'EPERM|EACCES|EBUSY|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|socket hang up'
# A probe process that runs out of heap is restarted like a transient failure: every finished
# row is an atomic checkpoint, so the next pass resumes after the last one. V8 prints its FATAL
# line before a native stack trace that runs to 50+ lines, so the marker is watched on every
# line of the current pass as it streams, never looked for in a log tail. Anchored to V8's own
# FATAL line, so a probe log line that merely mentions the heap never counts.
$heapExhausted = '^FATAL ERROR: .*(heap out of memory|Reached heap limit)'
$fullScope = $Scope -eq 'full'
if ($fullScope) {
    if (-not $PSBoundParameters.ContainsKey('MaxProbeAttempts')) { $MaxProbeAttempts = 24 }
    if (-not $PSBoundParameters.ContainsKey('ProbeHeapMb')) { $ProbeHeapMb = 3072 }
}
if (-not $PSBoundParameters.ContainsKey('ReportWorkers')) {
    $ReportWorkers = [Math]::Max(1, [Math]::Min(8, [Environment]::ProcessorCount - 1))
}
$reconcileMode = 'selection_promotion'
if ($fullScope) { $reconcileMode = 'full_run' }

$Workspace = [IO.Path]::GetFullPath($Workspace).TrimEnd('\', '/')
$Library = [IO.Path]::GetFullPath($Library)
$Progress = [IO.Path]::GetFullPath($Progress).TrimEnd('\', '/')
if (-not $Ids) {
    if (-not $fullScope) { throw '-Ids is required for -Scope targeted (-Scope full builds <Progress>-ids.json)' }
    $Ids = "$Progress-ids.json"
}
$Ids = [IO.Path]::GetFullPath($Ids)
if ($ParentLedger) { $ParentLedger = [IO.Path]::GetFullPath($ParentLedger) }
if ($MaxResponseAge -and -not $ReuseFrom) { throw '-MaxResponseAge needs -ReuseFrom' }
# Speed pass S6: the measured fast defaults of a pooled run (see .local/determinism-2026-10-19/speed).
$fastProcesses = 2
$fastConcurrency = 12
if ($EgressPool -and -not $PSBoundParameters.ContainsKey('Processes') -and -not $PSBoundParameters.ContainsKey('Concurrency') -and $Lanes -le 1) {
    $Processes = $fastProcesses
    $Concurrency = $fastConcurrency
}
if ($Lanes -gt 1 -and $Concurrency -gt 1) { throw 'Choose -Lanes or -Concurrency, not both' }
if ($Lanes -gt 1 -and $Processes -gt 1) { throw 'Choose -Lanes or -Processes, not both' }
if ($EgressPool -and $EgressSize -lt $Processes) { throw "-EgressSize $EgressSize is smaller than -Processes $($Processes): each process needs its own IPs" }
if ($EgressPool -and $Lanes -gt 1) { throw '-EgressPool runs in one process: use -Concurrency, not -Lanes' }
if (-not $EgressPool -and ($PSBoundParameters.ContainsKey('EgressSize') -or $PSBoundParameters.ContainsKey('EgressTrafficCapMB') -or $PSBoundParameters.ContainsKey('EgressNyaaRate') -or $EgressFirstPort -or $TorrentStore)) { throw '-EgressSize, -EgressTrafficCapMB, -EgressNyaaRate, -EgressFirstPort and -TorrentStore need -EgressPool' }
if ($TorrentStore) { $TorrentStore = [IO.Path]::GetFullPath($TorrentStore) }
if ($MaxResponseAge -and $MaxResponseAge -notmatch '^\d+(ms|s|m|h|d)?$') { throw "-MaxResponseAge must be an integer with ms, s, m, h or d: $MaxResponseAge" }
$reuseStore = ''
if ($ReuseFrom) {
    $ReuseFrom = [IO.Path]::GetFullPath($ReuseFrom).TrimEnd('\', '/')
    $reuseStore = $ReuseFrom
    if (-not (Test-Path -LiteralPath (Join-Path $reuseStore 'store.json'))) { $reuseStore = Join-Path $ReuseFrom 'responses' }
    if (-not (Test-Path -LiteralPath (Join-Path $reuseStore 'store.json'))) { throw "-ReuseFrom has no response store: $ReuseFrom" }
}
# A live run probes its silent-swarm misses once more after the main pass; a pinned rerun's answers stay frozen.
$transientRetry = -not $NoTransientRetry -and -not $ReuseFrom
$helper = Join-Path $PSScriptRoot 'benchmark-certified-targets.mjs'
$runLibrary = Join-Path $Progress 'library-all.json'
$probeLog = "$Progress-probe.log"
$reportLog = "$Progress-report.log"
$reportPath = "$Progress-report.json"
$reconcilePath = "$Progress-reconcile.json"

$node = 'C:\nvm4w\nodejs\node.exe'   # part of the run fingerprint on this machine
if (-not (Test-Path -LiteralPath $node)) { $node = (Get-Command node -CommandType Application | Select-Object -First 1).Source }
if (-not $node) { throw 'node not found' }

function Get-Sha256File([string]$Path) { (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() }

function Invoke-Node([string[]]$Arguments) {
    # Captures stdout lines; a native stderr line must not become a terminating error on 5.1.
    $saved = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try { $out = & $node @Arguments 2>&1 | ForEach-Object { "$_" } } finally { $ErrorActionPreference = $saved }
    [pscustomobject]@{ Code = $LASTEXITCODE; Text = ($out -join "`n") }
}

$script:LoggedPassMatched = $false
$script:LoggedPassTail = New-Object 'System.Collections.Generic.Queue[string]'
function Invoke-Logged([string]$Log, [string[]]$Arguments, [string]$Watch = '', [string]$Exe = '') {
    # Streams to the window and to a UTF-8 (no BOM) log; returns the Node exit code. When
    # -Watch is given, $script:LoggedPassMatched says whether any line of this pass matched it.
    # $script:LoggedPassTail keeps this pass's last 15 lines (Get-PassTail), so an earlier
    # pass's transient error in the shared log can never excuse a later pass's failure.
    $script:LoggedPassMatched = $false
    $script:LoggedPassTail = New-Object 'System.Collections.Generic.Queue[string]'
    $runExe = $node
    if ($Exe) { $runExe = $Exe }   # (PowerShell names are case-insensitive: never reuse $exe here)
    $writer = New-Object IO.StreamWriter($Log, $true, (New-Object Text.UTF8Encoding($false)))
    $saved = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & $runExe @Arguments 2>&1 | ForEach-Object {
            $line = "$_"
            if ($Watch -and $line -match $Watch) { $script:LoggedPassMatched = $true }
            $script:LoggedPassTail.Enqueue($line)
            while ($script:LoggedPassTail.Count -gt 15) { [void]$script:LoggedPassTail.Dequeue() }
            $writer.WriteLine($line)
            $writer.Flush()
            Write-Host $line
        }
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $saved
        $writer.Dispose()
    }
    return $code
}

function Get-PassTail {
    # The last 15 lines of the most recent Invoke-Logged pass only.
    @($script:LoggedPassTail) -join "`n"
}

# ---- Validation (every mode) -------------------------------------------------------------
if (-not (Test-Path -LiteralPath (Join-Path $Workspace '.local\scripts\library-search-audit.mjs'))) { throw "Not a Shiru checkout with the runner: $Workspace" }
$dirty = git -C $Workspace status --porcelain
if ($LASTEXITCODE -ne 0) { throw "git status failed in $Workspace" }
if ($dirty) { throw "Workspace is not clean; the runner refuses a dirty tree: $Workspace" }
$head = (git -C $Workspace rev-parse HEAD).Trim()
if ($head -notmatch '^[0-9a-f]{40}$') { throw "Workspace HEAD unreadable: $Workspace" }
if (-not (Test-Path -LiteralPath $Library)) { throw "Library missing: $Library" }
$libraryHash = Get-Sha256File $Library
if ($libraryHash -ne $LibrarySha256) { throw "Library sha256 $libraryHash is not the frozen $LibrarySha256" }
if (Test-Path -LiteralPath $reportPath) { throw "Report already exists: $reportPath" }
$remoteReport = ''
if ($ReportWhere -eq 'daytona') {
    $remoteReport = Join-Path $DaytonaTools 'shiru_bench\report_remote.py'
    if (-not (Test-Path -LiteralPath $DaytonaPython)) { throw "-ReportWhere daytona: -DaytonaPython missing: $DaytonaPython" }
    if (-not (Test-Path -LiteralPath $remoteReport)) { throw "-ReportWhere daytona: no report_remote.py under -DaytonaTools: $DaytonaTools" }
}
$boxWorkers = [Math]::Min(4, $ReportWorkers)
# The list every check below reads. -Check of a full scope whose list is not written yet
# validates a throwaway copy in TEMP and deletes it; a launch writes the real one.
$idsToCheck = $Ids
$idsBuilt = $false
$tempIds = ''
if ($fullScope -and -not (Test-Path -LiteralPath $Ids)) {
    if ($Resume) { throw "-Resume needs the run's ID list: $Ids missing" }
    if ($Check) {
        $tempIds = Join-Path ([IO.Path]::GetTempPath()) ('shiru-full-ids-' + [Guid]::NewGuid().ToString('N') + '.json')
        $idsToCheck = $tempIds
    }
    $built = Invoke-Node @($helper, 'full-ids', '--library', $Library, '--sha256', $LibrarySha256, '--out', $idsToCheck)
    if ($built.Code -ne 0) { throw "Full ID list refused: $($built.Text)" }
    $idsBuilt = $true
}
if (-not (Test-Path -LiteralPath $idsToCheck)) { throw "IDs file missing: $Ids" }
try {
    $idCheckArgs = @($helper, 'check-ids', '--library', $Library, '--ids', $idsToCheck)
    if ($fullScope) { $idCheckArgs += @('--full', '1') }
    $idCheck = Invoke-Node $idCheckArgs
    if ($idCheck.Code -ne 0) { throw "IDs refused: $($idCheck.Text)" }
    $idCount = ($idCheck.Text | ConvertFrom-Json).ids
    if ($Resume) {
        if (-not (Test-Path -LiteralPath $runLibrary)) { throw "-Resume needs an existing run: $runLibrary missing" }
        if ((Get-Sha256File $runLibrary) -ne $LibrarySha256) { throw "Run library changed: $runLibrary" }
    } elseif (Test-Path -LiteralPath $Progress) {
        throw "Progress directory already exists: $Progress (pass -Resume to continue it)"
    }
    $writeTemplate = $false
    if ($ParentLedger) {
        if (-not (Test-Path -LiteralPath $ParentLedger)) { throw "Parent ledger missing: $ParentLedger" }
        if (-not (Test-Path -LiteralPath $reconcilePath)) {
            $templateArgs = @($helper, 'reconcile-config', '--workspace', $Workspace, '--ledger', $ParentLedger,
                '--library', $runLibrary, '--ids', $idsToCheck, '--run', $Progress, '--report', $reportPath, '--prefix', $Progress,
                '--mode', $reconcileMode, '--check', '1')
            $template = Invoke-Node $templateArgs
            if ($template.Code -ne 0) { throw "Reconcile template refused: $($template.Text)" }
            $writeTemplate = $true
        }
    }

    if ($Check) {
        Write-Output 'CHECK OK - nothing created or started'
        Write-Output "  workspace  $Workspace @ $head"
        Write-Output "  library    $Library (sha256 $libraryHash)"
        Write-Output "  scope      $Scope"
        Write-Output "  ids        $Ids ($idCount IDs$(if ($idsBuilt) { '; built on launch' }))"
        Write-Output "  progress   $Progress$(if ($Resume) { ' (resume)' })"
        Write-Output "  probe      up to $MaxProbeAttempts passes, heap $ProbeHeapMb MB, $Lanes lane(s), $Processes process(es) x $Concurrency show(s) at once"
        if ($EgressPool) { Write-Output "  egress     $EgressPool, $EgressSize IP(s) ($(if ($EgressFirstPort) { "from dc-$EgressFirstPort" } else { 'the next free block' })), traffic cap $EgressTrafficCapMB MB, nyaa at most $EgressNyaaRate starts/s run-wide (benchmark only)" }
        if ($ReuseFrom) { Write-Output "  answers    pinned: reuse $reuseStore$(if ($MaxResponseAge) { " (younger than $MaxResponseAge)" })" }
        else { Write-Output '  answers    live (stored in <Progress>\responses)' }
        Write-Output "  retry      $(if ($transientRetry) { 'once after the main pass: miss rows whose magnet swarm did not answer (--transient-retry)' } else { 'none' })"
        if ($ReportWhere -eq 'daytona') { Write-Output "  report     $reportPath ($boxWorkers worker process(es)) on a Daytona box ($remoteReport)" }
        else { Write-Output "  report     $reportPath ($ReportWorkers worker process(es))" }
        Write-Output "  node       $node"
        if ($ParentLedger) { Write-Output "  reconcile  $reconcilePath ($reconcileMode)$(if (-not $writeTemplate) { ' (exists)' })" }
        exit 0
    }
} finally {
    if ($tempIds -and (Test-Path -LiteralPath $tempIds)) { Remove-Item -LiteralPath $tempIds }
}

# ---- Visible window ----------------------------------------------------------------------
if (-not $WorkerWindow) {
    $shellPath = (Get-Process -Id $PID).Path
    $quote = { param($value) '"' + $value + '"' }
    $launchArgs = @('-NoLogo', '-NoProfile', '-NoExit', '-ExecutionPolicy', 'Bypass', '-File', (& $quote $PSCommandPath), '-WorkerWindow',
        '-Workspace', (& $quote $Workspace), '-Library', (& $quote $Library), '-Ids', (& $quote $Ids), '-Progress', (& $quote $Progress),
        '-Scope', $Scope, '-MaxProbeAttempts', $MaxProbeAttempts, '-ProbeHeapMb', $ProbeHeapMb, '-LibrarySha256', $LibrarySha256,
        '-Lanes', $Lanes, '-Concurrency', $Concurrency, '-Processes', $Processes, '-ReportWorkers', $ReportWorkers)
    if ($ParentLedger) { $launchArgs += @('-ParentLedger', (& $quote $ParentLedger)) }
    if ($EgressPool) { $launchArgs += @('-EgressPool', $EgressPool, '-EgressSize', $EgressSize, '-EgressTrafficCapMB', $EgressTrafficCapMB, '-EgressNyaaRate', $EgressNyaaRate) }
    if ($EgressFirstPort) { $launchArgs += @('-EgressFirstPort', $EgressFirstPort) }
    if ($TorrentStore) { $launchArgs += @('-TorrentStore', (& $quote $TorrentStore)) }
    if ($ReuseFrom) { $launchArgs += @('-ReuseFrom', (& $quote $ReuseFrom)) }
    if ($MaxResponseAge) { $launchArgs += @('-MaxResponseAge', $MaxResponseAge) }
    if ($ReportWhere -eq 'daytona') { $launchArgs += @('-ReportWhere', 'daytona', '-DaytonaTools', (& $quote $DaytonaTools), '-DaytonaPython', (& $quote $DaytonaPython)) }
    if ($NoTransientRetry) { $launchArgs += '-NoTransientRetry' }
    if ($Resume) { $launchArgs += '-Resume' }
    Start-Process -FilePath $shellPath -ArgumentList $launchArgs -WorkingDirectory $Workspace -WindowStyle Normal | Out-Null
    Write-Output "Opened the certified $Scope run window: $idCount IDs -> $Progress"
    Write-Output "Monitor (read-only): node scripts/benchmark-certified-targets.mjs status --progress `"$Progress`" --ids `"$Ids`""
    exit 0
}

try { $Host.UI.RawUI.WindowTitle = "Shiru certified $Scope run - $(Split-Path -Leaf $Progress)" } catch {}
if (-not $Resume) {
    New-Item -ItemType Directory -Path $Progress | Out-Null
    Copy-Item -LiteralPath $Library -Destination $runLibrary
    if ((Get-Sha256File $runLibrary) -ne $LibrarySha256) { throw 'Library copy does not match the frozen hash' }
}
if ($writeTemplate) {
    $template = Invoke-Node @($helper, 'reconcile-config', '--workspace', $Workspace, '--ledger', $ParentLedger,
        '--library', $runLibrary, '--ids', $Ids, '--run', $Progress, '--report', $reportPath, '--prefix', $Progress,
        '--mode', $reconcileMode)
    if ($template.Code -ne 0) { throw "Reconcile template refused: $($template.Text)" }
    Write-Host "Reconcile template ($reconcileMode): $reconcilePath"
}
Set-Location -LiteralPath $Workspace
$hook = ([Uri](Join-Path $Workspace 'scripts\shiru-node-hooks.mjs')).AbsoluteUri
Write-Host "Workspace $Workspace @ $head; $Scope scope, $idCount IDs; progress $Progress"
Write-Host "Monitor from another shell (read-only): node scripts/benchmark-certified-targets.mjs status --progress `"$Progress`" --ids `"$Ids`""

# ---- 1. Probe ----------------------------------------------------------------------------
# Probe passes until the scan is traversed (0 or 2), resuming on exit 75 and on transient errors.
# $Extra goes on every pass's command line (the transient retry's --transient-retry).
function Invoke-ProbePasses([string]$Label, [string[]]$Extra = @()) {
$probeCode = 1
for ($attempt = 1; $attempt -le $MaxProbeAttempts; $attempt++) {
    # The status monitor (benchmark-certified-targets.mjs) reads this marker; the retry's passes say so on the next line.
    Write-Host "=== probe pass $attempt/$MaxProbeAttempts $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ==="
    if ($Label -ne 'probe') { Write-Host "($Label pass: $($Extra -join ' '))" }
    $probeArgs = @("--max-old-space-size=$ProbeHeapMb", '--import', $hook, '--experimental-default-type=module',
        '.local/scripts/library-search-audit.mjs', '--library', $runLibrary, '--progress', $Progress,
        '--require-mal-universe', '--certified-probe-ids', $Ids) + $Extra
    if ($Lanes -gt 1) { $probeArgs += @('--lanes', $Lanes) }
    if ($Concurrency -gt 1) { $probeArgs += @('--concurrency', $Concurrency) }
    if ($Processes -gt 1) { $probeArgs += @('--processes', $Processes) }
    if ($EgressPool) { $probeArgs += @('--egress-pool', $EgressPool, '--egress-size', $EgressSize, '--egress-traffic-cap-mb', $EgressTrafficCapMB, '--egress-nyaa-rate', $EgressNyaaRate) }
    if ($EgressFirstPort) { $probeArgs += @('--egress-first-port', $EgressFirstPort) }
    if ($TorrentStore) { $probeArgs += @('--torrent-store', $TorrentStore) }
    if ($ReuseFrom) { $probeArgs += @('--reuse-from', $ReuseFrom) }
    if ($MaxResponseAge) { $probeArgs += @('--max-response-age', $MaxResponseAge) }
    $probeCode = Invoke-Logged $probeLog $probeArgs -Watch $heapExhausted
    $passHeapExhausted = $script:LoggedPassMatched
    if ($probeCode -eq 0 -or $probeCode -eq 2) { break }   # traversed: 0 all PASS-able, 2 misses remain
    if ($probeCode -eq 76) {
        # The egress pool stopped the run (its traffic cap, or every egress retired): no further pass helps.
        "$probeCode" | Set-Content -LiteralPath "$Progress-probe.exit" -Encoding ascii
        throw "The egress pool stopped the probe (exit 76: traffic cap reached or every egress retired; see $Progress\egress-traffic.json). Rerun with -Resume (and a higher -EgressTrafficCapMB) to continue."
    }
    if ($passHeapExhausted) { Write-Host "probe pass $attempt ran out of heap (V8 FATAL ERROR in this pass)" }
    if ($probeCode -ne 75 -and -not $passHeapExhausted -and (Get-PassTail) -notmatch $transient) {
        "$probeCode" | Set-Content -LiteralPath "$Progress-probe.exit" -Encoding ascii
        throw "Probe failed (exit $probeCode) with a non-transient error; see $probeLog"
    }
    if ($attempt -lt $MaxProbeAttempts) {
        $wait = if ($probeCode -eq 75) { 60 } else { [Math]::Min(15 * $attempt, 120) }
        Write-Host "probe exit $probeCode (retryable); next pass in $wait s"
        Start-Sleep -Seconds $wait
    }
}
if ($probeCode -ne 0 -and $probeCode -ne 2) {
    "$probeCode" | Set-Content -LiteralPath "$Progress-probe.exit" -Encoding ascii
    throw "Probe ($Label) still exit $probeCode after $MaxProbeAttempts passes; rerun with -Resume to continue the deferred rows."
}
return $probeCode
}
$probeCode = Invoke-ProbePasses 'probe'
# 1b. The app asks a silent swarm again at its next poll: once the scan is traversed, every miss row whose
# delivery walk ended a release on a magnet swarm that served no metadata is probed once more, with only
# that silence asked again (scripts/strict-transient-retry.mjs). The plan is made once per run (a resumed
# run re-reads it); retried rows carry their first outcome, and the report counts them.
if ($transientRetry) { $probeCode = Invoke-ProbePasses 'transient-retry' @('--transient-retry') }
"$probeCode" | Set-Content -LiteralPath "$Progress-probe.exit" -Encoding ascii

# ---- 2. Strict report --------------------------------------------------------------------
$reportCode = 1
for ($attempt = 1; $attempt -le 3; $attempt++) {
    $attemptReport = "$Progress-report-attempt-$attempt.json"
    if (Test-Path -LiteralPath $attemptReport) { Remove-Item -LiteralPath $attemptReport }
    if ($ReportWhere -eq 'daytona') {
        # The same report command on one Daytona box (report_remote.py runs it with these flags and the run's
        # <Progress>\library-all.json); the box's report log is appended to this run's report log.
        Write-Host "=== strict report attempt $attempt/3 ($boxWorkers worker process(es)) on a Daytona box ==="
        $env:PYTHONPATH = $DaytonaTools
        $env:PYTHONUNBUFFERED = '1'
        $reportCode = Invoke-Logged $reportLog @($remoteReport, '--workspace', $Workspace, '--progress', $Progress, '--ids', $Ids,
            '--out', $attemptReport, '--workers', $boxWorkers, '--heap-mb', [Math]::Max(1536, $ProbeHeapMb)) -Exe $DaytonaPython
        $boxLog = "$attemptReport.log"
        if (Test-Path -LiteralPath $boxLog) {
            [IO.File]::AppendAllText($reportLog, [IO.File]::ReadAllText($boxLog), (New-Object Text.UTF8Encoding($false)))
            Remove-Item -LiteralPath $boxLog
        }
    } else {
        Write-Host "=== strict report attempt $attempt/3 ($ReportWorkers worker process(es)) ==="
        $reportCode = Invoke-Logged $reportLog @("--max-old-space-size=$([Math]::Max(1536, $ProbeHeapMb))", '--experimental-default-type=module',
            'scripts/seasonal-benchmark-report.mjs', '--dir', $Progress, '--library', $runLibrary, '--ids-file', $Ids,
            '--require-mal-universe', '--expect', '10000', '--require-current-source', '--out', $attemptReport,
            '--workers', $ReportWorkers)
    }
    if (($reportCode -eq 0 -or $reportCode -eq 2) -and (Test-Path -LiteralPath $attemptReport)) {
        Move-Item -LiteralPath $attemptReport -Destination $reportPath
        break
    }
    $remoteRetry = $ReportWhere -eq 'daytona' -and ($reportCode -eq 75 -or $reportCode -eq 3)
    if (-not $remoteRetry -and (Get-PassTail) -notmatch $transient) { break }
    if ($attempt -lt 3) { Start-Sleep -Seconds (15 * $attempt) }
}
"$reportCode" | Set-Content -LiteralPath "$Progress-report.exit" -Encoding ascii
if (-not (Test-Path -LiteralPath $reportPath)) { throw "Report failed (exit $reportCode); see $reportLog" }

# ---- 3. Headline -------------------------------------------------------------------------
Write-Host ''
Write-Host '================ HEADLINE ================'
$headline = Invoke-Node @($helper, 'headline', '--report', $reportPath)
Write-Host $headline.Text
Write-Host '=========================================='
Write-Host "probe exit $probeCode; report exit $reportCode ($(if ($reportCode -eq 0) { 'READY' } else { 'NOT READY' })); report $reportPath"
if (Test-Path -LiteralPath $reconcilePath) {
    $reconcileNote = 'promotes only verified rows'
    if ($fullScope) { $reconcileNote = 'full_run: every mapped row from this run, regressions recorded' }
    Write-Host "Reconcile into a new ledger (refuses existing outputs; $reconcileNote):"
    Write-Host "  node scripts/benchmark-targeted-ledger-reconcile.mjs `"$reconcilePath`""
    Write-Host "  node scripts/benchmark-ledger-headline.mjs --ledger `"$Progress-ledger.json`" --library `"$Library`""
}
