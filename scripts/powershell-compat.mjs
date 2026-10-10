// Constructs Windows PowerShell 5.1 cannot parse or run. This machine has no PowerShell 7,
// so every tracked .ps1 launcher must avoid them. Comments are stripped first so a header
// may name what it avoids.
export const PS7_ONLY_CONSTRUCTS = Object.freeze([
  ['ConvertFrom-Json -AsHashtable', /-AsHashtable/i],
  ['[Convert]::ToHexString', /ToHexString/i],
  ['SHA256.HashData', /HashData/],
  ['null-coalescing ??', /\?\?/],
  ['null-conditional ?.', /\?\./],
  ['pipeline chain &&', /&&/],
  ['pipeline chain ||', /\|\|/],
  ['ternary operator', /\s\?\s[^:\n]+\s:\s/],
  ['ForEach-Object -Parallel', /-Parallel/i],
  ['Get-Content/Set-Content -AsByteStream', /-AsByteStream/i]
])

export function powershellCode (source) {
  return source
    .replace(/<#[\s\S]*?#>/g, '')
    .split(/\r?\n/)
    .map(line => line.replace(/(^|\s)#.*$/, ''))
    .join('\n')
}

/** Names of the PowerShell 7-only constructs found in a script's code. */
export function ps7OnlyConstructs (source) {
  const code = powershellCode(source)
  return PS7_ONLY_CONSTRUCTS.filter(([, pattern]) => pattern.test(code)).map(([name]) => name)
}
