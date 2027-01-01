/**
 * PAR2 repair for the built-in Usenet downloader (owner R149: "bring repair everywhere"; open work 3.30).
 *
 * A Usenet post carries repair files (`.par2`) beside its payload. They describe the file in fixed-size slices (an MD5 per slice)
 * and hold recovery slices: Reed-Solomon sums of every slice over GF(2^16). With as many recovery slices as damaged slices, the
 * damaged ones are rebuilt exactly. What is done here (the PAR 2.0 specification):
 *
 * - packets: `PAR2\0PKT`, length, the MD5 of the rest of the packet, recovery set id, type; a packet whose MD5 fails is not read;
 * - Main (slice size, the files of the set), FileDesc (each file's MD5 and length), IFSC (each slice's MD5), RecvSlic (exponent,
 *   recovery data);
 * - the field GF(2^16) with generator 0x1100B; the input slices' constants are 2^n for n = 1, 2, 4, 7, 8, ... (n with no factor
 *   in common with 65535), in slice order; recovery slice e is the sum over input slices of constant^e * slice (16-bit words, little
 *   endian).
 *
 * Only a recovery set of ONE file is repaired (an anime post: the episode and its repair files). A set of several files, or one
 * that does not name this file, is "not repairable" and the download fails as before. The repaired file is kept only when every
 * slice and the whole file match the MD5s the set states.
 *
 * Pure but for the file it repairs; no package.
 */
import fs from 'node:fs'
import crypto from 'node:crypto'

const MAGIC = Buffer.from('PAR2\0PKT', 'latin1')
const TYPE = {
  main: 'PAR 2.0\0Main\0\0\0\0',
  file: 'PAR 2.0\0FileDesc',
  ifsc: 'PAR 2.0\0IFSC\0\0\0\0',
  recovery: 'PAR 2.0\0RecvSlic'
}

// ---- GF(2^16) ----
const ORDER = 65535
const EXP = new Uint16Array(ORDER * 2)
const LOG = new Uint32Array(ORDER + 1)
{
  let x = 1
  for (let i = 0; i < ORDER; i++) {
    EXP[i] = x
    LOG[x] = i
    x <<= 1
    if (x & 0x10000) x ^= 0x1100B
  }
  for (let i = ORDER; i < ORDER * 2; i++) EXP[i] = EXP[i - ORDER]
}
/** @param {number} a @param {number} b */
export const gfMul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0)
/** @param {number} a @param {number} b */
const gfDiv = (a, b) => (a ? EXP[(LOG[a] + ORDER - LOG[b]) % ORDER] : 0)

/** The logs of the first `count` input-slice constants: n = 1, 2, 4, 7, 8, 11, ... (no factor 3, 5, 17 or 257). */
export function constantLogs (count) {
  const out = new Uint32Array(count)
  let n = 0
  for (let i = 0; i < count; i++) {
    do n++
    while (n % 3 === 0 || n % 5 === 0 || n % 17 === 0 || n % 257 === 0)
    out[i] = n
  }
  return out
}
/** The input-slice constants themselves (for the tests: the specification's 2, 4, 16, 128, ...). @param {number} count */
export const constants = (count) => Array.from(constantLogs(count), (n) => EXP[n % ORDER])

/** acc ^= (EXP[logCoef]) * src, word by word. @param {Uint16Array} acc @param {Uint16Array} src @param {number} logCoef */
function mulAdd (acc, src, logCoef) {
  if (logCoef === 0) {
    for (let j = 0; j < src.length; j++) acc[j] ^= src[j]
    return
  }
  for (let j = 0; j < src.length; j++) {
    const w = src[j]
    if (w) acc[j] ^= EXP[LOG[w] + logCoef]
  }
}

/** A slice's bytes as 16-bit words (a copy: no alignment is assumed). @param {Buffer} buf */
const wordsOf = (buf) => {
  const out = new Uint16Array(buf.length >> 1)
  for (let j = 0; j < out.length; j++) out[j] = buf[2 * j] | (buf[2 * j + 1] << 8)
  return out
}
/** @param {Uint16Array} words */
const bytesOf = (words) => {
  const out = Buffer.alloc(words.length * 2)
  for (let j = 0; j < words.length; j++) { out[2 * j] = words[j] & 0xff; out[2 * j + 1] = words[j] >> 8 }
  return out
}
const md5 = (buf) => crypto.createHash('md5').update(buf).digest()
/** The MD5 of a whole file, read as a stream (a 1.4 GB episode is never held in memory). @param {string} file */
const fileMd5 = (file) => new Promise((resolve, reject) => {
  const hash = crypto.createHash('md5')
  fs.createReadStream(file).on('data', (chunk) => hash.update(chunk)).on('error', reject).on('end', () => resolve(hash.digest()))
})
const hex = (buf) => Buffer.from(buf).toString('hex')

/**
 * Every packet whose own MD5 holds, from any number of `.par2` files, grouped by recovery set.
 * @param {Buffer[]} buffers
 */
