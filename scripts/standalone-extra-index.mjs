// Build, pin and load the corpus-wide standalone-extra alias index. Offline only.
//
//   node --experimental-default-type=module scripts/standalone-extra-index.mjs --library <library-all.json> --out <new.json>
//
// The output is a pure function of the frozen library bytes. `standalone-extra-index.pin.json`
// records the library and index SHA-256 the verifier was measured with; replays refuse any
// other bytes, and the strict report rebuilds the index from its own sealed library and checks
// the pin whenever it reads the pinned library.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import {
  STANDALONE_EXTRA_INDEX_VERSION,
  buildStandaloneExtraIndex,
  installStandaloneExtraIndex,
  clearStandaloneExtraIndex
} from '../common/modules/seasonal/grab/standaloneExtraIndex.js'

const here = path.dirname(fileURLToPath(import.meta.url))
export const STANDALONE_EXTRA_INDEX_PIN_PATH = path.join(here, 'standalone-extra-index.pin.json')
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** Canonical bytes of a built index. Keys are already sorted by the builder. */
export function serializeStandaloneExtraIndex (index) {
  return Buffer.from(JSON.stringify(index) + '\n', 'utf8')
}

export function readStandaloneExtraIndexPin () {
  const pin = JSON.parse(fs.readFileSync(STANDALONE_EXTRA_INDEX_PIN_PATH, 'utf8'))
  if (pin?.version !== STANDALONE_EXTRA_INDEX_VERSION || !/^[a-f0-9]{64}$/.test(pin.librarySha256 || '') ||
      !/^[a-f0-9]{64}$/.test(pin.indexSha256 || '')) throw new Error('standalone_extra_index_pin_invalid')
  return pin
}

/**
 * Load an index artifact, refuse bytes other than the pinned ones, and install it.
 * @param {string} file
 * @returns {{ sha256: string, librarySha256: string }}
 */
export function installPinnedStandaloneExtraIndexFile (file) {
  const pin = readStandaloneExtraIndexPin()
  const bytes = fs.readFileSync(file)
  const digest = sha256(bytes)
  if (digest !== pin.indexSha256) throw new Error('standalone_extra_index_digest_mismatch')
  const installed = installStandaloneExtraIndex(JSON.parse(bytes.toString('utf8')))
  if (!installed.ok) throw new Error(`standalone_extra_index_invalid:${installed.reason}`)
  return { sha256: digest, librarySha256: pin.librarySha256 }
}

/**
 * Build from already-sealed library entries and install, but only for the pinned library.
 *
 * Name uniqueness is relative to the corpus the index is built from: a smaller or different
 * library (a user-list export, a top-N subset) makes more names look unique, and the rule was
 * never measured there. Any library other than the pinned one therefore installs nothing and
 * resets whatever was installed, so extras stay unproven. For the pinned library the rebuilt
 * bytes must equal the pinned digest (a builder change cannot drift silently).
 * @param {any[]} entries
 * @param {string} librarySha256
 * @returns {{ installed: boolean, pinned: boolean, sha256: string | null, librarySha256: string }}
 */
export function installStandaloneExtraIndexFromLibrary (entries, librarySha256) {
  const pin = readStandaloneExtraIndexPin()
  if (librarySha256 !== pin.librarySha256) {
    clearStandaloneExtraIndex()
    return { installed: false, pinned: false, sha256: null, librarySha256 }
  }
  const index = buildStandaloneExtraIndex(entries)
  const digest = sha256(serializeStandaloneExtraIndex(index))
  if (digest !== pin.indexSha256) throw new Error('standalone_extra_index_rebuild_differs_from_pin')
  const installed = installStandaloneExtraIndex(index)
  if (!installed.ok) throw new Error(`standalone_extra_index_invalid:${installed.reason}`)
  return { installed: true, pinned: true, sha256: digest, librarySha256 }
}

function main (argv) {
  const value = (name) => {
    const at = argv.indexOf(name)
    return at >= 0 ? argv[at + 1] : null
  }
  const library = value('--library')
  const out = value('--out')
  if (!library || !out) throw new Error('Usage: standalone-extra-index.mjs --library <library-all.json> --out <new-index.json>')
  if (fs.existsSync(out)) throw new Error('Choose a new output filename')
  const libraryBytes = fs.readFileSync(library)
  const entries = JSON.parse(libraryBytes.toString('utf8')).entries
  const bytes = serializeStandaloneExtraIndex(buildStandaloneExtraIndex(entries))
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true })
  fs.writeFileSync(out, bytes, { flag: 'wx' })
  console.log(JSON.stringify({
    version: STANDALONE_EXTRA_INDEX_VERSION,
    out: path.resolve(out),
    librarySha256: sha256(libraryBytes),
    indexSha256: sha256(bytes),
    bytes: bytes.length
  }))
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2))
