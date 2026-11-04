// The torrent modal's list from POST /rank (rankedModal.js, port audit G2): the server's sections in its order, one card object per
// row key, uncounted copies under their release, the autoplay row, "–"-able unknowns, hand checks on rows without a count, and the
// modal's plain-words empty state for every status the client returns. Real answers: scripts/rank-stub.fixture.json.gz (index master
// e2e96e4's own server, 2026-11-04).
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module common/modules/seasonal/grab/rankedModal.selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { rankedModalView, modalRowOf, privateModalRowOf, underTheirRelease, loadRankedModal, rankedViewIsEmpty, withLocalRows, RANK_OUTAGE_MESSAGES } from './rankedModal.js'

const fixture = JSON.parse(gunzipSync(readFileSync(new URL('../../../../scripts/rank-stub.fixture.json.gz', import.meta.url))).toString('utf8'))
const hex = (c) => c.repeat(40)

// 1. A real answer: every section in the server's order, one object per key, the autoplay row, the served card facts.
for (const [k, { body }] of Object.entries(fixture.answers)) {
  const episode = Number(k.split(':')[0])
  const view = rankedModalView(body, { episode })
  const s = body.sections
  assert.deepEqual([...view.results, ...view.unmeasuredResults].map((r) => r.key), s.recommended.map((r) => r.key), `${k}: Recommended in the server's order`)
  assert.deepEqual(view.possibleResults.map((r) => r.key), s.possible.map((r) => r.key))
  assert.deepEqual(view.deadResults.map((r) => r.key), s.unseeded.map((r) => r.key))
  assert.deepEqual(view.foreignResults.map((r) => r.key), s.foreign.map((r) => r.key))
  assert.deepEqual(view.rawResults.map((r) => r.key), s.raw.map((r) => r.key))
  const byKey = new Map(view.rawResults.map((r) => [r.key, r]))
  for (const r of [...view.results, ...view.possibleResults, ...view.deadResults]) assert.equal(byKey.get(r.key), r, 'a row in two lists is one object')
  assert.equal(view.autoplay?.key, body.autoplay, `${k}: the server's autoplay row`)
  assert.ok(view.results.includes(view.autoplay), 'autoplay is a Recommended row')
  for (const [i, row] of s.recommended.entries()) {
    const card = byKey.get(row.key)
    assert.equal(card.served.displayName, row.displayName)
    assert.deepEqual(card.served.labels, row.labels)
    assert.deepEqual(card.served.terms, row.terms)
    assert.equal(card.served.cardType, row.cardType)
    assert.equal(card.parseObject.release_group, row.group || '')
    assert.equal(card.size, row.size > 0 ? row.size : null, 'an unknown size stays unknown')
    assert.equal(card.seeders, row.seeders ?? null, 'an unknown count stays unknown, never 0')
    assert.equal(card.dateKnown, !!row.uploaded)
    if (i === 0) assert.equal(card.served.crown ?? null, row.crown)
  }
  for (const row of s.possible) assert.equal(byKey.get(row.key).rejectReason, row.possibleReason, 'the reason code the server gave')
  assert.equal(view.resolution?.wanted, body.resolution?.wanted ?? undefined)
}
// The 720p request with Erai-raws last used heads with that group, as the server ranked it (the app reorders nothing).
{
  const a = rankedModalView(fixture.answers['4'].body, { episode: 4 })
  const b = rankedModalView(fixture.answers['4:720'].body, { episode: 4 })
  assert.deepEqual(fixture.answers['4:720'].prefs.lastUsed, { group: 'Erai-raws', resolution: '1080', episode: 3 })
  assert.equal(b.results[0].parseObject.release_group, 'Erai-raws')
  assert.notEqual(a.results[0].key, b.results[0].key)
}

