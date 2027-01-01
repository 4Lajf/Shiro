/** For so long nothing at all may come before the requests under way are given up for new ones: a connection can die without a word. */
const SILENCE_MS = 60_000
/** For so long a download goes on without getting any further: a router that restarts, a computer moved to another network. */
const STALL_MS = 5 * 60_000
/** Less before the first byte: what does not start may be there another way. */
const START_MS = 20_000
const MAX_PAUSE_MS = 15_000
const SLEPT_MS = 15_000

/** A disk that is nearly full can take only some of what it is given, without an error. */
async function writeAll (fh, chunk, position) {
  for (let done = 0; done < chunk.byteLength;) {
    const { bytesWritten } = await fh.write(chunk, done, chunk.byteLength - done, position + done)
    if (!bytesWritten) throw new Error('The disk takes no more')
    done += bytesWritten
  }
}

/** Whether a size can be that of a file a list has with another: such lists are a little off, more so for small files. */
export const isAboutSize = (size, listed) => !listed || Math.abs(size - listed) <= offBy(listed)
const offBy = (listed) => Math.max(listed * 0.01, Math.min(4096, listed * 0.1))

/**
 * Brings a file onto the disk, in one part or several at once. A part whose connection is lost goes on from where it was, for as long as
 * the download as a whole gets any further. An answer that is not the file, or not the part asked for, ends it at once.
 *
 * | what came                                    | what is done                                            |
 * | -------------------------------------------- | ------------------------------------------------------- |
 * | the part asked for                           | written                                                 |
 * | nothing, a lost connection, 5xx, 408, 429    | asked again a little later, from where it was           |
 * | 403, 410                                     | asked again by a new link, three times                  |
 * | all of the file in place of a part           | one part: from the start again; one of several: all of   |
 * |                                              | it again as one part                                    |
 * | an end, with no word about the size          | asked for more: 416 or nothing means it is whole, all   |
 * |                                              | of it again is read again and has to end there too      |
 * | another part, or one of a file of other size | an end                                                  |
 * | any other status                             | an end                                                  |
 *
 * @param {{
 *   fetchImpl: typeof fetch,
 *   url: string,
 *   getNewUrl: () => Promise<string | null>,
 *   fh: import('node:fs/promises').FileHandle,
 *   size: number,
 *   about?: number,
 *   parts?: number,
 *   refuse?: (res: Response) => void,
 *   sizeOf: (res: Response) => number,
 *   onBytes?: (count: number) => void,
 *   signal?: AbortSignal,
 *   retryMs?: number,
 *   silenceMs?: number,
 *   stallMs?: number,
 *   startMs?: number
 * }} o `size`: as the server says it, 0 when it has not yet. `about`: what a list says, which can be a little off: then the file ends where
 *   its server ends it. `refuse`: throws when an answer is not of this file. `sizeOf`: what an answer with the whole file says of its size, 0 for nothing; throws when it is something else.
 *   `onBytes`: less than none when it had to start again.
 * @returns {Promise<number>} how many bytes there are
 */
export async function downloadRanges (o) {
  let written = 0
  const onBytes = (count) => { written += count; o.onBytes?.(count) }
  try { return await download({ ...o, onBytes }) } catch (err) {
    if (!(err instanceof NoParts)) throw err
    // It said that it sends parts and sends all of it each time: then all of it is taken as one.
    await o.fh.truncate(0)
    onBytes(-written)
    return download({ ...o, url: err.link, onBytes, parts: 1 })
  }
}

class NoParts extends Error {
  /** @param {string} link the one that is good at the moment */
  constructor (link) { super('The server sends no parts'); this.link = link }
}

