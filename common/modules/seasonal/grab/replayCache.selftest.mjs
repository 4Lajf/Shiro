import assert from 'node:assert/strict'
import {
  RELATIONS_REPLAY_SNAPSHOT_VERSION,
  ensureRelations,
  findSourceMappingTo,
  installRelationsSnapshotForReplay,
  mapEpisode,
  parseRelationsText,
  resetRelationsCacheForTest,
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
    assert.deepEqual(await mapEpisode(100, 99), {
      anilistId: 200,
      episode: 111,
      originalAnilistId: 100,
      originalEpisode: 99
    }, 'installed null-ended ranges must be restored to Infinity for mapping')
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
  const failedKey = `${failedUrl} :: failed.mkv`
  const measuredKey = `${measuredUrl} :: measured.mkv`
  const snapshot = {
    version: CURATED_SIZE_REPLAY_SNAPSHOT_VERSION,
    // Deliberately unsorted: the exported artifact must be canonical, and zero must survive.
    entries: [[measuredKey, 987_654_321], [failedKey, 0]]
  }
  const installed = installCuratedSizeCacheSnapshotForReplay(JSON.parse(JSON.stringify(snapshot)))
  assert.equal(installed.ok, true)
  assert.deepEqual(snapshotCuratedSizeCacheForReplay(), {
    version: CURATED_SIZE_REPLAY_SNAPSHOT_VERSION,
    entries: [[failedKey, 0], [measuredKey, 987_654_321]]
  }, 'failure zeroes are part of the replay artifact')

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
    entries: [[failedKey, -1]]
  }), { ok: false, reason: 'curated_size_snapshot_invalid' })
  assert.deepEqual(snapshotCuratedSizeCacheForReplay(), beforeInvalidInstall,
    'invalid size input must not poison an adjacent replay row')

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
  const nextKey = 'https://metadata.example/next.torrent :: next.mkv'
  assert.equal(installCuratedSizeCacheSnapshotForReplay({
    version: CURATED_SIZE_REPLAY_SNAPSHOT_VERSION,
    entries: [[nextKey, 123]]
  }).ok, true)
  rejectLateFetch(new Error('late failure from prior replay row'))
  await late
  assert.deepEqual(snapshotCuratedSizeCacheForReplay(), {
    version: CURATED_SIZE_REPLAY_SNAPSHOT_VERSION,
    entries: [[nextKey, 123]]
  }, 'a late prior-row failure cannot overwrite a newly installed cache')

  resetCuratedSizeCacheForTest()
  assert.deepEqual(snapshotCuratedSizeCacheForReplay(), {
    version: CURATED_SIZE_REPLAY_SNAPSHOT_VERSION,
    entries: []
  }, 'per-row reset removes both measured and failed outcomes')
}

await relationReplaySelftest()
await curatedSizeReplaySelftest()
console.log('relations and curated-size replay cache self-test passed')
