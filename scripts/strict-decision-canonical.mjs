/**
 * The canonical DECISION document of a strict probe file (SPEC-CONCURRENCY.md C3).
 *
 * C3 requires every probe file's decision content to be byte-identical across runs of the same
 * shows at any concurrency (1 or 8 shows at once) and over any egress, with timing fields, request
 * ids and egress labels normalised out by a documented canonicaliser that touches nothing else.
 * This is that canonicaliser. It is a pure function of one probe file:
 *
 * 1. Decision content. The document keeps every top-level field of the probe file EXCEPT:
 *    - `strictReplay.transport`, the network log (each request's attempts, their statuses,
 *      retry delays and store provenance). It records how and when answers were obtained (which
 *      attempt a 429 or a hang hit, which show asked first and which one was served the stored
 *      answer), never what was decided from them. Two parts of it ARE decision inputs and are
 *      kept: `sourceHealth` (the search sources' health verdict and failures, which decide
 *      `unproven_source_failure`) and `deferred` (whether the run was deferred, and why). The
 *      strict report separately re-executes each row offline against the whole log (R6).
 *    - `probedAt` (timing) and `runManifestFingerprint` (the run's identity; it carries the
 *      manifest's creation time).
 *    Kept: `status`, `missClass`, the gate verdict (`.local/scripts/probe-gates.mjs`), the target
 *    snapshot, `strictReplay.cascade` (candidatePool, candidatePoolSha256, pick, skips, the
 *    cascade's debug record), `strictReplay.targetMutations`, `.runtimeClock`, `.runtimeCache`,
 *    and the whole `productionSelection` (pick, skips, the selected release, the delivery walk
 *    with every attempt's existence and file verification, operational finality, source health).
 *
 * 2. Normalisation inside the kept content (the key and its value are removed; nothing is
 *    rewritten). By key name, wherever they occur:
 *    - timing: TIMING_KEYS, wall-clock stamps and durations whose names mean nothing else;
 *    - request and run ids: ID_KEYS (a request's number in its trace, a run id, which embeds the
 *      wall clock, the run manifest's fingerprint); plus the relations artifact's own identity
 *      (`artifactId`, `artifactPath`, `artifactSha256` of `strictReplay.runtimeCache.relations`),
 *      which is a hash over the capturing row's run id. The artifact's content hashes
 *      (`snapshotSha256`, `rawSourceSha256`) are kept;
 *    - egress labels: EGRESS_KEYS (`egress: dc-<port>`, and per attempt `egressAttempts`, speed pass S1).
 *    By key name AND place, because the name alone is generic (CONTEXT_TIMING_KEYS):
 *    - `ms` only inside an element of a `timings` or `waves` array (the cascade's per-host and
 *      per-wave durations); every other field of those elements (`host`, `ok`, `timedOut`,
 *      `count`, ...) is kept;
 *    - `at` only where its value is an ISO-8601 timestamp string (`isTimestampString`); an `at`
 *      holding anything else (e.g. `targetSnapshot.episodeTitles.inserted.at`, the inserted
 *      episode positions pack numbering reads) is kept.
 *
 * 3. Serialisation: JSON with object keys in sorted order (so the document does not depend on
 *    property insertion order), arrays in their recorded order.
 *
 * Nothing in the Electron app uses this file.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const STRICT_DECISION_CANONICAL_VERSION = 'strict-decision-canonical-v2'
/** Wall-clock stamps and durations, removed wherever they occur (no other meaning in a probe file). */
export const TIMING_KEYS = Object.freeze(['startedAt', 'finishedAt', 'endedAt', 'durationMs', 'elapsedMs', 'fetchedAt', 'checkedAt',
  'updatedAt', 'probedAt'])
/**
 * Generic names that are timing only in one place: `ms` inside an element of a `timings[]` or
 * `waves[]` array, `at` only when it holds an ISO-8601 timestamp.
 */
