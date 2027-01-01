/**
 * Servers that fail in every way at random against downloadRanges (client/lib/rangeDownload.js): whatever it calls finished is the file.
 * Run: node --experimental-default-type=module scripts/range-download-selftest.mjs
 */
import assert from 'node:assert/strict'
import { downloadRanges } from '../client/lib/rangeDownload.js'

let seed = 7
const random = (below) => (seed = (seed * 48271) % 2147483647) % below
const SIZE = 6000
const file = Uint8Array.from({ length: SIZE }, (_, i) => (i * 31 + 7) % 251 + 1)
const another = Uint8Array.from({ length: 6100 }, (_, i) => (i * 17) % 250 + 1)

/** What comes of a part when the connection ends after so many bytes, with an error or as if that were all. */
const cut = (part, at, isLost) => new ReadableStream({
  async start (c) {
    for (let i = 0; i < Math.min(at, part.length); i += 700) { c.enqueue(part.slice(i, Math.min(at, part.length, i + 700))); await 0 }
    if (at < part.length && isLost) c.error(new TypeError('terminated'))
    else c.close()
  }
})
const answer = (body, status, headers) => new Response(body, { status, headers })

/** A server that fails a few times and then sends what it is asked for. It says how much that is always, or only now and then. */
function makeServer (isSizeKnown) {
  let failures = random(5)
  let hasSentNothing = false
  let hasEndedEarly = false
  const isOpen = random(2)
  return async (_url, { headers } = {}) => {
    const range = /bytes=(\d+)-(\d*)/.exec(headers?.Range || '')
    const from = range ? Number(range[1]) : 0
    const to = range?.[2] ? Number(range[2]) + 1 : SIZE
    const says = isOpen || random(2)
    const size = says ? { 'content-length': String(SIZE) } : {}
    const place = says ? { 'content-range': `bytes ${from}-${to - 1}/${SIZE}` } : {}
    if (failures-- > 0) {
      const kind = random(9)
      if (kind === 0) throw new TypeError('fetch failed')
      if (kind === 1) return answer('busy', 503)
      if (kind === 2) return answer(null, 403)
      if (kind === 3 && !hasSentNothing) { hasSentNothing = true; return answer(null, 200, { 'content-length': '0' }) }
      if (kind === 4) return answer('<html>x</html>', random(2) ? 200 : 206, { 'content-type': 'text/html' })
      if (kind === 5) return range ? answer(cut(file.slice(from, to), random(to - from + 1), true), 206, place) : answer(cut(file, random(SIZE), true), 200, size)
      if (kind === 6 && !says && !hasEndedEarly) { hasEndedEarly = true; return answer(cut(file, 5950 + random(49), false), 200) }
      if (kind === 7 && isSizeKnown) return answer(another.slice(from, from + 500), 206, { 'content-range': `bytes ${from}-${from + 499}/${another.length}` })
      if (kind === 8 && range) return answer(file, 200, size)
    }
    if (range && from >= SIZE) return answer(null, 416, says ? { 'content-range': `bytes */${SIZE}` } : {})
    return range ? answer(file.slice(from, to), 206, place) : answer(file, 200, size)
  }
}

