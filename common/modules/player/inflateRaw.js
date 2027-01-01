/**
 * Pure-JS RFC 1951 (raw DEFLATE) & RFC 1952 (GZIP) decompressor fallback for runtimes
 * where `DecompressionStream` is absent (Chromium 79 / LG webOS 6.0) or lacks `'deflate-raw'`
 * (Chromium 80-102 / LG webOS 22 / older Android & Fire TV WebViews).
 *
 * Strictly bounded by `maxBytes` so a zip/gzip bomb cannot allocate unbounded memory.
 */

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258]
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0]
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577]
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13]
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]

function buildHuffman (lengths) {
  let maxBits = 0
  const blCount = new Int32Array(16)
  for (let i = 0; i < lengths.length; i++) {
    const l = lengths[i]
    if (l > 0) {
      if (l > 15) throw new Error('Invalid Huffman bit length')
      blCount[l]++
      if (l > maxBits) maxBits = l
    }
  }
  if (maxBits === 0) return { table: new Int32Array(0), maxBits: 0 }
  const nextCode = new Int32Array(16)
  let code = 0
  for (let bits = 1; bits <= maxBits; bits++) {
    code = (code + blCount[bits - 1]) << 1
    nextCode[bits] = code
  }
  const size = 1 << maxBits
  const table = new Int32Array(size)
  table.fill(-1)
  for (let sym = 0; sym < lengths.length; sym++) {
    const len = lengths[sym]
    if (len === 0) continue
    let c = nextCode[len]++
    let rev = 0
    for (let b = 0; b < len; b++) {
      rev = (rev << 1) | (c & 1)
      c >>= 1
    }
    const entry = (sym << 4) | len
    const step = 1 << len
    for (let idx = rev; idx < size; idx += step) {
      table[idx] = entry
    }
  }
  return { table, maxBits }
}

const FIXED_LIT = (() => {
  const lens = new Uint8Array(288)
  lens.fill(8, 0, 144)
  lens.fill(9, 144, 256)
  lens.fill(7, 256, 280)
  lens.fill(8, 280, 288)
  return buildHuffman(lens)
})()

const FIXED_DIST = (() => {
  const lens = new Uint8Array(32)
  lens.fill(5)
  return buildHuffman(lens)
})()

/**
 * Inflate raw DEFLATE (RFC 1951) bytes with a strict output byte cap.
 * @param {Uint8Array} src
 * @param {number} [maxBytes=15 * 1024 * 1024]
 * @returns {{ ok: true, bytes: Uint8Array } | { ok: false, error: string }}
 */
