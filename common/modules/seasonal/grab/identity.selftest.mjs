// The one identity judgement (identity.js), the identity service (identityService.js) and its HTTP handler (identityHttp.js).
//
// Fixture: Chou Denji Robo Combattler V (AniList 1068) as the full-d4dac591 run recorded it: the probe's target, the library
// entry, and the delivered release `Chou Denji Robo Combattler V (1976)(480p BD)[scs]` with its 54-file torrent manifest.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { Readable } from 'node:stream'
import { parseReleaseTitle, applyIndexerMetadata } from '@/modules/anime/anitomyParse.js'
import { judgeRelease, seasonEvidence, resolveOptionsFor } from './identity.js'
import { identifyRelease, normalizeIdentityRequest } from './identityService.js'
import { resolveReleaseToTarget } from './resolve.js'
import { headlineBesideNativeAlias } from './titleNormalize.js'
import { listingContradiction, listingRefusal, rowProof } from './pick.js'
import { handleHttp } from '../../../../electron/src/main/seasonal/identityHttp.js'

const fx = JSON.parse(fs.readFileSync(new URL('./fixtures/identity.fixtures.json', import.meta.url), 'utf8'))
const target = fx.target
const row = (title, extra = {}) => ({ title, host: 'nyaa', ...extra })
const parse = async (item) => applyIndexerMetadata(await parseReleaseTitle(item.title), item)

// 1. Each gate's verdict is the composition it ran before: the resolver, then the listing's refusal (or contradiction alone),
// then a proof outside the name for the picker.
const titles = [
  fx.selected.title,
  '[scs] Chou Denji Robo Combattler V - 07 (480p BD)',
  '[HorribleSubs] Overlord II - 01 [1080p]',
  '[Grp] Chou Denji Machine Voltes V - 01 [DVD]',
  '[Grp] Chou Denji Robo Combattler V S02E01 [1080p]',
  '[Grp] Combattler V Movie [BD]',
  '[Grp] Chou Denji Robo Combattler V | Voltes V - 01'
]
for (const title of titles) {
  const item = row(title, { infoHash: fx.selected.infoHash })
  const parsed = await parse(item)
  const resolved = await resolveReleaseToTarget(parsed, target, resolveOptionsFor(item))
  for (const listing of ['refusal', 'contradiction']) {
    const before = !resolved.ok ? resolved.reason
      : listing === 'refusal' ? listingRefusal(item, target, { matchedEpisode: Number(resolved.episode) }) : listingContradiction(item, target)
    const judged = await judgeRelease(item, target, parsed, { listing })
    assert.equal(judged.ok, !before, `${listing}: ${title}`)
    assert.equal(judged.reason, before || null, `${listing}: ${title}`)
    if (judged.ok) assert.equal(judged.episode, resolved.episode, title)
  }
  const proof = rowProof(item, target)
  const picker = await judgeRelease(item, target, parsed, { proof: true })
  if (!picker.ok) assert.equal(proof, null, title)
}
const delivered = await judgeRelease(row(fx.selected.title), target, await parse(row(fx.selected.title)))
assert.equal(delivered.ok, true, 'the recorded delivery passes')
assert.equal((await judgeRelease(row(titles[2]), target, await parse(row(titles[2])))).ok, false, 'another work is refused')

// 2. Season evidence: AniList's season (no prequel: 1), TVDB's for the key (ani.zip: season 1), and the hint's source.
const season = seasonEvidence(target)
assert.equal(season.anilist, 1)
assert.equal(season.tvdb, Number(target.mappedSeason) || null)
assert.equal(season.hint, Number(target.seasonHint) || null)
const tvdbOnly = seasonEvidence({ ...target, seasonHint: 3, mappedSeason: 3 })
assert.deepEqual([tvdbOnly.anilist, tvdbOnly.tvdb, tvdbOnly.hint, tvdbOnly.hintSource], [1, 3, 3, 'tvdb'])

