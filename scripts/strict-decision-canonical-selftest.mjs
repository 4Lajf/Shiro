// The C3 canonicaliser (scripts/strict-decision-canonical.mjs) drops ONLY timing fields, request
// and run ids, egress labels, the network log and the relations artifact's own identity; every
// decision field still changes the canonical document.
import assert from 'node:assert/strict'
import { canonicalDecisionJson, canonicalDecisionDocument, TIMING_KEYS, ID_KEYS, EGRESS_KEYS } from './strict-decision-canonical.mjs'

const probe = () => ({
  id: 7,
  status: 'ok',
  missClass: null,
  probedAt: '2026-10-20T10:00:00.000Z',
  runManifestFingerprint: 'f'.repeat(64),
  targetSnapshot: { anilistId: 7, airingEvaluatedAt: 1, titles: ['Show'] },
  productionSelection: {
    selected: { infoHash: 'a'.repeat(40), title: '[G] Show - 01', egress: 'dc-10003' },
    pick: { winner: { hash: 'a'.repeat(40) } },
    skips: [{ hash: 'b'.repeat(40), reason: 'over_size_band', updatedAt: 5 }],
    deliverySelection: { attempts: [{ decision: 'deliver', nyaaExistence: { verdict: 'exists', checkedAt: 'x', cascadeRunId: 'strict-1-1' },
      selectedFileVerification: { metadataResolver: { elapsedMs: 12, attempts: [{ url: 'u', startedAt: 's', durationMs: 3 }] }, manifestSha256: 'c'.repeat(64) } }] }
  },
  strictReplay: {
    runtimeClock: { rankingNow: 1 },
    targetMutations: [{ field: 'anidbAid', sourceRequestId: 4, after: 9 }],
    runtimeCache: { relations: { mode: 'pinned_artifact', artifactId: 'i', artifactPath: 'p', artifactSha256: 'h', snapshotSha256: 's'.repeat(64),
      source: { runId: 'strict-9-1', runManifestFingerprint: 'g' } } },
    cascade: { candidatePoolSha256: 'd'.repeat(64), candidatePool: [{ title: '[G] Show - 01', seeders: 4 }], pick: {}, skips: [],
      debug: { waves: [{ host: 'nyaa', ms: 300 }], timings: { total: 1 } } },
    transport: { runId: 'strict-9-1', requests: [{ id: 1, attempts: [{ status: 429 }, { status: 200 }], egress: 'dc-10001' }] }
  }
})

const base = canonicalDecisionJson(probe())
const same = (mutate, label) => { const p = probe(); mutate(p); assert.equal(canonicalDecisionJson(p), base, label) }
const differs = (mutate, label) => { const p = probe(); mutate(p); assert.notEqual(canonicalDecisionJson(p), base, label) }

// Normalised out.
same(p => { p.probedAt = 'later' }, 'probedAt')
same(p => { p.runManifestFingerprint = 'e'.repeat(64) }, 'run identity')
same(p => { p.strictReplay.transport.requests[0].attempts.unshift({ status: 503 }) }, 'the network log (attempt history)')
same(p => { p.strictReplay.transport = { runId: 'other', requests: [] } }, 'the whole network log')
same(p => { p.productionSelection.selected.egress = 'dc-10007' }, 'egress label')
same(p => { p.productionSelection.skips[0].updatedAt = 99 }, 'timing key')
same(p => { p.productionSelection.deliverySelection.attempts[0].nyaaExistence.cascadeRunId = 'strict-2-2' }, 'run id')
same(p => { p.strictReplay.targetMutations[0].sourceRequestId = 11 }, 'request id')
same(p => { p.strictReplay.cascade.debug.waves[0].ms = 9000 }, 'wave timing')
same(p => { Object.assign(p.strictReplay.runtimeCache.relations, { artifactId: 'j', artifactPath: 'q', artifactSha256: 'k' }) }, 'artifact identity')
same(p => { p.strictReplay = JSON.parse(JSON.stringify(p.strictReplay)); p.productionSelection = Object.fromEntries(Object.entries(p.productionSelection).reverse()) }, 'key order')

// Decision content is kept.
differs(p => { p.status = 'no_acceptable_release' }, 'status')
differs(p => { p.strictReplay.cascade.candidatePoolSha256 = '0'.repeat(64) }, 'pool sha')
differs(p => { p.strictReplay.cascade.candidatePool[0].seeders = 5 }, 'pool row')
differs(p => { p.strictReplay.cascade.candidatePool.reverse(); p.strictReplay.cascade.candidatePool.push({ title: 'x' }) }, 'pool order/length')
differs(p => { p.productionSelection.selected.infoHash = 'e'.repeat(40) }, 'pick')
differs(p => { p.productionSelection.skips[0].reason = 'wrong_group' }, 'skips')
differs(p => { p.productionSelection.deliverySelection.attempts[0].nyaaExistence.verdict = 'deleted' }, 'walk existence')
differs(p => { p.productionSelection.deliverySelection.attempts[0].selectedFileVerification.manifestSha256 = '1'.repeat(64) }, 'walk manifest')
differs(p => { p.strictReplay.runtimeCache.relations.snapshotSha256 = 't'.repeat(64) }, 'relations content')
differs(p => { p.strictReplay.runtimeClock.rankingNow = 2 }, 'runtime clock')
differs(p => { p.strictReplay.targetMutations[0].after = 10 }, 'target mutation')

// The documented key lists are the only ones removed.
const doc = canonicalDecisionDocument(probe())
const keys = new Set()
const walk = v => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { keys.add(k); walk(x) } }
walk(doc)
for (const key of [...TIMING_KEYS, ...ID_KEYS, ...EGRESS_KEYS]) assert.ok(!keys.has(key), `${key} removed`)
assert.ok(keys.has('seeders') && keys.has('snapshotSha256') && keys.has('verdict'))
assert.equal(doc.strictReplay.transport, undefined)
console.log('strict decision canonicaliser self-test passed (timing, request/run ids, egress labels and the network log normalised out; decisions kept)')
