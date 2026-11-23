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

/** Fields a published file carries beside the served row: stripped when a row is shown. */
const NOT_ROW = Object.freeze(['judged', 'wideSection', 'onlyAsPick'])

/** The sections an order arranges. Private-tracker copies are the file's own in every order: shown, never ordered or taken. */
export const ORDERED_SECTIONS = Object.freeze(['recommended', 'usenet', 'foreign', 'possible', 'unseeded', 'unconfirmed'])

/**
 * Strip file-internal fields from a release row, merging optional per-viewer overrides.
 * @param {any} release @param {Record<string, any> | null | undefined} [patch]
 */
function stripFileRow (release, patch = null) {
  const row = patch ? { ...release, ...patch } : { ...release }
  for (const k of NOT_ROW) delete row[k]
  return row
}

/**
 * The file's releases, each once, in the file's own sequence (what an order's indexes count).
 * @param {any} file the published file (v2: `releases`; earlier shape: `sections.raw`)
 * @returns {any[]}
 */
export function releasesOf (file) {
  if (Array.isArray(file?.releases)) return file.releases
  return Array.isArray(file?.sections?.raw) ? file.sections.raw : []
}

/**
 * Private-tracker rows carried by the file, untouched by viewer ordering.
 * @param {any} file @returns {any[]}
 */
export function privateRowsOf (file) {
  if (Array.isArray(file?.sections?.private)) return file.sections.private
  if (Array.isArray(file?.private)) return file.private
  const releases = releasesOf(file)
  const priv = file?.default?.sections?.private
  if (Array.isArray(priv) && priv.length) {
    return priv.map((i) => (Number.isInteger(i) && releases[i] ? stripFileRow(releases[i], file.default?.rows?.[i]) : null)).filter(Boolean)
  }
  return releases.filter((r) => r?.wideSection === 'private' || r?.private === true || !!r?.privateTracker).map((r) => stripFileRow(r))
}

/**
 * Expand the server's precomputed `file.default` section indexes into the exact `RankResponse` shape (mirrors
 * `anime-release-index/src/live/list-file.mjs` `listFileDefault`). Returns null when the file carries no `default.sections`.
 * @param {any} file
 */
export function defaultListFromFile (file) {
  const d = file?.default
  if (!isObject(file) || !isObject(d) || !isObject(d.sections)) return null
  const releases = releasesOf(file)
  const made = new Map()
  const at = (i) => {
    if (!Number.isInteger(i) || !releases[i]) return null
    if (!made.has(i)) made.set(i, stripFileRow(releases[i], d.rows?.[i]))
    return made.get(i)
  }
  /** @type {Record<string, any[]>} */
  const sections = {}
  for (const k of ['recommended', 'usenet', 'private', 'foreign', 'possible', 'unseeded', 'unconfirmed', 'raw']) {
    const indexes = d.sections[k]
    if (indexes == null) { sections[k] = []; continue }
    if (!Array.isArray(indexes)) return null
    const rows = []
    for (const i of indexes) {
      const row = at(i)
      if (!row) return null
      rows.push(row)
    }
    sections[k] = rows
  }
  return {
    list: sections.recommended || [],
    sections,
    pick: d.pick ?? null,
    autoplay: typeof d.autoplay === 'string' ? d.autoplay : null,
    hiddenRevisions: Number(d.hiddenRevisions) || 0,
    resolution: isObject(d.resolution) ? d.resolution : null,
    ...(d.adultBlocked === true ? { adultBlocked: true } : {})
  }
}

