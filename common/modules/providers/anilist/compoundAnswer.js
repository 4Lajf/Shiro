/**
 * What the search by several titles at once (anilist.js `alSearchCompound`) hands back when AniList's answer holds no show.
 *
 * Until 2026-11-13 both "the request failed" and "AniList answered and knows none of these titles" handed back what was kept
 * from an earlier search, which is nothing for a title never found. The Library's scan (library/scan.js) takes "nothing" for
 * "AniList did not answer": so a file whose name AniList does not know was never remembered as "matched nothing", and was
 * looked up again 2, 5, 15 and 60 minutes later, with the same answer each time. Seen that day in the packaged app with a file
 * named "Zz Look Folder Watch - 07.mkv": two scans, 120 s apart, each "1 looked up (1 with no answer)", nothing stored.
 *
 * Now: an earlier search's result is still used when there is one (as before); with none, an ANSWER that holds no show is an
 * empty list ("no such show", an answer), and only a request with no answer hands back nothing.
 *
 * @template T
 * @param {{ answered: boolean, kept: T | null | undefined }} o `answered`: AniList sent data for the request; `kept`: the
 *   result of an earlier search of the same titles, if any
 * @returns {T | [] | undefined}
 */
export function emptyCompoundAnswer ({ answered, kept }) {
  if (kept != null) return kept
  return answered ? [] : undefined
}