export const CONTEXT_TIMING_KEYS = Object.freeze({ ms: 'an element of timings[] or waves[]', at: 'an ISO-8601 timestamp string' })
/** A request's number in its trace, run ids (they embed the wall clock) and the run's identity. */
export const ID_KEYS = Object.freeze(['requestId', 'requestIds', 'sourceRequestId', 'runId', 'cascadeRunId', 'runManifestFingerprint'])
/** Which egress carried a request (`dc-<port>`). */
export const EGRESS_KEYS = Object.freeze(['egress', 'egressLabel', 'egressAttempts'])
/** The relations artifact's identity, a hash over the capturing row's run id. */
export const RELATIONS_ARTIFACT_ID_KEYS = Object.freeze(['artifactId', 'artifactPath', 'artifactSha256'])
/** The parts of the network log (`strictReplay.transport`) the decision depends on. */
export const KEPT_TRANSPORT_KEYS = Object.freeze(['sourceHealth', 'deferred'])

const DROPPED = new Set([...TIMING_KEYS, ...ID_KEYS, ...EGRESS_KEYS])
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/
/** @param {unknown} value */
export function isTimestampString (value) {
  return typeof value === 'string' && ISO_TIMESTAMP.test(value) && Number.isFinite(Date.parse(value))
}

/**
 * Whether `key` (holding `value`) is removed. `parentArrayKey` is the key of the array the object
 * is an element of (null when the object is not an array element).
 */
function dropped (key, value, parentArrayKey) {
  if (DROPPED.has(key)) return true
  if (key === 'ms') return parentArrayKey === 'timings' || parentArrayKey === 'waves'
  if (key === 'at') return isTimestampString(value)
  return false
}

/**
 * A deep copy without the dropped keys, with sorted object keys.
 * @param {any} value @param {string | null} [parentArrayKey] the key of the array `value` is an element of
 */
function normalised (value, parentArrayKey = null) {
  if (Array.isArray(value)) return value.map(item => normalised(item, parentArrayKey))
  if (value && typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value).sort()) {
      if (dropped(key, value[key], parentArrayKey)) continue
      const child = value[key]
      out[key] = normalised(child, Array.isArray(child) ? key : null)
    }
    return out
  }
  return value
}

/**
 * The canonical decision document of one probe file.
 * @param {any} probe the parsed probe-<id>.json
 * @param {{ verdict?: (probe: any) => any }} [opts] `verdict`: the gate classifier (probe-gates.mjs)
 */
export function canonicalDecisionDocument (probe, { verdict = null } = {}) {
  if (!probe || typeof probe !== 'object') throw new Error('strict_decision_probe_invalid')
  const { strictReplay, probedAt: _probedAt, runManifestFingerprint: _fingerprint, ...rest } = probe
  const { transport, ...replay } = strictReplay && typeof strictReplay === 'object' ? strictReplay : {}
  if (transport && typeof transport === 'object') {
    const kept = {}
    for (const key of KEPT_TRANSPORT_KEYS) if (Object.hasOwn(transport, key)) kept[key] = transport[key]
    replay.transport = kept
  }
  const relations = replay?.runtimeCache?.relations
  if (relations && typeof relations === 'object') {
    const kept = { ...relations }
    for (const key of RELATIONS_ARTIFACT_ID_KEYS) delete kept[key]
    replay.runtimeCache = { ...replay.runtimeCache, relations: kept }
  }
  return normalised({
    version: STRICT_DECISION_CANONICAL_VERSION,
    ...rest,
    strictReplay: replay,
    ...(verdict ? { gateVerdict: verdict(probe) } : {})
  })
}

/** The canonical decision document as bytes (JSON). @param {any} probe @param {Parameters<typeof canonicalDecisionDocument>[1]} [opts] */
export function canonicalDecisionJson (probe, opts) {
  return JSON.stringify(canonicalDecisionDocument(probe, opts))
}

/** sha256 of the canonical decision document. */
export function canonicalDecisionSha256 (probe, opts) {
  return createHash('sha256').update(canonicalDecisionJson(probe, opts)).digest('hex')
}

