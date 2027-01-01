/**
 * Zero-dependency ISO/IEC 18004 QR Code encoder (Byte mode, Error Correction Level M, Versions 1–10)
 * that returns a crisp monochrome SVG string for Shiro's TV/phone pairing links.
 *
 * Pure ES module with zero DOM or Node dependencies so it works in browser, Electron, Capacitor, and Node selftests.
 */

// Version 1..10 tables for Error Correction Level M:
// [totalCodewords, ecCodewordsPerBlock, numBlocksGroup1, dataCodewordsGroup1, numBlocksGroup2, dataCodewordsGroup2]
const VERSION_INFO_M = [
  null,
  [26, 10, 1, 16, 0, 0],     // V1  (21x21, max 14 bytes)
  [44, 16, 1, 28, 0, 0],     // V2  (25x25, max 26 bytes)
  [70, 26, 1, 44, 0, 0],     // V3  (29x29, max 42 bytes)
  [100, 18, 2, 32, 0, 0],    // V4  (33x33, max 62 bytes)
  [134, 24, 2, 43, 0, 0],    // V5  (37x37, max 84 bytes)
  [172, 16, 4, 27, 0, 0],    // V6  (41x41, max 106 bytes)
  [196, 18, 4, 31, 0, 0],    // V7  (45x45, max 122 bytes)
  [242, 22, 2, 38, 2, 39],   // V8  (49x49, max 152 bytes)
  [292, 22, 3, 36, 2, 37],   // V9  (53x53, max 180 bytes)
  [346, 26, 4, 43, 1, 44]    // V10 (57x57, max 213 bytes)
]

const ALIGN_POSITIONS = [
  null,
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50]
]

// GF(256) with primitive polynomial 0x11d
const GF_EXP = new Uint8Array(512)
const GF_LOG = new Uint8Array(256)
{
  let x = 1
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x
    GF_LOG[x] = i
    x <<= 1
    if (x & 0x100) x ^= 0x11d
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]
}

function gfMul (a, b) {
  if (a === 0 || b === 0) return 0
  return GF_EXP[GF_LOG[a] + GF_LOG[b]]
}

function rsGeneratorPoly (degree) {
  let poly = [1]
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0)
    const root = GF_EXP[i]
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j]
      next[j + 1] ^= gfMul(poly[j], root)
    }
    poly = next
  }
  return poly
}

function rsRemainder (data, ecLen) {
  const gen = rsGeneratorPoly(ecLen)
  const msg = new Uint8Array(data.length + ecLen)
  msg.set(data)
  for (let i = 0; i < data.length; i++) {
    const factor = msg[i]
    if (factor === 0) continue
    for (let j = 0; j < gen.length; j++) {
      msg[i + j] ^= gfMul(gen[j], factor)
    }
  }
  return msg.slice(data.length)
}

function utf8Bytes (str) {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(String(str || ''))
  const s = unescape(encodeURIComponent(String(str || '')))
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

function pickVersion (byteLen) {
  for (let v = 1; v <= 10; v++) {
    const [, , b1, d1, b2, d2] = VERSION_INFO_M[v]
    const totalData = b1 * d1 + b2 * d2
    const charCountBits = v <= 9 ? 8 : 16
    const neededBits = 4 + charCountBits + byteLen * 8
    if (Math.ceil(neededBits / 8) <= totalData) return v
  }
  return -1
}

function encodeDataCodewords (bytes, version) {
  const [, ecPerBlock, b1, d1, b2, d2] = VERSION_INFO_M[version]
  const totalData = b1 * d1 + b2 * d2
  const bits = []
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1)
  }
  pushBits(0b0100, 4) // Byte mode
  pushBits(bytes.length, version <= 9 ? 8 : 16)
  for (const b of bytes) pushBits(b, 8)
  const maxBits = totalData * 8
  const term = Math.min(4, maxBits - bits.length)
  pushBits(0, term)
  while (bits.length % 8 !== 0) bits.push(0)

  const data = new Uint8Array(totalData)
  for (let i = 0; i < bits.length / 8; i++) {
    let byte = 0
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i * 8 + j]
    data[i] = byte
  }
  const padBytes = [0xec, 0x11]
  for (let i = bits.length / 8, p = 0; i < totalData; i++, p++) data[i] = padBytes[p & 1]

  // Split into RS blocks and interleave
  const dataBlocks = []
  const ecBlocks = []
  let offset = 0
  for (let i = 0; i < b1; i++) {
    const blk = data.slice(offset, offset + d1)
    offset += d1
    dataBlocks.push(blk)
    ecBlocks.push(rsRemainder(blk, ecPerBlock))
  }
  for (let i = 0; i < b2; i++) {
    const blk = data.slice(offset, offset + d2)
    offset += d2
    dataBlocks.push(blk)
    ecBlocks.push(rsRemainder(blk, ecPerBlock))
  }

  const out = []
  const maxD = Math.max(d1, d2)
  for (let i = 0; i < maxD; i++) {
    for (const blk of dataBlocks) if (i < blk.length) out.push(blk[i])
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const blk of ecBlocks) out.push(blk[i])
  }
  return new Uint8Array(out)
}

function formatBitsM (mask) {
  // EC Level M = 00
  const data = (0b00 << 3) | (mask & 7)
  let rem = data << 10
  const poly = 0b10100110111
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= poly << (i - 10)
  }
  return ((data << 10) | rem) ^ 0b101010000010010
}

function versionBits (version) {
  let rem = version << 12
  const poly = 0b1111100100101
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) rem ^= poly << (i - 12)
  }
  return (version << 12) | rem
}

/**
 * Encode `text` into a boolean 2D QR module matrix (`true` = dark module).
 * Returns `null` if the string exceeds Version 10-M (~213 UTF-8 bytes).
 * @param {string} text
 * @returns {boolean[][] | null}
 */
