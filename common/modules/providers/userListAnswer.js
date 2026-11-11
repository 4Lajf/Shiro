/**
 * The viewer's list as Home's rows get it (providers/helper.js `userLists`). An answer with neither data nor an error (a failed
 * request that came back empty) becomes an answer with an error in the app's own words, so the rows (sections.js, upstream's
 * `if (!res?.data && res?.errors) throw res.errors[0]`) show that line and never read a list off nothing (2026-11-11: "Cannot read
 * properties of undefined (reading 'MediaListCollection')").
 */

/** What the app says when the list could not be loaded and the site gave no reason. */
export const LIST_NOT_LOADED = 'Failed to load your anime list. Try refreshing or signing in again from Profiles.'

/**
 * @param {any} res a list answer: `{ data }`, `{ errors: [{ message }] }`, or nothing usable
 * @returns {any} `res` when it has data or an error, else `{ errors: [{ message: LIST_NOT_LOADED }] }`
 */
export function userListAnswer (res) {
  if (res?.data || res?.errors?.[0]) return res
  return { errors: [{ message: LIST_NOT_LOADED }] }
}
