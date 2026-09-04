<#
.SYNOPSIS
  Live preliminary selected-torrent identity dashboard (accept / pick / title / metadata/files).

.DESCRIPTION
  Headline % is preliminary selected-torrent identity / attempted. An entry counts when
  AutoGrab found and chose a torrent, the title evidence has no unresolved contradiction,
  and hash-bound torrent metadata shows that a selected filename matches the target. The
  final strict report replays the raw torrent evidence and resolver ledger independently.
  WebTorrent runtime placement is a separate diagnostic and does not block picker
  certification. Matcher-found-a-torrent and title-only evidence are not enough.

  stats-watch.mjs owns the index; this window only displays it.

.EXAMPLE
  powershell -NoProfile -File .\.local\scripts\audit-progress.ps1 -Dir .local\downloads\mal-top-10000
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$Dir,

  [int]$RefreshSec = 3,

  [switch]$Once
)

$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$dirPath = if ([IO.Path]::IsPathRooted($Dir)) { $Dir } else { Join-Path $root $Dir }
$host.UI.RawUI.WindowTitle = "Shiru cert - $(Split-Path $dirPath -Leaf)"

$nodeArgs = @(
  '--experimental-default-type=module',
  (Join-Path $PSScriptRoot 'audit-cert.mjs'),
  '--dir', $dirPath,
  '--refresh', "$RefreshSec"
)
if ($Once) { $nodeArgs += '--once' }
& node @nodeArgs
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
