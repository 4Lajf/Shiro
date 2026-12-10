/** Fixture data + scene helpers for the interactive UI Kit. */

const COVER = './no_image_cover.jpg'
const EPISODE_IMG = './no_image_episode.jpg'
const BANNER = './no_image_banner.jpg'

/** Demo infoHashes — unlikely to collide with real torrents. */
export const DEMO_HASH = {
  idle: 'showcase00000000000000000000000000000001',
  staging: 'showcase00000000000000000000000000000002',
  seeding: 'showcase00000000000000000000000000000003',
  completed: 'showcase00000000000000000000000000000004',
  incomplete: 'showcase00000000000000000000000000000005',
  playing: 'showcase00000000000000000000000000000006'
}

/**
 * @param {Partial<import('@/modules/providers/anilist/al.d.ts').Media>} [overrides]
 * @returns {import('@/modules/providers/anilist/al.d.ts').Media}
 */
export function makeMedia (overrides = {}) {
  const id = overrides.id ?? 900001
  const titleName = overrides.title?.userPreferred || 'Showcase Anime'
  return {
    id,
    idMal: id,
    title: {
      userPreferred: titleName,
      romaji: titleName,
      english: titleName,
      native: 'ショーケース'
    },
    format: 'TV',
    status: 'RELEASING',
    episodes: 12,
    duration: 24,
    seasonYear: 2025,
    season: 'WINTER',
    averageScore: 82,
    genres: ['Action', 'Drama', 'Fantasy'],
    description: 'A demo series used only on the UI Kit page so every card state can be inspected.',
    isAdult: false,
    isFavourite: false,
    popularity: 12500,
    coverImage: { extraLarge: COVER, large: COVER, medium: COVER, color: '#3db4f2' },
    bannerImage: BANNER,
    mediaListEntry: {
      id: id,
      progress: 3,
      status: 'CURRENT',
      score: 8,
      repeat: 0
    },
    nextAiringEpisode: { episode: 5, airingAt: Math.floor(Date.now() / 1000) + 86400 },
    synonyms: [],
    ...overrides,
    title: {
      userPreferred: titleName,
      romaji: titleName,
      english: titleName,
      native: overrides.title?.native ?? 'ショーケース',
      ...(overrides.title || {})
    }
  }
}

export const media = makeMedia()

export const mediaAdult = makeMedia({
  id: 900002,
  title: { userPreferred: 'Adult Showcase' },
  isAdult: true,
  mediaListEntry: null
})

export const mediaCompleted = makeMedia({
  id: 900003,
  title: { userPreferred: 'Completed Showcase' },
  status: 'FINISHED',
  mediaListEntry: { id: 3, progress: 12, status: 'COMPLETED', score: 9, repeat: 0 }
})

export const mediaPlanning = makeMedia({
  id: 900004,
  title: { userPreferred: 'Planning Showcase' },
  mediaListEntry: { id: 4, progress: 0, status: 'PLANNING', score: 0, repeat: 0 }
})

export const mediaPaused = makeMedia({
  id: 900006,
  title: { userPreferred: 'Paused Showcase' },
  mediaListEntry: { id: 6, progress: 5, status: 'PAUSED', score: 7, repeat: 0 }
})

export const mediaDropped = makeMedia({
  id: 900007,
  title: { userPreferred: 'Dropped Showcase' },
  status: 'FINISHED',
  mediaListEntry: { id: 7, progress: 2, status: 'DROPPED', score: 4, repeat: 0 }
})

export const mediaB = makeMedia({
  id: 900008,
  title: { userPreferred: 'Second Showcase' },
  coverImage: { extraLarge: COVER, large: COVER, medium: COVER, color: '#e91e63' },
  mediaListEntry: { id: 8, progress: 1, status: 'CURRENT', score: 6, repeat: 0 }
})

export const mediaC = makeMedia({
  id: 900009,
  title: { userPreferred: 'Third Showcase' },
  coverImage: { extraLarge: COVER, large: COVER, medium: COVER, color: '#9c27b0' },
  mediaListEntry: { id: 9, progress: 7, status: 'CURRENT', score: 9, repeat: 0 },
  nextAiringEpisode: { episode: 9, airingAt: Math.floor(Date.now() / 1000) + 172800 }
})

