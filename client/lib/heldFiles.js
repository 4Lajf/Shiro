import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import bencode from 'bencode'
import FSChunkStore from 'fs-chunk-store'
import { CACHE_FOLDER_NAME } from './writePlaces.js'
import { diskPaths, giveOwnPlaces, sanitizeWebTorrentPath } from './torrentFiles.js'
import { readSavedEntry } from './placeState.js'

/**
 * The app never changes the content of a file that another download it knows holds (security audit 2026-11-12, fourth pass:
 * a release that names a file exactly like another download's, or in other letter case, wrote its own bytes into it; the
 * video, subtitle or font then sat there under the trusted release's name).
 *
 * The rule, decided once, when a new download's file list arrives and before anything of it is opened:
 * - no file of it is held by another download: it is written where it was added, as always;
 * - every file it shares with another download is provably the same bytes in the same place (the two releases have the same
 *   pieces, piece length and files: the same content under another fingerprint): it shares the files, as it did before;
 * - otherwise the whole download goes into a folder of its own inside the folder it was added to, named after the release
 *   with "(separate copy <start of its fingerprint>)", so the viewer can tell what it is.
 *
 * "Another download it knows": one the engine has loaded (its exact files), and one in the finished list that is not loaded
 * (its top name: everything at or under that name counts as held, the list keeps no file names). A saved download that is
 * neither is not seen here.
 *
 * Why the same bytes are proven from the two releases' own lists, and not by reading the disk: the engine fixes a download's
 * folder in one step, when it builds its store, and that step cannot wait for a file to be read. So the same file posted
 * with another piece length cannot be proven the same, and is downloaded again into its own folder: a second copy, never a
 * changed file.
 *
 * Only a download with no saved folder is settled (the engine asks for it then). One that was saved stays in the folder its
 * record names, wherever that is: the decision is made once.
 *
 * The same goes for a file NO download the app knows holds (security audit 2026-11-12, fifth pass: the viewer's own
 * "my own video.mkv" in the download folder, another program's file, a download whose record is gone): any file that is
 * already at a new download's path was not made by that download, and its content is not changed either. Here the disk is
 * read, in two steps, because only the bytes can tell a half-finished download of this very release (which is resumed) from
 * somebody else's file of the same name:
 * - when the folder is chosen (`existingFileLook`, one piece read at most): a file longer than the release's, or whose first
 *   whole piece is neither the release's nor empty, is somebody else's, and the download goes into a folder of its own;
 * - before the first bytes of the download are written (`fitsRelease`, asked by the store once the engine has checked the
 *   pieces on disk): every piece of such a file must have passed the release's own check or be empty. If not, the whole
 *   download is moved into a folder of its own before anything is written.
 * A release added again whose files are complete has every piece pass: nothing is written, nothing is moved.
 */

const FOLDS_CASE = process.platform === 'win32' || process.platform === 'darwin'
const fold = (text) => FOLDS_CASE ? text.normalize('NFC').toLowerCase() : text

/**
 * The paths the file store makes for these files under a folder: the library's own rule, asked of the library (it only
 * computes them; nothing is opened until a file is read or written).
 * @param {string} folder @param {{ path: string, length: number }[]} files
 * @returns {string[]}
 */
export function storePaths (folder, files) {
  if (!files.length) return []
  // One piece as long as the whole release, so the library's table of pieces has a row per file and no more.
  const whole = Math.max(1, files.reduce((sum, file) => sum + (Number(file.length) || 0), 0))
  return new FSChunkStore(whole, { path: folder, files: files.map((file) => ({ path: file.path, length: Number(file.length) || 0 })) }).files.map((file) => file.path)
}

/** @typedef {{ pieceLength: number, hashes: string[], paths: string[], lengths: number[] }} Layout what a release puts where */

/** @param {any} torrent a torrent of the engine @param {string[]} paths @param {{ length: number }[]} [files] @returns {Layout | null} */
function layoutOfTorrent (torrent, paths, files = torrent.files) {
  // Before the engine has set a torrent up, `pieces` is still the list of its piece hashes; afterwards `_hashes` is.
  const hashes = Array.isArray(torrent._hashes) ? torrent._hashes : torrent.pieces
  if (!Array.isArray(hashes) || !hashes.length || !hashes.every((hash) => typeof hash === 'string')) return null
  return { pieceLength: Number(torrent.pieceLength), hashes, paths, lengths: files.map((file) => Number(file.length)) }
}

const text = (value) => typeof value === 'string' ? value : Buffer.from(value).toString('utf8')

