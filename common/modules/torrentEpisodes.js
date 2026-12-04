/**
 * The per-episode half of the downloads page, kept out of Svelte so it can be tested.
 *
 * A download is tracked as the episodes inside it, not as one swarm. The worker reports one
 * row per video file while a torrent is staged (`describeEpisodeFiles`); this module decides
 * what the list shows once that live feed stops (a completed or seeding torrent, a session
 * restored from cache), which number each row really is (a user-locked or runtime-proven
 * mapping beats the filename parse), when the "which episode is this?" picker should open by
 * itself, and which choices that picker offers.
 *
 * Nothing here imports app state: storage is injected, so the same functions run under node.
 */

/**
 * What to stage after the user answered the picker for a torrent nothing was downloading from.
 *
 * Writing the locked mapping alone fixes a label, not a selection: the worker's vetoed intent
 * still selects no file. So the torrent is staged again for the chosen episode with the derived
 * delivery hints skipped (`skipDeliveryHints`): the season hint that matched nothing is what
 * vetoed it. The worker keeps a valid intent's files over a vetoed one, and when even the plain
 * episode matches no name it falls back to the pack's videos, which the card states. Either way
 * something downloads and the list says what — never a silent nothing.
 *
 * @param {{ restageOnChoice?: boolean } | null | undefined} target the picker's target
 * @param {{ episode?: unknown }} choice
 * @returns {{ episodes: number[], opts: { skipDeliveryHints: true } } | null}
 */
export function restageAfterChoice (target, choice) {
  if (!target?.restageOnChoice || !isEpisodeNumber(choice?.episode)) return null
  return { episodes: [Number(choice.episode)], opts: { skipDeliveryHints: true } }
}

/**
 * The entry a torrent as a whole belongs to, from the entries its files are mapped to.
 *
 * `setHash` used to overwrite the torrent's own `mediaId` with whatever entry the last written
 * file pointed at. "Wrong episode?" on one file of a TV pack, re-pointed to the season's OVA,
 * therefore moved the whole card — its title, cover and every other episode — to the OVA. A
 * correction to one file must change that file only.
 *
 * The torrent follows the entry most of its files point to. On a tie the current entry stays;
 * failing that, the entry just written. A single-file torrent still follows its one file,
 * since that file is the whole torrent. Files whose mapping failed do not vote.
 *
 * Files with no mapping yet vote for the current entry when the caller knows how many files the
 * torrent holds (`totalFiles`). A staged pack has mappings for almost none of its files — found
 * in the app: the one file the user re-pointed was the only mapping, so it was the "majority"
 * and the whole card moved to the OVA anyway. `current` is the torrent's own entry, or the entry
 * it was staged for when it has no record yet.
 *
 * @param {Array<{ mediaId?: unknown, failed?: unknown }>} files the torrent's file mappings, after the write
 * @param {unknown} current the torrent's mediaId before the write (or its staged target's)
 * @param {unknown} written the mediaId just written for one file
 * @param {number} [totalFiles] the torrent's video files, mapped or not; 0 when unknown
 * @returns {unknown}
 */
export function torrentMediaIdForFiles (files, current, written, totalFiles = 0) {
  /** @type {Map<string, { id: unknown, n: number }>} */
  const counts = new Map()
  let mapped = 0
  for (const file of Array.isArray(files) ? files : []) {
    if (file?.mediaId == null || file.failed) continue
    mapped++
    const key = String(file.mediaId)
    const slot = counts.get(key) || { id: file.mediaId, n: 0 }
    slot.n++
    counts.set(key, slot)
  }
  const unmapped = Math.max(0, (Number(totalFiles) || 0) - mapped)
  if (unmapped && current != null) {
    const key = String(current)
    const slot = counts.get(key) || { id: current, n: 0 }
    slot.n += unmapped
    counts.set(key, slot)
  }
  if (!counts.size) return written ?? current
  const top = Math.max(...[...counts.values()].map((slot) => slot.n))
  const tied = [...counts.values()].filter((slot) => slot.n === top)
  if (current != null && tied.some((slot) => String(slot.id) === String(current))) return current
  return (tied.find((slot) => String(slot.id) === String(written)) || tied[0]).id
}

