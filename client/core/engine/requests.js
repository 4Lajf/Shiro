/**
 * What a download is asked for, read and written in one way by every part of the engine: episodes, files, trackers, and a saved request.
 */
import { isUnsafeNetworkUrl } from '@client/lib/util.js'
import { hasKeyInAddress } from '@/modules/urlSecrets.js'
import { normalizeFileIndexHints, normalizeSeasonalTargetReference, storedDeliveryIntent, saidOfFilm, isSameWork } from '@/modules/torrentDelivery.js'
import bencode from 'bencode'

/** How often a download the app paused for lack of space is looked at again while the app runs. */
export const NO_SPACE_RECHECK_MS = 5 * 60_000

/** How long a download the Download Server could not take now waits before it is asked for again: longer each time, then always the last. */
export const RELAY_RETRY_MS = [30_000, 60_000, 2 * 60_000, 5 * 60_000, 10 * 60_000, 30 * 60_000]

/** At least so long between two of them, however many wait. */
export const RELAY_RETRY_GAP_MS = 5_000

/**
 * A stage message crosses a renderer-owned MessagePort, so normalize its episode requests
 * at the worker boundary. The server's file hints get their own path-confirming validator in
 * `torrentDelivery.js`; a bare numeric index is deliberately not actionable.
 * @param {unknown} values
 * @returns {number[]}
 */
export function stageEpisodes (values) {
  if (!Array.isArray(values)) return []
  return [...new Set(values.flatMap((value) => {
    if (value == null || (typeof value === 'string' && !value.trim())) return []
    const index = Number(value)
    return Number.isInteger(index) && index >= 0 ? [index] : []
  }))]
}

export function normalizedExtrasKind (value) {
  const kind = String(value || '').trim()
  return kind || null
}

/**
 * Proof messages are accepted only for the renderer-owned worker session and stage run that
 * requested them.  Keep tokens deliberately boring/serializable because they cross both an
 * Electron MessagePort and the torrent cache boundary.
 * @param {unknown} value
 * @returns {string}
 */
export function normalizedSeasonalProofToken (value) {
  const token = String(value || '').trim()
  return /^[A-Za-z0-9._:-]{8,160}$/.test(token) ? token : ''
}

export function normalizedSeasonalProofBinding (value) {
  const sessionId = normalizedSeasonalProofToken(value?.sessionId)
  const runId = normalizedSeasonalProofToken(value?.runId)
  return sessionId && runId ? { sessionId, runId } : null
}

/**
 * One torrent can be the best source for more than one target. Preserve every independent
 * staging request rather than flattening all episodes and all provider hints into one
 * unsafe cross-product (a path hint for OVA 1 must never decide OVA 2).
 */
export function seasonalDeliveryIntent (episodes, opts = {}) {
  const fileIndexHints = normalizeFileIndexHints(opts?.fileIndexHints)
  const extrasTarget = !!opts?.extrasTarget
  const extrasKind = normalizedExtrasKind(opts?.extrasKind)
  const target = normalizeSeasonalTargetReference(opts)
  // A stage naming its target but no episode (episode 0 dropped on the way) asks for the target's own episode: with no intent
  // the worker would take the whole torrent.
  const staged = stageEpisodes(episodes)
  const wantedEpisodes = staged.length || !target ? staged : [target.targetEpisode]
  const seasonHint = Number(opts?.seasonHint)
  // This is deliberately runtime-only. `serializableDeliveryIntents` strips it before a
  // torrent cache write, so a restored target must be explicitly bound again this session.
  const proofBinding = normalizedSeasonalProofBinding(opts?._seasonalProofBinding)
  if (!wantedEpisodes.length && !fileIndexHints.length) return null
  return {
    wantedEpisodes,
    extrasTarget,
    ...(extrasKind ? { extrasKind } : {}),
    ...saidOfFilm(opts),
    ...(target || {}),
    ...(Number.isFinite(seasonHint) && seasonHint > 0 ? { seasonHint } : {}),
    ...(proofBinding ? { _seasonalProofBinding: proofBinding } : {}),
    ...(fileIndexHints.length ? { fileIndexHints } : {})
  }
}

/**
 * What a play asked to watch (an episode, the server's proven file), in the shape of a queued request. It never names an
 * AutoGrab target and never carries a proof run: a play claims no file for anything.
 */
export function playRequest (episodes, opts) {
  const { targetMediaId, targetEpisode, mediaId, anilistId, episode, nextEpisode, _seasonalProofBinding, ...asked } = opts || {}
  return seasonalDeliveryIntent(episodes, asked)
}

