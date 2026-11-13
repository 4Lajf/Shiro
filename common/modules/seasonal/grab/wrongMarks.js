/**
 * The downloads the viewer marked as the wrong episode ("Wrong episode: get another download"), as the picker asks for them.
 * The marks live with the Library (library/wrongEpisode.js), which reads the app's cache; the picker (client.js) is also loaded
 * where there is no cache (its tests), so it asks through here and the Library's module names itself as the one who answers
 * when the app loads it. Nobody named: no download is marked.
 */

/** @type {(anilistId: number, episode: number) => string[]} */
let reader = () => []

/** @param {(anilistId: number, episode: number) => string[]} fn */
export function setWrongHashesReader (fn) {
  if (typeof fn === 'function') reader = fn
}

/**
 * The downloads never to take for that episode again, as lower-case fingerprints.
 * @param {number} anilistId @param {number} episode @returns {string[]}
 */
export function wrongHashesFor (anilistId, episode) {
  try {
    return (reader(anilistId, episode) || []).map((h) => String(h || '').toLowerCase()).filter(Boolean)
  } catch {
    return []
  }
}
