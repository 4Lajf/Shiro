import { createHash, createPublicKey, verify } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { UPDATE_KEYS } from './updateKeys.js'

/**
 * Shiro's own check of an update, with no certificate (owner 2026-11-12: "can you do like hashing checking etc instead of
 * certificate").
 *
 * The update library checks a downloaded installer only against the hash written in the update list, and both come from
 * the same release page: whoever can replace the file can replace the list. So beside each installer the owner publishes
 * a short NOTE, `<installer's name>.sig`, signed on his own computer:
 *
 *   shiro-update 1
 *   version 6.5.0
 *   file win-Shiro-v6.5.0-installer.exe
 *   size 104857600
 *   sha512 <128 hex digits>
 *   ---
 *   <the Ed25519 signature of the five lines above, base64>
 *
 * The version and the name are signed with the hash, so an old signed installer cannot be offered as a new version and
 * another file's note cannot stand in for this one. The update list needs no signature: it can only point at files, and a
 * file counts only with a valid note for that very version and name.
 *
 * The app holds the public halves of the keys (updateKeys.js). With none there the check is off and updates are taken as
 * before.
 */

/** What the viewer reads when an update did not pass. */
export const UPDATE_REFUSED = 'This update could not be checked and was not installed.'

/** What the viewer reads when the check itself could not be made now: nothing is wrong with the update as far as is known. */
export const UPDATE_LATER = 'The update could not be checked right now. Shiro will try again later.'

/** What the viewer reads when a newer version took the place of the one he asked for. */
export const UPDATE_NEWER = 'A newer update is being downloaded. Shiro will tell you when it is ready.'

/** A note is five short lines and a signature; anything longer is not one. */
export const NOTE_LIMIT = 4096
const NOTE_HEAD = 'shiro-update 1'
const RELEASES = 'https://github.com/4Lajf/Shiro/releases/download'
/** Ed25519 public keys are 32 bytes; this is what stands before them in the standard wrapping Node reads. */
const SPKI_HEAD = Buffer.from('302a300506032b6570032100', 'hex')

/**
 * The five signed lines of a note, each ended by a line feed.
 * @param {{ version: string, file: string, size: number, sha512: string }} of
 * @returns {string}
 */
export function noteLines ({ version, file, size, sha512 }) {
  return `${NOTE_HEAD}\nversion ${version}\nfile ${file}\nsize ${size}\nsha512 ${sha512}\n`
}

/**
 * Reads a note. Strict: exactly the form above, nothing more and nothing less.
 * @param {string} text
 * @returns {{ version: string, file: string, size: number, sha512: string, signed: Buffer, signature: Buffer } | null}
 */
export function parseNote (text) {
  if (typeof text !== 'string' || !text || Buffer.byteLength(text) > NOTE_LIMIT) return null
  const m = /^shiro-update 1\nversion ([0-9A-Za-z.+-]{1,100})\nfile ([^\x00-\x1f\x7f/\\]{1,300})\nsize (0|[1-9][0-9]{0,15})\nsha512 ([0-9a-f]{128})\n---\n([A-Za-z0-9+/]{86}==)\n?$/.exec(text)
  if (!m) return null
  const [, version, file, size, sha512, signature] = m
  // A name is one file's name: no folder, no way up.
  if (file !== path.posix.basename(file) || file !== path.win32.basename(file) || file === '.' || file === '..') return null
  const fields = { version, file, size: Number(size), sha512 }
  return { ...fields, signed: Buffer.from(noteLines(fields)), signature: Buffer.from(signature, 'base64') }
}

/**
 * A key of updateKeys.js as Node's key object; null when the text is not one.
 * @param {string} text base64 of the key's 32 bytes
 */
export function publicKeyOf (text) {
  try {
    const raw = Buffer.from(String(text), 'base64')
    if (raw.length !== 32 || raw.toString('base64') !== text) return null
    return createPublicKey({ key: Buffer.concat([SPKI_HEAD, raw]), format: 'der', type: 'spki' })
  } catch {
    return null
  }
}

/**
 * The note's fields when one of the keys signed it, else null.
 * @param {string} text
 * @param {readonly string[]} keys
 */
export function verifyNote (text, keys) {
  const note = parseNote(text)
  if (!note || note.signature.length !== 64) return null
  for (const key of keys) {
    const publicKey = publicKeyOf(key)
    try {
      if (publicKey && verify(null, note.signed, publicKey, note.signature)) return { version: note.version, file: note.file, size: note.size, sha512: note.sha512 }
    } catch {}
  }
  return null
}

/**
 * A file's size and SHA-512, read once from start to end.
 * @param {string} file
 * @returns {Promise<{ size: number, sha512: string }>}
 */