/**
 * The list in the order given.
 * @param {any} file the published file
 * @param {{ sections?: Record<string, number[]>, rows?: Record<string, Record<string, any>>, pick?: number | null, pickObj?: any,
 *   pickFiles?: any[] | null, pickReason?: string | null, autoplay?: number | null, resolution?: any, hiddenRevisions?: number,
 *   adultBlocked?: boolean } | null | undefined} order
 * @returns {{ sections: Record<string, any[]>, pick: any, autoplay: string | null, hiddenRevisions: number, resolution: any, adultBlocked?: boolean } | null}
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
    if (!made.has(i)) made.set(i, stripFileRow(releases[i], changed[i]))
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
  sections.private = order.adultBlocked === true ? [] : privateRowsOf(file)
  const rawList = []
  const seenKey = new Set()
  const addRaw = (row) => {
    const k = typeof row?.key === 'string' && row.key ? row.key : null
    if (k && seenKey.has(k)) return
    if (k) seenKey.add(k)
    rawList.push(row)
  }
  if (order.adultBlocked === true) {
    sections.raw = []
  } else if (Array.isArray(order.raw)) {
    if (order.raw.some((i) => !Number.isInteger(i) || !releases[i])) return null
    for (const i of order.raw) {
      if (order.hiddenAdult?.has?.(i)) continue
      addRaw(at(i))
    }
    sections.raw = rawList
  } else {
    // Keep every release once (matching the file's own release list while preserving shared row object identity).
    for (let i = 0; i < releases.length; i++) {
      const r = releases[i]
      if (r?.wideSection === 'private' || r?.onlyAsPick === true) continue
      if (order.hiddenAdult?.has?.(i)) continue
      addRaw(at(i))
    }
    sections.raw = rawList
  }
  const indexOr = (v) => (v == null ? null : Number.isInteger(v) && releases[v] ? v : undefined)
  const autoplay = indexOr(order.autoplay)
  const pick = indexOr(order.pick)
  if (autoplay === undefined || pick === undefined) return null
  const resolvedPick = isObject(order.pickObj) ? order.pickObj : pickOf(pick == null ? null : at(pick), order)
  return {
    sections,
    pick: resolvedPick,
    autoplay: autoplay == null ? null : (typeof releases[autoplay]?.key === 'string' ? releases[autoplay].key : null),
    hiddenRevisions: Number(order.hiddenRevisions) || 0,
    resolution: isObject(order.resolution) ? order.resolution : null,
    ...(order.adultBlocked === true ? { adultBlocked: true } : {})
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
 * Unpack a resolution variant of `downloadRows` (`file.downloadRowsBy[res]`): integer entries refer into `file.downloadRows`;
 * objects stand for themselves (matches `anime-release-index/src/live/rank-snapshot.mjs` `unpackRows`).
 * @param {any} file @param {string} resolution
 * @returns {any[] | null}
 */
export function downloadRowsForResolution (file, resolution) {
  const base = downloadRowsOf(file)
  const res = String(resolution ?? '')
  const baseRes = String(file?.profile?.resolution ?? '1080')
  if (res === baseRes || !file?.downloadRowsBy) return base
  const packed = file.downloadRowsBy[res]
  if (!Array.isArray(packed)) {
    return Array.isArray(file.resolutions) && !file.resolutions.includes(res) ? null : base
  }
  return packed.map((entry) => (Number.isInteger(entry) ? base[entry] : entry)).filter(Boolean)
}

const rowHash = (r) => String(r?.hash || r?.infoHash || r?.btih || '').toLowerCase()
const normalizeRowHash = (row) => {
  if (!isObject(row)) return row
  const h = rowHash(row)
  return h && row.hash !== h ? { ...row, hash: h } : row
}

/**
 * The automatic download's choice laid over the file. The choice is AutoGrab's own (the shared choice rules, run in the app
 * over the rows and stored proofs the file carries: nothing is fetched and nothing is asked of the server); it names a row by
 * its index with the files proven for the episode, or says why nothing is taken. The order of the release window does not
 * decide a download: on 300 real lists "the first proven release in the viewer's order" was the walked pick 17% of the time
 * for a viewer with a remembered group (measured 2026-11-12), so the two are separate answers.
 * @param {any} file the published file
 * @param {{ pick?: number | null, pickObj?: any, pickRow?: any, pickFiles?: any[] | null, reason?: string | null,
 *   usenetHeld?: boolean, unknownSwarm?: boolean, detail?: any, usenetRows?: any[], foreignRows?: any[] } | null | undefined} choice
 * @returns {{ sections: Record<string, any[]>, pick: any } | null} what servedDelivery.js `rankedDeliveryFor` reads; null when the
 *   choice does not fit the file
 */
