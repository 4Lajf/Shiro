<#
.SYNOPSIS
  Quiet live view: the title being checked and whether each gate passed.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$Dir,

  [int]$RefreshSec = 2,

  [switch]$Once
)

$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$dirPath = if ([IO.Path]::IsPathRooted($Dir)) { $Dir } else { Join-Path $root $Dir }
$host.UI.RawUI.WindowTitle = "Shiru now — $(Split-Path $dirPath -Leaf)"

$nodeArgs = @(
  '--experimental-default-type=module',
  (Join-Path $PSScriptRoot 'audit-now.mjs'),
  '--dir', $dirPath,
  '--refresh', "$RefreshSec"
)
if ($Once) { $nodeArgs += '--once' }
& node @nodeArgs
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
