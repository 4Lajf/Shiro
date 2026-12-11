/**
 * Pure zero-dependency base64 encoder (safe for plain Node selftests, Web Workers, and browsers).
 * Encodes in 32 KiB chunks so large buffers never overflow `String.fromCharCode` argument limits.
 * @param {Uint8Array | ArrayBuffer | ArrayLike<number>} bytes
 * @returns {string}
 */
export function bytesToBase64 (bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let out = ''
  const chunk = 0x8000
  for (let i = 0; i < arr.length; i += chunk) {
    out += String.fromCharCode(...arr.subarray(i, i + chunk))
  }
  return btoa(out)
}
