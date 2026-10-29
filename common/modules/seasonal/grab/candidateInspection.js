import { deliveryFileIndexHintsForCandidate, seasonalManifestDeliverySelection } from './deliveryPlan.js'
import { groupListing, verifyBenchmarkTorrentManifest } from './benchmarkVerifier.js'
import { standaloneCatalogReferenceEligible, needsCatalogReference, fetchCatalogReference, enrichBaseSeriesMapping } from './catalogReference.js'
import { isVideoFilePath } from '../../anime/videoFiles.js'
import { sizeToBytes } from './rankCandidates.js'

/**
 * The release a recorded selection describes: its summary over the exact picker input it was
 * chosen from (`strictCandidateInput`). The benchmark probe inspects this object and the strict
 * report replays the inspection with it, so both read the same publication date, file hints
 * and listing fields.
 */
export function inspectedCandidate (selected) {
  return { ...(selected?.strictCandidateInput || {}), ...selected }
}

/**
 * The candidate with its own group's rows of the search listing the pick ranked (`titles`, the pool's titles): how that group
 * numbers the work (`groupListing`). AutoGrab, the benchmark probe and the strict report's replay all attach it here, so the
 * inspection each of them runs reads the same rows.
 */
export function listedCandidate (item, titles) {
  const listing = groupListing(item?.title, titles)
  return listing.length ? { ...item, groupListing: listing } : item
}

/**
 * The file selection and its proof for one manifest, with the catalog receipt when there is
 * one. Synchronous and network-free: the inspection below and the strict report's replay of
 * it both call this, so the replay cannot drift from what production decided.
 */
export function manifestInspection (item, target, manifest, { matchedEpisode = item?.matchedEpisode, catalogReference = null } = {}) {
  const options = {
    candidateGuid: item?.guid,
    resolvedEpisode: matchedEpisode,
    fileIndexHints: deliveryFileIndexHintsForCandidate(item),
    pubDate: item?.pubDate ?? item?.date ?? null,
    ...(Array.isArray(item?.groupListing) ? { groupListing: item.groupListing } : {})
  }
  const ordinary = seasonalManifestDeliverySelection(target, item?.title || '', manifest, options)
  const standalone = standaloneCatalogReferenceEligible(item, target, manifest)
  const ordinaryProof = verifyBenchmarkTorrentManifest(item, target, manifest,
    standalone
      ? { selectedFileIndexes: (manifest?.files || []).flatMap((file, index) =>
          isVideoFilePath(file.path || file.name || '') ? [index] : []) }
      : ordinary)
  const delivery = catalogReference
    ? seasonalManifestDeliverySelection(target, item?.title || '', manifest, { ...options, catalogReference })
    : ordinary
  return {
    ordinary,
    ordinaryProof,
    delivery,
    // Without additional catalog evidence, ordinary TV delivery has already passed
    // this exact check. Standalone films use a hypothetical all-video proof above,
    // so they still need verification of the actual final selection.
    verification: !catalogReference && !standalone
      ? ordinaryProof
      : verifyBenchmarkTorrentManifest(item, target, manifest, { ...delivery, catalogReference })
  }
}

/** Inspectors provide the actual manifest oracle result, never a title-only verdict. */
export function classifyDeliveryInspection (inspection) {
  const proof = inspection?.verification
  if (proof?.verdict === 'contradicted' || proof?.torrentSafety?.verdict === 'rejected') return 'rejected'
  const files = inspection?.manifest?.files
  const indexes = inspection?.deliverySelectedFileIndexes
  const hasSubset = Array.isArray(files) && Array.isArray(indexes) && indexes.length > 0 &&
    new Set(indexes).size === indexes.length && indexes.every(index => Number.isSafeInteger(index) && index >= 0 && index < files.length)
  return proof?.verdict === 'verified' && hasSubset && inspection.deliveryWholePackFallback !== true
    ? 'accepted' : 'unproven'
}

