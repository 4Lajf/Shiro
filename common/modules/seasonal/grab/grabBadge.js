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
 * The mark's words.
 * @param {{ status?: string, reason?: string | null, episode?: number } | null | undefined} ev a grab record
 * @returns {string}
 */
export function badgeLabel (ev) {
  if (!ev) return ''
  if (ev.reason === 'paused') return `Paused · Episode ${ev.episode}`
  if (ev.status === 'downloading') return `Downloading · Episode ${ev.episode}`
  if (ev.status === 'queued' || ev.status === 'matched') return `Queued · Episode ${ev.episode}`
  if (ev.status === 'queued_nzb') return `With your Usenet app · Episode ${ev.episode}`
  // The reason is the hover's own red line, so the title says only which episode was not downloaded.
  if (ev.status === 'failed' || ev.status === 'skipped') return `Not downloaded · Episode ${ev.episode}`
  return ''
}