export function downloadFromChoice (file, choice) {
  if (!isObject(file) || !isObject(choice)) return null
  const rows = Array.isArray(choice.rows) ? choice.rows : downloadRowsOf(file)
  const i = choice.pick
  if (i != null && !(Number.isInteger(i) && rows[i])) return null
  const privately = privateRowsOf(file)
  const usenet = Array.isArray(choice.usenetRows)
    ? choice.usenetRows
    : releasesOf(file).filter((r) => r?.kind === 'nzb' || r?.wideSection === 'usenet').map((r) => stripFileRow(r))
  const foreign = Array.isArray(choice.foreignRows)
    ? choice.foreignRows
    : releasesOf(file).filter((r) => r?.language?.foreign === true || r?.wideSection === 'foreign').map((r) => stripFileRow(r))
  const pickedRow = choice.pickRow || (i == null ? null : rows[i])
  const pick = isObject(choice.pickObj)
    ? choice.pickObj
    : pickOf(pickedRow, {
      pickFiles: choice.pickFiles,
      pickReason: choice.reason,
      usenetHeld: choice.usenetHeld,
      unknownSwarm: choice.unknownSwarm,
      detail: choice.detail
    })
  const cleanRows = rows.map((r) => normalizeRowHash(stripFileRow(r)))
  let recommended = cleanRows
  if (choice.pickRow) {
    const pickClean = normalizeRowHash(stripFileRow(choice.pickRow))
    const pickHash = rowHash(pickClean)
    const rest = pickHash
      ? cleanRows.filter((r) => rowHash(r) !== pickHash || (r?.kind === 'nzb') !== (pickClean?.kind === 'nzb'))
      : cleanRows
    recommended = [pickClean, ...rest]
  }
  return {
    sections: {
      recommended,
      usenet,
      private: privately,
      foreign,
      possible: [],
      unseeded: [],
      unconfirmed: [],
      raw: recommended
    },
    pick
  }
}

/**
 * The pick as the automatic download and a hand queue read it: the release the order picked, with the files proven for the
 * episode, or that there is none and why.
 * @param {any | null} release
 * @param {{ pickFiles?: any[] | null, pickReason?: string | null, usenetHeld?: boolean, unknownSwarm?: boolean, detail?: any }} order
 */
function pickOf (release, order) {
  if (!release) {
    return {
      btih: null,
      pass: false,
      unknownSwarm: order.unknownSwarm === true,
      reason: typeof order.pickReason === 'string' && order.pickReason ? order.pickReason : 'no_match',
      usenetHeld: order.usenetHeld === true,
      ...(order.detail && typeof order.detail === 'object' ? { detail: order.detail } : {})
    }
  }
  const nzb = release.kind === 'nzb'
  const hash = String(release.hash || release.infoHash || release.btih || '').toLowerCase()
  const files = Array.isArray(order.pickFiles) ? order.pickFiles : []
  return {
    btih: /^[0-9a-f]{40}$/.test(hash) ? hash : null,
    pass: true,
    unknownSwarm: order.unknownSwarm === true,
    reason: null,
    name: release.title ?? release.name ?? null,
    ...(typeof release.displayName === 'string' && release.displayName ? { displayName: release.displayName } : {}),
    size: release.size ?? null,
    kind: nzb ? 'nzb' : 'torrent',
    via: nzb ? 'usenet' : 'shiru',
    ...(nzb ? { nzb: release.nzb ?? null, nzbSelectedFiles: files } : {}),
    ...(release.nyaa != null ? { nyaa: release.nyaa } : {}),
    ...(release.sukebei != null ? { sukebei: release.sukebei } : {}),
    ...(release.adult === true ? { adult: true } : {}),
    selectedFiles: files
  }
}
