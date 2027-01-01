// A Usenet post queued by hand from the search modal downloads from the link the app builds for its site (never a
// served row's own `nzbUrl` / `link`) and only the asked episode's files: the files the server proved for that post (the /rank pick,
// else the served answer, as AutoGrab takes them), else that episode's files read off the post's names. AutoGrab's enqueue reads
// the same link helper.
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module common/modules/seasonal/grab/nzbDelivery.selftest.mjs
import assert from 'node:assert/strict'
import { nzbDownloadUrl, servedNzbSelection, handQueueNzbSelection, servedNzbSpan } from './nzbDelivery.js'
import { nzbManifestFromXml, trimNzb, parseNzb, fileNameFromSubject } from './nzbManifest.js'
import { isEpisodeUnclear, nzbSelectionByEpisodes, nzbSelectionFor } from './nzbSelection.js'
import { rankedModalView } from './rankedModal.js'

const usenet = { enabled: true, clientUrl: 'http://127.0.0.1:8080', clientApiKey: 'k' }

// The link: a served post's site link, whatever the row carries; an extension's own row keeps its own.
{
  const post = { kind: 'nzb', nzb: { indexer: 'animetosho', id: '664474' }, nzbUrl: 'https://evil.example/x.nzb', link: 'https://evil.example/y.nzb', served: {} }
  assert.equal(nzbDownloadUrl(post, usenet), 'https://feed.animetosho.net/nzb/664474', 'a served post: the site link, never the row\'s own')
  assert.equal(nzbDownloadUrl({ ...post, nzb: { indexer: 'amenzb', id: 'p1' } }, usenet), '', 'ameNZB without the user\'s key: no link, never the row\'s')
  assert.equal(nzbDownloadUrl({ ...post, nzb: { indexer: 'amenzb', id: 'p1' } }, { ...usenet, amenzbApiKey: 'mine' }), 'https://amenzb.moe/api?t=get&id=p1')
  assert.equal(nzbDownloadUrl({ ...post, nzb: null }, usenet), '', 'a served row that names no post: nothing to download')
  assert.equal(nzbDownloadUrl({ kind: 'nzb', nzb: { indexer: 'amenzb.moe', id: 'x' }, nzbUrl: 'https://evil.example/z.nzb' }, usenet), '', 'a hostname names no post')
  assert.equal(nzbDownloadUrl({ kind: 'nzb', releaseIndex: true, nzbUrl: 'https://evil.example/z.nzb' }, usenet), '', 'an index row without its identity')
  assert.equal(nzbDownloadUrl({ kind: 'nzb', link: 'https://indexer.example/get/1.nzb' }, usenet), 'https://indexer.example/get/1.nzb', 'an installed extension\'s own row')
  assert.equal(nzbDownloadUrl({ kind: 'nzb' }, usenet), '')
}

// The served selection by leaf names.
assert.deepEqual(servedNzbSelection([{ index: 0, path: 'Show/[G] Show - 05.mkv' }, '[G] Show - 05.ass']), { files: ['[G] Show - 05.mkv', '[G] Show - 05.ass'], archive: false })
assert.equal(servedNzbSelection([{ index: 0, path: null }]), null, 'a file the server did not name: no selection')
assert.equal(servedNzbSelection([]), null)

