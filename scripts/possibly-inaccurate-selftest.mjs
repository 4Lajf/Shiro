// "Possibly inaccurate" (owner decision, 2026-10-29), the parts no single module's selftest pins:
// - the app's walk records and the report's bucket candidates are the same releases, read by the
//   same rule (`walkUnprovenReason`) from the walk the app ran and from the walk the probe recorded;
// - nothing in the app or the scripts connects the release index's name-only source yet ("API only,
//   wait for hosting");
// - no picker-side module reads the records, so AutoGrab never takes one;
// - the report reads the bucket only off a walk its replay confirmed.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { selectVerifiedRelease } from '../common/modules/seasonal/grab/verifiedSelection.js'
import { possiblyInaccurateFromWalk, possiblyInaccurateWhy, sanitizePossiblyInaccurate } from '../common/modules/seasonal/grab/possiblyInaccurate.js'
import { possiblyInaccurateCandidates } from './benchmark-verdict.mjs'

const H = c => c.repeat(40)
const target = { anilistId: 42, nextEpisode: 3, titles: ['Boundary Show'] }
const row = (c, title) => ({ title, infoHash: H(c), seeders: 4, host: 'nyaa', guid: `https://nyaa.si/view/${c.charCodeAt(0)}` })
const batch = row('a', '[Grp] Boundary Show S1 [BD 1080p] (Batch)')
const wrong = row('b', '[Grp] Other Show - 03')
const timedOut = row('d', '[Grp] Boundary Show - 03 [timeout]')
const files = names => names.map((path, i) => ({ path, length: 1000 + i }))
const inspections = new Map([
  [batch, { manifest: { name: 'pack', files: files(['Boundary Show - 01.mkv', 'Boundary Show - OVA.mkv']) }, deliverySelectedFileIndexes: [],
    deliveryWholePackFallback: false, verification: { verdict: 'ambiguous', uncertainties: ['manifest_unproven_season_numbering', 'selected_file_identity_or_episode_unproven'], conflicts: [] } }],
  [wrong, { manifest: { name: 'x', files: files(['Other Show - 03.mkv']) }, deliverySelectedFileIndexes: [0], deliveryWholePackFallback: false,
    verification: { verdict: 'contradicted', uncertainties: [], conflicts: ['wrong_work'] } }],
  [timedOut, { verification: { verdict: 'unavailable' } }]
])

// --- One walk, read by the app (its live attempts) and by the report (the probe's recorded form).
{
  const walk = await selectVerifiedRelease({ items: [batch, wrong, timedOut], target,
    picker: async pool => ({ ok: true, item: pool[0], pick: { winner: { matchedEpisode: 3 } } }),
    inspectCandidate: async item => inspections.get(item) })
  assert.equal(walk.ok, false)
  const app = possiblyInaccurateFromWalk(walk, '2026-10-29T00:00:00.000Z')
  assert.deepEqual(app.map(r => [r.infoHash, r.reason, r.uncertainties]),
    [[H('a'), 'files_unproven', ['manifest_unproven_season_numbering', 'selected_file_identity_or_episode_unproven']]])
  // The probe records each attempt as { selected, pick, decision, reason, selectedFileVerification }.
  const probe = { productionSelection: { ok: false, reason: walk.reason, deliverySelection: { attempts: walk.attempts.map(attempt => ({
    selected: attempt.result.item, pick: attempt.result.pick, decision: attempt.decision, reason: attempt.reason,
    selectedFileVerification: { manifest: attempt.inspection?.manifest, verification: attempt.inspection?.verification } })) } } }
  assert.deepEqual(possiblyInaccurateCandidates(probe).map(c => [c.infoHash, c.reason, c.uncertainties]),
    app.map(r => [r.infoHash, r.reason, r.uncertainties]), 'the bucket counts exactly what the app lists')
  // What the ledger stores (re-sanitized) still carries the open questions, and the modal words them once each.
  assert.deepEqual(sanitizePossiblyInaccurate(app), app)
  assert.equal(possiblyInaccurateWhy('files_unproven', app[0].uncertainties), 'Its files don\'t show which episode it is.', 'plain words, no internals')
  assert.equal(possiblyInaccurateWhy('oversized_unproven', []), 'Its files don\'t show which episode it is.')
  assert.ok(!/size/i.test(possiblyInaccurateWhy('oversized_unproven', [])), 'size is never the reason')
  assert.deepEqual(sanitizePossiblyInaccurate([{ ...app[0], uncertainties: ['ok_code', 'Bad Code', 7, 'ok_code'] }])[0].uncertainties, ['ok_code', '7'])
}

// --- "API only, wait for hosting": nothing connects the name-only source.
{
  const root = fileURLToPath(new URL('..', import.meta.url))
  const callers = []
  const walkDir = dir => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name.startsWith('.')) continue
      const full = join(dir, name)
      if (statSync(full).isDirectory()) walkDir(full)
      else if (/\.(m?js|svelte)$/.test(name) && !/selftest\.mjs$/.test(name) && readFileSync(full, 'utf8').includes('setReleaseIndexNameOnlySource(')) callers.push(full)
    }
  }
  for (const dir of ['common', 'client', 'electron', 'capacitor', 'scripts']) walkDir(join(root, dir))
  // A call reads `setReleaseIndexNameOnlySource(`; its definition is `setReleaseIndexNameOnlySource (fn)`.
  assert.match(readFileSync(join(root, 'common/modules/seasonal/grab/possiblyInaccurate.js'), 'utf8'), /export function setReleaseIndexNameOnlySource \(fn\)/)
  assert.deepEqual(callers, [], 'no source is connected')
}

// --- Wiring (source pins: these modules do not load outside their runtimes).
{
  const read = rel => readFileSync(new URL(rel, import.meta.url), 'utf8')
  // Never a download: no picker-side module reads the records (the modal judge only lists them).
  for (const rel of ['pick.js', 'verifiedSelection.js', 'enqueue.js', 'filters.js', 'rankCandidates.js']) {
    assert.doesNotMatch(read(`../common/modules/seasonal/grab/${rel}`), /possiblyInaccurate|possibly inaccurate/i, `${rel} never reads the section`)
  }
  // The modal shows each row's reason as the index server worded it (POST /rank: the row's `possibleReason` and its labels, the
  // server's possiblyInaccurate.js badge and why line); the app words nothing itself.
  assert.match(read('../common/modules/seasonal/grab/rankedModal.js'), /rejectReason: row\?\.possibleReason \?\? null/)
  assert.match(read('../common/modals/torrent/components/TorrentCard.svelte'), /\.\.\.result\.served\.labels\]/)
  assert.doesNotMatch(read('../common/modals/torrent/components/TorrentResults.svelte'), /possiblyInaccurateWhy|possiblyInaccurateBadge/)
  // The report reads the bucket only off a walk its replay confirmed.
  const report = read('./seasonal-benchmark-report.mjs')
  assert.match(report, /if \(privateOut\.records\.length\) rowPrivatelyAvailable = privateOut\.records\r?\n\s+rowWalkConfirmed = true/)
  assert.match(report, /if \(binary\.state === 'NOT_PASS' && rowWalkConfirmed\) \{/)
  assert.doesNotMatch(report, /function (possiblyInaccurateCandidates|walkUnprovenReason)\b/)
}

console.log('PASS possibly inaccurate: app records = report candidates, open questions kept and worded, no index source connected, never picked, report reads confirmed walks only')
