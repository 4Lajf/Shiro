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
import nodeFs from 'node:fs'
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
const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'shiro-libfs-'))
const outsideRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'shiro-libfs-outside-'))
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

// A file on a drive that is away counted as deleted: the Library forgot it and marked its episode "not again", with the file still there.
await okAsync('a file whose drive is not connected is a failure with its reason, never deleted; one gone with its folder is gone', async () => {
  const away = async (root, file) => {
    libraryFs.addLibraryRoots([root])
    const { deleted, failed } = await libraryFs.deleteFiles([file])
    assert.deepEqual(deleted, [], file)
    assert.deepEqual(failed, [{ path: file, message: 'The drive this file is on is not connected', code: libraryFs.NOT_CONNECTED }])
    const check = await libraryFs.isAllowedDeletePathReal(file)
    assert.deepEqual([check.allowed, check.notFound, check.notConnected], [false, undefined, true])
  }
  if (process.platform === 'win32') {
    const letters = [...'QRSTUVWXYZ']
    const there = await Promise.all(letters.map((l) => fs.stat(l + ':\\').then(() => true, () => false)))
    const free = letters[there.indexOf(false)]
    if (free) await away(free + ':\\Anime', free + ':\\Anime\\Show\\Show - 01.mkv')
  }
  // A Library folder that is a link to a place on another drive, and that drive is away.
  const behind = await fs.mkdtemp(path.join(os.tmpdir(), 'shiro-libfs-behind-'))
  const link = path.join(tmpRoot, 'linked')
  await fs.symlink(behind, link, 'junction')
  await fs.rm(behind, { recursive: true, force: true })
  await away(link, path.join(link, 'Show', 'Show - 01.mkv'))
  await fs.unlink(link)
  // The whole show folder removed by hand from a drive that is there.
  const gone = path.join(tmpRoot, 'Show', 'Season 1', 'Show - 01.mkv')
  const { deleted, failed } = await libraryFs.deleteFiles([gone])
  assert.deepEqual([deleted, failed], [[gone], []])
})

await okAsync('read-only picked video files cannot be deleted via isAllowedDeletePathReal, and deleteFiles blocks non-video extensions', async () => {
  const pickedDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shiro-libfs-picked-'))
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
  const extDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shiro-ext-root-'))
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
const storeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shiro-libfs-store-'))
const laterRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'shiro-libfs-later-'))
const savedRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'shiro-libfs-saved-'))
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
  const persistedExtDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shiro-libfs-ext-persist-'))
  const preExistingExtDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shiro-libfs-ext-reload-'))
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
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shiro-libfs-exists-'))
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

// A network folder that is not among the picked ones (they can be unread at a start) was left out of a listing in silence: it read
// as an empty folder, and the Library forgot every file in it.
await okAsync('a network folder that was not picked is never read, and is named as not looked at', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shiro-libfs-unpicked-'))
  const share = '\\\\shiro-selftest.invalid\\anime'
  await fs.writeFile(path.join(dir, 'Show - 01.mkv'), 'v')
  await fs.writeFile(path.join(dir, 'Show - 01.pol.m4a'), 'a')
  const { readdir } = fs
  const read = []
  fs.readdir = (folder, ...rest) => { read.push(String(folder)); return readdir(folder, ...rest) }
  try {
    for (const list of [libraryFs.listVideoFiles, libraryFs.listAudioFiles]) {
      const { files, errors } = await list([dir, share])
      assert.equal(files.length, 1, 'the other folder is listed')
      assert.deepEqual(errors.map((err) => err.root), [path.resolve(share)])
    }
    assert.ok(read.includes(path.resolve(dir)))
    assert.equal(read.some((folder) => folder.includes('shiro-selftest.invalid')), false, 'nothing was asked of the network folder')
  } finally {
    fs.readdir = readdir
    await fs.rm(dir, { recursive: true, force: true })
  }
})