export function inflateRawBytes (src, maxBytes = 15 * 1024 * 1024) {
  if (!(src instanceof Uint8Array)) return { ok: false, error: 'Invalid compressed subtitle data' }
  const len = src.byteLength
  let bytePos = 0
  let bitBuf = 0
  let bitCount = 0

  const ensureBits = (n) => {
    while (bitCount < n) {
      if (bytePos >= len) return false
      bitBuf |= src[bytePos++] << bitCount
      bitCount += 8
    }
    return true
  }

  const readBits = (n) => {
    if (n === 0) return 0
    if (!ensureBits(n)) throw new Error('Truncated compressed stream')
    const val = bitBuf & ((1 << n) - 1)
    bitBuf >>>= n
    bitCount -= n
    return val
  }

  const decodeSym = (huff) => {
    if (huff.maxBits === 0) throw new Error('Empty Huffman table')
    while (bitCount < huff.maxBits && bytePos < len) {
      bitBuf |= src[bytePos++] << bitCount
      bitCount += 8
    }
    const entry = huff.table[bitBuf & ((1 << huff.maxBits) - 1)]
    if (entry < 0) throw new Error('Invalid Huffman code')
    const bits = entry & 0xf
    if (bits > bitCount) throw new Error('Truncated Huffman code')
    bitBuf >>>= bits
    bitCount -= bits
    return entry >>> 4
  }

  let cap = Math.min(maxBytes, Math.max(4096, len * 3))
  let out = new Uint8Array(cap)
  let outPos = 0

  const grow = (need) => {
    if (outPos + need > maxBytes) throw new Error('LIMIT_EXCEEDED')
    if (outPos + need <= out.byteLength) return
    let nextCap = out.byteLength
    while (nextCap < outPos + need) nextCap = Math.min(maxBytes, nextCap * 2)
    const next = new Uint8Array(nextCap)
    next.set(out.subarray(0, outPos))
    out = next
  }

  try {
    let bfinal = 0
    while (!bfinal) {
      bfinal = readBits(1)
      const btype = readBits(2)
      if (btype === 0) {
        // Uncompressed stored block: return any whole prefetched bytes from `bitBuf` back to `bytePos`
        // before aligning to the next byte boundary.
        bytePos -= (bitCount >> 3)
        bitBuf = 0
        bitCount = 0
        if (bytePos + 4 > len) throw new Error('Truncated stored block')
        const blockLen = src[bytePos] | (src[bytePos + 1] << 8)
        const nlen = src[bytePos + 2] | (src[bytePos + 3] << 8)
        bytePos += 4
        if ((blockLen ^ 0xffff) !== nlen) throw new Error('Corrupt stored block length')
        if (bytePos + blockLen > len) throw new Error('Truncated stored block data')
        grow(blockLen)
        out.set(src.subarray(bytePos, bytePos + blockLen), outPos)
        bytePos += blockLen
        outPos += blockLen
      } else if (btype === 1 || btype === 2) {
        let litHuff = FIXED_LIT
        let distHuff = FIXED_DIST
        if (btype === 2) {
          const hlit = readBits(5) + 257
          const hdist = readBits(5) + 1
          const hclen = readBits(4) + 4
          if (hlit > 286 || hdist > 30) throw new Error('Invalid dynamic Huffman header')
          const clLengths = new Uint8Array(19)
          for (let i = 0; i < hclen; i++) clLengths[CL_ORDER[i]] = readBits(3)
          const clHuff = buildHuffman(clLengths)
          const total = hlit + hdist
          const allLengths = new Uint8Array(total)
          let idx = 0
          while (idx < total) {
            const sym = decodeSym(clHuff)
            if (sym < 16) {
              allLengths[idx++] = sym
            } else if (sym === 16) {
              if (idx === 0) throw new Error('Invalid repeat length')
              const rep = readBits(2) + 3
              const prev = allLengths[idx - 1]
              if (idx + rep > total) throw new Error('Length table overflow')
              for (let r = 0; r < rep; r++) allLengths[idx++] = prev
            } else if (sym === 17) {
              const rep = readBits(3) + 3
              if (idx + rep > total) throw new Error('Length table overflow')
              idx += rep
            } else if (sym === 18) {
              const rep = readBits(7) + 11
              if (idx + rep > total) throw new Error('Length table overflow')
              idx += rep
            } else {
              throw new Error('Invalid code length symbol')
            }
          }
          litHuff = buildHuffman(allLengths.subarray(0, hlit))
          distHuff = buildHuffman(allLengths.subarray(hlit))
        }

        while (true) {
          const sym = decodeSym(litHuff)
          if (sym < 256) {
            grow(1)
            out[outPos++] = sym
          } else if (sym === 256) {
            break
          } else {
            const lenIdx = sym - 257
            if (lenIdx < 0 || lenIdx >= LEN_BASE.length) throw new Error('Invalid length symbol')
            const matchLen = LEN_BASE[lenIdx] + readBits(LEN_EXTRA[lenIdx])
            const distSym = decodeSym(distHuff)
            if (distSym < 0 || distSym >= DIST_BASE.length) throw new Error('Invalid distance symbol')
            const dist = DIST_BASE[distSym] + readBits(DIST_EXTRA[distSym])
            if (dist > outPos) throw new Error('Invalid back-reference distance')
            grow(matchLen)
            for (let i = 0; i < matchLen; i++) {
              out[outPos] = out[outPos - dist]
              outPos++
            }
          }
        }
      } else {
        throw new Error('Invalid deflate block type')
      }
    }
    return { ok: true, bytes: out.subarray(0, outPos) }
  } catch (err) {
    if (err?.message === 'LIMIT_EXCEEDED') {
      return { ok: false, error: `Subtitle file exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit` }
    }
    return { ok: false, error: 'Could not unpack compressed subtitle file' }
  }
}

/**
 * Decompress a GZIP (RFC 1952) byte array using `inflateRawBytes`.
 * @param {Uint8Array} src
 * @param {number} [maxBytes=15 * 1024 * 1024]
 * @returns {{ ok: true, bytes: Uint8Array } | { ok: false, error: string }}
 */
export function gunzipBytes (src, maxBytes = 15 * 1024 * 1024) {
  if (!(src instanceof Uint8Array) || src.byteLength < 18) {
    return { ok: false, error: 'Invalid gzip subtitle file' }
  }
  if (src[0] !== 0x1f || src[1] !== 0x8b || src[2] !== 8) {
    return { ok: false, error: 'Unsupported gzip subtitle format' }
  }
  const flg = src[3]
  let pos = 10
  if (flg & 0x04) { // FEXTRA
    if (pos + 2 > src.byteLength) return { ok: false, error: 'Truncated gzip header' }
    const xlen = src[pos] | (src[pos + 1] << 8)
    pos += 2 + xlen
  }
  if (flg & 0x08) { // FNAME
    while (pos < src.byteLength && src[pos] !== 0) pos++
    pos++
  }
  if (flg & 0x10) { // FCOMMENT
    while (pos < src.byteLength && src[pos] !== 0) pos++
    pos++
  }
  if (flg & 0x02) { // FHCRC
    pos += 2
  }
  if (pos >= src.byteLength - 8) {
    return { ok: false, error: 'Truncated gzip payload' }
  }
  return inflateRawBytes(src.subarray(pos, src.byteLength - 8), maxBytes)
}