export function hashFile (file) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha512')
    let size = 0
    createReadStream(file)
      .on('data', (chunk) => { size += chunk.length; hash.update(chunk) })
      .on('error', reject)
      .on('end', () => resolve({ size, sha512: hash.digest('hex') }))
  })
}

/** Where an installer's note is published: beside the installer, on our own release page. */
export function noteAddress (version, file) {
  return `${RELEASES}/v${encodeURIComponent(version)}/${encodeURIComponent(file)}.sig`
}

/**
 * Fetches a note's text; gives up on anything that is not a small file. `answered` on its error: the release page did answer, and
 * there is no note (or something that is none); without it nothing is known (no connection, a busy server).
 */
async function fetchNoteText (address) {
  const response = await fetch(address, { redirect: 'follow', signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw Object.assign(new Error(`no note (${response.status})`), { answered: response.status === 404 || response.status === 410 })
  if (Number(response.headers.get('content-length')) > NOTE_LIMIT) throw Object.assign(new Error('not a note: too long'), { answered: true })
  let length = 0
  const parts = []
  for await (const part of response.body) {
    length += part.length
    if (length > NOTE_LIMIT) throw Object.assign(new Error('not a note: too long'), { answered: true })
    parts.push(part)
  }
  return Buffer.concat(parts).toString('utf8')
}

/**
 * The check the updater asks twice: when an installer has been downloaded (before the viewer is told an update is ready)
 * and right before it is started (it lay on disk in between).
 *
 * @param {{ keys?: readonly string[], fetchNote?: (address: string) => Promise<string>, remove?: (file: string) => Promise<void>, log?: (...args: any[]) => void }} [with_]
 */
export function makeUpdateGate ({ keys = UPDATE_KEYS, fetchNote = fetchNoteText, remove = (file) => rm(file, { force: true }), log = () => {} } = {}) {
  const active = keys.length > 0
  /** The installer that passed: its path and what its note says of it. */
  let passed = null

  /** Deletes the installer and says no. */
  async function refuse (file, why) {
    passed = null
    log('update refused:', why)
    if (file) await remove(file).catch(() => {})
    return { ok: false, checked: true, why }
  }

  return {
    /** False while updateKeys.js holds no key: nothing below reads, fetches or deletes anything then. */
    active,
    /**
     * @param {{ version?: string, downloadedFile?: string }} info the update library's "downloaded" event
     * @returns {Promise<{ ok: boolean, checked: boolean, later?: boolean, why?: string }>} `later`: not ok, and not refused either:
     *   its note could not be fetched now. The installer stays for the next check and cannot be installed before it.
     */
    async downloaded (info) {
      if (!active) return { ok: true, checked: false }
      const file = info?.downloadedFile
      const version = info?.version
      if (typeof file !== 'string' || !file || typeof version !== 'string' || !version) return refuse(typeof file === 'string' ? file : null, 'the update names no file or version')
      const name = path.basename(file)
      let text
      try {
        text = await fetchNote(noteAddress(version, name))
      } catch (error) {
        if (error?.answered) return refuse(file, `it has no note: ${error.message}`)
        passed = null
        log('update not checked:', error?.message || error)
        return { ok: false, checked: false, later: true, why: `its note could not be read: ${error?.message || error}` }
      }
      const note = verifyNote(text, keys)
      if (!note) return refuse(file, 'its note is not signed by a key of ours')
      if (note.version !== version) return refuse(file, `its note is for version ${note.version}, not ${version}`)
      if (note.file !== name) return refuse(file, `its note is for the file ${note.file}`)
      let onDisk
      try {
        onDisk = await hashFile(file)
      } catch (error) {
        return refuse(file, `the file could not be read: ${error?.message || error}`)
      }
      if (onDisk.size !== note.size || onDisk.sha512 !== note.sha512) return refuse(file, 'the file is not the one its note describes')
      passed = { file, size: note.size, sha512: note.sha512 }
      return { ok: true, checked: true }
    },
    /**
     * Right before the installer is started: it must still be the file that passed.
     * @returns {Promise<{ ok: boolean, checked: boolean, why?: string }>}
     */
    async beforeInstall () {
      if (!active) return { ok: true, checked: false }
      if (!passed) return refuse(null, 'no update has passed the check')
      const { file, size, sha512 } = passed
      let onDisk
      try {
        onDisk = await hashFile(file)
      } catch (error) {
        return refuse(file, `the file could not be read: ${error?.message || error}`)
      }
      if (onDisk.size !== size || onDisk.sha512 !== sha512) return refuse(file, 'the file changed after it was checked')
      return { ok: true, checked: true }
    }
  }
}
