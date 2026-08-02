/**
 * yEnc decoder with CRC32 verification.
 *
 * yEnc is a byte-wise encoding: every byte is offset by 42, and the handful of values
 * that would collide with line endings or the escape character are escaped and offset by
 * a further 64. Decoding is therefore a single pass — the reason a "healthy case only"
 * downloader is tractable at all.
 *
 * The CRC in the `=yend` trailer is what makes it safe to skip PAR2 for clean downloads:
 * a segment that decodes to the wrong bytes is caught here rather than surfacing as a
 * corrupt video file hours later.
 */

/** Precomputed CRC32 table (IEEE 802.3 polynomial, reflected). */
const CRC_TABLE = (() => {
  const t = new Int32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1
    t[i] = c
  }
  return t
})()

/**
 * @param {Buffer|Uint8Array} buf
 * @param {number} [seed] running value from a previous chunk
 * @returns {number} unsigned 32-bit CRC
 */
export function crc32 (buf, seed = 0) {
  let c = ~seed
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8)
  return ~c >>> 0
}

/**
 * @typedef {Object} YencPart
 * @property {Buffer} data decoded bytes
 * @property {string} name filename from the `=ybegin` header
 * @property {number} size total file size the header claims
 * @property {number} begin 1-based byte offset of this part within the file
 * @property {number} end 1-based inclusive end offset
 * @property {number|null} crc32 the part CRC the trailer declared, if any
 * @property {boolean} crcOk whether the decoded bytes match that CRC
 */

/**
 * Decode one yEnc-encoded article body.
 *
 * @param {Buffer} body raw article body, dot-unstuffed
 * @returns {YencPart}
 */
export function decodeYenc (body) {
  const text = body
  let i = 0

  /** Read one line as latin1 without allocating the whole buffer as a string. */
  const readLine = () => {
    const nl = text.indexOf(0x0a, i)
    const end = nl < 0 ? text.length : nl
    // Trim a trailing CR so header parsing does not see it as part of a value.
    const stop = end > i && text[end - 1] === 0x0d ? end - 1 : end
    const line = text.subarray(i, stop).toString('latin1')
    i = nl < 0 ? text.length : nl + 1
    return line
  }

  let name = ''
  let size = 0
  let begin = 1
  let end = 0
  let declaredCrc = null

  // Skip anything before =ybegin: some providers prepend blank lines or comments.
  let header = ''
  while (i < text.length) {
    const line = readLine()
    if (line.startsWith('=ybegin')) { header = line; break }
  }
  if (!header) {
    const err = new Error('not yEnc encoded')
    err.code = 'NOT_YENC'
    throw err
  }

  name = /\bname=(.*)$/.exec(header)?.[1]?.trim() || ''
  size = Number(/\bsize=(\d+)/.exec(header)?.[1] || 0)

  // Multipart articles carry a =ypart line giving this part's span within the file.
  const save = i
  const maybePart = readLine()
  if (maybePart.startsWith('=ypart')) {
    begin = Number(/\bbegin=(\d+)/.exec(maybePart)?.[1] || 1)
    end = Number(/\bend=(\d+)/.exec(maybePart)?.[1] || 0)
  } else {
    i = save
  }

  // Decode until the =yend trailer.
  const out = Buffer.allocUnsafe(text.length)
  let w = 0
  let escaped = false
  let lineStart = i

  while (i < text.length) {
    const nl = text.indexOf(0x0a, i)
    const stop = nl < 0 ? text.length : nl
    const trimmed = stop > i && text[stop - 1] === 0x0d ? stop - 1 : stop

    // `=yend` only ever appears at the start of a line.
    if (text[i] === 0x3d && text[i + 1] === 0x79) {
      const trailer = text.subarray(i, trimmed).toString('latin1')
      if (trailer.startsWith('=yend')) {
        const m = /\bpcrc32=([0-9a-fA-F]+)/.exec(trailer) || /\bcrc32=([0-9a-fA-F]+)/.exec(trailer)
        if (m) declaredCrc = parseInt(m[1], 16) >>> 0
        break
      }
    }

    for (let p = i; p < trimmed; p++) {
      const b = text[p]
      if (escaped) {
        out[w++] = (b - 106) & 0xFF
        escaped = false
      } else if (b === 0x3d) {
        escaped = true
      } else {
        out[w++] = (b - 42) & 0xFF
      }
    }
    i = nl < 0 ? text.length : nl + 1
    lineStart = i
  }
  void lineStart

  const data = out.subarray(0, w)
  const actual = crc32(data)
  return {
    data,
    name,
    size,
    begin,
    end: end || (begin + w - 1),
    crc32: declaredCrc,
    // No declared CRC is not a failure — plenty of single-part posts omit it. It only
    // means this segment carries no proof, so the caller falls back to size checks.
    crcOk: declaredCrc == null ? true : actual === declaredCrc
  }
}