/**
 * An episode number the download path may carry. Episode 0 is a real episode (a prologue,
 * a `S00` special), so it is kept; `null`, `''`, `false` and non-integers are not numbers —
 * `Number(null) === 0` must never turn a missing episode into a request for episode 0.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isEpisodeNumber (value) {
  if (value == null || typeof value === 'boolean') return false
  if (typeof value === 'string' && !value.trim()) return false
  const n = Number(value)
  return Number.isInteger(n) && n >= 0
}

/**
 * The episode a play request carries: the requested one when it is a number (0 included),
 * else whatever was playing. The old `search.episode || previous` replaced episode 0 with
 * the previous episode.
 *
 * @param {unknown} requested
 * @param {unknown} previous
 */
export function playbackEpisode (requested, previous) {
  return isEpisodeNumber(requested) ? Number(requested) : previous
}

/**
 * The wanted-episode list a stage sends to the worker: the explicit list when given, else
 * the search's one episode. Episode 0 survives; a missing episode does not become 0.
 *
 * @param {unknown[] | null | undefined} episodes
 * @param {unknown} [fallbackEpisode]
 * @returns {number[]}
 */
export function stagedEpisodeList (episodes, fallbackEpisode) {
  const source = Array.isArray(episodes) && episodes.length ? episodes : [fallbackEpisode]
  return [...new Set(source.filter(isEpisodeNumber).map(Number))]
}

const baseName = (path) => String(path || '').split(/[\\/]/).pop() || ''

/**
 * Rows a torrent's stored file mappings can stand in for, when no live worker rows exist and
 * none were remembered (a completed torrent restored after a restart). These know only what
 * the mapping knows: the file's identity, its name and its episode, not its size or index.
 *
 * @param {Array<{ fileHash?: string, episode?: unknown, parseObject?: any, seasonalFilePath?: string }> | null | undefined} files
 */
export function rowsFromMappings (files) {
  if (!Array.isArray(files)) return []
  const seen = new Set()
  const rows = []
  for (const file of files) {
    const fileHash = String(file?.fileHash || '')
    if (!fileHash || seen.has(fileHash)) continue
    seen.add(fileHash)
    const name = baseName(file?.seasonalFilePath) || baseName(file?.parseObject?.file_name) || 'Unnamed file'
    rows.push({
      index: null,
      name,
      episode: isEpisodeNumber(file?.episode) ? Number(file.episode) : null,
      size: 0,
      downloaded: 0,
      progress: 0,
      done: false,
      wanted: true,
      fileHash
    })
  }
  return rows
}

/**
 * Which number each row is, once the stored mappings have had their say.
 *
 * A user-locked correction (the picker, the file editor) and a runtime-proven seasonal
 * mapping beat the filename parse — that is the whole point of the picker re-pointing a
 * file. A row the parse could not number takes the resolver's number when it has one. The
 * worker's own number is kept as `parsedEpisode`.
 *
 * @param {any[]} rows
 * @param {any[] | null | undefined} mappingFiles
 */
export function mergeEpisodeRows (rows, mappingFiles) {
  const byHash = new Map()
  for (const file of Array.isArray(mappingFiles) ? mappingFiles : []) {
    if (file?.fileHash) byHash.set(String(file.fileHash), file)
  }
  return (Array.isArray(rows) ? rows : []).map((row) => {
    const mapping = row?.fileHash ? byHash.get(String(row.fileHash)) : null
    const parsed = isEpisodeNumber(row?.episode) ? Number(row.episode) : null
    const mapped = mapping && isEpisodeNumber(mapping.episode) ? Number(mapping.episode) : null
    const locked = !!mapping?.locked
    const authoritative = mapped != null && (locked || !!mapping?.seasonalRuntimeVerified)
    const episode = authoritative
      ? mapped
      : parsed != null ? parsed : (mapped != null && !mapping?.failed ? mapped : null)
    return {
      ...row,
      episode,
      parsedEpisode: parsed,
      // A mapping the resolver marked failed is the "resolve failed" signal for the picker.
      failed: !!(mapping?.failed && !locked),
      locked,
      ...(mapping?.mediaId != null ? { mediaId: Number(mapping.mediaId) || mapping.mediaId } : {})
    }
  })
}

