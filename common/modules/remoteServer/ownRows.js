/**
 * The viewer's own rows on Home (custom sections, feeds) between devices that share app preferences. Home's order (`homeSections`)
 * names a row by its title, so the rows travel beside it, and two devices' lists are joined: a row is only taken away where it was
 * taken away on purpose, which the state both had last (`base`) tells.
 *
 * A feed whose address holds a key, or is on a server at home, stays on its device, and so does its line on Home. One that was shared
 * before it got such an address is still sent as it was then: left out, it would count as deleted on the other devices. Renamed here, it
 * keeps the name it has there, which is remembered (`names`, pairs of the name here and the one there). A line whose row is
 * not here (from an older Shiro, which sends the names alone) is put aside and sent back with the next change, or the row would leave
 * Home over there.
 */
import { ownTitles } from '@/modules/homeOwnSections.js'
import { withoutSecrets } from '@/modules/settingsSecrets.js'
import { freeName } from '@/modules/util.js'
import { classifyRemoteHostReachability } from './protocol.js'

export const OWN_ROW_LISTS = ['customSections', 'rssFeedsNew']
export const OWN_ROW_KEYS = ['homeSections', ...OWN_ROW_LISTS]

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const isRowList = (list) => Array.isArray(list) && list.every((row) => Array.isArray(row) && typeof row[0] === 'string')
/** One of the app's own rows: no row of the viewer gets its title. */
const isAppRow = (title) => ownTitles({ adult: 'hentai', customSections: [[title]] }).customSections[0] !== title

function staysHere (row) {
  const url = String(row[1] ?? '').trim()
  return classifyRemoteHostReachability(url) !== 'public' || !same(withoutSecrets({ rssFeedsNew: [row] }).rssFeedsNew, [row])
}

/** Every own row under the one title it has on Home. A feed without an address has none (`title: null`). */
function rowsOf (settings) {
  const titles = ownTitles(settings)
  return OWN_ROW_LISTS.flatMap((list) => (settings[list] || []).map((row, i) => {
    const title = titles[list][i]
    return { list, title, row: title == null ? row : [title, ...row.slice(1)], isLocal: title == null || (list === 'rssFeedsNew' && staysHere(row)) }
  }))
}

const listOf = (rows, list) => rows.filter((r) => r.list === list).map(({ row }) => row)

const hasRow = (list, title) => isRowList(list) && list.some((row) => row[0] === title)

/**
 * The feeds' names on the other devices after one was renamed here. Every feed at once: a name also changes the number behind another's.
 * @param {Record<string, any>} settings as they are before the change
 * @param {number} index @param {string} name
 * @param {Record<string, any>} [base] what was synced last
 * @param {Array<[string, string]>} [names]
 * @returns {Array<[string, string]>}
 */
export function namesAfterRename (settings, index, name, base = {}, names = []) {
  const feeds = settings.rssFeedsNew
  const after = feeds.map((row, i) => i === index ? [name, ...row.slice(1)] : row)
  const titlesOf = (list) => ownTitles({ ...settings, rssFeedsNew: list }).rssFeedsNew.map((title, i) => title ?? list[i][0])
  const now = titlesOf(after)
  const known = new Map(names)
  const given = new Set(known.values())
  return titlesOf(feeds).map((title, i) => [now[i], known.get(title) ?? (hasRow(base.rssFeedsNew, title) && !given.has(title) ? title : null)])
    .filter(([title, there]) => there != null && there !== title)
}

/**
 * The settings with each feed that stays here under the name the other devices know it by.
 * @returns {{ settings: Record<string, any>, kept: Array<{ title: string, there: string, row: any[] }> }} `kept`: the ones with another name here
 */
function asKnownThere (settings, base, names) {
  const known = new Map(names)
  const rows = rowsOf(settings)
  const used = new Set(rows.map(({ title, row }) => title ?? row[0]))
  const kept = []
  const feeds = rows.filter(({ list }) => list === 'rssFeedsNew').map(({ title, row, isLocal }) => {
    const there = isLocal ? known.get(title ?? row[0]) : null
    if (there == null || used.has(there) || !hasRow(base.rssFeedsNew, there)) return row
    used.add(there)
    kept.push({ title: row[0], there, row })
    return [there, ...row.slice(1)]
  })
  if (!kept.length) return { settings, kept }
  const thereOf = new Map(kept.map(({ title, there }) => [title, there]))
  const home = settings.homeSections
  const shown = new Set((home || []).map(([title]) => title))
  const stale = new Set(kept.filter(({ title }) => shown.has(title)).map(({ there }) => there))
  return {
    settings: { ...settings, rssFeedsNew: feeds, ...(home ? { homeSections: home.filter(([title]) => !stale.has(title)).map((line) => thereOf.has(line[0]) ? [thereOf.get(line[0]), ...line.slice(1)] : line) } : {}) },
    kept
  }
}

