<#
.SYNOPSIS
  Frozen-library certified targeted run: strict probe of a list of AniList IDs, then the strict
  report and its binary PASS / NOT PASS headline. Never re-exports the MAL list.

.DESCRIPTION
  Runs on Windows PowerShell 5.1 and PowerShell 7. Validates everything first, then opens a
  visible window that runs, from the pinned -Workspace:

    1. .local/scripts/library-search-audit.mjs --certified-probe-ids, retried automatically on
       exit 75 (deferred rows remain; a rerun resumes from the checkpoints) and on transient
       errors (EPERM/EACCES/EBUSY/ETIMEDOUT/ECONNRESET/...), up to -MaxProbeAttempts passes;
    2. scripts/seasonal-benchmark-report.mjs --require-current-source (READY exits 0, NOT READY
       exits 2; both write the report), retried only on transient errors;
    3. the binary headline (scripts/benchmark-certified-targets.mjs headline).

  With -ParentLedger it also writes the reconcile config template (<Progress>-reconcile.json
  with its scope and READY receipt) before probing, which refuses any ID the reconcile could
  not promote. The reconcile itself stays a separate, deliberate step:
    node scripts/benchmark-targeted-ledger-reconcile.mjs <Progress>-reconcile.json

  Outputs sit beside the progress directory: <Progress>-probe.log, -probe.exit,
  -report.json, -report.log, -report.exit.

  See docs/benchmark-completion-plan.md, "Live targeted run".

.EXAMPLE
  ./scripts/run-certified-targets.ps1 -Workspace D:/Projekty/Shiru-live-b0296df9 `
    -Library D:/Projekty/Shiru-benchmark-seeder-proof/.local/downloads/mal-top-seeder-proof-v4/library-all.json `
    -Ids D:/runs/promotable-ids.json -Progress D:/runs/promotable-v1 `
    -ParentLedger D:/Projekty/Shiru/.local/tv-remediation-2026-09-09/full-mal-ledger-after-oversize-nonext4-v1.json
#>
param(
    [Parameter(Mandatory = $true)][string]$Workspace,
    [Parameter(Mandatory = $true)][string]$Library,
    [Parameter(Mandatory = $true)][string]$Ids,
    [Parameter(Mandatory = $true)][string]$Progress,
    [string]$ParentLedger = '',
    # Continue an interrupted run in its existing progress directory.
    [switch]$Resume,
    # Validate and print the plan; create nothing and start nothing.
    [switch]$Check,
    [ValidateRange(1, 50)][int]$MaxProbeAttempts = 8,
    # The frozen 10,000-row MAL library every ledger is pinned to. Change only for a new freeze.
    [string]$LibrarySha256 = '6bf041733d45bb7b349ff3f81e6255e1ef436a9d77aeeae1756f394b1984f9a4',
    [switch]$WorkerWindow
)
$ErrorActionPreference = 'Stop'
$transient = 'EPERM|EACCES|EBUSY|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|socket hang up'

$Workspace = [IO.Path]::GetFullPath($Workspace).TrimEnd('\', '/')
$Library = [IO.Path]::GetFullPath($Library)
$Ids = [IO.Path]::GetFullPath($Ids)
$Progress = [IO.Path]::GetFullPath($Progress).TrimEnd('\', '/')
if ($ParentLedger) { $ParentLedger = [IO.Path]::GetFullPath($ParentLedger) }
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

function Invoke-Logged([string]$Log, [string[]]$Arguments) {
    # Streams to the window and to a UTF-8 (no BOM) log; returns the Node exit code.
    $writer = New-Object IO.StreamWriter($Log, $true, (New-Object Text.UTF8Encoding($false)))
    $saved = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & $node @Arguments 2>&1 | ForEach-Object {
            $line = "$_"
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

function Get-LogTail([string]$Log) {
    if (-not (Test-Path -LiteralPath $Log)) { return '' }
    (Get-Content -LiteralPath $Log -Tail 15) -join "`n"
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
if (-not (Test-Path -LiteralPath $Ids)) { throw "IDs file missing: $Ids" }
$idCheck = Invoke-Node @($helper, 'check-ids', '--library', $Library, '--ids', $Ids)
if ($idCheck.Code -ne 0) { throw "IDs refused: $($idCheck.Text)" }
$idCount = ($idCheck.Text | ConvertFrom-Json).ids
if (Test-Path -LiteralPath $reportPath) { throw "Report already exists: $reportPath" }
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
            '--library', $runLibrary, '--ids', $Ids, '--run', $Progress, '--report', $reportPath, '--prefix', $Progress, '--check', '1')
        $template = Invoke-Node $templateArgs
        if ($template.Code -ne 0) { throw "Reconcile template refused: $($template.Text)" }
        $writeTemplate = $true
    }
}

if ($Check) {
    Write-Output 'CHECK OK - nothing created or started'
    Write-Output "  workspace  $Workspace @ $head"
    Write-Output "  library    $Library (sha256 $libraryHash)"
    Write-Output "  ids        $Ids ($idCount IDs)"
    Write-Output "  progress   $Progress$(if ($Resume) { ' (resume)' })"
    Write-Output "  report     $reportPath"
    Write-Output "  node       $node"
    if ($ParentLedger) { Write-Output "  reconcile  $reconcilePath$(if (-not $writeTemplate) { ' (exists)' })" }
    exit 0
}