/**
 * The rows a download card lists.
 *
 * Live worker rows while the torrent is staged; the last rows the worker reported once it
 * completes or seeds (the worker stops reporting them there, which is why the list used to
 * vanish on completion); the stored file mappings as the last resort. A finished torrent's
 * wanted rows are done by definition.
 *
 * @param {{ liveRows?: any[], remembered?: { rows?: any[] } | null, mappingFiles?: any[] | null, finished?: boolean }} input
 */
export function episodeRowsForCard ({ liveRows, remembered, mappingFiles, finished } = {}) {
  const live = Array.isArray(liveRows) && liveRows.length ? liveRows : null
  const stored = !live && Array.isArray(remembered?.rows) && remembered.rows.length ? remembered.rows : null
  let rows = live || stored || rowsFromMappings(mappingFiles)
  if (!live && finished) {
    rows = rows.map((row) => row.wanted ? { ...row, done: true, progress: 1, downloaded: row.size || row.downloaded || 0 } : row)
  }
  return mergeEpisodeRows(rows, mappingFiles)
}

/**
 * The toggle's text: what the list holds, in the torrent's own tense.
 *
 * A card on the completed list is not necessarily finished: clicking an active card pauses it,
 * and a paused torrent moves there at whatever progress it had. "1 episode downloaded" on a
 * 1.9% pack read as a download that had finished — or, once the drawer hid, one that was gone.
 * `finished` (the card's own all-pieces-done check) decides between downloaded and paused.
 *
 * @param {any[]} rows
 * @param {{ completed?: boolean, finished?: boolean }} [opts]
 */
export function episodeListSummary (rows, opts = {}) {
  const list = Array.isArray(rows) ? rows : []
  const wanted = list.filter((row) => row.wanted).length
  const skipped = list.length - wanted
  const noun = `episode${wanted === 1 ? '' : 's'}`
  const finished = opts.finished ?? opts.completed
  const head = !opts.completed
    ? `${wanted} ${noun} downloading`
    : finished
      ? `${wanted} ${noun} downloaded`
      : `${wanted} ${noun} paused`
  return { head, skipped: skipped ? `${skipped} skipped in this pack` : '', wanted, skippedCount: skipped }
}

/**
 * The row the picker should open on by itself, or null.
 *
 * Opens only for a decision the downloads side cannot make: a wanted file the parser could
 * not number (or the resolver marked failed), two wanted files that claim the same number,
 * or a whole-pack fallback whose staged episode no row names. A row the user already locked
 * is never asked about again. A file of a one-episode work (a film) needs no number.
 *
 * A vetoed selection asks too: every file contradicted the target (most often a season hint a
 * manual queue derived from the show's title, which no file in the pack states), so nothing is
 * downloading. The user picks which file is the episode rather than the pack sitting there
 * silently at 0 (`restageAfterChoice` then fetches it).
 *
 * @param {any[]} rows effective rows (`mergeEpisodeRows`)
 * @param {{ wholePackFallback?: boolean, stagedEpisode?: unknown, episodeCount?: unknown, selectionVetoed?: boolean }} [opts]
 * @returns {{ row: any, reason: 'unresolved' | 'resolve_failed' | 'ambiguous' | 'whole_pack' | 'vetoed' } | null}
 */
