import { settings } from '@/modules/settings.js'
import { writable } from 'simple-store-svelte'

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

/** @type {Map<string, { at: number, chapters: any[] }>} */
const aniSkipCache = new Map()
/** @type {Map<string, Promise<any[]>>} */
const aniSkipInFlight = new Map()
const ANISKIP_CACHE_TTL_MS = 6 * 60 * 60_000
const ANISKIP_404_TTL_MS = 60 * 60_000
const ANISKIP_CACHE_MAX = 100
const cloneChapters = (list) => (Array.isArray(list) ? list.map((c) => ({ ...c })) : [])

async function getChaptersAniSkip (file, duration) {
  const idMal = Number(file?.media?.media?.idMal)
  const episode = Number(file?.media?.episode)
  const durNum = Number(duration)
  if (!Number.isSafeInteger(idMal) || idMal <= 0 || !Number.isFinite(episode) || episode <= 0) return []
  if (!Number.isFinite(durNum) || durNum <= 0) return []
  const roundedDur = Math.round(durNum)
  const cacheKey = `${idMal}:${episode}:${roundedDur}`
  const hit = aniSkipCache.get(cacheKey)
  if (hit && Date.now() < hit.until) return cloneChapters(hit.chapters)
  if (aniSkipInFlight.has(cacheKey)) return cloneChapters(await aniSkipInFlight.get(cacheKey))

  const job = (async () => {
    try {
      const resAccurate = await fetch(`https://api.aniskip.com/v2/skip-times/${idMal}/${episode}/?episodeLength=${duration}&types=op&types=ed&types=recap`, { signal: AbortSignal.timeout(10_000) })
      if (!resAccurate?.ok) {
        if (resAccurate?.status === 404) {
          aniSkipCache.delete(cacheKey)
          aniSkipCache.set(cacheKey, { until: Date.now() + ANISKIP_404_TTL_MS, chapters: [] })
          if (aniSkipCache.size > ANISKIP_CACHE_MAX) aniSkipCache.delete(aniSkipCache.keys().next().value)
        }
        return []
      }
      const jsonAccurate = await resAccurate.json()
      const accurateResults = Array.isArray(jsonAccurate?.results) ? jsonAccurate.results : []

      const map = {}
      for (const result of accurateResults) {
        if (!map[result.skipType]) map[result.skipType] = result
      }

      let roughFailed = false
      if (!map.op || !map.ed || !map.recap) {
        try {
          const resRough = await fetch(`https://api.aniskip.com/v2/skip-times/${idMal}/${episode}/?episodeLength=0&types=op&types=ed&types=recap`, { signal: AbortSignal.timeout(10_000) })
          if (resRough?.ok) {
            const jsonRough = await resRough.json()
            for (const result of (jsonRough?.results || [])) {
              if (!map[result.skipType]) map[result.skipType] = result
            }
          } else if (resRough?.status !== 404) {
            roughFailed = true
          }
        } catch {
          roughFailed = true
        }
      }

      const results = Object.values(map)
      const chapters = results.length ? constructChapters(results, duration) : []
      if (!roughFailed) {
        aniSkipCache.delete(cacheKey)
        aniSkipCache.set(cacheKey, { until: Date.now() + (chapters.length ? ANISKIP_CACHE_TTL_MS : ANISKIP_404_TTL_MS), chapters })
        if (aniSkipCache.size > ANISKIP_CACHE_MAX) aniSkipCache.delete(aniSkipCache.keys().next().value)
      }
      return chapters
    } catch {
      return []
    } finally {
      aniSkipInFlight.delete(cacheKey)
    }
  })()
  aniSkipInFlight.set(cacheKey, job)
  return cloneChapters(await job)
}

export default class Chapters {
  #data = []
  #embedded = []
  #store = writable([])
  /** @type {boolean} */
  #destroyed = false

  #set(_chapters) {
    this.#data = _chapters
    this.#store.set(_chapters)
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

  useEmbedded() {
    this.#set(this.#embedded)
  }

  /**
   * Stores embedded chapters and publishes them when that source is selected.
   * @param {{start: number, end: number, text: string}[]} _chapters Embedded chapter markers in milliseconds.
   * @returns {void}
   */
  setEmbedded(_chapters) {
    if (_chapters?.length && !this.#destroyed) {
      this.#embedded = _chapters
      if (settings.value.playerChapterSkip === 'embedded') this.#set(_chapters)
    }
  }

  async load(current, safeduration) {
    if ((!this.#data.length || settings.value.playerChapterSkip?.match(/aniskip/i)) && current?.media?.media) {
      const source = settings.value.playerChapterSkip
      const _chapters = await getChaptersAniSkip(current, safeduration)
      if (!this.#destroyed && _chapters?.length && settings.value.playerChapterSkip === source && (source === 'aniskip' || !this.#embedded.length)) this.#set(_chapters)
    }
  }

  subscribe(run) {
    return this.#store.subscribe(run)
  }

  clear() {
    this.#set([])
    this.#embedded = []
  }

  destroy() {
    this.#destroyed = true
    this.clear()
  }
}
