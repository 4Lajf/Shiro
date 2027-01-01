/**
 * What the list editor (components/Scoring.svelte) sends. A part of the entry the app has not read and the viewer did not change is
 * left out of the save, so the site keeps its own: a show can be on the account's list (added on the website, or the list not read
 * yet) while the app holds no entry for it, and the entry it holds can be older than the account's (watched on another device).
 *
 * Pure: no imports, no app state. Selftest: listEditor.selftest.mjs.
 */

/** A date field's value as AniList's date; an empty field is a date with nothing in it, which clears it. @param {string} value */
export function toFuzzy (value) {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '')
  return parts ? { year: Number(parts[1]), month: Number(parts[2]), day: Number(parts[3]) } : { year: null, month: null, day: null }
}

/**
 * The dates that take a change back: what the entry had before it, and an empty date where it had none and has one now. A date the change
 * left alone is not named.
 * @param {any} before the entry before the change @param {any} now the entry as it is
 */
export function undoneDates (before, now) {
  const day = (date) => date?.year ? `${date.year}-${date.month || 0}-${date.day || 0}` : ''
  return Object.fromEntries(Object.values(DATES).filter((name) => day(before?.[name]) !== day(now?.[name]))
    .map((name) => [name, before?.[name]?.year ? before[name] : toFuzzy('')]))
}

/** A score on 100 as AniList's smileys (35, 60 and 85 are its own steps) and as its stars (10, 30, 50, 70, 90); 0 is not rated. @param {number} raw */
export const smileyOf = (raw) => raw >= 61 ? 3 : raw >= 36 ? 2 : raw > 0 ? 1 : 0
/** @param {number} raw */
export const starsOf = (raw) => raw >= 90 ? 5 : raw >= 70 ? 4 : raw >= 50 ? 3 : raw >= 30 ? 2 : raw > 0 ? 1 : 0

/** @param {{ name: string, enabled: boolean }[]} lists */
export const ticked = (lists) => lists.filter((list) => list.enabled).map((list) => list.name)

/**
 * An entry's custom lists after a save, which names every ticked one: as the site answers them.
 * @param {{ name: string, enabled: boolean }[] | null | undefined} lists the entry's before it @param {string[]} names
 */
export const withTicked = (lists, names) => [...new Set([...(lists || []).map((list) => list.name), ...names])].map((name) => ({ name, enabled: names.includes(name) }))

/**
 * Which parts of an entry the app knows. `entry`: the entry as such (its episode, rewatches and dates). `fresh`: as the list has them
 * now, and not only as the app's copy does.
 * @param {any} entry the entry held, null when the app holds none
 * @param {{ fresh?: boolean, account?: boolean }} o `fresh`: read from the site just now (no entry is then an answer too);
 *   `account`: signed in, so that an entry the app does not hold can still exist
 */
export function knownParts (entry, { fresh = false, account = false } = {}) {
  const none = !entry && (fresh || !account)
  return {
    fresh: none || fresh || !account,
    entry: none || !!entry,
    score: none || (!!entry && (fresh || entry.scoreRaw !== undefined)),
    notes: none || (!!entry && entry.notes !== undefined),
    private: none || (!!entry && (fresh || typeof entry.private === 'boolean')),
    lists: none || (!!entry && (fresh || Array.isArray(entry.customLists)))
  }
}

/** The dates of the editor and the names the list sites' clients take them by. */
const DATES = { startDate: 'startedAt', finishDate: 'completedAt' }
/** Whether an entry has a date known only in part (a year, or a year and month): no day to show, and still its own. @param {any} entry @param {string} field */
export const partKnown = (entry, field) => {
  const date = entry?.[DATES[field]]
  return !!date?.year && !(date.month && date.day)
}

/**
 * The day a status fills in by itself, as helper.js `getFuzzyDate` does: no start date for a show that was finished before today, and
 * never a finish date before the start.
 * @param {'startDate' | 'finishDate'} field @param {{ startDate?: string, finishDate?: string }} other the dates the entry has @param {string} today
 * @returns {string} '' for none
 */
export function guessedDay (field, { startDate = '', finishDate = '' }, today) {
  if (field === 'startDate') return finishDate && today > finishDate ? '' : today
  return startDate > today ? startDate : today
}

/**
 * The episode a show stands at once a status is chosen for it: a completed show was seen to its end, and a rewatch of one that was
 * begins before its first episode. Any other choice, and a rewatch that is under way already, leaves the episode alone.
 * @param {string} status the chosen one @param {any} entry the entry before it @param {{ total?: number, isFinished?: boolean }} show
 * @returns {number | null} null: as it is
 */
export function statusEpisode (status, entry, { total = 0, isFinished = false }) {
  if (status === 'COMPLETED') return total && isFinished ? total : null
  if (status !== 'REPEATING' || !entry || entry.status === 'REPEATING') return null
  return entry.status === 'COMPLETED' || (total && isFinished && Number(entry.progress) >= total) ? 0 : null
}