// 3. The disagreement trace: off unless the replay harness sets the array; when set, every entry names its kind and gate.
assert.equal(globalThis.__shiruIdentityTrace, undefined)
globalThis.__shiruIdentityTrace = []
const tvdbTarget = { ...target, seasonHint: 3, mappedSeason: 3 }
for (const title of titles) await judgeRelease(row(title), tvdbTarget, await parse(row(title)), { gate: 'selftest' })
const kinds = new Set(globalThis.__shiruIdentityTrace.map((entry) => entry.kind))
assert.ok(kinds.has('hint_tvdb_not_anilist'), JSON.stringify([...kinds]))
assert.equal(globalThis.__shiruIdentityTrace.filter((entry) => entry.kind === 'hint_tvdb_not_anilist').length, 1, 'once per target')
for (const entry of globalThis.__shiruIdentityTrace) {
  assert.equal(entry.gate, 'selftest')
  assert.ok(['resolve_ok_listing_refused', 'resolve_refused_listing_verified', 'season_refused_own_season', 'hint_tvdb_not_anilist'].includes(entry.kind), entry.kind)
}
globalThis.__shiruIdentityTrace = undefined

// 4. The service: request checks, id kinds routed to the catalog, the name verdict, and the files.
assert.equal(normalizeIdentityRequest({ idKind: 'kitsu', id: 1, episode: 1, title: 'x' }).ok, false)
assert.equal(normalizeIdentityRequest({ id: 0, episode: 1, title: 'x' }).ok, false)
assert.equal(normalizeIdentityRequest({ id: 1068, episode: 0, title: 'x' }).ok, false)
assert.equal(normalizeIdentityRequest({ id: 1068, episode: 1, title: ' ' }).ok, false)
assert.equal(normalizeIdentityRequest({ id: '1068', episode: '1', title: 'x', infoHash: 'nothex' }).infoHash, '')
const asked = []
const deps = {
  async mediaFor (kind, id) {
    asked.push([kind, id])
    return (kind === 'anilist' && id === 1068) || (kind === 'mal' && id === 1068) || (kind === 'anidb' && id === fx.target.anidbAid) ? fx.media : null
  },
  async targetFor (media, episode) {
    assert.equal(media.id, 1068)
    return { target: { ...fx.target, nextEpisode: episode }, mappings: null }
  }
}
const bad = await identifyRelease({ idKind: 'anilist', id: 99999999, episode: 1, title: fx.selected.title }, deps)
assert.equal(bad.verdict, 'error')
const nameOnly = await identifyRelease({ idKind: 'mal', id: 1068, episode: 1, title: fx.selected.title }, deps)
assert.equal(nameOnly.verdict, 'unproven')
assert.equal(nameOnly.reason, 'files_not_given')
assert.equal(nameOnly.evidence.anilistId, 1068)
assert.equal(nameOnly.evidence.name.ok, true)
assert.equal((await identifyRelease({ idKind: 'anidb', id: fx.target.anidbAid, episode: 1, title: fx.selected.title }, deps)).verdict, 'unproven')
assert.deepEqual(asked.map(([kind]) => kind), ['anilist', 'mal', 'anidb'])
const refused = await identifyRelease({ idKind: 'anilist', id: 1068, episode: 1, title: titles[2] }, deps)
assert.equal(refused.verdict, 'refused')
assert.ok(refused.reason)
// The recorded torrent: its episode-1 file verifies, bound by the info hash.
const withFiles = await identifyRelease({ idKind: 'anilist', id: 1068, episode: 1, title: fx.selected.title, infoHash: fx.manifest.infoHash, files: fx.manifest.files }, deps)
assert.equal(withFiles.verdict, 'match', JSON.stringify(withFiles.evidence.files))
assert.deepEqual(withFiles.evidence.files.selected, [fx.selectedFiles[0]])
// The same files without the hash bind nothing: they never prove.
const unbound = await identifyRelease({ idKind: 'anilist', id: 1068, episode: 1, title: fx.selected.title, files: fx.manifest.files }, deps)
assert.notEqual(unbound.verdict, 'match')
// Files of another work under the same name are refused or unproven, never a match.
const voltes = fx.manifest.files.map((file) => ({ ...file, path: file.path.replace(/Combattler V/g, 'Voltes V') }))
assert.notEqual((await identifyRelease({ idKind: 'anilist', id: 1068, episode: 1, title: fx.selected.title, infoHash: fx.manifest.infoHash, files: voltes }, deps)).verdict, 'match')