# ---- Visible window ----------------------------------------------------------------------
if (-not $WorkerWindow) {
    $shellPath = (Get-Process -Id $PID).Path
    $quote = { param($value) '"' + $value + '"' }
    $launchArgs = @('-NoLogo', '-NoProfile', '-NoExit', '-ExecutionPolicy', 'Bypass', '-File', (& $quote $PSCommandPath), '-WorkerWindow',
        '-Workspace', (& $quote $Workspace), '-Library', (& $quote $Library), '-Ids', (& $quote $Ids), '-Progress', (& $quote $Progress),
        '-MaxProbeAttempts', $MaxProbeAttempts, '-LibrarySha256', $LibrarySha256)
    if ($ParentLedger) { $launchArgs += @('-ParentLedger', (& $quote $ParentLedger)) }
    if ($Resume) { $launchArgs += '-Resume' }
    Start-Process -FilePath $shellPath -ArgumentList $launchArgs -WorkingDirectory $Workspace -WindowStyle Normal | Out-Null
    Write-Output "Opened the certified targeted run window: $idCount IDs -> $Progress"
    exit 0
}

try { $Host.UI.RawUI.WindowTitle = "Shiru certified targets - $(Split-Path -Leaf $Progress)" } catch {}
if (-not $Resume) {
    New-Item -ItemType Directory -Path $Progress | Out-Null
    Copy-Item -LiteralPath $Library -Destination $runLibrary
    if ((Get-Sha256File $runLibrary) -ne $LibrarySha256) { throw 'Library copy does not match the frozen hash' }
}
if ($writeTemplate) {
    $template = Invoke-Node @($helper, 'reconcile-config', '--workspace', $Workspace, '--ledger', $ParentLedger,
        '--library', $runLibrary, '--ids', $Ids, '--run', $Progress, '--report', $reportPath, '--prefix', $Progress)
    if ($template.Code -ne 0) { throw "Reconcile template refused: $($template.Text)" }
    Write-Host "Reconcile template: $reconcilePath"
}
Set-Location -LiteralPath $Workspace
$hook = ([Uri](Join-Path $Workspace 'scripts\shiru-node-hooks.mjs')).AbsoluteUri
Write-Host "Workspace $Workspace @ $head; $idCount IDs; progress $Progress"

# ---- 1. Probe ----------------------------------------------------------------------------
$probeCode = 1
for ($attempt = 1; $attempt -le $MaxProbeAttempts; $attempt++) {
    Write-Host "=== probe pass $attempt/$MaxProbeAttempts $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ==="
    $probeCode = Invoke-Logged $probeLog @('--max-old-space-size=1536', '--import', $hook, '--experimental-default-type=module',
        '.local/scripts/library-search-audit.mjs', '--library', $runLibrary, '--progress', $Progress,
        '--require-mal-universe', '--certified-probe-ids', $Ids)
    if ($probeCode -eq 0 -or $probeCode -eq 2) { break }   # traversed: 0 all PASS-able, 2 misses remain
    if ($probeCode -ne 75 -and (Get-LogTail $probeLog) -notmatch $transient) {
        "$probeCode" | Set-Content -LiteralPath "$Progress-probe.exit" -Encoding ascii
        throw "Probe failed (exit $probeCode) with a non-transient error; see $probeLog"
    }
    if ($attempt -lt $MaxProbeAttempts) {
        $wait = if ($probeCode -eq 75) { 60 } else { [Math]::Min(15 * $attempt, 120) }
        Write-Host "probe exit $probeCode (retryable); next pass in $wait s"
        Start-Sleep -Seconds $wait
    }
}
"$probeCode" | Set-Content -LiteralPath "$Progress-probe.exit" -Encoding ascii
if ($probeCode -ne 0 -and $probeCode -ne 2) {
    throw "Probe still exit $probeCode after $MaxProbeAttempts passes; rerun with -Resume to continue the deferred rows."
}

# ---- 2. Strict report --------------------------------------------------------------------
$reportCode = 1
for ($attempt = 1; $attempt -le 3; $attempt++) {
    $attemptReport = "$Progress-report-attempt-$attempt.json"
    if (Test-Path -LiteralPath $attemptReport) { Remove-Item -LiteralPath $attemptReport }
    Write-Host "=== strict report attempt $attempt/3 ==="
    $reportCode = Invoke-Logged $reportLog @('--max-old-space-size=1536', '--experimental-default-type=module',
        'scripts/seasonal-benchmark-report.mjs', '--dir', $Progress, '--library', $runLibrary, '--ids-file', $Ids,
        '--require-mal-universe', '--expect', '10000', '--require-current-source', '--out', $attemptReport)
    if (($reportCode -eq 0 -or $reportCode -eq 2) -and (Test-Path -LiteralPath $attemptReport)) {
        Move-Item -LiteralPath $attemptReport -Destination $reportPath
        break
    }
    if ((Get-LogTail $reportLog) -notmatch $transient) { break }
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
    Write-Host 'Reconcile into a new ledger (refuses existing outputs; promotes only verified rows):'
    Write-Host "  node scripts/benchmark-targeted-ledger-reconcile.mjs `"$reconcilePath`""
    Write-Host "  node scripts/benchmark-ledger-headline.mjs --ledger `"$Progress-ledger.json`" --library `"$Library`""
}