/**
 * @param {{ id: number, idMal?: number }} show
 * @param {{ status: string, episode: number, scoreRaw: number, repeat: number, startDate: string, finishDate: string, notes: string, isPrivate: boolean, customLists: { name: string, enabled: boolean }[] }} now what the editor shows
 * @param {{ original: any, touched: Set<string>, guessed: Set<string>, known: ReturnType<typeof knownParts>, ani: boolean, entry?: any, gone?: any }} o
 *   `guessed`: the dates the editor filled in by itself when the status was chosen; `entry`: the one the editor was filled from;
 *   `gone`: the same once it was taken off the list elsewhere, so a save puts it back whole
 * @returns {{ variables: Record<string, any>, waiting: { dates: Record<string, any>, lists: boolean } | null }} `waiting`: what can only
 *   be sent once the account's entry was read (`addWaiting`)
 */
export function editorVariables (show, now, { original, touched, guessed, known, ani, entry = null, gone = null }) {
  const sends = (field, part = known.entry) => (part && known.fresh) || touched.has(field)
  const lists = ticked(now.customLists)
  const variables = {
    id: show.id,
    idMal: show.idMal,
    ...(!known.entry || sends('status') ? { status: now.status } : {}),
    ...(sends('episode') ? { episode: now.episode } : {}),
    // AniList score scale is out of 100, others use a scale of 10.
    ...(sends('score', ani ? known.score : known.entry) ? { score: ani ? now.scoreRaw : Math.round(now.scoreRaw / 10) } : {}),
    ...(sends('repeat') ? { repeat: now.repeat } : {}),
    lists
  }
  const waiting = { dates: {}, lists: false }
  // A date is sent only when it was changed here: one left alone stays as the list site has it (a date AniList knows only
  // in part has no day to show, and must not be cleared by a save that never touched it).
  for (const [field, name] of Object.entries(DATES)) {
    if (now[field] === original[field] || (guessed.has(field) && partKnown(entry, field))) {
      if (gone?.[name]?.year) variables[name] = gone[name]
      continue
    }
    if (!known.fresh && guessed.has(field)) waiting.dates[name] = toFuzzy(now[field])
    else variables[name] = toFuzzy(now[field])
  }
  // The notes are kept on every list (AniList, MyAnimeList, this device); the private mark and the custom lists are AniList's own.
  if (sends('notes', known.notes)) variables.notes = now.notes
  if (ani && sends('private', known.private)) variables.private = now.isPrivate
  if (ani && now.customLists.length) {
    // The lists are saved as a whole: with the account's own not read, the viewer's ticks are put on them first.
    if (known.lists && known.fresh) variables.customLists = lists
    else waiting.lists = touched.has('lists')
  }
  return { variables, waiting: waiting.lists || Object.keys(waiting.dates).length ? waiting : null }
}

/**
 * What waited for the account's entry, once it was read: a filled-in date where the account has none, and the lists as they are
 * there with the viewer's ticks on them.
 * @param {Record<string, any>} variables @param {{ dates: Record<string, any>, lists: boolean }} waiting
 * @param {any} entry the account's entry, null when it has none @param {{ name: string, enabled: boolean }[]} lists its lists, ticks applied
 */
export function addWaiting (variables, waiting, entry, lists) {
  const dates = Object.fromEntries(Object.entries(waiting.dates).filter(([name]) => !entry?.[name]?.year))
  // They were filled in without the account's other date: they have to fit it too (`guessedDay`).
  const day = (date) => date?.year && date.month && date.day ? [date.year, date.month, date.day].map((part) => String(part).padStart(2, '0')).join('-') : ''
  const other = (name) => day(variables[name] ?? dates[name] ?? entry?.[name])
  if (dates.startedAt && !guessedDay('startDate', { finishDate: other('completedAt') }, day(dates.startedAt))) delete dates.startedAt
  if (dates.completedAt) dates.completedAt = toFuzzy(guessedDay('finishDate', { startDate: other('startedAt') }, day(dates.completedAt)))
  return { ...variables, ...dates, ...(waiting.lists ? { customLists: ticked(lists) } : {}) }
}

/**
 * The same with the account's entry not read: the lists go by the app's own copy where it holds them, and a filled-in date is kept for
 * when the change is sent later (helper.js `waitingNow`).
 * @param {Record<string, any>} variables @param {{ dates: Record<string, any>, lists: boolean }} waiting
 * @param {ReturnType<typeof knownParts>} known @param {{ name: string, enabled: boolean }[]} lists the copy's lists, ticks applied
 */
export function addUnread (variables, waiting, known, lists) {
  return { ...variables, ...(Object.keys(waiting.dates).length ? { guessedDates: waiting.dates } : {}), ...(waiting.lists && known.lists ? { customLists: ticked(lists) } : {}) }
}