export function episodePickerCandidate (rows, opts = {}) {
  const list = Array.isArray(rows) ? rows : []
  const wanted = list.filter((row) => row?.wanted)
  if (opts.selectionVetoed && !wanted.length) {
    const row = list.find((r) => r?.fileHash && !r.locked)
    return row ? { row, reason: 'vetoed' } : null
  }
  const open = wanted.filter((row) => row.fileHash && !row.locked)
  if (!open.length) return null
  const count = Number(opts.episodeCount)
  const oneEpisodeWork = Number.isInteger(count) && count === 1 && list.length === 1
  if (!oneEpisodeWork) {
    const unresolved = open.find((row) => !isEpisodeNumber(row.episode))
    if (unresolved) return { row: unresolved, reason: 'unresolved' }
  }
  const failed = open.find((row) => row.failed)
  if (failed) return { row: failed, reason: 'resolve_failed' }
  const counts = new Map()
  for (const row of wanted) {
    if (isEpisodeNumber(row.episode)) counts.set(Number(row.episode), (counts.get(Number(row.episode)) || 0) + 1)
  }
  const duplicate = open.find((row) => isEpisodeNumber(row.episode) && counts.get(Number(row.episode)) > 1)
  if (duplicate) return { row: duplicate, reason: 'ambiguous' }
  if (opts.wholePackFallback) {
    const staged = isEpisodeNumber(opts.stagedEpisode) ? Number(opts.stagedEpisode) : null
    if (staged == null || !wanted.some((row) => row.episode === staged)) return { row: open[0], reason: 'whole_pack' }
  }
  return null
}

/** One auto-open per torrent and staged episode. */
export function pickerAutoOpenKey (infoHash, stagedEpisode) {
  const hash = String(infoHash || '').trim().toLowerCase()
  if (!hash) return ''
  return `${hash}:${isEpisodeNumber(stagedEpisode) ? Number(stagedEpisode) : 'pack'}`
}

/** After one auto-open, the next waits this long, so closing one never opens another. */
export const PICKER_AUTO_OPEN_COOLDOWN_MS = 60_000

/**
 * Whether the picker may open by itself now.
 *
 * Never in the player. Never over another modal: the picker's modal entry has no siblings,
 * so opening it closes whatever else is open. Never twice for one torrent/episode, and never
 * within the cooldown of the last auto-open, so a page of uncertain downloads cannot chain
 * pickers one after another. Only for a torrent still downloading — a finished download's
 * row keeps its "Wrong episode?" button instead of interrupting.
 *
 * @param {{ candidate?: any, page?: string, modalCount?: number, completed?: boolean, mediaId?: unknown, key?: string, alreadyShown?: boolean, now?: number, lastAutoOpenAt?: number }} input
 */
export function shouldAutoOpenPicker (input = {}) {
  if (!input.candidate?.row?.fileHash) return false
  if (!input.key || input.alreadyShown) return false
  if (input.completed) return false
  if (input.page === 'player') return false
  if (Number(input.modalCount) > 0) return false
  const mediaId = Number(input.mediaId)
  if (!Number.isInteger(mediaId) || mediaId <= 0) return false
  const now = Number(input.now) || Date.now()
  const last = Number(input.lastAutoOpenAt) || 0
  if (last && now - last < PICKER_AUTO_OPEN_COOLDOWN_MS) return false
  return true
}

/**
 * Bounded keyed store with a lazy load and a write only when an entry really changes.
 *
 * @param {{ load?: () => any, save?: (value: any) => void, limit?: number }} [io]
 */
function boundedStore (io = {}) {
  const limit = Number(io.limit) > 0 ? Number(io.limit) : 300
  /** @type {Record<string, any> | null} */
  let state = null
  // Storage that throws (not loaded yet) is not memoized as empty: a later write from that
  // empty copy would erase what storage really holds. Such a copy lives in memory only.
  let scratch = null
  const read = () => {
    if (state) return state
    let loaded = null
    try {
      loaded = io.load?.()
    } catch {
      scratch = scratch || {}
      return scratch
    }
    // What happened while storage was unavailable is newer than what it held.
    state = { ...(loaded && typeof loaded === 'object' && !Array.isArray(loaded) ? loaded : {}), ...(scratch || {}) }
    scratch = null
    return state
  }
  const write = () => {
    if (!state) return
    const keys = Object.keys(state)
    if (keys.length > limit) {
      keys.sort((a, b) => (Number(state[a]?.at) || 0) - (Number(state[b]?.at) || 0))
      for (const key of keys.slice(0, keys.length - limit)) delete state[key]
    }
    try { io.save?.({ ...state }) } catch {}
  }
  return { read, write }
}

const compactRow = (row) => ({
  index: Number.isInteger(row?.index) ? row.index : null,
  name: String(row?.name || ''),
  episode: isEpisodeNumber(row?.episode) ? Number(row.episode) : null,
  size: Number(row?.size) || 0,
  done: row?.done === true,
  wanted: row?.wanted !== false,
  fileHash: String(row?.fileHash || '')
})

