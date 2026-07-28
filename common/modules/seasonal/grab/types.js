/**
 * @typedef {Object} GrabTarget
 * @property {number} anilistId
 * @property {number} [idMal]
 * @property {string[]} titles
 * @property {string[]} searchQueries
 * @property {number} progress
 * @property {number} nextEpisode
 * @property {number} latestAired
 * @property {number} behind
 * @property {string} [preferredGroup]
 * @property {boolean} enabled
 * @property {string} [resolution]
 * @property {string} [cover]
 * @property {string} [displayTitle]
 * @property {number} [absoluteEpisode]
 * @property {number} [absoluteEpisodePrior]
 * @property {number} [seasonHint]
 * @property {'seasonal' | 'absolute' | 'offset'} [episodeNumbering]
 * @property {number} [episodeOffset]
 * @property {number} [anidbAid]
 * @property {number} [anidbEid]
 * @property {boolean} [mediaIsAdult]
 * @property {string[]} [mediaGenres]
 */

/**
 * @typedef {'wrong_group'|'blacklisted_group'|'not_trusted'|'remake'|'wrong_resolution'|'wrong_episode'|'duplicate'|'disabled'|'quiet_hours'|'no_result'|'no_match'|'parse_failed'|'already_local'|'enqueue_failed'|'adult_blocked'|'missing_anidb_eid'} SkipReason
 */

/**
 * @typedef {Object} GrabEvent
 * @property {number} [anilistId]
 * @property {number} [episode]
 * @property {'matched'|'queued'|'downloading'|'ready'|'skipped'|'failed'|'candidate'|'queued_nzb'} status
 * @property {SkipReason} [reason]
 * @property {string} [group]
 * @property {string} [hash]
 * @property {string} [title]
 * @property {string} [link]
 * @property {string} [displayTitle]
 * @property {string} [cover]
 * @property {number} updatedAt
 * @property {{ message?: string, cause?: string, hash?: string, magnetPreview?: string, waitedMs?: number, error?: string }} [detail]
 */

/**
 * @typedef {Object} NyaaItem
 * @property {string} title
 * @property {string} link
 * @property {string} guid
 * @property {string} pubDate
 * @property {number} seeders
 * @property {boolean} trusted
 * @property {boolean} remake
 * @property {string} infoHash
 * @property {string} [size]
 * @property {'torrent' | 'nzb'} [kind]
 * @property {string} [nzbUrl]
 * @property {boolean} [seadex]
 * @property {boolean} [seadexBest]
 * @property {string} [host]
 * @property {string} [releaseGroup]
 */

/**
 * @typedef {Object} ParsedRelease
 * @property {string} animeTitle
 * @property {string|number} episodeNumber
 * @property {string} releaseGroup
 * @property {string} videoResolution
 * @property {string} releaseVersion
 * @property {string|number} animeSeason
 * @property {string} animeYear
 * @property {any} raw
 */

export {}