/**
 * The same from a download's saved record (a finished download that is not loaded), read in one go: this is asked only when
 * a new download names a file of that very download.
 * @param {string} recordFolder the cache folder @param {string} hash @param {string} folder the download's folder
 * @returns {Layout | null}
 */
function layoutOfRecord (recordFolder, hash, folder) {
  try {
    const { info, ownPlaces } = bencode.decode(fs.readFileSync(path.join(recordFolder, hash)))
    const name = text(info['name.utf-8'] || info.name)
    // As the torrent library builds a file's path: the release's name, then the file's own parts,
    // with WebTorrent's `_`-sanitization applied to each segment.
    const files = (info.files || [info]).map((file) => ({
      path: sanitizeWebTorrentPath(path.join(path.sep, name, ...(info.files ? (file['path.utf-8'] || file.path).map(text) : [])).slice(1)),
      length: Number(file.length)
    }))
    if (ownPlaces) giveOwnPlaces(files)
    const pieces = Buffer.from(info.pieces)
    const hashes = Array.from({ length: pieces.length / 20 }, (_, index) => pieces.subarray(index * 20, index * 20 + 20).toString('hex'))
    return { pieceLength: Number(info['piece length']), hashes, paths: storePaths(folder, files), lengths: files.map((file) => file.length) }
  } catch (_) {
    return null
  }
}

/** Whether two releases put the same bytes in the same places: the same pieces, cut the same way, into the same files. */
export function sameLayout (a, b) {
  return !!a && !!b && a.pieceLength === b.pieceLength && a.hashes.length === b.hashes.length && a.paths.length === b.paths.length &&
    a.lengths.every((length, index) => length === b.lengths[index]) &&
    a.paths.every((filePath, index) => fold(path.resolve(filePath)) === fold(path.resolve(b.paths[index]))) &&
    a.hashes.every((hash, index) => hash === b.hashes[index])
}

/** @type {WeakMap<object, { folder: string, paths: string[] }>} A loaded download's paths, worked out once for its folder. */
const loadedPaths = new WeakMap()
function pathsOfLoaded (torrent) {
  const known = loadedPaths.get(torrent)
  if (known?.folder === torrent.path && known.paths.length === torrent.files.length) return known.paths
  const paths = storePaths(torrent.path, torrent.files)
  loadedPaths.set(torrent, { folder: torrent.path, paths })
  return paths
}

/**
 * Where a download that is not loaded has its files: everything at or under its name.
 * A release of one file is that file (written under its name as WebTorrent + the store clean it); one of many is a folder of that name.
 * @param {string} folder @param {string} name
 */
function topsOf (folder, name) {
  const safeName = sanitizeWebTorrentPath(name)
  return [...new Set([
    path.resolve(folder, safeName),
    ...storePaths(folder, [{ path: safeName, length: 1 }]),
    path.resolve(folder, name),
    ...storePaths(folder, [{ path: name, length: 1 }])
  ])]
}

/**
 * The downloads the app knows, other than this one, each with what it holds.
 * @param {any} client the engine @param {string} ownHash
 * @returns {{ hash: string, name: string, paths?: string[], tops?: string[], layout: () => Layout | null }[]}
 */
export function knownHolders (client, ownHash) {
  const holders = []
  const loaded = new Set()
  for (const other of client?.torrents || []) {
    if (!other?.infoHash || other.destroyed) continue
    loaded.add(other.infoHash)
    // No file list yet: it holds nothing so far, and is settled itself when its list arrives.
    if (other.infoHash === ownHash || !other.path || !other.store || !other.files?.length) continue
    const paths = pathsOfLoaded(other)
    holders.push({ hash: other.infoHash, name: String(other.name || ''), paths, layout: () => layoutOfTorrent(other, paths) })
  }
  for (const [hash, row] of client?.finished?.rows || []) {
    if (hash === ownHash || loaded.has(hash) || !row?.name || !row.folder) continue
    holders.push({ hash, name: row.name, tops: topsOf(row.folder, row.name), layout: () => layoutOfRecord(path.join(client.torrentPath || row.folder, CACHE_FOLDER_NAME), hash, row.folder) })
  }
  // What came from TorBox has no pieces to compare. The torrent of that very release goes on with the files.
  for (const one of client?.torboxKept?.holders() || []) if (one.hash !== ownHash && !loaded.has(one.hash)) holders.push({ ...one, layout: () => null })
  return holders
}

