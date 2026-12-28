import { hideTokens } from '../../../common/modules/logSecrets.js'

const BINARY_ENCODINGS = new Set(['hex', 'base64', 'base64url', 'binary'])

/**
 * Pure-JS check that a byte sequence is valid UTF-8 text without NUL or raw binary control bytes.
 * Keeps binary stdout/stderr writes intact and avoids ICU/Intl dependencies on Android nodejs-mobile.
 * @param {Uint8Array} bytes
 * @returns {boolean}
 */
function isUtf8TextBytes (bytes) {
  const len = bytes.length
  let i = 0
  while (i < len) {
    const b = bytes[i]
    if (b < 0x80) {
      // Allow printable ASCII, whitespace (\t, \n, \v, \f, \r), and ESC (0x1b for ANSI codes).
      if (b === 0x00 || (b < 0x09) || (b > 0x0d && b < 0x20 && b !== 0x1b)) return false
      i++
      continue
    }
    if (b >= 0xc2 && b <= 0xdf) {
      if (i + 1 >= len || (bytes[i + 1] & 0xc0) !== 0x80) return false
      i += 2
      continue
    }
    if (b >= 0xe0 && b <= 0xef) {
      if (i + 2 >= len) return false
      const b1 = bytes[i + 1]
      const b2 = bytes[i + 2]
      if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80) return false
      if (b === 0xe0 && b1 < 0xa0) return false // overlong
      if (b === 0xed && b1 >= 0xa0) return false // UTF-16 surrogate
      i += 3
      continue
    }
    if (b >= 0xf0 && b <= 0xf4) {
      if (i + 3 >= len) return false
      const b1 = bytes[i + 1]
      const b2 = bytes[i + 2]
      const b3 = bytes[i + 3]
      if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80 || (b3 & 0xc0) !== 0x80) return false
      if (b === 0xf0 && b1 < 0x90) return false // overlong
      if (b === 0xf4 && b1 >= 0x90) return false // > U+10FFFF
      i += 4
      continue
    }
    return false
  }
  return true
}

function safeRedact (text, sanitize) {
  try {
    const out = sanitize(text)
    return typeof out === 'string' ? out : String(out ?? '')
  } catch {
    return '[redacted: log sanitizer error]\n'
  }
}

/**
 * Wrap `stdout.write` and `stderr.write` so all text strings and UTF-8 Buffers are redacted
 * BEFORE writing to the underlying Node stream (which feeds Android logcat) and BEFORE
 * forwarding to the IPC logger. Binary/non-UTF8 Buffers pass through unchanged, and logger
 * errors or re-entrant writes never crash or infinite-loop.
 *
 * @param {{
 *   stdout: { write: Function },
 *   stderr: { write: Function },
 *   onLog?: (level: 'debug' | 'error', message: string) => void,
 *   sanitize?: (text: string) => string
 * }} opts
 */
export function installRedactedStreamWriters ({ stdout, stderr, onLog = null, sanitize = hideTokens }) {
  let forwarding = false

  function wrapStream (stream, level) {
    const originalWrite = stream.write.bind(stream)
    stream.write = (data, ...args) => {
      let safeData = data
      let ipcMessage = ''

      if (typeof data === 'string') {
        const encoding = typeof args[0] === 'string' ? args[0].toLowerCase() : 'utf8'
        if (!BINARY_ENCODINGS.has(encoding)) {
          const clean = safeRedact(data, sanitize)
          safeData = clean
          ipcMessage = clean.trim()
        }
      } else if (data instanceof Uint8Array) {
        if (isUtf8TextBytes(data)) {
          const decoded = Buffer.isBuffer(data)
            ? data.toString('utf8')
            : Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('utf8')
          const clean = safeRedact(decoded, sanitize)
          safeData = clean === decoded ? data : Buffer.from(clean, 'utf8')
          ipcMessage = clean.trim()
        }
      }

      const result = originalWrite(safeData, ...args)
      if (onLog && ipcMessage && !forwarding) {
        forwarding = true
        try {
          onLog(level, ipcMessage)
        } catch {} finally {
          forwarding = false
        }
      }
      return result
    }
    return originalWrite
  }

  wrapStream(stderr, 'error')
  wrapStream(stdout, 'debug')
}
