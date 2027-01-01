/**
 * PAR2 repair in the built-in Usenet downloader (owner R149: "bring repair everywhere"; open work 3.30), with made-up posts: no
 * real Usenet provider is reached (W3 of 14 Nov), so this stays "tests only".
 *
 * - par2.js against the PAR 2.0 specification: the input-slice constants are its listed 2, 4, 16, 128, 256, 2048, 8192, 16384, 4107,
 *   32856; a set written here by the specification's layout (packets, MD5s, recovery slices) rebuilds damaged and missing slices
 *   exactly; too few recovery slices, a set of two files or a packet whose MD5 fails is refused, never half-repaired.
 * - usenetFetch.js end to end against the local stand-in server: a post with an article gone and its repair files lands as the
 *   posted file, byte for byte, and the repair files are not left behind; with too little repair data it fails as before.
 *
 * Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module electron/src/main/seasonal/par2.selftest.mjs
 */
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync, truncateSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { constants, repairFile, readPar2 } from './par2.js'
import { downloadNzb, FAILURE_TEXT } from './usenetFetch.js'
import { yencPart, startFakeServer } from './nntpFake.testkit.mjs'

let checks = 0
const md5 = (b) => crypto.createHash('md5').update(b).digest()
const dirs = []
const folder = () => { const d = mkdtempSync(join(tmpdir(), 'shiro-par2-')); dirs.push(d); return d }

// ---- The specification's constants ----
assert.deepEqual(constants(10), [2, 4, 16, 128, 256, 2048, 8192, 16384, 4107, 32856])
checks++

// ---- A PAR2 writer for the tests, written from the specification (its own field tables, not par2.js's) ----
const EXP = new Uint16Array(131070)
const LOG = new Uint32Array(65536)
{ let x = 1; for (let i = 0; i < 65535; i++) { EXP[i] = EXP[i + 65535] = x; LOG[x] = i; x <<= 1; if (x & 0x10000) x ^= 0x1100B } }
const pow2 = (n) => EXP[n % 65535]
function packet (setId, type, body) {
  const head = Buffer.alloc(64)
  head.write('PAR2\0PKT', 0, 'latin1')
  head.writeBigUInt64LE(BigInt(64 + body.length), 8)
  setId.copy(head, 32)
  head.write(type, 48, 'latin1')
  const hashed = Buffer.concat([head.subarray(32), body])
  md5(hashed).copy(head, 16)
  return Buffer.concat([head, body])
}
/**
 * The index file and one volume per given exponent list, for one file.
 * @param {Buffer} data @param {string} name @param {number} sliceSize @param {number[][]} volumes exponents per volume
 * @param {{ extraFile?: boolean }} [o] a second file named in the set (a set of two files)
 */
function par2Set (data, name, sliceSize, volumes, { extraFile = false } = {}) {
  const md5_16k = md5(data.subarray(0, 16384))
  const len = Buffer.alloc(8); len.writeBigUInt64LE(BigInt(data.length))
  const nameBuf = Buffer.from(name, 'utf8')
  const padded = Buffer.concat([nameBuf, Buffer.alloc((4 - (nameBuf.length % 4)) % 4)])
  const fileId = md5(Buffer.concat([md5_16k, len, nameBuf]))
  const ids = [fileId, ...(extraFile ? [md5(Buffer.from('other'))] : [])].sort(Buffer.compare)
  const mainBody = Buffer.alloc(12 + 16 * ids.length)
  mainBody.writeBigUInt64LE(BigInt(sliceSize), 0)
  mainBody.writeUInt32LE(ids.length, 8)
  ids.forEach((id, i) => id.copy(mainBody, 12 + 16 * i))
  const setId = md5(mainBody)
  const count = Math.ceil(data.length / sliceSize)
  const slices = Array.from({ length: count }, (_, i) => { const s = Buffer.alloc(sliceSize); data.copy(s, 0, i * sliceSize, Math.min(data.length, (i + 1) * sliceSize)); return s })
  const ifsc = Buffer.concat([fileId, ...slices.map((s) => { const e = Buffer.alloc(20); md5(s).copy(e); return e })])
  const desc = Buffer.concat([fileId, md5(data), md5_16k, len, padded])
  const index = Buffer.concat([packet(setId, 'PAR 2.0\0Main\0\0\0\0', mainBody), packet(setId, 'PAR 2.0\0FileDesc', desc), packet(setId, 'PAR 2.0\0IFSC\0\0\0\0', ifsc)])
  // Constants: 2^n, n = 1, 2, 4, 7, ... (no factor 3, 5, 17 or 257).
  const logs = []
  for (let n = 1; logs.length < count; n++) if (n % 3 && n % 5 && n % 17 && n % 257) logs.push(n)
  const recovery = (e) => {
    const out = Buffer.alloc(sliceSize)
    slices.forEach((s, i) => {
      const c = pow2(logs[i] * e)
      for (let j = 0; j < sliceSize; j += 2) {
        const w = s[j] | (s[j + 1] << 8)
        if (!w) continue
        const p = EXP[LOG[w] + LOG[c]]
        out[j] ^= p & 0xff; out[j + 1] ^= p >> 8
      }
    })
    const head = Buffer.alloc(4); head.writeUInt32LE(e)
    return packet(setId, 'PAR 2.0\0RecvSlic', Buffer.concat([head, out]))
  }
  return { index, volumes: volumes.map((exps) => Buffer.concat([...exps.map(recovery), index])), count }
}

