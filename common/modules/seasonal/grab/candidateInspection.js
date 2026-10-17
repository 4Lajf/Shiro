import { deliveryFileIndexHintsForCandidate, seasonalManifestDeliverySelection } from './deliveryPlan.js'
import { verifyBenchmarkTorrentManifest } from './benchmarkVerifier.js'
import { standaloneCatalogReferenceEligible, needsCatalogReference, fetchCatalogReference, enrichBaseSeriesMapping } from './catalogReference.js'
import { isVideoFilePath } from '../../anime/videoFiles.js'

/** Shared eligibility check after transport has supplied hash-bound torrent metadata.
 * Listing rank determines inspection order; only a verified episode can finish selection.
 * Metadata transport and durable benchmark receipts remain the caller's responsibility.
 */
export async function inspectCandidateManifest (item, target, manifest, {
  matchedEpisode = item?.matchedEpisode,
  catalogReference = null,
  fetchImpl = globalThis.fetch,
  signal
} = {}) {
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
  if (!catalogReference && needsCatalogReference(item, target, manifest, ordinaryProof)) {
    catalogReference = await fetchCatalogReference(item, { target, fetchImpl, signal })
  }
  catalogReference = await enrichBaseSeriesMapping(catalogReference, item, target, manifest, { fetchImpl, signal })
  const delivery = catalogReference
    ? seasonalManifestDeliverySelection(target, item?.title || '', manifest, { ...options, catalogReference })
    : ordinary
  return {
    manifest,
    catalogReference,
    deliveryPlan: delivery.deliveryPlan,
    deliverySelectedFileIndexes: delivery.selectedFileIndexes,
    deliveryWholePackFallback: delivery.wholePackFallback,
    deliveryUsedFileIndexHint: !!delivery.usedFileIndexHint,
    deliveryFileIndexHintStatus: delivery.fileIndexHintStatus || null,
    // Without additional catalog evidence, ordinary TV delivery has already passed
    // this exact check. Standalone films use a hypothetical all-video proof above,
    // so they still need verification of the actual final selection.
    verification: !catalogReference && !standalone
      ? ordinaryProof
      : verifyBenchmarkTorrentManifest(item, target, manifest, { ...delivery, catalogReference })
  }
}
