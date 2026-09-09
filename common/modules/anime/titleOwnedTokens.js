/**
 * Mask complete literal catalog names while retaining separate release suffixes.
 * This is token ownership, not work or episode verification. Expanded search
 * fragments in target.titles are deliberately excluded.
 */
export function maskLiteralTargetTitles (source, target) {
  let remaining = String(source || '')
  const names = [
    ...(Array.isArray(target?.rawSearchTitles) ? target.rawSearchTitles : []),
    target?.displayTitle, target?.title, target?.english,
    ...(Array.isArray(target?.nativeTitles) ? target.nativeTitles : [])
  ].filter(name => typeof name === 'string' && name.trim())
    .sort((a, b) => b.length - a.length)
  for (const name of names) {
    const words = name.match(/[\p{L}\p{N}]+/gu)
    if (!words?.length) continue
    const literalName = words.join('[^\\p{L}\\p{N}]+')
    const completeName = new RegExp(`(^|[^\\p{L}\\p{N}])${literalName}(?=$|[^\\p{L}\\p{N}])`, 'giu')
    remaining = remaining.replace(completeName, '$1 ')
  }
  return remaining
}
