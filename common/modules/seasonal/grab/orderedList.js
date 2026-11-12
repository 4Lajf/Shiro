/**
 * An episode's published list laid out in one viewer's order (pure).
 *
 * Owner 2026-11-12: "do re-ordering on the client". The server publishes ONE complete list per episode; the ordering for the
 * viewer's settings is worked out in the app, by the ordering rules the server's own default order was made with (one source,
 * shared with the server). Those rules answer with an ORDER: which releases stand in which section and in what sequence (as
 * indexes into the file's release list), the fields of a release that a setting can change (its labels, crown, card, ladder
 * place, score lines), and which release is the pick and which the player starts on. This module lays such an order over the
 * file and gives the window and the automatic download the list in the shape they read. It decides nothing itself.
 *
 * An order that does not fit the file (an index the file has no release for) gives no list (null): the caller says so, it never
 * shows half of one.
 */

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v)

/** The sections an order arranges. Private-tracker copies are the file's own in every order: shown, never ordered or taken. */
export const ORDERED_SECTIONS = Object.freeze(['recommended', 'usenet', 'foreign', 'possible', 'unseeded', 'unconfirmed'])

/**
 * The file's releases, each once, in the file's own sequence (what an order's indexes count).
 * @param {any} file the published file (today's name for the list: `sections.raw`)
 * @returns {any[]}
 */
export function releasesOf (file) {
  if (Array.isArray(file?.releases)) return file.releases
  return Array.isArray(file?.sections?.raw) ? file.sections.raw : []
}

/**
 * The list in the order given.
 * @param {any} file the published file
 * @param {{ sections?: Record<string, number[]>, rows?: Record<string, Record<string, any>>, pick?: number | null, pickFiles?: any[] | null,
 *   pickReason?: string | null, autoplay?: number | null, resolution?: any, hiddenRevisions?: number } | null | undefined} order
 * @returns {{ sections: Record<string, any[]>, pick: any, autoplay: string | null, hiddenRevisions: number, resolution: any } | null}
 *   the shape the window's view (rankedModal.js `rankedModalView`) and the automatic download (servedDelivery.js
 *   `rankedDeliveryFor`) read; null when the order does not fit the file
 */
export function listInOrder (file, order) {
  if (!isObject(file) || !isObject(order) || !isObject(order.sections)) return null
  const releases = releasesOf(file)
  const changed = isObject(order.rows) ? order.rows : {}
  for (const i of Object.keys(changed)) if (!releases[Number(i)] || !isObject(changed[i])) return null
  /** One object per release, whichever sections list it: what is written on it later (a seeder check) shows in each. */
  const made = new Map()
  const at = (i) => {
    if (!made.has(i)) made.set(i, changed[i] ? { ...releases[i], ...changed[i] } : releases[i])
    return made.get(i)
  }
  /** @type {Record<string, any[]>} */
  const sections = {}
  for (const name of ORDERED_SECTIONS) {
    const indexes = order.sections[name] ?? []
    if (!Array.isArray(indexes) || indexes.some((i) => !Number.isInteger(i) || !releases[i])) return null
    sections[name] = indexes.map(at)
  }
  for (const name of Object.keys(order.sections)) if (!ORDERED_SECTIONS.includes(name)) return null
  sections.private = Array.isArray(file.sections?.private) ? file.sections.private : Array.isArray(file.private) ? file.private : []
  sections.raw = releases.map((_r, i) => at(i))
  const indexOr = (v) => (v == null ? null : Number.isInteger(v) && releases[v] ? v : undefined)
  const autoplay = indexOr(order.autoplay)
  const pick = indexOr(order.pick)
  if (autoplay === undefined || pick === undefined) return null
  return {
    sections,
    pick: pickOf(pick == null ? null : at(pick), order),
    autoplay: autoplay == null ? null : (typeof releases[autoplay]?.key === 'string' ? releases[autoplay].key : null),
    hiddenRevisions: Number(order.hiddenRevisions) || 0,
    resolution: isObject(order.resolution) ? order.resolution : null
  }
}

/**
 * The rows the automatic download chooses among: the file's own list of them when it carries one (AutoGrab's rows, each with
 * its stored proof), else the file's releases.
 * @param {any} file @returns {any[]}
 */
export function downloadRowsOf (file) {
  return Array.isArray(file?.downloadRows) ? file.downloadRows : releasesOf(file)
}

/**
 * The automatic download's choice laid over the file. The choice is AutoGrab's own (the shared choice rules, run in the app
 * over the rows and stored proofs the file carries: nothing is fetched and nothing is asked of the server); it names a row by
 * its index with the files proven for the episode, or says why nothing is taken. The order of the release window does not
 * decide a download: on 300 real lists "the first proven release in the viewer's order" was the walked pick 17% of the time
 * for a viewer with a remembered group (measured 2026-11-12), so the two are separate answers.
 * @param {any} file the published file
 * @param {{ pick?: number | null, pickFiles?: any[] | null, reason?: string | null } | null | undefined} choice
 * @returns {{ sections: Record<string, any[]>, pick: any } | null} what servedDelivery.js `rankedDeliveryFor` reads; null when the
 *   choice does not fit the file
 */
export function downloadFromChoice (file, choice) {
  if (!isObject(file) || !isObject(choice)) return null
  const rows = downloadRowsOf(file)
  const i = choice.pick
  if (i != null && !(Number.isInteger(i) && rows[i])) return null
  const privately = Array.isArray(file.sections?.private) ? file.sections.private : Array.isArray(file.private) ? file.private : []
  return { sections: { recommended: rows, raw: rows, private: privately }, pick: pickOf(i == null ? null : rows[i], { pickFiles: choice.pickFiles, pickReason: choice.reason }) }
}

/**
 * The pick as the automatic download and a hand queue read it: the release the order picked, with the files proven for the
 * episode, or that there is none and why.
 * @param {any | null} release @param {{ pickFiles?: any[] | null, pickReason?: string | null }} order
 */
function pickOf (release, order) {
  if (!release) return { btih: null, pass: false, unknownSwarm: false, reason: typeof order.pickReason === 'string' && order.pickReason ? order.pickReason : 'no_match', usenetHeld: false }
  const nzb = release.kind === 'nzb'
  return {
    btih: typeof release.hash === 'string' && release.hash ? release.hash : null,
    pass: true,
    unknownSwarm: false,
    reason: null,
    name: release.title ?? null,
    size: release.size ?? null,
    kind: nzb ? 'nzb' : 'torrent',
    via: nzb ? 'usenet' : 'shiru',
    ...(nzb ? { nzb: release.nzb ?? null } : {}),
    selectedFiles: Array.isArray(order.pickFiles) ? order.pickFiles : []
  }
}
