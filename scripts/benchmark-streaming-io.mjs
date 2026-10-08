/** Bounded-memory reads for multi-gigabyte benchmark journals and corpus seals. */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

export function streamedFileSeal (file) {
  const fd = fs.openSync(file, 'r')
  try {
    const initial = fs.fstatSync(fd)
    const buffer = Buffer.alloc(1024 * 1024)
    const hash = createHash('sha256')
    let bytes = 0, length
    while ((length = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) { hash.update(buffer.subarray(0, length)); bytes += length }
    const final = fs.fstatSync(fd)
    if (bytes !== initial.size || initial.size !== final.size || initial.mtimeMs !== final.mtimeMs) throw new Error(`file_changed_while_hashing:${file}`)
    return { path: path.resolve(file), bytes, sha256: hash.digest('hex') }
  } finally { fs.closeSync(fd) }
}

export function someJournalLine (file, predicate, { maxLineBytes = 256 * 1024 * 1024 } = {}) {
  const fd = fs.openSync(file, 'r')
  try {
    const chunk = Buffer.alloc(1024 * 1024)
    let pending = [], pendingBytes = 0, length
    while ((length = fs.readSync(fd, chunk, 0, chunk.length, null)) > 0) {
      const bytes = chunk.subarray(0, length)
      let start = 0, end
      while ((end = bytes.indexOf(10, start)) !== -1) {
        const lineBytes = pendingBytes + end - start
        if (lineBytes > maxLineBytes) throw new Error('benchmark_journal_line_too_large')
        const tail = bytes.subarray(start, end)
        const line = (pending.length ? Buffer.concat([...pending, tail], lineBytes) : tail).toString('utf8').replace(/\r$/, '')
        pending = []
        pendingBytes = 0
        if (predicate(line)) return true
        start = end + 1
      }
      pendingBytes += bytes.length - start
      if (pendingBytes > maxLineBytes) throw new Error('benchmark_journal_line_too_large')
      // Own each fragment before the read buffer is reused. Joining once per line
      // avoids copying the entire accumulated line for every one-MiB read.
      if (start < bytes.length) pending.push(Buffer.from(bytes.subarray(start)))
    }
    return pendingBytes ? !!predicate(Buffer.concat(pending, pendingBytes).toString('utf8').replace(/\r$/, '')) : false
  } finally { fs.closeSync(fd) }
}
