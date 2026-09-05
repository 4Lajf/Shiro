import { foldAlnum } from './titleNormalize.js'
import { isVideoFilePath } from '../../anime/videoFiles.js'

export const CATALOG_REFERENCE_VERSION = 'nyaa-description-mal-v1'
export const ANIMETOSHO_CATALOG_REFERENCE_VERSION = 'animetosho-hash-anidb-v1'
export const CATALOG_REFERENCE_MAX_BYTES = 256 * 1024
export const ANIMETOSHO_CATALOG_REFERENCE_MAX_BYTES = 1024 * 1024
export const CATALOG_REFERENCE_TIMEOUT_MS = 6000
// Exact-hash AnimeTosho responses can wait 11–14s even for a 1.3KB record.
// Match the existing AnimeTosho search budget without adding another request.
export const ANIMETOSHO_CATALOG_REFERENCE_TIMEOUT_MS = 15000

/** Only the selected Nyaa listing, never a URL supplied by its description. */
export function nyaaCatalogReferenceUrl (candidate) {
  const value = String(candidate?.guid || '')
  return /^https:\/\/nyaa\.si\/view\/[1-9]\d*$/.test(value) ? value : null
}

const hash = value => /^[a-f\d]{40}$/i.test(String(value || '')) ? String(value).toLowerCase() : null
const positiveId = value => Number.isSafeInteger(value) && value > 0 ? value : null
const sourceCatalogTargetEligible = target => ['TV', 'TV_SHORT', 'ONA', 'OVA'].includes(target?.format) &&
  positiveId(target?.anidbAid) != null

export function animetoshoCatalogReferenceUrl (candidate) {
  const infoHash = hash(candidate?.infoHash)
  return infoHash ? `https://feed.animetosho.xyz/json?show=torrent&hash=${infoHash}` : null
}

export function sourceCatalogReferenceEligible (candidate, target, manifest) {
  return sourceCatalogTargetEligible(target) &&
    hash(candidate?.infoHash) != null && hash(candidate.infoHash) === hash(manifest?.infoHash)
}

export function standaloneCatalogReferenceEligible (candidate, target, manifest) {
  return target?.format === 'MOVIE' && target?.nextEpisode === 1 && Number(target?.episodes) === 1 &&
    positiveId(target?.idMal) != null && nyaaCatalogReferenceUrl(candidate) != null &&
    hash(candidate?.infoHash) != null && hash(candidate.infoHash) === hash(manifest?.infoHash) &&
    (manifest?.files || []).filter(file => isVideoFilePath(file?.path || file?.name || '')).length === 1
}

/** Fetch only when the sole possible file has an alias ambiguity, not contrary evidence. */
export function needsCatalogReference (candidate, target, manifest, verification) {
  if (sourceCatalogReferenceEligible(candidate, target, manifest)) {
    return verification?.verdict === 'ambiguous' && verification.conflicts?.length === 0
  }
  return standaloneCatalogReferenceEligible(candidate, target, manifest) &&
    verification?.verdict === 'ambiguous' && verification.conflicts?.length === 0 &&
    verification.uncertainties?.some(reason => /unproven_(?:shared_relation_alias|corpus_alias_collision)$/.test(reason))
}