// 2. Places, not ranks: uncounted copies under their release; the proven rows nobody counted after the rest; private rows read-only.
{
  const row = (c, extra = {}) => ({ key: `torrent:${hex(c)}`, copyKey: `torrent:show${c}`, hash: hex(c), title: `[G${c}] Show - 05`, kind: 'torrent', link: `https://nyaa.si/download/${c.charCodeAt(0)}.torrent`,
    size: 100, seeders: 5, uploaded: '2026-11-01T00:00:00.000Z', group: `G${c}`, groupName: `G${c}`, displayName: `Show - 05 ${c}`, labels: [], terms: [], cardType: 'default', ...extra })
  const body = {
    sections: {
      recommended: [row('a', { cardType: 'best', crown: 'best', labels: [{ text: 'Best', cls: 'chip-good' }] }), row('b'), row('c', { seeders: null, verifiedUnmeasured: true })],
      unconfirmed: [row('d', { copyKey: 'torrent:showa', seeders: null }), row('e', { copyKey: 'torrent:nowhere', seeders: null })],
      usenet: [row('f', { kind: 'nzb', link: null, nzb: { indexer: 'amenzb', id: '9', path: '/x' }, showSeeders: false })],
      private: [{ key: `private:${hex('g')}`, hash: hex('g'), title: '[P] Show - 05', size: 5, episodes: [5], trackerHosts: ['example-tracker.org'], private: true }],
      foreign: [], possible: [row('h', { possibleReason: 'stale', stale: true, lastSeenAt: '2026-10-01T00:00:00.000Z', uploaded: null })], unseeded: [row('i', { seeders: 0, seedTier: 'dead' })], raw: []
    },
    autoplay: `torrent:${hex('a')}`, hiddenRevisions: 2, resolution: { relaxed: true, matched: 1, wanted: '1080' }
  }
  const now = Date.parse('2026-11-04T12:00:00Z')
  const view = rankedModalView(body, { episode: 5, checks: { [hex('b')]: { seeders: 40, at: now }, [hex('d')]: { seeders: 3, at: now } }, now })
  assert.deepEqual(view.results.map((r) => r.hash[0]), ['a', 'd', 'b', 'e'], 'a copy under its release; one whose release is not listed last')
  assert.deepEqual(view.unmeasuredResults.map((r) => r.hash[0]), ['c'], 'the trailing proven rows nobody counted')
  assert.equal(view.autoplay, view.results[0])
  assert.equal(view.results.find((r) => r.hash === hex('b')).seeders, 5, 'a listing\'s own count stands')
  assert.equal(view.results.find((r) => r.hash === hex('d')).seeders, 3, 'a hand check shows on a row without a count')
  const priv = view.privateResults[0]
  assert.deepEqual([priv.privateTracker, priv.link, priv.served.showSeeders, priv.kind], ['example-tracker.org', '', false, 'torrent'], 'shown, never downloadable')
  assert.equal(view.usenetResults[0].kind, 'nzb')
  assert.deepEqual(view.usenetResults[0].nzb, { indexer: 'amenzb', id: '9', path: '/x' })
  const stale = view.possibleResults[0]
  assert.deepEqual([stale.stale, stale.rejectReason, stale.date, stale.dateKnown], [true, 'stale', null, false])
  assert.deepEqual(view.resolution, { relaxed: true, matched: 1, wanted: '1080' })
  assert.equal(view.hiddenRevisions, 2)
  assert.equal(rankedViewIsEmpty(view), false)
  assert.equal(rankedViewIsEmpty(rankedModalView({ sections: {} })), true)
  // Unknowns: the card shows "–" for each null.
  const bare = modalRowOf({ key: 'torrent:x', title: 'T' }, { episode: 1 })
  assert.deepEqual([bare.size, bare.seeders, bare.date, bare.served.groupName, bare.served.displayName, bare.parseObject.episode_number], [null, null, null, '', 'T', 1])
  assert.equal(modalRowOf({ key: 'k', title: 'Pack', episodesCovered: 12 }, { episode: 3 }).parseObject.episode_number, undefined, 'a pack is remembered as the show\'s batch')
  assert.equal(privateModalRowOf({ hash: hex('z') }).privateTracker, '–')
  assert.deepEqual(underTheirRelease([{ copyKey: 'x' }], []), [{ copyKey: 'x' }])
}

