import { deliveryFileIndexHintsForCandidate, seasonalManifestDeliverySelection } from './deliveryPlan.js'
import { groupListing, verifyBenchmarkTorrentManifest } from './benchmarkVerifier.js'
import { standaloneCatalogReferenceEligible, needsCatalogReference, fetchCatalogReference, enrichBaseSeriesMapping } from './catalogReference.js'
import { isVideoFilePath } from '../../anime/videoFiles.js'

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
