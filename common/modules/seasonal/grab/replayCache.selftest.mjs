import assert from 'node:assert/strict'
import {
  RELATIONS_REPLAY_SNAPSHOT_VERSION,
  ensureRelations,
  findSourceMappingTo,
  installRelationsSnapshotForReplay,
  mapEpisode,
  parseRelationsText,
  relationsReplaySnapshotFromText,
  resetRelationsCacheForTest,
  snapshotRelationsSourceTextForReplay,
  snapshotRelationsForReplay
} from './relations.js'
import {
  CURATED_SIZE_REPLAY_SNAPSHOT_VERSION,
  hydrateCuratedUnknownSizes,
  installCuratedSizeCacheSnapshotForReplay,
  resetCuratedSizeCacheForTest,
  snapshotCuratedSizeCacheForReplay
} from './curatedSize.js'

function restoreGlobal (key, descriptor) {
  if (descriptor) Object.defineProperty(globalThis, key, descriptor)
  else delete globalThis[key]
}

async function relationParserSelftest () {
  const currentText = [
    '::rules',
    '# Aikatsu! -> later season',
    '- ?|7205|15061:51-101 -> ?|7972|20181:1-51',
    '# Repeat the source provider ids',
    '- 33820|12478|21898:0 -> ~|~|~:1',
    '# A bang creates a destination self-rule',
    '- 41380|43367|116242:13-24 -> 44881|43883|127366:1-12!',
    '# Source or destination AniList unknown: do not guess a map',
    '- 1|2|?:1 -> 3|4|900:1',
    '- 1|2|800:1 -> 3|4|?:1',
    '# Unknown episode end is open; a no-dash range is exactly one episode',
    '- 1|2|450:19-? -> 3|4|451:1-?',
    '- 1|2|500:7 -> 3|4|600:1',
    '# A many-to-one destination must not invent a reverse source episode',
    '- 1|2|20595:11-12 -> 3|4|20752:1'
  ].join('\n')
  const parsed = parseRelationsText(currentText)

  const aikatsu = parsed.rules[15061]?.[0]
  assert.deepEqual(aikatsu?.source, {
    malId: null,
    kitsuId: 7205,
    anilistId: 15061,
    episodes: { start: 51, end: 101, isOpenEnded: false }
  }, 'current upstream order is MAL|Kitsu|AniList, not Shiru\'s legacy colon order')
  assert.equal(aikatsu?.destination.anilistId, 20181)
  assert.equal(aikatsu?.destination.malId, null)

  const repeated = parsed.rules[21898]?.[0]
  assert.equal(repeated?.destination.anilistId, 21898, '`~` repeats the matching source provider id')
  assert.equal(repeated?.destination.kitsuId, 12478)
  assert.equal(parsed.rules[800], undefined, 'an unknown destination AniList id must not be guessed')
  assert.equal(parsed.rules[900], undefined, 'an unknown source AniList id cannot be keyed safely')

  const replacement = parsed.rules[127366]?.[0]
  assert.equal(replacement?.source.anilistId, 127366, '`!` creates a replay-valid destination self-rule')
  assert.deepEqual(replacement?.source.episodes, { start: 13, end: 24, isOpenEnded: false })
  assert.equal(replacement?.destination.anilistId, 127366)

  assert.deepEqual(parsed.rules[450]?.[0]?.source.episodes, {
    start: 19,
    end: Number.POSITIVE_INFINITY,
    isOpenEnded: true
  }, 'an unknown endpoint is open-ended')
  assert.deepEqual(parsed.rules[500]?.[0]?.source.episodes, {
    start: 7,
    end: 7,
    isOpenEnded: false
  }, 'a single upstream episode is not an open-ended range')

  const legacy = parseRelationsText('1:300:3|1-~ -> 2:400:4|10-~')
  assert.equal(legacy.rules[300]?.[0]?.source.kitsuId, 3, 'legacy MAL:ANIList:Kitsu text remains supported')
  assert.equal(legacy.rules[300]?.[0]?.destination.anilistId, 400)

  const canonical = relationsReplaySnapshotFromText(currentText)
  assert.equal(canonical?.version, RELATIONS_REPLAY_SNAPSHOT_VERSION)
  assert.equal(canonical?.rules[450]?.[0]?.source.episodes.end, null,
    'the pure artifact parser makes open source ranges JSON-safe')
  assert.doesNotMatch(JSON.stringify(canonical), /Infinity/)

  resetRelationsCacheForTest()
  assert.equal(installRelationsSnapshotForReplay(canonical).ok, true)
  assert.deepEqual(await mapEpisode(20595, 11), {
    anilistId: 20752,
    episode: 1,
    originalAnilistId: 20595,
    originalEpisode: 11
  })
  assert.deepEqual(await mapEpisode(20595, 12), {
    anilistId: 20752,
    episode: 1,
    originalAnilistId: 20595,
    originalEpisode: 12
  }, 'a single destination episode folds the stated source range instead of incrementing past it')
  assert.equal(await mapEpisode(20595, 13), null)
  assert.equal(await findSourceMappingTo(20752, 1), null,
    'a many-to-one range has no safe inverse for release acceptance')
  assert.deepEqual(await mapEpisode(127366, 13), {
    anilistId: 127366,
    episode: 1,
    originalAnilistId: 127366,
    originalEpisode: 13
  }, '`!` self rules apply through the normal lookup path')
  resetRelationsCacheForTest()
}

