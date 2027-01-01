import { settings } from '@/modules/settings.js'
import { writable } from 'simple-store-svelte'
import { heldSpan } from './playedFile.js'

const MAX_TOTAL_SKIP_TIME = 180
// Cold-open story scenes before the OP are often titled "Intro" in MKVs and AniSkip-constructed
// timelines — never mark "Intro" as skippable so viewers aren't prompted to skip actual episode plot.
const skippableChaptersRx = [
  ['Opening', /^op$|opening$|title$|^ncop/mi],
  ['Outro', /^outro$/mi],
  ['Ending', /^ed$|ending$|^nced/mi],
  ['Credits', /credits/i],
  ['Preview', /^preview$|previews$|pv$|next$/mi],
  ['Recap', /recap/mi]
]

function constructChapters (results, duration) {
  const chapters = results.map(result => {
    const diff = duration - result.episodeLength
    const start = Math.max(0, (result.interval.startTime + diff) * 1000)
    const end = Math.max(start, (result.interval.endTime + diff) * 1000)
    return {
      start,
      end,
      text: result.skipType.toUpperCase()
    }
  })
  const ed = chapters.find(({ text }) => text === 'ED')
  const recap = chapters.find(({ text }) => text === 'RECAP')
  if (recap) recap.text = 'Recap'

  chapters.sort((a, b) => a.start - b.start)
  if ((chapters[0].start | 0) !== 0) {
    chapters.unshift({ start: 0, end: chapters[0].start, text: chapters[0].text === 'OP' ? 'Intro' : 'Episode' })
  }
  if (ed) {
    if ((ed.end | 0) + 5000 - duration * 1000 < 0) {
      chapters.push({ start: ed.end, end: duration * 1000, text: 'Preview' })
    }
  } else if ((chapters[chapters.length - 1].end | 0) + 5000 - duration * 1000 < 0) {
    chapters.push({
      start: chapters[chapters.length - 1].end,
      end: duration * 1000,
      text: 'Episode'
    })
  }

  for (let i = 0, len = chapters.length - 2; i <= len; ++i) {
    const current = chapters[i]
    const next = chapters[i + 1]
    if ((current.end | 0) !== (next.start | 0)) {
      chapters.push({
        start: current.end,
        end: next.start,
        text: 'Episode'
      })
    }
  }

  chapters.sort((a, b) => a.start - b.start)

  return chapters
}

/** @type {Map<string, { until: number, results: any[] }>} */
const aniSkipCache = new Map()
/** @type {Map<string, Promise<{ results: any[], isWhole: boolean }>>} */
const aniSkipInFlight = new Map()
const ANISKIP_CACHE_TTL_MS = 6 * 60 * 60_000
const ANISKIP_404_TTL_MS = 60 * 60_000
const ANISKIP_CACHE_MAX = 100
/** The pauses between tries when there was no answer; after the last one it is asked again once the connection is back. */
const RETRY_PAUSES_MS = [5_000, 20_000, 60_000]
/** A file this much longer than the episode the times are for holds more than that episode: where it starts in there is not known. */
const LONGER_THAN_ONE = 1.5
/** How far the lengths of the episodes in one file may be from the file's own, in seconds. */
const LENGTHS_OFF_SEC = 3

/** @returns {Promise<any[] | false | null>} false when it has none, null when there was no answer: that says nothing about the episode */
async function askAniSkip (idMal, episode, episodeLength) {
  try {
    const res = await fetch(`https://api.aniskip.com/v2/skip-times/${idMal}/${episode}/?episodeLength=${episodeLength}&types=op&types=ed&types=recap`, { signal: AbortSignal.timeout(10_000) })
    if (res?.ok) {
      const results = (await res.json())?.results
      return Array.isArray(results) ? results : []
    }
    return res?.status === 404 ? false : null
  } catch {
    return null
  }
}

/** The skip times of one episode, one of each kind. `isWhole`: every question was answered. */
async function skipTimesOf (idMal, episode, duration) {
  const cacheKey = `${idMal}:${episode}:${Math.round(duration)}`
  const hit = aniSkipCache.get(cacheKey)
  if (hit && Date.now() < hit.until) return { results: hit.results, isWhole: true }
  if (aniSkipInFlight.has(cacheKey)) return aniSkipInFlight.get(cacheKey)

  const job = (async () => {
    const accurate = await askAniSkip(idMal, episode, duration)
    if (accurate === null) return { results: [], isWhole: false }
    const map = {}
    for (const result of accurate || []) if (!map[result.skipType]) map[result.skipType] = result
    const rough = !accurate || (map.op && map.ed && map.recap) ? [] : await askAniSkip(idMal, episode, 0)
    for (const result of rough || []) if (!map[result.skipType]) map[result.skipType] = result
    const results = Object.values(map)
    const isWhole = rough !== null
    if (isWhole) {
      aniSkipCache.delete(cacheKey)
      aniSkipCache.set(cacheKey, { until: Date.now() + (results.length ? ANISKIP_CACHE_TTL_MS : ANISKIP_404_TTL_MS), results })
      if (aniSkipCache.size > ANISKIP_CACHE_MAX) aniSkipCache.delete(aniSkipCache.keys().next().value)
    }
    return { results, isWhole }
  })().finally(() => aniSkipInFlight.delete(cacheKey))
  aniSkipInFlight.set(cacheKey, job)
  return job
}

