/**
 * Several episodes of a show sent to the paired PC (components/ShowContextMenu.svelte, modals/details/DetailsModal.svelte). The PC
 * takes one download at a time and answers when it is queued, so they go one after the other, however many there are. Only the first
 * 24 used to be sent, and nothing said so.
 *
 * Pure: the sending is given. Selftest: selftest.mjs.
 */

/** So many unanswered sends in a row, with the PC not connected, end it: each waits most of a minute. */
const GIVE_UP_AFTER = 3

/**
 * @param {{ startEp: number, endEp: number, send: (episode: number) => Promise<{ ok?: boolean } | null | undefined>, connected?: () => boolean }} o
 * @returns {Promise<{ queued: number, failed: number, left: number }>} `left`: never sent, the PC was gone
 */
export async function sendEpisodesToPc ({ startEp, endEp, send, connected = () => true }) {
  let queued = 0
  let failed = 0
  let inARow = 0
  for (let ep = startEp; ep <= endEp; ep++) {
    const res = await Promise.resolve(send(ep)).catch(() => null)
    if (res?.ok) { queued++; inARow = 0; continue }
    failed++
    if (++inARow >= GIVE_UP_AFTER && !connected()) return { queued, failed, left: endEp - ep }
  }
  return { queued, failed, left: 0 }
}

const episodes = (n) => `${n} episode${n === 1 ? '' : 's'}`

/** What the viewer reads afterwards. @param {{ queued: number, failed: number, left: number }} sent @param {string} pc the PC's name */
export function sentToPcLine ({ queued, failed, left }, pc) {
  const rest = [
    failed > 0 ? `${episodes(failed)} could not be queued.` : '',
    left > 0 ? `${episodes(left)} not sent, because ${pc} stopped answering.` : ''
  ]
  return [queued > 0 ? `Queued ${episodes(queued)} on ${pc}.` : `Could not queue episodes on ${pc}.`, ...(queued > 0 || left > 0 ? rest : [])].filter(Boolean).join(' ')
}
