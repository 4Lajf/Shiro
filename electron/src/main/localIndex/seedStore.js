/**
 * Pure Node.js streaming seed importer and O(1) byte-offset lookup store for Shiro's embedded
 * local index server. Uses Node 22+/24+ native `zlib.createZstdDecompress` and a minimal
 * streaming USTAR/GNU/PAX tar reader — zero external binaries, zero hardcoded remote URLs.
 */
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import path from 'node:path'
import zlib from 'node:zlib'
import crypto from 'node:crypto'
import { Readable } from 'node:stream'
import { assertPublicHttpUrl } from '../extensionFetch.js'
import { HEX40_CI as HEX40 } from '../../../../common/modules/lib/hash.js'
import { shownHost } from '../../../../common/modules/urlSecrets.js'

const ANSWERS_REL = 'live/serve/live/episode-answers.jsonl'
const BLOCKS_FILE = 'answers.blocks.zst'
const BLOCKS_INDEX_FILE = 'answers.blocks.idx.zst'
const BLOCK_TARGET_BYTES = 128 * 1024
const BLOCK_MAX_RECORDS = 64
const BLOCK_CACHE_MAX = 24
const MAX_SEED_DOWNLOAD_BYTES = 1024 * 1024 * 1024 // 1 GiB compressed
const MAX_TAR_STREAM_BYTES = 4 * 1024 * 1024 * 1024 // 4 GiB total decompressed stream
const MAX_RECORD_BYTES = 8 * 1024 * 1024
const MAX_BLOCK_BYTES = 16 * 1024 * 1024

/**
 * Remove orphaned staging directories (`.seed-stage-*`) and leftover `*.tmp.*` files inside `dir`.
 * Safe to call at startup or before/after imports so interrupted runs never leave residual junk.
 * @param {string} dir
 */
export function cleanupOrphanedSeedTemps (dir) {
  if (!dir) return 0
  const root = path.resolve(dir)
  if (!fs.existsSync(root)) return 0
  let removed = 0
  try {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      const name = entry.name
      if (name.startsWith('.seed-stage-') || name.includes('.tmp.')) {
        try {
          fs.rmSync(path.join(root, name), { recursive: true, force: true })
          removed++
        } catch {}
      }
    }
  } catch {}
  return removed
}

/**
 * Recursively calculate total bytes on disk inside `dir` (returns 0 if missing).
 * @param {string} dir
 */
export function getDirectoryDiskBytes (dir) {
  if (!dir) return 0
  const root = path.resolve(dir)
  if (!fs.existsSync(root)) return 0
  let total = 0
  const stack = [root]
  while (stack.length) {
    const cur = stack.pop()
    let entries
    try { entries = fs.readdirSync(cur, { withFileTypes: true }) } catch { continue }
    for (const e of entries) {
      const full = path.join(cur, e.name)
      if (e.isDirectory()) {
        stack.push(full)
      } else if (e.isFile()) {
        try { total += fs.statSync(full).size } catch {}
      }
    }
  }
  return total
}

/**
 * Remove legacy unpacked seed artifacts (`live/serve/live/episode-answers.jsonl`, `answers.idx.json`)
 * once chunked zstd storage is active or when purging a seed directory.
 * @param {string} seedDir
 */
export function cleanupLegacyUnpackedSeed (seedDir) {
  const dir = path.resolve(seedDir)
  for (const rel of ['answers.idx.json', 'live']) {
    const target = path.join(dir, rel)
    try {
      if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true })
    } catch {}
  }
}

/**
 * Completely delete all local-index seed files (chunked v2, legacy unpacked, metadata, and temp dirs)
 * inside `seedDir` when the device disables local index or switches to a remote/PC index server.
 * @param {string} seedDir
 */
export function purgeSeedDir (seedDir) {
  if (!seedDir) return
  const dir = path.resolve(seedDir)
  if (!fs.existsSync(dir)) return
  cleanupOrphanedSeedTemps(dir)
  cleanupLegacyUnpackedSeed(dir)
  for (const name of [BLOCKS_FILE, BLOCKS_INDEX_FILE, 'seed-meta.json']) {
    const target = path.join(dir, name)
    try {
      if (fs.existsSync(target)) fs.rmSync(target, { force: true })
    } catch {}
  }
}

function compressBlock (buf) {
  if (typeof zlib.zstdCompressSync === 'function') {
    return {
      codec: 'zstd',
      data: zlib.zstdCompressSync(buf, { params: { [zlib.constants.ZSTD_c_compressionLevel]: 6 } })
    }
  }
  return { codec: 'gzip', data: zlib.gzipSync(buf, { level: 6 }) }
}

function decompressBlock (buf, codec = 'zstd') {
  if (codec === 'gzip') return zlib.gunzipSync(buf)
  return zlib.zstdDecompressSync(buf)
}

function isLoopbackUrl (raw) {
  try {
    const u = new URL(String(raw || '').trim())
    const h = u.hostname.replace(/^\[|\]$/g, '').toLowerCase()
    return h === '127.0.0.1' || h === 'localhost' || h === '::1'
  } catch {
    return false
  }
}

/**
 * Fetch a remote seed/manifest URL while enforcing `assertPublicHttpUrl` on every redirect hop.
 * Explicit loopback URLs (`http(s)://127.0.0.1|localhost|::1`) are permitted only as the initial
 * target (for local self-tests or local mirrors); public URLs can never redirect to private/loopback IPs.
 * @param {string} startUrl
 * @param {RequestInit} [init]
 * @param {typeof fetch} [fetchImpl]
 */
function pinnedStreamRequest (parsed, pinnedAddress, init = {}) {
  const isHttps = parsed.protocol === 'https:'
  const mod = isHttps ? https : http
  const family = net.isIPv6(pinnedAddress) ? 6 : 4
  const cleanHost = parsed.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '')
  return new Promise((resolve, reject) => {
    const req = mod.request({
      protocol: parsed.protocol,
      hostname: cleanHost,
      port: parsed.port || (isHttps ? 443 : 80),
      path: `${parsed.pathname}${parsed.search}`,
      method: init.method || 'GET',
      headers: init.headers || {},
      ...(isHttps ? { servername: net.isIP(cleanHost) ? undefined : cleanHost } : {}),
      lookup: (_host, opts, cb) => {
        if (typeof opts === 'function') return opts(null, pinnedAddress, family)
        if (opts && opts.all) return cb(null, [{ address: pinnedAddress, family }])
        return cb(null, pinnedAddress, family)
      },
      signal: init.signal
    }, (res) => {
      const headers = new Headers()
      for (const [k, v] of Object.entries(res.headers || {})) {
        if (v == null) continue
        if (Array.isArray(v)) for (const item of v) headers.append(k, String(item))
        else headers.set(k, String(v))
      }
      const status = res.statusCode || 0
      const ok = status >= 200 && status < 300
      const webBody = Readable.toWeb(res)
      const readAll = async () => {
        const chunks = []
        let total = 0
        for await (const c of res) {
          total += c.length
          if (total > 16 * 1024 * 1024) {
            res.destroy()
            throw new Error('Response body too large')
          }
          chunks.push(c)
        }
        return Buffer.concat(chunks).toString('utf8')
      }
      resolve({
        ok,
        status,
        headers,
        body: webBody,
        text: readAll,
        json: async () => JSON.parse(await readAll())
      })
    })
    req.on('error', reject)
    req.end()
  })
}