// 5. The HTTP handler: routes, the cross-origin refusal, GET and POST.
const call = (method, url, { body = '', headers = {} } = {}) => new Promise((resolve) => {
  const req = Readable.from(body ? [Buffer.from(body)] : [])
  Object.assign(req, { method, url, headers })
  const res = {
    writableEnded: false,
    status: 0,
    writeHead (status) { this.status = status },
    end (text) { this.writableEnded = true; resolve({ status: this.status, body: JSON.parse(text) }) }
  }
  handleHttp(req, res, async (request) => ({ verdict: 'unproven', echo: request }))
})
assert.equal((await call('GET', '/nope')).status, 404)
assert.equal((await call('GET', '/identity?id=1', { headers: { origin: 'https://example.com' } })).status, 403)
assert.equal((await call('PUT', '/identity')).status, 405)
const got = await call('GET', '/identity?idKind=mal&id=1068&episode=1&title=x')
assert.equal(got.status, 200)
assert.deepEqual([got.body.echo.idKind, got.body.echo.id, got.body.echo.episode], ['mal', '1068', '1'])
const posted = await call('POST', '/identity', { body: JSON.stringify({ idKind: 'anidb', id: 1814, episode: 2, title: 'y' }) })
assert.equal(posted.status, 200)
assert.equal(posted.body.echo.idKind, 'anidb')
assert.equal((await call('POST', '/identity', { body: '{not json' })).status, 400)

// 5. A line's own name beside its original-script alias (`headlineBesideNativeAlias`: `Name [Engsub] / 初犬 Name`, `Name (好きで) 01-02`,
// `Name - 家庭教師`), spelling one of the target's titles exactly, passes the title gate anitomy's title (alias and all) fails; not a
// sequel's name before the alias, a line with no native alias, nor the name of a related work.
const ova = { ...target, anilistId: 900001, title: 'Hatsu Inu the Animation', english: null, format: 'OVA', episodes: 2, nextEpisode: 1,
  titles: ['Hatsu Inu the Animation', 'hatsu inu the animation'], rawSearchTitles: ['Hatsu Inu the Animation'], nativeTitles: [],
  relatedTitles: [], seasonHint: null, absoluteEpisode: null, mappedEpisode: null, sceneNumbering: null, episodeTitles: null }
const resolves = async (title, at = ova) => (await resolveReleaseToTarget(await parse(row(title)), at, resolveOptionsFor(row(title)))).ok
assert.equal(headlineBesideNativeAlias('Hatsu Inu The Animation [Engsub] / 初犬 The Animation'), 'Hatsu Inu The Animation')
assert.equal(headlineBesideNativeAlias('Suki de, Suki de The Animation (好きで好きで, すきで THE ANIMATION) 01-02'), 'Suki de, Suki de The Animation')
assert.equal(headlineBesideNativeAlias('[Eng-Sub] [Grp] Kateikyoushi The Animation - 家庭教師 THE ANIMATION Ep.01-02'), 'Kateikyoushi The Animation')
assert.equal(headlineBesideNativeAlias('Hatsu Inu The Animation [Engsub] / Strange Kind of Woman'), null)
assert.equal(headlineBesideNativeAlias('初犬 The Animation / Hatsu Inu'), null)
assert.equal(await resolves('Hatsu Inu The Animation [Engsub] / 初犬 The Animation'), true)
assert.equal(await resolves('Hatsu Inu The Animation (初犬 THE ANIMATION) 01-02'), true)
assert.equal(await resolves('Hatsu Inu 2 The Animation: Strange Kind of Woman - Again [Engsub] / 初犬 2 The Animation'), false)
assert.equal(await resolves('Hatsu Inu The Animation [Engsub] / 初犬 The Animation',
  { ...ova, relatedTitles: [{ relationType: 'SEQUEL', format: 'OVA', id: 900002, titles: ['Hatsu Inu the Animation'] }] }), false)
console.log('PASS native alias headline: the name beside an original-script alias; not a sequel\'s, nor a related work\'s, nor without the alias')

console.log('identity selftest: ok')