/**
 * The last per-episode rows the worker reported, per torrent.
 *
 * The worker sends rows only for staged torrents, so a completed card has nothing to list
 * unless the rows were kept. Persisted rows leave out the byte progress (it changes every
 * tick and would rewrite storage every five seconds); the in-memory copy keeps it.
 *
 * @param {{ load?: () => any, save?: (value: any) => void, limit?: number }} [io]
 */
export function createEpisodeRowMemory (io = {}) {
  const store = boundedStore(io)
  const live = new Map()
  return {
    /**
     * @param {string} infoHash
     * @param {any[]} rows
     * @param {boolean} [wholePackFallback]
     */
    remember (infoHash, rows, wholePackFallback = false) {
      const hash = String(infoHash || '').trim().toLowerCase()
      if (!hash || !Array.isArray(rows) || !rows.length) return
      live.set(hash, { rows: rows.map((row) => ({ ...row })), wholePackFallback: !!wholePackFallback })
      const state = store.read()
      const compact = { rows: rows.map(compactRow), wholePackFallback: !!wholePackFallback }
      const previous = state[hash]
      if (previous && JSON.stringify({ rows: previous.rows, wholePackFallback: previous.wholePackFallback }) === JSON.stringify(compact)) return
      state[hash] = { ...compact, at: Date.now() }
      store.write()
    },
    /** @param {string} infoHash */
    recall (infoHash) {
      const hash = String(infoHash || '').trim().toLowerCase()
      if (!hash) return null
      const memory = live.get(hash)
      if (memory) return memory
      const stored = store.read()[hash]
      if (!stored || !Array.isArray(stored.rows)) return null
      return {
        rows: stored.rows.map((row) => ({ ...row, downloaded: row.done ? row.size : 0, progress: row.done ? 1 : 0 })),
        wholePackFallback: !!stored.wholePackFallback
      }
    },
    /** @param {string} infoHash */
    forget (infoHash) {
      const hash = String(infoHash || '').trim().toLowerCase()
      if (!hash) return
      live.delete(hash)
      const state = store.read()
      if (hash in state) {
        delete state[hash]
        store.write()
      }
    },
    /** @param {string[]} hashes */
    forgetMany (hashes) {
      if (!Array.isArray(hashes) || !hashes.length) return
      const state = store.read()
      let changed = false
      for (const raw of hashes) {
        const hash = String(raw || '').trim().toLowerCase()
        if (!hash) continue
        live.delete(hash)
        if (hash in state) {
          delete state[hash]
          changed = true
        }
      }
      if (changed) store.write()
    }
  }
}

/**
 * Which entry and episode each torrent was staged for, for the download card only.
 *
 * `stage()` deliberately writes no `animehash` mapping (a root mapping would make the next
 * target of a shared pack look already local), so a hand-queued or AutoGrab torrent had no
 * entry on its card until it was played — and with no entry there is no picker to open and
 * no "Wrong episode?" to offer. This is that association, kept where no lookup of local
 * episodes can read it.
 *
 * @param {{ load?: () => any, save?: (value: any) => void, limit?: number }} [io]
 */