let finished = 0
const RUNS = 500
for (let run = 0; run < RUNS; run++) {
  const parts = random(3) ? 1 : 3
  const isSizeKnown = parts > 1 || !!random(2)
  const about = [0, SIZE, SIZE + 30, SIZE - 30][random(4)]
  let written = new Uint8Array(0)
  const fh = {
    write: async (chunk, offset, length, at) => {
      if (at + length > written.length) { const longer = new Uint8Array(at + length); longer.set(written); written = longer }
      written.set(chunk.subarray(offset, offset + length), at)
      return { bytesWritten: length }
    },
    truncate: async (length) => { written = written.slice(0, length) }
  }
  const refuse = (res) => { if (/html/.test(res.headers.get('content-type') || '')) throw new Error('a page') }
  const sizeOf = (res) => {
    refuse(res)
    const told = Number(res.headers.get('content-length')) || 0
    if (told && about && Math.abs(told - about) > 600) throw new Error('another size')
    return told
  }
  let bytes = null
  try { bytes = await downloadRanges({ fetchImpl: makeServer(isSizeKnown), url: 'u', getNewUrl: async () => `u${random(9)}`, fh, size: isSizeKnown ? SIZE : 0, about, parts, refuse, sizeOf, retryMs: 0, stallMs: 20_000 }) } catch {}
  if (bytes === null) continue
  finished++
  assert.ok(bytes === SIZE && Buffer.from(written).equals(Buffer.from(file)), `download ${run}: ${bytes} bytes`)
}
assert.ok(finished > RUNS / 4, `${finished} finished`)
// A link that ran out, and behind the new one a server that sends no parts: the old link is not asked again.
{
  const asked = []
  const got = []
  const fh = { write: async (chunk, from, length, at) => { got.push(...Array.from({ length }, (_, n) => [at + n, chunk[from + n]])); return { bytesWritten: length } }, truncate: async () => { got.length = 0 } }
  let links = 0
  await downloadRanges({
    fetchImpl: async (url) => { asked.push(url); return url === 'old' ? answer('', 410) : answer(file, 200, { 'content-length': String(SIZE) }) },
    url: 'old',
    getNewUrl: async () => { links++; return 'new' },
    fh,
    size: SIZE,
    parts: 4,
    sizeOf: (res) => Number(res.headers.get('content-length')),
    retryMs: 1
  })
  assert.deepEqual([links, asked.lastIndexOf('old') < asked.indexOf('new'), got.length, got.every(([at, byte]) => file[at] === byte)], [1, true, SIZE, true])
}

// A read that does not end when its request is stopped: the download is over all the same.
{
  const stuck = { getReader: () => ({ read: () => new Promise(() => {}), cancel: async () => {} }) }
  const stop = new AbortController()
  const load = (fetchImpl, signal) => downloadRanges({ fetchImpl, url: 'u', getNewUrl: async () => 'u', fh: { write: async (_, __, length) => ({ bytesWritten: length }), truncate: async () => {} }, size: SIZE, parts: 2, sizeOf: (res) => Number(res.headers.get('content-length')), retryMs: 1, signal })
  const inTime = (job) => Promise.race([job.then(() => 'done', () => 'failed'), new Promise((resolve) => setTimeout(resolve, 5_000, 'never ends'))])
  const partOf = (from) => ({ status: 206, ok: true, headers: new Headers({ 'content-range': `bytes ${from}-${SIZE - 1}/${SIZE}` }), body: stuck })
  assert.equal(await inTime(load(async (url, asked) => /=0-/.test(asked.headers.Range) ? partOf(0) : { status: 404, ok: false, headers: new Headers(), body: null })), 'failed', 'when another part cannot be had')
  setTimeout(() => stop.abort(new Error('stopped')), 50)
  assert.equal(await inTime(load(async (url, asked) => partOf(Number(/=(\d+)/.exec(asked.headers.Range)[1])), stop.signal)), 'failed', 'when it is stopped')
}

// A server that is away or busy for too long is told apart from one that has another file, or none: only the first is worth asking again.
{
  const load = (fetchImpl) => downloadRanges({ fetchImpl, url: 'u', getNewUrl: async () => 'u', fh: { write: async (_, __, length) => ({ bytesWritten: length }), truncate: async () => {} }, size: SIZE, sizeOf: (res) => Number(res.headers.get('content-length')), retryMs: 5, silenceMs: 60, stallMs: 150, startMs: 150 }).then(() => 'done', (error) => !!error.transient)
  const silent = (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
  for (const status of [502, 503, 429]) assert.equal(await load(async () => answer('', status)), true, String(status))
  assert.equal(await load(silent), true, 'no answer at all')
  assert.equal(await load(async () => answer('', 404)), false, 'not there')
  assert.equal(await load(async () => answer(another, 200, { 'content-length': String(another.length) })), false, 'another file')
}

console.log(`range download selftest passed (${finished} of ${RUNS} finished, each of them right)`)