/**
 * A look-up of held places. A place is known by its text and by what the disk makes of its folder (a link to a folder, or
 * another spelling of it, is that folder).
 * @param {ReturnType<typeof knownHolders>} holders
 */
function heldPlaces (holders) {
  /** @type {Map<string, string | null>} */
  const realFolders = new Map()
  /** A folder as the disk has it; one that is not there is its parent as the disk has it, plus its own name. */
  const realFolder = (dir) => {
    if (realFolders.has(dir)) return realFolders.get(dir)
    let real = null
    try { real = fs.realpathSync.native(dir) } catch (_) {
      const parent = path.dirname(dir)
      const above = parent === dir ? null : realFolder(parent)
      real = above && path.join(above, path.basename(dir))
    }
    realFolders.set(dir, real)
    return real
  }
  const keysOf = (filePath) => {
    const whole = path.resolve(filePath)
    const dir = path.dirname(whole)
    const real = realFolder(dir)
    return real && fold(real) !== fold(dir) ? [fold(whole), fold(path.join(real, path.basename(whole)))] : [fold(whole)]
  }
  /** @type {Map<string, any>} */
  const files = new Map()
  /** @type {[string, any][]} */
  const tops = []
  for (const holder of holders) {
    for (const filePath of holder.paths || []) for (const key of keysOf(filePath)) if (!files.has(key)) files.set(key, holder)
    for (const top of holder.tops || []) for (const key of keysOf(top)) tops.push([key, holder])
  }
  /** The holder of a place, or null. @param {string} filePath */
  return (filePath) => {
    for (const key of keysOf(filePath)) {
      if (files.has(key)) return files.get(key)
      for (const [top, holder] of tops) if (key === top || key.startsWith(top + path.sep)) return holder
    }
    return null
  }
}

/**
 * Of the downloads the app's lists named at its start, those the engine does not hold yet: what their saved entries say they hold. Null while
 * one of these cannot be read.
 * @param {any} client the engine @param {string} ownHash @param {Set<string>} [leaving] downloads that are not asked about
 */
async function holdersNotLoaded (client, ownHash, leaving = new Set()) {
  const isLoaded = (torrent) => !torrent.destroyed && torrent.files?.length
  const loading = (client.torrents || []).filter((torrent) => torrent.infoHash && !isLoaded(torrent)).map((torrent) => torrent.infoHash)
  const isKnown = (hash) => client.finished?.rows.has(hash) || client.completed?.some((row) => row?.infoHash === hash && row.folder) ||
    client.torrents?.some((torrent) => torrent.infoHash === hash && isLoaded(torrent))
  const holders = []
  for (const hash of new Set([...(client._named || []), ...loading])) {
    if (hash === ownHash || leaving.has(hash) || isKnown(hash)) continue
    const { entry, state } = await readSavedEntry(client.torrentCache, hash)
    if (state === 'held') return null
    if (entry?.files?.length) holders.push({ hash, name: String(entry.name || ''), paths: storePaths(client.folderOf(entry), entry.files), layout: () => null })
  }
  return holders
}

/**
 * The files of a release that the app may delete without being asked for them by name: the ones this download made itself. A file that
 * was there before it stays, and so does one that another download holds, or that came from TorBox or the Download Server for this very
 * release. What is not known to be its own (an entry that says nothing of it, a list that cannot be read) stays as well.
 * @param {any} client the engine @param {string} hash the release @param {string} folder its download folder
 * @param {{ path?: string }[]} files its files, in its own order @param {Iterable<number>} [made] the files it made
 * @returns {Promise<{ path?: string }[]>}
 */
export async function ownFiles (client, hash, folder, files, made = []) {
  const own = new Set(made)
  if (!own.size) return []
  const kept = client.torboxKept ? await client.torboxKept.inTurn(() => client.torboxKept.holders()) : []
  if (client.torboxKept?.isHeld) return []
  const later = await holdersNotLoaded(client, hash)
  if (!later) return []
  const stopped = (client.completed || []).filter((row) => row?.infoHash !== hash && row?.name && row.folder)
  const holderOf = heldPlaces([
    ...knownHolders(client, hash),
    ...later,
    ...kept.filter((one) => one.hash === hash),
    ...stopped.map((row) => ({ hash: row.infoHash, name: row.name, tops: topsOf(row.folder, row.name), layout: () => null }))
  ])
  return files.filter((file, index) => own.has(index) && !diskPaths(folder, file?.path).some((place) => holderOf(place)))
}

