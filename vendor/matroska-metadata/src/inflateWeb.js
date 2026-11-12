import { Inflate } from 'pako'

// Shiru (security audit 2026-11-12): unpacked in steps and stopped past `maxOutputLength`, as Node's own inflateSync does
// with that option: a packed subtitle line cannot unpack to more than the reader allows.
export const inflateSync = (buffer, { maxOutputLength = Infinity } = {}) => {
  const inflator = new Inflate()
  const parts = []
  let length = 0
  inflator.onData = (part) => {
    length += part.length
    if (length > maxOutputLength) throw new RangeError('Unpacked data is longer than allowed')
    parts.push(part)
  }
  inflator.push(buffer, true)
  if (inflator.err) throw new Error(inflator.msg || 'Could not unpack')
  const whole = new Uint8Array(length)
  let at = 0
  for (const part of parts) { whole.set(part, at); at += part.length }
  return whole
}
