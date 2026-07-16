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
  trustedOnly: true,
  allowRemake: false,
  resolution: '1080',
  pollIntervalSec: 300,
  quietHours: null,
  autoGrab: false,
  /** How many missing aired episodes to queue per show per sweep (1 = progress+1 only). */
  backfillMax: 1,
  skimRss: true,
  /** Continue Watching: recent (on-disk then last watch) | behind | title | watched */
  catchUpSort: 'recent',
  /** Optional AutoGrab download folder; falls back to settings.torrentPathNew */
  downloadPath: '',
  /** Queue Shiru notifications when a grab becomes ready */
  grabNotify: true,
  perShow: {}
}