/** @param {import('@/modules/providers/anilist/al.d.ts').Media} m @param {Partial<import('@/modules/library/types.js').LibraryCard>} [extra] */
export function makeLibraryCard (m, extra = {}) {
  const watched = m.mediaListEntry?.progress ?? 0
  const total = m.episodes || 12
  const aired = Math.min(total, Math.max(watched + 2, 4))
  const onDisk = Math.min(watched, 2)
  return {
    media: m,
    watched,
    onDisk,
    aired,
    total,
    files: Array.from({ length: onDisk }, (_, i) => ({
      path: `C:/Showcase/${m.id}/ep${String(i + 1).padStart(2, '0')}.mkv`,
      episode: i + 1,
      mtime: Date.now(),
      size: 350_000_000,
      source: 'scan'
    })),
    torrentEpisodes: watched < aired ? [watched + 1] : [],
    torrentHashes: watched < aired ? [DEMO_HASH.staging] : [],
    ...extra
  }
}

export const libraryCardOffline = makeLibraryCard(makeMedia({
  id: 900005,
  title: { userPreferred: 'Offline Showcase' }
}))

/** @type {import('@/modules/seasonal/types.js').MissedCard} */
export const missedCaughtUp = {
  media: makeMedia({ id: 900010, title: { userPreferred: 'Caught Up' } }),
  progress: 5,
  latestAired: 5,
  nextEpisode: null,
  upcomingEpisode: 6,
  airsAtMs: Date.now() + 3_600_000,
  airingAtInfo: { time: new Date(Date.now() + 3_600_000), episode: 'Episode 6' },
  behind: 0,
  currentlyAiring: true
}

export const missedBehind = {
  media: makeMedia({ id: 900011, title: { userPreferred: 'Behind Showcase' } }),
  progress: 2,
  latestAired: 5,
  nextEpisode: 3,
  upcomingEpisode: 6,
  airsAtMs: Date.now() + 7_200_000,
  airingAtInfo: { time: new Date(Date.now() + 7_200_000), episode: 'Episode 6' },
  behind: 3
}

export const missedGrabbing = {
  media: makeMedia({ id: 900012, title: { userPreferred: 'Grabbing Showcase' } }),
  progress: 1,
  latestAired: 4,
  nextEpisode: 2,
  upcomingEpisode: 5,
  airsAtMs: Date.now() + 86_400_000,
  airingAtInfo: { time: new Date(Date.now() + 86_400_000), episode: 'Episode 5' },
  behind: 3
}

export const missedFailed = {
  media: makeMedia({ id: 900013, title: { userPreferred: 'Failed Grab' } }),
  progress: 0,
  latestAired: 3,
  nextEpisode: 1,
  upcomingEpisode: 4,
  airsAtMs: Date.now() + 172_800_000,
  airingAtInfo: { time: new Date(Date.now() + 172_800_000), episode: 'Episode 4' },
  behind: 3
}

export const missedPaused = {
  media: makeMedia({ id: 900014, title: { userPreferred: 'Paused Grab' } }),
  progress: 2,
  latestAired: 4,
  nextEpisode: 3,
  upcomingEpisode: 5,
  airsAtMs: Date.now() + 50_000_000,
  airingAtInfo: { time: new Date(Date.now() + 50_000_000), episode: 'Episode 5' },
  behind: 2
}

export const missedToday = {
  media: makeMedia({ id: 900015, title: { userPreferred: 'Airing Today' } }),
  progress: 4,
  latestAired: 5,
  nextEpisode: 5,
  upcomingEpisode: null,
  airsAtMs: Date.now() - 600_000,
  airingAtInfo: { time: new Date(Date.now() - 600_000), episode: 'Episode 5 {suffix}' },
  behind: 1,
  currentlyAiring: true
}

export const missedCards = [missedCaughtUp, missedBehind, missedGrabbing, missedFailed, missedPaused, missedToday]

export const demoGrabEvents = [
  { anilistId: 900012, episode: 2, status: 'downloading', reason: null, group: 'SubsPlease', title: '[SubsPlease] Grabbing - 02' },
  { anilistId: 900013, episode: 1, status: 'failed', reason: 'no_result', group: null, title: null },
  { anilistId: 900014, episode: 3, status: 'queued', reason: 'paused', group: null, title: null }
]

