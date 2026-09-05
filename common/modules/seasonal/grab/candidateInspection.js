import { deliveryFileIndexHintsForCandidate, seasonalManifestDeliverySelection } from './deliveryPlan.js'
import { verifyBenchmarkTorrentManifest } from './benchmarkVerifier.js'
import { standaloneCatalogReferenceEligible, needsCatalogReference, fetchCatalogReference } from './catalogReference.js'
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
    fileIndexHints: deliveryFileIndexHintsForCandidate(item)
  }
  const ordinary = seasonalManifestDeliverySelection(target, item?.title || '', manifest, options)
  const ordinaryProof = verifyBenchmarkTorrentManifest(item, target, manifest,
    standaloneCatalogReferenceEligible(item, target, manifest)
      ? { selectedFileIndexes: (manifest?.files || []).flatMap((file, index) =>
          isVideoFilePath(file.path || file.name || '') ? [index] : []) }
      : ordinary)
  if (!catalogReference && needsCatalogReference(item, target, manifest, ordinaryProof)) {
    catalogReference = await fetchCatalogReference(item, { target, fetchImpl, signal })
  }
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
    verification: verifyBenchmarkTorrentManifest(item, target, manifest, { ...delivery, catalogReference })
  }
}