async function download ({ fetchImpl, url, getNewUrl, fh, size, about = 0, parts = 1, refuse = () => {}, sizeOf, onBytes = () => {}, signal, retryMs = 1000, silenceMs = SILENCE_MS, stallMs = STALL_MS, startMs = START_MS }) {
  let link = url
  /** @type {Promise<void> | null} parts that are refused together need one new link */
  let renewing = null
  const renewLink = (refused) => {
    if (link !== refused) return Promise.resolve()
    renewing ||= getNewUrl().then((next) => { if (next) link = next }).finally(() => { renewing = null })
    return renewing
  }

  const ends = new AbortController()
  const end = () => ends.abort(signal?.reason)
  if (signal?.aborted) end()
  else signal?.addEventListener('abort', end, { once: true })
  const stopIfEnded = () => { if (ends.signal.aborted) throw new Error('Download aborted') }

  /** When anything came last, and when the download last got further than it had been: from the start again nothing is gained for a while. */
  let lastByte = Date.now()
  let lastGain = Date.now()
  let hasStarted = false
  let lastCut = 0
  /** @type {Set<AbortController>} */
  const requests = new Set()
  // Of all parts together: a browser asks for only some of them at once, so one can wait long for its turn while others go on.
  // While the computer sleeps nothing can come: that time is none of the server's. It shows as a tick that is far too late.
  let lastTick = Date.now()
  const leaveOutSleep = () => {
    const missed = Date.now() - lastTick
    lastTick += missed
    if (missed > SLEPT_MS) { lastGain += missed; lastByte += missed; lastCut += missed }
  }
  const watch = setInterval(() => {
    leaveOutSleep()
    if (Date.now() - Math.max(lastByte, lastCut) < (hasStarted ? silenceMs : Math.min(silenceMs, startMs))) return
    lastCut = Date.now()
    for (const request of requests) request.abort()
  }, Math.min(1000, silenceMs / 4))

  const pause = (ms) => new Promise((resolve) => {
    const done = () => { clearTimeout(timer); ends.signal.removeEventListener('abort', done); resolve(undefined) }
    const timer = setTimeout(done, ms)
    ends.signal.addEventListener('abort', done, { once: true })
  })

  /** @param {number} from @param {number} to behind the last byte; endless when the size is not known */
  async function getPart (from, to) {
    const isOnly = parts === 1
    let at = from
    let furthest = from
    let tries = 0
    let refusals = 0
    let askedForMore = -1
    let endings = 0
    let isEmpty = false
    const tryLater = async (why) => {
      stopIfEnded()
      leaveOutSleep()
      // `transient`: the server was away or busy for all that time, which says nothing against the file. Whoever waits for servers asks again later.
      if (Date.now() - lastGain >= (hasStarted ? stallMs : Math.min(stallMs, startMs))) throw Object.assign(new Error(`Download ended early at byte ${at}${Number.isFinite(to) ? ` of ${to}` : ''}: ${why}`), { transient: true })
      onBytes(0) // whoever watches sees that nothing comes
      await pause(Math.min(retryMs * 2 ** tries++, MAX_PAUSE_MS))
    }
    while (at < to) {
      stopIfEnded()
      const asked = link
      const request = new AbortController()
      const stop = () => request.abort()
      ends.signal.addEventListener('abort', stop, { once: true })
      requests.add(request)
      let reader = null
      let why = 'the connection was lost'
      let isLost = false
      try {
        let res = null
        try {
          res = await fetchImpl(asked, { ...(isOnly && !at ? {} : { headers: { Range: `bytes=${at}-${Number.isFinite(to) ? to - 1 : ''}` } }), signal: request.signal })
        } catch (err) {
          await tryLater(err?.message || err)
          continue
        }
        if (!res.ok && res.status !== 416) request.abort() // what it says beside that is not waited for, least of all while pausing
        if (res.status === 403 || res.status === 410) {
          if (++refusals > 3) throw new Error(`CDN download failed (${res.status})`)
          await renewLink(asked).catch(() => {})
          if (link === asked) await tryLater(res.status)
          continue
        }
        if (res.status >= 500 || res.status === 429 || res.status === 408) {
          await tryLater(res.status)
          continue
        }
        if (res.status === 200 || res.status === 206) refuse(res)
        if (res.status === 200 && isOnly && !furthest && !about && !size && res.headers.get('content-length') === '0') {
          if (isEmpty) break // an empty file is one as well, when it is said twice
          isEmpty = true
          continue
        }
        if (res.status === 200 && (isOnly || !at)) {
          const told = sizeOf(res)
          if (size && told && told !== size) throw new Error('The server sent another file')
          if (isOnly && told) size = to = told
          else if (isOnly) to = size || Infinity // what was said of the size before still holds
          if (at > from) await fh.truncate(0) // it can be shorter this time
          onBytes(from - at)
          at = from
        } else if (res.status === 206) {
          // The header is not always there to be seen; what it says has to be right.
          const [, first, all] = /^bytes (\d+)-\d+\/(\d+|\*)/.exec(res.headers.get('content-range') || '') || []
          const told = Number(all) || 0
          if ((first && Number(first) !== at) || (told && (size ? told !== size : !isAboutSize(told, about)))) throw new Error('The server sent another part of the file')
          if (isOnly && told) size = to = told
        } else if (res.status === 416 && isOnly && !size && at && isAboutSize(at, about)) {
          const [, all] = /^bytes \*\/(\d+)/.exec(res.headers.get('content-range') || '') || []
          if (all && Number(all) !== at) throw new Error('The server sent another part of the file')
          break
        } else if (res.status === 200 && (sizeOf(res) || size) === size) throw new NoParts(link)
        else throw new Error(`CDN download failed (${res.status})`)

        reader = res.body?.getReader?.()
        if (!reader) throw new Error('CDN response had no readable stream')
        // A read does not always end with its request: once that is stopped, nothing more is waited for.
        const readNext = () => new Promise((resolve, reject) => {
          const giveUp = () => reject(request.signal.reason || new Error('Stopped'))
          if (request.signal.aborted) return giveUp()
          request.signal.addEventListener('abort', giveUp, { once: true })
          reader.read().then(resolve, reject).finally(() => request.signal.removeEventListener('abort', giveUp))
        })
        while (at < to) {
          let next = null
          try { next = await readNext() } catch (err) {
            isLost = true
            why = String(err?.message || err)
            break
          }
          if (next.done) break
          if (!next.value?.byteLength) continue
          const chunk = next.value.byteLength > to - at ? next.value.subarray(0, to - at) : next.value
          await writeAll(fh, chunk, at)
          at += chunk.byteLength
          onBytes(chunk.byteLength)
          if (to === Infinity && about && at > about + offBy(about)) throw new Error(`More than ${at} bytes for a file of ${about}`)
          lastByte = Date.now()
          if (at > furthest) {
            furthest = at
            lastGain = Date.now()
            hasStarted = true
            tries = 0
            refusals = 0
          }
        }
      } finally {
        requests.delete(request)
        ends.signal.removeEventListener('abort', stop)
        reader?.cancel().catch(() => {})
        request.abort() // what is left of the answer is not waited for
      }
      if (to === Infinity && !isLost && !about) throw new Error('Nothing says how large the file is') // it may just have been cut
      if (to === Infinity && !isLost && isAboutSize(at, about)) {
        if (askedForMore === at) break
        if (++endings > 4) throw new Error('The file ends somewhere else each time')
        askedForMore = at // the connection can have ended in the middle as if that were all
        continue
      }
      if (at < to) await tryLater(isLost ? why : 'it ended early')
    }
    return at - from
  }

  const slice = Math.ceil(size / parts)
  const jobs = parts === 1 ? [getPart(0, size || Infinity)] : Array.from({ length: parts }, (_, i) => getPart(i * slice, Math.min(size, (i + 1) * slice)))
  try {
    return (await Promise.all(jobs)).reduce((sum, count) => sum + count, 0)
  } catch (err) {
    ends.abort()
    await Promise.allSettled(jobs) // none of them writes to a file that is closed by then
    throw err
  } finally {
    clearInterval(watch)
    signal?.removeEventListener('abort', end)
  }
}
