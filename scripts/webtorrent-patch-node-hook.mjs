/**
 * Load hook for webtorrent-patch-selftest.mjs: hands the selftest WebTorrent's peer.js as Shiru's patch leaves it, also when the
 * installed copy was installed before the patch changed (`pnpm install` applies the patch; a selftest never writes into
 * node_modules).
 */
let change

/** @param {{ before: string, after: string }} data the patch's change to lib/peer.js */
export function initialize (data) {
  change = data
}

export async function load (url, context, nextLoad) {
  const result = await nextLoad(url, context)
  if (!change || !url.endsWith('/webtorrent/lib/peer.js')) return result
  const source = Buffer.from(result.source).toString('utf8').split('\r\n').join('\n')
  if (source.includes(change.after)) return result
  if (!source.includes(change.before)) throw new Error('The patch does not fit the installed WebTorrent lib/peer.js')
  return { ...result, source: source.replace(change.before, () => change.after) }
}