/**
 * Home's order and the own rows as the other devices get them. A key the settings do not have is left out.
 * @param {Record<string, any>} settings
 * @param {Array<[number, any[]]>} [aside] the lines put aside, each with its place
 * @param {Record<string, any>} [base] what was synced last
 * @param {Array<[string, string]>} [names] the feeds' names there (`namesAfterRename`)
 */
export function ownRowsToSend (settings, aside = [], base = {}, names = []) {
  settings = asKnownThere(settings, base, names).settings
  const rows = rowsOf(settings).map((r) => {
    const before = r.isLocal && isRowList(base[r.list]) && base[r.list].find(([title]) => title === (r.title ?? r.row[0]))
    return before ? { ...r, row: before, isLocal: false } : r
  })
  const out = {}
  for (const list of OWN_ROW_LISTS) if (Array.isArray(settings[list])) out[list] = listOf(rows.filter((r) => !r.isLocal), list)
  if (Array.isArray(settings.homeSections)) {
    const hidden = new Set(rows.filter((r) => r.isLocal).map(({ title }) => title))
    const here = new Set([...rows.map(({ title }) => title), ...settings.homeSections.map(([title]) => title)])
    out.homeSections = settings.homeSections.filter(([title]) => !hidden.has(title))
    for (const [at, line] of aside) if (!here.has(line[0])) out.homeSections.splice(at, 0, line)
  }
  return out
}

/**
 * This device's rows and Home joined with those that arrived.
 * @param {Record<string, any>} settings as they are here
 * @param {Record<string, any>} incoming what arrived; a list an older Shiro does not know is missing
 * @param {Record<string, any>} [base] what both had last; empty the first time: then every row of both stays
 * @param {Array<[string, string]>} [names] the feeds' names there (`namesAfterRename`)
 * @returns {{ patch: Record<string, any>, aside: Array<[number, any[]]> | null, names: Array<[string, string]> }} `aside`: null when Home
 *   did not arrive; `names`: the ones still to be remembered
 */
export function joinOwnRows (settings, incoming, base = {}, names = []) {
  const { settings: known, kept } = asKnownThere(settings, base, names)
  const { patch, aside } = joinKnownRows(known, incoming, base)
  const feeds = [...(patch.rssFeedsNew || known.rssFeedsNew || [])]
  const titles = new Set([...feeds, ...(patch.customSections || known.customSections || [])].map(([title]) => title))
  const now = new Map(names)
  for (const { title, there, row } of kept) {
    const at = feeds.findIndex((feed) => feed[0] === there && same(feed.slice(1), row.slice(1)))
    if (at === -1) continue
    // A row that arrived under the name this one has here keeps it.
    const free = freeName(title, titles)
    titles.add(free)
    feeds[at] = [free, ...row.slice(1)]
    if (free !== title) {
      now.delete(title)
      now.set(free, there)
      patch.rssFeedsNew = feeds
      patch.homeSections = patch.homeSections || known.homeSections
    }
    if (patch.homeSections && !hasRow(feeds, there)) patch.homeSections = patch.homeSections.map((line) => line[0] === there ? [free, ...line.slice(1)] : line)
  }
  if (patch.rssFeedsNew) patch.rssFeedsNew = feeds
  if (!patch.homeSections) delete patch.homeSections
  // Gone there, or the name of another feed here by now: it is this one's no more.
  const there = isRowList(incoming.rssFeedsNew) ? incoming.rssFeedsNew : base.rssFeedsNew
  return { patch, aside, names: [...now].filter(([, title]) => hasRow(there, title) && !hasRow(feeds, title)) }
}

