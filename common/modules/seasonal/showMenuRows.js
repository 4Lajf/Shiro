/**
 * The four top rows of a show's right-click menu: which are greyed, why, and which episode the two that open the downloads
 * window are about. Pure: the menu hands in what it knows of the card.
 *
 * Owner 2026-11-10: the default view must work with no AniList sign-in. Until 2026-11-13 all four rows were greyed for a
 * signed-out viewer, with no word why: the menu knew only "the next episode the viewer is behind on", and signed out nobody
 * is behind on anything. A plain click on the same card opened the downloads window all along, for the newest aired episode.
 *
 * - "Find downloads" and "Play": the episode the viewer is behind on, else the newest aired one (what a click opens). Greyed
 *   only when nothing has aired.
 * - "Download" (the app picks by itself): the episode the viewer is behind on. Signed in and caught up there is none:
 *   "Nothing to download". Signed out there is no list to be behind on, so it is the newest aired episode, as for the two rows
 *   above (owner 2026-11-13, asked "Signed out, should 'Download the best one' work?": "yes").
 * - "Download missing episodes": needs the viewer's list to know which ones are missing. Signed out: "Sign in first".
 * A greyed row says why in the row itself, as "Watch online · Not available yet" does. No greyed row is without a reason.
 */

/** A show with no episode out yet. */
export const NOTHING_AIRED = 'Nothing aired yet'
/** A row that needs the viewer's list, signed out. */
export const SIGN_IN_FIRST = 'Sign in first'
/** A row that needs an aired episode the viewer has not watched, signed in and caught up. */
export const NOTHING_TO_DOWNLOAD = 'Nothing to download'

/**
 * @param {{ behindEpisode?: number | null, latestAired?: number | null, behind?: number | null, signedIn?: boolean }} [o]
 *   `behindEpisode`: the next episode the viewer is behind on (the card's own episode when it is one episode's card), null
 *   when there is none; `latestAired`: the newest aired episode's number, 0 when nothing aired; `behind`: how many aired
 *   episodes the viewer has not watched
 * @returns {{ openEpisode: number | null, downloadEpisode: number | null, find: { off: boolean, why: string },
 *   play: { off: boolean, why: string }, download: { off: boolean, why: string }, missing: { off: boolean, why: string } }}
 *   `downloadEpisode`: the episode "Download" takes, null when the row is off
 */
export function showMenuRows ({ behindEpisode = null, latestAired = 0, behind = 0, signedIn = true } = {}) {
  const newest = Number(latestAired)
  const behindOn = behindEpisode == null || !Number.isFinite(Number(behindEpisode)) ? null : Number(behindEpisode)
  const openEpisode = behindOn ?? (Number.isFinite(newest) && newest >= 1 ? newest : null)
  const nothing = openEpisode == null
  const opens = { off: nothing, why: nothing ? NOTHING_AIRED : '' }
  // Why a row that needs "behind" is off: nothing aired; else signed out; else the viewer is signed in and caught up.
  const why = (off) => (!off ? '' : nothing ? NOTHING_AIRED : !signedIn ? SIGN_IN_FIRST : NOTHING_TO_DOWNLOAD)
  // Signed out, "Download" takes what a click opens: the card's own episode, else the newest aired one.
  const downloadEpisode = signedIn ? behindOn : openEpisode
  const downloadOff = downloadEpisode == null
  const missingOff = !(Number(behind) >= 1) || !signedIn
  return {
    openEpisode,
    downloadEpisode,
    find: { ...opens },
    play: { ...opens },
    download: { off: downloadOff, why: why(downloadOff) },
    missing: { off: missingOff, why: why(missingOff) }
  }
}
