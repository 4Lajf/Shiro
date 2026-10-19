const targetMaskCache = new WeakMap()

function maskPatternsFor (target) {
  const names = [
    ...(Array.isArray(target?.rawSearchTitles) ? target.rawSearchTitles : []),
    target?.displayTitle, target?.title, target?.english,
    ...(Array.isArray(target?.nativeTitles) ? target.nativeTitles : [])
  ].filter(name => typeof name === 'string' && name.trim())
    .sort((a, b) => b.length - a.length)
  const signature = JSON.stringify(names)
  const prior = target && typeof target === 'object' ? targetMaskCache.get(target) : null
  if (prior?.signature === signature) return prior
  const patterns = []
  for (const name of names) {
    const words = name.match(/[\p{L}\p{N}]+/gu)
    if (!words?.length) continue
    const literalName = words.join('[^\\p{L}\\p{N}]+')
    patterns.push(new RegExp(`(^|[^\\p{L}\\p{N}])${literalName}(?=$|[^\\p{L}\\p{N}])`, 'giu'))
  }
  // `masked`: results by source, valid as long as the names (the signature) are.
  const entry = { signature, patterns, masked: new Map() }
  if (target && typeof target === 'object') targetMaskCache.set(target, entry)
  return entry
}

/**
 * Mask complete literal catalog names while retaining separate release suffixes.
 * This is token ownership, not work or episode verification. Expanded search
 * fragments in target.titles are deliberately excluded.
 */
export function maskLiteralTargetTitles (source, target) {
  const { patterns, masked } = maskPatternsFor(target)
  const text = String(source || '')
  const known = masked.get(text)
  if (known !== undefined) return known
  let remaining = text
  for (const completeName of patterns) {
    // String#replace with a global RegExp normally resets lastIndex, but doing it
    // explicitly keeps the cached pattern safe across runtimes and repeated rows.
    completeName.lastIndex = 0
    remaining = remaining.replace(completeName, '$1 ')
  }
  if (masked.size >= 2000) masked.clear()
  masked.set(text, remaining)
  return remaining
}