/** `joinOwnRows` with every row under its name on the other devices. */
function joinKnownRows (settings, incoming, base) {
  const local = rowsOf(settings)
  const renamed = new Map()
  const baseRows = (list) => new Map((isRowList(base[list]) ? base[list] : []).map((row) => [row[0], row]))
  const arrived = OWN_ROW_LISTS.filter((list) => isRowList(incoming[list]))
  const taken = new Set([...local.map(({ title }) => title), ...arrived.flatMap((list) => incoming[list].map(([title]) => title))])
  const arrivedIn = new Map(arrived.flatMap((list) => incoming[list].map((row) => [row[0], { list, row }])))

  // Two different rows that were given one name on two devices: the one here gets a number.
  for (const r of local) {
    const other = arrivedIn.get(r.title)
    if (r.title == null || !other) continue
    const isSameRow = other.list === r.list && (same(other.row, r.row) || baseRows(r.list).has(r.title))
    if (isSameRow) continue
    const title = freeName(r.title, taken)
    taken.add(title)
    renamed.set(r.title, title)
    r.title = title
    r.row = [title, ...r.row.slice(1)]
  }

  const rows = []
  for (const list of OWN_ROW_LISTS) {
    const mine = local.filter((r) => r.list === list)
    if (!arrived.includes(list)) {
      rows.push(...mine)
      continue
    }
    const before = baseRows(list)
    const isUntouched = (row) => same(before.get(row[0]), row)
    for (const row of incoming[list]) {
      const own = mine.find((r) => r.title === row[0])
      if (own) rows.push(isUntouched(own.row) || !before.has(row[0]) ? { ...own, row } : own)
      else if (!isUntouched(row)) rows.push({ list, title: row[0], row, isLocal: false })
    }
    rows.push(...mine.filter((r) => !arrivedIn.has(r.title) && (r.isLocal || !isUntouched(r.row))))
  }

  const patch = {}
  const sendable = (all, list) => listOf(all.filter((r) => !r.isLocal), list)
  for (const list of arrived) {
    if (renamed.size || !same(sendable(rows, list), sendable(local, list))) patch[list] = listOf(rows, list)
  }
  if (!isRowList(incoming.homeSections)) {
    if (renamed.size && Array.isArray(settings.homeSections)) patch.homeSections = settings.homeSections.map((line) => renamed.has(line[0]) ? [renamed.get(line[0]), ...line.slice(1)] : line)
    return { patch, aside: null }
  }

  const own = new Map(rows.filter(({ title }) => title != null).map((r) => [r.title, r]))
  const gone = new Set(OWN_ROW_LISTS.flatMap((list) => [...baseRows(list).keys()]).filter((title) => !own.has(title)))
  const isOnlyHere = (r) => r.isLocal && !arrivedIn.has(r.title)
  const unfinished = new Set(local.filter(({ title }) => title == null).map(({ row }) => row[0])) // its address is being written
  const isHere = ([title]) => own.has(title) || isAppRow(title) || unfinished.has(title)
  const homeBefore = isRowList(base.homeSections) ? new Set(base.homeSections.map(([title]) => title)) : null
  const mine = (settings.homeSections || []).map((line) => renamed.has(line[0]) ? [renamed.get(line[0]), ...line.slice(1)] : line)
  // A row new here is no change of the order: its line goes into the one that arrived.
  const counts = ([title]) => isAppRow(title) || (homeBefore.has(title) && own.has(title) && !isOnlyHere(own.get(title)))
  const isChangedHere = !!homeBefore && !same(mine.filter(counts), base.homeSections.filter(counts))
  const theirs = incoming.homeSections.filter(isHere)
  const [home, other] = isChangedHere ? [mine.filter(isHere), theirs] : [theirs, mine]
  for (const [at, line] of other.entries()) {
    const row = own.get(line[0])
    // Taken off Home on the other device only when that one had the row itself: an older Shiro was sent the name alone.
    const wasShared = homeBefore?.has(line[0]) && baseRows(row?.list).has(line[0])
    if (row && (isOnlyHere(row) || !wasShared) && !home.some(([title]) => title === line[0])) home.splice(at, 0, line)
  }
  if (!same(home, settings.homeSections)) patch.homeSections = home
  return { patch, aside: [...incoming.homeSections.entries()].filter(([, line]) => !isHere(line) && !gone.has(line[0])) }
}