// What a hand queue downloads of a post.
{
  const item = { kind: 'nzb', nzb: { indexer: 'animetosho', id: '777' }, served: {} }
  const media = { id: 1, format: 'TV', episodes: 12, title: { romaji: 'Show' } }
  const search = { media, episode: 5 }
  const pickOf = (nzb, files) => ({ btih: null, via: 'usenet', kind: 'nzb', nzb, nzbSelectedFiles: files })
  const answerOf = (nzb, files) => ({ delivered: { hash: null, via: 'usenet' }, usenet: { delivered: { nzb, nzbSelectedFiles: files } } })
  // The /rank pick of this post: its proven files, as rankedDeliveryFor hands them to enqueue.
  assert.deepEqual(handQueueNzbSelection({ item, episode: 5, search, pick: pickOf({ indexer: 'animetosho', id: '777' }, ['[G] Show - 05.mkv']) }),
    { files: ['[G] Show - 05.mkv'], archive: false })
  // Another post picked: the served answer of this post, as servedDeliveryFor hands it.
  const otherPick = pickOf({ indexer: 'animetosho', id: '1' }, ['other.mkv'])
  const thisAnswer = answerOf({ indexer: 'animetosho', id: '777' }, ['[G] Show - 05.mkv', '[G] Show - 05.ass'])
  assert.deepEqual(handQueueNzbSelection({ item, episode: 5, search, pick: otherPick, answer: thisAnswer }), { files: ['[G] Show - 05.mkv', '[G] Show - 05.ass'], archive: false })
  // A torrent pick, a torrent answer: not this post's files.
  const torrentPick = { btih: 'a'.repeat(40), via: 'shiro', kind: 'torrent', selectedFiles: [{ index: 0, path: 'x.mkv' }] }
  const torrentAnswer = { delivered: { hash: 'a'.repeat(40), via: 'torrent' }, selectedFiles: [{ index: 0, path: 'x.mkv' }] }
  assert.deepEqual(handQueueNzbSelection({ item, episode: 5, search, pick: torrentPick, answer: torrentAnswer }), { episodes: [5] })
  // Nothing proven for it: the asked episode by name, with the hand stage's hints.
  assert.deepEqual(handQueueNzbSelection({ item, episode: 5, search }), { episodes: [5] })
  assert.deepEqual(handQueueNzbSelection({ item, episode: 2, search: { media: { ...media, format: 'OVA', episodes: 2 }, episode: 2 } }), { episodes: [2], extrasTarget: true, extrasKind: 'ova' })
  assert.deepEqual(handQueueNzbSelection({ item, episode: 3, search: { media: { ...media, title: { romaji: 'Show Season 2' } }, episode: 3 } }), { episodes: [3], seasonHint: 2 })
  assert.deepEqual(handQueueNzbSelection({ item, episode: 0, search }), { episodes: [0] }, 'episode 0 is an episode')
  // A film is told apart from episodes: of it the largest video is the film (nzbSelection.js `isEpisodeUnclear`).
  assert.deepEqual([1, 3].map((episodes) => handQueueNzbSelection({ item, episode: 1, search: { media: { ...media, format: 'MOVIE', episodes }, episode: 1 } }).isFilm), [true, undefined])
  assert.equal(handQueueNzbSelection({ item, episode: undefined, search }), null, 'no episode asked: the whole post')
  assert.equal(handQueueNzbSelection({ item, episode: null, search }), null)
}