/** @returns {Promise<{ chapters: any[], isWhole: boolean }>} */
async function getChaptersAniSkip (file, duration) {
  const idMal = Number(file?.media?.media?.idMal)
  const span = heldSpan(file?.media)
  const episode = span ? span.first : Number(file?.media?.episode)
  const durNum = Number(duration)
  if (!Number.isSafeInteger(idMal) || idMal <= 0 || !Number.isFinite(episode) || episode <= 0 || !Number.isFinite(durNum) || durNum <= 0) return { chapters: [], isWhole: true }
  if (!span) {
    const { results, isWhole } = await skipTimesOf(idMal, episode, durNum)
    const fitting = results.filter((result) => durNum < result.episodeLength * LONGER_THAN_ONE)
    return { chapters: fitting.length ? constructChapters(fitting, durNum) : [], isWhole }
  }
  // Each episode of the file has its own times, and starts where the ones before it end: known only when each one's length is, and
  // together they make the file's.
  const chapters = []
  let start = 0
  let isAllWhole = true
  for (let number = episode; number <= span.last; number++) {
    const share = durNum / (span.last - span.first + 1)
    const { results, isWhole } = await skipTimesOf(idMal, number, share)
    const length = Number(results[0]?.episodeLength)
    if (!(length > 0)) return { chapters: [], isWhole }
    const own = results.filter((result) => Math.abs(result.episodeLength - length) <= LENGTHS_OFF_SEC)
    const ofEpisode = constructChapters(own, length)
    ofEpisode[ofEpisode.length - 1].end = length * 1000
    chapters.push(...ofEpisode.map((chapter) => ({ ...chapter, start: chapter.start + start * 1000, end: chapter.end + start * 1000 })))
    start += length
    if (!isWhole) isAllWhole = false
  }
  return { chapters: Math.abs(start - durNum) <= LENGTHS_OFF_SEC ? chapters : [], isWhole: isAllWhole }
}

/**
 * Which chapter a jump goes to. Back goes to the start of this one first, when it is more than 3 seconds away.
 * @param {number[]} starts where the chapters start, in seconds and in order
 * @param {number} now @param {number} delta 1 for the next one, -1 for the one before
 * @returns {number} its place in `starts`, or -1: there is none behind the last one
 */
export function chapterJumpIndex (starts, now, delta) {
  let current = 0
  for (let i = 0; i < starts.length; i++) if (starts[i] <= now + 0.5) current = i
  if (delta < 0 && now - starts[current] > 3) return current
  return current + delta < starts.length ? Math.max(0, current + delta) : -1
}

export default class Chapters {
  #data = []
  #embedded = []
  #aniskip = []
  #store = writable([])
  /** @type {boolean} */
  #destroyed = false
  #retryPauses
  /** Ends the wait for the next try. */
  #stopWaiting = () => {}
  #loads = 0

  /** @param {{ retryPauses?: number[] }} [opts] */
  constructor ({ retryPauses = RETRY_PAUSES_MS } = {}) {
    this.#retryPauses = retryPauses
  }

  /** Until the pause is over or the connection is back, without a pause only the latter. @param {number} [ms] */
  #wait (ms) {
    return new Promise((resolve) => {
      const timer = ms == null ? null : setTimeout(() => this.#stopWaiting(), ms)
      timer?.unref?.()
      this.#stopWaiting = () => {
        clearTimeout(timer)
        globalThis.removeEventListener?.('online', this.#stopWaiting)
        resolve()
      }
      globalThis.addEventListener?.('online', this.#stopWaiting)
    })
  }

  #set(_chapters) {
    this.#data = _chapters
    this.#store.set(_chapters)
  }

  /**
   * Merge in-file (embedded) chapters and AniSkip chapters simultaneously, preferring in-file chapters and supplementing
   * only missing skippable segments (OP, ED, Recap) from AniSkip. With "Chapter source" set to AniSkip its segments take
   * the place of the file's own of the same kind.
   * @param {{start: number, end: number, text: string}[]} embedded
   * @param {{start: number, end: number, text: string}[]} aniskip
   */
  #mergePreferEmbedded (embedded, aniskip) {
    let emb = Array.isArray(embedded) ? embedded.map((c) => ({ ...c })) : []
    const ani = Array.isArray(aniskip) ? aniskip.map((c) => ({ ...c })) : []
    if (!emb.length) return ani
    if (!ani.length) return emb