export async function fetchSeedChecked (startUrl, init = {}, fetchImpl = fetch) {
  const allowLoopbackInitial = isLoopbackUrl(startUrl)
  let currentUrl = startUrl
  for (let hop = 0; hop <= 5; hop++) {
    const checkLoopback = hop === 0 && allowLoopbackInitial
    let checked = null
    if (!checkLoopback) {
      checked = await assertPublicHttpUrl(currentUrl)
      currentUrl = checked.url
    }
    const res = (!checkLoopback && fetchImpl === fetch && checked?.address)
      ? await pinnedStreamRequest(checked.parsed, checked.address, init)
      : await fetchImpl(currentUrl, { ...init, redirect: 'manual' })
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers?.get?.('location')
      if (!loc) return res
      try { await res.body?.cancel?.() } catch {}
      if (hop === 5) throw new Error('Too many redirects')
      const prevParsed = new URL(currentUrl)
      const nextParsed = new URL(loc, currentUrl)
      if (nextParsed.protocol !== 'https:' && nextParsed.protocol !== 'http:') {
        throw new Error('Blocked redirect protocol')
      }
      if (prevParsed.protocol === 'https:' && nextParsed.protocol === 'http:') {
        throw new Error('Blocked insecure redirect downgrade from https to http')
      }
      currentUrl = nextParsed.toString()
      continue
    }
    return res
  }
  throw new Error('Too many redirects')
}

/**
 * Validate a remote manifest/seed URL. Allows `https:` always, and `http:` only for loopback
 * (used by local tests or self-hosted mirrors).
 * @param {string} raw
 * @returns {string}
 */
export function normalizeSeedUrl (raw) {
  const text = String(raw || '').trim()
  if (!text) return ''
  try {
    const u = new URL(text)
    if (u.protocol === 'https:') return u.toString()
    if (u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]')) {
      return u.toString()
    }
    return ''
  } catch {
    return ''
  }
}

/**
 * Minimal pure-JS streaming POSIX/USTAR/GNU/PAX tar extractor.
 * Extracts only whitelisted relative paths inside `outDir`, rejecting any path traversal.
 * @param {AsyncIterable<Buffer>} stream
 * @param {string} outDir
 * @param {Set<string>} [wanted]
 * @param {{ signal?: AbortSignal }} [opts]
 */
