<#
.SYNOPSIS
  Live preliminary file-proof dashboard for a discovery run (accept / pick / title / files).

.DESCRIPTION
  Headline % is preliminary file-proof / attempted. An entry only counts when every
  applicable pre-download gate passed, including a selected-file proof. The final strict
  report also replays the WebTorrent worker's unique runtime mapping; matcher-found-a-
  torrent and title-only evidence are not enough.

  stats-watch.mjs owns the index; this window only displays it.

.EXAMPLE
  powershell -NoProfile -File .\.local\scripts\audit-progress.ps1 -Dir .local\downloads\mal-top-10000 -Ranked
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$Dir,

  [int]$RefreshSec = 3,

  [int]$Total = 0,

  [switch]$Ranked,

  [int]$StatsEvery = 0,

  [switch]$Once
)

$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$dirPath = if ([IO.Path]::IsPathRooted($Dir)) { $Dir } else { Join-Path $root $Dir }
$host.UI.RawUI.WindowTitle = "Shiru cert — $(Split-Path $dirPath -Leaf)"

$nodeArgs = @(
  '--experimental-default-type=module',
  (Join-Path $PSScriptRoot 'audit-cert.mjs'),
  '--dir', $dirPath,
  '--refresh', "$RefreshSec"
)
if ($Once) { $nodeArgs += '--once' }
# -Ranked / -StatsEvery / -Total stay on the signature so existing launchers keep working.
# Bands come from the index; checkpoints belong to stats-watch.mjs.
& node @nodeArgs
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
