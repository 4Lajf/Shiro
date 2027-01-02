// The torrent modal's list from POST /rank (rankedModal.js): the server's sections in its order, one card object per
// row key, uncounted copies under their release, the autoplay row, "–"-able unknowns, hand checks on rows without a count, and the
// modal's plain-words empty state for every status the client returns. Real answers: scripts/rank-stub.fixture.json.gz (index master
// e2e96e4's own server, 2026-11-04).
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module common/modules/seasonal/grab/rankedModal.selftest.mjs
import assert from 'node:assert/strict'
import { postOf } from './nzbJobRetry.js'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { rankedModalView, modalRowOf, privateModalRowOf, underTheirRelease, loadRankedModal, warmEpisodeReleases, cannotMatchDefaultRankFile, rankedViewIsEmpty, withLocalRows, forgetLastUsedInPlace, RANK_OUTAGE_MESSAGES, rankQueueLine } from './rankedModal.js'
import { POSSIBLY_INACCURATE_TITLE, NOT_THIS_EPISODE, seasonsNamed } from './possiblyInaccurate.js'
import { createReleaseIndexClient, LIST_FILE_MISS_TTL_MS } from './releaseIndexClient.js'

const fixture = JSON.parse(gunzipSync(readFileSync(new URL('../../../../scripts/rank-stub.fixture.json.gz', import.meta.url))).toString('utf8'))
const hex = (c) => c.repeat(40)

