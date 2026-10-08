/*
 * Immutable, raw-source-backed relation-oracle evidence for the strict AutoGrab benchmark.
 *
 * A parsed relation graph changes which show/episode the matcher asks for. It is therefore
 * an oracle input, not a convenient process cache. This module keeps the capture and replay
 * contract in one place so the runner and report cannot quietly drift.
 */
import fs from 'node:fs'
import { someJournalLine } from '../../scripts/benchmark-streaming-io.mjs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import {
  RELATIONS_REPLAY_SNAPSHOT_VERSION,
  relationsReplaySnapshotFromText
} from '../../common/modules/seasonal/grab/relations.js'

export const STRICT_RELATIONS_ARTIFACT_VERSION = 'strict-relations-artifact-v2'
export const STRICT_RELATIONS_ARTIFACT_DIRECTORY = 'evidence/runtime-inputs/anime-relations'
// The strict global runtime-input transport uses the same explicit 12 MiB ceiling. Keeping
// this equal avoids declaring a valid production relation response unprovable solely because
// the artifact layer chose a smaller hidden cap.
export const STRICT_RELATIONS_SOURCE_MAX_BYTES = 12 * 1024 * 1024
export const STRICT_RELATIONS_MIN_SOURCE_BYTES = 1024
export const STRICT_RELATIONS_MIN_RULE_SOURCES = 100
export const STRICT_RELATIONS_MIN_RULES = 100
export const STRICT_RELATIONS_MIN_TITLES = 100

const loadedArtifacts = new Map()

export function sha256 (value) {
  return createHash('sha256').update(value).digest('hex')
}

export function sha256Text (value) {
  return sha256(Buffer.from(String(value), 'utf8'))
}

function isSha256 (value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value)
    ? value.toLowerCase()
    : null
}

function positiveSafeInteger (value) {
  const number = Number(value)
  return Number.isSafeInteger(number) && number > 0 ? number : null
}

function boundedSafeInteger (value, minimum, maximum) {
  const number = Number(value)
  return Number.isSafeInteger(number) && number >= minimum && number <= maximum ? number : null
}

export function relationsSnapshotQuality (snapshot) {
  const ruleSources = Object.keys(snapshot && snapshot.rules ? snapshot.rules : {}).length
  const rules = Object.values(snapshot && snapshot.rules ? snapshot.rules : {}).reduce((total, list) => {
    return total + (Array.isArray(list) ? list.length : 0)
  }, 0)
  const titles = Object.keys(snapshot && snapshot.titles ? snapshot.titles : {}).length
  return { ruleSources, rules, titles }
}

export function relationsSnapshotQualitySufficient (quality) {
  return Number.isSafeInteger(quality && quality.ruleSources) &&
    quality.ruleSources >= STRICT_RELATIONS_MIN_RULE_SOURCES &&
    Number.isSafeInteger(quality && quality.rules) &&
    quality.rules >= STRICT_RELATIONS_MIN_RULES &&
    Number.isSafeInteger(quality && quality.titles) &&
    quality.titles >= STRICT_RELATIONS_MIN_TITLES
}

function canonicalSource (value, context) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const entryId = positiveSafeInteger(value.entryId)
  const targetId = positiveSafeInteger(value.targetId)
  const requestId = positiveSafeInteger(value.requestId)
  const runId = String(value.runId || '').trim()
  const runManifestFingerprint = isSha256(value.runManifestFingerprint)
  const policySha256 = isSha256(value.policySha256)
  const responseSha256 = isSha256(value.responseSha256)
  const responseByteLength = boundedSafeInteger(
    value.responseByteLength,
    STRICT_RELATIONS_MIN_SOURCE_BYTES,
    STRICT_RELATIONS_SOURCE_MAX_BYTES
  )
  const url = String(value.url || '').trim()
  if (!entryId || !targetId || !requestId || !runId || !runManifestFingerprint ||
    !policySha256 || !responseSha256 || !responseByteLength || !url ||
    value.method !== 'GET' || value.benchmarkScope !== context.benchmarkScope) return null
  if (context.runManifestFingerprint && runManifestFingerprint !== context.runManifestFingerprint) return null
  if (context.policySha256 && policySha256 !== context.policySha256) return null
  return {
    entryId,
    targetId,
    runId,
    requestId,
    runManifestFingerprint,
    benchmarkScope: context.benchmarkScope,
    policySha256,
    method: 'GET',
    responseSha256,
    responseByteLength,
    url
  }
}