export function encodeQrMatrix (text) {
  const bytes = utf8Bytes(text)
  const version = pickVersion(bytes.length)
  if (version < 0) return null
  const size = 17 + version * 4
  const codewords = encodeDataCodewords(bytes, version)

  /** @type {Array<Uint8Array>} */
  const grid = Array.from({ length: size }, () => new Uint8Array(size))
  /** @type {Array<Uint8Array>} */
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size))

  const setFunc = (r, c, dark) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return
    grid[r][c] = dark ? 1 : 0
    isFunc[r][c] = 1
  }

  // Finder patterns + separators
  const drawFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr
        const c = c0 + dc
        if (r < 0 || c < 0 || r >= size || c >= size) continue
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6
        const border = dr === 0 || dr === 6 || dc === 0 || dc === 6
        const inner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4
        setFunc(r, c, inOuter && (border || inner))
      }
    }
  }
  drawFinder(0, 0)
  drawFinder(0, size - 7)
  drawFinder(size - 7, 0)

  // Alignment patterns, before the timing lines: from version 7 two of them lie on those lines, and only the finder corners have none.
  const pos = ALIGN_POSITIONS[version]
  for (const r of pos) {
    for (const c of pos) {
      if (isFunc[r][c]) continue
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const d = Math.max(Math.abs(dr), Math.abs(dc))
          setFunc(r + dr, c + dc, d !== 1)
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0)
    setFunc(i, 6, i % 2 === 0)
  }

  // Reserve format info + dark module
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      setFunc(8, i, false)
      setFunc(i, 8, false)
    }
  }
  for (let i = size - 8; i < size; i++) {
    setFunc(8, i, false)
    setFunc(i, 8, false)
  }
  setFunc(size - 8, 8, true)

  // Version info for v >= 7
  if (version >= 7) {
    const vBits = versionBits(version)
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >>> i) & 1) === 1
      const a = Math.floor(i / 3)
      const b = size - 11 + (i % 3)
      setFunc(a, b, bit)
      setFunc(b, a, bit)
    }
  }

  // Place data bits in zigzag order
  let bitIdx = 0
  const totalBits = codewords.length * 8
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    const upward = (((size - 1 - right) >>> 1) & 1) === 0
    for (let vert = 0; vert < size; vert++) {
      const r = upward ? (size - 1 - vert) : vert
      for (let j = 0; j < 2; j++) {
        const c = right - j
        if (isFunc[r][c]) continue
        let dark = 0
        if (bitIdx < totalBits) {
          dark = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1
          bitIdx++
        }
        grid[r][c] = dark
      }
    }
  }

  // Pick mask 0 (simple & fast; evaluate masks 0..7 for lowest penalty)
  const maskFns = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (_r, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
  ]

  let bestMask = 0
  let bestPenalty = Infinity
  let bestGrid = null

  for (let m = 0; m < 8; m++) {
    const fn = maskFns[m]
    const cand = grid.map((row, r) => {
      const copy = new Uint8Array(row)
      for (let c = 0; c < size; c++) {
        if (!isFunc[r][c] && fn(r, c)) copy[c] ^= 1
      }
      return copy
    })
    // Write format info bits
    const fb = formatBitsM(m)
    const fmtCoordsA = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
    ]
    const fmtCoordsB = [
      [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8], [size - 5, 8], [size - 6, 8], [size - 7, 8],
      [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5], [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1]
    ]
    for (let i = 0; i < 15; i++) {
      const bit = (fb >>> (14 - i)) & 1
      cand[fmtCoordsA[i][0]][fmtCoordsA[i][1]] = bit
      cand[fmtCoordsB[i][0]][fmtCoordsB[i][1]] = bit
    }

    // Score penalty (runs + 2x2 blocks + dark balance)
    let penalty = 0
    let darkCount = 0
    for (let r = 0; r < size; r++) {
      let run = 1
      for (let c = 0; c < size; c++) {
        darkCount += cand[r][c]
        if (c > 0) {
          if (cand[r][c] === cand[r][c - 1]) run++
          else { if (run >= 5) penalty += run - 2; run = 1 }
        }
        if (r > 0 && c > 0 && cand[r][c] === cand[r - 1][c] && cand[r][c] === cand[r][c - 1] && cand[r][c] === cand[r - 1][c - 1]) {
          penalty += 3
        }
      }
      if (run >= 5) penalty += run - 2
    }
    for (let c = 0; c < size; c++) {
      let run = 1
      for (let r = 1; r < size; r++) {
        if (cand[r][c] === cand[r - 1][c]) run++
        else { if (run >= 5) penalty += run - 2; run = 1 }
      }
      if (run >= 5) penalty += run - 2
    }
    const pct = Math.abs(Math.floor((darkCount * 100) / (size * size)) - 50)
    penalty += Math.floor(pct / 5) * 10

    if (penalty < bestPenalty) {
      bestPenalty = penalty
      bestMask = m
      bestGrid = cand
    }
  }

  return bestGrid.map((row) => Array.from(row, (v) => v === 1))
}

/**
 * Render `text` as a crisp inline SVG data URI (`data:image/svg+xml;utf8,...`) for `<img src={...}>`.
 * @param {string} text
 * @param {{ quietZone?: number }} [opts]
 * @returns {string}
 */
export function qrSvgDataUri (text, { quietZone = 3 } = {}) {
  const matrix = encodeQrMatrix(text)
  if (!matrix) return ''
  const size = matrix.length
  const total = size + quietZone * 2
  const parts = []
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (matrix[r][c]) parts.push(`M${c + quietZone},${r + quietZone}h1v1h-1z`)
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#fff"/><path fill="#111" d="${parts.join('')}"/></svg>`
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}
