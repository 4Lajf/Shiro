param(
    [switch]$Once, [switch]$WorkerWindow,
    [string]$Root = 'D:\Projekty\Shiru-benchmark-recovery',
    [string]$Progress = '',
    [string]$WatchRoot = 'D:\Projekty\Shiru\.local\benchmark-watchdog',
    [ValidateSet('', 'TV')][string]$TargetFormat = '',
    [switch]$AllowRestart
)
$root = [IO.Path]::GetFullPath($Root).TrimEnd([IO.Path]::DirectorySeparatorChar)
$progress = if ($Progress) { [IO.Path]::GetFullPath($Progress) } else { Join-Path $root '.local\downloads\mal-top-recovery' }
$watchRoot = [IO.Path]::GetFullPath($WatchRoot)
$historicalRoots = @('D:\Projekty\Shiru-benchmark-recovery', 'D:\Projekty\Shiru-benchmark-seeder-proof')
if ($AllowRestart -and $historicalRoots -contains $root) { throw 'Historical checkouts are immutable; watchdog may only observe them.' }
# Normal invocation always creates a separate visible watchdog window.
# WorkerWindow is used only by the visible launcher to avoid recursive spawning.
if (-not $WorkerWindow -and -not $Once) {
    $shellPath = (Get-Process -Id $PID).Path
    $launchArgs = @('-NoLogo', '-NoProfile', '-NoExit', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"'), '-WorkerWindow', '-Root', ('"' + $root + '"'), '-Progress', ('"' + $progress + '"'), '-WatchRoot', ('"' + $watchRoot + '"'))
    if ($TargetFormat) { $launchArgs += @('-TargetFormat', $TargetFormat) }
    if ($AllowRestart) { $launchArgs += '-AllowRestart' }
    Start-Process -FilePath $shellPath -ArgumentList $launchArgs -WindowStyle Normal | Out-Null
    return
}
$Host.UI.RawUI.WindowTitle = 'Shiru - MAL benchmark watchdog'
$ErrorActionPreference = 'Stop'
$node = 'C:\nvm4w\nodejs\node.exe'
New-Item -ItemType Directory -Path $watchRoot -Force | Out-Null
$mutexKey = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($progress.ToLowerInvariant()))).Substring(0, 16)
$mutex = [Threading.Mutex]::new($false, "Local\ShiruMalBenchmarkWatchdog-$mutexKey")
if (-not $mutex.WaitOne(0)) { $mutex.Dispose(); exit 0 }
function Write-WatchLog([string]$Message) {
    Write-Host "[$(Get-Date -Format 'HH:mm:ss')] $Message"
    Add-Content -LiteralPath (Join-Path $watchRoot 'progress.log') -Value "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] $Message"
}
function Get-Runner {
    @(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object {
        $_.CommandLine -like '*library-search-audit.mjs*' -and ($_.CommandLine.Contains($progress) -or ($root -eq 'D:\Projekty\Shiru-benchmark-recovery' -and $_.CommandLine -like '*mal-top-recovery*'))
    })
}
try {
    $library = Get-Content -LiteralPath (Join-Path $progress 'library-all.json') -Raw | ConvertFrom-Json -AsHashtable
    $receiptPath = Join-Path $progress 'continuation.json'
    $receipt = if (Test-Path -LiteralPath $receiptPath) { Get-Content -LiteralPath $receiptPath -Raw | ConvertFrom-Json -AsHashtable } else { $null }
    $workloadEntries = @($library.entries | Where-Object { -not $TargetFormat -or $_.format -eq $TargetFormat })
    $workloadIds = [Collections.Generic.HashSet[int]]::new()
    foreach ($entry in $workloadEntries) { [void]$workloadIds.Add([int]$entry.id) }
    $inherited = @($receipt.checkpoints | Where-Object { $workloadIds.Contains([int]$_.id) }).Count
    $total = $workloadEntries.Count
    $subsetPath = Join-Path $progress 'benchmark-subset.json'
    if ($TargetFormat) {
        $subset = Get-Content -LiteralPath $subsetPath -Raw | ConvertFrom-Json -AsHashtable
        $expectedIds = @($workloadEntries | ForEach-Object { [int]$_.id })
        $subsetIds = @($subset.ids)
        $sameIds = $subsetIds.Count -eq $expectedIds.Count
        for ($index = 0; $sameIds -and $index -lt $expectedIds.Count; $index++) {
            $sameIds = ($subsetIds[$index] -is [long] -or $subsetIds[$index] -is [int]) -and $subsetIds[$index] -eq $expectedIds[$index]
        }
        if ($subset.version -ne 'benchmark-format-subset-v1' -or $subset.format -ne $TargetFormat -or $subset.count -ne $total -or
            $subset.sourceMappedCount -ne $library.entries.Count -or -not $sameIds -or
            $subset.sourceLibrarySha256 -ne (Get-FileHash -LiteralPath (Join-Path $progress 'library-all.json') -Algorithm SHA256).Hash.ToLowerInvariant()) { throw 'TV subset receipt does not match the frozen library, exact IDs, or order.' }
    } elseif (Test-Path -LiteralPath $subsetPath) { throw 'Subset run requires -TargetFormat TV.' }
    $library = $null
    $lastActivity = Get-Date
    $lastStamp = [datetime]::MinValue
    $lastCount = -1
    $restartsWithoutProgress = 0
    $launched = $false
    $currentOutput = $null
    $ownedRunner = $null
    $runnerExitCode = $null
    $runnerExitPath = $null
    Write-WatchLog "Local watchdog active; inherited $inherited completed checkpoints. Checks every 30 seconds; stall threshold 20 minutes."
    while (-not (Test-Path -LiteralPath (Join-Path $watchRoot 'STOP'))) {
        $files = @(Get-ChildItem -LiteralPath $progress -Filter 'probe-*.json' | Where-Object { $_.Name -match '^probe-(\d+)\.json$' -and $workloadIds.Contains([int]$Matches[1]) })
        $latest = ($files | Sort-Object LastWriteTime -Descending | Select-Object -First 1).LastWriteTime
        $completed = $inherited + $files.Count
        if ($files.Count -gt $lastCount -or ($latest -and $latest -gt $lastStamp)) {
            $lastActivity = Get-Date
            $restartsWithoutProgress = 0
            $lastCount = $files.Count
            if ($latest) { $lastStamp = $latest }
        }
        $runners = @(Get-Runner)
        if ($runners.Count -gt 1) { throw 'Multiple benchmark runners found; refusing to launch or kill ambiguous processes.' }
        if ($runnerExitPath -and (Test-Path -LiteralPath $runnerExitPath)) {
            $runnerExitCode = [int](Get-Content -LiteralPath $runnerExitPath -Raw)
        }
        if ($completed -ge $total -and $runners.Count -eq 0) {
            $exitObservation = if ($null -eq $runnerExitCode) { 'unknown' } else { [string]$runnerExitCode }
            $completionHelper = Join-Path $root 'scripts\benchmark-watchdog-state.mjs'
            if (-not (Test-Path -LiteralPath $completionHelper) -and $historicalRoots -contains $root) {
                $completionHelper = Join-Path $PSScriptRoot 'benchmark-watchdog-state.mjs'
            }
            $completion = & $node $completionHelper $progress $exitObservation | ConvertFrom-Json -AsHashtable
            if ($LASTEXITCODE -ne 0) { throw 'Completion observation failed; refusing to mark the run finished.' }
            $completion.at = Get-Date -Format o
            $completion | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $watchRoot 'status.json')
            Write-WatchLog "$($completion.state): traversed=$($completion.traversed)/$($completion.total), terminal=$($completion.terminal), deferred=$($completion.deferred), unknown=$($completion.unknown), runner exit=$exitObservation. Independent evidence report required."
            Set-Content -LiteralPath (Join-Path $watchRoot ($completion.state.ToUpperInvariant().Replace('_', '-'))) -Value ($completion | ConvertTo-Json)
            break
        }
        if ($AllowRestart -and $runners.Count -and ((Get-Date) - $lastActivity).TotalMinutes -ge 20) {
            Write-WatchLog "STALL: no checkpoint activity for 20 minutes; stopping verified runner PID $($runners[0].ProcessId)."
            Stop-Process -Id $runners[0].ProcessId -Force
            Start-Sleep -Seconds 3
            $runners = @(Get-Runner)
        }
        if (-not $runners.Count) {
            if ($Once -or -not $AllowRestart) { Write-WatchLog 'Observer-only snapshot: runner absent; no restart requested.'; break }
            if ($launched) { $restartsWithoutProgress++ }
            if ($restartsWithoutProgress -ge 3) {
                Write-WatchLog 'NEEDS ATTENTION: three exits/restarts without checkpoint progress. Restart loop stopped; inspect runner stderr.'
                Set-Content -LiteralPath (Join-Path $watchRoot 'NEEDS-ATTENTION') -Value (Get-Date -Format o)
                break
            }
            $stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
            $currentOutput = Join-Path $watchRoot "runner-$stamp.log"
            $errorOutput = Join-Path $watchRoot "runner-$stamp.err.log"
            $arguments = @('--import', './scripts/shiru-node-hooks.mjs', '--experimental-default-type=module',
                '.local/scripts/library-search-audit.mjs', '--library', (Join-Path $progress 'library-all.json'),
                '--progress', $progress, '--require-mal-universe', '--probe-all')
            if ($TargetFormat) { $arguments += @('--target-format', $TargetFormat) }
            $runnerExitPath = Join-Path $watchRoot "runner-$stamp.exit"
            $runnerScript = Join-Path $watchRoot "runner-$stamp.ps1"
            $quotedArguments = ($arguments | ForEach-Object { "'" + $_.Replace("'", "''") + "'" }) -join ' '
            @"
Set-Location -LiteralPath '$($root.Replace("'", "''"))'
`$Host.UI.RawUI.WindowTitle = 'Shiru MAL benchmark runner'
& '$($node.Replace("'", "''"))' $quotedArguments 2>&1 | Tee-Object -FilePath '$($currentOutput.Replace("'", "''"))'
`$LASTEXITCODE | Set-Content -LiteralPath '$($runnerExitPath.Replace("'", "''"))'
"@ | Set-Content -LiteralPath $runnerScript
            $runner = Start-Process -FilePath (Get-Process -Id $PID).Path -ArgumentList @('-NoLogo', '-NoProfile', '-NoExit', '-File', ('"' + $runnerScript + '"')) -WorkingDirectory $root -WindowStyle Normal -PassThru
            $ownedRunner = $runner
            $runnerExitCode = $null
            $launched = $true
            $lastActivity = Get-Date
            Write-WatchLog "STARTED runner PID $($runner.Id); $completed/$total checkpoints accounted for; log $currentOutput"
        }
        $state = @{at=(Get-Date -Format o); processed=$completed; total=$total; inherited=$inherited;
            newCheckpoints=$files.Count; runnerPids=@((Get-Runner).ProcessId); lastCheckpoint=$latest;
            consecutiveRestartsWithoutProgress=$restartsWithoutProgress; output=$currentOutput}
        $state | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $watchRoot 'status.json')
        Write-WatchLog "PROGRESS $completed/$total (inherited=$inherited new=$($files.Count)); runner=$($state.runnerPids -join ',')"
        if ($Once) { break }
        Start-Sleep -Seconds 30
    }
} catch {
    Write-WatchLog "WATCHDOG ERROR: $($_.Exception.Message)"
    throw
} finally {
    $mutex.ReleaseMutex()
    $mutex.Dispose()
}