/** Build a 7-day week schedule for the week scene. */
export function createWeekColumns (mode = 'populated') {
  const now = Date.now()
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  const day = start.getDay()
  const mondayOffset = day === 0 ? -6 : 1 - day
  start.setDate(start.getDate() + mondayOffset)

  const titles = [
    media,
    mediaB,
    mediaC,
    missedBehind.media,
    missedToday.media,
    missedCaughtUp.media,
    mediaPlanning
  ]

  return Array.from({ length: 7 }, (_, i) => {
    const date = new Date(start)
    date.setDate(start.getDate() + i)
    const isToday = date.toDateString() === new Date().toDateString()
    const dayKey = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][date.getDay()]
    const label = date.toLocaleDateString(undefined, { weekday: 'short' })
    const dateLabel = date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

    let entries = []
    if (mode === 'populated' || (mode === 'sparse' && (isToday || i === 2 || i === 5))) {
      const count = mode === 'sparse' ? 1 : (isToday ? 3 : 1 + (i % 2))
      entries = Array.from({ length: count }, (_, j) => {
        const m = titles[(i + j) % titles.length]
        const hour = 14 + j * 2
        const airs = new Date(date)
        airs.setHours(hour, 30, 0, 0)
        if (isToday && j === 1) airs.setTime(now + 45 * 60_000)
        if (isToday && j === 0) airs.setTime(now - 90 * 60_000)
        return {
          id: `${m.id}-${i}-${j}`,
          media: m,
          episode: 3 + j,
          airsAtMs: airs.getTime(),
          weekday: label,
          clock: airs.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }),
          title: m.title.userPreferred,
          cover: COVER,
          onList: !!m.mediaListEntry,
          progress: m.mediaListEntry?.progress || 0
        }
      }).sort((a, b) => a.airsAtMs - b.airsAtMs)
    }

    return { date, dayKey, label, dateLabel, isToday, entries }
  })
}

/** A show watched together, for "My calendar" (its note names who). */
export const mediaWithNote = makeMedia({
  id: 900021,
  title: { userPreferred: 'Showcase Together' },
  coverImage: { extraLarge: COVER, large: COVER, medium: COVER, color: '#4caf50' },
  mediaListEntry: { id: 21, progress: 4, status: 'CURRENT', score: 0, repeat: 0, notes: 'With Sarah' }
})

/** A show whose next episode is delayed (the kit seeds AnimeSchedule.net's list with it). */
export const mediaDelayed = makeMedia({
  id: 900022,
  title: { userPreferred: 'Showcase Delayed' },
  coverImage: { extraLarge: COVER, large: COVER, medium: COVER, color: '#c9a227' },
  mediaListEntry: { id: 22, progress: 5, status: 'CURRENT', score: 0, repeat: 0 },
  nextAiringEpisode: { episode: 6, airingAt: Math.floor(Date.now() / 1000) + 3 * 86400 }
})

/** AnimeSchedule.net's delay for `mediaDelayed` (scheduleDelays.js shape). */
export function demoScheduleDelays () {
  return {
    [mediaDelayed.id]: [{ anilistId: mediaDelayed.id, air: 'raw', episode: 6, delayedFrom: new Date(Date.now() - 86400_000).toISOString(), delayedUntil: new Date(Date.now() + 3 * 86400_000).toISOString() }]
  }
}

/**
 * "My calendar" for the kit: the real projection's card fields (watchCalendarCore `projectCalendarRange`), one week from Monday.
 * @param {'calendar' | 'calendar-empty'} [mode]
 */
