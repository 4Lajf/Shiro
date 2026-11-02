// The release index's answers as search rows (`releaseIndexSearch.js`): asked by (AniList id, episode), they reach releases no title
// search spells, and the name stage and the walk's file proof decide them as any Nyaa row.
//
// Real cases (fixture: targets built by this commit's buildTarget, the index's own answers, the torrents' real file lists from the
// AnimeTosho dump). `Wakaba*Girl: Onsen Tsukaritai` and `Kinnikuman: Kinnikusei Oui Soudatsu-hen` ended no_match in the integ-1b270bf1
// replay. `Bleach: Memories in the Rain` is an answer the index's own review judged wrong (it names the `Shinigami extra` omake): the walk
// takes the OVA file instead. The guards are wrong answers the walk refuses: a sibling OVA's pack (Ichigo 100%) and the full Movie 10 for
// Detective Conan's recap special.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import bencode from 'bencode'
import { releaseIndexSearchRows, setReleaseIndexCandidateSource } from '../common/modules/seasonal/grab/releaseIndexSearch.js'
import { resolveReleaseToTarget } from '../common/modules/seasonal/grab/resolve.js'
import { manifestInspection, classifyDeliveryInspection } from '../common/modules/seasonal/grab/candidateInspection.js'
import { parseReleaseTitle, applyIndexerMetadata } from '../common/modules/anime/anitomyParse.js'
import { pickAcceptableRelease, hasAcceptableRelease } from '../common/modules/seasonal/grab/pick.js'
import { mergeByHash } from '../common/modules/seasonal/grab/mergeByHash.js'
import { DEFAULT_SEASONAL } from '../common/modules/seasonal/defaults.js'

const fixture = JSON.parse(fs.readFileSync(new URL('./release-index-search.fixture.json', import.meta.url), 'utf8'))
const leaf = (path) => String(path).split('/').at(-1)
const answers = Object.fromEntries(Object.entries(fixture.cases).map(([name, c]) => [c.target.anilistId, [c.answer]]))

// 1. Nothing connected: no rows (the app until the index API is hosted).
setReleaseIndexCandidateSource(null)
assert.deepEqual(releaseIndexSearchRows(fixture.cases.wakabaVol07.target), [])

// 2. Connected: one Nyaa row per answer with a Nyaa id, untrusted and unmeasured, never episode-addressed.
setReleaseIndexCandidateSource((target) => answers[target.anilistId] || [])
const [wakaba] = releaseIndexSearchRows(fixture.cases.wakabaVol07.target)
assert.equal(wakaba.infoHash, fixture.cases.wakabaVol07.answer.btih)
assert.equal(wakaba.title, '[SallySubs] Wakaba Girl - Vol.07 [BD 1080p FLAC]')
assert.equal(wakaba.host, 'nyaa')
assert.equal(wakaba.nyaaUrl, 'https://nyaa.si/view/816182')
assert.equal(wakaba.link, 'https://nyaa.si/download/816182.torrent')
assert.equal(wakaba.trusted, false)
assert.equal(wakaba.seeders, null)
assert.notEqual(wakaba.episodeAddressed, true)
// A release the index knows only off Nyaa (no id for the existence check or the link) gives no row (`[Beatrice-Raws] Asura`).
assert.equal(fixture.cases.asuraFilm.answer.nyaa, 0)
assert.deepEqual(releaseIndexSearchRows(fixture.cases.asuraFilm.target), [])
// Malformed answers and a failing source give nothing; a repeated hash one row.
setReleaseIndexCandidateSource(() => [{ btih: 'x', name: 'A', nyaa: 1 }, { btih: 'a'.repeat(40), name: '', nyaa: 1 }, { btih: 'b'.repeat(40), name: 'B', nyaa: 'n' },
  { btih: 'C'.repeat(40), name: 'C - 01', nyaa: 7 }, { btih: 'c'.repeat(40), name: 'C - 01', nyaa: 7 }])