/**
 * The files of a release the viewer deletes that no other download the app lists uses. One row of the lists names only its top folder,
 * which two releases can have in common: its saved entry then says which files are its own.
 * @param {any} client the engine @param {string} hash the release @param {string} folder its download folder
 * @param {{ path?: string }[]} files @param {Set<string>} [leaving] downloads that are deleted together with it
 * @returns {Promise<{ free: { path?: string }[], users: string[] } | null>} `users`: the downloads that use the others; null while it cannot
 *   be known
 */
export async function filesOthersUse (client, hash, folder, files, leaving = new Set()) {
  const later = await holdersNotLoaded(client, hash, leaving)
  if (!later) return null
  const known = knownHolders(client, hash)
  const exactly = new Set(known.filter((one) => one.paths).map((one) => one.hash))
  const stopped = (client.completed || []).filter((row) => row?.infoHash !== hash && row?.name && row.folder)
    .map((row) => ({ hash: row.infoHash, name: row.name, tops: topsOf(row.folder, row.name) }))
  const placesOf = new Map(files.map((file) => [file, diskPaths(folder, file?.path)]))
  const holders = []
  for (const one of [...known, ...later, ...stopped]) {
    if (leaving.has(one.hash)) continue
    if (!one.tops) { holders.push(one); continue }
    const isUnder = heldPlaces([one])
    if (![...placesOf.values()].flat().some((place) => isUnder(place))) continue
    const { entry, state } = await readSavedEntry(client.torrentCache, one.hash)
    if (state === 'held') return null
    if (entry?.files?.length) holders.push({ hash: one.hash, name: one.name, paths: storePaths(client.folderOf(entry), entry.files) })
    else if (!exactly.has(one.hash)) holders.push(one)
  }
  const holderOf = heldPlaces(holders)
  const users = new Set()
  const free = files.filter((file) => {
    const holder = placesOf.get(file).map((place) => fs.existsSync(place) && holderOf(place)).find(Boolean)
    if (holder) users.add(holder.name || 'another download')
    return !holder
  })
  return { free, users: [...users] }
}

/**
 * The folder name for a download kept apart: the release's name (without what a folder name cannot hold, and kept short),
 * then what it is and the start of its fingerprint.
 * @param {string} name the release's name @param {string} mark the start of its fingerprint @param {boolean} [oneFile]
 */