await okAsync('B5-4: addAllowedPlayer registers local player, rejects UNC paths, and reloads from store', async () => {
  const playerDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shiro-libfs-player-'))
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

await okAsync('listVideoFiles and listAudioFiles skip _misc/Extras and isAllowedAudioPathReal honors registered roots', async () => {
  const mediaRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'shiro-libfs-media-'))
  const seasonDir = path.join(mediaRoot, 'My Gift Lvl 9999 Unlimited Gacha', 'Season 01')
  const extrasDir = path.join(mediaRoot, 'My Gift Lvl 9999 Unlimited Gacha', 'Extras')
  const miscDir = path.join(mediaRoot, '_misc')
  const ignoredDir = path.join(mediaRoot, 'CustomArchive')
  await fs.mkdir(seasonDir, { recursive: true })
  await fs.mkdir(extrasDir, { recursive: true })
  await fs.mkdir(miscDir, { recursive: true })
  await fs.mkdir(ignoredDir, { recursive: true })
  const epVid = path.join(seasonDir, 'Show - S01E01.mkv')
  const epAud = path.join(seasonDir, 'Show - S01E01 [VPL].pol.m4a')
  const extraVid = path.join(extrasDir, 'NCOP.mkv')
  const miscVid = path.join(miscDir, 'clip.mkv')
  const markerVid = path.join(ignoredDir, 'archived.mkv')
  await fs.writeFile(epVid, 'v')
  await fs.writeFile(epAud, 'a')
  await fs.writeFile(extraVid, 'e')
  await fs.writeFile(miscVid, 'm')
  await fs.writeFile(path.join(ignoredDir, '.ignore'), '')
  await fs.writeFile(markerVid, 'x')
  try {
    const vids = await libraryFs.listVideoFiles([mediaRoot])
    assert.deepEqual(vids.files.map((f) => f.path), [epVid])
    const auds = await libraryFs.listAudioFiles([mediaRoot])
    assert.deepEqual(auds.files.map((f) => f.path), [epAud])
    assert.equal((await libraryFs.isAllowedAudioPathReal(epAud)).allowed, false, 'audio outside registered roots blocked')
    libraryFs.addLibraryRoots([mediaRoot])
    assert.equal((await libraryFs.isAllowedAudioPathReal(epAud)).allowed, true, 'audio inside registered root allowed')
  } finally {
    await fs.rm(mediaRoot, { recursive: true, force: true })
  }
})

console.log('the app\'s own settings file is never lost to a bad read')
/** The file is there and every read of it is refused, as when another program holds it, until `free` is called. */
async function heldFile () {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shiro-store-'))
  const file = path.join(dir, 'persist.json')
  await fs.writeFile(file, JSON.stringify({ libraryRoots: [savedRoot], angle: 'gl' }))
  const real = nodeFs.readFileSync
  nodeFs.readFileSync = (name, ...rest) => {
    if (name === file) throw Object.assign(new Error('resource busy'), { code: 'EBUSY' })
    return real(name, ...rest)
  }
  return { dir, file, free: () => { nodeFs.readFileSync = real } }
}
const onDisk = async (file) => JSON.parse(await fs.readFile(file, 'utf8'))

await okAsync('a settings file that could not be read is left alone, and what was set meanwhile is added once it can be', async () => {
  const held = await heldFile()
  try {
    const store = new Store(held.dir, 'persist.json', { angle: 'default' })
    let late = 0
    store.onReadLate(() => { late++ })
    assert.equal(store.get('angle'), 'default')
    store.set('windowState', { isMaximized: true })
    assert.deepEqual(await onDisk(held.file), { libraryRoots: [savedRoot], angle: 'gl' }, 'nothing is written over it')
    assert.deepEqual(store.get('windowState'), { isMaximized: true })
    held.free()
    assert.deepEqual(store.get('libraryRoots'), [savedRoot])
    assert.equal(late, 1)
    store.set('crashes', [1])
    assert.deepEqual(await onDisk(held.file), { angle: 'gl', libraryRoots: [savedRoot], windowState: { isMaximized: true }, crashes: [1] })
  } finally {
    held.free()
    await fs.rm(held.dir, { recursive: true, force: true })
  }
})

await okAsync('a folder picked while the file could not be read does not replace the folders in it', async () => {
  const held = await heldFile()
  const earlier = path.join(held.dir, 'picked earlier')
  const picked = path.join(held.dir, 'picked now')
  await fs.writeFile(held.file, JSON.stringify({ libraryRoots: [earlier] }))
  try {
    libraryFs.loadLibraryRoots(new Store(held.dir, 'persist.json', {}))
    assert.ok(!libraryFs.getRegisteredRoots().includes(earlier))
    held.free()
    libraryFs.addLibraryRoots([picked])
    assert.ok(libraryFs.getRegisteredRoots().includes(earlier), 'the earlier folder is allowed again')
    const saved = (await onDisk(held.file)).libraryRoots
    assert.ok(saved.includes(earlier) && saved.includes(picked))
  } finally {
    held.free()
    await fs.rm(held.dir, { recursive: true, force: true })
  }
})