export async function extractTarStream (stream, outDir, wanted = new Set([ANSWERS_REL]), opts = {}) {
  const rootDir = path.resolve(outDir)
  let buf = Buffer.alloc(0)
  let currentFile = null
  let remaining = 0
  let pad = 0
  let nextLongName = null
  let nextPaxPath = null
  const extracted = []
  const tempFiles = new Set()

  const normalizeRel = (p) => String(p || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')

  const openTarget = (rel) => {
    const segments = rel.split('/').filter(Boolean)
    if (!segments.length || segments.some((s) => s === '..' || s === '.')) {
      throw new Error(`Refusing unsafe archive path: ${rel}`)
    }
    const dest = path.resolve(rootDir, ...segments)
    if (!dest.startsWith(rootDir + path.sep) && dest !== rootDir) {
      throw new Error(`Refusing archive path outside target directory: ${rel}`)
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    const tmp = `${dest}.tmp.${process.pid}.${Date.now()}`
    tempFiles.add(tmp)
    const ws = fs.createWriteStream(tmp)
    const target = { rel, dest, tmp, ws, writeError: null, onWriteError: null }
    ws.on('error', (err) => {
      target.writeError = err
      const cb = target.onWriteError
      target.onWriteError = null
      if (cb) cb(err)
    })
    return target
  }

  const closeTarget = async (target) => {
    if (!target) return
    if (target.writeError) throw target.writeError
    await new Promise((resolve, reject) => {
      target.onWriteError = reject
      target.ws.end(() => {
        target.onWriteError = null
        if (target.writeError) reject(target.writeError)
        else resolve()
      })
    })
    fs.renameSync(target.tmp, target.dest)
    tempFiles.delete(target.tmp)
    extracted.push(target.rel)
  }

const MAX_TAR_META_BYTES = 64 * 1024
const MAX_TAR_EXTRACTED_BYTES = 2 * 1024 * 1024 * 1024

  const streamSinks = opts.streamSinks instanceof Map ? opts.streamSinks : null
  let totalExtractedBytes = 0
  let totalStreamBytes = 0
  try {
    for await (const chunk of stream) {
      if (opts.signal?.aborted) throw new Error('Seed import cancelled')
      totalStreamBytes += chunk.length
      if (totalStreamBytes > MAX_TAR_STREAM_BYTES) {
        throw new Error('Seed archive exceeds maximum decompressed stream size')
      }
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk

      while (buf.length > 0) {
        if (remaining > 0) {
          const take = Math.min(remaining, buf.length)
          const slice = buf.subarray(0, take)
          buf = buf.subarray(take)
          remaining -= take
          if (currentFile?.kind === 'sink') {
            totalExtractedBytes += take
            if (totalExtractedBytes > MAX_TAR_EXTRACTED_BYTES) {
              throw new Error('Seed archive exceeds maximum extracted size')
            }
            currentFile.sink.write(slice)
          } else if (currentFile?.kind === 'file') {
            totalExtractedBytes += take
            if (totalExtractedBytes > MAX_TAR_EXTRACTED_BYTES) {
              throw new Error('Seed archive exceeds maximum extracted size')
            }
            if (currentFile.writeError) throw currentFile.writeError
            if (!currentFile.ws.write(slice)) {
              await new Promise((resolve, reject) => {
                if (currentFile.writeError) return reject(currentFile.writeError)
                const onDrain = () => {
                  currentFile.onWriteError = null
                  resolve()
                }
                currentFile.onWriteError = (err) => {
                  currentFile.ws.removeListener('drain', onDrain)
                  reject(err)
                }
                currentFile.ws.once('drain', onDrain)
              })
            }
          } else if (currentFile?.kind === 'meta') {
            currentFile.bytes += take
            if (currentFile.bytes > MAX_TAR_META_BYTES) {
              throw new Error('Seed archive metadata entry too large')
            }
            currentFile.chunks.push(Buffer.from(slice))
          }
          if (remaining === 0) {
            if (currentFile?.kind === 'sink') {
              await currentFile.sink.end()
              extracted.push(currentFile.rel)
            } else if (currentFile?.kind === 'file') {
              await closeTarget(currentFile)
            } else if (currentFile?.kind === 'meta') {
              const raw = Buffer.concat(currentFile.chunks).toString('utf8')
              if (currentFile.type === 'L') {
                nextLongName = raw.replace(/\0+$/, '')
              } else if (currentFile.type === 'x') {
                const m = /\d+ path=([^\n]+)\n/.exec(raw)
                if (m) nextPaxPath = m[1]
              }
            }
            currentFile = null
          }
          continue
        }

        if (pad > 0) {
          if (buf.length < pad) break
          buf = buf.subarray(pad)
          pad = 0
          continue
        }

        if (buf.length < 512) break
        const header = buf.subarray(0, 512)
        buf = buf.subarray(512)

        let allZero = true
        for (let i = 0; i < 512; i++) {
          if (header[i] !== 0) { allZero = false; break }
        }
        if (allZero) continue

        const typeByte = header[156]
        const type = typeByte === 0 ? '0' : String.fromCharCode(typeByte)
        const sizeStr = header.subarray(124, 136).toString('ascii').replace(/\0.*$/, '').trim()
        if (sizeStr && !/^[0-7]+$/.test(sizeStr)) {
          throw new Error('Invalid tar entry size')
        }
        const size = sizeStr ? parseInt(sizeStr, 8) : 0
        if (!Number.isSafeInteger(size) || size < 0) {
          throw new Error('Invalid tar entry size')
        }
        const nameRaw = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '')
        const prefixRaw = header.subarray(345, 500).toString('utf8').replace(/\0.*$/, '')
        const defaultName = prefixRaw ? `${prefixRaw}/${nameRaw}` : nameRaw
        const rel = normalizeRel(nextPaxPath || nextLongName || defaultName)

        if (type === 'L' || type === 'x') {
          if (size > MAX_TAR_META_BYTES) throw new Error('Seed archive metadata entry too large')
          currentFile = { kind: 'meta', type, chunks: [], bytes: 0 }
          remaining = size
          pad = (512 - (size % 512)) % 512
          continue
        }

        nextLongName = null
        nextPaxPath = null

        if ((type === '0' || type === '\0') && streamSinks?.has(rel)) {
          const sink = streamSinks.get(rel)
          currentFile = { kind: 'sink', rel, sink }
          if (size === 0) {
            await sink.end()
            extracted.push(rel)
            currentFile = null
          }
        } else if ((type === '0' || type === '\0') && wanted.has(rel)) {
          const target = openTarget(rel)
          currentFile = { kind: 'file', ...target }
          if (size === 0) {
            await closeTarget(target)
            currentFile = null
          }
        } else {
          currentFile = null
        }
        remaining = size
        pad = (512 - (size % 512)) % 512
      }
    }
    return extracted
  } catch (err) {
    if (currentFile?.kind === 'sink') {
      try { currentFile.sink.abort?.() } catch {}
    }
    if (currentFile?.kind === 'file') {
      try { currentFile.ws.destroy() } catch {}
    }
    for (const tmp of tempFiles) {
      try { fs.rmSync(tmp, { force: true }) } catch {}
    }
    throw err
  }
}

/**
 * Create a streaming JSONL -> chunked zstd block packer.
 * Never writes an uncompressed 600 MB `.jsonl` file to disk: buffers up to 128 KiB / 64 episodes
 * in memory, compresses each block independently with zstd, and emits an O(1) compressed block index.
 */
export function createStreamingBlockPacker (blocksPath, indexPath, { onProgress = null, signal = null } = {}) {
  fs.mkdirSync(path.dirname(blocksPath), { recursive: true })
  const tmpBlocks = `${blocksPath}.tmp.${process.pid}.${Date.now()}`
  const tmpIndex = `${indexPath}.tmp.${process.pid}.${Date.now()}`
  let fd = fs.openSync(tmpBlocks, 'w')

  const blocks = []
  const episodes = Object.create(null)
  let blockOffset = 0
  let codec = 'zstd'
  let lines = 0
  let withRows = 0
  let rawBytesRead = 0
  let leftover = Buffer.alloc(0)
  let pendingRecords = []
  let pendingBytes = 0
  let lastEmit = 0
  let finalized = false

  const flushBlock = () => {
    if (!pendingRecords.length) return
    const blockIdx = blocks.length
    const parts = []
    let cursor = 0
    for (let i = 0; i < pendingRecords.length; i++) {
      const { key, buf } = pendingRecords[i]
      if (i > 0) {
        parts.push(Buffer.from('\n'))
        cursor += 1
      }
      episodes[key] = [blockIdx, cursor, buf.length]
      parts.push(buf)
      cursor += buf.length
    }
    const rawBlock = parts.length === 1 ? parts[0] : Buffer.concat(parts, cursor)
    const compressed = compressBlock(rawBlock)
    codec = compressed.codec
    fs.writeSync(fd, compressed.data, 0, compressed.data.length, blockOffset)
    blocks.push([blockOffset, compressed.data.length])
    blockOffset += compressed.data.length
    pendingRecords = []
    pendingBytes = 0
  }

  const processLine = (lineBuf) => {
    if (!lineBuf.length) return
    lines++
    const head = lineBuf.subarray(0, Math.min(256, lineBuf.length)).toString('utf8')
    const idM = /"anilistId":(\d+)/.exec(head)
    const epM = /"episode":(\d+)/.exec(head)
    if (!idM || !epM) return
    // Skip records with no release rows, no ranked picks, AND no possible rows (openSeedStore returns null for them anyway).
    const emptyRows = head.includes('"rows":[]')
    if (emptyRows && !lineBuf.includes('"ranked":[{') && !lineBuf.includes('"possible":[{')) return
    const key = `${idM[1]}:${epM[1]}`
    const copy = Buffer.from(lineBuf)
    pendingRecords.push({ key, buf: copy })
    pendingBytes += copy.length + 1
    withRows++
    if (pendingBytes >= BLOCK_TARGET_BYTES || pendingRecords.length >= BLOCK_MAX_RECORDS) {
      flushBlock()
    }
  }

  const write = (chunk) => {
    if (signal?.aborted) throw new Error('Seed import cancelled')
    rawBytesRead += chunk.length
    const combined = leftover.length ? Buffer.concat([leftover, chunk]) : chunk
    let start = 0
    while (true) {
      const nl = combined.indexOf(10, start)
      if (nl < 0) break
      let end = nl
      if (end > start && combined[end - 1] === 13) end--
      processLine(combined.subarray(start, end))
      start = nl + 1
    }
    leftover = start < combined.length ? Buffer.from(combined.subarray(start)) : Buffer.alloc(0)
    const now = Date.now()
    if (onProgress && now - lastEmit >= 180) {
      lastEmit = now
      onProgress({ lines, episodesIndexed: Object.keys(episodes).length + pendingRecords.length, rawBytesRead })
    }
  }

  const end = async () => {
    if (finalized) return result
    finalized = true
    if (signal?.aborted) {
      abort()
      throw new Error('Seed import cancelled')
    }
    if (leftover.length) {
      let endIdx = leftover.length
      if (endIdx > 0 && leftover[endIdx - 1] === 13) endIdx--
      processLine(leftover.subarray(0, endIdx))
      leftover = Buffer.alloc(0)
    }
    flushBlock()
    if (fd != null) {
      fs.closeSync(fd)
      fd = null
    }
    const idxPayload = Buffer.from(JSON.stringify({ v: 2, codec, blocks, episodes }), 'utf8')
    const compIdx = compressBlock(idxPayload)
    fs.mkdirSync(path.dirname(indexPath), { recursive: true })
    fs.writeFileSync(tmpIndex, compIdx.data)
    fs.renameSync(tmpBlocks, blocksPath)
    fs.renameSync(tmpIndex, indexPath)
    const count = Object.keys(episodes).length
    result = {
      lines,
      episodesIndexed: count,
      withRows: count,
      blocksCount: blocks.length,
      blocksSize: blockOffset,
      indexSize: compIdx.data.length,
      answersSize: blockOffset + compIdx.data.length,
      format: 'zstd-blocks-v2',
      codec
    }
    return result
  }

  const abort = () => {
    if (fd != null) {
      try { fs.closeSync(fd) } catch {}
      fd = null
    }
    try { fs.rmSync(tmpBlocks, { force: true }) } catch {}
    try { fs.rmSync(tmpIndex, { force: true }) } catch {}
  }

  let result = null
  return { write, end, abort, getResult: () => result }
}

/**
 * Compact an existing legacy unpacked `live/serve/live/episode-answers.jsonl` seed into chunked
 * zstd blocks (`answers.blocks.zst` + `answers.blocks.idx.zst`) and delete the ~600 MB raw file.
 * `beforeReplace`: called once all of it is packed; until then the old one answers, also when this fails.
 */
export async function compactLegacySeed (seedDir, { onProgress = null, signal = null, beforeReplace = null, log = () => {} } = {}) {
  const dir = path.resolve(seedDir)
  const legacyAnswers = path.join(dir, ...ANSWERS_REL.split('/'))
  const blocksFile = path.join(dir, BLOCKS_FILE)
  const blocksIndexFile = path.join(dir, BLOCKS_INDEX_FILE)
  const metaFile = path.join(dir, 'seed-meta.json')
  if (!fs.existsSync(legacyAnswers) || fs.existsSync(blocksFile)) {
    return { compacted: false }
  }
  const t0 = Date.now()
  const totalBytes = (() => { try { return fs.statSync(legacyAnswers).size } catch { return 0 } })()
  const stageDir = fs.mkdtempSync(path.join(dir, '.seed-stage-compact-'))
  const stagedBlocks = path.join(stageDir, BLOCKS_FILE)
  const stagedIndex = path.join(stageDir, BLOCKS_INDEX_FILE)
  const packer = createStreamingBlockPacker(stagedBlocks, stagedIndex, {
    signal,
    onProgress: (p) => {
      const pct = totalBytes > 0 ? Math.min(99, Math.round((p.rawBytesRead / totalBytes) * 100)) : 0
      onProgress?.({ phase: 'indexing', percent: pct, episodesIndexed: p.episodesIndexed })
    }
  })
  try {
    for await (const chunk of fs.createReadStream(legacyAnswers, { highWaterMark: 1024 * 1024 })) {
      packer.write(chunk)
    }
    const stats = await packer.end()
    beforeReplace?.()
    fs.renameSync(stagedBlocks, blocksFile)
    fs.renameSync(stagedIndex, blocksIndexFile)
    let prevMeta = {}
    try {
      if (fs.existsSync(metaFile)) prevMeta = JSON.parse(fs.readFileSync(metaFile, 'utf8'))
    } catch {}
    const nextMeta = {
      ...prevMeta,
      ...stats,
      compactedAt: new Date().toISOString(),
      compactedFromBytes: totalBytes
    }
    const tmpMeta = `${metaFile}.tmp.${process.pid}`
    fs.writeFileSync(tmpMeta, JSON.stringify(nextMeta, null, 2) + '\n')
    fs.renameSync(tmpMeta, metaFile)
    cleanupLegacyUnpackedSeed(dir)
    const elapsedSec = Math.max(1, Math.round((Date.now() - t0) / 1000))
    log(`compacted legacy seed ${(totalBytes / (1024 * 1024)).toFixed(1)} MB -> ${(stats.answersSize / (1024 * 1024)).toFixed(1)} MB (${stats.episodesIndexed} episodes) in ${elapsedSec}s`)
    return { compacted: true, ...nextMeta }
  } catch (err) {
    packer.abort()
    throw err
  } finally {
    try { fs.rmSync(stageDir, { recursive: true, force: true }) } catch {}
  }
}

/**
 * Scan `episode-answers.jsonl` in one streaming pass and write an O(1) byte-offset index:
 * `{ "<anilistId>:<episode>": [offset, byteLength] }` (latest record with rows wins).
 */
export async function buildAnswersIndex (answersPath, indexPath, { onProgress = null, signal = null } = {}) {
  const map = Object.create(null)
  const hasRows = new Set()
  const totalBytes = (() => { try { return fs.statSync(answersPath).size } catch { return 0 } })()
  let offset = 0
  let leftover = Buffer.alloc(0)
  let lines = 0
  let lastEmit = 0

  const indexLine = (lineBuf, lineOffset) => {
    if (!lineBuf.length) return
    lines++
    const head = lineBuf.subarray(0, Math.min(256, lineBuf.length)).toString('utf8')
    const idM = /"anilistId":(\d+)/.exec(head)
    const epM = /"episode":(\d+)/.exec(head)
    if (!idM || !epM) return
    const key = `${idM[1]}:${epM[1]}`
    const emptyRows = head.includes('"rows":[]')
    if (!emptyRows || !hasRows.has(key)) {
      map[key] = [lineOffset, lineBuf.length]
      if (!emptyRows) hasRows.add(key)
    }
  }

  for await (const chunk of fs.createReadStream(answersPath, { highWaterMark: 1024 * 1024 })) {
    if (signal?.aborted) throw new Error('Seed indexing cancelled')
    const combined = leftover.length ? Buffer.concat([leftover, chunk]) : chunk
    let start = 0
    while (true) {
      const nl = combined.indexOf(10, start)
      if (nl < 0) break
      let end = nl
      if (end > start && combined[end - 1] === 13) end--
      indexLine(combined.subarray(start, end), offset + start)
      start = nl + 1
    }
    offset += start
    leftover = start < combined.length ? Buffer.from(combined.subarray(start)) : Buffer.alloc(0)
    const now = Date.now()
    if (onProgress && now - lastEmit >= 150) {
      lastEmit = now
      const pct = totalBytes > 0 ? Math.min(99, Math.round((offset / totalBytes) * 100)) : 0
      onProgress({ phase: 'indexing', percent: pct, episodesIndexed: Object.keys(map).length })
    }
  }
  if (leftover.length) indexLine(leftover, offset)

  const keys = Object.keys(map)
  const tmp = `${indexPath}.tmp.${process.pid}`
  fs.mkdirSync(path.dirname(indexPath), { recursive: true })
  fs.writeFileSync(tmp, JSON.stringify(map))
  fs.renameSync(tmp, indexPath)
  onProgress?.({ phase: 'indexing', percent: 100, episodesIndexed: keys.length })
  return { lines, episodesIndexed: keys.length, withRows: hasRows.size }
}

/**
 * Download, verify SHA-256, extract, and index a seed snapshot into `seedDir`.
 * Emits throttled progress updates via `onProgress`.
 */
export async function importSeed ({
  seedUrl,
  seedMetaUrl = '',
  seedDir,
  force = false,
  fetchImpl = fetch,
  signal = null,
  onProgress = null,
  beforeReplace = null,
  log = () => {}
} = {}) {
  const safeSeedUrl = normalizeSeedUrl(seedUrl)
  if (!safeSeedUrl) throw new Error('A valid HTTPS seed URL is required')
  const safeMetaUrl = seedMetaUrl ? normalizeSeedUrl(seedMetaUrl) : ''

  const dir = path.resolve(seedDir)
  fs.mkdirSync(dir, { recursive: true })
  cleanupOrphanedSeedTemps(dir)
  const metaFile = path.join(dir, 'seed-meta.json')
  const indexFile = path.join(dir, 'answers.idx.json')
  const answersFile = path.join(dir, ...ANSWERS_REL.split('/'))
  const blocksFile = path.join(dir, BLOCKS_FILE)
  const blocksIndexFile = path.join(dir, BLOCKS_INDEX_FILE)

  onProgress?.({ phase: 'meta', percent: 0, downloadedBytes: 0, totalBytes: 0, message: 'Checking index version…' })

  const combineSignal = (timeoutMs) => {
    const timeoutSig = AbortSignal.timeout(timeoutMs)
    if (!signal) return timeoutSig
    if (typeof AbortSignal.any === 'function') return AbortSignal.any([signal, timeoutSig])
    return signal
  }

  let remoteMeta = null
  if (safeMetaUrl) {
    try {
      const r = await fetchSeedChecked(safeMetaUrl, { signal: combineSignal(15000) }, fetchImpl)
      if (r.ok) remoteMeta = await r.json()
    } catch (err) {
      if (signal?.aborted) throw new Error('Seed import cancelled')
    }
  }

  const hasV2 = fs.existsSync(metaFile) && fs.existsSync(blocksFile) && fs.existsSync(blocksIndexFile)
  const hasLegacy = fs.existsSync(metaFile) && fs.existsSync(indexFile) && fs.existsSync(answersFile)
  if (!force && (hasV2 || hasLegacy)) {
    try {
      const localMeta = JSON.parse(fs.readFileSync(metaFile, 'utf8'))
      if (!remoteMeta?.sha256 || localMeta?.sha256 === remoteMeta.sha256) {
        if (!hasV2 && hasLegacy) {
          // Existing matching legacy unpacked seed: compact in-place to save ~600 MB without re-downloading.
          const compacted = await compactLegacySeed(dir, { onProgress, signal, beforeReplace, log })
          if (compacted?.compacted) {
            onProgress?.({
              phase: 'ready',
              percent: 100,
              downloadedBytes: compacted.bytes || 0,
              totalBytes: compacted.bytes || 0,
              episodesIndexed: compacted.episodesIndexed || 0,
              message: `Ready · ${Number(compacted.episodesIndexed || 0).toLocaleString()} episodes indexed`
            })
            return { skipped: true, alreadyUpToDate: true, ...compacted }
          }
        }
        onProgress?.({
          phase: 'ready',
          percent: 100,
          downloadedBytes: localMeta.bytes || 0,
          totalBytes: localMeta.bytes || 0,
          episodesIndexed: localMeta.episodesIndexed || 0,
          message: 'Local index already up to date'
        })
        return { skipped: true, alreadyUpToDate: true, ...localMeta }
      }
    } catch {}
  }

  const t0 = Date.now()
  log(`downloading seed from ${shownHost(new URL(safeSeedUrl).host)} ...`) // its path can hold a key
  const res = await fetchSeedChecked(safeSeedUrl, { signal: combineSignal(1800_000) }, fetchImpl)
  if (!res.ok || !res.body) throw new Error(`Index download failed: HTTP ${res.status}`)

  const headerLen = Number(res.headers?.get?.('content-length') || 0)
  if (headerLen > MAX_SEED_DOWNLOAD_BYTES) {
    try { await res.body?.cancel?.() } catch {}
    throw new Error('Index archive exceeds maximum download size')
  }
  const totalBytes = headerLen > 0 ? headerLen : (Number(remoteMeta?.bytes) || 0)

  const hash = crypto.createHash('sha256')
  let bytes = 0
  let lastEmit = 0
  const nodeStream = Readable.fromWeb(res.body)
  nodeStream.on('data', (chunk) => {
    bytes += chunk.length
    if (bytes > MAX_SEED_DOWNLOAD_BYTES) {
      nodeStream.destroy(new Error('Index archive exceeds maximum download size'))
      return
    }
    hash.update(chunk)
    const now = Date.now()
    if (onProgress && now - lastEmit >= 150) {
      lastEmit = now
      const pct = totalBytes > 0 ? Math.min(95, Math.round((bytes / totalBytes) * 95)) : 0
      onProgress({
        phase: 'downloading',
        percent: pct,
        downloadedBytes: bytes,
        totalBytes,
        message: totalBytes > 0
          ? `Downloading index… ${(bytes / (1024 * 1024)).toFixed(1)} / ${(totalBytes / (1024 * 1024)).toFixed(0)} MB`
          : `Downloading index… ${(bytes / (1024 * 1024)).toFixed(1)} MB`
      })
    }
  })

  if (typeof zlib.createZstdDecompress !== 'function') {
    throw new Error('This runtime does not support zstd decompression')
  }
  const stageDir = fs.mkdtempSync(path.join(dir, '.seed-stage-'))
  const stagedBlocksFile = path.join(stageDir, BLOCKS_FILE)
  const stagedIndexFile = path.join(stageDir, BLOCKS_INDEX_FILE)
  const zstd = zlib.createZstdDecompress()
  const packer = createStreamingBlockPacker(stagedBlocksFile, stagedIndexFile, {
    signal,
    onProgress: (p) => {
      onProgress?.({
        phase: 'indexing',
        percent: Math.min(99, totalBytes > 0 ? Math.max(5, Math.round((bytes / totalBytes) * 95)) : 50),
        downloadedBytes: bytes,
        totalBytes: totalBytes || bytes,
        episodesIndexed: p.episodesIndexed,
        message: `Indexing episodes… (${Number(p.episodesIndexed || 0).toLocaleString()})`
      })
    }
  })
  const onAbort = () => {
    const err = new Error('Seed import cancelled')
    try { nodeStream.destroy(err) } catch {}
    try { zstd.destroy(err) } catch {}
    try { packer.abort() } catch {}
  }
  nodeStream.on('error', (err) => {
    try { zstd.destroy(err) } catch {}
  })
  if (signal) {
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
  }
  try {
    const streamSinks = new Map([[ANSWERS_REL, packer]])
    const extracted = await extractTarStream(nodeStream.pipe(zstd), stageDir, new Set(), { signal, streamSinks })
    const sha256 = hash.digest('hex')

    if (remoteMeta?.sha256 && remoteMeta.sha256 !== sha256) {
      throw new Error(`Index integrity check failed (SHA-256 mismatch)`)
    }
    const idx = packer.getResult()
    if (!extracted.includes(ANSWERS_REL) || !idx || !fs.existsSync(stagedBlocksFile) || !fs.existsSync(stagedIndexFile)) {
      throw new Error(`Index archive did not contain ${ANSWERS_REL}`)
    }

    onProgress?.({
      phase: 'indexing',
      percent: 99,
      downloadedBytes: bytes,
      totalBytes: totalBytes || bytes,
      episodesIndexed: idx.episodesIndexed,
      message: `Indexing episodes… (${Number(idx.episodesIndexed || 0).toLocaleString()})`
    })

    beforeReplace?.()
    fs.renameSync(stagedBlocksFile, blocksFile)
    fs.renameSync(stagedIndexFile, blocksIndexFile)
    // Remove any legacy 600 MB unpacked files left over from an earlier Shiro version.
    cleanupLegacyUnpackedSeed(dir)

    const meta = {
      seedUrl: safeSeedUrl,
      sha256,
      bytes,
      generatedAt: remoteMeta?.generatedAt || null,
      importedAt: new Date().toISOString(),
      elapsedSec: Math.round((Date.now() - t0) / 1000),
      ...idx
    }
    const tmpMeta = `${metaFile}.tmp.${process.pid}`
    fs.writeFileSync(tmpMeta, JSON.stringify(meta, null, 2) + '\n')
    fs.renameSync(tmpMeta, metaFile)

    onProgress?.({
      phase: 'ready',
      percent: 100,
      downloadedBytes: bytes,
      totalBytes: totalBytes || bytes,
      episodesIndexed: idx.episodesIndexed,
      message: `Ready · ${idx.episodesIndexed.toLocaleString()} episodes indexed`
    })
    log(`ready: ${idx.episodesIndexed} episodes indexed into ${idx.blocksCount} zstd blocks (${(idx.answersSize / (1024 * 1024)).toFixed(1)} MB on disk) in ${meta.elapsedSec}s`)
    return { skipped: false, ...meta }
  } finally {
    if (signal) signal.removeEventListener('abort', onAbort)
    try { packer.abort() } catch {}
    try { if (!nodeStream.destroyed) nodeStream.destroy() } catch {}
    try { if (!zstd.destroyed) zstd.destroy() } catch {}
    try { fs.rmSync(stageDir, { recursive: true, force: true }) } catch {}
  }
}

function appendTrackers (link, trackers = []) {
  if (!link || !link.startsWith('magnet:') || !Array.isArray(trackers) || !trackers.length) return link
  let out = link
  for (const t of trackers) {
    const enc = encodeURIComponent(t)
    if (!out.includes(enc) && !out.includes(t)) out += `&tr=${enc}`
  }
  return out
}

const CHIP_GOOD = 'var(--completed-color)'
const CHIP_WARN = 'var(--warning-color)'
const CHIP_BAD = 'var(--dropped-color)'
const CHIP_NEUTRAL = 'hsla(var(--white-color-hsl), 0.72)'

const SEED_SERVICES = [
  [/\bCrunchyroll\b|[\[(.\s_-]CR[\]).\s_-]/, 'Crunchyroll', '#f47521'],
  [/\bNetflix\b|[\[(.\s_-]NF[\]).\s_-]/, 'Netflix', '#e50914'],
  [/\b(?:Amazon|AMZN|Prime\s+Video)\b/i, 'Amazon', '#00a8e1'],
  [/\b(?:Disney\+?|DSNP)\b/i, 'Disney+', '#4f7cff'],
  [/\bHIDIVE\b/i, 'HIDIVE', '#00aeef'],
  [/\b(?:Bilibili|B-Global|BGlobal)\b/i, 'Bilibili', '#fb7299'],
  [/\bABEMA\b/i, 'ABEMA', '#33c27a'],
  [/\bHulu\b/i, 'Hulu', '#1ce783'],
  [/\b(?:Funimation|Funi)\b/i, 'Funimation', '#a34ff2'],
  [/[\[(.\s_-]ADN[\]).\s_-]/, 'ADN', '#1e90ff'],
  [/\b(?:U-NEXT|UNEXT)\b/i, 'U-NEXT', '#e0e0e0']
]

function parseSeedResolution (title) {
  const s = String(title || '')
  if (/\b(?:2160p?|4k|uhd|3840\s*[x×]\s*2160)\b/i.test(s)) return '2160'
  if (/\b(?:1080p?|1920\s*[x×]\s*1080|fhd)\b/i.test(s)) return '1080'
  if (/\b(?:720p?|1280\s*[x×]\s*720)\b/i.test(s)) return '720'
  if (/\b(?:540p?|960\s*[x×]\s*540)\b/i.test(s)) return '540'
  if (/\b(?:480p?|854\s*[x×]\s*480|640\s*[x×]\s*480|dvd)\b/i.test(s)) return '480'
  return ''
}

function seedTierFor (seeders) {
  if (seeders == null) return 'unknown'
  const n = Number(seeders) || 0
  if (n <= 0) return 'dead'
  if (n <= 3) return 'low'
  if (n <= 19) return 'ok'
  return 'good'
}

function parseSeedTerms (title, resolutionStr) {
  const s = String(title || '')
  const terms = []
  const seen = new Set()
  const add = (text, chip = CHIP_NEUTRAL) => {
    if (!text || seen.has(text)) return
    seen.add(text)
    terms.push({ text, chip })
  }
  // 1. Resolution
  if (resolutionStr) {
    const lines = Number(resolutionStr)
    add(`${resolutionStr}p`, lines >= 1080 ? CHIP_GOOD : lines >= 720 ? CHIP_WARN : CHIP_BAD)
  }
  // 2. Source
  if (/\b(?:blu-?ray|bdrip|bdremux|bd\b|brrip)\b/i.test(s)) add('Blu-ray')
  else if (/\bweb-?dl\b/i.test(s)) add('WEB-DL')
  else if (/\bweb-?rip\b/i.test(s)) add('WEBRip')
  else if (/\bweb\b/i.test(s)) add('WEB-DL')
  // 3. Video
  if (/\b(?:av1)\b/i.test(s)) add('AV1')
  else if (/\b(?:hevc|[xh]\.?265)\b/i.test(s)) add('HEVC')
  else if (/\b(?:avc|[xh]\.?264)\b/i.test(s)) add('AVC')
  if (/\b(?:10-?bit|hi10p?)\b/i.test(s)) add('10 Bit')
  if (/\b(?:hdr10\+?|hdr)\b/i.test(s)) add('HDR')
  // 4. Audio
  if (/\b(?:truehd)\b/i.test(s)) add('TrueHD')
  else if (/\b(?:flac)\b/i.test(s)) add('FLAC')
  else if (/\b(?:opus)\b/i.test(s)) add('Opus')
  else if (/\b(?:e-?ac-?3|ddp|dd\+)\b/i.test(s)) add('EAC3')
  else if (/\b(?:ac-?3|dd5\.1)\b/i.test(s)) add('AC3')
  else if (/\b(?:aac)\b/i.test(s)) add('AAC')
  if (/\b5\.1(?:ch)?\b/i.test(s)) add('5.1')
  // 5. Language
  if (/\b(?:dual[\s._-]?audio|eng[\s._+-]?jap|jpn[\s._+-]?eng)\b/i.test(s)) add('Dual Audio')
  if (/\b(?:multi[\s._-]?sub(?:s)?|multisub)\b/i.test(s)) add('Multi Sub')
  if (/\buncensored\b/i.test(s)) add('Uncensored')
  // 6. Streaming service (last, brand-colored)
  for (const [re, label, color] of SEED_SERVICES) {
    if (re.test(s)) {
      add(label, color)
      break
    }
  }
  return terms
}

function parseSeedBatchEpisodes (title, row) {
  if (Number.isSafeInteger(row?.episodesCovered) && row.episodesCovered > 0) return row.episodesCovered
  const s = String(title || '')
  // Only treat explicit batch ranges as multi-episode packs — never misread title numbers
  // followed by a single episode separator (e.g. "Kaiju No. 8 - 12", "Steins;Gate 0 - 05",
  // "Spy x Family Season 2 - 05") and never fabricate a synthetic episode count for bare "Season N".
  const patterns = [
    /[\[(]\s*0*(\d{1,3})\s*[-~–]\s*0*(\d{1,3})\s*[\])]/,
    /(?:^|[\s([._-])(?:episodes?|eps?\.?|s\d{1,2}e)\s*0*(\d{1,3})\s*[-~–]\s*(?:e|ep?\.?)?\s*0*(\d{1,3})(?:$|[\s)\]._,-])/i,
    /(?:^|[\s([._-])0*(\d{1,3})\s*[~–]\s*0*(\d{1,3})(?:$|[\s)\]._,-])/,
    /(?:^|[\s([._-])0*(\d{1,3})-0*(\d{1,3})(?:$|[\s)\]._,-])/
  ]
  for (const re of patterns) {
    const m = re.exec(s)
    if (!m) continue
    const a = Number(m[1])
    const b = Number(m[2])
    if (b > a && b - a <= 200) return (b - a) + 1
  }
  return 1
}

function cleanSeedDisplayName (title, group) {
  let out = String(title || '')
  if (group) {
    const escaped = group.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    out = out.replace(new RegExp(`^\\[${escaped}\\]\\s*`, 'i'), '')
  }
  out = out
    .replace(/\s*[[(][0-9a-f]{8}[\])]/gi, '')
    .replace(/\.(?:mkv|mp4|avi|m4v|webm|nzb|torrent)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
  return out || String(title || '')
}

function buildSeedLabels ({ isWinner, isSeadex, isSeadexBest, remake, rawDisc }) {
  const labels = []
  if (isWinner && !isSeadex) labels.push({ text: 'Best', cls: 'chip-good' })
  if (isSeadex) {
    labels.push({
      text: isSeadexBest ? 'Curated Best' : 'Curated Alternative',
      cls: isSeadexBest ? 'seadex-badge seadex-badge-best' : 'seadex-badge',
      title: isSeadexBest ? 'Picked as the best version on SeaDex, a site where fans compare versions' : 'An alternative pick on SeaDex, a site where fans compare versions'
    })
  }
  if (remake) labels.push({ text: 're-encode', cls: 'chip-warn' })
  if (rawDisc) labels.push({ text: 'Whole disc', cls: 'chip-bad', title: 'A whole Blu-ray or DVD, not a playable episode' })
  return labels
}

function seedRowToRankRow (row, idx, winnerHash, trackers = []) {
  const hash = String(row?.btih || row?.hash || '').toLowerCase()
  const validHash = HEX40.test(hash) ? hash : ''
  const title = String(row?.name || row?.title || '')
  const kind = row?.kind === 'nzb' || (!validHash && row?.nzbUrl) ? 'nzb' : 'torrent'
  const isWinner = (winnerHash && validHash && validHash === winnerHash) || (!winnerHash && idx === 0 && kind !== 'nzb')
  const isSeadex = row?.seadex === true
  const isSeadexBest = row?.seadexBest === true
  const remake = row?.remake === true
  const rawDisc = row?.rawDisc === true || /\b(?:bdmv|bdiso|bd50|bd25|dvd-?iso)\b/i.test(title)
  const cardType = isWinner && !isSeadex ? 'best' : 'default'
  const key = validHash ? `${kind}:${validHash}` : `${kind}:${title.toLowerCase().slice(0, 80)}`
  const rawLink = row?.link || (validHash ? `magnet:?xt=urn:btih:${validHash}&dn=${encodeURIComponent(title)}` : '')
  const link = appendTrackers(rawLink, trackers)
  const group = String(row?.group || /^\[([^\]]+)\]/.exec(title)?.[1] || '')
  const seeders = Number.isSafeInteger(row?.seeders) ? row.seeders : null
  const downloads = Number.isSafeInteger(row?.downloads) ? row.downloads : null
  const size = Number(row?.size) > 0 ? Number(row.size) : null
  const uploaded = typeof row?.uploaded === 'string' && row.uploaded ? row.uploaded : null
  const pageUrl = String(row?.pageUrl || '')
  const resolutionStr = parseSeedResolution(title)
  const episodesCovered = parseSeedBatchEpisodes(title, row)
  const packSize = episodesCovered > 1 && size ? { perEpisode: Math.round(size / episodesCovered), estimate: true } : null
  const terms = Array.isArray(row?.terms) && row.terms.length ? row.terms : parseSeedTerms(title, resolutionStr)
  const labels = Array.isArray(row?.labels) && row.labels.length
    ? row.labels
    : buildSeedLabels({ isWinner, isSeadex, isSeadexBest, remake, rawDisc })

  const possibleReason = typeof row?.possibleReason === 'string' && row.possibleReason.trim()
    ? row.possibleReason.trim()
    : (typeof row?.reason === 'string' && row.reason.trim() ? row.reason.trim() : null)
  const effectiveWinner = !possibleReason && isWinner
  const effectiveLabels = possibleReason ? labels.filter((l) => l.text !== 'Best') : labels

  return {
    key,
    copyKey: null,
    hash: validHash,
    kind,
    title,
    displayName: cleanSeedDisplayName(title, group),
    link,
    nzbUrl: String(row?.nzbUrl || ''),
    pageUrl,
    host: String(row?.host || (row?.nyaa ? 'nyaa' : 'seed')),
    size,
    episodesCovered,
    seeders,
    downloads,
    uploaded,
    group,
    groupName: group,
    type: effectiveWinner && !isSeadex ? 'best' : 'alt',
    cardType: possibleReason ? 'default' : cardType,
    crown: possibleReason ? null : (isSeadexBest ? 'curatedBest' : (effectiveWinner && !isSeadex ? 'best' : null)),
    ladderSection: row?.ladderSection || null,
    sectionLabel: null,
    labels: effectiveLabels,
    terms,
    packSize,
    seedTier: kind === 'nzb' ? null : seedTierFor(seeders),
    showSeeders: kind !== 'nzb' && seeders != null,
    scoreBreakdown: null,
    seadex: isSeadex,
    seadexBest: isSeadexBest,
    trusted: row?.trusted === true || row?.nyaaTrusted === true,
    trustedBy: isSeadex ? 'seadex' : (row?.trusted === true || row?.nyaaTrusted === true ? 'uploader' : null),
    remake,
    rawDisc,
    possibleReason,
    language: null,
    adult: false,
    _seedResolution: resolutionStr
  }
}

/**
 * Open an indexed seed directory for sub-millisecond `(anilistId, episode)` lookups.
 * Prefers compact chunked zstd storage (`answers.blocks.zst` + `answers.blocks.idx.zst`, ~25–35 MB)
 * and transparently falls back to legacy unpacked `episode-answers.jsonl` until compacted.
 */
export function openSeedStore (seedDir) {
  const dir = path.resolve(seedDir)
  const blocksFile = path.join(dir, BLOCKS_FILE)
  const blocksIndexFile = path.join(dir, BLOCKS_INDEX_FILE)
  const indexFile = path.join(dir, 'answers.idx.json')
  const answersFile = path.join(dir, ...ANSWERS_REL.split('/'))
  const metaFile = path.join(dir, 'seed-meta.json')

  let mode = null // 'v2-blocks' | 'legacy'
  let index = null
  let blocks = null
  let codec = 'zstd'
  let fd = null
  let meta = null
  const blockCache = new Map()

  function load () {
    close()
    try {
      if (fs.existsSync(metaFile)) meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'))
    } catch {
      meta = null
    }

    // 1. Prefer compact chunked zstd blocks (v2).
    if (fs.existsSync(blocksFile) && fs.existsSync(blocksIndexFile)) {
      try {
        const compIdx = fs.readFileSync(blocksIndexFile)
        const idxCodec = meta?.codec === 'gzip' ? 'gzip' : 'zstd'
        const parsed = JSON.parse(decompressBlock(compIdx, idxCodec).toString('utf8'))
        if (parsed?.v === 2 && Array.isArray(parsed.blocks) && parsed.episodes && typeof parsed.episodes === 'object') {
          fd = fs.openSync(blocksFile, 'r')
          if (Number.isSafeInteger(meta?.blocksSize) && meta.blocksSize > 0) {
            const actualSize = fs.fstatSync(fd).size
            if (actualSize !== meta.blocksSize) {
              close()
              return false
            }
          }
          mode = 'v2-blocks'
          codec = parsed.codec === 'gzip' ? 'gzip' : 'zstd'
          blocks = parsed.blocks
          index = new Map(Object.entries(parsed.episodes))
          return true
        }
      } catch {
        close()
      }
    }

    // 2. Fallback to legacy unpacked JSONL until background compaction finishes.
    if (!fs.existsSync(indexFile) || !fs.existsSync(answersFile)) return false
    try {
      const parsed = JSON.parse(fs.readFileSync(indexFile, 'utf8'))
      index = new Map(Object.entries(parsed))
      fd = fs.openSync(answersFile, 'r')
      if (Number.isSafeInteger(meta?.answersSize) && meta.answersSize > 0 && !meta?.format) {
        const actualSize = fs.fstatSync(fd).size
        if (actualSize !== meta.answersSize) {
          close()
          return false
        }
      }
      mode = 'legacy'
      return true
    } catch {
      close()
      return false
    }
  }

  function close () {
    if (fd != null) {
      try { fs.closeSync(fd) } catch {}
      fd = null
    }
    mode = null
    index = null
    blocks = null
    blockCache.clear()
  }

  function readDecompressedBlock (blockIdx) {
    const cached = blockCache.get(blockIdx)
    if (cached) {
      blockCache.delete(blockIdx)
      blockCache.set(blockIdx, cached)
      return cached
    }
    const spec = blocks?.[blockIdx]
    if (!Array.isArray(spec) || spec.length < 2) return null
    const [bOff, bLen] = spec
    if (!Number.isSafeInteger(bOff) || bOff < 0 || !Number.isSafeInteger(bLen) || bLen <= 0 || bLen > MAX_BLOCK_BYTES) return null
    const comp = Buffer.allocUnsafe(bLen)
    const n = fs.readSync(fd, comp, 0, bLen, bOff)
    if (n !== bLen) return null
    try {
      const raw = decompressBlock(comp, codec)
      blockCache.set(blockIdx, raw)
      if (blockCache.size > BLOCK_CACHE_MAX) {
        blockCache.delete(blockCache.keys().next().value)
      }
      return raw
    } catch {
      return null
    }
  }

  function readRawRecord (anilistId, episode) {
    if (!index || fd == null) return null
    const loc = index.get(`${anilistId}:${episode}`)
    if (!loc) return null
    if (mode === 'v2-blocks') {
      const [blockIdx, recOff, recLen] = loc
      if (!Number.isSafeInteger(blockIdx) || blockIdx < 0 || !Number.isSafeInteger(recOff) || recOff < 0 || !Number.isSafeInteger(recLen) || recLen <= 0 || recLen > MAX_RECORD_BYTES) return null
      const rawBlock = readDecompressedBlock(blockIdx)
      if (!rawBlock || recOff + recLen > rawBlock.length) return null
      try {
        return JSON.parse(rawBlock.subarray(recOff, recOff + recLen).toString('utf8'))
      } catch {
        return null
      }
    }
    const [offset, length] = loc
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length <= 0 || length > MAX_RECORD_BYTES) return null
    const buf = Buffer.allocUnsafe(length)
    const n = fs.readSync(fd, buf, 0, length, offset)
    if (n !== length) return null
    try {
      return JSON.parse(buf.toString('utf8'))
    } catch {
      return null
    }
  }

  function getRankPayload (anilistId, episode, { trackers = [], resolution = '' } = {}) {
    const rec = readRawRecord(anilistId, episode)
    if (!rec) return null
    const baseRows = Array.isArray(rec.rows) ? rec.rows : []
    const pickRanked = Array.isArray(rec.answer?.pick?.ranked) ? rec.answer.pick.ranked : []
    const basePossible = [
      ...(Array.isArray(rec.possible) ? rec.possible : []),
      ...(Array.isArray(rec.answer?.pick?.possible) ? rec.answer.pick.possible : [])
    ]
    if (!baseRows.length && !pickRanked.length && !basePossible.length) return null

    const byHash = new Map()
    const merged = []
    for (const r of baseRows) {
      if (!r) continue
      const h = String(r.btih || r.hash || '').toLowerCase()
      const copy = { ...r }
      if (HEX40.test(h)) byHash.set(h, copy)
      merged.push(copy)
    }
    for (const r of pickRanked) {
      if (!r) continue
      const h = String(r.hash || r.btih || '').toLowerCase()
      const existing = HEX40.test(h) ? byHash.get(h) : null
      if (existing) {
        if (existing.seeders == null && Number.isSafeInteger(r.seeders)) existing.seeders = r.seeders
        if (r.trusted === true) existing.trusted = true
        if (r.seadex === true) existing.seadex = true
        if (r.group && !existing.group) existing.group = r.group
        if (r.ladderSection && !existing.ladderSection) existing.ladderSection = r.ladderSection
        if (!existing.name && r.title) existing.name = r.title
      } else {
        const entry = {
          btih: HEX40.test(h) ? h : '',
          name: String(r.title || r.name || ''),
          group: String(r.group || ''),
          seeders: Number.isSafeInteger(r.seeders) ? r.seeders : null,
          trusted: r.trusted === true,
          seadex: r.seadex === true,
          seadexBest: r.seadexBest === true,
          kind: r.kind === 'nzb' ? 'nzb' : 'torrent',
          ladderSection: r.ladderSection || null,
          size: Number(r.size) > 0 ? Number(r.size) : null
        }
        if (HEX40.test(h)) byHash.set(h, entry)
        merged.push(entry)
      }
    }

    const wantedRes = String(resolution || '').replace(/p$/i, '').trim()
    const winnerHash = String(rec.answer?.pick?.winner?.hash || '').toLowerCase()
    const mapped = merged.map((r, i) => seedRowToRankRow(r, i, winnerHash, trackers))
    const torrents = mapped.filter((r) => r.kind !== 'nzb')
    const usenet = mapped.filter((r) => r.kind === 'nzb')
    const leadScore = (r) => {
      const resBonus = wantedRes && r._seedResolution === wantedRes ? 4 : 0
      return resBonus + (r.hash === winnerHash ? 3 : r.seadexBest ? 2 : r.cardType === 'best' ? 1 : 0)
    }
    torrents.sort((a, b) => leadScore(b) - leadScore(a))
    const unseeded = torrents.filter((r) => r.seeders === 0)
    const seededTorrents = torrents.filter((r) => r.seeders !== 0)
    const matchingRes = wantedRes ? seededTorrents.filter((r) => r._seedResolution === wantedRes) : seededTorrents
    const relaxed = Boolean(wantedRes && seededTorrents.length > 0 && matchingRes.length === 0)
    const recommended = wantedRes && matchingRes.length > 0 ? matchingRes : seededTorrents
    const restRes = wantedRes && matchingRes.length > 0 ? seededTorrents.filter((r) => r._seedResolution !== wantedRes) : []
    const allRecommended = [...recommended, ...restRes]

    // Re-sync the single Best crown/label onto the top non-curated row after resolution ordering,
    // and strip any stale Best crown/label from unseeded rows so two rows never claim "Best".
    let crowned = false
    for (const r of allRecommended) {
      if (!crowned && !r.seadex && !r.rawDisc) {
        r.type = 'best'
        r.cardType = 'best'
        r.crown = 'best'
        if (!r.labels.some((l) => l.text === 'Best')) r.labels = [{ text: 'Best', cls: 'chip-good' }, ...r.labels]
        crowned = true
      } else {
        r.type = 'alt'
        r.cardType = 'default'
        if (!r.seadexBest) r.crown = null
        r.labels = r.labels.filter((l) => l.text !== 'Best')
      }
    }
    for (const r of unseeded) {
      r.type = 'alt'
      r.cardType = 'default'
      if (!r.seadexBest) r.crown = null
      r.labels = r.labels.filter((l) => l.text !== 'Best')
    }
    const possibleSeen = new Set()
    const possibleMapped = []
    for (const r of basePossible) {
      if (!r) continue
      const h = String(r.btih || r.hash || '').toLowerCase()
      if (HEX40.test(h)) {
        if (byHash.has(h) || possibleSeen.has(h)) continue
        possibleSeen.add(h)
      }
      const reason = typeof r.possibleReason === 'string' && r.possibleReason.trim()
        ? r.possibleReason.trim()
        : (typeof r.reason === 'string' && r.reason.trim() ? r.reason.trim() : 'name_unconfirmed')
      possibleMapped.push(seedRowToRankRow({ ...r, possibleReason: reason }, merged.length + possibleMapped.length, '', trackers))
    }

    const stripInternal = (r) => { const { _seedResolution, ...clean } = r; return clean }
    const cleanRecommended = allRecommended.map(stripInternal)
    const cleanUnseeded = unseeded.map(stripInternal)
    const cleanUsenet = usenet.map(stripInternal)
    const cleanPossible = possibleMapped.map(stripInternal)
    const cleanRaw = [...mapped, ...possibleMapped].map(stripInternal)
    const autoplayRow = cleanRecommended[0] || cleanUnseeded[0] || null

    return {
      source: 'seed',
      anilistId,
      episode,
      seededAt: rec.at || meta?.generatedAt || null,
      sections: {
        recommended: cleanRecommended,
        unconfirmed: [],
        usenet: cleanUsenet,
        private: [],
        foreign: [],
        possible: cleanPossible,
        unseeded: cleanUnseeded,
        raw: cleanRaw
      },
      autoplay: autoplayRow?.key || null,
      hiddenRevisions: 0,
      resolution: {
        relaxed,
        matched: wantedRes ? matchingRes.length : cleanRecommended.length,
        wanted: wantedRes || '1080'
      }
    }
  }

  load()

  return {
    get ready () { return !!(index && fd != null) },
    get count () { return index ? index.size : 0 },
    get meta () { return meta },
    get format () { return mode },
    get hasLegacyUnpacked () { return fs.existsSync(answersFile) },
    reload: load,
    close,
    readRawRecord,
    has: (anilistId, episode) => !!index?.has(`${anilistId}:${episode}`),
    getRankPayload
  }
}
