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
  if (prior?.signature === signature) return prior.patterns
  const patterns = []
  for (const name of names) {
    const words = name.match(/[\p{L}\p{N}]+/gu)
    if (!words?.length) continue
    const literalName = words.join('[^\\p{L}\\p{N}]+')
    patterns.push(new RegExp(`(^|[^\\p{L}\\p{N}])${literalName}(?=$|[^\\p{L}\\p{N}])`, 'giu'))
  }
  if (target && typeof target === 'object') targetMaskCache.set(target, { signature, patterns })
  return patterns
}

/**
 * Mask complete literal catalog names while retaining separate release suffixes.
 * This is token ownership, not work or episode verification. Expanded search
 * fragments in target.titles are deliberately excluded.
 */
export function maskLiteralTargetTitles (source, target) {
  let remaining = String(source || '')
  for (const completeName of maskPatternsFor(target)) {
    // String#replace with a global RegExp normally resets lastIndex, but doing it
    // explicitly keeps the cached pattern safe across runtimes and repeated rows.
    completeName.lastIndex = 0
    remaining = remaining.replace(completeName, '$1 ')
  }
  return remaining
}