assert.deepEqual(releaseIndexSearchRows({ anilistId: 1 }).map((row) => row.infoHash), ['c'.repeat(40)])
setReleaseIndexCandidateSource(() => { throw new Error('index down') })
assert.deepEqual(releaseIndexSearchRows({ anilistId: 1 }), [])
setReleaseIndexCandidateSource((target) => answers[target.anilistId] || [])

// 3. The walk decides each row on its own name and files.
async function walk (name) {
  const { target, manifest } = fixture.cases[name]
  const [item] = releaseIndexSearchRows(target)
  const parsed = applyIndexerMetadata(await parseReleaseTitle(item.title), item)
  const resolved = await resolveReleaseToTarget(parsed, target, { host: item.host, episodeAddressed: item.episodeAddressed, releaseTitle: item.title, pubDate: item.pubDate })
  if (!resolved.ok) return { resolved }
  const inspection = manifestInspection({ ...item, matchedEpisode: resolved.episode }, target, manifest, { matchedEpisode: resolved.episode })
  const verdict = classifyDeliveryInspection({ manifest, verification: inspection.verification,
    deliverySelectedFileIndexes: inspection.delivery.selectedFileIndexes, deliveryWholePackFallback: inspection.delivery.wholePackFallback })
  return { resolved, inspection, verdict, selected: inspection.delivery.selectedFileIndexes.map((index) => leaf(manifest.files[index].path)) }
}
for (const [name, file] of [['wakabaVol07', /Wakaba Girl - 14 \[BD/], ['kinnikuman', /Kinnikuman Scramble for The Throne 01/],
  ['bleachMemories', /Memories in the Rain OVA/]]) {
  const { resolved, inspection, verdict, selected } = await walk(name)
  assert.equal(resolved.ok, true, `${name}: ${resolved.reason}`)
  assert.equal(verdict, 'accepted', `${name}: ${JSON.stringify(inspection.verification.uncertainties)}`)
  assert.equal(selected.length, 1, name)
  assert.match(selected[0], file, name)
}
for (const name of ['guardIchigoSibling', 'guardConanMovieForRecap']) {
  const { resolved, verdict } = await walk(name)
  assert.ok(!resolved.ok || verdict === 'rejected', `${name}: ${verdict}`)
}
setReleaseIndexCandidateSource(null)

// 4. A lead (`idLead`: a row only the release index or the parent's AniDB id found) is taken after every row a host listed, and stays
// one only while no host lists the same torrent. Real pools of the full-9a17c728 run (untrusted-last fixture).
const pools = JSON.parse(fs.readFileSync(new URL('./untrusted-last.fixture.json', import.meta.url), 'utf8')).shows
const settings = { ...DEFAULT_SEASONAL, enabled: true, autoGrab: true, allowUntrustedDownloads: true, allowRemake: true, autoGrabSize: 'standard',
  groupPriority: 'equivalent', adult: 'hentai', usenet: { ...DEFAULT_SEASONAL.usenet, enabled: false } }
const pickFrom = (pool, target) => pickAcceptableRelease(structuredClone(pool), target, settings, { packSizeBySelectedFiles: true })
let reordered = 0
for (const { audit, target, pool } of pools) {
  const plain = await pickFrom(pool, target)
  if (!plain.ok) continue
  const asLead = pool.map((row) => row.infoHash === plain.item.infoHash ? { ...row, idLead: true } : row)
  const led = await pickFrom(asLead, target)
  assert.equal(led.ok, true, audit)
  // Another listed row wins wherever one is acceptable; with none, the lead is still taken.
  if (led.item.infoHash !== plain.item.infoHash) reordered++
  else assert.ok(led.item.idLead, `${audit}: the lead is taken only as the last tier`)
  const allLeads = await pickFrom(pool.map((row) => ({ ...row, idLead: true })), target)
  assert.equal(allLeads.ok, true, `${audit}: leads alone are still walked`)
  assert.equal(await hasAcceptableRelease(structuredClone(pool.map((row) => ({ ...row, idLead: true }))), target, settings, {}), false,
    `${audit}: a lead never ends discovery`)
}
assert.ok(reordered >= 1, 'a real pool where the lead copy of the pick yields to a listed row')
const lead = { title: 'Lead - 01', infoHash: 'e'.repeat(40), idLead: true, link: 'https://nyaa.si/download/9.torrent' }
const hostCopy = { title: '[Grp] Show - 01', infoHash: 'e'.repeat(40), link: 'https://feed.example/x.torrent', trusted: true }
// A host lists it: the host's row, untouched by the lead's copy (title, link), whichever arrived first.
assert.deepEqual(mergeByHash([hostCopy], [lead]), [hostCopy], 'a host lists it: no longer a lead')
assert.deepEqual(mergeByHash([lead], [hostCopy]), [hostCopy])
assert.equal(mergeByHash([lead], [{ ...lead, title: 'Lead - 01 v2' }])[0].idLead, true, 'two leads stay a lead')

// 5. Both passes' tracker receipts are recorded (profile v76): a listed pass that scraped and picked nothing keeps its receipts
// in the returned pick, before the lead pass's, so a replay can serve every scrape the two passes made.
const scrapeReceipt = (hashes, count) => {
  const at = new Date().toISOString()
  const endpoint = 'http://nyaa.tracker.wf:7777/scrape'
  const urlFor = (batch) => `${endpoint}?${batch.map((hash) => `info_hash=${hash.match(/../g).map((byte) => `%${byte.toUpperCase()}`).join('')}`).join('&')}`
  // One request per batch, cut as seederScrape.js `batchesFor` cuts them (a URL of at most 1300 characters).
  const batches = []
  for (const hash of hashes) {
    if (batches.length && urlFor([...batches.at(-1), hash]).length <= 1300) batches.at(-1).push(hash)
    else batches.push([hash])
  }
  const request = (batch) => {
    const body = bencode.encode({ files: Object.fromEntries(batch.map((hash) => [hash, { complete: count(hash) }])) })
    return { hashes: batch, url: urlFor(batch), startedAt: at, finishedAt: at, status: 'fetched', httpStatus: 200,
      bodyBase64: Buffer.from(body).toString('base64'), bodySha256: createHash('sha256').update(body).digest('hex'), reason: null }
  }
  return { version: 'seeder-scrape-v1', hashes, endpoint, budgetMs: 8000, startedAt: at, finishedAt: at, requests: batches.map(request) }
}
let bothPasses = 0
for (const { audit, target, pool } of pools) {
  const plain = await pickFrom(pool, target)
  if (!plain.ok || !/^[a-f0-9]{40}$/.test(String(plain.item.infoHash))) continue
  const lead = String(plain.item.infoHash).toLowerCase()
  // Every row unmeasured: the tracker finds the listed rows dead and the lead alive.
  const unmeasured = pool.map((row) => ({ ...row, seeders: null, ...(String(row.infoHash).toLowerCase() === lead ? { idLead: true } : {}) }))
  const asked = []
  const scrapeSeeders = async (hashes) => { asked.push(hashes); return scrapeReceipt(hashes, (hash) => hash === lead ? 5 : 0) }
  const picked = await pickAcceptableRelease(structuredClone(unmeasured), target, settings, { packSizeBySelectedFiles: true, scrapeSeeders })
  if (!picked.ok || String(picked.item.infoHash).toLowerCase() !== lead || asked.length < 2) continue
  bothPasses++
  assert.deepEqual(picked.pick.seederScrapes.map((receipt) => receipt.hashes), asked, `${audit}: every scrape of both passes, in order`)
  assert.ok(!asked[0].includes(lead) && asked.at(-1).includes(lead), `${audit}: the listed pass's receipts come first`)
}
assert.ok(bothPasses >= 1, 'a real pool whose listed pass scraped before the lead was taken')

console.log('release-index-search selftest: ok')
