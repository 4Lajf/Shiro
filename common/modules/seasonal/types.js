/**
 * @typedef {Object} SeasonalSettings
 * @property {Array<'CURRENT' | 'REPEATING' | 'PLANNING'>} listStatuses
 * @property {string[]} groups
 * @property {'equivalent' | 'ladder'} [groupPriority] How `groups` is read. `equivalent`
 *   (default) keeps the historical meaning: a membership set, order irrelevant, preference
 *   expressed by ranking alone. `ladder` reads the same array top-down as a priority order
 *   and makes it a *gate* for unattended grabs, opening one rung at a time as an episode
 *   ages past `groupLadderStepMins`. In both modes a show's last-played group gates
 *   unattended grabs: no other group is taken while it is absent.
 * @property {number} [groupLadderStepMins] Minutes after an episode airs before the next
 *   ladder rung joins the admissible set. Only read when `groupPriority` is `ladder`.
 * @property {number} [lastGroupWaitMins] Minutes after an episode airs that an automatic download waits for the show's last group
 *   under "Prefer" (`groupPriority` `equivalent`); default 60. Read by the app only (`grabPrefs.js` `lastGroupWait`).
 * @property {string[]} [blacklistGroups]
 * @property {string[]} [trustedGroups] Groups the user trusts by the name in the release (sent to the server, rankPrefs.js); not a
 *   Nyaa account. Trusted is a Nyaa trusted uploader, a release listed on SeaDex (owner 2026-11-06: "SeaDex is trusted") or one of
 *   these groups
 * @property {'allow' | 'last' | 'never'} [untrustedDownloads] Every automatic download, airing or finished show: 'last' (default) takes an untrusted
 *   torrent only after every trusted one, 'allow' ranks it with them, 'never' refuses it (per-show allowUntrusted overrides; `filters.js` untrustedPolicy)
 * @property {boolean} allowRemake
 * @property {'2160' | '1080' | '720' | '540' | '480' | ''} resolution
 * @property {'' | 'tiny' | 'mini' | 'standard' | 'huge'} [autoGrabSize] preferred download size band for unattended grabs
 * @property {{ start: string, end: string } | null} quietHours
 * @property {boolean} autoGrab
 * @property {boolean} [autoGrabOffered] the Seasonal home's one-time offer of automatic downloads was answered
 * @property {'recent' | 'ready' | 'behind' | 'title' | 'watched'} [catchUpSort]
 * @property {string} [downloadPath]
 * @property {boolean} [grabNotify]
 * @property {{
 *   enabled?: boolean,
 *   preferDelivery?: 'auto' | 'torrent' | 'usenet',
 *   client?: 'sabnzbd' | 'nzbget',
 *   clientUrl?: string,
 *   clientApiKey?: string,
 *   clientUsername?: string,
 *   category?: string,
 *   amenzbApiKey?: string
 * }} [usenet]
 * @property {Record<number, {
 *   preferredGroup?: string,
 *   autoGrabGroup?: string,
 *   enabled?: boolean,
 *   allowUntrusted?: boolean,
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
 * @property {number | null} nextEpisode First missing *aired* episode, as the show numbers it, or null when caught up
 * @property {boolean} [isFromZero] whether the show was known to have an episode 0 when the card was made (anime/nextEpisode.js `cardEpisode`)
 * @property {number | null} [upcomingEpisode] Next episode that has not aired yet
 * @property {number | null} airsAtMs
 * @property {{ time: Date | null, episode: string, delayedIndefinitely?: boolean, dueAt?: Date | null } | null} [airingAtInfo]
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