// The main process: the asked episode's files of a post that holds several (nzbManifest.js `nzbSelectionByEpisodes`).
{
  const seg = (id) => `<segments><segment bytes="1000" number="1">${id}@x</segment></segments>`
  const file = (name, id) => `<file poster="p" date="1" subject="[1/9] - &quot;${name}&quot; yEnc (1/1) 1000"><groups><group>a.b</group></groups>${seg(id)}</file>`
  const names = ['[G] Show - 01 [1080p].mkv', '[G] Show - 02 [1080p].mkv', '[G] Show - 03 [1080p].mkv', '[G] Show - 02 [1080p].mkv.par2', '[G] Show - 02 [1080p].mkv.vol00+01.par2',
    '[G] Show - 01 [1080p].mkv.par2', 'Fonts.zip']
  const xml = `<?xml version="1.0"?><nzb><head><meta type="title">[G] Show (01-03) [1080p]</meta></head>${names.map((n, i) => file(n, `m${i}`)).join('')}</nzb>`
  const manifest = nzbManifestFromXml(xml)
  const keep = nzbSelectionByEpisodes(manifest, { episodes: [2] })
  const keptNames = parseNzb(trimNzb(xml, keep)).map((f) => fileNameFromSubject(f.subject))
  assert.deepEqual(keptNames, ['[G] Show - 02 [1080p].mkv', '[G] Show - 02 [1080p].mkv.par2', '[G] Show - 02 [1080p].mkv.vol00+01.par2'],
    'episode 2 and its repair set; never episodes 1 and 3, never the archive beside them')
  // What is handed to the download program is the episode and what belongs to it (security audit 2026-11-11, row 7): a proven
  // episode's post that also carries an archive, a text file, a program hidden behind a forbidden character and another episode.
  {
    const posted = ['[G] Show - 05.mkv', '[G] Show - 05.ass', '[G] Show - 05.eng.srt', '[G] Show - 06.mkv', '[G] Show - 06.ass', 'Extras.rar', 'info.nfo', '[G] Show - 05.mkv.ex:e',
      '[G] Show - 05.mkv.par2', '[G] Show - 05.mkv.vol00+02.par2', '[G] Show - 06.mkv.par2', 'Extras.rar.par2']
    const post = `<nzb><head><meta type="title">[G] Show (05-06)</meta></head>${posted.map((n, i) => file(n, `p${i}`)).join('')}</nzb>`
    const handed = (selection) => { const { keep, refused } = nzbSelectionFor(nzbManifestFromXml(post), selection); return refused ? 'refused' : parseNzb(trimNzb(post, keep)).map((f) => fileNameFromSubject(f.subject)) }
    assert.deepEqual(handed({ files: ['[G] Show - 05.mkv'], archive: false }), ['[G] Show - 05.mkv', '[G] Show - 05.ass', '[G] Show - 05.eng.srt', '[G] Show - 05.mkv.par2', '[G] Show - 05.mkv.vol00+02.par2'],
      "the proven episode, its two subtitle files and its own repair set: no archive, no text file, no hidden program, nothing of episode 6")
    assert.deepEqual(handed({ episodes: [6] }), ['[G] Show - 06.mkv', '[G] Show - 06.ass', '[G] Show - 06.mkv.par2'], 'a hand queue by episode is narrowed the same way')
    // One repair set over the whole post: handed over only when nothing of the post is left out (else the download program
    // would rebuild the left-out files from it).
    const whole = (names) => `<nzb><head><meta type="title">[G] Show - 07</meta></head>${names.map((n, i) => file(n, `w${i}`)).join('')}</nzb>`
    const set = ['[G] Show - 07.par2', '[G] Show - 07.vol00+04.par2']
    const clean = whole(['[G] Show - 07.mkv', '[G] Show - 07.ass', ...set])
    const cleanKeep = nzbSelectionFor(nzbManifestFromXml(clean), { files: ['[G] Show - 07.mkv'], archive: false }).keep
    assert.deepEqual(parseNzb(trimNzb(clean, cleanKeep)).map((f) => fileNameFromSubject(f.subject)), ['[G] Show - 07.mkv', '[G] Show - 07.ass', ...set], 'nothing left out: the repair set comes')
    const padded = whole(['[G] Show - 07.mkv', '[G] Show - 07.ass', 'setup.exe', ...set])
    const paddedKeep = nzbSelectionFor(nzbManifestFromXml(padded), { files: ['[G] Show - 07.mkv'], archive: false }).keep
    assert.deepEqual(parseNzb(trimNzb(padded, paddedKeep)).map((f) => fileNameFromSubject(f.subject)), ['[G] Show - 07.mkv', '[G] Show - 07.ass'], 'a program left out: the set that could rebuild it stays out too')
  }
  assert.equal(nzbSelectionByEpisodes(manifest, { episodes: [7] }), null, 'no file states the episode: no opinion, the whole post')
  const unnamed = nzbManifestFromXml(`<nzb>${file('abc123.mkv', 'u1')}${file('def456.mkv', 'u2')}</nzb>`)
  assert.equal(nzbSelectionByEpisodes(unnamed, { episodes: [2] }), null, 'names that state no episode: the whole post')
  const archive = nzbManifestFromXml(`<nzb>${file('[G] Show - 02.part1.rar', 'r1')}${file('[G] Show - 02.part2.rar', 'r2')}</nzb>`)
  assert.equal(nzbSelectionByEpisodes(archive, { episodes: [2] }), null, 'an archive-only post: its names are inside the archive')
  // A film is asked for as episode 1, which is also the number of an extra beside it. Numbered films and parts go by their number.
  const filmOf = (files, episodes = [1], more = { isFilm: true }) => {
    const post = nzbManifestFromXml(`<nzb>${files.map(([name, bytes], i) => file(name, `f${i}`).replace('yEnc (1/1) 1000', `yEnc (1/1) ${bytes}`).replace('bytes="1000"', `bytes="${bytes}"`)).join('')}</nzb>`)
    const { keep } = nzbSelectionFor(post, { episodes, ...more })
    return keep && keep.map((index) => files[index][0])
  }
  for (const extra of ['Interview 1.mkv', 'Your Name - Bonus - 01.mkv', '[G] Your Name - Interview 01 (BD 1080p).mkv']) {
    for (const film of ['Your.Name.2016.1080p.mkv', '[G] Your Name (BD 1080p).mkv']) {
      assert.deepEqual(filmOf([[extra, 1000], [film, 9000], ['Interview 2.mkv', 1000]]), [film], extra)
      assert.deepEqual(filmOf([[extra, 1000], [film, 9000]], [1], { isFilm: true, automatic: true }), [film], extra)
    }
  }
  assert.deepEqual(filmOf([['Film - 01.mkv', 1000], ['Film - 02.mkv', 9000]]), ['Film - 01.mkv'])
  assert.deepEqual(filmOf([['Film Movie 1 - Dawn.mkv', 1000], ['Film Movie 2 - Dusk.mkv', 9000]]), ['Film Movie 1 - Dawn.mkv'])
  assert.deepEqual(filmOf([['Film - 01.mkv', 5000], ['Film - 02.mkv', 5000]]), ['Film - 01.mkv'])
  assert.deepEqual(filmOf([['Interview 1.mkv', 1000], ['Show.mkv', 9000]], [1], {}), ['Interview 1.mkv'], 'an episode is never told by size')
  // Of several films in a post the one asked for, and a post where no name tells is unclear.
  const collection = [['Kimi no Na wa (2016).mkv', 9000], ['Kotonoha no Niwa (2013).mkv', 3000]]
  assert.deepEqual(filmOf(collection, [1], { isFilm: true, filmTitles: ['Kotonoha no Niwa'] }), ['Kotonoha no Niwa (2013).mkv'])
  const posted = nzbManifestFromXml(`<nzb>${collection.map(([name, bytes], i) => file(name, `c${i}`).replace('bytes="1000"', `bytes="${bytes}"`)).join('')}</nzb>`)
  assert.deepEqual([['Kotonoha no Niwa'], ['Garden of Words']].map((filmTitles) => isEpisodeUnclear(posted, { episodes: [1], isFilm: true, filmTitles })), [false, true])
  // What each IPC handler reads (`nzbSelectionFor`): none, the asked episode, the proven names (a post that lost them is refused).
  assert.deepEqual(nzbSelectionFor(manifest, null), { keep: null, refused: false })
  assert.deepEqual(nzbSelectionFor(manifest, { episodes: [2] }), { keep, refused: false })
  assert.deepEqual(nzbSelectionFor(manifest, { episodes: [9] }), { keep: null, refused: false })
  assert.deepEqual(nzbSelectionFor(manifest, { files: ['[G] Show - 03 [1080p].mkv'], archive: false }).refused, false)
  assert.deepEqual(nzbSelectionFor(manifest, { files: ['[G] Show - 09 [1080p].mkv'], archive: false }), { keep: null, refused: true })
}

