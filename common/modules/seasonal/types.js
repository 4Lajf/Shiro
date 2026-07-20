/**
 * @typedef {Object} SeasonalSettings
 * @property {boolean} enabled
 * @property {'seasonal' | 'stock'} homeMode
 * @property {'week' | 'stock'} scheduleView
 * @property {Array<'CURRENT' | 'REPEATING' | 'PLANNING'>} listStatuses
 * @property {string[]} groups
 * @property {string[]} [blacklistGroups]
 * @property {boolean} trustedOnly
 * @property {boolean} allowRemake
 * @property {'2160' | '1080' | '720' | '540' | '480' | ''} resolution
 * @property {number} pollIntervalSec
 * @property {{ start: string, end: string } | null} quietHours
 * @property {boolean} autoGrab
 * @property {number} [backfillMax]
 * @property {boolean} [skimRss]
 * @property {'recent' | 'behind' | 'title' | 'watched'} [catchUpSort]
 * @property {string} [downloadPath]
 * @property {boolean} [grabNotify]
 * @property {Record<number, {
 *   preferredGroup?: string,
 *   enabled?: boolean,
 *   titleOverrides?: string[],
 *   episodeNumbering?: 'seasonal' | 'absolute' | 'offset',
 *   episodeOffset?: number
 * }>} perShow
 */

/**
 * @typedef {Object} MissedCard
 * @property {import('@/modules/providers/anilist/al.d.ts').Media} media
 * @property {number} progress
 * @property {number} latestAired
 * @property {number} nextEpisode
 * @property {number | null} airsAtMs
 * @property {{ time: Date, episode: string, delayedIndefinitely?: boolean } | null} [airingAtInfo]
 * @property {number} behind
 * @property {boolean} [currentlyAiring]
 * @property {number} [lastActivityMs]
 */

/**
 * @typedef {Object} ScheduleEntry
 * @property {string} id
 * @property {import('@/modules/providers/anilist/al.d.ts').Media} media
 * @property {number} episode
 * @property {number} airsAtMs
 * @property {string} weekday
 * @property {string} clock
 * @property {string} title
 * @property {string} cover
 * @property {boolean} onList
 * @property {number} progress
 */

/**
 * @typedef {Object} WeekColumn
 * @property {Date} date
 * @property {string} dayKey
 * @property {string} label
 * @property {string} dateLabel
 * @property {boolean} isToday
 * @property {ScheduleEntry[]} entries
 */

export {}