export function separateFolderName (name, mark, oneFile = false) {
  let clean = String(name || '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
  // A release of one file is named like the file: the folder goes without its ending.
  if (oneFile) clean = clean.replace(/\.[A-Za-z0-9]{1,5}$/, '')
  clean = clean.slice(0, 60).replace(/[. ]+$/, '').trim()
  return `${clean ? clean + ' ' : ''}(separate copy ${mark})`
}

/** Stands for whoever put a file there that no download the app knows holds (the viewer, another program). */
const SOMEBODY = Object.freeze({ name: '', layout: () => null })

/**
 * A first look at a file that is already where a new download would write one: can it be this release's own (whole, or
 * half-finished), or is it plainly somebody else's? One piece is read at most.
 * - 'absent': nothing is there;
 * - 'foreign': it is longer than the release's file, or its first whole piece holds bytes that are not the release's
 *   (a half-finished download holds whole checked pieces and nothing else);
 * - 'maybe': what was read fits. The store checks every piece before the first write (`fitsRelease`).
 * @param {string} filePath
 * @param {{ length: number, offset: number, pieceLength: number, hashes: string[] }} of the release's file: its length, where it
 *   starts in the release, the release's piece length and piece hashes
 * @returns {'absent' | 'foreign' | 'maybe'}
 */
export function existingFileLook (filePath, { length, offset, pieceLength, hashes }) {
  let size
  try { const stat = fs.statSync(filePath); if (!stat.isFile()) return 'foreign'; size = stat.size } catch (_) { return 'absent' }
  if (size > length) return 'foreign'
  if (!size) return 'maybe'
  const piece = Math.ceil(offset / pieceLength)
  const start = piece * pieceLength - offset
  // No whole piece inside the file (a small file), or pieces too large to read in one go here: left to the full check.
  if (start + pieceLength > length || pieceLength > 16 * 1024 * 1024 || typeof hashes?.[piece] !== 'string') return 'maybe'
  let fd = null
  try {
    fd = fs.openSync(filePath, 'r')
    const bytes = Buffer.alloc(pieceLength)
    const read = fs.readSync(fd, bytes, 0, pieceLength, start)
    const present = bytes.subarray(0, read)
    if (!present.some((byte) => byte !== 0)) return 'maybe'
    // Bytes in a piece that is not all there: no download leaves that (it writes whole checked pieces).
    if (read < pieceLength) return 'foreign'
    return createHash('sha1').update(present).digest('hex') === hashes[piece] ? 'maybe' : 'foreign'
  } catch (_) {
    return 'foreign'
  } finally {
    if (fd !== null) try { fs.closeSync(fd) } catch (_) {}
  }
}

/**
 * Whether a file that was already there fits the release: every piece of it has passed the release's own check, or is empty
 * (not there yet). Asked before the first write, when the engine has checked the pieces on disk.
 * @param {string} filePath
 * @param {{ length: number, pieces: { from: number, to: number, held: boolean }[] }} of the file's length in the release, and
 *   for each piece that touches the file: its bytes' place in the file and whether the piece passed the check
 * @returns {Promise<boolean>}
 */
export async function fitsRelease (filePath, { length, pieces }) {
  let handle = null
  try {
    handle = await fs.promises.open(filePath, 'r')
    if ((await handle.stat()).size > length) return false
    const block = Buffer.alloc(1024 * 1024)
    for (const { from, to, held } of pieces) {
      if (held) continue
      for (let at = from; at < to;) {
        const { bytesRead } = await handle.read(block, 0, Math.min(block.length, to - at), at)
        if (!bytesRead) break
        if (block.subarray(0, bytesRead).some((byte) => byte !== 0)) return false
        at += bytesRead
      }
    }
    return true
  } catch (error) {
    return error?.code === 'ENOENT'
  } finally {
    await handle?.close().catch(() => {})
  }
}

/**
 * A folder of its own for a download, inside the folder it was added to, in which none of its files is there yet.
 * @param {any} torrent @param {string} folder @param {{ path: string, length: number }[]} files
 * @returns {string | null} null when each of the three names is taken
 */
export function freeSeparateFolder (torrent, folder, files) {
  const hash = String(torrent?.infoHash || '')
  for (const length of [8, 16, 40]) {
    const candidate = path.join(folder, separateFolderName(torrent?.name, hash.slice(0, length), files.length === 1))
    if (!storePaths(candidate, files).some((filePath) => fs.existsSync(filePath))) return candidate
  }
  return null
}

/**
 * Where a new download is written.
 * @param {any} torrent the engine's torrent (its file list has just arrived)
 * @param {string} folder the folder it was added to
 * @param {{ path: string, length: number }[]} files its files, as the engine lists them
 * @param {{ foreign?: (filePath: string, index: number) => boolean }} [o] `foreign`: whether a file that is already at this
 *   path is plainly somebody else's (`existingFileLook`)
 * @returns {{ folder: string, moved: boolean, because?: string, shared?: string, refused?: number[] }}
 *   `because`: the name of a download that holds one of its files ('' when the file is nobody's the app knows); `shared`: the
 *   one it shares its files with; `refused`: files that are held even in a folder of its own (someone made downloads to sit
 *   in each): never written.
 */
export function settleFolder (torrent, folder, files, { foreign = () => false } = {}) {
  if (!files?.length) return { folder, moved: false }
  const holders = knownHolders(torrent?.client, torrent?.infoHash)
  const holderOf = heldPlaces(holders)
  const heldIn = (candidate) => {
    const paths = storePaths(candidate, files)
    /** @type {Map<number, any>} */
    const held = new Map()
    paths.forEach((filePath, index) => { const holder = holderOf(filePath) || (foreign(filePath, index) ? SOMEBODY : null); if (holder) held.set(index, holder) })
    return { paths, held }
  }
  const first = heldIn(folder)
  if (!first.held.size) return { folder, moved: false }
  const others = [...new Set(first.held.values())]
  const own = layoutOfTorrent(torrent, first.paths, files)
  if (others.every((holder) => sameLayout(own, holder.layout()))) return { folder, moved: false, shared: others[0].name }
  const because = others[0].name
  const hash = String(torrent.infoHash || '')
  let last = null
  // The start of the fingerprint, then more of it, then all of it: a folder of that name could itself be held only by a
  // download made to sit there.
  for (const length of [8, 16, 40]) {
    const candidate = path.join(folder, separateFolderName(torrent.name, hash.slice(0, length), files.length === 1))
    last = { candidate, ...heldIn(candidate) }
    if (!last.held.size) return { folder: candidate, moved: true, because }
  }
  return { folder: last.candidate, moved: true, because, refused: [...last.held.keys()] }
}