export function createCalendarColumns (mode = 'calendar') {
  const now = Date.now()
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  const day = start.getDay()
  start.setDate(start.getDate() + (day === 0 ? -6 : 1 - day))
  const pad = (n) => String(n).padStart(2, '0')
  const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  const todayKey = keyOf(new Date())
  /** @param {any} m @param {Date} date @param {string | null} hhmm @param {Partial<any>} extra */
  const session = (m, date, hhmm, extra = {}) => {
    const dateKey = keyOf(date)
    let slotMs = null
    if (hhmm) {
      const [h, min] = hhmm.split(':').map(Number)
      const at = new Date(date)
      at.setHours(h, min, 0, 0)
      slotMs = at.getTime()
    }
    const plan = { id: `local:${m.id}`, mediaId: m.id, owner: 'local', kind: 'weekly', progressMode: 'list', meta: { format: m.format, episodes: m.episodes } }
    const epStart = (m.mediaListEntry?.progress || 0) + 1
    return {
      id: `${plan.id}:${dateKey}`,
      key: `${plan.id}:${dateKey}`,
      planId: plan.id,
      plan,
      media: m,
      mediaId: m.id,
      title: m.title.userPreferred,
      noteKey: '',
      exKey: dateKey,
      isExtra: false,
      dateKey,
      time: hhmm,
      airsAtMs: slotMs,
      slotMs,
      state: slotMs != null && slotMs < now ? 'past' : 'upcoming',
      dimmed: false,
      chip: null,
      epStart,
      epEnd: epStart,
      readyCount: 1,
      airedBySlot: true,
      airedNow: true,
      episodeAirsAtMs: null,
      isMarkable: false,
      isOtherAccount: false,
      isLoadingList: false,
      isNotOnList: false,
      zeroOffset: 0,
      ...extra
    }
  }
  return Array.from({ length: 7 }, (_, i) => {
    const date = new Date(start)
    date.setDate(start.getDate() + i)
    const dateKey = keyOf(date)
    const isToday = dateKey === todayKey
    const label = date.toLocaleDateString(undefined, { weekday: 'short' })
    const dateLabel = date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    /** @type {any[]} */
    let entries = []
    if (mode === 'calendar') {
      if (i === 0) entries.push(session(mediaB, date, '20:00', { state: 'done', dimmed: true, epStart: 1, epEnd: 1 }))
      if (i === 1) entries.push(session(mediaC, date, '21:00', { state: 'missed', chip: 'missed', isMarkable: true, epStart: 8, epEnd: 9, readyCount: 2 }))
      if (isToday) entries.push(session(mediaWithNote, date, null, { noteKey: 'with sarah' }), session(media, date, '22:30', { airedNow: true }))
      if (i === 4) entries.push(session(mediaDelayed, date, '19:00', { epStart: 6, epEnd: 6, readyCount: 0, airedBySlot: false, airedNow: false, episodeAirsAtMs: now + 3 * 86400_000 }))
      if (i === 5) entries.push(session(mediaWithNote, date, '18:00', { id: `local:${mediaWithNote.id}:add:${dateKey}`, key: `local:${mediaWithNote.id}:add:${dateKey}`, exKey: `add:${dateKey}`, isExtra: true, noteKey: 'with sarah', epStart: 5, epEnd: 6, readyCount: 2 }))
    }
    return { date, dayKey: dateKey, label, dateLabel, isToday, entries }
  })
}

export function makeTorrentResult (overrides = {}) {
  return {
    title: '[SubsPlease] Showcase Anime - 01 (1080p) [ABCD1234].mkv',
    link: 'magnet:?xt=urn:btih:showcase0000000000000000000000000000000a',
    hash: 'showcase0000000000000000000000000000000a',
    seeders: 42,
    size: 350_000_000,
    date: new Date(),
    type: 'best',
    trusted: true,
    parseObject: {
      file_name: '[SubsPlease] Showcase Anime - 01 (1080p) [ABCD1234].mkv',
      release_group: 'SubsPlease',
      video_resolution: '1080',
      video_term: 'x264',
      audio_term: 'AAC',
      anime_title: 'Showcase Anime',
      episode_number: '01'
    },
    source: { name: 'Nyaa', icon: null, managed: false },
    ...overrides
  }
}

export function makeManagerTorrent (overrides = {}) {
  return {
    infoHash: DEMO_HASH.staging,
    name: '[SubsPlease] Showcase Anime - 04 (1080p).mkv',
    progress: 0.45,
    size: 500_000_000,
    downloadSpeed: 1_500_000,
    uploadSpeed: 50_000,
    eta: 120_000,
    ratio: 0.8,
    incomplete: false,
    paused: false,
    priority: 'normal',
    magnetURI: `magnet:?xt=urn:btih:${DEMO_HASH.staging}`,
    numSeeders: 10,
    totalSeeders: 20,
    numLeechers: 2,
    numPeers: 12,
    missing_pieces: 0,
    ...overrides
  }
}