async function relationSourceCaptureSelftest () {
  resetRelationsCacheForTest()
  const fetchedText = '# fetched source\n- 1|2|300:1-? -> 3|4|400:1-?\n'
  const fetchDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
  const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    writable: true,
    value: async () => ({ ok: true, text: async () => fetchedText })
  })
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: { getItem: () => null, setItem: () => {} }
  })
  try {
    await ensureRelations()
    assert.equal(snapshotRelationsSourceTextForReplay(), fetchedText,
      'only the exact successful fetch body is exportable as strict-source evidence')
    assert.deepEqual(snapshotRelationsForReplay(), relationsReplaySnapshotFromText(fetchedText))

    const replay = relationsReplaySnapshotFromText(fetchedText)
    resetRelationsCacheForTest()
    assert.equal(installRelationsSnapshotForReplay(replay).ok, true)
    assert.equal(snapshotRelationsSourceTextForReplay(), null,
      'an installed artifact must not masquerade as a freshly fetched source')

    // Old browser cache JSON serializes Infinity as null. Loading it through the replay
    // codec restores the live open endpoint without falsely claiming it was freshly fetched.
    resetRelationsCacheForTest()
    globalThis.localStorage.getItem = () => JSON.stringify({
      rules: replay.rules,
      titles: replay.titles,
      fetchedAt: Date.now()
    })
    await ensureRelations()
    assert.equal(snapshotRelationsSourceTextForReplay(), null)
    assert.deepEqual(await mapEpisode(300, 99), {
      anilistId: 400,
      episode: 99,
      originalAnilistId: 300,
      originalEpisode: 99
    }, 'a local JSON cache restores null-ended ranges to live Infinity endpoints')
  } finally {
    resetRelationsCacheForTest()
    restoreGlobal('fetch', fetchDescriptor)
    restoreGlobal('localStorage', storageDescriptor)
  }
}