function artifactIdentity (value) {
  return sha256(JSON.stringify({
    version: STRICT_RELATIONS_ARTIFACT_VERSION,
    snapshotSha256: value.snapshotSha256,
    rawSourceSha256: value.rawSourceSha256,
    rawSourceByteLength: value.rawSourceByteLength,
    source: value.source
  }))
}

function relativeArtifactPath (runManifestFingerprint, artifactId) {
  const fingerprint = isSha256(runManifestFingerprint)
  const id = isSha256(artifactId)
  if (!fingerprint || !id) throw new Error('strict_relations_artifact_identity_invalid')
  return path.posix.join(STRICT_RELATIONS_ARTIFACT_DIRECTORY, fingerprint, id + '.json')
}

function absoluteArtifactPath (progressDir, relativePath) {
  const root = path.resolve(String(progressDir || ''))
  const relative = String(relativePath || '').replace(/\\/g, '/')
  const requiredPrefix = STRICT_RELATIONS_ARTIFACT_DIRECTORY + '/'
  if (!relative.startsWith(requiredPrefix) || path.isAbsolute(relative) ||
    relative.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new Error('strict_relations_artifact_path_invalid')
  }
  const target = path.resolve(root, ...relative.split('/'))
  const prefix = root.endsWith(path.sep) ? root : root + path.sep
  if (!target.startsWith(prefix)) throw new Error('strict_relations_artifact_path_escape')
  return target
}

export function validateRelationsArtifact (value, context) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
    value.version !== STRICT_RELATIONS_ARTIFACT_VERSION ||
    value.snapshotVersion !== RELATIONS_REPLAY_SNAPSHOT_VERSION) return null
  const snapshot = value.snapshot
  const snapshotSha256 = isSha256(value.snapshotSha256)
  const rawSourceText = typeof value.rawSourceText === 'string' ? value.rawSourceText : null
  const rawSourceSha256 = isSha256(value.rawSourceSha256)
  const rawSourceByteLength = boundedSafeInteger(
    value.rawSourceByteLength,
    STRICT_RELATIONS_MIN_SOURCE_BYTES,
    STRICT_RELATIONS_SOURCE_MAX_BYTES
  )
  const artifactId = isSha256(value.artifactId)
  const source = canonicalSource(value.source, context)
  if (!snapshot || !snapshotSha256 || rawSourceText == null || !rawSourceSha256 ||
    !rawSourceByteLength || !artifactId || !source) return null
  const rawSourceBytes = Buffer.from(rawSourceText, 'utf8')
  if (rawSourceBytes.byteLength !== rawSourceByteLength ||
    sha256(rawSourceBytes) !== rawSourceSha256 ||
    rawSourceSha256 !== source.responseSha256 ||
    rawSourceByteLength !== source.responseByteLength) return null
  let encodedSnapshot
  try {
    encodedSnapshot = JSON.stringify(snapshot)
  } catch {
    return null
  }
  if (sha256(encodedSnapshot) !== snapshotSha256) return null
  const reparsed = relationsReplaySnapshotFromText(rawSourceText)
  if (!reparsed || JSON.stringify(reparsed) !== encodedSnapshot) return null
  const quality = relationsSnapshotQuality(snapshot)
  if (!relationsSnapshotQualitySufficient(quality) ||
    JSON.stringify(value.quality) !== JSON.stringify(quality)) return null
  const expectedArtifactId = artifactIdentity({
    snapshotSha256,
    rawSourceSha256,
    rawSourceByteLength,
    source
  })
  if (artifactId !== expectedArtifactId) return null
  return {
    version: STRICT_RELATIONS_ARTIFACT_VERSION,
    artifactId,
    snapshotVersion: RELATIONS_REPLAY_SNAPSHOT_VERSION,
    snapshotSha256,
    snapshot,
    rawSourceText,
    rawSourceSha256,
    rawSourceByteLength,
    quality,
    source
  }
}