// 1. A real answer: every section in the server's order, one object per key, the autoplay row, the served card facts.
// Clearly wrong-episode / wrong-season rows in `possible` and `raw` are dropped everywhere.
for (const [k, { body }] of Object.entries(fixture.answers)) {
  const episode = Number(k.split(':')[0])
  const view = rankedModalView(body, { episode })
  const s = body.sections
  const kept = (arr) => arr.filter((r) => !NOT_THIS_EPISODE.has(r.possibleReason))
  const expectedPossible = kept(s.possible)
  const expectedRaw = kept(s.raw)
  assert.ok(s.possible.some((r) => r.possibleReason === 'wrong_episode'), `${k}: fixture carries wrong_episode rows to filter`)
  assert.deepEqual([...view.results, ...view.unmeasuredResults].map((r) => r.key), s.recommended.map((r) => r.key), `${k}: Recommended in the server's order`)
  assert.deepEqual(view.possibleResults.map((r) => r.key), expectedPossible.map((r) => r.key))
  assert.deepEqual(view.deadResults.map((r) => r.key), s.unseeded.map((r) => r.key))
  assert.deepEqual(view.foreignResults.map((r) => r.key), s.foreign.map((r) => r.key))
  assert.deepEqual(view.rawResults.map((r) => r.key), expectedRaw.map((r) => r.key))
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
  for (const row of expectedPossible) assert.equal(byKey.get(row.key).rejectReason, row.possibleReason, 'the reason code the server gave')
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
  // The release window's Usenet row is named as its post, so its "Not this Usenet post" entry shows (postOf reads the name).
  assert.equal(view.usenetResults[0].guid, 'nzb:amenzb:9')
  assert.equal(postOf(view.usenetResults[0]), 'nzb:amenzb:9')
  assert.equal(modalRowOf({ key: 'torrent:x', title: 'T', hash: hex('a') }).guid, '', 'a torrent row is not named as a post')
  assert.equal(modalRowOf({ key: 'nzb:x', kind: 'nzb', nzb: { indexer: 'elsewhere', id: '9' } }).guid, '', 'a post the Usenet rule does not take has no name')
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

// 2. The viewer's own copies (the "Local (…)" rows: nothing Shiro showed may go away in rank mode): a copy of a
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

// 4. "Reset group" never moves or clears the open list (owner 2026-11-05: "never jump mid-action").
//    The click clears the learned group and updates the rows in place: same rows, same objects, same order in
//    every list, only the "Last used" chip gone (a Recent-rung row says "Recent" there). The next request goes out without
//    `lastUsed`, so the new order shows on the next fresh render. The toast stays the click's feedback.
{
  const VIEW_LISTS = ['results', 'unmeasuredResults', 'usenetResults', 'privateResults', 'foreignResults', 'possibleResults', 'deadResults', 'rawResults']
  const body = fixture.answers['4:720'].body
  const view = rankedModalView(structuredClone(body), { episode: 4 })
  const before = Object.fromEntries(VIEW_LISTS.map((k) => [k, view[k].slice()]))
  const keysBefore = Object.fromEntries(VIEW_LISTS.map((k) => [k, view[k].map((r) => r.key)]))
  const labelsBefore = new Map(view.rawResults.map((r) => [r, r.served.labels]))
  const marked = view.rawResults.filter((r) => r.served.labels.some((l) => l.text === 'Last used'))
  assert.ok(marked.length >= 3, 'the fixture lists rows the server marked "Last used"')
  const autoplay = view.autoplay
  assert.equal(forgetLastUsedInPlace(view), marked.length, 'every marked row is changed once')
  for (const k of VIEW_LISTS) {
    assert.equal(view[k].length, before[k].length, `${k}: no row added or removed`)
    view[k].forEach((r, i) => assert.equal(r, before[k][i], `${k}[${i}]: the same row object in the same place`))
    assert.deepEqual(view[k].map((r) => r.key), keysBefore[k], `${k}: the order is the server's`)
  }
  assert.equal(view.autoplay, autoplay, 'the autoplay row stays')
  for (const r of view.rawResults) {
    assert.ok(!r.served.labels.some((l) => l.text === 'Last used'), `${r.key}: no "Last used" chip after the reset`)
    if (!marked.includes(r)) assert.equal(r.served.labels, labelsBefore.get(r), `${r.key}: an unmarked row is untouched`)
  }
  const rung = view.results.find((r) => r.ladderSection === 'recent')
  assert.ok(rung, 'the fixture has a Recent-rung row')
  assert.deepEqual(rung.served.labels.map((l) => l.text), ['Best', 'Recent'], 'the Recent rung says its section where "Last used" was')
  assert.equal(forgetLastUsedInPlace(view), 0, 'a second reset changes nothing')
  assert.equal(forgetLastUsedInPlace(null), 0)
  const pinned = rankedModalView({ sections: { recommended: [{ key: 'torrent:p', group: 'X', labels: [{ text: 'Pinned', cls: 'chip-neutral' }] }] } })
  assert.equal(forgetLastUsedInPlace(pinned), 0, 'a group pinned in Fix the search stays pinned')

  // The next request carries no group.
  const asked = []
  const client = { rank: async (t, p) => { asked.push(p); return { status: 'ok', body } } }
  await loadRankedModal({ client, anilistId: 154587, episode: 4, lastUsed: { group: 'Erai-raws', resolution: '1080', episode: 3 } })
  await loadRankedModal({ client, anilistId: 154587, episode: 4, lastUsed: null })
  assert.deepEqual(asked[0].lastUsed, { group: 'Erai-raws', resolution: '1080', episode: 3 })
  assert.ok(!('lastUsed' in asked[1]), 'after the reset no group is sent')
}

// Owner 2026-11-06: "Usenet should still answer but the app failing every check is a bug becuase that cant be downloaded without creds and
// app should know about it but it should not impede the display of such media". The server lists its Usenet post for every viewer (index
// pipeline.mjs `usenetAnswer`): the modal keeps the row whatever the viewer's Usenet, its card says what is missing in plain words, and
// its download is refused with those words.
{
  const { nzbRowBlocked } = await import('./usenetReady.js')
  // A Usenet section row as the index serves it (a viewer with Usenet off: `usenetUnconfigured`; no link, the post by its name).
  const post = {
    key: `nzb:${hex('a')}`,
    kind: 'nzb',
    hash: hex('a'),
    title: '[SubsPlease] Show - 01 (1080p)',
    link: null,
    nzbUrl: null,
    nzb: { indexer: 'animetosho', id: '424242' },
    showSeeders: false,
    seeders: null,
    usenetUnconfigured: true,
    labels: []
  }
  const ame = { ...post, key: 'nzb:amenzb:7', hash: null, nzb: { indexer: 'amenzb', id: '7' } }
  const view = rankedModalView({ sections: { recommended: [], usenet: [post, ame], private: [], foreign: [], possible: [], unseeded: [], unconfirmed: [], raw: [post, ame] }, pick: { btih: null, usenetHeld: true } })
  assert.deepEqual(view.usenetResults.map((r) => r.key), [post.key, ame.key], 'both posts listed for a viewer with Usenet off')
  assert.deepEqual(view.rawResults.map((r) => r.key), [post.key, ame.key], 'and in the Raw list')
  assert.equal(rankedViewIsEmpty(view), false, 'a Usenet-only episode is not "nothing found"')
  const off = { enabled: false }
  const ready = { enabled: true, clientUrl: 'http://127.0.0.1:8080', clientApiKey: 'k' }
  assert.deepEqual(nzbRowBlocked(view.usenetResults[0], off), { reason: 'usenet_not_ready', label: 'Needs Usenet set up' })
  assert.deepEqual(nzbRowBlocked(view.usenetResults[0], { enabled: true }), { reason: 'usenet_not_ready', label: 'Needs Usenet set up' }, 'on, no download client')
  assert.equal(nzbRowBlocked(view.usenetResults[0], ready), null, 'Anime Tosho needs no key')
  assert.deepEqual(nzbRowBlocked(view.usenetResults[1], ready), { reason: 'usenet_key_missing', label: 'Needs your key for ameNZB (a Usenet site)' })
  assert.equal(nzbRowBlocked(view.usenetResults[1], { ...ready, amenzbApiKey: 'viewer-key' }), null)
  // A post the app cannot name, and a served row's own link, never count as downloadable (nzbDelivery.js `nzbDownloadUrl`).
  assert.deepEqual(nzbRowBlocked({ ...view.usenetResults[1], nzb: { indexer: 'nzbsite', id: '7' } }, ready), { reason: 'usenet_unnamed', label: "Can't be downloaded here" })
  assert.deepEqual(nzbRowBlocked({ ...view.usenetResults[1], nzbUrl: 'https://amenzb.moe/getnzb/7.nzb', link: 'https://amenzb.moe/getnzb/7.nzb' }, ready).reason, 'usenet_key_missing')
  assert.equal(nzbRowBlocked({ kind: 'torrent', hash: hex('b'), nzbUrl: 'https://feed.animetosho.net/nzb/1' }, off), null, 'a torrent row is never blocked')
}

// Mirror count mapping on served rows: valid integer counts stay on each section's card, invalid values normalize to null.
{
  const served = (extra) => ({ key: `torrent:${hex('c')}`, hash: hex('c'), title: '[G] Show - 01', kind: 'torrent', group: 'G', link: 'magnet:?xt=urn:btih:' + hex('c'), ...extra })
  const cardOf = (extra) => rankedModalView({ sections: { recommended: [served(extra)], raw: [served(extra)] } }).results[0]
  assert.equal(cardOf({ mirrorCount: 3, mirrorsCheckedAt: '2026-11-12T10:00:00Z' }).mirrorCount, 3)
  for (const odd of ['unknown', '3', -1, 2.5, NaN]) assert.equal(cardOf({ mirrorCount: odd }).mirrorCount, null, `not a count: ${odd}`)
  const both = rankedModalView({ sections: { recommended: [served({ mirrorCount: 2 })], possible: [served({ mirrorCount: 2 })], raw: [served({ mirrorCount: 2 })] } })
  assert.deepEqual([both.results[0].mirrorCount, both.possibleResults[0].mirrorCount, both.rawResults[0].mirrorCount], [2, 2, 2])
}

// The place in the search service's queue under the looking line (R224; the words are a chat's, R458).
assert.equal(rankQueueLine(null), null, 'no place: no line')
assert.equal(rankQueueLine({ ahead: -1, waitSeconds: 10 }), null)
assert.equal(rankQueueLine({ ahead: 0, waitSeconds: null }), "Your episode is next in line at Shiro's search service.")
assert.equal(rankQueueLine({ ahead: 1, waitSeconds: 30 }), "1 episode is ahead of yours at Shiro's search service. Less than a minute to go.")
assert.equal(rankQueueLine({ ahead: 3, waitSeconds: 80 }), "3 episodes are ahead of yours at Shiro's search service. About 1 minute to go.")
assert.equal(rankQueueLine({ ahead: 12, waitSeconds: 400 }), "12 episodes are ahead of yours at Shiro's search service. About 7 minutes to go.")

// Episode-selection speedups: .list.json 404 negative caching + in-flight dedupe, concurrent .rank.json + POST /rank for
// non-default prefs, and warmEpisodeReleases sharing in-flight POST /rank with a subsequent click.
{
  let now = 1_900_000_000_000
  const calls = []
  let listStatus = 404
  let releaseRank
  const rankGate = new Promise((resolve) => { releaseRank = resolve })
  let rankCount = 0
  let listCount = 0
  const row = { key: `torrent:${hex('a')}`, hash: hex('a'), title: '[G] Show - 01', kind: 'torrent', group: 'G' }
  const fetch = async (url, init = {}) => {
    const u = new URL(url)
    calls.push(`${init.method || 'GET'} ${u.pathname}`)
    if (u.pathname.endsWith('.list.json')) {
      listCount++
      if (listStatus === 404) return { status: 404, ok: false, headers: { get: () => null }, json: async () => null }
      return { status: 200, ok: true, headers: { get: () => null }, json: async () => ({ releases: [row], default: { sections: { recommended: [0], raw: [0] } } }) }
    }
    if (u.pathname.endsWith('.rank.json')) {
      return { status: 200, ok: true, headers: { get: () => null }, json: async () => ({ sections: { recommended: [row], raw: [row] }, profile: { resolution: '1080' }, builtAt: '2026-11-25T10:00:00Z' }) }
    }
    if (u.pathname === '/rank') {
      rankCount++
      await rankGate
      return { status: 200, ok: true, headers: { get: () => null }, json: async () => ({ sections: { recommended: [row], raw: [row] } }) }
    }
    return { status: 404, ok: false, headers: { get: () => null }, json: async () => null }
  }
  const client = createReleaseIndexClient({ base: 'https://idx.test', fetch, now: () => now })

  // 1) Hover prefetch hits .list.json 404 once; a second listFile within LIST_FILE_MISS_TTL_MS skips the 404 round-trip.
  await warmEpisodeReleases({ client, anilistId: 42, episode: 1, full: false })
  assert.equal(listCount, 1)
  assert.equal(await client.listFile({ anilistId: 42, episode: 1 }), null)
  assert.equal(listCount, 1, '404 on .list.json remembered within LIST_FILE_MISS_TTL_MS')
  // fresh: true bypasses the 404 miss cache
  assert.equal(await client.listFile({ anilistId: 42, episode: 1 }, { fresh: true }), null)
  assert.equal(listCount, 2, 'fresh: true bypasses 404 negative cache')

  // 2) Full warm + user click share ONE in-flight POST /rank and kick off .rank.json + POST /rank concurrently.
  assert.equal(cannotMatchDefaultRankFile({ lastUsed: { group: 'ASW' } }), true)
  assert.equal(cannotMatchDefaultRankFile({ resolution: '1080' }), false)
  const warmP = warmEpisodeReleases({ client, anilistId: 42, episode: 1, lastUsed: { group: 'ASW' }, full: true })
  await Promise.resolve()
  const clickP = loadRankedModal({ client, anilistId: 42, episode: 1, lastUsed: { group: 'ASW' }, now })
  releaseRank()
  const [_, clicked] = await Promise.all([warmP, clickP])
  assert.equal(clicked.status, 'ok')
  assert.equal(rankCount, 1, 'warm + click share a single in-flight POST /rank')

  // 3) After POST /rank succeeds (which may materialize .list.json on the server), the 404 miss entry is cleared.
  listStatus = 200
  const gotList = await client.listFile({ anilistId: 42, episode: 1 })
  assert.ok(gotList && Array.isArray(gotList.releases), 'successful POST /rank clears stale .list.json 404 miss')
  assert.equal(listCount, 3)

  // 4) Negative cache expires after LIST_FILE_MISS_TTL_MS
  listStatus = 404
  client.forget({ anilistId: 42, episode: 1 })
  await client.listFile({ anilistId: 42, episode: 1 })
  assert.equal(listCount, 4)
  now += LIST_FILE_MISS_TTL_MS + 1
  await client.listFile({ anilistId: 42, episode: 1 })
  assert.equal(listCount, 5, '404 miss expires after LIST_FILE_MISS_TTL_MS')
}

// A release the viewer marked as the wrong episode is named in the request, so that the best one is the next.
{
  const asked = []
  const client = { rankFile: async () => null, rank: async (_target, prefs) => { asked.push(prefs.excludeHashes); return { status: 'none' } } }
  await loadRankedModal({ client, anilistId: 42, episode: 1, excludeHashes: ['A'.repeat(40)] })
  await loadRankedModal({ client, anilistId: 42, episode: 1 })
  assert.deepEqual(asked, [['a'.repeat(40)], undefined])
}

// 5. Unconfirmed filtering: clearly wrong episodes and wrong seasons are dropped from both Unconfirmed and Raw list,
// while genuinely ambiguous packs ("Vol 01-04", multi-season packs covering own season) stay in Unconfirmed.
{
  assert.equal(POSSIBLY_INACCURATE_TITLE, 'Unconfirmed')
  assert.deepEqual([...seasonsNamed('Frieren S01-S03')].sort(), [1, 2, 3])
  assert.deepEqual([...seasonsNamed('My Hero Academia 2 / Boku no Hero', ['My Hero Academia'])], [2])
  assert.deepEqual([...seasonsNamed('我的英雄学院 第三期 [1080p]')], [3])
  assert.deepEqual([...seasonsNamed('Show ТВ-2 [1080p]')], [2])
  assert.deepEqual([...seasonsNamed('[Group] Show - 05 [1080p FLAC S24]')], [], 'audio bit depth is not a season')

  const mk = (c, title, extra = {}) => ({
    key: `torrent:${hex(c)}`, hash: hex(c), title, kind: 'torrent', link: `magnet:?xt=urn:btih:${hex(c)}`,
    size: 500, seeders: 10, uploaded: '2026-11-01T00:00:00.000Z', group: 'Grp', groupName: 'Grp',
    displayName: title, labels: [], terms: [], cardType: 'default', ...extra
  })
  const rec1 = mk('1', '[SubsPlease] My Hero Academia S01E05 (1080p)')
  const rec2 = mk('2', '[Erai-raws] My Hero Academia S01E05 [1080p]')
  const wrongEp = mk('3', '[ToonsHub] My Hero Academia S01E09 [1080p]', { possibleReason: 'wrong_episode' })
  const wrongSeasonFlag = mk('4', '[ToonsHub] My Hero Academia S02E05 [1080p]', { possibleReason: 'wrong_season' })
  const wrongSeasonS2 = mk('5', '[Judas] My Hero Academia Season 2 Batch [1080p]', { possibleReason: 'files_unproven' })
  const wrongSeasonTitle2 = mk('6', '[Pack] My Hero Academia 2 / Boku no Hero [1080p]', { possibleReason: 'name_unconfirmed' })
  const wrongSeasonCjk = mk('7', '[Pack] 我的英雄学院 第三期 [1080p]', { possibleReason: 'name_unconfirmed' })
  const wrongFinalSeason = mk('e', '[SubsPlease] My Hero Academia FINAL SEASON - 05 [1080p]', { possibleReason: 'name_unconfirmed' })
  const multiCoveringS1 = mk('8', '[Judas] My Hero Academia S01-S03 Batch [1080p]', { possibleReason: 'files_unproven' })
  const ambiguous = mk('9', '[Pack] My Hero Academia Vol 01-04 [1080p]', { possibleReason: 'files_unproven' })
  const possible = [wrongEp, wrongSeasonFlag, wrongSeasonS2, wrongSeasonTitle2, wrongSeasonCjk, wrongFinalSeason, multiCoveringS1, ambiguous]
  const body = {
    sections: {
      recommended: [rec1, rec2],
      unconfirmed: [], usenet: [], private: [], foreign: [], unseeded: [],
      possible,
      raw: [rec1, rec2, ...possible]
    },
    autoplay: rec1.key
  }
  const view = rankedModalView(body, { episode: 5, titles: ['My Hero Academia', 'Boku no Hero Academia'] })
  assert.deepEqual(view.possibleResults.map((r) => r.hash[0]), ['8', '9'], 'only season-compatible / ambiguous releases remain in Unconfirmed')
  assert.deepEqual(view.rawResults.map((r) => r.hash[0]), ['1', '2', '8', '9'], 'wrong episodes and seasons (including Final Season on S1) are also dropped from Raw list')

  // Season 2 show: keeps S2, drops S1 and S3.
  const s2Body = {
    sections: {
      recommended: [mk('a', '[SubsPlease] Frieren S2 - 01 (1080p)')],
      unconfirmed: [], usenet: [], private: [], foreign: [], unseeded: [],
      possible: [
        mk('b', '[Judas] Frieren Season 1 Complete [1080p]', { possibleReason: 'files_unproven' }),
        mk('c', '[Judas] Frieren Season 2 Vol 01 [1080p]', { possibleReason: 'files_unproven' }),
        mk('d', '[Judas] Frieren Season 3 [1080p]', { possibleReason: 'files_unproven' })
      ],
      raw: []
    }
  }
  s2Body.sections.raw = [...s2Body.sections.recommended, ...s2Body.sections.possible]
  const s2View = rankedModalView(s2Body, { episode: 1, titles: ['Frieren: Beyond Journey\'s End Season 2', 'Sousou no Frieren 2nd Season'] })
  assert.deepEqual(s2View.possibleResults.map((r) => r.hash[0]), ['c'], 'Season 2 show keeps S2 ambiguous and drops S1/S3')
  assert.deepEqual(s2View.rawResults.map((r) => r.hash[0]), ['a', 'c'], 'Season 2 Raw list also drops S1/S3')

  // Long-running single-AniList-entry show (One Piece, AniList 21, ep 1085):
  // wrong arcs, early seasons, non-covering ranges, old year spans, specials/OVAs, and early volumes are dropped,
  // while the covering season (Season 20 Wano, even when confirmed rows use S01E1085), genuinely ambiguous packs, and stale rows stay.
  const opRec = mk('1', '[SubsPlease] One Piece S01E1085 (1080p)')
  const opRec2 = mk('a', '[Erai-raws] One Piece S01E1085 (1080p)')
  const opPossible = [
    mk('2', '[Judas] One Piece - Whole Cake Island Arc (1080p)', { possibleReason: 'files_unproven' }),
    mk('3', '[Kayoanime] One Piece Season 1 East Blue [1080p]', { possibleReason: 'name_unconfirmed' }),
    mk('4', '[Pack] One Piece 0001-1071 + Movies + Specials [1080p]', { possibleReason: 'files_unproven' }),
    mk('5', '[Archive] One Piece (1999-2012) [720p]', { possibleReason: 'name_unconfirmed' }),
    mk('6', '[Group] One Piece S00E01 Heart of Gold [1080p]', { possibleReason: 'name_unconfirmed' }),
    mk('7', '[BD] One Piece Vol.001 [1080p]', { possibleReason: 'name_unconfirmed' }),
    mk('8', '[HatSubs] One Piece (BD 1080p 10-bit)', { possibleReason: 'files_unproven' }),
    mk('b', '[Judas] One Piece Season 20 [1080p]', { possibleReason: 'files_unproven' }),
    mk('9', '[OldGroup] One Piece - 1085 [1080p]', { possibleReason: 'stale', stale: true })
  ]
  const opBody = {
    sections: {
      recommended: [opRec, opRec2],
      unconfirmed: [], usenet: [], private: [], foreign: [], unseeded: [],
      possible: opPossible,
      raw: [opRec, opRec2, ...opPossible]
    },
    autoplay: opRec.key
  }
  const opView = rankedModalView(opBody, { anilistId: 21, episode: 1085, totalEpisodes: 1180, titles: ['One Piece'] })
  assert.deepEqual(opView.possibleResults.map((r) => r.hash[0]), ['8', 'b', '9'], 'One Piece ep 1085 keeps covering Season 20, genuinely ambiguous, and stale rows in Unconfirmed')
  assert.deepEqual(opView.rawResults.map((r) => r.hash[0]), ['1', 'a', '8', 'b', '9'], 'One Piece Raw list also drops wrong arcs/seasons/ranges/specials')
}

console.log('rankedModal selftest: ok')
