/**
 * End-to-end selftest for the Shiro-native Syncplay playback pipeline:
 * 1. LocalDiskFile + LocalFileServer: HTTP 200, 206 Range & RFC 9110 suffix range (`bytes=-N`),
 *    416 on invalid range (`bytes=-`), Host/Origin/token guards, sibling subtitle discovery.
 * 2. libraryFs video allowlist: registered roots (including Windows case & drive root) vs picked video files vs disallowed paths.
 * 3. episodeMatch: exact match, fuzzy match, season mismatch rejection (`Oshi no Ko` vs `S2`, `S01E01` vs `S02E01`),
 *    bidirectional token coverage, episode mismatch rejection.
 * 4. syncGuard: slow remote seek (>400ms) never echoes back, <0.5s gap doesn't re-seek, audio-track nudge & scrubbing suppressed.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'

import { LocalDiskFile, LocalFileServer, findSiblingSubtitles, listSiblingSubtitles, videoMimeType } from '../../../client/lib/localFileServer.js'
import { isAllowedVideoPath, isAllowedVideoPathReal, registerPickedVideoFile, addLibraryRoots } from '../../../electron/src/main/libraryFs.js'
import {
  collectLocalEpisodes,
  findBestLocalMatch,
  scoreFilenameMatch,
  fileBaseName,
  isSameEpisodeFile,
  evaluatePeerMismatch,
  decideNextPlaylistStep,
  decideMetadataSync
} from './episodeMatch.js'
import { passwordForServer } from './presets.js'
import { createSyncGuard, EXPLICIT_REMOTE_SEEK_DELTA_SEC, computeDriftRateNudge } from './syncGuard.js'

const tempDir = mkdtempSync(join(tmpdir(), 'shiro-syncplay-pipe-'))
try {
  // --- 1. LocalDiskFile + LocalFileServer ---
  const payload = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ')
  const mkvPath = join(tempDir, '[SubsPlease] Frieren - 01 (1080p).mkv')
  const assPath = join(tempDir, '[SubsPlease] Frieren - 01 (1080p).en.ass')
  const unrelatedSub = join(tempDir, 'OtherShow - 01.srt')
  const txtPath = join(tempDir, 'secret.txt')
  writeFileSync(mkvPath, payload)
  writeFileSync(assPath, '[Script Info]\nTitle: Test\n')
  writeFileSync(unrelatedSub, '1\n00:00:01,000 --> 00:00:02,000\nHi\n')
  writeFileSync(txtPath, 'not a video')

  assert.equal(videoMimeType(mkvPath), 'video/x-matroska')
  assert.equal(videoMimeType('episode.mp4'), 'video/mp4')

  const diskFile = new LocalDiskFile({ path: mkvPath, size: payload.length })

  // Symbol.asyncIterator
  const chunks = []
  for await (const c of diskFile[Symbol.asyncIterator]({ start: 10, end: 19 })) {
    chunks.push(Buffer.from(c))
  }
  assert.equal(Buffer.concat(chunks).toString('utf8'), 'abcdefghij')

  const server = new LocalFileServer()
  try {
    const url = await server.expose(diskFile)
    assert.ok(url.startsWith('http://127.0.0.1:'), `loopback url: ${url}`)

    // Full GET
    const resFull = await fetch(url, { headers: { Origin: 'http://localhost:5000' } })
    assert.equal(resFull.status, 200)
    assert.equal(resFull.headers.get('content-type'), 'video/x-matroska')
    assert.equal(resFull.headers.get('accept-ranges'), 'bytes')
    assert.equal(resFull.headers.get('access-control-allow-origin'), 'http://localhost:5000')
    assert.equal(Buffer.from(await resFull.arrayBuffer()).toString('utf8'), payload.toString('utf8'))

    // Standard byte range (206)
    const resRange = await fetch(url, { headers: { Range: 'bytes=10-19' } })
    assert.equal(resRange.status, 206)
    assert.equal(resRange.headers.get('content-range'), `bytes 10-19/${payload.length}`)
    assert.equal(resRange.headers.get('content-length'), '10')
    assert.equal(Buffer.from(await resRange.arrayBuffer()).toString('utf8'), 'abcdefghij')

    // RFC 9110 suffix range (`bytes=-10`: last 10 bytes)
    const resSuffix = await fetch(url, { headers: { Range: 'bytes=-10' } })
    assert.equal(resSuffix.status, 206)
    assert.equal(resSuffix.headers.get('content-range'), `bytes ${payload.length - 10}-${payload.length - 1}/${payload.length}`)
    assert.equal(Buffer.from(await resSuffix.arrayBuffer()).toString('utf8'), 'QRSTUVWXYZ')

    // Empty range `bytes=-` must return 416
    const resEmptyRange = await fetch(url, { headers: { Range: 'bytes=-' } })
    assert.equal(resEmptyRange.status, 416)

    // Disallowed Origin gets no ACAO header
    const resEvilOrigin = await fetch(url, { headers: { Origin: 'https://evil.example' } })
    assert.equal(resEvilOrigin.headers.get('access-control-allow-origin'), null)

    // Invalid token returns 404
    const badUrl = url.replace(/\/local\/[^/]+\//, '/local/bad-token/')
    assert.equal((await fetch(badUrl)).status, 404)

    // Season 1 unspecified matches S01E05 (still rejects S02)
    assert.ok(
      scoreFilenameMatch('Frieren - 05.mkv', { name: 'Frieren S01E05.mkv', episode: 5 }) >= 65,
      'unspecified season should match explicit S01'
    )

    // Clearing invalidates previous token
    server.clear()
    assert.equal((await fetch(url)).status, 404)
  } finally {
    server.close()
  }

  // Sibling subtitle discovery
  // What a download brings for an episode is what the player is given from the disk: by name, by number, in a subtitles folder; never
  // another episode's, nor another show's of the same number.
  {
    const folder = mkdtempSync(join(tmpdir(), 'shiro-subs-'))
    const put = (...names) => { for (const name of names) { mkdirSync(dirname(join(folder, name)), { recursive: true }); writeFileSync(join(folder, name), 'x') } }
    const subsOf = async (video) => (await listSiblingSubtitles(join(folder, video))).map((sub) => relative(folder, sub.path).replace(/\\/g, '/'))
    put('[G] Show - 1 [1080p].mkv', '[G] Show - 10 [1080p].mkv', '[G] Show - 1 [1080p].eng.ass', 'Subs/Show - 1.srt', 'Subs/Show - 10.srt', 'Subs/[G] Show - 1 [1080p]/2_English.srt', 'Subs/[G] Show - 10 [1080p]/2_English.srt', 'Unrelated - 1.srt', 'Movie.mkv', 'Movie 2.mkv', 'Movie.ass', 'Movie 2.ass')
    assert.deepEqual(await subsOf('[G] Show - 1 [1080p].mkv'), ['[G] Show - 1 [1080p].eng.ass', 'Subs/[G] Show - 1 [1080p]/2_English.srt', 'Subs/Show - 1.srt'])
    assert.deepEqual(await subsOf('[G] Show - 10 [1080p].mkv'), ['Subs/[G] Show - 10 [1080p]/2_English.srt', 'Subs/Show - 10.srt'])
    assert.deepEqual(await subsOf('Movie.mkv'), ['Movie.ass'])
    rmSync(folder, { recursive: true, force: true })
  }
  const subs = await findSiblingSubtitles(mkvPath)
  assert.equal(subs.length, 1)
  assert.equal(subs[0].name, '[SubsPlease] Frieren - 01 (1080p).en.ass')

  // --- 2. libraryFs video allowlist ---
  assert.equal(isAllowedVideoPath(mkvPath), false, 'unregistered file must be denied before pick')
  assert.equal(isAllowedVideoPath(txtPath), false, 'non-video extension must always be denied')
  assert.equal(registerPickedVideoFile(txtPath), '', 'non-video extension cannot be registered as picked video')
  assert.ok(registerPickedVideoFile(mkvPath), 'picked video file registers cleanly')
  assert.equal(isAllowedVideoPath(mkvPath), true, 'picked video file is allowed')
  if (process.platform === 'win32') {
    assert.equal(isAllowedVideoPath(mkvPath.toLowerCase()), true, 'Windows path comparison must be case-insensitive')
  }

  const libSubdir = mkdtempSync(join(tmpdir(), 'shiro-syncplay-root-'))
  try {
    const libVid = join(libSubdir, 'Dungeon Meshi - 05.mkv')
    writeFileSync(libVid, 'video')
    assert.equal(isAllowedVideoPath(libVid), false)
    addLibraryRoots([libSubdir])
    assert.equal(isAllowedVideoPath(libVid), true, 'video inside registered library root is allowed')
    // Missing file inside an allowed Library root reports notFound: true; outside roots never leaks notFound
    const missingInside = await isAllowedVideoPathReal(join(libSubdir, 'deleted-episode.mkv'))
    assert.equal(missingInside.allowed, false)
    assert.equal(missingInside.notFound, true)
    const missingOutside = await isAllowedVideoPathReal(join(tmpdir(), 'definitely-not-allowed-99999.mkv'))
    assert.equal(missingOutside.allowed, false)
    assert.equal(missingOutside.notFound, undefined)
  } finally {
    rmSync(libSubdir, { recursive: true, force: true })
  }

  // --- 3. episodeMatch (including season mismatch rejection & bidirectional coverage) ---
  const catalog = collectLocalEpisodes({
    diskMap: {
      'D:\\Anime\\[SubsPlease] Frieren - 01 (1080p) [ABCD1234].mkv': { mediaId: 101, episode: 1, size: 1200, mtime: 500 },
      'D:\\Anime\\[SubsPlease] Frieren - 02 (1080p) [EEEE5678].mkv': { mediaId: 101, episode: 2, size: 1300, mtime: 600 },
      'D:\\Anime\\[SubsPlease] Oshi no Ko S2 - 05 (1080p).mkv': { mediaId: 202, episode: 5, size: 1400, mtime: 700 },
      'D:\\Anime\\Show.S02E01.1080p.mkv': { mediaId: 303, episode: 1, size: 1500, mtime: 800 }
    },
    completedTorrents: [
      { infoHash: 'aaa111', name: '[Erai-raws] Dandadan - 04 [1080p].mkv', size: 900, addedAt: 400 }
    ],
    mediaCache: {
      101: { title: { userPreferred: 'Frieren: Beyond Journey\'s End' } }
    }
  })

  assert.equal(catalog.length, 5)
  assert.equal(fileBaseName('D:\\Anime\\Show - 01.mkv'), 'Show - 01.mkv')

  // Exact match
  const exact = findBestLocalMatch('[SubsPlease] Frieren - 01 (1080p) [ABCD1234].mkv', catalog, 1200)
  assert.equal(exact?.score, 100)
  assert.equal(exact?.candidate.episode, 1)

  // Fuzzy match (different release group, same episode)
  const fuzzy = findBestLocalMatch('[Erai-raws] Frieren - 01 [1080p][HEVC].mkv', catalog)
  assert.ok(fuzzy && fuzzy.score >= 65, `expected fuzzy match, got ${JSON.stringify(fuzzy)}`)
  assert.equal(fuzzy.candidate.episode, 1)

  // Season mismatch MUST NOT match ("Oshi no Ko - 05" vs "Oshi no Ko S2 - 05" and "S01E01" vs "S02E01")
  assert.equal(
    scoreFilenameMatch('[SubsPlease] Oshi no Ko - 05 (1080p).mkv', { name: '[SubsPlease] Oshi no Ko S2 - 05 (1080p).mkv', episode: 5 }),
    0,
    'season 1 / unspecified must not match S2'
  )
  assert.equal(
    findBestLocalMatch('[SubsPlease] Oshi no Ko - 05 (1080p).mkv', catalog),
    null,
    'findBestLocalMatch must reject wrong season'
  )
  assert.equal(
    scoreFilenameMatch('Show.S01E01.1080p.mkv', { name: 'Show.S02E01.1080p.mkv', episode: 1 }),
    0,
    'S01E01 must not match S02E01'
  )

  // Episode mismatch must NOT match
  assert.equal(scoreFilenameMatch('[SubsPlease] Frieren - 03 (1080p).mkv', catalog[0]), 0)
  assert.equal(findBestLocalMatch('[SubsPlease] Frieren - 03 (1080p).mkv', catalog), null)

  // Torrent catalog match (single and batch per-episode rows)
  const torrentMatch = findBestLocalMatch('[SubsPlease] Dandadan - 04 (1080p).mkv', catalog)
  assert.equal(torrentMatch?.candidate.source, 'torrent')
  assert.equal(torrentMatch?.candidate.infoHash, 'aaa111')

  const batchCatalog = collectLocalEpisodes({
    completedTorrents: [
      {
        infoHash: 'bbb222',
        name: 'Frieren 01-28 Batch',
        addedAt: 500,
        episodes: [
          { name: '[SubsPlease] Frieren - 01 (1080p).mkv', episode: 1, length: 1200, fileHash: 'fh1', done: true },
          { name: '[SubsPlease] Frieren - 28 (1080p).mkv', episode: 28, length: 1250, fileHash: 'fh28', done: true }
        ]
      }
    ]
  })
  const batchMatch = findBestLocalMatch('[SubsPlease] Frieren - 28 (1080p).mkv', batchCatalog)
  assert.equal(batchMatch?.candidate.fileHash, 'fh28', 'batch torrent smart-match must pick exact episode fileHash')

  // Movies / OVAs with no episode number still match cleanly above threshold
  assert.ok(
    scoreFilenameMatch('[SubsPlease] Spirited Away (1080p).mkv', { name: '[Erai-raws] Spirited Away [BD 1080p].mkv' }) >= 65,
    'episodeless movie/OVA releases should match cleanly'
  )

  // collectLocalEpisodes must NOT coerce episode: null or '' to 0 (keeps movies and unparsed episodes matchable!)
  const nullEpCatalog = collectLocalEpisodes({
    diskMap: {
      'D:\\Anime\\Spirited Away (1080p).mkv': { mediaId: 901, episode: null, size: 5000, mtime: 900 },
      'D:\\Anime\\[SubsPlease] Show - 05 (1080p).mkv': { mediaId: 902, episode: '', size: 1500, mtime: 800 }
    }
  })
  assert.equal(nullEpCatalog.find((c) => c.name.includes('Spirited Away')).episode, null, 'movie episode:null must stay null')
  assert.equal(nullEpCatalog.find((c) => c.name.includes('Show - 05')).episode, null, 'empty episode string must stay null')
  assert.ok(
    findBestLocalMatch('[Erai-raws] Spirited Away [BD 1080p].mkv', nullEpCatalog),
    'movie with episode:null in Library must smart-match peer release'
  )
  assert.ok(
    findBestLocalMatch('[Erai-raws] Show - 05 [1080p].mkv', nullEpCatalog),
    'numbered episode with empty meta.episode must smart-match via filename'
  )

  // Versioned episodes (`01v2` vs `01`) match cleanly and reject `02`
  assert.equal(
    isSameEpisodeFile('[SubsPlease] Frieren - 01v2 (1080p).mkv', '[Erai-raws] Frieren - 01 [1080p].mkv'),
    true,
    'versioned episode 01v2 should match 01'
  )
  assert.equal(
    isSameEpisodeFile('[SubsPlease] Frieren - 01v2 (1080p).mkv', '[SubsPlease] Frieren - 02 (1080p).mkv'),
    false,
    'versioned episode 01v2 must not match 02'
  )

  // An episode, season or count written in square brackets counts as much as one outside them.
  const vcb = (bracket, title = 'Sousou no Frieren') => `[VCB-Studio] ${title} ${bracket}[Ma10p_1080p][x265_flac].mkv`
  const shelf = collectLocalEpisodes({ diskMap: { [`D:\\Anime\\${vcb('[05]')}`]: { episode: 5 } } })
  assert.equal(findBestLocalMatch(vcb('[06]'), shelf), null, 'episode 6 is not opened as episode 5')
  assert.ok(findBestLocalMatch('[SubsPlease] Sousou no Frieren - 05 (1080p).mkv', shelf), 'the same episode of another group is found')
  assert.equal(evaluatePeerMismatch({ user: { name: 'p', file: vcb('[06]'), duration: 1420 }, ownFile: vcb('[05]'), ownDuration: 1420 }).text, 'Different episode')
  for (const [a, b] of [
    [vcb('[05]', 'Mob Psycho 100'), vcb('[06]', 'Mob Psycho 100')],
    [vcb('[05]', '86'), vcb('[06]', '86')],
    [vcb('[00]'), vcb('[01]')],
    [vcb('[1071]', 'One Piece'), vcb('[1072]', 'One Piece')],
    [vcb('[05]'), vcb('[05.5]')],
    [vcb('[11]'), vcb('[12 END]')],
    [vcb('[01][02]'), vcb('[03][04]')],
    [vcb('[01-02]'), vcb('[03-04]')],
    [vcb('[05]'), vcb('[S2][05]')],
    ['[A] Show - 06.5 (1080p).mkv', '[B] Show - 05 (1080p).mkv'],
    ['[A] Show - 06.5 (1080p).mkv', '[B] Show - 06 (1080p).mkv'],
    ['[A] Show - 6.5 (1080p).mkv', '[B] Show - 5 (1080p).mkv'],
    ['Show.S01E06.5.1080p.mkv', 'Show.S01E06.1080p.mkv'],
    ['Show - 05 - 1080p WEB H.264.mkv', 'Show - 06 - 1080p WEB H.264.mkv'],
    ['Show - 05 1080p AAC2.0.mkv', 'Show - 06 1080p AAC2.0.mkv']
  ]) assert.equal(isSameEpisodeFile(a, b), false, `${a} is not ${b}`)
  for (const [a, b] of [
    [vcb('[05]'), vcb('[05v2]')],
    [vcb('[05]', 'Mob Psycho 100'), 'Mob Psycho 100 - 05 [720p].mkv'],
    [vcb('[S2][05]'), 'Sousou no Frieren S02E05.mkv'],
    ['[A] Show - 05 [1080p].mkv', '[B] Show - 05 [720p].mkv'],
    ['[A] Spirited Away [BD 1080p].mkv', '[B] Spirited Away [720].mkv'],
    ['[A] Show 05 [1080].mkv', '[B] Show 05 [ABCD1234].mkv'],
    ['[A] Show - 06.5 (1080p).mkv', 'Show.S01E06.5.1080p.mkv'],
    ['[A] 2.5 Jigen no Ririsa - 05 (1080p).mkv', '2.5.Jigen.no.Ririsa.S01E05.1080p.mkv'],
    ['Show - 05 - 1080p WEB H.264.mkv', '[B] Show - 05 [1080p].mkv'],
    ['Show.05.5.1.mkv', '[B] Show - 05 [1080p].mkv']
  ]) assert.equal(isSameEpisodeFile(a, b), true, `${a} is ${b}`)
  // The Library knows whole episodes only: a file named 06.5 that it counts as 6 is not episode 6.
  assert.equal(scoreFilenameMatch('[A] Show - 06 (1080p).mkv', { name: '[B] Show - 06.5 (1080p).mkv', episode: 6 }), 0)
  // The name is the same and so is the episode it states: the Library may count it as another season's.
  assert.equal(scoreFilenameMatch('[A] Show - 28 [1080p].mkv', { name: '[B] Show - 28 [720p].mkv', episode: 4 }), 90)

  // The password field: what is typed stays while the server is the same one, and never goes along to another.
  const saved = { 'example.com:8999': 'kept' }
  const typing = { server: 'syncplay.pl:8997', password: 'typed' }
  assert.equal(passwordForServer('syncplay.pl', saved, typing).password, 'typed', 'leaving the server field keeps it')
  assert.equal(passwordForServer('example.com:8999', saved, typing).password, 'kept')
  assert.equal(passwordForServer('other.example:8997', saved, typing).password, '')

  // Bare-named Library files (e.g. `01.mkv`) fall back to AniList title tokens, and Episode 0 is supported
  assert.ok(
    scoreFilenameMatch('[SubsPlease] Frieren - 01 (1080p).mkv', { name: '01.mkv', title: 'Frieren', episode: 1 }) >= 65,
    'bare-named Library file with AniList title should match peer release'
  )
  assert.ok(
    scoreFilenameMatch('[SubsPlease] Oshi no Ko - 00 (1080p).mkv', { name: '00.mkv', title: 'Oshi no Ko', episode: 0 }) >= 65,
    'episode 0 metadata should match cleanly'
  )
  // Versioned season+episode (`S02E05v2`) must stay Season 2 and reject Season 1
  assert.equal(
    isSameEpisodeFile('Show.S02E05v2.1080p.mkv', 'Show.S02E05.1080p.mkv'),
    true,
    'S02E05v2 should match S02E05'
  )
  assert.equal(
    isSameEpisodeFile('Show.S02E05v2.1080p.mkv', 'Show.S01E05.1080p.mkv'),
    false,
    'S02E05v2 must not match S01E05'
  )
  // Roman numeral sequels and subtitle-named sequels must NOT match Season 1
  assert.equal(
    scoreFilenameMatch('Mob Psycho 100 III - 05.mkv', { name: 'Mob Psycho 100 - 05.mkv' }),
    0,
    'Roman numeral season III must not match season 1'
  )
  assert.equal(
    scoreFilenameMatch('Kaguya-sama wa Kokurasetai - 05.mkv', { name: 'Kaguya-sama wa Kokurasetai Ultra Romantic - 05.mkv' }),
    0,
    'subtitle-named sequel must not match season 1'
  )
  // Punctuation differences (`!`, `.`) must still match cleanly
  assert.ok(
    scoreFilenameMatch('[SubsPlease] Bocchi the Rock! - 05 (1080p).mkv', { name: 'Bocchi.the.Rock.S01E05.1080p.mkv' }) >= 80,
    'punctuation differences should still score >= 80'
  )

  // --- 3b. End-of-episode -> next-episode & shared-playlist sync decisions ---
  // Same 23:40 (1420s) duration across Ep 1 and Ep 2 MUST flag "Different episode" (never quiet "Different release")
  const mmDiffEp = evaluatePeerMismatch({
    user: { name: 'Alice', file: '[SubsPlease] Frieren - 02 (1080p).mkv', duration: 1420, size: 1_000_000 },
    selfUsername: 'Bob',
    ownFile: '[SubsPlease] Frieren - 01 (1080p).mkv',
    ownDuration: 1420,
    ownSize: 1_000_000
  })
  assert.equal(mmDiffEp.warn, true)
  assert.equal(mmDiffEp.text, 'Different episode')

  const mmDiffRel = evaluatePeerMismatch({
    user: { name: 'Alice', file: '[Erai-raws] Frieren - 01 [1080p].mkv', duration: 1420, size: 950_000 },
    selfUsername: 'Bob',
    ownFile: '[SubsPlease] Frieren - 01 (1080p).mkv',
    ownDuration: 1420,
    ownSize: 1_000_000
  })
  assert.equal(mmDiffRel.warn, false)
  assert.equal(mmDiffRel.text, 'Different release')

  // Viewer A finishes Ep 1 (paused at 23:39 or 22:00 ED) and opens Ep 2 (same 1420s length) while Peer B still has Ep 1:
  // Ep 2 must open at 0:00 paused and reset the room, NOT jump to 23:39 or 22:00!
  const ep2AfterEnd = decideMetadataSync({
    currentName: '[SubsPlease] Frieren - 02 (1080p).mkv',
    prevEpisode: '[SubsPlease] Frieren - 01 (1080p).mkv',
    duration: 1420,
    playstate: { paused: true, position: 1419 },
    users: {
      Alice: { room: 'kebab', file: { name: '[SubsPlease] Frieren - 01 (1080p).mkv', duration: 1420 } },
      Bob: { room: 'kebab', file: { name: '[SubsPlease] Frieren - 01 (1080p).mkv', duration: 1420 } }
    },
    selfUsername: 'Alice',
    room: 'kebab'
  })
  assert.deepEqual(ep2AfterEnd, { action: 'reset', targetTime: 0, paused: true, forceResetRoom: true })

  const ep2DuringEd = decideMetadataSync({
    currentName: '[SubsPlease] Frieren - 02 (1080p).mkv',
    prevEpisode: '[SubsPlease] Frieren - 01 (1080p).mkv',
    duration: 1420,
    playstate: { paused: true, position: 1320 },
    users: {
      Alice: { room: 'kebab', file: { name: '[SubsPlease] Frieren - 01 (1080p).mkv', duration: 1420 } },
      Bob: { room: 'kebab', file: { name: '[SubsPlease] Frieren - 01 (1080p).mkv', duration: 1420 } }
    },
    selfUsername: 'Alice',
    room: 'kebab'
  })
  assert.deepEqual(ep2DuringEd, { action: 'reset', targetTime: 0, paused: true, forceResetRoom: true })

  // Switching to Ep 2 while a peer is STILL PLAYING Ep 1's ED (22:00) also resets room cleanly to 0:00 paused (no split-brain jump!)
  const ep2DuringPlayingEd = decideMetadataSync({
    currentName: '[SubsPlease] Frieren - 02 (1080p).mkv',
    prevEpisode: '[SubsPlease] Frieren - 01 (1080p).mkv',
    duration: 1420,
    playstate: { paused: false, position: 1320 },
    users: {
      Alice: { room: 'kebab', file: { name: '[SubsPlease] Frieren - 01 (1080p).mkv', duration: 1420 } },
      Bob: { room: 'kebab', file: { name: '[SubsPlease] Frieren - 01 (1080p).mkv', duration: 1420 } }
    },
    selfUsername: 'Alice',
    room: 'kebab'
  })
  assert.deepEqual(ep2DuringPlayingEd, { action: 'reset', targetTime: 0, paused: true, forceResetRoom: true })

  // Late-joining viewer opening a different release of the SAME episode adopts paused mid-episode room position
  const lateJoinSameEp = decideMetadataSync({
    currentName: '[Erai-raws] Frieren - 01 [1080p].mkv',
    prevEpisode: '',
    duration: 1420,
    playstate: { paused: true, position: 720 },
    users: {
      Alice: { room: 'kebab', file: { name: '[SubsPlease] Frieren - 01 (1080p).mkv', duration: 1420 } }
    },
    selfUsername: 'Bob',
    room: 'kebab'
  })
  assert.deepEqual(lateJoinSameEp, { action: 'adopt', targetTime: 720, paused: true, forceResetRoom: false })

  // Shared playlist advance: if Alice already advanced roomIndex from 0 to 1, Bob finishing Ep 1 MUST follow index 1 (NOT skip to 2!)
  const pl = [
    '[SubsPlease] Frieren - 01 (1080p).mkv',
    '[SubsPlease] Frieren - 02 (1080p).mkv',
    '[SubsPlease] Frieren - 03 (1080p).mkv'
  ]
  const bobStep = decideNextPlaylistStep({ currentName: pl[0], playlist: pl, roomIndex: 1 })
  assert.deepEqual(bobStep, { action: 'follow', targetIndex: 1, targetName: pl[1] })
  const aliceStep = decideNextPlaylistStep({ currentName: pl[0], playlist: pl, roomIndex: 0 })
  assert.deepEqual(aliceStep, { action: 'advance', targetIndex: 1, targetName: pl[1] })

  // --- 4. syncGuard (anti-echo / anti-ping-pong / isBusy / fast SSD / quick seekbar click) ---
  let clock = 1000
  const guard = createSyncGuard({ now: () => clock })

  assert.equal(guard.isBusy(), false)
  // Default drift gap <= 0.5s does not seek; explicit sub-frame pause/seek threshold (35ms) snaps 42ms frame diffs
  assert.equal(guard.shouldSeek(120.0, 120.3), false)
  assert.equal(guard.shouldSeek(120.0, 121.0), true)
  assert.equal(guard.shouldSeek(120.0, 120.02, EXPLICIT_REMOTE_SEEK_DELTA_SEC), false)
  assert.equal(guard.shouldSeek(120.0, 120.042, EXPLICIT_REMOTE_SEEK_DELTA_SEC), true)

  // Smooth playback-rate drift nudging (deadband, hysteresis, ±6% clamp, holdMs bounds)
  assert.deepEqual(computeDriftRateNudge(0.05, 1, false), { action: 'noop', rate: 1, holdMs: 0 })
  assert.deepEqual(computeDriftRateNudge(0.10, 1, true), { action: 'noop', rate: 1, holdMs: 0 })
  assert.deepEqual(computeDriftRateNudge(0.07, 1, true), { action: 'clear', rate: 1, holdMs: 0 })
  const behindNudge = computeDriftRateNudge(0.25, 1, false)
  assert.equal(behindNudge.action, 'nudge')
  assert.ok(behindNudge.rate > 1.0 && behindNudge.rate <= 1.06, `expected gentle speedup, got ${behindNudge.rate}`)
  assert.ok(behindNudge.holdMs >= 800 && behindNudge.holdMs <= 3200)
  const aheadNudge = computeDriftRateNudge(-1.8, 1, false)
  assert.equal(aheadNudge.action, 'nudge')
  assert.equal(aheadNudge.rate, 0.94, 'large ahead drift clamps smoothly to -6% slowdown')
  assert.equal(aheadNudge.holdMs, 3200)

  // Slow remote seek arriving 6s later (e.g. torrent seek) is STILL suppressed & isBusy() is true while pending
  guard.noteRemoteApply({ willSeek: true, targetTime: 300, paused: false })
  assert.equal(guard.isBusy(), true)
  clock += 6000
  assert.equal(guard.shouldSuppress({ type: 'seeked', time: 300.1, paused: false }), true)
  assert.equal(guard.isBusy(), false)
  // Subsequent genuine user seek (even to within 1.5s of the old remote target!) is NOT suppressed
  assert.equal(guard.shouldSuppress({ type: 'seeked', time: 300.8, paused: false }), false)

  // Fast SSD open: remote seek/play completing INSIDE a suppressLocal(800) window MUST clear pendingSeek so isBusy() unlocks at 800ms (not 15s!)
  guard.suppressLocal(800)
  guard.noteRemoteApply({ willSeek: true, targetTime: 180, paused: false })
  clock += 80
  assert.equal(guard.shouldSuppress({ type: 'seeked', time: 180, paused: false }), true)
  assert.equal(guard.shouldSuppress({ type: 'play', time: 180, paused: false }), true)
  clock += 750
  assert.equal(guard.isBusy(), false, 'fast SSD seek/play inside suppressLocal must not leave pendingSeek stuck for 15s')

  // Quick seekbar click while playing: queued stale `pause` inside suppressLocal(250) is swallowed, real `play` + `seeked` clear cleanly
  guard.noteRemoteApply({ willSeek: true, targetTime: 400, paused: false })
  guard.suppressLocal(250)
  clock += 20
  assert.equal(guard.shouldSuppress({ type: 'pause', time: 180, paused: true }), true, 'queued DOM pause macrotask swallowed')
  assert.equal(guard.shouldSuppress({ type: 'play', time: 400, paused: false }), true, 'resume play suppressed and consumed')
  assert.equal(guard.shouldSuppress({ type: 'seeked', time: 400, paused: false }), true, 'seeked suppressed and consumed')
  clock += 260
  assert.equal(guard.isBusy(), false)

  // Manual user seek to a different spot while a slow remote seek is pending clears pendingSeek and is NOT swallowed
  guard.noteRemoteApply({ willSeek: true, targetTime: 100 })
  assert.equal(guard.shouldSuppress({ type: 'seeked', time: 500, paused: false }), false)
  assert.equal(guard.isBusy(), false)

  // Strict play/pause event-type matching: a `pause` event must NOT consume pendingPaused={paused:false}
  guard.noteRemoteApply({ paused: false })
  assert.equal(guard.shouldSuppress({ type: 'pause', time: 10, paused: false }), false)
  assert.equal(guard.shouldSuppress({ type: 'play', time: 10, paused: false }), true)

  // Audio-track micro-seek suppression
  guard.suppressLocal(700)
  assert.equal(guard.isBusy(), true)
  clock += 200
  assert.equal(guard.shouldSuppress({ type: 'seeked', time: 419.8, paused: false }), true)
  clock += 600
  assert.equal(guard.isBusy(), false)
  assert.equal(guard.shouldSuppress({ type: 'seeked', time: 419.8, paused: false }), false)

  // Scrubbing suppresses intermediate pause/seek events and marks busy
  guard.setScrubbing(true)
  assert.equal(guard.isBusy(), true)
  assert.equal(guard.shouldSuppress({ type: 'pause', time: 50, paused: true }), true)
  guard.setScrubbing(false)
  assert.equal(guard.isBusy(), false)
  assert.equal(guard.shouldSuppress({ type: 'seeked', time: 80, paused: false }), false)

  // Rapid incoming seek burst (e.g. peer holding ArrowRight: 15s -> 20s -> 25s -> 30s -> 35s -> 40s):
  // Intermediate libmpv `seeked` completions (15.05s, 25.02s) MUST be suppressed without clearing newer
  // pending targets (40s), preventing backward echo bounce!
  for (const t of [15, 20, 25, 30, 35, 40]) {
    guard.noteRemoteApply({ willSeek: true, targetTime: t, paused: false })
    clock += 60
  }
  assert.equal(guard.isBusy(), true)
  assert.equal(guard.shouldSuppress({ type: 'seeked', time: 15.05, paused: false }), true, 'older in-flight seek 15s suppressed')
  assert.equal(guard.isBusy(), true, 'newer targets (20..40s) still pending')
  assert.equal(guard.shouldSuppress({ type: 'seeked', time: 25.02, paused: false }), true, 'mid-burst seek 25s suppressed')
  assert.equal(guard.isBusy(), true, 'final target 40s still pending')
  assert.equal(guard.shouldSuppress({ type: 'seeked', time: 40.0, paused: false }), true, 'final seek 40s suppressed')
  assert.equal(guard.isBusy(), false, 'guard unlocks once final burst target completes')
  assert.equal(guard.shouldSuppress({ type: 'seeked', time: 40.5, paused: false }), false, 'subsequent user seek reports cleanly')

  // Rapid repeated seekbar clicks while playing: suppressLocal(280) swallows queued mousedown pause/play pairs,
  // while an explicit user playPause() clears suppressLocal immediately so Space still fires at 0ms latency.
  for (const t of [12, 34, 58, 22, 75]) {
    guard.setScrubbing(true)
    assert.equal(guard.shouldSuppress({ type: 'pause', time: t, paused: true }), true, 'mousedown scrub pause suppressed')
    guard.setScrubbing(false)
    guard.noteRemoteApply({ willSeek: true, targetTime: t, paused: false })
    guard.suppressLocal(280)
    assert.equal(guard.shouldSuppress({ type: 'pause', time: t, paused: true }), true, 'delayed scrub pause suppressed')
    assert.equal(guard.shouldSuppress({ type: 'play', time: t, paused: false }), true, 'scrub resume play suppressed')
    clock += 70
  }
  assert.equal(guard.shouldSuppress({ type: 'seeked', time: 75.0, paused: false }), true, 'final scrub seeked consumed')
  // Explicit user Space pause 50ms after releasing the seekbar clears suppressLocal immediately
  clock += 50
  guard.clearSuppressLocal()
  assert.equal(guard.shouldSuppress({ type: 'pause', time: 75.05, paused: true }), false, 'explicit pause immediately after seekbar click is NOT swallowed')

  // A TV's keyframe seek lands many seconds before the target: its own doing, until the viewer seeks.
  guard.reset()
  for (const t of [600, 605]) guard.noteRemoteApply({ willSeek: true, targetTime: t, keyframes: true })
  assert.equal(guard.shouldSuppress({ type: 'seeked', time: 594.2, paused: false }), true, 'landed on a keyframe 11 s back')
  assert.equal(guard.isBusy(), false)
  assert.equal(guard.shouldSuppress({ type: 'seeked', time: 594.2, paused: false }), true, 'and the other seek of the burst')
  assert.ok(Math.abs(guard.hardSeekDrift(10.8, 1.2) - 12) < 0.001, 'the gap it left is no reason for the same seek again')
  assert.equal(guard.hardSeekDrift(0.5, 1.2) > 1.2, false, 'caught up: a new gap counts as before')
  guard.noteLocalSeek()
  assert.equal(guard.shouldSuppress({ type: 'seeked', time: 300, paused: false }), false, "the viewer's own seek is told")
  guard.noteRemoteApply({ willSeek: true, targetTime: 600 })
  assert.equal(guard.shouldSuppress({ type: 'seeked', time: 594.2, paused: false }), false, 'an exact seek lands where it was sent')

  console.log('Syncplay playback pipeline selftest PASSED')
} finally {
  rmSync(tempDir, { recursive: true, force: true })
}