async function relationReplaySelftest () {
  resetRelationsCacheForTest()
  assert.equal(snapshotRelationsForReplay(), null, 'snapshotting an unloaded cache must not fetch it')

  const parsed = parseRelationsText('# Parsed open range\n1:300:3|1-~ -> 2:400:4|10-~')
  assert.equal(installRelationsSnapshotForReplay({
    version: RELATIONS_REPLAY_SNAPSHOT_VERSION,
    rules: parsed.rules,
    titles: parsed.titles
  }).ok, true)
  const parsedSnapshot = snapshotRelationsForReplay()
  assert.equal(parsedSnapshot?.rules[300]?.[0]?.source.episodes.end, null,
    'the active parsed Infinity range is emitted in a JSON-safe form')
  assert.doesNotMatch(JSON.stringify(parsedSnapshot), /Infinity/)
  resetRelationsCacheForTest()

  const snapshot = {
    version: RELATIONS_REPLAY_SNAPSHOT_VERSION,
    rules: {
      100: [{
        source: {
          malId: 1,
          anilistId: 100,
          kitsuId: 10,
          episodes: { start: 1, end: null, isOpenEnded: true }
        },
        destination: {
          malId: 2,
          anilistId: 200,
          kitsuId: 20,
          episodes: { start: 13, end: 24, isOpenEnded: false },
          replace: false
        }
      }]
    },
    titles: { 100: 'Source Show', 200: 'Destination Show' }
  }

  const fetchDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
  const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  let fetchCalls = 0
  let storageReads = 0
  let storageWrites = 0
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    writable: true,
    value: async () => {
      fetchCalls++
      throw new Error('offline replay attempted a relation fetch')
    }
  })
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: {
      getItem: () => { storageReads++; return null },
      setItem: () => { storageWrites++ }
    }
  })

  try {
    const installed = installRelationsSnapshotForReplay(JSON.parse(JSON.stringify(snapshot)))
    assert.equal(installed.ok, true)
    assert.deepEqual(snapshotRelationsForReplay(), snapshot, 'open ranges survive JSON round-trip canonically')
    assert.deepEqual(await mapEpisode(100, 12), {
      anilistId: 200,
      episode: 24,
      originalAnilistId: 100,
      originalEpisode: 12
    }, 'installed null-ended source ranges must be restored to Infinity for mapping')
    assert.equal(await mapEpisode(100, 13), null,
      'a finite destination range must not spill into invented later episodes')
    assert.deepEqual(await findSourceMappingTo(200, 14), {
      sourceAnilistId: 100,
      sourceEpisode: 2,
      destAnilistId: 200,
      destEpisode: 14
    })
    assert.equal(fetchCalls, 0)
    assert.equal(storageReads, 0)
    assert.equal(storageWrites, 0)

    // Installation deep-copies the data, so a report object cannot alter the active replay.
    snapshot.rules[100][0].destination.anilistId = 999
    assert.equal((await mapEpisode(100, 1))?.anilistId, 200)

    const beforeInvalidInstall = snapshotRelationsForReplay()
    const malformed = structuredClone(beforeInvalidInstall)
    malformed.rules[100][0].source.anilistId = 101
    assert.deepEqual(installRelationsSnapshotForReplay(malformed), {
      ok: false,
      reason: 'relations_snapshot_invalid'
    })
    assert.deepEqual(snapshotRelationsForReplay(), beforeInvalidInstall,
      'invalid relation input must not partially replace a prior row cache')

    // The row boundary also wins over an already-running normal fetch. A late failure or
    // empty graph must not overwrite the next row's pinned artifact after reset/install.
    resetRelationsCacheForTest()
    let resolveLateFetch
    Object.defineProperty(globalThis, 'fetch', {
      configurable: true,
      writable: true,
      value: () => new Promise((resolve) => { resolveLateFetch = resolve })
    })
    const staleEnsure = ensureRelations()
    assert.equal(typeof resolveLateFetch, 'function')
    assert.equal(installRelationsSnapshotForReplay(beforeInvalidInstall).ok, true)
    resolveLateFetch({ ok: true, text: async () => '# Late graph\n1:999:1|1 -> 2:998:2|1' })
    await staleEnsure
    assert.equal((await mapEpisode(100, 1))?.anilistId, 200)
    assert.equal(storageWrites, 0, 'a discarded late fetch must not write localStorage')
  } finally {
    resetRelationsCacheForTest()
    restoreGlobal('fetch', fetchDescriptor)
    restoreGlobal('localStorage', storageDescriptor)
  }
}

