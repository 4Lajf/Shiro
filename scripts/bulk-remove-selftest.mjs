// node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/bulk-remove-selftest.mjs
// Verifies batched bulk removal paths: ledger.declineGrabs (single disk write), libraryFs.deleteFiles (concurrent),
// torrentFiles.removeTorrentFiles (concurrent), and torrentEpisodes forgetMany (single store write).
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { register } from 'node:module'

const dir = mkdtempSync(join(tmpdir(), 'shiro-bulk-remove-'))
process.on('exit', () => { try { rmSync(dir, { recursive: true, force: true }) } catch {} })
globalThis.__bulkLedgerDir = join(dir, 'userData')

const electronStub = 'data:text/javascript,' + encodeURIComponent(`
export const app = { getPath: () => globalThis.__bulkLedgerDir }
export const shell = { showItemInFolder () {} }
export default { app, shell }
`)
register('data:text/javascript,' + encodeURIComponent(`
export async function resolve (specifier, context, next) {
  if (specifier === 'electron') return { shortCircuit: true, url: ${JSON.stringify(electronStub)} }
  return next(specifier, context)
}
`))

const ledger = await import('../electron/src/main/seasonal/ledger.js')
const libraryFs = await import('../electron/src/main/libraryFs.js')
const { removeTorrentFiles } = await import('../client/lib/torrentFiles.js')
const { createEpisodeRowMemory, createStagedTargetMemory } = await import('../common/modules/torrentEpisodes.js')

// 1. ledger.declineGrabs declines many episodes & hashes in one batch.
{
  const items = []
  for (let ep = 1; ep <= 60; ep++) {
    ledger.upsertGrab({ anilistId: 500, episode: ep, status: 'ready', hash: 'a'.repeat(40) })
    items.push({ anilistId: 500, episode: ep, reason: 'deleted' })
  }
  ledger.upsertGrab({ anilistId: 501, episode: 1, status: 'downloading', hash: 'b'.repeat(40) })
  ledger.upsertGrab({ anilistId: 502, episode: 1, status: 'failed', reason: 'dead_swarm', hash: 'b'.repeat(40) })
  items.push({ infoHash: 'b'.repeat(40), reason: 'removed' })

  const count = ledger.declineGrabs(items)
  assert.equal(count, 61, '60 episodes + 1 non-dead_swarm hash grab declined')
  assert.equal(ledger.isDeclined(500, 1), true)
  assert.equal(ledger.isDeclined(500, 60), true)
  assert.equal(ledger.isDeclined(501, 1), true)
  assert.equal(ledger.isDeclined(502, 1), false, 'dead_swarm grab is not declined by hash removal')
}

// 1b. A download the viewer started by hand has no record: removing it marks the episode it was started for, and only that one.
{
  const HAND = 'c'.repeat(40)
  const OTHER = 'd'.repeat(40)
  const remove = (episode) => ledger.declineGrabs([{ infoHash: HAND, reason: 'removed', target: { anilistId: 600, episode } }])
  assert.equal(remove(5), 1)
  assert.deepEqual([5, 6].map((ep) => ledger.isDeclined(600, ep)), [true, false], 'the other episodes of a pack are still wanted')
  for (const [episode, status] of [[7, 'queued'], [8, 'downloading'], [9, 'ready'], [10, 'queued_nzb']]) {
    ledger.upsertGrab({ anilistId: 600, episode, status, hash: OTHER })
    assert.equal(remove(episode), 0)
    assert.deepEqual([ledger.isDeclined(600, episode), ledger.getGrab(600, episode)?.hash], [false, OTHER], `another release of it is ${status}`)
  }
  ledger.upsertGrab({ anilistId: 600, episode: 11, status: 'failed', reason: 'dead_swarm', hash: HAND })
  assert.equal(remove(11), 0, 'clearing away a stuck one does not stop the next')
  ledger.upsertGrab({ anilistId: 600, episode: 12, status: 'failed', reason: 'no_match' })
  assert.deepEqual([remove(12), ledger.isDeclined(600, 12)], [1, true], 'a check that found nothing is no other download')
  ledger.undeclineGrab(600, 5)
  assert.equal(ledger.declineGrabs([{ infoHash: HAND, reason: 'removed', target: null }]), 0)
  assert.equal(ledger.isDeclined(600, 5), false)
}

// 2. libraryFs.deleteFiles deletes many files concurrently.
{
  const libRoot = join(dir, 'library')
  mkdirSync(libRoot, { recursive: true })
  libraryFs.addLibraryRoots([libRoot])
  const paths = []
  for (let i = 0; i < 40; i++) {
    const p = join(libRoot, `Show - ${String(i + 1).padStart(2, '0')}.mkv`)
    writeFileSync(p, 'x')
    paths.push(p)
  }
  const { deleted, failed } = await libraryFs.deleteFiles(paths)
  assert.equal(deleted.length, 40)
  assert.equal(failed.length, 0)
  assert.ok(paths.every((p) => !existsSync(p)))
}

// 3. removeTorrentFiles removes many files concurrently and prunes empty folder.
{
  const dlRoot = join(dir, 'downloads')
  const packDir = join(dlRoot, 'BigPack')
  mkdirSync(packDir, { recursive: true })
  const files = []
  for (let i = 0; i < 40; i++) {
    const rel = join('BigPack', `ep${String(i + 1).padStart(2, '0')}.mkv`)
    writeFileSync(join(dlRoot, rel), 'x')
    files.push({ path: rel })
  }
  const { removed, failed } = await removeTorrentFiles(dlRoot, files)
  assert.equal(removed, 40)
  assert.deepEqual(failed, [])
  assert.equal(existsSync(packDir), false, 'empty pack directory removed')
}

// 4. forgetMany writes storage at most once for N hashes.
{
  let rowWrites = 0
  let rowStore = {}
  const rows = createEpisodeRowMemory({ load: () => rowStore, save: (v) => { rowWrites++; rowStore = v } })
  let targetWrites = 0
  let targetStore = {}
  const targets = createStagedTargetMemory({ load: () => targetStore, save: (v) => { targetWrites++; targetStore = v } })

  const hashes = []
  for (let i = 0; i < 30; i++) {
    const h = i.toString(16).padStart(40, '0')
    hashes.push(h)
    rows.remember(h, [{ index: 0, name: 'ep.mkv', episode: 1, size: 100, done: false, wanted: true, fileHash: 'f' }])
    targets.remember(h, { mediaId: 10 + i, episode: 1 })
  }
  rowWrites = 0
  targetWrites = 0
  rows.forgetMany(hashes)
  targets.forgetMany(hashes)
  assert.equal(rowWrites, 1, 'episodeRowMemory.forgetMany persists once')
  assert.equal(targetWrites, 1, 'stagedTargetMemory.forgetMany persists once')
  assert.equal(rows.recall(hashes[0]), null)
  assert.equal(targets.recall(hashes[29]), null)
}

console.log('bulk-remove selftest: ok')