    const skipKindOf = (ch) => this.isChapterSkippable(ch)
    const canonicalKind = (k) => (k === 'Outro' || k === 'Credits') ? 'Ending' : k
    if (settings.value.playerChapterSkip === 'aniskip') {
      const aniKinds = new Set(ani.map((c) => canonicalKind(skipKindOf(c))).filter((kind) => kind && kind !== 'Preview'))
      emb = emb.map((c) => aniKinds.has(canonicalKind(skipKindOf(c))) ? { ...c, text: 'Episode' } : c)
    }
    const embeddedSkipKinds = new Set(emb.map((c) => canonicalKind(skipKindOf(c))).filter(Boolean))

    // Pick AniSkip skippable segments whose kind is NOT already present in the video file's chapters
    // and whose time span doesn't collide with an existing embedded skippable chapter.
    const supplements = ani.filter((ch) => {
      const kind = canonicalKind(skipKindOf(ch))
      if (!kind || kind === 'Preview') return false
      if (embeddedSkipKinds.has(kind)) return false
      const overlapsEmbeddedSkip = emb.some((e) => {
        if (!skipKindOf(e)) return false
        return Math.max(e.start, ch.start) < Math.min(e.end, ch.end)
      })
      return !overlapsEmbeddedSkip
    })
    if (!supplements.length) return emb