export function readPar2 (buffers, sets = new Map()) {
  const setOf = (id) => {
    let s = sets.get(id)
    if (!s) { s = { main: null, files: new Map(), ifsc: new Map(), recovery: new Map() }; sets.set(id, s) }
    return s
  }
  for (const buf of buffers) {
    let at = 0
    let hashedBytes = 0
    let badPackets = 0
    const maxHashBytes = Math.max(4 * 1024 * 1024, buf.length * 4)
    const maxBadPackets = 1024
    while (at + 64 <= buf.length) {
      at = buf.indexOf(MAGIC, at)
      if (at < 0 || at + 64 > buf.length) break
      const length = Number(buf.readBigUInt64LE(at + 8))
      if (length < 64 || length % 4 || at + length > buf.length) {
        if (++badPackets > maxBadPackets) break
        at += 4
        continue
      }
      hashedBytes += length - 32
      if (hashedBytes > maxHashBytes) break
      if (!md5(buf.subarray(at + 32, at + length)).equals(buf.subarray(at + 16, at + 32))) {
        if (++badPackets > maxBadPackets) break
        at += 4
        continue
      }
      const setId = hex(buf.subarray(at + 32, at + 48))
      const type = buf.subarray(at + 48, at + 64).toString('latin1')
      const body = buf.subarray(at + 64, at + length)
      const set = setOf(setId)
      if (type === TYPE.main && body.length >= 12) {
        const sliceSize = Number(body.readBigUInt64LE(0))
        const count = body.readUInt32LE(8)
        const ids = []
        for (let i = 0; i < count && 12 + 16 * (i + 1) <= body.length; i++) ids.push(hex(body.subarray(12 + 16 * i, 28 + 16 * i)))
        set.main = { sliceSize, ids }
      } else if (type === TYPE.file && body.length >= 56) {
        const id = hex(body.subarray(0, 16))
        set.files.set(id, { id, md5: Buffer.from(body.subarray(16, 32)), length: Number(body.readBigUInt64LE(48)), name: body.subarray(56).toString('utf8').replace(/\0+$/, '') })
      } else if (type === TYPE.ifsc && body.length >= 16) {
        const id = hex(body.subarray(0, 16))
        const slices = []
        for (let o = 16; o + 20 <= body.length; o += 20) slices.push(Buffer.from(body.subarray(o, o + 16)))
        set.ifsc.set(id, slices)
      } else if (type === TYPE.recovery && body.length >= 4) {
        set.recovery.set(body.readUInt32LE(0), Buffer.from(body.subarray(4)))
      }
      at += length
    }
  }
  return sets
}

/** Solve A x = b over GF(2^16): the inverse of a k-by-k matrix, or null when it has none. @param {number[][]} a @param {() => Promise<void>} [pause] */
async function invert (a, pause) {
  const k = a.length
  const m = a.map((row, i) => {
    const line = new Uint16Array(2 * k)
    for (let j = 0; j < k; j++) line[j] = row[j] & 0xffff
    line[k + i] = 1
    return line
  })
  for (let c = 0; c < k; c++) {
    let p = c
    while (p < k && !m[p][c]) p++
    if (p === k) return null
    ;[m[c], m[p]] = [m[p], m[c]]
    const inv = gfDiv(1, m[c][c])
    const pivotRow = m[c]
    for (let j = 0; j < 2 * k; j++) pivotRow[j] = gfMul(pivotRow[j], inv)
    for (let r = 0; r < k; r++) {
      if (r === c || !m[r][c]) continue
      const row = m[r]
      const f = row[c]
      for (let j = 0; j < 2 * k; j++) row[j] ^= gfMul(f, pivotRow[j])
    }
    if (pause && c % 4 === 3) await pause()
  }
  return m.map((row) => row.subarray(k))
}

/**
 * Check a downloaded file against its repair files and rebuild its damaged slices.
 * @param {{ filePath: string, fileName: string, par2: Buffer[], pause?: () => Promise<void> }} o `fileName`: the name the post gives
 *   the file (matched against the set's own); `pause`: called between slices so a long repair does not hold the app
 *   Nothing is written before the set is known to be this file's: by its name, or by slices of the file it describes.
 * @returns {Promise<{ ok: true, repaired: number } | { ok: false, reason: 'not_repairable' | 'other_file' } | { ok: false, reason: 'needs_more', damaged: number, have: number }>}
 */
const MAX_PAR2_SLICE_BYTES = 16 * 1024 * 1024
const MAX_PAR2_SLICE_COUNT = 32_768
const MAX_PAR2_REPAIR_SLICES = 1024
const DEFAULT_MAX_PAR2_FILE_BYTES = 64 * 1024 * 1024 * 1024

/**
 * Whether a file holds a slice this set describes, in its place: the set is then this file's, whatever name it gives. Slices of
 * zeros say nothing (a hole in the file is one, and any file may have them). Only reads.
 * @param {string} filePath @param {any} set a set of one file @param {() => Promise<void>} pause
 */