export const managerDownloading = makeManagerTorrent({
  infoHash: 'showcase-mgr-downloading000000000000001',
  progress: 0.42,
  downloadSpeed: 2_200_000,
  paused: false
})
export const managerSeeding = makeManagerTorrent({
  infoHash: 'showcase-mgr-seeding000000000000000002',
  name: '[SubsPlease] Showcase Anime - 03 (1080p).mkv',
  progress: 1,
  downloadSpeed: 0,
  uploadSpeed: 800_000,
  eta: 0,
  ratio: 1.4
})
export const managerPaused = makeManagerTorrent({
  infoHash: 'showcase-mgr-paused0000000000000000003',
  name: '[SubsPlease] Showcase Anime - 02 (1080p).mkv',
  progress: 0.18,
  downloadSpeed: 0,
  uploadSpeed: 0,
  paused: true
})
export const managerIncomplete = makeManagerTorrent({
  infoHash: 'showcase-mgr-incomplete000000000000004',
  name: '[Broken] Showcase Anime - 01.mkv',
  progress: 0.67,
  incomplete: true,
  downloadSpeed: 0,
  missing_pieces: 12
})
export const managerCompleted = makeManagerTorrent({
  infoHash: 'showcase-mgr-completed0000000000000005',
  name: '[SubsPlease] Showcase Anime - 01 (1080p).mkv',
  progress: 1,
  downloadSpeed: 0,
  uploadSpeed: 0,
  eta: 0,
  ratio: 2.1
})

export const episodeCardData = {
  media: { id: media.id },
  episode: 3,
  hash: null,
  link: null,
  date: new Date(Date.now() - 3_600_000),
  failed: false,
  similarity: null,
  episodeData: { title: { en: 'The Encounter' }, image: EPISODE_IMG },
  parseObject: {
    file_name: '[SubsPlease] Showcase Anime - 03 (1080p).mkv',
    anime_title: 'Showcase Anime',
    episode_number: '03'
  },
  onclick: () => {}
}

export function makeNotification (overrides = {}) {
  return {
    uid: 'showcase-n1',
    id: media.id,
    title: 'New episode available',
    message: 'Episode 4 is out',
    timestamp: Math.floor(Date.now() / 1000),
    episode: 4,
    season: null,
    format: 'TV',
    dub: false,
    hash: null,
    magnet: null,
    heroImg: null,
    icon: COVER,
    iconXL: COVER,
    read: false,
    delayed: false,
    click_action: null,
    ...overrides
  }
}

export const notificationUnread = makeNotification()
export const notificationRead = makeNotification({ uid: 'showcase-n2', read: true, episode: 3, message: 'Episode 3 is out', id: mediaB.id, title: 'Second Showcase' })
export const notificationAnnouncement = makeNotification({
  uid: 'showcase-n3',
  id: mediaPlanning.id,
  click_action: 'VIEW',
  title: 'Series announcement',
  message: 'A new season was announced',
  episode: null
})
// The dub delay notification as animeschedule.js writes it (owner: the date, no "delayed" status), with a second one for a dub
// with no new date.
export const notificationDelayed = makeNotification({
  uid: 'showcase-n4',
  delayed: true,
  dub: true,
  episode: 9,
  title: 'Showcase Dub',
  message: `Episode 9 dub · ${new Date(Date.now() + 15 * 86400000).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`
})
export const notificationDelayedNoDate = makeNotification({
  uid: 'showcase-n6',
  delayed: true,
  dub: true,
  episode: 68,
  title: 'Showcase Dub 2',
  message: `Episode 68 dub · due ${new Date(Date.now() - 83 * 86400000).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}`
})

export const notificationList = [
  notificationUnread,
  notificationRead,
  notificationAnnouncement,
  notificationDelayed,
  notificationDelayedNoDate,
  makeNotification({ uid: 'showcase-n5', id: mediaC.id, episode: 8, title: 'Third Showcase', message: 'Episode 8 is out', timestamp: Math.floor(Date.now() / 1000) - 3600 })
]

/**
 * A staged batch, which is the shape the per-episode list exists for: one swarm, three
 * episodes wanted out of four, and the fourth listed as skipped so the pack's size still
 * adds up on screen.
 */