function sourcePersisted (progressDir, artifact, relativePath, artifactSha256) {
  const entriesPath = path.join(path.resolve(String(progressDir || '')), 'entries.jsonl')
  if (!fs.existsSync(entriesPath)) return false
  try {
    return someJournalLine(entriesPath, (line) => {
      if (!line.trim()) return false
      let row
      try {
        row = JSON.parse(line)
      } catch {
        return false
      }
      const source = artifact.source
      const transport = row && row.strictReplay && row.strictReplay.transport
      const receipt = row && row.strictReplay && row.strictReplay.runtimeCache &&
        row.strictReplay.runtimeCache.relations
      if (Number(row && row.id) !== source.entryId ||
        row.runManifestFingerprint !== source.runManifestFingerprint ||
        row.benchmarkScope !== source.benchmarkScope ||
        !row.benchmarkPolicy || row.benchmarkPolicy.policySha256 !== source.policySha256 ||
        !transport || transport.runId !== source.runId ||
        !receipt || receipt.mode !== 'captured_artifact' ||
        receipt.artifactPath !== relativePath ||
        receipt.artifactSha256 !== artifactSha256 ||
        receipt.artifactId !== artifact.artifactId ||
        receipt.snapshotSha256 !== artifact.snapshotSha256 ||
        receipt.rawSourceSha256 !== artifact.rawSourceSha256 ||
        Number(receipt.rawSourceByteLength) !== artifact.rawSourceByteLength) return false
      const records = (transport.requests || []).filter((request) => {
        return Number(request && request.id) === source.requestId &&
          request.source === 'cascade_runtime_input' &&
          request.transportMethod === 'globalFetch' &&
          request.runtimeInput && request.runtimeInput.kind === 'anime_relations' &&
          request.runtimeInput.binding === 'strict_cascade_run' &&
          request.runtimeInput.runId === source.runId &&
          request.method === 'GET' &&
          request.ok === true &&
          isSha256(request.sha256) === source.responseSha256 &&
          Number(request.byteLength) === source.responseByteLength &&
          String(request.url || '') === source.url
      })
      return records.length === 1
    })
  } catch {
    return false
  }
}

