/**
 * What a poster's small mark says about an episode's automatic download (MissedPosterCard.svelte), pure.
 *
 * An episode handed to the viewer's Usenet app (SABnzbd / NZBGet) is under way like any other download, and the poster says
 * who has it: before this the record's status (`queued_nzb`) had no branch on any screen, so the poster showed nothing while
 * the app worked and nothing when it was done (half-built audit 2026-11-12, HB04).
 */

/** The statuses of a download that is under way (the mark's blue tone). */
export const UNDER_WAY = ['queued', 'downloading', 'matched', 'queued_nzb']

/** @param {{ status?: string } | null | undefined} ev */
export function isUnderWay (ev) {
  return !!ev && UNDER_WAY.includes(String(ev.status))
}

/**
 * Whether the record is a wait for the viewer's groups that is still running: stored as `failed`/`skipped` with the reason
 * `wrong_group` and an end (`detail.heldUntil`) still ahead. It is not a failure while it runs: the poster said "Not downloaded"
 * in red and offered Retry for it (7.13, look of 19 Nov). The pending-decisions banner leaves out the same rows (pendingDecisions.js).
 * @param {{ status?: string, reason?: string | null, detail?: { heldUntil?: number } | null } | null | undefined} ev
 * @param {number} [now]
 */
export function isWaitingForGroup (ev, now = Date.now()) {
  if (!ev || (ev.status !== 'failed' && ev.status !== 'skipped')) return false
  if (ev.reason !== 'wrong_group') return false
  const until = Number(ev.detail?.heldUntil)
  return Number.isFinite(until) && until > now
}

/**
 * How many of the episodes behind (after `progress`, up to `aired`) are not on disk and still waiting for the viewer's groups:
 * the poster's progress bar does not mark those red as missing.
 * @param {Array<{ status?: string, reason?: string | null, episode?: number, detail?: any }> | null | undefined} events the show's grab records
 * @param {{ progress?: number, aired?: number, onDisk?: (episode: number) => boolean, now?: number }} [o]
 */
export function waitingBehind (events, { progress = 0, aired = 0, onDisk = () => false, now = Date.now() } = {}) {
  const eps = new Set()
  for (const ev of Array.isArray(events) ? events : []) {
    const ep = Number(ev?.episode)
    if (!(ep > progress && ep <= aired) || !isWaitingForGroup(ev, now) || onDisk(ep)) continue
    eps.add(ep)
  }
  return eps.size
}

/**
 * The mark's words.
 * @param {{ status?: string, reason?: string | null, episode?: number, detail?: any } | null | undefined} ev a grab record
 * @param {number} [now]
 * @returns {string}
 */
export function badgeLabel (ev, now = Date.now()) {
  if (!ev) return ''
  if (ev.reason === 'paused') return `Paused · Episode ${ev.episode}`
  if (ev.reason === 'waiting_to_continue') return `Waiting to continue · Episode ${ev.episode}`
  if (ev.reason === 'waiting_for_server') return `Waiting for your server · Episode ${ev.episode}`
  // The reason's own words (reasons.js), while the wait still runs.
  if (isWaitingForGroup(ev, now)) return `Waiting for your group · Episode ${ev.episode}`
  if (ev.status === 'downloading') return `Downloading · Episode ${ev.episode}`
  if (ev.status === 'queued' || ev.status === 'matched') return `Queued · Episode ${ev.episode}`
  if (ev.status === 'queued_nzb') return `With your Usenet app · Episode ${ev.episode}`
  // The reason is the hover's own red line, so the title says only which episode was not downloaded.
  if (ev.status === 'failed' || ev.status === 'skipped') return `Not downloaded · Episode ${ev.episode}`
  return ''
}
