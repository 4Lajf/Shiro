<#
.SYNOPSIS
  Live discovery-probe progress bar with ETA (reads probe-*.json + catalog/library).

.EXAMPLE
  powershell -NoProfile -File .\.local\scripts\audit-progress.ps1 -Dir .local\downloads\year-coverage-2020-non-tv-music

.EXAMPLE
  powershell -NoProfile -File .\.local\scripts\audit-progress.ps1 -Dir .local\downloads\cyndninja-coverage -RefreshSec 5
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$Dir,

  [int]$RefreshSec = 3,

  # Optional override when library json is not next to probes yet
  [int]$Total = 0,

  # Break operational discovery down by MAL popularity band. Needs a library whose entries carry
  # malRank (export-mal-top.mjs writes it); silently skipped otherwise.
  [switch]$Ranked,

  # Append a full stats snapshot to stats.jsonl every N probed entries (0 = off). The live
  # screen is gone the moment the window closes; this is the record that survives it, and
  # having it per-50 rather than per-run is what lets a rate collapse or a band going bad
  # mid-run be seen after the fact instead of guessed at.
  [int]$StatsEvery = 0,

  [switch]$Once
)

$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$dirPath = if ([IO.Path]::IsPathRooted($Dir)) { $Dir } else { Join-Path $root $Dir }
if (-not (Test-Path -LiteralPath $dirPath)) {
  Write-Host "Waiting for dir: $dirPath"
}

function Get-LibraryTotal([string]$path) {
  # Index first — this runs every tick, and the library it would otherwise parse is 30 MB.
  $idx = Join-Path $path 'probe-index.json'
  if (Test-Path -LiteralPath $idx) {
    try {
      $t = [int]((Get-Content -LiteralPath $idx -Raw -Encoding UTF8 | ConvertFrom-Json).total)
      if ($t -gt 0) { return $t }
    } catch {}
  }
  $libs = @(Get-ChildItem -LiteralPath $path -Filter 'library-*.json' -EA SilentlyContinue | Sort-Object LastWriteTime -Descending)
  if (-not $libs.Count) { return 0 }
  try {
    $j = Get-Content -LiteralPath $libs[0].FullName -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($j.count) { return [int]$j.count }
    if ($j.entries) { return @($j.entries).Count }
  } catch {}
  return 0
}

# Prefer probe-index.json — the compact id→status file stats-watch.mjs maintains. On the
# MAL-top corpus catalog.json is 39 MB and parsing it made one refresh take 14 seconds; the
# index is ~120 KB and says the same thing. Falls back to the catalog when no watcher is
# running, so every other corpus keeps working untouched.
function Get-CatalogStats([string]$path) {
  $stats = [ordered]@{
    ok = 0; miss = 0; fixed = 0; index_empty = 0; official_upload = 0
    not_yet_released = 0; cancelled = 0; skipped = 0; other = 0
  }
  $idx = Join-Path $path 'probe-index.json'
  if (Test-Path -LiteralPath $idx) {
    try {
      $j = Get-Content -LiteralPath $idx -Raw -Encoding UTF8 | ConvertFrom-Json
      foreach ($p in $j.ids.PSObject.Properties) {
        $st = [string]$p.Value
        if ($stats.Contains($st)) { $stats[$st]++ }
        else { $stats.other++ }
      }
      return $stats
    } catch {}
  }
  $cat = Join-Path $path 'catalog.json'
  if (-not (Test-Path -LiteralPath $cat)) { return $stats }
  try {
    $j = Get-Content -LiteralPath $cat -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($p in $j.entries.PSObject.Properties) {
      $st = [string]$p.Value.status
      if ($stats.Contains($st)) { $stats[$st]++ }
      else { $stats.other++ }
    }
  } catch {}
  return $stats
}

# AniList id -> MAL rank, read once. The headline corpus is ordered by popularity, and an
# aggregate percentage hides exactly the thing it exists to show: a hole at rank 40 and a
# hole at rank 9,800 are not the same result.
function Get-RankMap([string]$path) {
  # stats-watch.mjs copies the ranks into the index, so the 30 MB library never has to be
  # opened here. Only fall back to it when no watcher has ever run on this corpus.
  $idx = Join-Path $path 'probe-index.json'
  if (Test-Path -LiteralPath $idx) {
    try {
      $j = Get-Content -LiteralPath $idx -Raw -Encoding UTF8 | ConvertFrom-Json
      if ($j.ranks) {
        $m = @{}
        foreach ($p in $j.ranks.PSObject.Properties) { $m[[string]$p.Name] = [int]$p.Value }
        if ($m.Count -gt 0) { return $m }
      }
    } catch {}
  }
  $libs = @(Get-ChildItem -LiteralPath $path -Filter 'library-*.json' -EA SilentlyContinue | Sort-Object LastWriteTime -Descending)
  if (-not $libs.Count) { return $null }
  try {
    $j = Get-Content -LiteralPath $libs[0].FullName -Raw -Encoding UTF8 | ConvertFrom-Json
    $map = @{}
    foreach ($e in $j.entries) {
      if ($null -ne $e.malRank) { $map[[string]$e.id] = [int]$e.malRank }
    }
    if ($map.Count -eq 0) { return $null }
    return $map
  } catch { return $null }
}

