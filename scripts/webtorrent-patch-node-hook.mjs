/**
 * Load hook for webtorrent-patch-selftest.mjs: hands the selftest WebTorrent's files as Shiru's patch leaves them, also when
 * the installed copy was installed before the patch changed (`pnpm install` applies the patch; a selftest never writes into
 * node_modules).
 */
let changes = []

/** @param {Array<{ file: string, before: string, after: string }>} data every change of the patch */
export function initialize (data) {
  changes = data
}

export async function load (url, context, nextLoad) {
  const result = await nextLoad(url, context)
  const mine = changes.filter(change => url.endsWith(`/webtorrent/${change.file}`))
  if (!mine.length) return result
  let source = Buffer.from(result.source).toString('utf8').split('\r\n').join('\n')
  for (const change of mine) {
    if (source.includes(change.after)) continue
    if (!source.includes(change.before)) throw new Error(`The patch does not fit the installed WebTorrent ${change.file}`)
    source = source.replace(change.before, () => change.after)
  }
  return { ...result, source }
}
