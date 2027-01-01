/**
 * The show of one row of an imported list file, asked of AniList by its id. No answer (offline, AniList busy) is not "no such show":
 * taken for that, a list loaded while offline read "Imported 0 anime" as a success.
 * @param {() => Promise<any>} ask
 * @returns {Promise<{ media: any, isAnswered: boolean }>} `media`: null when there is none, or no answer
 */
export async function lookUpShow (ask) {
  try {
    const res = await ask()
    if (res?.data?.Media?.id) return { media: res.data.Media, isAnswered: true }
    const errors = Array.isArray(res?.errors) ? res.errors : []
    const isUnknown = errors.length ? errors.every((error) => Number(error?.status) === 404 || /not found/i.test(error?.message || error?.title || '')) : !!res?.data
    return { media: null, isAnswered: isUnknown && !res?.fromFallback }
  } catch {
    return { media: null, isAnswered: false }
  }
}

/**
 * What the viewer is told after a list file was loaded.
 * @param {{ imported: number, unknown: number, unanswered: number, unsaved?: number }} counts `unknown`: no such show on AniList;
 *   `unanswered`: it could not be asked; `unsaved`: this device did not take it
 * @returns {{ kind: 'success' | 'warning' | 'error', title: string, description?: string }}
 */
export function importMessage ({ imported, unknown, unanswered, unsaved = 0 }) {
  const shows = (n) => `${n} ${n === 1 ? 'show' : 'shows'}`
  const lines = [
    ...(unsaved ? [`${shows(unsaved)} could not be saved. This device may be out of room for your list.`] : []),
    ...(unanswered ? [`${shows(unanswered)} could not be looked up because AniList did not answer. Check your connection, then import the file again.`] : []),
    ...(unknown ? [`${shows(unknown)} could not be found on AniList.`] : [])
  ]
  if (!imported) return { kind: 'error', title: 'Nothing was imported', description: lines.join(' ') }
  return { kind: unanswered || unsaved ? 'warning' : 'success', title: `Imported ${shows(imported)}`, ...(lines.length ? { description: lines.join(' ') } : {}) }
}