# This dashboard shows operational discovery only, never verified coverage. `ok` / `fixed`
# mean the matcher found a torrent candidate; official uploads remain a separate outcome.
function Get-RankedStats([string]$path, $rankMap, [int[]]$bands) {
  if ($null -eq $rankMap) { return @() }
  $rows = @()
  foreach ($b in $bands) { $rows += [pscustomobject]@{ band = $b; operational = 0; official = 0; miss = 0; seen = 0 } }

  # Same reason as Get-CatalogStats: the index is 32 KB where the catalog is 39 MB, and
  # reading the catalog here was undoing the saving made there.
  $idx = Join-Path $path 'probe-index.json'
  $pairs = $null
  if (Test-Path -LiteralPath $idx) {
    try { $pairs = (Get-Content -LiteralPath $idx -Raw -Encoding UTF8 | ConvertFrom-Json).ids.PSObject.Properties } catch {}
  }
  if ($null -eq $pairs) {
    $cat = Join-Path $path 'catalog.json'
    if (-not (Test-Path -LiteralPath $cat)) { return @() }
    try {
      $pairs = (Get-Content -LiteralPath $cat -Raw -Encoding UTF8 | ConvertFrom-Json).entries.PSObject.Properties |
        ForEach-Object { [pscustomobject]@{ Name = [string]$_.Value.id; Value = [string]$_.Value.status } }
    } catch { return @() }
  }

  foreach ($p in $pairs) {
    $id = [string]$p.Name
    if (-not $rankMap.ContainsKey($id)) { continue }
    $rank = $rankMap[$id]
    $st = [string]$p.Value
    foreach ($r in $rows) {
      if ($rank -le $r.band) {
        $r.seen++
        if ($st -eq 'ok' -or $st -eq 'fixed') { $r.operational++ }
        elseif ($st -eq 'official_upload') { $r.official++ }
        elseif ($st -eq 'miss') { $r.miss++ }
        break
      }
    }
  }
  return $rows
}

function Format-Bar([double]$pct, [int]$width = 36) {
  if ($pct -lt 0) { $pct = 0 }
  if ($pct -gt 100) { $pct = 100 }
  $filled = [int][math]::Round($width * $pct / 100.0)
  if ($filled -gt $width) { $filled = $width }
  $empty = $width - $filled
  return ('[' + ('#' * $filled) + ('-' * $empty) + ']')
}

function Format-Duration([double]$sec) {
  if ($sec -lt 0 -or [double]::IsNaN($sec) -or [double]::IsInfinity($sec)) { return '--:--:--' }
  $ts = [TimeSpan]::FromSeconds([math]::Max(0, [math]::Round($sec)))
  if ($ts.TotalHours -ge 24) {
    return ('{0}d {1:00}:{2:00}:{3:00}' -f [int]$ts.TotalDays, $ts.Hours, $ts.Minutes, $ts.Seconds)
  }
  return ('{0:00}:{1:00}:{2:00}' -f [int][math]::Floor($ts.TotalHours), $ts.Minutes, $ts.Seconds)
}

$started = Get-Date
$lastDone = -1
$rateWindow = New-Object System.Collections.Generic.List[object]
$rankMap = $null
$rankBands = @(100, 1000, 3000, 10000)
# Highest multiple of $StatsEvery already written, so a restart of this watcher mid-run does
# not re-append checkpoints the file already holds.
$lastCheckpoint = -1
if ($StatsEvery -gt 0) {
  $existing = Join-Path $dirPath 'stats.jsonl'
  if (Test-Path -LiteralPath $existing) {
    try {
      $tailLine = (Get-Content -LiteralPath $existing -Tail 1 -EA Stop)
      if ($tailLine) { $lastCheckpoint = [int](($tailLine | ConvertFrom-Json).probed) }
    } catch {}
  }
}