await okAsync('a damaged file is kept beside the new one; a missing one starts fresh', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shiro-store-'))
  try {
    const broken = '{"libraryRoots": ["D:'
    await fs.writeFile(path.join(dir, 'persist.json'), broken)
    const store = new Store(dir, 'persist.json', { angle: 'default' })
    store.set('angle', 'gl')
    assert.deepEqual(await onDisk(path.join(dir, 'persist.json')), { angle: 'gl' })
    const kept = (await fs.readdir(dir)).filter((name) => name.startsWith('persist.json.unreadable-'))
    assert.equal(kept.length, 1)
    assert.equal(await fs.readFile(path.join(dir, kept[0]), 'utf8'), broken)
    new Store(dir, 'new.json', {}).set('a', 1)
    assert.deepEqual(await onDisk(path.join(dir, 'new.json')), { a: 1 })
    assert.equal((await fs.readdir(dir)).length, 3, 'no copy of a file that was not there')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

await okAsync('a saved folder whose drive is away at the first start is allowed at a later one, and only that folder', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shiro-seed-'))
  const there = path.join(dir, 'there')
  const away = path.join(dir, 'drive', 'Anime')
  const other = path.join(dir, 'other')
  await fs.mkdir(there)
  await fs.mkdir(other)
  const start = () => libraryFs.loadLibraryRoots(new Store(dir, 'persist.json', {}))
  try {
    start()
    await libraryFs.seedWebTorrentAllowlistOnce({ torrentPathNew: there, seasonal: { downloadPath: away }, playerPath: path.join(dir, 'drive', 'mpv.exe') })
    assert.ok(libraryFs.getRegisteredRoots().includes(there))
    assert.ok(!libraryFs.getRegisteredRoots().includes(away))
    await fs.mkdir(away, { recursive: true })
    await fs.writeFile(path.join(dir, 'drive', 'mpv.exe'), 'x')
    start()
    await libraryFs.seedWebTorrentAllowlistOnce({ torrentPathNew: other })
    assert.ok(libraryFs.getRegisteredRoots().includes(away), 'the drive is back')
    assert.ok(libraryFs.getAllowedPlayers().includes(path.join(dir, 'drive', 'mpv.exe')))
    assert.ok(!libraryFs.getRegisteredRoots().includes(other), 'the page is not asked a second time')
    assert.ok((await onDisk(path.join(dir, 'persist.json'))).libraryRoots.includes(away), 'and kept')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

await okAsync('a listing: every video a download can bring, once, without what lies behind a link, which is named', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shiro-libfs-list-'))
  const other = await fs.mkdtemp(path.join(os.tmpdir(), 'shiro-libfs-else-'))
  try {
    const inner = path.join(dir, 'Downloads')
    await fs.mkdir(inner)
    await fs.mkdir(path.join(dir, 'System Volume Information'))
    for (const file of [path.join(dir, '01.mkv'), path.join(inner, '02.ogm'), path.join(inner, '03.mpg'), path.join(inner, '03.m4a'), path.join(dir, 'System Volume Information', 'x.mkv'), path.join(other, '04.mkv')]) await fs.writeFile(file, 'x')
    const link = path.join(dir, 'Moved')
    await fs.symlink(other, link, 'junction')
    const { files, errors, skipped } = await libraryFs.listVideoFiles([dir, inner])
    assert.deepEqual(files.map((file) => path.relative(dir, file.path)).sort(), ['01.mkv', path.join('Downloads', '02.ogm'), path.join('Downloads', '03.mpg')])
    assert.deepEqual([errors, skipped], [[], [link]])
    assert.deepEqual((await libraryFs.listAudioFiles([inner])).files.map((file) => path.basename(file.path)), ['03.m4a'])
    libraryFs.addLibraryRoots([dir])
    const old = path.join(inner, '02.ogm')
    const sound = path.join(inner, '03.m4a')
    const { deleted, failed } = await libraryFs.deleteFiles([old, sound])
    assert.deepEqual([deleted, failed.map((one) => one.code)], [[old], [libraryFs.NOT_ALLOWED]])
    await fs.access(path.join(other, '04.mkv'))
    await fs.unlink(link)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
    await fs.rm(other, { recursive: true, force: true })
  }
})

ok('a folder whose name ends in a dot is named so that other programs find it', () => {
  assert.equal(libraryFs.exactPath('D:\\A\\Show.\\01.mkv', 'win32'), '\\\\?\\D:\\A\\Show.\\01.mkv')
  assert.equal(libraryFs.exactPath('D:\\A\\...Show\\01.mkv', 'win32'), 'D:\\A\\...Show\\01.mkv')
  assert.equal(libraryFs.exactPath('/a/Show./01.mkv', 'linux'), '/a/Show./01.mkv')
})

await fs.rm(storeDir, { recursive: true, force: true })
await fs.rm(laterRoot, { recursive: true, force: true })
await fs.rm(savedRoot, { recursive: true, force: true })

await fs.rm(tmpRoot, { recursive: true, force: true })
await fs.rm(outsideRoot, { recursive: true, force: true })

if (!process.exitCode) console.log(`\n${passed} passed`)

// Force-exit: the unawaited C:\ walk above may still be running in the background.
process.exit(process.exitCode || 0)
