/**
 * What came of "Retry" on the failed downloads (components/banner/DecisionBanner.svelte), in one message for one press. Nothing was said
 * before, whatever came of it.
 */
import { reasonLabel } from './reasons.js'

const downloads = (n) => `${n} download${n === 1 ? '' : 's'}`

/**
 * @param {Array<{ title: string, episode: number, res: any }>} tried each with `retryGrab`'s answer, null when it broke
 * @returns {{ kind: 'success' | 'warning' | 'message', title: string, description: string } | null} null: nothing to say, the viewer
 *   closed a question on the way
 */
export function retryWords (tried) {
  const asked = tried.filter(({ res }) => !res?.cancelled)
  if (!asked.length) return null
  const isTaken = ({ res }) => !!res?.ok && !res.picker && (res.enqueued > 0 || res.matched > 0)
  const taken = asked.filter(isTaken)
  if (asked.length === 1) {
    const [{ title, episode, res }] = asked
    const name = `${title} · Episode ${episode}`
    if (taken.length) return { kind: 'success', title: name, description: res.enqueued > 0 ? 'The download was started.' : 'It is already downloaded.' }
    const reason = res?.picker?.reason || res?.reason
    return { kind: 'message', title: name, description: reason ? reasonLabel(reason) : 'It could not be downloaded. Try again in a moment.' }
  }
  const missed = asked.length - taken.length
  return {
    kind: missed ? 'warning' : 'success',
    title: taken.length ? `${downloads(taken.length)} started` : 'No download was started',
    description: missed ? `${missed} episode${missed === 1 ? '' : 's'} could still not be downloaded.` : ''
  }
}