/**
 * The delivery check of a row whose files nothing downloads before delivery (an NZB), over the file list Anime Tosho catalogues for
 * the torrent the row posts (`item.listedFiles`: `{ infoHash, name, files: [{ path, length }] }`, bound to the row's own hash): the
 * torrent walk's own inspection of those files (`manifestInspection`), classified as the walk classifies an inspected torrent
 * (`classifyDeliveryInspection`). null when the row carries no such list, or when the row's size is not that list's (an NZB an indexer
 * matched to the hash by itself, `rematchDeadHashes`, posts other bytes: the list proves nothing of it).
 */
export function listedFilesVerdict (item, target, matchedEpisode = item?.matchedEpisode) {
  const listed = item?.listedFiles
  const hash = String(item?.infoHash || '').toLowerCase()
  if (!/^[a-f\d]{40}$/.test(hash) || String(listed?.infoHash || '').toLowerCase() !== hash || !listed.files?.length) return null
  const bytes = sizeToBytes(item.size) / listed.files.reduce((sum, file) => sum + Number(file.length || 0), 0)
  if (!(bytes >= 0.9 && bytes <= 1.25)) return null
  const manifest = { infoHash: hash, ...animetoshoManifestFiles(String(listed.name || item.title || ''), listed.files) }
  const { delivery, verification } = manifestInspection(item, target, manifest, { matchedEpisode })
  // An NZB downloads every file it posts: a dangerous one cannot be left out, as the torrent worker leaves it ('deselected').
  if (verification.torrentSafety?.verdict === 'deselected') return 'rejected'
  return classifyDeliveryInspection({ manifest, verification, deliverySelectedFileIndexes: delivery.selectedFileIndexes,
    deliveryWholePackFallback: delivery.wholePackFallback })
}

/**
 * The torrent's own name and paths from Anime Tosho's file list: a list of several files is relative to the torrent's root, its name
 * (a `/` in it stands as `_`), even where every path sits in one subfolder (`OVA/`, `Season 1/`), unless its paths already open with
 * that name; a single file is the torrent, or the one file of the folder its path names.
 */
function animetoshoManifestFiles (name, files) {
  const paths = files.map((file) => String(file.path).replace(/\\/g, '/'))
  const root = paths.length === 1 ? paths[0].split('/')[0] : name.replace(/[\\/]/g, '_')
  return { name: paths.length === 1 ? root : name, files: paths.map((path, i) => ({ path: path.startsWith(`${root}/`) || path === root ? path : `${root}/${path}`, length: files[i].length })) }
}

/** Shared eligibility check after transport has supplied hash-bound torrent metadata.
 * Listing rank determines inspection order; only a verified episode can finish selection.
 * Metadata transport and durable benchmark receipts remain the caller's responsibility.
 */
export async function inspectCandidateManifest (item, target, manifest, {
  matchedEpisode = item?.matchedEpisode,
  catalogReference = null,
  fetchImpl = globalThis.fetch,
  signal,
  // Strict benchmark only (answer-driven transport): the catalog-reference GETs keep no wall-clock window.
  untimed = false
} = {}) {
  let inspection = manifestInspection(item, target, manifest, { matchedEpisode })
  if (!catalogReference && needsCatalogReference(item, target, manifest, inspection.ordinaryProof)) {
    catalogReference = await fetchCatalogReference(item, { target, fetchImpl, signal, untimed })
  }
  catalogReference = await enrichBaseSeriesMapping(catalogReference, item, target, manifest, { fetchImpl, signal, untimed })
  if (catalogReference) inspection = manifestInspection(item, target, manifest, { matchedEpisode, catalogReference })
  const { delivery } = inspection
  return {
    manifest,
    catalogReference,
    deliveryPlan: delivery.deliveryPlan,
    deliverySelectedFileIndexes: delivery.selectedFileIndexes,
    deliveryWholePackFallback: delivery.wholePackFallback,
    deliveryUsedFileIndexHint: !!delivery.usedFileIndexHint,
    deliveryFileIndexHintStatus: delivery.fileIndexHintStatus || null,
    verification: inspection.verification
  }
}