/** A magnet for a release: the one it was asked for by, or of its torrent file the hash and the trackers. @param {any} torrentID @param {string} hash */
export function magnetFor (torrentID, hash) {
  if (typeof torrentID === 'string' && /^magnet:/i.test(torrentID)) return torrentID
  let trackers = []
  if (torrentID instanceof Uint8Array) {
    try {
      const { announce, 'announce-list': lists } = bencode.decode(torrentID)
      trackers = [...new Set([announce, ...(lists || []).flat(2)].filter(Boolean).map(cacheText))]
    } catch {}
  }
  return `magnet:?xt=urn:btih:${hash}${trackers.map((url) => `&tr=${encodeURIComponent(url)}`).join('')}`
}

/** The trackers a magnet link or the bytes of a torrent file name. @param {any} torrentID @returns {string[]} */
export function trackersIn (torrentID) {
  try {
    if (torrentID instanceof Uint8Array) {
      const { announce, 'announce-list': tiers } = bencode.decode(torrentID)
      return [announce, ...(Array.isArray(tiers) ? tiers.flat() : [])].filter(Boolean).map(cacheText)
    }
    if (typeof torrentID === 'string' && /^magnet:/i.test(torrentID.trim())) return new URL(torrentID.trim()).searchParams.getAll('tr')
  } catch {}
  return []
}

/**
 * Whether it is a link with the viewer's own key in it, or one into their own network, or names a tracker by an address with their key:
 * the Download Server is never told such a one.
 * @param {any} torrentID
 */
export function isPrivateLink (torrentID) {
  const link = typeof torrentID === 'string' ? torrentID.trim() : ''
  if (/^https?:\/\//i.test(link)) return isUnsafeNetworkUrl(link) || hasKeyInAddress('', link)
  return trackersIn(torrentID).some((tracker) => hasKeyInAddress('', tracker))
}

/** What a release is called by what it was asked for by, before anybody has said more of it. @param {any} torrentID @returns {string} */
export function nameFor (torrentID) {
  try {
    if (typeof torrentID === 'string') return new URL(torrentID).searchParams.get('dn') || ''
    const { info } = bencode.decode(torrentID)
    return cacheText(info['name.utf-8'] || info.name) || ''
  } catch { return '' }
}

/** Text comes back from the torrent cache as bytes (its format has no text type): text again, at any depth. */
export function cacheText (value) {
  if (value instanceof Uint8Array) return new TextDecoder().decode(value)
  if (Array.isArray(value)) return value.map(cacheText)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, cacheText(entry)]))
  return value
}

/**
 * Whether a saved request (`_savedRequest`) gives way to a new one: the same of the two, saved by an older version, which did not say whether
 * it is for a film, or with other titles of it. The series' episode 1 is not the same as the film in its pack.
 * @param {any} one @param {any} saved the new one
 */
export function givesWayTo (one, saved) {
  const isForFilm = saved.stageOpts?.isFilm
  if (isForFilm == null || !isSameWork(one.stageOpts, saved.stageOpts)) return false
  const rest = ({ stageOpts, ...request }) => { const { isFilm, filmTitles, ...wants } = stageOpts || {}; return JSON.stringify([request, wants]) }
  return rest(one) === rest(saved) && JSON.stringify(one) !== JSON.stringify(saved)
}

/**
 * What a request wants, to tell it from another: not who asks for it, or in which run. A film is another want than the series' episode of the
 * same number; its titles are none, nor is that one is for no film, which was not said before.
 * @param {any} stageOpts
 */
export function wantsOf (stageOpts) {
  const { seasonalProofSessionId, seasonalProofRunId, unattended, askedByViewer, isFilm, filmTitles, ...wants } = stageOpts || {}
  return { ...wants, ...(isFilm ? { isFilm: true } : {}) }
}

/** Whether the viewer asks for it by themselves, here or on a device of theirs (`askedByViewer`), not the app. @param {any} opts */
export const isByViewer = (opts) => opts?.unattended !== true || opts?.askedByViewer === true

export function normalizeStoredDeliveryIntents (value) {
  if (!Array.isArray(value)) return []
  const result = []
  for (const raw of value) {
    const intent = seasonalDeliveryIntent(raw?.wantedEpisodes ?? raw?.episodes, raw)
    if (intent) result.push(intent)
  }
  return result
}

/**
 * Cache entries can preserve delivery intent but never the live proof-run binding that makes an
 * automatic local assertion possible.
 */
export function normalizeCachedDeliveryIntents (value) {
  return normalizeStoredDeliveryIntents(cacheText(value)).map((intent) => {
    const { _seasonalProofBinding, ...cached } = intent
    return cached
  })
}

export function serializableDeliveryIntents (torrent) {
  return normalizeStoredDeliveryIntents(torrent?._seasonalDeliveryIntents).map(storedDeliveryIntent)
}

export function serializedDroppedFileIndexes (torrent) {
  const raw = torrent?._seasonalDroppedFileIndexes
  const values = raw instanceof Set ? [...raw] : raw
  return stageEpisodes(values)
}