    // Splice each AniSkip supplement cleanly into the embedded chapter timeline without overriding
    // embedded skippable chapters.
    let timeline = emb
    for (const sup of supplements) {
      const next = []
      let inserted = false
      for (const seg of timeline) {
        if (seg.end <= sup.start || seg.start >= sup.end) {
          if (!inserted && seg.start >= sup.end) {
            next.push({ ...sup })
            inserted = true
          }
          next.push(seg)
          continue
        }
        if (seg.start < sup.start) {
          next.push({ ...seg, end: sup.start })
        }
        if (!inserted) {
          next.push({ ...sup })
          inserted = true
        }
        if (seg.end > sup.end) {
          next.push({ ...seg, start: sup.end })
        }
      }
      if (!inserted) next.push({ ...sup })
      timeline = next.filter((s) => s.end > s.start)
    }
    timeline.sort((a, b) => a.start - b.start)
    return timeline
  }

  #publish () {
    if (this.#destroyed) return
    const merged = this.#mergePreferEmbedded(this.#embedded, this.#aniskip)
    this.#set(merged)
  }

  #mergeMicroSkippable(_chapters) {
    const isSkippable = (chapter) => chapter.text && skippableChaptersRx.some(([_, rx]) => rx.test(chapter.text.trim()))
    const isShort = (chapter) => ((chapter.end - chapter.start) / 1_000) < 10 // anything shorter than 10 seconds is just fluff... probably a mistake.
    const underMaxSkip = (chapter) => (chapter.end - chapter.start) / 1_000 <= MAX_TOTAL_SKIP_TIME
    for (let i = 0; i < _chapters.length - 1; i++) {
      const cur = _chapters[i]
      const next = _chapters[i + 1]
      if (isSkippable(cur) && isSkippable(next) && underMaxSkip(cur) && underMaxSkip(next)) {
        if (isShort(cur) && !isShort(next)) {
          next.start = cur.start
          _chapters.splice(i, 1)
          i--
        } else if (!isShort(cur) && isShort(next)) {
          cur.end = next.end
          _chapters.splice(i + 1, 1)
          i--
        } else if (isShort(cur) && isShort(next)) {
          cur.end = next.end
          _chapters.splice(i + 1, 1)
          i--
        }
      }
    }
    return _chapters
  }

  // remaps chapters to what the seekbar uses and adds potentially missing chapters
  sanitise (_chapters, safeduration) {
    if (!_chapters?.length) return []
    const first = _chapters[0]
    for (const chapter of _chapters) { // Fix negative values
      if (typeof chapter.start === 'number' && chapter.start < 0) chapter.start = -chapter.start // Fixes negative start values, likely was a mistake and is actually correct if positive.
      if (typeof chapter.end === 'number' && chapter.end < 0) chapter.end = -chapter.end // Fixes negative end values, likely was a mistake and is actually correct if positive.
    }
    if (first.start !== 0 && _chapters.some(ch => ch?.start === 0)) { // Fix incorrect order of chapters (when start === 0 is somewhere else)
      _chapters.sort((a, b) => (a?.start ?? 0) - (b?.start ?? 0))
    }
    const boundaryMatches = _chapters.map((ch, i) => ({ ch, i })).filter(({ ch }) => ch.start === first.end)
    if (boundaryMatches.length > 0) { // Fix overlapping chapters where valid chapter end time matches a valid chapter start time.
      boundaryMatches.sort((a, b) => (a.ch.end - a.ch.start) - (b.ch.end - b.ch.start))
      const boundaryIndex = boundaryMatches[0].i
      if (boundaryIndex > 1) _chapters.splice(1, boundaryIndex - 1)
    }
    _chapters = _chapters.map((chapter, index, arr) => {
      if (chapter.start === chapter.end) { // Fix chapters with incorrect start/end times which causes an invisible seekbar, this happens when the start and end time are identical
        const nextChapter = arr[index + 1] // We now assume each chapter is a bookmark and use the next chapters start time and the current chapters end time.
        return { ...chapter, end: nextChapter ? nextChapter.start : safeduration * 1_000 } // Use next chapter's start or ensure the entire safe duration of seekbar is visible.
      }
      return chapter
    })
    _chapters[_chapters.length - 1].end = safeduration * 1_000 // fix the final chapter so its duration actually reaches the end of the video...
    _chapters[0].start = 0

    this.#mergeMicroSkippable(_chapters)
    if (JSON.stringify(this.#data) !== JSON.stringify(_chapters)) this.#set(_chapters)

    const sanitised = []
    let chapterCounter = 1
    for (let { start, end, text } of _chapters) {
      if (start > safeduration * 1_000) continue
      if (end > safeduration * 1_000) end = safeduration * 1_000
      if (text && /^[\d:.\s]+$/.test(text)) { // Replace numerical/timestamp-like chapter names
        text = `Chapter ${chapterCounter}`
        chapterCounter++
      }
      sanitised.push({ size: (end / 10 / safeduration) - (start / 10 / safeduration), text })
    }
    return sanitised
  }

  isChapterSkippable(chapter) {
    if (((chapter.end - chapter.start) / 1_000) > MAX_TOTAL_SKIP_TIME) return null // Anything longer than 180s (3m) is likely invalid, skipping this chapter would be a mistake!
    for (const [name, regex] of skippableChaptersRx) {
      if (/** @type {RegExp} */ chapter.text && (regex).test(chapter.text.trim())) {
        return name
      }
    }
    return null
  }

  findChapter (time) {
    if (!this.#data.length) return null
    for (const chapter of this.#data) {
      if (time < (chapter.end / 1_000) && time >= (chapter.start / 1_000)) return chapter
    }
  }

  /** Whether only the ending and a preview are left from here on: of anything else at most the last 15 seconds. @param {number} time @param {number} duration in seconds */
  isOnlyEndingLeft (time, duration) {
    const here = time >= duration / 2 ? this.findChapter(time) : null
    return !!here && !!this.isChapterSkippable(here) &&
      this.#data.every((chapter) => chapter.end / 1_000 <= time || this.isChapterSkippable(chapter) || chapter.start / 1_000 >= duration - 15)
  }

  useEmbedded() {
    this.#publish()
  }

  /**
   * Stores embedded chapters and merges them with any loaded AniSkip markers (preferring in-file chapters).
   * @param {{start: number, end: number, text: string}[]} _chapters Embedded chapter markers in milliseconds.
   * @returns {void}
   */
  setEmbedded(_chapters) {
    if (_chapters?.length && !this.#destroyed) {
      this.#embedded = _chapters
      this.#publish()
    }
  }

  /** The skip times of what plays. Without an answer they are asked for again later: until another load, or another file (`destroy`). */
  async load(current, safeduration) {
    if (!current?.media?.media) return
    const load = ++this.#loads
    this.#stopWaiting()
    const isOver = () => this.#destroyed || load !== this.#loads
    /** @returns {Promise<boolean>} whether nothing is left to ask */
    const ask = async () => {
      const { chapters, isWhole } = await getChaptersAniSkip(current, safeduration)
      if (isOver()) return true
      if (chapters.length) {
        this.#aniskip = chapters
        this.#publish()
      }
      return isWhole
    }
    const askAgain = async () => {
      for (let tries = 0; ; tries++) {
        const pause = this.#retryPauses[tries]
        await this.#wait(pause)
        if (isOver() || await ask()) return
        if (pause == null) tries = -1
      }
    }
    if (!await ask()) askAgain()
  }

  subscribe(run) {
    return this.#store.subscribe(run)
  }

  clear() {
    this.#embedded = []
    this.#aniskip = []
    this.#set([])
  }

  destroy() {
    this.#destroyed = true
    this.#stopWaiting()
    this.clear()
  }
}
