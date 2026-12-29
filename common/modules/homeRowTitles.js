/**
 * The name a home row is shown under. Three rows are stored under older names (settings `homeSections`, the feed's own title,
 * sections.js): the stored name stays the row's key, and only what the viewer reads changes. Every other row's name is shown as
 * it is stored (a user's own feed names among them).
 */
const SHOWN = Object.freeze({
  'New on Shiro': 'Newly uploaded episodes',
  'New on Shiru': 'Newly uploaded episodes',
  'Subbed Releases': 'New subtitled episodes',
  'Dubbed Releases': 'New dubbed episodes'
})

/**
 * @param {string} title the row's stored name
 * @returns {string} the name the viewer reads
 */
export function homeRowTitle (title) {
  return Object.hasOwn(SHOWN, title) ? SHOWN[/** @type {keyof typeof SHOWN} */ (title)] : title
}
