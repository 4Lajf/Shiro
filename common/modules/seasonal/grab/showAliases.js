/**
 * Shipped per-show search/match aliases. Merged at read time with Seasonal
 * "Fix the search" (`settings.perShow.titleOverrides`). The coverage probe
 * uses the same merge through `collectTitleSources`, so a spelling taught
 * here is the spelling AutoGrab and the audit both search.
 *
 * Keep this list identity-shaped (unique titles), never franchise-head
 * aliases that would steal a sibling season. Do not set seasonHint=2 on
 * Tiniping 182159 — ToonsHub tags Star Catch as S02; wiki Star Catch is S5.
 */

/**
 * @typedef {{
 *   titleOverrides: string[],
 *   untaggedSearch?: boolean
 * }} ShowAlias
 */

/** @type {Record<number, ShowAlias>} */
export const SHOW_ALIASES = {
  // Catch! Tiniping / Teenieping. Unique English season names; ToonsHub files
  // the whole franchise as Catch! Teenieping S0N with the real title in parens.
  182159: {
    titleOverrides: ['Shooting Star Catch! Tiniping', 'Star Catch! Teenieping'],
    untaggedSearch: true
  },
  132034: {
    titleOverrides: ['Catch! Teenieping: Fairies of Emotion'],
    untaggedSearch: true
  },
  157304: {
    titleOverrides: ['Twinkle Catch! Teenieping', 'Banjjagbanjjag Catch! Tiniping'],
    untaggedSearch: true
  },
  166046: {
    titleOverrides: ['Secret Catch! Teenieping', 'Alssongdalssong Catch! Tiniping'],
    untaggedSearch: true
  },
  180520: {
    titleOverrides: [
      'Dessert Catch! Teenieping',
      'Sweet and Sour Catch! Teenieping',
      'Seakomdalkom Catch! Tiniping'
    ],
    untaggedSearch: true
  },
  199603: {
    titleOverrides: ['Princess Catch! Teenieping', 'Princess Catch! Tiniping'],
    untaggedSearch: true
  },
  // Fei Ren Zai: Xianzhi Pian = Gecko "3rd Season Part 2" / AL "Non-human Part 4".
  // Bare "Nonhuman" matches the S01–S02 batch — do not add it.
  130447: {
    titleOverrides: [
      'Fei Ren Zai 3rd Season Part 2',
      'Nonhuman 3rd Season Part 2',
      'Non-human Part 4'
    ]
  }
}

/**
 * @param {number} anilistId
 * @returns {ShowAlias | null}
 */
export function shippedAliasFor (anilistId) {
  const id = Number(anilistId)
  if (!Number.isFinite(id) || id <= 0) return null
  return SHOW_ALIASES[id] || null
}

/**
 * @param {number} anilistId
 * @returns {string[]}
 */
export function shippedTitleOverridesFor (anilistId) {
  const shipped = shippedAliasFor(anilistId)
  return shipped?.titleOverrides ? [...shipped.titleOverrides] : []
}

/**
 * Search stems stay untagged so a unique title still finds ToonsHub rows that
 * carry the wrong S0N on the headline.
 * @param {number} anilistId
 * @returns {boolean}
 */
export function shouldSearchUntagged (anilistId) {
  return !!shippedAliasFor(anilistId)?.untaggedSearch
}