// What a proven Usenet file holds (5.28): the server's `joined` on the one proven video, read as the torrent path reads it.
{
  const joined = { lo: 2, hi: 2, episode: 2, place: 2, episodes: 5 }
  const video = { index: 0, path: '[G] Saiki - 02 [1080p].mkv', joined }
  assert.deepEqual(servedNzbSpan([video], 7), { first: 6, last: 10 }, 'episode 7 at place 2 of 5: episodes 6 to 10')
  assert.deepEqual(servedNzbSpan([video, { index: 1, path: '[G] Saiki - 02 [1080p].ass' }], 7), { first: 6, last: 10 }, 'a subtitle beside it changes nothing')
  assert.equal(servedNzbSpan([{ index: 0, path: '[G] Show - 05 [1080p].mkv' }], 5), null, 'no note: one episode, as before')
  assert.equal(servedNzbSpan([video, { index: 2, path: '[G] Saiki - 03 [1080p].mkv', joined }], 7), null, 'two proven videos: no span')
  assert.equal(servedNzbSpan(['[G] Saiki - 02 [1080p].mkv'], 7), null, 'names only: nothing is known of what it holds')
  assert.equal(servedNzbSpan([{ ...video, joined: { place: 1, episodes: 1 } }], 7), null, 'a file of one episode has no span')
  assert.equal(servedNzbSpan([{ ...video, joined: { place: 6, episodes: 5 } }], 7), null, 'a place outside the file: no span')
  assert.equal(servedNzbSpan(null, 7), null)
  assert.equal(servedNzbSpan([video], null), null, 'no asked episode: no span')
}

// The modal keeps the server's pick beside its list (read by the hand queue only).
{
  const pick = { btih: null, via: 'usenet', kind: 'nzb', nzb: { indexer: 'animetosho', id: '777' }, nzbSelectedFiles: ['a.mkv'] }
  assert.deepEqual(rankedModalView({ pick, sections: {} }).pick, pick)
  assert.equal(rankedModalView({ sections: {} }).pick, null)
}

console.log('nzbDelivery selftest: ok')