export function writeRelationsArtifact (progressDir, snapshot, rawSourceText, source, context) {
  const rawSourceBytes = Buffer.from(String(rawSourceText || ''), 'utf8')
  const snapshotSha256 = sha256(JSON.stringify(snapshot))
  const rawSourceSha256 = sha256(rawSourceBytes)
  const rawSourceByteLength = rawSourceBytes.byteLength
  const canonicalSourceValue = canonicalSource(source, context)
  if (!canonicalSourceValue) throw new Error('strict_relations_artifact_source_invalid')
  const artifactId = artifactIdentity({
    snapshotSha256,
    rawSourceSha256,
    rawSourceByteLength,
    source: canonicalSourceValue
  })
  const envelope = {
    version: STRICT_RELATIONS_ARTIFACT_VERSION,
    artifactId,
    snapshotVersion: RELATIONS_REPLAY_SNAPSHOT_VERSION,
    snapshotSha256,
    snapshot,
    rawSourceText,
    rawSourceSha256,
    rawSourceByteLength,
    quality: relationsSnapshotQuality(snapshot),
    source: canonicalSourceValue
  }
  const checked = validateRelationsArtifact(envelope, context)
  if (!checked) throw new Error('strict_relations_artifact_capture_invalid')
  const relativePath = relativeArtifactPath(canonicalSourceValue.runManifestFingerprint, artifactId)
  const artifactPath = absoluteArtifactPath(progressDir, relativePath)
  const encoded = JSON.stringify(checked, null, 2) + '\n'
  fs.mkdirSync(path.dirname(artifactPath), { recursive: true })
  if (fs.existsSync(artifactPath)) {
    let prior
    try {
      prior = validateRelationsArtifact(JSON.parse(fs.readFileSync(artifactPath, 'utf8')), context)
    } catch {}
    if (!prior || prior.artifactId !== artifactId || JSON.stringify(prior) !== JSON.stringify(checked)) {
      throw new Error('strict_relations_artifact_content_collision')
    }
  } else {
    const descriptor = fs.openSync(artifactPath, 'wx')
    try {
      fs.writeFileSync(descriptor, encoded)
      fs.fsyncSync(descriptor)
    } finally {
      fs.closeSync(descriptor)
    }
  }
  return {
    artifactPath: relativePath,
    artifactSha256: sha256(encoded),
    artifactId,
    snapshotSha256,
    rawSourceSha256,
    rawSourceByteLength,
    quality: checked.quality,
    source: checked.source
  }
}

export function loadRelationsArtifact (progressDir, context) {
  const fingerprint = isSha256(context && context.runManifestFingerprint)
  const policySha256 = isSha256(context && context.policySha256)
  if (!fingerprint || !policySha256 || !context || !context.benchmarkScope) {
    return { state: 'unavailable', artifact: null, artifactSha256: null }
  }
  const cacheKey = path.resolve(String(progressDir || '')) + String.fromCharCode(0) + fingerprint
  const cached = loadedArtifacts.get(cacheKey)
  if (cached) return cached
  const relativeDir = path.posix.join(STRICT_RELATIONS_ARTIFACT_DIRECTORY, fingerprint)
  const artifactDir = path.dirname(absoluteArtifactPath(progressDir, relativeDir + '/placeholder.json'))
  if (!fs.existsSync(artifactDir)) return { state: 'missing', artifact: null, artifactSha256: null }
  let files
  try {
    files = fs.readdirSync(artifactDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /^[a-f0-9]{64}\.json$/i.test(entry.name))
      .map((entry) => entry.name)
  } catch {
    return { state: 'invalid', artifact: null, artifactSha256: null }
  }
  if (!files.length) return { state: 'missing', artifact: null, artifactSha256: null }
  const loaded = []
  let sawInvalid = false
  let sawOrphan = false
  for (const filename of files) {
    const relativePath = path.posix.join(relativeDir, filename)
    const artifactPath = absoluteArtifactPath(progressDir, relativePath)
    let raw
    let artifact
    try {
      raw = fs.readFileSync(artifactPath, 'utf8')
      artifact = validateRelationsArtifact(JSON.parse(raw), context)
    } catch {
      sawInvalid = true
      continue
    }
    if (!artifact || relativeArtifactPath(fingerprint, artifact.artifactId) !== relativePath) {
      sawInvalid = true
      continue
    }
    const artifactSha256 = sha256(raw)
    if (!sourcePersisted(progressDir, artifact, relativePath, artifactSha256)) {
      sawOrphan = true
      continue
    }
    loaded.push({ state: 'loaded', relativePath, artifactPath, artifact, artifactSha256 })
  }
  if (loaded.length === 1) {
    loadedArtifacts.set(cacheKey, loaded[0])
    return loaded[0]
  }
  if (loaded.length > 1 || sawInvalid) return { state: 'invalid', artifact: null, artifactSha256: null }
  return { state: sawOrphan ? 'orphaned' : 'missing', artifact: null, artifactSha256: null }
}

export function resetRelationsArtifactLoadCacheForTest () {
  loadedArtifacts.clear()
}
