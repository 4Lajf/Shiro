/** List changes as the clients take them, laid over each other: what of an older one a newer one leaves standing. Pure. */

/** The parts of a list entry a change can name. */
const PARTS = ['status', 'episode', 'repeat', 'score', 'notes', 'private', 'customLists', 'startedAt', 'completedAt']
/** @param {Record<string, any>} variables */
export const namedParts = (variables) => PARTS.filter((name) => variables?.[name] !== undefined)

const asByHand = (variables) => {
  if (!variables?.watched) return variables || {}
  const { watched, isRewatch, startedAt, completedAt, ...rest } = variables
  const dates = Object.entries({ startedAt, completedAt }).filter(([, date]) => date?.year)
  return dates.length ? { ...rest, guessedDates: Object.fromEntries(dates) } : rest
}

/** An older change with a newer one of the same show laid over it: what the newer one does not name stays. */
export const mergeVariables = (older, newer) => {
  // `watched` (helper.js `updateEntry`) marks a change that comes from playback alone; a choice made by hand among them wins. The dates
  // of the playback stay ones for an entry that has none.
  const both = older?.watched && newer?.watched
  const [before, after] = both ? [older, newer] : [older, newer].map(asByHand)
  const merged = { ...before, ...Object.fromEntries(Object.entries(after || {}).filter(([, value]) => value !== undefined)) }
  if (before?.guessedDates && after?.guessedDates) merged.guessedDates = { ...before.guessedDates, ...after.guessedDates }
  return merged
}

/**
 * A change without the parts that newer ones have named since.
 * @param {Record<string, any>} variables @param {string[]} newer the parts named since
 * @returns {Record<string, any> | null} null when nothing of it is left to save
 */
export function stillNamed (variables, newer) {
  if (!namedParts(variables).some((name) => newer.includes(name))) return variables
  const left = Object.fromEntries(Object.entries(asByHand(variables)).filter(([name]) => !newer.includes(name)))
  return namedParts(left).length ? left : null
}

/**
 * What of a change was not overtaken by one made after it that the site took.
 * @param {{ type: 'entry' | 'delete', change: Record<string, any>, madeAt: number }} change
 * @param {{ parts: Record<string, number>, deletedAt: number }} taken when the change that named each part was made (`noteTaken`)
 */
export function notOvertaken ({ type, change, madeAt }, { parts, deletedAt }) {
  if (deletedAt > madeAt) return null
  const newer = Object.keys(parts).filter((name) => parts[name] > madeAt)
  if (type === 'delete') return newer.length ? null : change
  return stillNamed(change, newer)
}

/** What a site took of a show so far, with one more change. @param {{ parts: Record<string, number>, deletedAt: number } | undefined} before @param {{ type: string, change: Record<string, any>, madeAt: number }} change */
export function noteTaken (before, { type, change, madeAt }) {
  if (type === 'delete') return { parts: {}, deletedAt: Math.max(before?.deletedAt || 0, madeAt) }
  const parts = { ...before?.parts }
  for (const name of namedParts(change)) parts[name] = Math.max(parts[name] || 0, madeAt)
  return { parts, deletedAt: before?.deletedAt || 0 }
}

const sameDate = (a, b) => ['year', 'month', 'day'].every((part) => (a?.[part] || null) === (b?.[part] || null))
/**
 * Whether an account's entry already is as a change wants it.
 * @param {any} entry @param {Record<string, any>} variables @param {'score' | 'scoreRaw'} scoreField the entry's score on the scale the change uses
 */
export function alreadyHolds (entry, variables, scoreField) {
  if (!entry) return false
  return namedParts(variables).every((name) => {
    const wanted = variables[name]
    if (name === 'episode') return Number(entry.progress) === Number(wanted)
    if (name === 'score') return Number(entry[scoreField]) === Number(wanted)
    if (name === 'repeat') return (Number(entry.repeat) || 0) === (Number(wanted) || 0)
    if (name === 'notes') return (entry.notes || '') === (wanted || '')
    if (name === 'customLists') return JSON.stringify((entry.customLists || []).filter((list) => list.enabled).map((list) => list.name).sort()) === JSON.stringify([...wanted].sort())
    if (name === 'startedAt' || name === 'completedAt') return sameDate(entry[name], wanted)
    return entry[name] === wanted
  })
}

/**
 * What an account's entry, read after a save that got no answer, says about it. Only what is newer than everything this app knows of is
 * another device's: the entry as it was just before the save (`heldAt`) or the time the save was sent, and this app's own saves.
 * @template {{ sent: Record<string, any>[], sentAt?: number, heldAt?: number }} T
 * @param {any} live the entry, null when there is none
 * @param {{ items: T[], ownAt: number, isSame: (entry: any, change: Record<string, any>) => boolean }} o
 * @returns {{ taken: T[], isNewer: boolean }} `taken`: the changes that did arrive
 */
export function afterNoAnswer (live, { items, ownAt, isSame }) {
  const taken = live ? items.filter(({ sent }) => sent.some((change) => isSame(live, change))) : []
  const { sent, sentAt, heldAt } = items[0]
  const isNewer = !!live && !taken.length && sent.length > 0 && live.updatedAt > Math.max(ownAt, heldAt ?? Math.floor(sentAt / 1_000))
  return { taken, isNewer }
}