const demoEpisodeRows = [
  { index: 0, name: 'Showcase - 01 [1080p].mkv', episode: 1, size: 100_000_000, downloaded: 100_000_000, progress: 1, done: true, wanted: true, fileHash: 'showcase-file-1' },
  { index: 1, name: 'Showcase - 02 [1080p].mkv', episode: 2, size: 100_000_000, downloaded: 78_000_000, progress: 0.78, done: false, wanted: true, fileHash: 'showcase-file-2' },
  { index: 2, name: 'Showcase - 03 [1080p].mkv', episode: 3, size: 100_000_000, downloaded: 0, progress: 0, done: false, wanted: true, fileHash: 'showcase-file-3' },
  { index: 3, name: 'Showcase - 04 [1080p].mkv', episode: 4, size: 100_000_000, downloaded: 0, progress: 0, done: false, wanted: false, fileHash: 'showcase-file-4' }
]
export const demoStagingTorrent = { infoHash: DEMO_HASH.staging, name: 'Showcase staging', progress: 0.3, incomplete: false, size: 400_000_000, downloadSpeed: 1_200_000, uploadSpeed: 0, eta: 180_000, ratio: 0, paused: false, priority: 'normal', magnetURI: `magnet:?xt=urn:btih:${DEMO_HASH.staging}`, numSeeders: 8, totalSeeders: 12, numLeechers: 3, numPeers: 11, episodes: demoEpisodeRows, wholePackFallback: false }
export const demoSeedingTorrent = { infoHash: DEMO_HASH.seeding, name: 'Showcase seeding', progress: 1, incomplete: false, size: 380_000_000, downloadSpeed: 0, uploadSpeed: 600_000, eta: 0, ratio: 1.2, paused: false, priority: 'normal', magnetURI: `magnet:?xt=urn:btih:${DEMO_HASH.seeding}`, numSeeders: 15, totalSeeders: 20, numLeechers: 1, numPeers: 16 }
export const demoCompletedTorrent = { infoHash: DEMO_HASH.completed, name: 'Showcase completed', progress: 1, incomplete: false, size: 360_000_000, downloadSpeed: 0, uploadSpeed: 0, eta: 0, ratio: 2.0, paused: false, priority: 'normal', magnetURI: `magnet:?xt=urn:btih:${DEMO_HASH.completed}`, numSeeders: 5, totalSeeders: 10, numLeechers: 0, numPeers: 5 }
export const demoIncompleteTorrent = { infoHash: DEMO_HASH.incomplete, name: 'Showcase incomplete', progress: 0.5, incomplete: true, size: 500_000_000, downloadSpeed: 0, uploadSpeed: 0, eta: 0, ratio: 0.1, paused: false, priority: 'low', magnetURI: `magnet:?xt=urn:btih:${DEMO_HASH.incomplete}`, numSeeders: 0, totalSeeders: 0, numLeechers: 0, numPeers: 0, missing_pieces: 40 }
export const demoLoadedTorrent = { infoHash: DEMO_HASH.playing, name: 'Showcase playing', progress: 1, incomplete: false, size: 350_000_000, downloadSpeed: 0, uploadSpeed: 200_000, eta: 0, ratio: 0.9, paused: false, priority: 'high', magnetURI: `magnet:?xt=urn:btih:${DEMO_HASH.playing}`, numSeeders: 10, totalSeeders: 14, numLeechers: 2, numPeers: 12 }

/** All media objects to seed into mediaCache. */
export const allMedia = [
  media, mediaAdult, mediaCompleted, mediaPlanning, mediaPaused, mediaDropped, mediaB, mediaC,
  ...missedCards.map((c) => c.media)
]

export const homeStripMedia = [media, mediaB, mediaC, mediaCompleted, mediaPlanning, mediaPaused, missedBehind.media, missedToday.media]

/** Rows of the drawer's "Still looking for" list (waitingForRelease.js's `waitingShows` shape): one episode, and a run with a gap. */
export const waitingDemoRows = [
  { anilistId: mediaB.id, episodes: [2], media: mediaB, title: null },
  { anilistId: mediaC.id, episodes: [9, 10, 11, 13], media: mediaC, title: null }
]