// 2. The viewer's own copies (the "Local (…)" rows, UI main 2026-11-04: nothing Shiru showed may go away in rank mode): a copy of a
// listed release marks the server's row local wherever it is listed; an unlisted copy leads Recommended; nothing else moves.
{
  const local = (c, name = 'Completed', extra = {}) => ({ title: `[Grp] Show - 04 [${c}]`, hash: hex(c), link: `magnet:?xt=urn:btih:${hex(c)}`, seeders: 0, accuracy: 'high', source: { managed: true, name: `Local (${name})` }, ...extra })
  const body = fixture.answers['4'].body
  const served = rankedModalView(body, { episode: 4 })
  const before = (v) => VIEW.map((k) => v[k].map((r) => r.key))
  const VIEW = ['results', 'unmeasuredResults', 'usenetResults', 'foreignResults', 'possibleResults', 'deadResults', 'rawResults']
  const order = before(served)
  const listedRow = served.rawResults.find((r) => r.hash && served.results.includes(r))
  assert.ok(listedRow, 'the fixture lists a Recommended row with a hash')
  const unlisted = [local('1', 'Seeding'), local('2', 'Now Playing')]
  const view = withLocalRows(rankedModalView(body, { episode: 4 }), [unlisted[0], local('3'),{ ...local('x'), hash: listedRow.hash.toUpperCase(), source: { managed: true, name: 'Local (Staging)' } }, unlisted[1], local('1', 'Completed')])
  // Unlisted copies first in Recommended, in the order given, once per hash; then the server's rows in its order.
  assert.deepEqual(view.results.slice(0, 3).map((r) => r.hash), [hex('1'), hex('3'), hex('2')], 'unlisted local copies lead Recommended, once each')
  assert.equal(view.results[0].source.name, 'Local (Seeding)')
  assert.deepEqual(view.results.slice(3).map((r) => r.key), order[0], "the server's Recommended order is untouched")
  assert.deepEqual(VIEW.slice(1).map((k) => view[k].map((r) => r.key)), order.slice(1), 'no other section changes')
  // A copy of a listed release: the server's row stays (same key, its served facts) and says it is local, in every list holding it.
  const marked = view.rawResults.find((r) => r.hash === listedRow.hash)
  assert.deepEqual(marked.source, { managed: true, name: 'Local (Staging)' }, 'the listed row says it is local')
  assert.ok(marked.served && marked.key === listedRow.key, 'the listed row keeps its served fields')
  assert.equal(view.results.filter((r) => r.hash === listedRow.hash).length, 1, 'no second card for a listed release')
  assert.ok(view.results.includes(marked), 'one object in every list')
  assert.equal(view.autoplay?.key, body.autoplay, "the server's autoplay row stays")
  // No list from the server (nothing found, or unavailable): the local copies are the list.
  const alone = withLocalRows(null, [local('5')])
  assert.deepEqual(alone.results.map((r) => r.hash), [hex('5')])
  assert.equal(rankedViewIsEmpty(alone), false, 'a local copy keeps the modal from its empty state')
  assert.equal(rankedViewIsEmpty(withLocalRows(null, [])), true)
  assert.equal(withLocalRows(served, []), served, 'no local copies, the view as served')
  assert.deepEqual(withLocalRows(rankedModalView(null), [{ hash: 'nothex', source: {} }]).results, [], 'a row without a hash is not a release')
  // The modal runs the same lookup in rank mode: the local rows are built for both paths and merged into the server's view.
  const modal = readFileSync(new URL('../../../modals/torrent/components/TorrentResults.svelte', import.meta.url), 'utf8')
  const rankBody = modal.slice(modal.indexOf('async function rankList'), modal.indexOf('function rankErrors'))
  assert.match(rankBody, /localRowsFor\(/, 'rankList looks up the local copies')
  assert.match(rankBody, /withLocalRows\(/, 'rankList merges them into the served view')
}

// 3. The modal's request and its empty states: the viewer's preferences go out; every non-answer is plain words, no list of its own.
{
  const asked = []
  const client = (got) => ({ rank: async (t, p) => { asked.push([t, p]); return got } })
  const okBody = fixture.answers['4'].body
  const ok = await loadRankedModal({ client: client({ status: 'ok', body: okBody }), anilistId: 154587, episode: 4, resolution: '720',
    seasonal: { resolution: '1080', groups: ['A'] }, app: { audioLanguage: 'eng' }, lastUsed: { group: 'L' }, lastSelected: hex('C') })
  assert.equal(ok.status, 'ok')
  assert.deepEqual(asked[0], [{ anilistId: 154587, episode: 4 }, { resolution: '720', groups: ['A'], audioLanguage: 'eng', lastUsed: { group: 'L' }, lastSelected: { hash: hex('c') } }])
  assert.deepEqual(await loadRankedModal({ client: client({ status: 'none' }), anilistId: 1, episode: 1 }), { status: 'none', message: null })
  assert.deepEqual(await loadRankedModal({ client: client({ status: 'refused', retryAfterSeconds: 3600 }), anilistId: 1, episode: 1 }), { status: 'refused', message: RANK_OUTAGE_MESSAGES.refused, retryAfterSeconds: 3600 })
  assert.deepEqual(await loadRankedModal({ client: client({ status: 'busy', retryAfterSeconds: 30 }), anilistId: 1, episode: 1 }), { status: 'busy', message: RANK_OUTAGE_MESSAGES.busy, retryAfterSeconds: 30 })
  assert.deepEqual(await loadRankedModal({ client: client({ status: 'unreachable' }), anilistId: 1, episode: 1 }), { status: 'unreachable', message: RANK_OUTAGE_MESSAGES.unreachable })
  assert.deepEqual(await loadRankedModal({ client: null, anilistId: 1, episode: 1 }), { status: 'unreachable', message: RANK_OUTAGE_MESSAGES.unreachable }, 'no index connected')
  for (const m of Object.values(RANK_OUTAGE_MESSAGES)) assert.doesNotMatch(m, /\b(50[34]|HTTP|POST|rank|index|server)\b/i, 'plain words, no technical detail')
}

// 4. "Reset group" re-ranks at once (as the app did before 90ee878a): the modal's reset clears the learned group and asks again in
//    the same click, and that request goes out without `lastUsed`. The toast stays the click's feedback.
{
  const asked = []
  const client = { rank: async (t, p) => { asked.push(p); return { status: 'ok', body: fixture.answers['4'].body } } }
  await loadRankedModal({ client, anilistId: 154587, episode: 4, lastUsed: { group: 'Erai-raws', resolution: '1080', episode: 3 } })
  await loadRankedModal({ client, anilistId: 154587, episode: 4, lastUsed: null })
  assert.deepEqual(asked[0].lastUsed, { group: 'Erai-raws', resolution: '1080', episode: 3 })
  assert.ok(!('lastUsed' in asked[1]), 'after the reset no group is sent')
  const src = readFileSync(new URL('../../../modals/torrent/components/TorrentResults.svelte', import.meta.url), 'utf8')
  const reset = src.slice(src.indexOf('function resetGroupPreference'), src.indexOf('\n  }\n', src.indexOf('function resetGroupPreference')))
  assert.ok(reset.length > 0, 'the reset handler is found')
  const cleared = reset.indexOf('clearGroup(')
  const reasked = reset.indexOf('rankList({ ...search }, wantRes)')
  assert.ok(cleared >= 0 && reasked > cleared, 'the reset asks /rank again right after clearing the group')
  assert.match(reset, /toast\.success\('Group reset'\)/, 'the short click feedback stays')
  assert.match(src, /lastUsed: lastGroupFor\(request\.media\.id\)/, 'each request reads the group as it is now')
}

console.log('rankedModal selftest: ok')
