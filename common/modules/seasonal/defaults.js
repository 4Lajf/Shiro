/** @typedef {import('./types.js').SeasonalSettings} SeasonalSettings */

/** @type {SeasonalSettings} */
export const DEFAULT_SEASONAL = {
  enabled: false,
  homeMode: 'seasonal',
  scheduleView: 'week',
  listStatuses: ['CURRENT', 'REPEATING'],
  groups: ['SubsPlease', 'Erai-raws', 'ASW', 'New-raws'],
  /** Fansub groups AutoGrab never accepts (unless a per-show preferredGroup overrides). */
  blacklistGroups: [],
  /** Sort trusted Nyaa uploads ahead of untrusted (search + AutoGrab preference). Not a hard filter. */
  trustedFirst: true,
  /**
   * When false (default), AutoGrab only enqueues Nyaa-trusted torrents.
   * Per-show `allowUntrusted` can override. Manual torrent search is unaffected.
   */
  allowUntrustedDownloads: false,
  /** Accept Nyaa remake-flagged torrents (often re-encodes / lossy). */
  allowRemake: true,
  /** Per-host cascade timeout (ms) for torrent search / AutoGrab. */
  hostTimeoutMs: 5000,
  resolution: '1080',
  /**
   * Editable torrent sort engine (simple reorder or advanced weights).
   * @type {import('./types.js').SortEngineSettings}
   */
  sortEngine: {
    mode: 'simple',
    simpleOrder: ['alive', 'seadex', 'trusted', 'group', 'codec', 'audio'],
    preferredCodecs: ['av1', 'hevc', 'avc', 'mpeg'],
    weights: {
      seadexBest: 200,
      seadex: 120,
      trusted: 60,
      groupHit: 80,
      groupMiss: 0,
      codec: 40,
      resolution: 320,
      source: 20,
      disc: 32,
      web: 16,
      audio: 15,
      seeders: 12,
      deadPenalty: -150
    }
  },
  pollIntervalSec: 300,
  quietHours: null,
  autoGrab: true,
  /** How many missing aired episodes to queue per show per sweep (1 = progress+1 only). */
  backfillMax: 1,
  /** Continue Watching: recent (on-disk then last watch) | behind | title | watched */
  catchUpSort: 'recent',
  /** Optional AutoGrab download folder; falls back to settings.torrentPathNew */
  downloadPath: '',
  /** Queue Shiru notifications when a grab becomes ready */
  grabNotify: true,
  /**
   * Usenet / NZB archives (optional). When enabled, Newznab peers compete with torrents.
   * @type {{
   *   enabled: boolean,
   *   preferDelivery: 'auto' | 'torrent' | 'usenet',
   *   client: 'sabnzbd' | 'nzbget',
   *   clientUrl: string,
   *   clientApiKey: string,
   *   clientUsername?: string,
   *   category: string,
   *   amenzbApiKey: string,
   *   aninzb: boolean
   * }}
   */
  usenet: {
    enabled: false,
    preferDelivery: 'auto',
    client: 'sabnzbd',
    clientUrl: 'http://127.0.0.1:8080',
    clientApiKey: '',
    clientUsername: '',
    category: '',
    amenzbApiKey: '',
    aninzb: true
  },
  perShow: {}
}
