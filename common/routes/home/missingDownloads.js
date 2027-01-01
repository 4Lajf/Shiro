/**
 * Home's "Download missing episodes" on a phone: it asks where they should go when a PC is paired, and sends them there or
 * downloads them here. On a PC it is always here. Pure: what it asks and does is given. Selftest: scripts/home-layout-selftest.mjs.
 */
import { sendEpisodesToPc, sentToPcLine } from '../../modules/library/sendToPc.js'
import { missingCheckWords } from '../../modules/seasonal/grab/missingCheckWords.js'

/**
 * @param {{
 *   choose: () => Promise<'remote' | 'local' | 'none' | null>,
 *   here: () => Promise<any>,
 *   waiting: () => Promise<any[]>,
 *   send: (target: any) => Promise<{ ok?: boolean } | null | undefined>,
 *   connected?: () => boolean,
 *   pc?: string,
 *   limit?: number
 * }} o `here`: the check that downloads on this device; `waiting`: the next missing episode of each show, for the PC; `limit`: how
 *   many downloads one press may start
 * @returns {Promise<{ kind: 'success' | 'message' | 'error', text: string } | null>} what the viewer is told; null when they cancelled
 */
export async function downloadMissing ({ choose, here, waiting, send, connected, pc = 'your PC', limit = 8 }) {
  const where = await choose()
  if (!where || where === 'none') return null
  if (where === 'local') return missingCheckWords(await here(), { limit })
  const all = await waiting().catch(() => null)
  if (!all?.length) return missingCheckWords({ ok: !!all }, { limit })
  const targets = all.slice(0, limit)
  const sent = await sendEpisodesToPc({ startEp: 0, endEp: targets.length - 1, send: (i) => send(targets[i]), connected })
  const more = sent.queued > 0 && all.length > targets.length ? ' Press again for more.' : ''
  return { kind: sent.queued > 0 ? 'success' : 'error', text: sentToPcLine(sent, pc) + more }
}
