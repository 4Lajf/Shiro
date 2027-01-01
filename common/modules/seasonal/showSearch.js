/**
 * Whether a show search got no answer, so that an empty list does not mean "no such show": AniList did not reply, and the shows the app
 * holds itself (`fromFallback`) have none of that name either.
 * @param {any} res `anilistClient.search`
 */
export function searchNotAnswered (res) {
  const found = res?.data?.Page?.media
  return !Array.isArray(found) || (!found.length && (!!res.fromFallback || !!res.errors?.length))
}