while ($true) {
  if (-not (Test-Path -LiteralPath $dirPath)) {
    Clear-Host
    Write-Host "Coverage progress — waiting for $dirPath"
    if ($Once) { break }
    Start-Sleep -Seconds $RefreshSec
    continue
  }

  $total = $Total
  if ($total -le 0) { $total = Get-LibraryTotal $dirPath }

  # The index carries the count, so the directory does not have to be enumerated. That listing
  # was the last cost that grew with the run — 9,656 probe files by the end of a full sweep.
  $done = 0
  $idxFile = Join-Path $dirPath 'probe-index.json'
  if (Test-Path -LiteralPath $idxFile) {
    try { $done = [int]((Get-Content -LiteralPath $idxFile -Raw -Encoding UTF8 | ConvertFrom-Json).probed) } catch {}
  }
  if ($done -le 0) {
    $done = @(Get-ChildItem -LiteralPath $dirPath -Filter 'probe-*.json' -EA SilentlyContinue).Count
  }
  $stats = Get-CatalogStats $dirPath
  $terminal = $stats.ok + $stats.miss + $stats.fixed + $stats.index_empty + $stats.official_upload +
    $stats.not_yet_released + $stats.cancelled + $stats.skipped + $stats.other
  if ($terminal -gt $done) { $done = $terminal }

  $now = Get-Date
  $rateWindow.Add([pscustomobject]@{ t = $now; n = $done }) | Out-Null
  while ($rateWindow.Count -gt 40) { [void]$rateWindow.RemoveAt(0) }

  $elapsed = ($now - $started).TotalSeconds
  $rate = 0.0
  if ($rateWindow.Count -ge 2) {
    $a = $rateWindow[0]
    $b = $rateWindow[$rateWindow.Count - 1]
    $dt = ($b.t - $a.t).TotalSeconds
    $dn = $b.n - $a.n
    if ($dt -gt 0 -and $dn -ge 0) { $rate = $dn / $dt }
  }
  if ($rate -le 0 -and $elapsed -gt 0 -and $done -gt 0) { $rate = $done / $elapsed }

  $remaining = if ($total -gt 0) { [math]::Max(0, $total - $done) } else { 0 }
  $etaSec = if ($rate -gt 0 -and $remaining -gt 0) { $remaining / $rate } else { -1 }
  $pct = if ($total -gt 0) { 100.0 * $done / $total } else { 0 }

  $name = Split-Path $dirPath -Leaf
  Clear-Host
  Write-Host ("=== Shiru discovery progress · {0} ===" -f $name) -ForegroundColor Cyan
  Write-Host ("Dir: {0}" -f $dirPath)
  Write-Host ""
  Write-Host ("{0}  {1,6:N1}%   {2} / {3}" -f (Format-Bar $pct), $pct, $done, $(if ($total -gt 0) { $total } else { '?' }))
  Write-Host ""
  Write-Host ("ok={0}  miss={1}  fixed={2}  index_empty={3}  official={4}" -f `
    $stats.ok, $stats.miss, $stats.fixed, $stats.index_empty, $stats.official_upload)
  Write-Host ("not_yet={0}  cancelled={1}  skipped={2}  other={3}" -f `
    $stats.not_yet_released, $stats.cancelled, $stats.skipped, $stats.other)
  $decided = $stats.ok + $stats.fixed + $stats.miss
  if ($decided -gt 0) {
    $operational = $stats.ok + $stats.fixed
    Write-Host ""
    Write-Host ("OPERATIONAL DISCOVERY (not verified) {0,6:N2}%   ({1} torrent candidates / {2} decided; official={3})" -f `
      (100.0 * $operational / $decided), $operational, $decided, $stats.official_upload) -ForegroundColor Yellow
  }

  if ($Ranked) {
    if ($null -eq $rankMap) { $rankMap = Get-RankMap $dirPath }
    # Not $ranked: PowerShell variable names are case-insensitive, so that would assign a
    # PSCustomObject[] straight into the [switch]$Ranked parameter and throw on the cast.
    $rankRows = Get-RankedStats $dirPath $rankMap $rankBands
    if ($rankRows.Count) {
      Write-Host ""
      Write-Host "by MAL popularity band:" -ForegroundColor Cyan
      $lo = 1
      foreach ($r in $rankRows) {
        $dec = $r.operational + $r.miss
        $pctB = if ($dec -gt 0) { 100.0 * $r.operational / $dec } else { 0 }
        $colour = if ($dec -eq 0) { 'DarkGray' } elseif ($pctB -ge 99) { 'Green' } elseif ($pctB -ge 95) { 'Yellow' } else { 'Red' }
        Write-Host ("  {0,5}-{1,-5} {2} {3,6:N2}%   operational={4,-5} miss={5,-5} official={6,-5} probed={7}" -f `
          $lo, $r.band, (Format-Bar $pctB 20), $pctB, $r.operational, $r.miss, $r.official, $r.seen) -ForegroundColor $colour
        $lo = $r.band + 1
      }
    }
  }

  Write-Host ""
  $perMin = $rate * 60.0
  Write-Host ("rate: {0:N2}/min   elapsed: {1}   ETA: {2}" -f $perMin, (Format-Duration $elapsed), (Format-Duration $etaSec))
  if ($total -gt 0 -and $done -ge $total) {
    Write-Host ""
    Write-Host "COMPLETE" -ForegroundColor Green
  }
  Write-Host ""
  # A frozen index looks exactly like a live one, which is how a 27-hour-stale number got
  # reported as current. Say the age out loud whenever it stops being fresh.
  $idxFile2 = Join-Path $dirPath 'probe-index.json'
  if (Test-Path -LiteralPath $idxFile2) {
    $ageSec = ((Get-Date) - (Get-Item -LiteralPath $idxFile2).LastWriteTime).TotalSeconds
    if ($ageSec -gt ([math]::Max(60, $RefreshSec * 10))) {
      Write-Host ""
      Write-Host ("!! index is STALE by {0} — the stats watcher is not running. Numbers above are frozen." -f (Format-Duration $ageSec)) -ForegroundColor Red
      Write-Host ("   restart: node .local\scripts\stats-watch.mjs --dir {0} --every 50" -f $dirPath) -ForegroundColor DarkYellow
    }
  }
  Write-Host ("Updated: {0:HH:mm:ss}   refresh={1}s   Ctrl+C to stop watcher" -f (Get-Date), $RefreshSec) -ForegroundColor DarkGray
  if ($StatsEvery -gt 0) {
    Write-Host ("stats: every {0} entries -> stats.jsonl (last checkpoint {1})" -f $StatsEvery, $(if ($lastCheckpoint -ge 0) { $lastCheckpoint } else { 'none' })) -ForegroundColor DarkGray
  }

  # Checkpoint on crossing a multiple of $StatsEvery. Polling is far faster than probing, so
  # a crossing is never skipped; the floor comparison also collapses a burst into one row.
  if ($StatsEvery -gt 0 -and $done -gt 0) {
    $mark = [int]([math]::Floor($done / $StatsEvery) * $StatsEvery)
    if ($mark -gt 0 -and $mark -gt $lastCheckpoint) {
      if ($null -eq $rankMap -and $Ranked) { $rankMap = Get-RankMap $dirPath }
      $bandRows = if ($Ranked) { Get-RankedStats $dirPath $rankMap $rankBands } else { @() }
      $lo = 1
      $bandOut = @()
      foreach ($r in $bandRows) {
        $dec = $r.operational + $r.miss
        $bandOut += [ordered]@{
          from = $lo; to = $r.band; operationalTorrent = $r.operational; officialUpload = $r.official; miss = $r.miss; probed = $r.seen
          operationalDiscoveryPct = if ($dec -gt 0) { [math]::Round(100.0 * $r.operational / $dec, 3) } else { $null }
        }
        $lo = $r.band + 1
      }
      $operational = $stats.ok + $stats.fixed
      $dec2 = $operational + $stats.miss
      $snap = [ordered]@{
        ts = (Get-Date).ToString('o')
        corpus = $name
        probed = $done
        total = $total
        pct = if ($total -gt 0) { [math]::Round(100.0 * $done / $total, 3) } else { $null }
        status = [ordered]@{
          ok = $stats.ok; miss = $stats.miss; fixed = $stats.fixed
          index_empty = $stats.index_empty; official_upload = $stats.official_upload
          not_yet_released = $stats.not_yet_released; cancelled = $stats.cancelled
          skipped = $stats.skipped; other = $stats.other
        }
        operationalTorrent = $operational
        officialUpload = $stats.official_upload
        decided = $dec2
        operationalDiscoveryPct = if ($dec2 -gt 0) { [math]::Round(100.0 * $operational / $dec2, 3) } else { $null }
        ratePerMin = [math]::Round($rate * 60.0, 2)
        elapsedSec = [math]::Round($elapsed)
        etaSec = if ($etaSec -ge 0) { [math]::Round($etaSec) } else { $null }
        bands = $bandOut
      }
      $json = $snap | ConvertTo-Json -Depth 6 -Compress
      Add-Content -LiteralPath (Join-Path $dirPath 'stats.jsonl') -Value $json -Encoding UTF8
      Set-Content -LiteralPath (Join-Path $dirPath 'stats-latest.json') -Value ($snap | ConvertTo-Json -Depth 6) -Encoding UTF8
      $lastCheckpoint = $mark
    }
  }

  if ($Once) { break }
  if ($total -gt 0 -and $done -ge $total -and $done -eq $lastDone) {
    # Stay on COMPLETE screen but keep refreshing slowly
    Start-Sleep -Seconds ([math]::Max($RefreshSec, 10))
  } else {
    $lastDone = $done
    Start-Sleep -Seconds $RefreshSec
  }
}
