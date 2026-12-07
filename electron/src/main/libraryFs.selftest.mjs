/**
 * Smoke tests for the Library FS delete allowlist hardening.
 *
 * Verifies that the delete allowlist can grow ONLY via `addLibraryRoots` — the
 * internal function called by main-process code exclusively from the
 * `common:pickFolder` success path (see dialog.js) — and never from
 * `listVideoFiles(roots)` or any renderer-reachable IPC.
 *
 * `revealInFolder` (the only function needing the real `electron` module) is not
 * exercised here, so this runs in plain Node without an Electron runtime:
 *   node --experimental-default-type=module electron/src/main/libraryFs.selftest.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as libraryFs from './libraryFs.js'
import Store from './store.js'

let passed = 0
// The folders the user picked: everything allowed except the app's own download folder, which is allowed from the start.
const picked = () => libraryFs.getRegisteredRoots().filter((r) => r !== libraryFs.DEFAULT_DOWNLOAD_DIR)
function ok (name, fn) {
  try {
    fn()
    passed++
    console.log(`  ✓ ${name}`)
  } catch (e) {
    console.error(`  ✗ ${name}`)
    console.error(e)
    process.exitCode = 1
  }
}

async function okAsync (name, fn) {
  try {
    await fn()
    passed++
    console.log(`  ✓ ${name}`)
  } catch (e) {
    console.error(`  ✗ ${name}`)
    console.error(e)
    process.exitCode = 1
  }
}

console.log('public API surface')
ok('no public registerLibraryRoots export (renderer cannot widen allowlist directly)', () => {
  assert.equal(typeof libraryFs.registerLibraryRoots, 'undefined')
})
ok('addLibraryRoots remains available for pickFolder to call internally', () => {
  assert.equal(typeof libraryFs.addLibraryRoots, 'function')
})

console.log('listVideoFiles must not widen the delete allowlist')
ok('listVideoFiles(["C:\\\\"]) does not register the whole drive as a delete root', () => {
  assert.deepEqual(picked(), [])
  // Intentionally NOT awaited: walking an entire physical drive is impractical in a
  // test. The vulnerable version registered roots *synchronously*, before starting the
  // recursive walk, so asserting immediately after this call (without awaiting the walk
  // itself) is sufficient to catch a regression. The dangling walk promise is swallowed
  // and the process force-exits at the end of this file so it can't hang the test run.
  libraryFs.listVideoFiles(['C:\\']).catch(() => {})
  assert.deepEqual(picked(), [])
})

console.log('deleteFiles authorization')
const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'shiru-libfs-'))
const outsideRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'shiru-libfs-outside-'))
const insideFile = path.join(tmpRoot, 'inside.mkv')
const outsideFile = path.join(outsideRoot, 'outside.mkv')
await fs.writeFile(insideFile, 'x')
await fs.writeFile(outsideFile, 'x')

await okAsync('delete fails when no roots are registered', async () => {
  const { deleted, failed } = await libraryFs.deleteFiles([insideFile])
  assert.deepEqual(deleted, [])
  assert.equal(failed.length, 1)
  assert.equal(failed[0].code, libraryFs.NOT_ALLOWED)
  await fs.access(insideFile) // still exists
})

await okAsync('scanning a wide renderer-supplied root via listVideoFiles does not unlock deletes under it', async () => {
  // Simulates a renderer asking to scan a broad, non-picker root (e.g. a settings
  // library folder). Listing must still work, but must not grant delete rights.
  await libraryFs.listVideoFiles([outsideRoot])
  assert.deepEqual(picked(), [])
  const { deleted, failed } = await libraryFs.deleteFiles([outsideFile])
  assert.deepEqual(deleted, [])
  assert.equal(failed.length, 1)
  await fs.access(outsideFile) // still exists
})

await okAsync("diskSpace before any pick: only the drive of the app's own download folder, even before that folder exists", async () => {
  const drives = await libraryFs.diskSpace()
  assert.equal(drives.length, 1)
  assert.deepEqual(drives[0].roots, [libraryFs.DEFAULT_DOWNLOAD_DIR])
  assert.ok(drives[0].total > 0)
})

await okAsync('addLibraryRoots (simulated pickFolder) unlocks delete for that root only', async () => {
  libraryFs.addLibraryRoots([tmpRoot])
  assert.deepEqual(picked(), [path.resolve(tmpRoot)])

  const { deleted, failed } = await libraryFs.deleteFiles([insideFile])
  assert.deepEqual(deleted, [insideFile])
  assert.deepEqual(failed, [])
  await assert.rejects(fs.access(insideFile))
})

await okAsync('diskSpace: one entry for the picked folder\'s drive, with free and total from the system', async () => {
  const drives = (await libraryFs.diskSpace()).filter((d) => d.roots.includes(path.resolve(tmpRoot)))
  assert.equal(drives.length, 1)
  assert.ok(drives[0].total > 0 && drives[0].free >= 0 && drives[0].free <= drives[0].total)
})

await okAsync('path outside registered roots still fails even after registration', async () => {
  const { deleted, failed } = await libraryFs.deleteFiles([outsideFile])
  assert.deepEqual(deleted, [])
  assert.equal(failed.length, 1)
  assert.equal(failed[0].code, libraryFs.NOT_ALLOWED)
  await fs.access(outsideFile) // still exists
})

await okAsync('a file that is already gone counts as deleted', async () => {
  const { deleted, failed } = await libraryFs.deleteFiles([insideFile])
  assert.deepEqual(deleted, [insideFile])
  assert.deepEqual(failed, [])
})

await okAsync('read-only picked video files cannot be deleted via isAllowedDeletePathReal, and deleteFiles blocks non-video extensions', async () => {
  const pickedDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shiru-libfs-picked-'))
  const pickedVideo = path.join(pickedDir, 'picked.mkv')
  const nonVideoInside = path.join(tmpRoot, 'notes.txt')
  await fs.writeFile(pickedVideo, 'x')
  await fs.writeFile(nonVideoInside, 'keep')
  try {
    libraryFs.registerPickedVideoFile(pickedVideo)
    assert.equal((await libraryFs.isAllowedVideoPathReal(pickedVideo)).allowed, true, 'playback allowed for picked video')
    assert.equal((await libraryFs.isAllowedDeletePathReal(pickedVideo)).allowed, false, 'delete denied for read-only picked video')
    const { deleted, failed } = await libraryFs.deleteFiles([nonVideoInside])
    assert.deepEqual(deleted, [])
    assert.equal(failed.length, 1)
    assert.equal(failed[0].code, libraryFs.NOT_ALLOWED)
    await fs.access(nonVideoInside)
  } finally {
    await fs.rm(pickedDir, { recursive: true, force: true })
    await fs.rm(nonVideoInside, { force: true })
  }
})

await okAsync('isAllowedExtensionPathReal allows only .js/.mjs/.json inside allowed roots', async () => {
  const extDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shiru-ext-root-'))
  const goodJs = path.join(extDir, 'index.js')
  const badSecret = path.join(extDir, 'secret.env')
  const outsideJs = path.join(outsideRoot, 'outside.js')
  const videoFolderJs = path.join(tmpRoot, 'sneaky.js')
  await fs.writeFile(goodJs, 'export default {}')
  await fs.writeFile(badSecret, 'SECRET=1')
  await fs.writeFile(outsideJs, 'export default {}')
  await fs.writeFile(videoFolderJs, 'export default {}')
  try {
    assert.equal((await libraryFs.isAllowedExtensionPathReal(goodJs, [extDir])).allowed, true)
    assert.equal((await libraryFs.isAllowedExtensionPathReal(badSecret, [extDir])).allowed, false)
    assert.equal((await libraryFs.isAllowedExtensionPathReal(outsideJs, [extDir])).allowed, false)
    assert.equal((await libraryFs.isAllowedExtensionPathReal(videoFolderJs)).allowed, false, 'video library roots are not extension roots')
    libraryFs.addExtensionRoots([extDir])
    assert.equal((await libraryFs.isAllowedExtensionPathReal(goodJs)).allowed, true, 'addExtensionRoots unlocks local extension dir')
  } finally {
    await fs.rm(extDir, { recursive: true, force: true })
    await fs.rm(outsideJs, { force: true })
    await fs.rm(videoFolderJs, { force: true })
  }
})

console.log('picked folders are kept between runs')
const storeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shiru-libfs-store-'))
const laterRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'shiru-libfs-later-'))
const savedRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'shiru-libfs-saved-'))
const savedFile = path.join(savedRoot, 'saved.mkv')
await fs.writeFile(savedFile, 'x')

await okAsync('a folder picked in an earlier run allows deleting after a restart', async () => {
  // The file an earlier run left behind: its picked folder, plus junk a damaged file could hold.
  new Store(storeDir, 'persist.json', {}).set('libraryRoots', [savedRoot, 42, null])
  libraryFs.loadLibraryRoots(new Store(storeDir, 'persist.json', {}))
  assert.ok(libraryFs.getRegisteredRoots().includes(path.resolve(savedRoot)))
  const { deleted, failed } = await libraryFs.deleteFiles([savedFile])
  assert.deepEqual(deleted, [savedFile])
  assert.deepEqual(failed, [])
})

await okAsync("a folder picked now is written to the store for the next run; the app's own download folder is not", async () => {
  libraryFs.addLibraryRoots([laterRoot])
  const reread = new Store(storeDir, 'persist.json', {}).get('libraryRoots')
  assert.ok(reread.includes(path.resolve(laterRoot)))
  assert.ok(!reread.includes(libraryFs.DEFAULT_DOWNLOAD_DIR))
  assert.ok(reread.includes(path.resolve(savedRoot)), 'earlier folders are kept')
})

await okAsync('picked extension folders are persisted and reloaded across restarts', async () => {
  const persistedExtDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shiru-libfs-ext-persist-'))
  const preExistingExtDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shiru-libfs-ext-reload-'))
  try {
    // 1. Verify addExtensionRoots writes to the store
    libraryFs.addExtensionRoots([persistedExtDir])
    const savedExts = new Store(storeDir, 'persist.json', {}).get('extensionRoots')
    assert.ok(Array.isArray(savedExts) && savedExts.includes(path.resolve(persistedExtDir)))
    // 2. Verify loadLibraryRoots genuinely reloads a folder that was NOT added in-memory yet
    assert.equal(libraryFs.getExtensionRoots().includes(path.resolve(preExistingExtDir)), false)
    new Store(storeDir, 'persist.json', {}).set('extensionRoots', [...savedExts, preExistingExtDir, 42, null])
    libraryFs.loadLibraryRoots(new Store(storeDir, 'persist.json', {}))
    assert.ok(libraryFs.getExtensionRoots().includes(path.resolve(preExistingExtDir)))
  } finally {
    await fs.rm(persistedExtDir, { recursive: true, force: true })
    await fs.rm(preExistingExtDir, { recursive: true, force: true })
  }
})

// Owner 2026-11-11: "doing anything as final is scary". The Library forgot every file it could not reach at a start (a drive not
// plugged in) and looked each one up again afterwards. Only a file gone from a folder that is there is gone.
console.log('a file is forgotten only when it is gone from a folder that is there')
await okAsync('there, gone, and not reachable', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shiru-libfs-exists-'))
  const file = path.join(dir, 'Show - 01.mkv')
  await fs.writeFile(file, 'x')
  assert.equal(await libraryFs.pathExists(file), true, 'a file that is there')
  assert.equal(await libraryFs.pathExists(path.join(dir, 'Show - 02.mkv')), false, 'gone from a folder that is there')
  assert.equal(await libraryFs.pathExists(path.join(dir, 'unplugged', 'Show - 03.mkv')), true, 'its folder is not there: not known to be gone')
  assert.equal(await libraryFs.pathExists(path.join(file, 'Show - 04.mkv')), true, 'its "folder" is not a folder: not known to be gone')
  const refused = async () => { throw Object.assign(new Error('refused'), { code: 'EACCES' }) }
  assert.equal(await libraryFs.pathExists(file, { access: refused }), true, 'a read that was refused says nothing')
  const busy = async () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }) }
  assert.equal(await libraryFs.pathExists(file, { access: busy }), true)
  await fs.rm(dir, { recursive: true, force: true })
})

await okAsync('B5-4: addAllowedPlayer registers local player, rejects UNC paths, and reloads from store', async () => {
  const playerDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shiru-libfs-player-'))
  const playerBin = path.join(playerDir, 'mpv.exe')
  await fs.writeFile(playerBin, 'fake-bin')
  try {
    assert.equal(libraryFs.addAllowedPlayer('\\\\attacker\\share\\evil.exe'), '', 'UNC player path must be rejected')
    const added = libraryFs.addAllowedPlayer(playerBin)
    assert.equal(added, path.resolve(playerBin))
    assert.ok(libraryFs.getAllowedPlayers().includes(path.resolve(playerBin)))
    assert.ok(libraryFs.getWebTorrentAllowlist().players.includes(path.resolve(playerBin)))
    const saved = new Store(storeDir, 'persist.json', {}).get('allowedPlayers')
    assert.ok(Array.isArray(saved) && saved.includes(path.resolve(playerBin)))
  } finally {
    await fs.rm(playerDir, { recursive: true, force: true })
  }
})

await fs.rm(storeDir, { recursive: true, force: true })
await fs.rm(laterRoot, { recursive: true, force: true })
await fs.rm(savedRoot, { recursive: true, force: true })

await fs.rm(tmpRoot, { recursive: true, force: true })
await fs.rm(outsideRoot, { recursive: true, force: true })

if (!process.exitCode) console.log(`\n${passed} passed`)

// Force-exit: the unawaited C:\ walk above may still be running in the background.
process.exit(process.exitCode || 0)
