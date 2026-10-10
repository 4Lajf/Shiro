import fs from 'node:fs'
import { createHash } from 'node:crypto'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const fields = ['version', 'ids', 'count', 'idsSha256', 'idsFileSha256', 'sourceLibrarySha256', 'sourceUniverseCount']

// Windows PowerShell 5.1 writes UTF-8 with a byte-order mark (`Set-Content -Encoding utf8`,
// `Out-File`, `>`). JSON.parse refuses the mark, so ID, scope and config files written there
// would fail. Callers keep hashing the bytes exactly as written; only the parse skips it.
export function parseJsonBytes (bytes) {
  const text = typeof bytes === 'string' ? bytes : Buffer.from(bytes).toString('utf8')
  return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
}

export function canonicalTargetIds (ids, library) {
  if (!Array.isArray(ids) || !ids.length || ids.some(id => !Number.isSafeInteger(id) || id <= 0) ||
      new Set(ids).size !== ids.length) throw new Error('targeted_scope_ids_invalid')
  const libraryIds = new Set(library.entries.map(entry => entry.id))
  if (ids.some(id => !libraryIds.has(id))) throw new Error('targeted_scope_id_outside_library')
  return ids.slice().sort((a, b) => a - b)
}

export function readTargetedScope (idsPath, libraryPath, library) {
  const bytes = fs.readFileSync(idsPath)
  const ids = canonicalTargetIds(parseJsonBytes(bytes), library)
  if (library.malRanking?.sourceRows?.length !== 10000 || library.malRanking?.requestedLimit !== 10000) {
    throw new Error('targeted_scope_requires_full_10000_mal_universe')
  }
  return { version: 'benchmark-targeted-scope-v1', ids, count: ids.length,
    idsSha256: sha(JSON.stringify(ids)), idsFileSha256: sha(bytes),
    sourceLibrarySha256: sha(fs.readFileSync(libraryPath)), sourceUniverseCount: 10000 }
}

export function targetedScopeIssues (scope, { library, librarySha256, ids, idsFileSha256 }) {
  try {
    if (!scope || Object.keys(scope).length !== fields.length || fields.some(field => !Object.hasOwn(scope, field)) ||
        scope.version !== 'benchmark-targeted-scope-v1') return ['targeted_scope_invalid']
    const canonical = canonicalTargetIds(scope.ids, library)
    if (JSON.stringify(canonical) !== JSON.stringify(scope.ids) || scope.count !== canonical.length ||
        scope.idsSha256 !== sha(JSON.stringify(canonical)) || !/^[a-f0-9]{64}$/.test(scope.idsFileSha256) ||
        scope.sourceLibrarySha256 !== librarySha256 || scope.sourceUniverseCount !== 10000 ||
        library.malRanking?.requestedLimit !== 10000 || library.malRanking?.sourceRows?.length !== 10000) return ['targeted_scope_invalid']
    if (!ids || JSON.stringify(canonicalTargetIds(ids, library)) !== JSON.stringify(canonical) ||
        idsFileSha256 !== scope.idsFileSha256) return ['targeted_scope_report_ids_mismatch']
    return []
  } catch { return ['targeted_scope_invalid'] }
}

export function assertTargetedProbeIds (scope, probeIds, { requireComplete = false } = {}) {
  const wanted = new Set(scope.ids)
  if (new Set(probeIds).size !== probeIds.length || probeIds.some(id => !wanted.has(id))) throw new Error('targeted_scope_extra_probe')
  if (requireComplete && (probeIds.length !== wanted.size || scope.ids.some(id => !probeIds.includes(id)))) throw new Error('targeted_scope_missing_probe')
}