async function curatedSizeReplaySelftest () {
  resetCuratedSizeCacheForTest()
  const failedUrl = 'https://metadata.example/failed.torrent'
  const measuredUrl = 'https://metadata.example/measured.torrent'
  const entry = ({ metadataUrl, basename, outcome, status, parsedBytes }) => ({
    cacheKey: `${metadataUrl} :: ${basename}`,
    metadataUrl,
    basename,
    requestMethod: 'GET',
    outcome,
    status,
    parsedBytes
  })
  const snapshot = {
    version: CURATED_SIZE_REPLAY_SNAPSHOT_VERSION,
    // Deliberately unsorted: the exported artifact must be canonical, and zero must survive
    // with its concrete direct-metadata outcome rather than as an ambiguous bare number.
    entries: [
      entry({
        metadataUrl: measuredUrl,
        basename: 'measured.mkv',
        outcome: 'parsed',
        status: 200,
        parsedBytes: 987_654_321
      }),
      entry({
        metadataUrl: failedUrl,
        basename: 'failed.mkv',
        outcome: 'http_error',
        status: 404,
        parsedBytes: 0
      })
    ]
  }
  const installed = installCuratedSizeCacheSnapshotForReplay(JSON.parse(JSON.stringify(snapshot)))
  assert.equal(installed.ok, true)
  assert.deepEqual(snapshotCuratedSizeCacheForReplay(), {
    version: CURATED_SIZE_REPLAY_SNAPSHOT_VERSION,
    entries: [
      entry({
        metadataUrl: failedUrl,
        basename: 'failed.mkv',
        outcome: 'http_error',
        status: 404,
        parsedBytes: 0
      }),
      entry({
        metadataUrl: measuredUrl,
        basename: 'measured.mkv',
        outcome: 'parsed',
        status: 200,
        parsedBytes: 987_654_321
      })
    ]
  }, 'failure zeroes retain their direct-metadata provenance in the replay artifact')

  let fetchCalls = 0
  const rows = [
    { seadex: true, title: 'failed.mkv', size: '', link: failedUrl },
    { seadex: true, title: 'measured.mkv', size: '', link: measuredUrl }
  ]
  await hydrateCuratedUnknownSizes(rows, {
    fetch: async () => {
      fetchCalls++
      throw new Error('installed curated-size cache must suppress metadata fetches')
    }
  })
  assert.equal(fetchCalls, 0)
  assert.equal(rows[0].size, '', 'the saved zero retains the row as unmeasured')
  assert.equal(rows[1].size, 987_654_321)

  const beforeInvalidInstall = snapshotCuratedSizeCacheForReplay()
  assert.deepEqual(installCuratedSizeCacheSnapshotForReplay({
    version: CURATED_SIZE_REPLAY_SNAPSHOT_VERSION,
    entries: [entry({
      metadataUrl: failedUrl,
      basename: 'failed.mkv',
      outcome: 'http_error',
      status: 404,
      parsedBytes: -1
    })]
  }), { ok: false, reason: 'curated_size_snapshot_invalid' })
  assert.deepEqual(installCuratedSizeCacheSnapshotForReplay({
    version: CURATED_SIZE_REPLAY_SNAPSHOT_VERSION,
    entries: [{
      ...entry({
        metadataUrl: failedUrl,
        basename: 'failed.mkv',
        outcome: 'http_error',
        status: 404,
        parsedBytes: 0
      }),
      requestMethod: 'POST'
    }]
  }), { ok: false, reason: 'curated_size_snapshot_invalid' })
  assert.deepEqual(snapshotCuratedSizeCacheForReplay(), beforeInvalidInstall,
    'invalid size input must not poison an adjacent replay row')

  // A live hydrate stores a canonical direct metadata URL plus the actual transport-facing
  // HTTP result. That gives the report enough information to bind this cache entry to an
  // allowed candidate route and its traced GET instead of trusting a cache key alone.
  resetCuratedSizeCacheForTest()
  const rawLiveUrl = 'HTTPS://METADATA.EXAMPLE:443/releases/../live.torrent?source=curated'
  const canonicalLiveUrl = 'https://metadata.example/live.torrent?source=curated'
  let seenLiveUrl = ''
  await hydrateCuratedUnknownSizes([
    { seadex: true, title: 'live.mkv', size: '', link: rawLiveUrl }
  ], {
    fetch: async (url, init) => {
      seenLiveUrl = String(url)
      assert.equal(init?.method || 'GET', 'GET')
      return { ok: false, status: 503 }
    }
  })
  assert.equal(seenLiveUrl, rawLiveUrl,
    'the live request spelling stays untouched while the saved receipt is canonical')
  assert.deepEqual(snapshotCuratedSizeCacheForReplay(), {
    version: CURATED_SIZE_REPLAY_SNAPSHOT_VERSION,
    entries: [entry({
      metadataUrl: canonicalLiveUrl,
      basename: 'live.mkv',
      outcome: 'http_error',
      status: 503,
      parsedBytes: 0
    })]
  })

  // A successful bencoded metadata read retains the exact parsed byte result too. This is
  // deliberately a minimal valid single-file torrent so the provenance assertion exercises
  // the production parser rather than a fabricated cache entry.
  resetCuratedSizeCacheForTest()
  const parsedUrl = 'https://metadata.example/parsed.torrent'
  const torrentBytes = new TextEncoder().encode(
    'd4:infod6:lengthi123e4:name12:measured.mkv12:piece lengthi16384e6:pieces20:aaaaaaaaaaaaaaaaaaaaee'
  )
  const parsedRows = [{ seadex: true, title: 'measured.mkv', size: '', link: parsedUrl }]
  await hydrateCuratedUnknownSizes(parsedRows, {
    fetch: async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => torrentBytes.buffer.slice(torrentBytes.byteOffset, torrentBytes.byteOffset + torrentBytes.byteLength)
    })
  })
  assert.equal(parsedRows[0].size, 123)
  assert.deepEqual(snapshotCuratedSizeCacheForReplay(), {
    version: CURATED_SIZE_REPLAY_SNAPSHOT_VERSION,
    entries: [entry({
      metadataUrl: parsedUrl,
      basename: 'measured.mkv',
      outcome: 'parsed',
      status: 200,
      parsedBytes: 123
    })]
  })

  // Reset/install must also isolate a row that was already awaiting a metadata response.
  // Its eventual failure used to write a zero into whatever cache the next row had restored.
  let rejectLateFetch
  const late = hydrateCuratedUnknownSizes([
    { seadex: true, title: 'late.mkv', size: '', link: 'https://metadata.example/late.torrent' }
  ], {
    fetch: () => new Promise((resolve, reject) => { rejectLateFetch = reject })
  })
  assert.equal(typeof rejectLateFetch, 'function')
  resetCuratedSizeCacheForTest()
  assert.equal(installCuratedSizeCacheSnapshotForReplay({
    version: CURATED_SIZE_REPLAY_SNAPSHOT_VERSION,
    entries: [entry({
      metadataUrl: 'https://metadata.example/next.torrent',
      basename: 'next.mkv',
      outcome: 'parsed',
      status: 200,
      parsedBytes: 123
    })]
  }).ok, true)
  rejectLateFetch(new Error('late failure from prior replay row'))
  await late
  assert.deepEqual(snapshotCuratedSizeCacheForReplay(), {
    version: CURATED_SIZE_REPLAY_SNAPSHOT_VERSION,
    entries: [entry({
      metadataUrl: 'https://metadata.example/next.torrent',
      basename: 'next.mkv',
      outcome: 'parsed',
      status: 200,
      parsedBytes: 123
    })]
  }, 'a late prior-row failure cannot overwrite a newly installed cache')

  resetCuratedSizeCacheForTest()
  assert.deepEqual(snapshotCuratedSizeCacheForReplay(), {
    version: CURATED_SIZE_REPLAY_SNAPSHOT_VERSION,
    entries: []
  }, 'per-row reset removes both measured and failed outcomes')
}

await relationParserSelftest()
await relationSourceCaptureSelftest()
await relationReplaySelftest()
await curatedSizeReplaySelftest()
console.log('relations and curated-size replay cache self-test passed')
