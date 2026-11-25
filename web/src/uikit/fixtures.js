/**
 * Local-only fixture catalog for the Release Index UI Kit (`http://localhost:5180/uikit`).
 * Never included in production builds (`web/webpack.config.cjs` only adds the `uikit` entry in dev).
 */

function svgArt (w, h, c1, c2, c3, label = '') {
  const safe = String(label || '').replace(/[<>&"']/g, '')
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${w} ${h}'>` +
    `<defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'>` +
    `<stop offset='0%' stop-color='${c1}'/><stop offset='55%' stop-color='${c2}'/><stop offset='100%' stop-color='${c3}'/>` +
    `</linearGradient></defs>` +
    `<rect width='${w}' height='${h}' fill='url(#g)'/>` +
    `<circle cx='${Math.round(w * 0.72)}' cy='${Math.round(h * 0.28)}' r='${Math.round(Math.min(w, h) * 0.36)}' fill='rgba(255,255,255,0.09)'/>` +
    `<circle cx='${Math.round(w * 0.25)}' cy='${Math.round(h * 0.78)}' r='${Math.round(Math.min(w, h) * 0.42)}' fill='rgba(0,0,0,0.22)'/>` +
    (safe ? `<text x='${Math.round(w * 0.08)}' y='${Math.round(h * 0.88)}' fill='rgba(255,255,255,0.78)' font-family='system-ui,sans-serif' font-size='${Math.round(w * 0.095)}' font-weight='700'>${safe}</text>` : '') +
    `</svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

const HASH = (n) => String(n).padStart(40, 'a')
const HOURS_AGO = (h) => new Date(Date.now() - h * 3600_000).toISOString()
const DAYS_AGO = (d) => new Date(Date.now() - d * 86400_000).toISOString()

export const FIXTURE_MEDIA = {
  154587: {
    id: 154587,
    idMal: 52991,
    title: {
      romaji: 'Sousou no Frieren',
      english: "Frieren: Beyond Journey's End",
      native: '葬送のフリーレン',
      userPreferred: 'Sousou no Frieren'
    },
    format: 'TV',
    episodes: 28,
    status: 'FINISHED',
    seasonYear: 2023,
    averageScore: 91,
    isAdult: false,
    genres: ['Adventure', 'Drama', 'Fantasy'],
    coverImage: {
      large: svgArt(300, 440, '#2c415e', '#4c758a', '#1e2736', 'Frieren'),
      medium: svgArt(180, 260, '#2c415e', '#4c758a', '#1e2736', 'Frieren'),
      color: '#4c758a'
    },
    bannerImage: svgArt(1280, 360, '#24364e', '#456d82', '#1c2330'),
    nextAiringEpisode: null
  },
  999001: {
    id: 999001,
    idMal: 59101,
    title: {
      romaji: 'Kyouran Reijou Nia Liston',
      english: 'Nia Liston: The Merciless Maiden',
      native: '凶乱令嬢ニア・リストン',
      userPreferred: 'Kyouran Reijou Nia Liston'
    },
    format: 'TV',
    episodes: 12,
    status: 'RELEASING',
    seasonYear: 2026,
    averageScore: 82,
    isAdult: false,
    genres: ['Action', 'Fantasy'],
    coverImage: {
      large: svgArt(300, 440, '#5a2c3e', '#8c445c', '#261822', 'Nia Liston'),
      medium: svgArt(180, 260, '#5a2c3e', '#8c445c', '#261822', 'Nia Liston'),
      color: '#8c445c'
    },
    bannerImage: svgArt(1280, 360, '#4f2536', '#7b3a52', '#221720'),
    nextAiringEpisode: { episode: 9, airingAt: Math.floor(Date.now() / 1000) + 4 * 86400 }
  },
  999002: {
    id: 999002,
    idMal: 59102,
    title: {
      romaji: 'Suzume no Tojimari',
      english: 'Suzume',
      native: 'すずめの戸締まり',
      userPreferred: 'Suzume no Tojimari'
    },
    format: 'MOVIE',
    episodes: 1,
    status: 'FINISHED',
    seasonYear: 2022,
    averageScore: 84,
    isAdult: false,
    genres: ['Adventure', 'Fantasy'],
    coverImage: {
      large: svgArt(300, 440, '#264b6e', '#3f7ea3', '#1c2b3d', 'Suzume'),
      medium: svgArt(180, 260, '#264b6e', '#3f7ea3', '#1c2b3d', 'Suzume'),
      color: '#3f7ea3'
    },
    bannerImage: svgArt(1280, 360, '#1f4161', '#387294', '#182433'),
    nextAiringEpisode: null
  },
  999003: {
    id: 999003,
    idMal: 59103,
    title: {
      romaji: 'Witch Hat Atelier',
      english: 'Witch Hat Atelier',
      native: 'とんがり帽子のアトリエ',
      userPreferred: 'Witch Hat Atelier'
    },
    format: 'TV',
    episodes: 12,
    status: 'NOT_YET_RELEASED',
    seasonYear: 2027,
    averageScore: null,
    isAdult: false,
    genres: ['Adventure', 'Fantasy'],
    coverImage: {
      large: svgArt(300, 440, '#4e3f27', '#80693d', '#241f18', 'Atelier'),
      medium: svgArt(180, 260, '#4e3f27', '#80693d', '#241f18', 'Atelier'),
      color: '#80693d'
    },
    bannerImage: svgArt(1280, 360, '#433520', '#705a33', '#201b14'),
    nextAiringEpisode: null
  },
  999004: {
    id: 999004,
    idMal: 59104,
    title: {
      romaji: 'Kusuriya no Hitorigoto',
      english: 'The Apothecary Diaries',
      native: '薬屋のひとりごと',
      userPreferred: 'Kusuriya no Hitorigoto'
    },
    format: 'TV',
    episodes: 24,
    status: 'FINISHED',
    seasonYear: 2023,
    averageScore: 88,
    isAdult: false,
    genres: ['Drama', 'Mystery'],
    coverImage: {
      large: svgArt(300, 440, '#2b5446', '#457c66', '#192a24', 'Apothecary'),
      medium: svgArt(180, 260, '#2b5446', '#457c66', '#192a24', 'Apothecary'),
      color: '#457c66'
    },
    bannerImage: svgArt(1280, 360, '#224539', '#3a6c58', '#15221d'),
    nextAiringEpisode: null
  },
  999005: {
    id: 999005,
    idMal: 59105,
    title: {
      romaji: 'Dungeon Meshi',
      english: 'Delicious in Dungeon',
      native: 'ダンジョン飯',
      userPreferred: 'Dungeon Meshi'
    },
    format: 'TV',
    episodes: 24,
    status: 'FINISHED',
    seasonYear: 2024,
    averageScore: 86,
    isAdult: false,
    genres: ['Adventure', 'Comedy', 'Fantasy'],
    coverImage: {
      large: svgArt(300, 440, '#5e4028', '#8a5d3b', '#2b1e16', 'Dungeon'),
      medium: svgArt(180, 260, '#5e4028', '#8a5d3b', '#2b1e16', 'Dungeon'),
      color: '#8a5d3b'
    },
    bannerImage: svgArt(1280, 360, '#4f3520', '#785032', '#231812'),
    nextAiringEpisode: null
  },
  999006: {
    id: 999006,
    idMal: 59106,
    title: {
      romaji: 'Dandadan',
      english: 'DAN DA DAN',
      native: 'ダンダダン',
      userPreferred: 'Dandadan'
    },
    format: 'TV',
    episodes: 12,
    status: 'FINISHED',
    seasonYear: 2024,
    averageScore: 85,
    isAdult: false,
    genres: ['Action', 'Comedy', 'Sci-Fi'],
    coverImage: {
      large: svgArt(300, 440, '#57285c', '#823b87', '#25152a', 'Dandadan'),
      medium: svgArt(180, 260, '#57285c', '#823b87', '#25152a', 'Dandadan'),
      color: '#823b87'
    },
    bannerImage: svgArt(1280, 360, '#47204c', '#6e3173', '#1f1224'),
    nextAiringEpisode: null
  },
  999007: {
    id: 999007,
    idMal: 59107,
    title: {
      romaji: 'Orb: Chikyuu no Undou ni Tsuite',
      english: 'Orb: On the Movements of the Earth',
      native: 'チ。―地球の運動について―',
      userPreferred: 'Orb: Chikyuu no Undou ni Tsuite'
    },
    format: 'TV',
    episodes: 25,
    status: 'FINISHED',
    seasonYear: 2024,
    averageScore: 87,
    isAdult: false,
    genres: ['Drama', 'Historical'],
    coverImage: {
      large: svgArt(300, 440, '#2a3458', '#46568a', '#181d30', 'Orb'),
      medium: svgArt(180, 260, '#2a3458', '#46568a', '#181d30', 'Orb'),
      color: '#46568a'
    },
    bannerImage: svgArt(1280, 360, '#212947', '#3b4975', '#141828'),
    nextAiringEpisode: null
  },
  999008: {
    id: 999008,
    idMal: 59108,
    title: {
      romaji: 'Midnight Sample (18+ Demo)',
      english: 'Midnight Sample (18+ Demo)',
      native: 'サンプル',
      userPreferred: 'Midnight Sample (18+ Demo)'
    },
    format: 'OVA',
    episodes: 2,
    status: 'FINISHED',
    seasonYear: 2025,
    averageScore: 72,
    isAdult: true,
    genres: ['Hentai'],
    coverImage: {
      large: svgArt(300, 440, '#5a1e2e', '#8b2f47', '#261018', '18+ Demo'),
      medium: svgArt(180, 260, '#5a1e2e', '#8b2f47', '#261018', '18+ Demo'),
      color: '#8b2f47'
    },
    bannerImage: svgArt(1280, 360, '#4a1825', '#78283d', '#200e14'),
    nextAiringEpisode: null
  }
}

export const BROWSE_LIST = Object.values(FIXTURE_MEDIA)

/** Build a served `RankResponse` row (`rankedModal.js` `modalRowOf` input). */
export function makeServedRow (overrides = {}) {
  const idx = overrides._n || 1
  const hash = overrides.hash !== undefined ? overrides.hash : HASH(idx)
  const title = overrides.title || `[SubsPlease] Sousou no Frieren - 01 (1080p) [A1B2C3D4].mkv`
  const groupName = overrides.groupName ?? 'SubsPlease'
  return {
    key: overrides.key || `row-${idx}-${hash || 'noh'}`,
    title,
    hash,
    kind: overrides.kind || 'torrent',
    link: overrides.link !== undefined ? overrides.link : `https://nyaa.si/download/${1800000 + idx}.torrent`,
    pageUrl: overrides.pageUrl !== undefined ? overrides.pageUrl : `https://nyaa.si/view/${1800000 + idx}`,
    toshoUrl: overrides.toshoUrl ?? '',
    host: overrides.host ?? 'nyaa.si',
    size: overrides.size !== undefined ? overrides.size : 1_450_000_000,
    sizeIsPerFile: overrides.sizeIsPerFile === true,
    episodesCovered: overrides.episodesCovered ?? 1,
    seeders: overrides.seeders !== undefined ? overrides.seeders : 148,
    downloads: overrides.downloads !== undefined ? overrides.downloads : 12_480,
    uploaded: overrides.uploaded || DAYS_AGO(3),
    group: groupName,
    groupName,
    displayName: overrides.displayName || 'Sousou no Frieren - 01',
    cardType: overrides.cardType || 'default',
    ladderSection: overrides.ladderSection || 'ripper',
    seadex: overrides.seadex === true,
    seadexBest: overrides.seadexBest === true,
    trusted: overrides.trusted === true,
    trustedBy: overrides.trustedBy || null,
    mirrorCount: overrides.mirrorCount !== undefined ? overrides.mirrorCount : 3,
    mirrors: overrides.mirrors || [],
    privateTracker: overrides.privateTracker || null,
    trackerHosts: overrides.trackerHosts || null,
    nzb: overrides.nzb || null,
    possibleReason: overrides.possibleReason || null,
    stale: overrides.stale === true,
    lastSeenAt: overrides.lastSeenAt || null,
    uncertainties: overrides.uncertainties || [],
    language: overrides.language || null,
    dangerousFiles: overrides.dangerousFiles || null,
    labels: overrides.labels || [],
    terms: overrides.terms || [
      { text: '1080p', cls: '' },
      { text: 'AVC', cls: '' },
      { text: 'AAC', cls: '' }
    ],
    packSize: overrides.packSize || null,
    showSeeders: overrides.showSeeders !== false
  }
}

export const RICH_RANK_RESPONSE = (() => {
  const recommended = [
    makeServedRow({
      _n: 101,
      title: '[MTBB] Sousou no Frieren (01-28) [BD 1080p HEVC 10-bit FLAC][Dual Audio]',
      displayName: 'Sousou no Frieren (01-28)',
      groupName: 'MTBB',
      seadex: true,
      seadexBest: true,
      ladderSection: 'seadex',
      size: 38_400_000_000,
      episodesCovered: 28,
      packSize: { bytes: 1_371_428_571, estimate: false },
      seeders: 214,
      downloads: 8_910,
      uploaded: DAYS_AGO(180),
      mirrorCount: 4,
      labels: [
        { text: 'Curated Best', cls: 'seadex-badge seadex-badge-best' },
        { text: 'Blu-ray', cls: 'chip-neutral' },
        { text: 'Fansub', cls: 'chip-neutral' }
      ],
      terms: [
        { text: '1080p', cls: '' },
        { text: 'HEVC', cls: '' },
        { text: '10-bit', cls: '' },
        { text: 'FLAC', cls: '' },
        { text: 'Dual Audio', cls: '' }
      ]
    }),
    makeServedRow({
      _n: 102,
      title: '[SubsPlease] Sousou no Frieren - 01 (1080p) [D0EE360D].mkv',
      displayName: 'Sousou no Frieren - 01',
      groupName: 'SubsPlease',
      cardType: 'best',
      trusted: true,
      trustedBy: 'group',
      ladderSection: 'ripper',
      size: 1_410_000_000,
      seeders: 342,
      downloads: 44_120,
      uploaded: DAYS_AGO(2),
      mirrorCount: 3,
      labels: [{ text: 'Best', cls: 'chip-good' }],
      terms: [
        { text: '1080p', cls: '' },
        { text: 'AVC', cls: '' },
        { text: 'AAC', cls: '' }
      ]
    }),
    makeServedRow({
      _n: 103,
      title: '[Vodes] Sousou no Frieren - 01 [BD 1080p HEVC 10-bit Opus][Dual Audio]',
      displayName: 'Sousou no Frieren - 01',
      groupName: 'Vodes',
      seadex: true,
      ladderSection: 'seadex',
      size: 890_000_000,
      seeders: 88,
      downloads: 3_420,
      uploaded: DAYS_AGO(45),
      mirrorCount: 2,
      labels: [
        { text: 'Curated Alt', cls: 'seadex-badge' },
        { text: 'Blu-ray', cls: 'chip-neutral' }
      ],
      terms: [
        { text: '1080p', cls: '' },
        { text: 'HEVC', cls: '' },
        { text: 'Opus', cls: '' },
        { text: 'Dual Audio', cls: '' }
      ]
    }),
    makeServedRow({
      _n: 104,
      title: '[Erai-raws] Sousou no Frieren - 01 [1080p CR WEB-DL AVC AAC][MultiSub].mkv',
      displayName: 'Sousou no Frieren - 01',
      groupName: 'Erai-raws',
      trusted: true,
      trustedBy: 'uploader',
      size: 1_920_000_000,
      seeders: 64,
      downloads: 18_300,
      uploaded: DAYS_AGO(14),
      mirrorCount: 0,
      labels: [{ text: 'Too big to auto-download', cls: 'chip-warn' }],
      terms: [
        { text: '1080p', cls: '' },
        { text: 'WEB-DL', cls: '' },
        { text: 'AVC', cls: '' },
        { text: 'MultiSub', cls: '' }
      ]
    }),
    makeServedRow({
      _n: 105,
      title: '[Judas] Sousou no Frieren (01-28) [1080p HEVC x265 10bit][Eng-Sub] (Batch)',
      displayName: 'Sousou no Frieren (01-28)',
      groupName: 'Judas',
      size: 11_200_000_000,
      episodesCovered: 28,
      packSize: { bytes: 400_000_000, estimate: true },
      seeders: 7,
      downloads: 29_100,
      uploaded: DAYS_AGO(90),
      mirrorCount: 1,
      labels: [{ text: 're-encode', cls: 'chip-warn' }],
      terms: [
        { text: '1080p', cls: '' },
        { text: 'HEVC', cls: '' },
        { text: '10-bit', cls: '' }
      ]
    }),
    makeServedRow({
      _n: 106,
      title: '[SuspiciousPacker] Sousou no Frieren - 01 [1080p].mkv',
      displayName: 'Sousou no Frieren - 01',
      groupName: 'SuspiciousPacker',
      size: 720_000_000,
      seeders: 4,
      downloads: 82,
      uploaded: HOURS_AGO(18),
      mirrorCount: 0,
      dangerousFiles: ['CodecInstaller.exe', 'ReadMe.scr'],
      labels: [],
      terms: [{ text: '1080p', cls: '' }, { text: 'HEVC', cls: '' }]
    })
  ]

  const unmeasured = [
    makeServedRow({
      _n: 107,
      title: '[NewGroup] Sousou no Frieren - 01 [1080p WEB-DL HEVC AAC].mkv',
      displayName: 'Sousou no Frieren - 01',
      groupName: 'NewGroup',
      size: 1_120_000_000,
      seeders: null,
      downloads: null,
      uploaded: HOURS_AGO(2),
      mirrorCount: 2,
      verifiedUnmeasured: true,
      showSeeders: false,
      terms: [{ text: '1080p', cls: '' }, { text: 'WEB-DL', cls: '' }, { text: 'HEVC', cls: '' }]
    })
  ]

  const usenet = [
    makeServedRow({
      _n: 201,
      kind: 'nzb',
      hash: '',
      link: '',
      pageUrl: 'https://animetosho.org/view/sousou-no-frieren-01.n1800201',
      host: 'animetosho.org',
      title: '[SubsPlease] Sousou no Frieren - 01 (1080p) [D0EE360D].mkv',
      displayName: 'Sousou no Frieren - 01',
      groupName: 'SubsPlease',
      nzb: { indexer: 'animetosho', id: '1800201' },
      size: 1_410_000_000,
      seeders: null,
      mirrorCount: 0,
      uploaded: DAYS_AGO(2),
      terms: [{ text: '1080p', cls: '' }, { text: 'AVC', cls: '' }, { text: 'AAC', cls: '' }]
    }),
    makeServedRow({
      _n: 202,
      kind: 'nzb',
      hash: '',
      link: '',
      pageUrl: '',
      host: '',
      title: '[MTBB] Sousou no Frieren - 01 [BD 1080p HEVC FLAC].mkv',
      displayName: 'Sousou no Frieren - 01',
      groupName: 'MTBB',
      nzb: { indexer: 'nzbgeek', id: '9928341' },
      size: 1_390_000_000,
      seeders: null,
      mirrorCount: 0,
      uploaded: DAYS_AGO(30),
      terms: [{ text: '1080p', cls: '' }, { text: 'Blu-ray', cls: '' }, { text: 'FLAC', cls: '' }]
    })
  ]

  const priv = [
    makeServedRow({
      _n: 301,
      hash: '',
      link: '',
      pageUrl: 'https://animebytes.tv/torrents.php?id=99102',
      host: 'animebytes.tv',
      trackerHosts: ['animebytes.tv'],
      title: '[Kaleido-subs] Sousou no Frieren (01-28) [BD 1080p HEVC FLAC]',
      displayName: 'Sousou no Frieren (01-28)',
      groupName: 'Kaleido-subs',
      privateTracker: 'animebytes.tv',
      size: 42_100_000_000,
      episodesCovered: 28,
      packSize: { bytes: 1_503_571_428, estimate: false },
      seeders: null,
      mirrorCount: 0,
      uploaded: DAYS_AGO(120),
      labels: [{ text: 'AnimeBytes', cls: 'chip-neutral' }],
      terms: [{ text: '1080p', cls: '' }, { text: 'HEVC', cls: '' }, { text: 'FLAC', cls: '' }]
    })
  ]

  const foreign = [
    makeServedRow({
      _n: 401,
      title: '[PuyaSubs!] Sousou no Frieren - 01 [1080p][ESP-SUB].mkv',
      displayName: 'Sousou no Frieren - 01',
      groupName: 'PuyaSubs!',
      size: 1_320_000_000,
      seeders: 42,
      downloads: 3_110,
      uploaded: DAYS_AGO(15),
      mirrorCount: 1,
      language: { foreign: true, label: 'Spanish' },
      terms: [{ text: '1080p', cls: '' }, { text: 'AVC', cls: '' }]
    }),
    makeServedRow({
      _n: 402,
      title: '[Anime-Loads] Frieren - 01 [1080p GerSub].mkv',
      displayName: 'Frieren - 01',
      groupName: 'Anime-Loads',
      size: 1_240_000_000,
      seeders: 16,
      downloads: 890,
      uploaded: DAYS_AGO(20),
      mirrorCount: 0,
      language: { foreign: true, label: 'German' },
      terms: [{ text: '1080p', cls: '' }, { text: 'HEVC', cls: '' }]
    })
  ]

  const possible = [
    makeServedRow({
      _n: 501,
      title: '[Erai-raws] Sousou no Frieren - 18 [1080p CR WEB-DL].mkv',
      displayName: 'Sousou no Frieren - 18',
      groupName: 'Erai-raws',
      size: 1_380_000_000,
      seeders: 38,
      downloads: 9_120,
      uploaded: DAYS_AGO(10),
      mirrorCount: 2,
      possibleReason: 'wrong_episode',
      terms: [{ text: '1080p', cls: '' }, { text: 'WEB-DL', cls: '' }]
    }),
    makeServedRow({
      _n: 502,
      title: '[EMBER] Frieren Beyond Journeys End S01E01 1080p.mkv',
      displayName: 'Frieren Beyond Journeys End S01E01',
      groupName: 'EMBER',
      size: 620_000_000,
      seeders: 8,
      downloads: 4_520,
      uploaded: DAYS_AGO(60),
      mirrorCount: 0,
      possibleReason: 'title_mismatch',
      terms: [{ text: '1080p', cls: '' }, { text: 'HEVC', cls: '' }]
    }),
    makeServedRow({
      _n: 503,
      title: '[OldRip] Sousou no Frieren - 01 [1080p].mkv',
      displayName: 'Sousou no Frieren - 01',
      groupName: 'OldRip',
      size: 1_050_000_000,
      seeders: 12,
      downloads: 610,
      uploaded: DAYS_AGO(140),
      mirrorCount: 1,
      possibleReason: 'stale',
      stale: true,
      lastSeenAt: '2026-03-12T10:00:00Z',
      terms: [{ text: '1080p', cls: '' }, { text: 'AVC', cls: '' }]
    })
  ]

  const dead = [
    makeServedRow({
      _n: 601,
      title: '[DeadSub] Sousou no Frieren - 01 [1080p HEVC].mkv',
      displayName: 'Sousou no Frieren - 01',
      groupName: 'DeadSub',
      size: 980_000_000,
      seeders: 0,
      downloads: 412,
      uploaded: DAYS_AGO(240),
      mirrorCount: 0,
      terms: [{ text: '1080p', cls: '' }, { text: 'HEVC', cls: '' }]
    }),
    makeServedRow({
      _n: 602,
      title: '[TinyRip] Sousou no Frieren - 01 [720p HEVC].mkv',
      displayName: 'Sousou no Frieren - 01',
      groupName: 'TinyRip',
      size: 310_000_000,
      seeders: 0,
      downloads: 109,
      uploaded: DAYS_AGO(310),
      mirrorCount: 2,
      terms: [{ text: '720p', cls: '' }, { text: 'HEVC', cls: '' }]
    })
  ]

  const raw = [...recommended, ...unmeasured, ...usenet, ...foreign, ...possible, ...dead]

  return {
    sections: {
      recommended,
      unmeasured,
      usenet,
      private: priv,
      foreign,
      possible,
      dead,
      raw
    },
    hiddenRevisions: 3,
    resolution: { wanted: 1080, matched: 6, relaxed: false }
  }
})()

export const RECENT_EVENTS = {
  events: [
    { anilistId: 999001, episode: 8, at: HOURS_AGO(0.3), release: { name: '[SubsPlease] Kyouran Reijou Nia Liston - 08 (1080p).mkv', size: 984_000_000, nyaaTrusted: true } },
    { anilistId: 154587, episode: 28, at: HOURS_AGO(1.5), release: { name: '[MTBB] Sousou no Frieren - 28 [BD 1080p HEVC FLAC].mkv', size: 1_510_000_000, nyaaTrusted: true } },
    { anilistId: 999004, episode: 24, at: HOURS_AGO(3), release: { name: '[Erai-raws] Kusuriya no Hitorigoto - 24 [1080p][MultiSub].mkv', size: 1_340_000_000, nyaaTrusted: true } },
    { anilistId: 999005, episode: 12, at: HOURS_AGO(5), release: { name: '[SubsPlease] Dungeon Meshi - 12 (1080p).mkv', size: 1_210_000_000, nyaaTrusted: true } },
    { anilistId: 999006, episode: 7, at: HOURS_AGO(9), release: { name: '[Vodes] Dandadan - 07 [1080p HEVC].mkv', size: 780_000_000, nyaaTrusted: false } },
    { anilistId: 999007, episode: 19, at: HOURS_AGO(14), release: { name: '[SubsPlease] Orb - 19 (1080p).mkv', size: 1_190_000_000, nyaaTrusted: true } },
    { anilistId: 999002, episode: 1, at: DAYS_AGO(1), release: { name: '[MTBB] Suzume no Tojimari [BD 1080p HEVC FLAC].mkv', size: 6_420_000_000, nyaaTrusted: true } },
    { anilistId: 999001, episode: 7, at: DAYS_AGO(7), release: { name: '[SubsPlease] Kyouran Reijou Nia Liston - 07 (1080p).mkv', size: 960_000_000, nyaaTrusted: true } }
  ]
}

export const SCOREBOARD_DATA = {
  totals: {
    shows: 14_820,
    corrected: { good: 184_210, poor: 5_240 }
  },
  malTop: {
    byRank: {
      'ranks 1-1,000': { deliveredShare: 0.974 }
    }
  },
  updatedAt: HOURS_AGO(0.2)
}

export const MIRRORS_RESPONSES = {
  ok: {
    mirrors: [
      { host: 'Gofile', label: 'Gofile', url: 'https://gofile.io/d/example123' },
      { host: 'KrakenFiles', label: 'KrakenFiles', url: 'https://krakenfiles.com/view/example123' },
      { host: 'Pixeldrain', label: 'Pixeldrain', url: 'https://pixeldrain.com/u/example123' }
    ],
    viewPage: { url: 'https://animetosho.org/view/sousou-no-frieren-01.n1800102' }
  },
  empty: {
    mirrors: [],
    viewPage: { url: 'https://animetosho.org/view/sousou-no-frieren-01.n1800102' }
  }
}

export const SCENES = [
  {
    group: 'Landing & Browse',
    id: 'landing-populated',
    label: 'Landing (Populated)',
    desc: 'Hero search + AniList URL/#id parsing, live coverage line, Recently indexed, Browse anime poster shelves, and Shiru footer plug.',
    kind: 'app',
    hash: '#/'
  },
  {
    group: 'Landing & Browse',
    id: 'landing-offline',
    label: 'Landing (Offline / Empty)',
    desc: 'Graceful fallback when latest.json, scoreboard.json, and browse shelves fail to load.',
    kind: 'app',
    hash: '#/'
  },
  {
    group: 'Release Lists & Tabs',
    id: 'rich-show',
    label: 'Full Show (All 7 Tabs)',
    desc: 'Every tab populated: Recommended (Curated above Best match, pack estimates, Mirrors button, danger banner, unmeasured, hidden revisions), Usenet, Private, Other language, Possibly inaccurate, Unseeded, and All releases.',
    kind: 'app',
    hash: '#/154587/1'
  },
  {
    group: 'Release Lists & Tabs',
    id: 'relaxed-res',
    label: 'Relaxed Quality Note',
    desc: 'Few releases at 1080p so lower qualities follow, showing the one-line relaxed-resolution notice.',
    kind: 'app',
    hash: '#/154587/2'
  },
  {
    group: 'Release Lists & Tabs',
    id: 'airing-default',
    label: 'Airing Show (Latest Ep)',
    desc: 'RELEASING show defaulting to latest aired Ep 8. Step to Ep 9 for unaired state or Ep 10 for early-release banner.',
    kind: 'app',
    hash: '#/999001'
  },
  {
    group: 'Release Lists & Tabs',
    id: 'unaired-episode',
    label: 'Unaired Episode',
    desc: 'Stepped past latest aired episode with direct jump back to Episode 8.',
    kind: 'app',
    hash: '#/999001/9'
  },
  {
    group: 'Release Lists & Tabs',
    id: 'unaired-early',
    label: 'Early Release on Unaired',
    desc: 'Early release indexed before official air date, with honest warning banner above rows.',
    kind: 'app',
    hash: '#/999001/10'
  },
  {
    group: 'Release Lists & Tabs',
    id: 'upcoming-show',
    label: 'Upcoming Show',
    desc: 'NOT_YET_RELEASED show before Episode 1 has aired.',
    kind: 'app',
    hash: '#/999003/1'
  },
  {
    group: 'Release Lists & Tabs',
    id: 'movie-single',
    label: 'Single-Entry Movie',
    desc: 'Movie format: episode stepper and episode grid hidden; streamlined toolbar.',
    kind: 'app',
    hash: '#/999002/1'
  },
  {
    group: 'Empty & Auto-Fallback',
    id: 'auto-foreign',
    label: 'Auto-Fallback (Other Lang)',
    desc: 'Recommended is empty and only Other language has rows — lands directly on Other language with autoTabNotice.',
    kind: 'app',
    hash: '#/154587/3'
  },
  {
    group: 'Empty & Auto-Fallback',
    id: 'auto-possible',
    label: 'Auto-Fallback (Possible)',
    desc: 'Recommended is empty and only Possibly inaccurate has rows — single merged list-note without duplicates.',
    kind: 'app',
    hash: '#/154587/4'
  },
  {
    group: 'Empty & Auto-Fallback',
    id: 'empty-multi-tabs',
    label: 'Empty Rec (Multi Tabs)',
    desc: 'Recommended is empty while Usenet, Private, and Possibly inaccurate all exist — direct jump buttons (capitalized Usenet).',
    kind: 'app',
    hash: '#/154587/5'
  },
  {
    group: 'Empty & Auto-Fallback',
    id: 'no-releases',
    label: 'No Releases Found',
    desc: 'Zero verified downloads indexed for this episode yet.',
    kind: 'app',
    hash: '#/154587/6'
  },
  {
    group: 'Loading & Errors',
    id: 'loading-skeleton',
    label: 'Loading Skeleton',
    desc: 'Initial loading skeleton for show header and release rows.',
    kind: 'app',
    hash: '#/154587/7'
  },
  {
    group: 'Loading & Errors',
    id: 'still-looking',
    label: 'Still Looking (Queue)',
    desc: 'Index queue placement banner while server is actively indexing this episode.',
    kind: 'app',
    hash: '#/154587/8'
  },
  {
    group: 'Loading & Errors',
    id: 'index-outage',
    label: 'Index Unavailable',
    desc: 'Server refused / outage state with standalone copy and Try again.',
    kind: 'app',
    hash: '#/154587/9'
  },
  {
    group: 'Loading & Errors',
    id: 'show-not-found',
    label: 'Show Not Found (404)',
    desc: 'AniList 404 state with Browse anime recovery button.',
    kind: 'app',
    hash: '#/404404/1'
  },
  {
    group: 'Loading & Errors',
    id: 'network-error',
    label: 'Network / AniList Error',
    desc: 'Connection failure state with Try again button.',
    kind: 'app',
    hash: '#/500500/1'
  },
  {
    group: 'Loading & Errors',
    id: 'adult-gate',
    label: 'Adult Warning (18+)',
    desc: 'First-time 18+ confirmation gate shown before revealing an adult title or its releases.',
    kind: 'app',
    hash: '#/999008/1'
  },
  {
    group: 'API & RSS',
    id: 'api-reference',
    label: 'API Reference (OpenAPI)',
    desc: 'Dynamically parsed OpenAPI 3.1.0 reference with tag filters, resolved schemas, curl/JS snippets, and interactive Try-it.',
    kind: 'app',
    hash: '#/api'
  },
  {
    group: 'API & RSS',
    id: 'api-rss-guide',
    label: 'RSS & *arr Integration',
    desc: 'Interactive Torznab/RSS URL builder and setup guides for Sonarr, Radarr, Prowlarr, and qBittorrent.',
    kind: 'app',
    hash: '#/api/rss'
  },
  {
    group: 'Component Galleries',
    id: 'gallery-rows',
    label: 'Release Rows & Chips',
    desc: 'Every ReleaseCard variant, badge, seeder tier, Mirrors button, pack estimate, and warning stacked together.',
    kind: 'gallery'
  },
  {
    group: 'Component Galleries',
    id: 'gallery-overlays',
    label: 'Mirrors Modal & Menus',
    desc: 'Interactive triggers for all 5 MirrorsModal states (Found, Loading, Empty, Removed, Failed) and every ContextMenu variant.',
    kind: 'gallery'
  }
]
