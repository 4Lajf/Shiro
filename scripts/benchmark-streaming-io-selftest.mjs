import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { streamedFileSeal, someJournalLine } from './benchmark-streaming-io.mjs'
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-journal-stream-'))
try {
  const file = path.join(dir, 'entries.jsonl')
  const lines = ['x'.repeat(1024 * 1024 - 1) + '日本語', '{"id":7}', '{"id":8}']
  const body = Buffer.from(lines.join('\r\n'))
  fs.writeFileSync(file, body)
  assert.deepEqual(streamedFileSeal(file), { path: file, bytes: body.length, sha256: createHash('sha256').update(body).digest('hex') })
  const observed = []
  assert.equal(someJournalLine(file, line => { observed.push(line); return false }), false)
  assert.deepEqual(observed, lines, 'UTF8 boundaries, CRLF and missing final newline stay exact')
  let reads = 0
  assert.equal(someJournalLine(file, line => { reads++; return line === lines[1] }), true)
  assert.equal(reads, 2, 'source witness search stops after matching line')
  assert.throws(() => someJournalLine(file, () => false, { maxLineBytes: 1024 }), /line_too_large/)
  const longLines = ['a'.repeat(5 * 1024 * 1024) + '日本語', '', 'b'.repeat(3 * 1024 * 1024), 'tail']
  fs.writeFileSync(file, longLines.join('\n'))
  const longObserved = []
  someJournalLine(file, line => { longObserved.push(line); return false })
  assert.deepEqual(longObserved, longLines, 'multiple long lines keep owned fragments, empty rows and EOF exact')
  fs.writeFileSync(file, 'first\n' + 'x'.repeat(2 * 1024 * 1024))
  assert.equal(someJournalLine(file, line => line === 'first', { maxLineBytes: 5 }), true, 'early witness does not read or reject a later oversized line')
  assert.throws(() => someJournalLine(file, () => false, { maxLineBytes: 5 }), /line_too_large/)
  console.log('benchmark streaming IO selftest passed')
} finally {
  assert.ok(path.resolve(dir).startsWith(path.resolve(os.tmpdir()) + path.sep))
  fs.rmSync(dir, { recursive: true, force: true })
}