/** Parse the site-owned hash header and uploader description, excluding comments. */
export function readCatalogReference (reference, candidate, target, manifest) {
  if (!reference) return null
  const invalid = { status: 'invalid' }
  if (reference.version === ANIMETOSHO_CATALOG_REFERENCE_VERSION) {
    if (!sourceCatalogReferenceEligible(candidate, target, manifest) || reference.url !== animetoshoCatalogReferenceUrl(candidate)) return invalid
    if (reference.status !== 'fetched') return { status: 'unavailable' }
    if (typeof reference.json !== 'string' || new TextEncoder().encode(reference.json).length > ANIMETOSHO_CATALOG_REFERENCE_MAX_BYTES) return invalid
    let row
    try { row = JSON.parse(reference.json) } catch { return invalid }
    if (!row || Array.isArray(row) || hash(row.info_hash) !== hash(manifest.infoHash) || row.deleted === true) return invalid
    // A catalogued torrent may explicitly have no series assignment. Its raw
    // response is valid evidence of missing corroboration, not a malformed receipt.
    if (row.anidb_aid === null) return { status: 'unavailable' }
    if (!positiveId(row.anidb_aid)) return invalid
    return { version: ANIMETOSHO_CATALOG_REFERENCE_VERSION,
      status: row.anidb_aid === target.anidbAid ? 'matched' : 'mismatch',
      anidbAid: row.anidb_aid, infoHash: hash(row.info_hash), url: reference.url }
  }
  if (!standaloneCatalogReferenceEligible(candidate, target, manifest) ||
      reference.version !== CATALOG_REFERENCE_VERSION || reference.url !== nyaaCatalogReferenceUrl(candidate)) return invalid
  if (reference.status !== 'fetched') return { status: 'unavailable' }
  const html = reference.html
  if (typeof html !== 'string' || new TextEncoder().encode(html).length > CATALOG_REFERENCE_MAX_BYTES) return invalid
  const description = /<div\b[^>]*\bid="torrent-description"[^>]*>([\s\S]*?)<\/div>/gi
  const descriptions = [...html.matchAll(description)]
  if (descriptions.length !== 1) return invalid
  const header = html.slice(0, descriptions[0].index)
  const hashes = [...header.matchAll(/Info hash:\s*<\/div>\s*<div\b[^>]*>\s*<kbd>([a-f\d]{40})<\/kbd>/gi)]
  const id = reference.url.split('/').at(-1)
  if (hashes.length !== 1 || hash(hashes[0][1]) !== hash(manifest.infoHash) ||
      !header.includes(`href="/download/${id}.torrent"`)) return invalid
  // Nyaa HTML-escapes the markdown description. Do not scan the whole page: a
  // comment, recommended release, or an unrelated link must not pin work identity.
  const text = descriptions[0][1].replace(/&#(?:x([a-f\d]+)|(\d+));/gi, (_, hex, decimal) => {
    const value = parseInt(hex || decimal, hex ? 16 : 10)
    return value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : ''
  }).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  const malIds = [...new Set([...text.matchAll(/(?:^|\s|\]\(|href\s*=\s*["'])https:\/\/myanimelist\.net\/anime\/([1-9]\d*)(?=[/\s)<>"'?#]|$)/g)]
    .map(match => positiveId(Number(match[1]))).filter(Boolean))]
  if (malIds.length !== 1) return { status: 'ambiguous', malIds }
  return { status: malIds[0] === target.idMal ? 'matched' : 'mismatch', malId: malIds[0],
    infoHash: hash(manifest.infoHash), url: reference.url }
}

/** Resolve only ownership of shared literal aliases; all other identity gates survive. */
export function catalogReferenceTarget (reference, candidate, target, manifest) {
  const proof = readCatalogReference(reference, candidate, target, manifest)
  if (proof?.status !== 'matched') return { target, proof }
  const owned = new Set([...(target.rawSearchTitles || []), ...(target.titles || [])].map(foldAlnum))
  return { proof, target: { ...target,
    collidedAliasKeys: (target.collidedAliasKeys || []).filter(key => !owned.has(key)),
    relatedTitles: (target.relatedTitles || []).map(relation => ({ ...relation,
      titles: (relation.titles || []).filter(title => !owned.has(foldAlnum(title))) }))
  } }
}

/** One bounded GET after ordinary file verification. A failure remains visible evidence. */
export async function fetchCatalogReference (candidate, { target, fetchImpl = globalThis.fetch, signal } = {}) {
  const source = sourceCatalogTargetEligible(target)
  const url = source ? animetoshoCatalogReferenceUrl(candidate) : nyaaCatalogReferenceUrl(candidate)
  if (!url) return null
  const base = { version: source ? ANIMETOSHO_CATALOG_REFERENCE_VERSION : CATALOG_REFERENCE_VERSION, url }
  const maxBytes = source ? ANIMETOSHO_CATALOG_REFERENCE_MAX_BYTES : CATALOG_REFERENCE_MAX_BYTES
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal?.addEventListener('abort', abort, { once: true })
  if (signal?.aborted) abort()
  const timer = setTimeout(abort, source ? ANIMETOSHO_CATALOG_REFERENCE_TIMEOUT_MS : CATALOG_REFERENCE_TIMEOUT_MS)
  let reader
  try {
    const response = await fetchImpl(url, { method: 'GET', redirect: 'error', signal: controller.signal })
    if (response.status !== 200 || response.url !== url) return { ...base, status: 'unavailable', reason: `http_${response.status}` }
    if (!response.body?.getReader) return { ...base, status: 'unavailable', reason: 'body_unavailable' }
    reader = response.body.getReader()
    const chunks = []
    let length = 0
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > maxBytes) return { ...base, status: 'unavailable', reason: 'too_large' }
      chunks.push(value)
    }
    const bytes = new Uint8Array(length)
    let offset = 0
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
    const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
      .map(byte => byte.toString(16).padStart(2, '0')).join('')
    return { ...base, status: 'fetched', [source ? 'json' : 'html']: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), sha256 }
  } catch (error) {
    return { ...base, status: 'unavailable', reason: controller.signal.aborted ? 'timeout_or_aborted' : 'fetch_failed' }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
    reader?.cancel().catch(() => {})
    controller.abort()
  }
}
