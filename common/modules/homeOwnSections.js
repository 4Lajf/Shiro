/**
 * The viewer's own rows on Home (RSS feeds and custom sections). Home's order (settings `homeSections`) names a row by its title, so
 * a new name has to be carried over there, or the row leaves Home with its place, sort and format. Pure.
 */
import { freeName } from './util.js'

/** The titles of the app's own rows. An own row never takes one: Home could then show only one of the two. */
const APP_ROWS = ['New on Shiro', 'Dubbed Releases', 'Subbed Releases', 'Sequels You Missed', 'Stories You Missed', 'Continue Watching', 'Watching List', 'Rewatching List', 'Completed List', 'Planning List', 'Paused List', 'Dropped List', 'Popular This Season', 'Upcoming Next Season', 'Trending Now']
const appRows = (settings) => [...APP_ROWS, ...(settings.adult === 'hentai' ? ['Hentai Releases'] : [])]

/**
 * The title each own row has on Home: of two with one name the second gets a number. A feed without an address has no row, and no title.
 * @param {Record<string, any>} settings
 * @returns {{ rssFeedsNew: Array<string | null>, customSections: string[] }} in the order of the settings
 */
export function ownTitles (settings) {
  const taken = new Set(appRows(settings))
  const own = (title) => {
    const free = freeName(title, taken)
    taken.add(free)
    return free
  }
  return {
    rssFeedsNew: (settings.rssFeedsNew || []).map(([title, url]) => url?.trim?.() ? own(title) : null),
    customSections: (settings.customSections || []).map(([title]) => own(title))
  }
}

/**
 * Home's order after one of the viewer's rows got another name.
 * @param {Record<string, any>} settings as they are before the change
 * @param {'rssFeedsNew' | 'customSections'} list @param {number} index @param {string} name
 * @returns {any[]} the new `homeSections`
 */
export function homeAfterRename (settings, list, index, name) {
  const before = ownTitles(settings)
  const after = ownTitles({ ...settings, [list]: settings[list].map((row, i) => i === index ? [name, ...row.slice(1)] : row) })
  const all = (titles) => [...titles.rssFeedsNew, ...titles.customSections]
  const now = all(after)
  // Every own row at once: a name that is free again also changes the number behind another row's.
  const renamed = new Map(all(before).map((title, i) => [title, now[i]]).filter(([title]) => title != null))
  const live = new Set([...renamed.keys(), ...appRows(settings)])
  return (settings.homeSections || [])
    // A line left behind by a row that is gone, under the very name this one takes now.
    .filter(([title]) => live.has(title) || !now.includes(title))
    .map((row) => renamed.has(row[0]) && renamed.get(row[0]) !== row[0] ? [renamed.get(row[0]), ...row.slice(1)] : row)
}

const plain = (title) => String(title ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
const isFeedLine = (row) => Array.isArray(row[1]) || row[1] === 'N/A'

/**
 * Home's order of an install where a row was renamed before the name was carried over. A line without a row may as well come from a row
 * that was deleted, so it is taken for a renamed one only when the names differ in nothing but spaces and capitals, it is a line of that
 * kind, and nothing else could be meant.
 * @param {Record<string, any>} settings
 * @returns {any[] | null} the mended order, or null when nothing is certain
 */
export function mendedHome (settings) {
  const home = settings.homeSections || []
  const titles = ownTitles(settings)
  const live = new Set([...titles.rssFeedsNew, ...titles.customSections, ...appRows(settings), 'Hentai Releases'])
  const shown = new Set(home.map(([title]) => title))
  const lost = home.filter(([title]) => !live.has(title))
  const missing = [...titles.rssFeedsNew.map((title) => ({ title, feed: true })), ...titles.customSections.map((title) => ({ title, feed: false }))]
    .filter(({ title }) => title != null && !shown.has(title))
  const found = new Map()
  for (const row of lost) {
    const fits = missing.filter(({ title }) => plain(title) && plain(title) === plain(row[0]))
    if (fits.length === 1 && fits[0].feed === isFeedLine(row) && lost.filter(([title]) => plain(title) === plain(row[0])).length === 1) found.set(row, fits[0].title)
  }
  return found.size ? home.map((row) => found.has(row) ? [found.get(row), ...row.slice(1)] : row) : null
}