export function createStagedTargetMemory (io = {}) {
  const store = boundedStore(io)
  return {
    /** @param {string} infoHash @param {{ mediaId?: unknown, episode?: unknown } | null | undefined} target */
    remember (infoHash, target) {
      const hash = String(infoHash || '').trim().toLowerCase()
      const mediaId = Number(target?.mediaId)
      if (!/^[a-f0-9]{40,64}$/.test(hash) || !Number.isInteger(mediaId) || mediaId <= 0) return
      const episode = isEpisodeNumber(target?.episode) ? Number(target.episode) : null
      const state = store.read()
      if (state[hash]?.mediaId === mediaId && state[hash]?.episode === episode) return
      state[hash] = { mediaId, episode, at: Date.now() }
      store.write()
    },
    /** @param {string} infoHash @returns {{ mediaId: number, episode: number | null } | null} */
    recall (infoHash) {
      const hash = String(infoHash || '').trim().toLowerCase()
      const entry = hash ? store.read()[hash] : null
      return entry && Number(entry.mediaId) > 0 ? { mediaId: Number(entry.mediaId), episode: isEpisodeNumber(entry.episode) ? Number(entry.episode) : null } : null
    },
    /** @param {string} infoHash */
    forget (infoHash) {
      const hash = String(infoHash || '').trim().toLowerCase()
      const state = store.read()
      if (hash && hash in state) {
        delete state[hash]
        store.write()
      }
    },
    /** @param {string[]} hashes */
    forgetMany (hashes) {
      if (!Array.isArray(hashes) || !hashes.length) return
      const state = store.read()
      let changed = false
      for (const raw of hashes) {
        const hash = String(raw || '').trim().toLowerCase()
        if (hash && hash in state) {
          delete state[hash]
          changed = true
        }
      }
      if (changed) store.write()
    }
  }
}

/**
 * Persistent "already done once" keys plus the time of the last one.
 *
 * @param {{ load?: () => any, save?: (value: any) => void, limit?: number }} [io]
 */
export function createOnceGate (io = {}) {
  const store = boundedStore(io)
  let lastAt = 0
  return {
    /** @param {string} key */
    has (key) {
      return !!key && !!store.read()[key]
    },
    /** @param {string} key @param {number} [now] */
    mark (key, now = Date.now()) {
      if (!key) return
      lastAt = now
      store.read()[key] = { at: now }
      store.write()
    },
    get lastAt () { return lastAt }
  }
}

const EXTRA_FORMATS = new Set(['OVA', 'SPECIAL', 'ONA'])
const NON_WORK_RELATIONS = new Set(['SOURCE', 'ADAPTATION', 'CHARACTER'])
const MAX_RELATED_EPISODES = 50

const titleOf = (media) => media?.title?.userPreferred || media?.title?.english || media?.title?.romaji || media?.title?.native || ''

/**
 * What the "which episode is this?" picker offers.
 *
 * Every episode of the entry starting at 0 — a prologue or `S00` file is a real answer and
 * was missing — plus the entry's related OVA / Special / ONA entries, each with its own
 * episodes, since a file in a parent's pack is often one of those rather than any TV number.
 *
 * @param {any} media the entry the file is mapped to
 * @param {{ maxEpisode?: unknown, currentEpisode?: unknown, currentMediaId?: unknown }} [opts]
 */
export function episodePickerChoices (media, opts = {}) {
  const mediaId = Number(media?.id ?? opts.currentMediaId)
  const currentEpisode = isEpisodeNumber(opts.currentEpisode) ? Number(opts.currentEpisode) : null
  const currentMediaId = Number(opts.currentMediaId ?? mediaId)
  const max = Math.max(Number(opts.maxEpisode) || 0, currentEpisode || 0)
  const episodes = Array.from({ length: max + 1 }, (_, ep) => ({
    key: `${mediaId}:${ep}`,
    mediaId,
    episode: ep,
    label: String(ep),
    current: currentMediaId === mediaId && currentEpisode === ep
  }))
  const seen = new Set([mediaId])
  const extras = []
  for (const edge of media?.relations?.edges || []) {
    const node = edge?.node
    const id = Number(node?.id)
    if (!Number.isInteger(id) || id <= 0 || seen.has(id)) continue
    if (node?.type && node.type !== 'ANIME') continue
    const format = String(node?.format || '').toUpperCase()
    if (!EXTRA_FORMATS.has(format) || NON_WORK_RELATIONS.has(String(edge?.relationType || '').toUpperCase())) continue
    seen.add(id)
    const count = Math.min(MAX_RELATED_EPISODES, Math.max(1, Number(node?.episodes) || 1))
    extras.push({
      mediaId: id,
      format,
      title: titleOf(node) || `${format} ${id}`,
      choices: Array.from({ length: count }, (_, i) => ({
        key: `${id}:${i + 1}`,
        mediaId: id,
        episode: i + 1,
        label: String(i + 1),
        current: currentMediaId === id && currentEpisode === i + 1
      }))
    })
  }
  return { episodes, extras }
}