/** Generalised paths whose values differ between two documents (array indexes as []). */
export function differingPaths (left, right, prefix = '', out = new Map()) {
  if (JSON.stringify(left) === JSON.stringify(right)) return out
  if (left && right && typeof left === 'object' && typeof right === 'object' && Array.isArray(left) === Array.isArray(right)) {
    if (Array.isArray(left)) {
      if (left.length !== right.length) out.set(`${prefix}[length]`, (out.get(`${prefix}[length]`) || 0) + 1)
      else left.forEach((value, index) => differingPaths(value, right[index], `${prefix}[]`, out))
      return out
    }
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) differingPaths(left[key], right[key], `${prefix}.${key}`, out)
    return out
  }
  out.set(prefix || '.', (out.get(prefix || '.') || 0) + 1)
  return out
}

// ---------------------------------------------------------------- CLI: compare arms
// node scripts/strict-decision-canonical.mjs <ids.json> label=<progress dir> label=<progress dir> ... [--out result.json]
// Every pair of arms: rows whose canonical decision documents are not byte-identical (and the
// differing paths), plus, for information, the raw paths outside the document that differ.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2)
  const outIndex = argv.indexOf('--out')
  const outFile = outIndex >= 0 ? argv.splice(outIndex, 2)[1] : null
  const [idsFile, ...armArgs] = argv
  const { classifyProbeGates } = await import(pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.local', 'scripts', 'probe-gates.mjs')).href)
  const verdict = probe => classifyProbeGates(probe).verdict
  const ids = JSON.parse(fs.readFileSync(idsFile, 'utf8')).map(Number)
  const arms = armArgs.map(arg => { const at = arg.indexOf('='); return { label: arg.slice(0, at), dir: arg.slice(at + 1) } })
  const docs = {}
  const statuses = {}
  for (const arm of arms) {
    docs[arm.label] = {}
    statuses[arm.label] = {}
    for (const id of ids) {
      const file = path.join(arm.dir, `probe-${id}.json`)
      if (!fs.existsSync(file)) { docs[arm.label][id] = null; continue }
      const probe = JSON.parse(fs.readFileSync(file, 'utf8'))
      docs[arm.label][id] = canonicalDecisionJson(probe, { verdict })
      statuses[arm.label][probe.status] = (statuses[arm.label][probe.status] || 0) + 1
    }
  }
  const result = { version: STRICT_DECISION_CANONICAL_VERSION, ids: ids.length, arms, statuses, pairs: {} }
  let failed = false
  for (let i = 0; i < arms.length; i++) {
    for (let j = i + 1; j < arms.length; j++) {
      const [a, b] = [arms[i].label, arms[j].label]
      const changed = []
      const paths = new Map()
      let identical = 0
      for (const id of ids) {
        const x = docs[a][id]
        const y = docs[b][id]
        if (x == null || y == null) { changed.push({ id, missing: [x == null ? a : null, y == null ? b : null].filter(Boolean) }); continue }
        if (x === y) { identical++; continue }
        const rowPaths = differingPaths(JSON.parse(x), JSON.parse(y))
        for (const [p, n] of rowPaths) paths.set(p, (paths.get(p) || 0) + n)
        changed.push({ id, paths: [...rowPaths.keys()].slice(0, 40) })
      }
      if (changed.length) failed = true
      result.pairs[`${a} vs ${b}`] = { identical, changedRows: changed.length, changed, paths: Object.fromEntries([...paths].sort()) }
      console.log(`${a} vs ${b}: ${identical}/${ids.length} byte-identical decision documents, ${changed.length} differ`)
    }
  }
  result.documentSha256 = Object.fromEntries(arms.map(arm => [arm.label,
    createHash('sha256').update(ids.map(id => docs[arm.label][id] ?? 'missing').join('\n')).digest('hex')]))
  console.log('corpus digests', JSON.stringify(result.documentSha256))
  console.log('statuses', JSON.stringify(statuses))
  if (outFile) fs.writeFileSync(outFile, JSON.stringify(result, null, 2))
  process.exitCode = failed ? 1 : 0
}
