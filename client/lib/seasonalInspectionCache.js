import { normalizeSeasonalRuntimeProof } from '../../common/modules/seasonal/grab/deliveryPlan.js'
import { readCatalogReference } from '../../common/modules/seasonal/grab/catalogReference.js'

const MAX_REFERENCES = 16
const REFERENCE_TTL_MS = 5 * 60_000

/** Worker-owned evidence from native inspection, never from a renderer stage object.
 * The complete normalized proof prevents reuse across target, episode, alias or
 * candidate changes. Reading the raw receipt again preserves the normal oracle gate.
 */
export function createSeasonalInspectionReferenceCache ({ now = Date.now } = {}) {
  const entries = new Map()
  const keyFor = value => {
    const proof = normalizeSeasonalRuntimeProof(value)
    return proof ? { proof, key: JSON.stringify(proof) } : null
  }
  const prune = () => {
    const current = now()
    for (const [key, entry] of entries) {
      if (current >= entry.expiresAt || current < entry.createdAt) entries.delete(key)
    }
  }
  return {
    remember (value, inspection) {
      const normalized = keyFor(value)
      const reference = inspection?.catalogReference
      const indexes = inspection?.deliverySelectedFileIndexes
      const files = inspection?.manifest?.files
      if (!normalized || reference?.status !== 'fetched' || inspection?.verification?.verdict !== 'verified' ||
          inspection.deliveryWholePackFallback === true || !Array.isArray(files) || !Array.isArray(indexes) || !indexes.length ||
          new Set(indexes).size !== indexes.length || indexes.some(index => !Number.isSafeInteger(index) || index < 0 || index >= files.length) ||
          readCatalogReference(reference, normalized.proof.candidate, normalized.proof.target, inspection.manifest)?.status !== 'matched') return false
      prune()
      entries.delete(normalized.key)
      const createdAt = now()
      entries.set(normalized.key, { reference: structuredClone(reference), createdAt, expiresAt: createdAt + REFERENCE_TTL_MS })
      while (entries.size > MAX_REFERENCES) entries.delete(entries.keys().next().value)
      return true
    },
    get (value, manifest) {
      prune()
      const normalized = keyFor(value)
      const entry = normalized && entries.get(normalized.key)
      if (!entry) return null
      if (readCatalogReference(entry.reference, normalized.proof.candidate, normalized.proof.target, manifest)?.status !== 'matched') return null
      return structuredClone(entry.reference)
    }
  }
}