async function holdsSlicesOf (filePath, set, pause) {
  const desc = set.files.get(set.main.ids[0])
  const md5s = set.ifsc.get(desc.id) || []
  const size = set.main.sliceSize
  const handle = await fs.promises.open(filePath, 'r')
  try {
    for (let i = 0; i < md5s.length && i < MAX_PAR2_SLICE_COUNT && i * size < desc.length; i++) {
      const buf = Buffer.alloc(size)
      const { bytesRead } = await handle.read(buf, 0, Math.min(size, desc.length - i * size), i * size)
      if (!bytesRead) return false
      if (buf.some((byte) => byte !== 0) && md5(buf).equals(md5s[i])) return true
      if (i % 64 === 63) await pause()
    }
    return false
  } finally {
    await handle.close().catch(() => {})
  }
}

export async function repairFile ({ filePath, fileName, par2, maxFileBytes = DEFAULT_MAX_PAR2_FILE_BYTES, pause = () => new Promise((resolve) => setImmediate(resolve)) }) {
  const sets = (par2 instanceof Map ? [...par2.values()] : [...readPar2(par2).values()])
    .filter((s) => s.main && s.main.sliceSize > 0 && s.main.sliceSize % 4 === 0 && s.main.sliceSize <= MAX_PAR2_SLICE_BYTES)
  const want = String(fileName || '').toLowerCase()
  const single = sets.filter((s) => s.main.ids.length === 1 && s.files.get(s.main.ids[0]))
  let set = single.find((s) => s.files.get(s.main.ids[0]).name.toLowerCase() === want)
  // No set by that name (a post with made-up names): the one whose slices are in the file.
  for (const s of set ? [] : single) if (!set && await holdsSlicesOf(filePath, s, pause)) set = s
  if (!set && single.length) return { ok: false, reason: 'other_file' }
  const desc = set && set.files.get(set.main.ids[0])
  const sliceMd5s = desc && set.ifsc.get(desc.id)
  const size = set?.main.sliceSize || 0
  const maxBytes = Number.isFinite(Number(maxFileBytes)) && Number(maxFileBytes) > 0 ? Number(maxFileBytes) : DEFAULT_MAX_PAR2_FILE_BYTES
  const count = desc && size > 0 ? Math.ceil(desc.length / size) : 0
  if (!desc || !sliceMd5s || !count || count > MAX_PAR2_SLICE_COUNT || sliceMd5s.length !== count || desc.length <= 0 || desc.length > maxBytes) {
    return { ok: false, reason: 'not_repairable' }
  }

  let repaired = 0
  const handle = await fs.promises.open(filePath, 'r+')
  try {
    // The written part may be short (its last articles missing) or padded: read as the file's declared length (a short end as zeros).
    const read = async (i) => {
      const buf = Buffer.alloc(size)
      await handle.read(buf, 0, Math.min(size, desc.length - i * size), i * size)
      return buf
    }
    /** @type {number[]} */
    const damaged = []
    for (let i = 0; i < count; i++) {
      if (!md5(await read(i)).equals(sliceMd5s[i])) damaged.push(i)
      if (i % 64 === 63) await pause()
    }
    if (!damaged.length) {
      await handle.truncate(desc.length)
      await handle.close().catch(() => {})
      return (await fileMd5(filePath)).equals(desc.md5) ? { ok: true, repaired: 0 } : { ok: false, reason: 'not_repairable' }
    }
    const exponents = [...set.recovery.keys()].filter((e) => set.recovery.get(e).length === size).sort((a, b) => a - b)
    if (damaged.length > MAX_PAR2_REPAIR_SLICES) return { ok: false, reason: 'not_repairable' }
    if (exponents.length < damaged.length) return { ok: false, reason: 'needs_more', damaged: damaged.length, have: exponents.length }
    const use = exponents.slice(0, damaged.length)
    const logs = constantLogs(count)
    // acc_r = recovery_r + the sum of every good slice's share; what is left is the damaged slices' share alone.
    const acc = use.map((e) => wordsOf(set.recovery.get(e)))
    const bad = new Set(damaged)
    for (let i = 0; i < count; i++) {
      if (bad.has(i)) continue
      const words = wordsOf(await read(i))
      use.forEach((e, r) => mulAdd(acc[r], words, (logs[i] * e) % ORDER))
      await pause()
    }
    const inv = await invert(use.map((e) => damaged.map((i) => EXP[(logs[i] * e) % ORDER])), pause)
    if (!inv) return { ok: false, reason: 'not_repairable' }
    await handle.truncate(desc.length)
    for (let j = 0; j < damaged.length; j++) {
      const out = new Uint16Array(size >> 1)
      for (let r = 0; r < use.length; r++) if (inv[j][r]) mulAdd(out, acc[r], LOG[inv[j][r]])
      const i = damaged[j]
      const bytes = bytesOf(out)
      if (!md5(bytes).equals(sliceMd5s[i])) return { ok: false, reason: 'not_repairable' }
      await handle.write(bytes, 0, Math.min(size, desc.length - i * size), i * size)
      await pause()
    }
    repaired = damaged.length
  } finally {
    await handle.close().catch(() => {})
  }
  return (await fileMd5(filePath)).equals(desc.md5) ? { ok: true, repaired } : { ok: false, reason: 'not_repairable' }
}