const DATA = (() => { const b = Buffer.alloc(300_000); let x = 11; for (let i = 0; i < b.length; i++) { x = (x * 1103515245 + 12345) >>> 0; b[i] = x >>> 24 } return b })()
const NAME = 'Show - 01.mkv'
const SLICE = 4096
const damage = (file, slices, { zero = false } = {}) => {
  const b = readFileSync(file)
  for (const i of slices) b.fill(zero ? 0 : 0x5a, i * SLICE, Math.min(b.length, i * SLICE + 700))
  writeFileSync(file, b)
}

try {
  // ---- par2.js on its own ----
  {
    const set = par2Set(DATA, NAME, SLICE, [[0, 1, 2]])
    assert.equal(set.count, 74, '300,000 bytes in 4,096-byte slices: 74, the last one short')
    const sets = readPar2([set.index, ...set.volumes])
    assert.equal(sets.size, 1)
    assert.equal([...sets.values()][0].recovery.size, 3)
    checks++

    // Three damaged slices (the first, one inside, the short last one), three recovery slices: rebuilt exactly.
    const dir = folder()
    const file = join(dir, `${NAME}.part`)
    writeFileSync(file, DATA)
    damage(file, [0, 37, 73])
    const out = await repairFile({ filePath: file, fileName: NAME, par2: [set.index, ...set.volumes] })
    assert.deepEqual(out, { ok: true, repaired: 3 })
    assert.ok(readFileSync(file).equals(DATA), 'byte for byte the posted file')
    checks++

    // A file whose last articles never came (shorter than declared), and a hole of zeros: rebuilt too.
    writeFileSync(file, DATA)
    damage(file, [10], { zero: true })
    truncateSync(file, 297_000) // slices 72 (cut short) and 73 (gone), with 10: three
    const short = await repairFile({ filePath: file, fileName: NAME, par2: [set.index, ...set.volumes] })
    assert.equal(short.ok, true, JSON.stringify(short))
    assert.ok(readFileSync(file).equals(DATA))
    checks++

    // A clean file: nothing to repair.
    writeFileSync(file, DATA)
    assert.deepEqual(await repairFile({ filePath: file, fileName: NAME, par2: [set.index] }), { ok: true, repaired: 0 })
    checks++

    // Four damaged slices and three recovery slices: more is needed, and nothing was written.
    writeFileSync(file, DATA)
    damage(file, [1, 2, 3, 4])
    const before = readFileSync(file)
    assert.deepEqual(await repairFile({ filePath: file, fileName: NAME, par2: [set.index, ...set.volumes] }), { ok: false, reason: 'needs_more', damaged: 4, have: 3 })
    assert.ok(readFileSync(file).equals(before))
    // Only the index file: no recovery slices at all.
    assert.deepEqual(await repairFile({ filePath: file, fileName: NAME, par2: [set.index] }), { ok: false, reason: 'needs_more', damaged: 4, have: 0 })
    checks++

    // Recovery slices of other exponents (a later volume alone) work the same.
    const later = par2Set(DATA, NAME, SLICE, [[5, 9]])
    writeFileSync(file, DATA)
    damage(file, [20, 50])
    assert.deepEqual(await repairFile({ filePath: file, fileName: NAME, par2: later.volumes }), { ok: true, repaired: 2 })
    assert.ok(readFileSync(file).equals(DATA))
    checks++

    // A set of another episode, the only one at hand: the file is left as it is, neither cut to that episode's length nor turned
    // into it (there are recovery slices enough for that).
    const SHORT = Buffer.from(DATA.subarray(50_000, 62_000))
    const other = par2Set(SHORT, 'Show - 02.mkv', SLICE, [[0, 1, 2, 3]])
    writeFileSync(file, DATA)
    damage(file, [20])
    const asIs = readFileSync(file)
    assert.deepEqual(await repairFile({ filePath: file, fileName: NAME, par2: [other.index, ...other.volumes] }), { ok: false, reason: 'other_file' })
    assert.ok(readFileSync(file).equals(asIs), 'not a byte changed')
    // A hole of zeros where the other episode has zeros too is no sign of it.
    const zeros = par2Set(Buffer.alloc(12_000), 'Show - 03.mkv', SLICE, [[0, 1, 2]])
    damage(file, [0, 1, 2], { zero: true })
    const holed = readFileSync(file)
    holed.fill(0, 0, 3 * SLICE)
    writeFileSync(file, holed)
    assert.equal((await repairFile({ filePath: file, fileName: NAME, par2: [zeros.index, ...zeros.volumes] })).reason, 'other_file')
    assert.ok(readFileSync(file).equals(holed))
    // A set under a made-up name is known by the file's own slices, beside another episode's.
    const madeUp = par2Set(DATA, 'a8f3e1.mkv', SLICE, [[0, 1]])
    writeFileSync(file, DATA)
    damage(file, [0, 20])
    assert.deepEqual(await repairFile({ filePath: file, fileName: NAME, par2: [other.index, madeUp.index, ...madeUp.volumes] }), { ok: true, repaired: 2 })
    assert.ok(readFileSync(file).equals(DATA))
    checks++

    // A set of two files is not repaired here; a damaged packet is not read.
    const two = par2Set(DATA, NAME, SLICE, [[0]], { extraFile: true })
    writeFileSync(file, DATA)
    damage(file, [5])
    assert.deepEqual(await repairFile({ filePath: file, fileName: NAME, par2: [two.index, ...two.volumes] }), { ok: false, reason: 'not_repairable' })
    const broken = Buffer.from(set.volumes[0])
    broken[200] ^= 0xff // inside the first recovery packet: its MD5 fails
    assert.equal([...readPar2([broken]).values()][0].recovery.size, 2, 'the damaged recovery packet is left out')
    checks++
  }

  // ---- The downloader end to end, against the local stand-in server ----
  {
    const account = { user: 'u', pass: 'p' }
    const per = 30_000
    /** One posted file as articles and its NZB <file> entry. */
    const post = (articles, data, name, tag) => {
      const parts = Math.ceil(data.length / per)
      const ids = []
      for (let p = 0; p < parts; p++) {
        const id = `${tag}.${p + 1}@fake`
        ids.push(id)
        articles.set(`<${id}>`, yencPart({ data: data.subarray(p * per, Math.min(data.length, (p + 1) * per)), name, size: data.length, part: p + 1, total: parts, begin: p * per + 1 }))
      }
      const subject = `[1/3] - "${name}" yEnc (1/${parts}) ${data.length}`
      return { ids, xml: `<file poster="x@y.z" date="1700000000" subject="${subject.replace(/"/g, '&quot;')}"><groups><group>alt.binaries.test</group></groups><segments>${ids.map((id, i) => `<segment bytes="${articles.get(`<${id}>`).length}" number="${i + 1}">${id}</segment>`).join('')}</segments></file>` }
    }
    const build = (volumeExps) => {
      const set = par2Set(DATA, NAME, SLICE, volumeExps)
      const articles = new Map()
      const video = post(articles, DATA, NAME, 'v')
      const idx = post(articles, set.index, 'Show - 01.par2', 'i')
      const vols = set.volumes.map((v, n) => post(articles, v, `Show - 01.vol${String(n).padStart(2, '0')}+${String(volumeExps[n].length).padStart(2, '0')}.par2`, `r${n}`))
      const nzb = `<?xml version="1.0" encoding="iso-8859-1" ?>\n<nzb xmlns="http://www.newzbin.com/DTD/2003/nzb">${[video, idx, ...vols].map((f) => f.xml).join('')}</nzb>`
      return { articles, nzb, video }
    }
    // One article of the episode gone (30,000 bytes: 8 slices of 4,096): 10 recovery slices in two volumes.
    {
      const r = build([[0, 1, 2, 3], [4, 5, 6, 7, 8, 9]])
      const fake = await startFakeServer({ articles: r.articles, ...account, missing: [`<${r.video.ids[4]}>`] })
      const dir = folder()
      const seen = []
      const result = await downloadNzb({ nzb: r.nzb, destDir: dir, server: { host: '127.0.0.1', port: fake.port, tls: false, ...account, connections: 3 }, onProgress: (p) => seen.push(p) })
      await fake.close()
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.deepEqual(seen.filter((p) => p.received > p.total || p.done > p.segments), [], 'the progress never goes past the end, with the repair files either')
      assert.equal(result.path, join(dir, NAME))
      assert.ok(readFileSync(result.path).equals(DATA), 'the repaired episode is the posted file')
      assert.deepEqual(readdirSync(dir), [NAME], 'the repair files are not left behind')
      checks++
    }
    // Two episodes' repair sets whose files are not named like the episode, the other episode's first: the right one is found, and
    // the other's volume is not fetched.
    {
      const articles = new Map()
      const video = post(articles, DATA, NAME, 'v')
      const other = par2Set(Buffer.from(DATA.subarray(0, 200_000)).reverse(), 'Show - 02.mkv', SLICE, [[0]])
      const mine = par2Set(DATA, NAME, SLICE, [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9]])
      const files = [video, post(articles, other.index, 'pack-b.par2', 'bi'), post(articles, other.volumes[0], 'pack-b.vol00+01.par2', 'bv'),
        post(articles, mine.index, 'pack-a.par2', 'ai'), post(articles, mine.volumes[0], 'pack-a.vol00+10.par2', 'av')]
      const nzb = `<?xml version="1.0" encoding="iso-8859-1" ?>\n<nzb xmlns="http://www.newzbin.com/DTD/2003/nzb">${files.map((f) => f.xml).join('')}</nzb>`
      const asked = []
      const fake = await startFakeServer({ articles: { get: (id) => { asked.push(id); return articles.get(id) } }, ...account, missing: [`<${video.ids[4]}>`] })
      const dir = folder()
      const result = await downloadNzb({ nzb, destDir: dir, server: { host: '127.0.0.1', port: fake.port, tls: false, ...account, connections: 3 } })
      await fake.close()
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.ok(readFileSync(result.path).equals(DATA))
      assert.deepEqual(readdirSync(dir), [NAME])
      assert.deepEqual([asked.includes('<bi.1@fake>'), asked.includes('<bv.1@fake>')], [true, false])
      checks++
    }
    // A damaged article (its checksum fails) is repaired the same way.
    {
      const r = build([[0, 1, 2, 3, 4, 5, 6, 7, 8]])
      const bad = r.articles.get(`<${r.video.ids[2]}>`)
      const at = bad.indexOf(Buffer.from('\r\n')) + 200
      bad[at] = bad[at] === 0x41 ? 0x42 : 0x41
      const fake = await startFakeServer({ articles: r.articles, ...account })
      const dir = folder()
      const result = await downloadNzb({ nzb: r.nzb, destDir: dir, server: { host: '127.0.0.1', port: fake.port, tls: false, ...account, connections: 2 } })
      await fake.close()
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.ok(readFileSync(result.path).equals(DATA))
      checks++
    }
    // The server goes away while the repair files are fetched: that is the reason, after one wait and not one for each of them.
    {
      const r = build([[0, 1, 2], [3, 4, 5], [6, 7, 8], [9, 10, 11]])
      const fake = await startFakeServer({ articles: r.articles, ...account, missing: [`<${r.video.ids[4]}>`], downAfter: r.video.ids.length, downMs: 60_000 })
      const dir = folder()
      const began = fake.stats.connections
      const result = await downloadNzb({ nzb: r.nzb, destDir: dir, server: { host: '127.0.0.1', port: fake.port, tls: false, ...account, connections: 1 }, patience: { retryMs: 20, maxPauseMs: 20, stallMs: 100 } })
      await fake.close()
      assert.deepEqual([result.reason, readdirSync(dir)], ['connection', []])
      assert.ok(fake.stats.connections - began <= 8, `it is waited for once (${fake.stats.connections} connections)`)
      checks++
    }
    // Too little repair data: the download fails as it did before, and nothing is left in the folder.
    {
      const r = build([[0, 1]])
      const fake = await startFakeServer({ articles: r.articles, ...account, missing: [`<${r.video.ids[4]}>`] })
      const dir = folder()
      const result = await downloadNzb({ nzb: r.nzb, destDir: dir, server: { host: '127.0.0.1', port: fake.port, tls: false, ...account, connections: 3 } })
      await fake.close()
      assert.equal(result.ok, false)
      assert.equal(result.reason, 'incomplete')
      assert.equal(result.detail, FAILURE_TEXT.incomplete)
      assert.deepEqual(readdirSync(dir), [], 'no episode, no .part, no repair file')
      checks++
    }
  }
} finally {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
}

console.log(`par2 repair: all checks passed (${checks})`)
