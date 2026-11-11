/**
 * Why AutoGrab did not get an episode, in the viewer's words.
 *
 * A reason is a code: the server's for an episode it could not deliver (its answer's `failureReason` / `pick.reason`), the app's
 * own for a download that did not start or did not finish. Each maps to a short label and one plain sentence. The poster's mark,
 * the pending list and the toast after a click all read these; nothing else words a failure. What the viewer can do is the
 * popover's buttons (See releases, Fix the search, Retry), so no sentence here gives instructions.
 */
import { privatelyAvailableText } from './privateAvailability.js'

/**
 * @typedef {Object} ReasonInfo
 * @property {string} label Short line (poster mark, toast, pending list)
 * @property {string} summary One plain sentence saying what happened
 */

/** Several codes say the same thing to a viewer: nothing found could be confirmed as this episode. */
const NOT_CONFIRMED = {
  label: 'No release confirmed as this episode',
  summary: 'None of the releases found could be confirmed as this episode, so nothing was downloaded.'
}
// The plain endings when nothing can be downloaded (design accepted 2026-11-10 23:08): the episode is waited for
// (waitingEpisodes.js), so both say so.
const NOT_FOUND = {
  label: 'No release found',
  summary: 'Nobody has uploaded this episode yet. Shiru keeps looking.'
}

/** @type {Record<string, ReasonInfo>} */
const REASONS = {
  // What the server found and why it took none of it.
  wrong_group: {
    label: 'Waiting for your group',
    summary: 'Releases are out, but not yet from the group you follow for this show.'
  },
  blacklisted_group: {
    label: 'Only from a blacklisted group',
    summary: 'The only releases so far are from a group on your blacklist.'
  },
  not_trusted: {
    label: 'Only untrusted releases',
    summary: 'The only releases so far are from uploaders AutoGrab does not trust.'
  },
  // The code is Nyaa's own flag name; the words say what the flag means.
  remake: {
    label: 'Only re-encodes',
    summary: 'The only releases so far are re-encodes of another release, which your settings leave out.'
  },
  wrong_resolution: {
    label: 'Not in your resolution',
    summary: 'Releases are out, but not in the resolution you chose.'
  },
  wrong_season: {
    label: 'Wrong season',
    summary: 'The releases found belong to another season of this show.'
  },
  wrong_sibling: {
    label: 'Related movie or side story',
    summary: 'The releases found are a related movie or side story, not this show.'
  },
  wrong_episode: {
    label: 'Wrong episode number',
    summary: 'The releases found are numbered as other episodes.'
  },
  junk_extra: {
    label: 'Only openings, endings or trailers',
    summary: 'The releases found are openings, endings or trailers, not the episode.'
  },
  raw_disc: {
    label: 'Only full disc images',
    summary: 'The releases found are whole disc images, not playable episodes.'
  },
  derivative_work: {
    label: 'Only fan re-dubs',
    summary: 'The releases found are fan re-dubs or abridged versions, which AutoGrab never downloads.'
  },
  parse_failed: {
    label: 'Release names unreadable',
    summary: 'The group or the episode could not be read from the release names.'
  },
  duplicate: {
    label: 'Already taken',
    summary: 'This episode was already downloaded or queued.'
  },
  no_result: NOT_FOUND,
  missing_anidb_eid: NOT_FOUND,
  no_match: {
    label: 'No matching release',
    summary: 'Releases were found, but none matched this show and episode.'
  },
  foreign_only: {
    label: 'Only non-English or raw',
    summary: 'Every release so far is raw or in another language.'
  },
  no_seeders: {
    label: 'Nobody is sharing it',
    // The release window adds how it arrives (by itself, or an Inbox note with automatic downloads off): this line is read where
    // that is not known.
    summary: 'This episode was uploaded, but nobody who has it is online right now. Shiru keeps looking.'
  },
  verified_delivery_availability_unknown: {
    label: 'Seeders unknown',
    summary: 'The right release was found, but it is not known whether anyone is sharing it, so it was not downloaded.'
  },
  stronger_release_pending: {
    label: 'Waiting on a better release',
    summary: 'A better release could not be checked yet, so a weaker one was not taken.'
  },
  delivery_unproven: NOT_CONFIRMED,
  over_size_band: NOT_CONFIRMED,
  size_band_held: NOT_CONFIRMED,
  size_band_held_unchecked: NOT_CONFIRMED,
  size_band_exhausted: NOT_CONFIRMED,
  unread_delivery_unverified: {
    label: 'Usenet release not confirmed',
    summary: 'The best release is on Usenet and could not be confirmed as this episode.'
  },
  private_tracker_only: {
    label: 'Only on a private tracker',
    summary: 'The only release is on a private tracker, which AutoGrab never downloads from.'
  },
  nyaa_existence_unconfirmed: {
    label: 'Waiting to confirm the release',
    summary: 'The best release could not be confirmed as still listed on Nyaa, so nothing was downloaded yet.'
  },
  nyaa_unavailable: {
    label: 'Nyaa did not answer, retrying next check',
    summary: 'Nyaa did not answer, so nothing was picked from an incomplete list.'
  },
  nyaa_deleted: {
    label: 'Release was deleted on Nyaa',
    summary: 'Nyaa deleted the best release, and a deleted upload is never downloaded.'
  },
  unsafe_torrent: {
    label: 'Unsafe files in release',
    summary: 'The release contains files that could harm your computer, so it was not downloaded.'
  },

  // The app could not ask, or cannot take what the server offers.
  index_unavailable: {
    label: 'Search service unavailable, retrying next check',
    summary: "Shiru's search service could not be reached, so nothing was picked this time."
  },
  index_busy: {
    label: 'Search service busy, retrying next check',
    summary: "Shiru's search service was busy, so nothing was picked this time."
  },
  needs_shiru_source: {
    label: 'Needs the Shiru source',
    summary: 'AutoGrab finds releases through the Shiru source, which is turned off.'
  },
  usenet_unnamed: {
    label: 'Usenet copy not ready, retrying next check',
    summary: 'The pick was a Usenet copy that could not be handed over yet.'
  },
  usenet_not_ready: {
    label: 'Only on Usenet, which is not set up',
    summary: 'The only release is a Usenet copy, and Usenet downloads are not set up here.'
  },
  usenet_key_missing: {
    label: 'Usenet copy needs your key',
    summary: 'The only release is on a Usenet site that needs your own key, and none is set.'
  },
  nzb_failed: {
    label: 'Usenet download failed',
    summary: 'Your Usenet download app could not finish this release. Shiru takes another copy when there is one.'
  },
  adult_blocked: {
    label: 'Adult content is off',
    summary: 'This show is adult content, which your settings hide.'
  },
  disabled: {
    label: 'AutoGrab is off',
    summary: 'AutoGrab is turned off for this show.'
  },
  quiet_hours: {
    label: 'Quiet hours',
    summary: 'Automatic checks are paused during your quiet hours.'
  },
  unauthorized: {
    label: 'Sign in first',
    summary: 'Sign in to your anime list to download episodes.'
  },

  // The download itself.
  already_local: {
    label: 'Already on disk',
    summary: 'This episode is already on disk.'
  },
  enqueue_failed: {
    label: 'Download did not start',
    summary: 'A release was found, but its download did not start.'
  },
  // A download that received nothing for five minutes (statusBridge.js). Owner 2026-11-06: "dead swarm is too technical".
  dead_swarm: {
    label: 'Stuck: no one sharing it',
    summary: 'The download received nothing for 5 minutes, so it was given up.'
  },
  delivery_unverified: {
    label: 'Downloaded file not confirmed',
    summary: 'The download finished, but no file in it could be confirmed as this episode.'
  },
  paused: {
    label: 'Paused',
    summary: 'This download is paused in Downloads.'
  }
}

/** A code with no words of its own (a new server code, an internal one) never shows as a code. */
const UNKNOWN = {
  label: 'Could not get this episode',
  summary: 'AutoGrab could not get this episode.'
}

/** Why a found release did not start downloading (`detail.cause` of `enqueue_failed`, written by enqueue.js). */
/** @type {Record<string, ReasonInfo>} */
const ENQUEUE_CAUSES = {
  missing_candidate: {
    label: 'Nothing to download',
    summary: 'The download was started without a release.'
  },
  missing_torrent_id: {
    label: 'No download link',
    summary: 'The release had no download link.'
  },
  webtorrent_unavailable: {
    label: 'Downloader not ready',
    summary: 'Shiru’s downloader had not started yet.'
  },
  stage_timeout: {
    label: 'Download did not appear',
    summary: 'The download never showed up in Downloads.'
  },
  stage_exception: {
    label: 'Download error',
    summary: 'Adding the download failed.'
  },
  torrent_metadata_identity_failed: {
    label: 'Release could not be checked',
    summary: 'The release’s file list could not be read, so it was not downloaded.'
  },
  usenet_disabled: {
    label: 'Usenet is off',
    summary: 'The best release is on Usenet, and Usenet downloads are turned off.'
  },
  usenet_key_missing: {
    label: 'Usenet key needed',
    summary: 'The best release is on a Usenet site you have no key for.'
  },
  nzb_client_error: {
    label: 'Usenet app refused it',
    summary: 'Your Usenet download app did not accept the release.'
  }
}

/** @param {string} [code] @returns {ReasonInfo} */
export function reasonInfo (code) {
  return (code && Object.hasOwn(REASONS, code) && REASONS[code]) || UNKNOWN
}

/** @param {string} [code] @returns {string} */
export function reasonLabel (code) {
  return reasonInfo(code).label
}

/**
 * Every row of the pending-decisions list is an episode AutoGrab took nothing for and has stopped waiting on
 * (pendingDecisions.js), so a label written for a live hold or retry would be false there.
 * @type {Record<string, string>}
 */
const DECISION_TEXT = {
  wrong_group: 'Not released by your groups',
  nyaa_unavailable: 'Search did not answer',
  index_unavailable: 'Search service did not answer',
  index_busy: 'Search service was busy',
  usenet_unnamed: 'Usenet copy was not ready',
  nyaa_existence_unconfirmed: 'Release could not be confirmed',
  delivery_unverified: 'Downloaded file is not confirmed as this episode'
}

/**
 * The line the pending-decisions list shows for a reason.
 * @param {string} [code]
 * @returns {string}
 */
export function decisionReasonText (code) {
  return (code && Object.hasOwn(DECISION_TEXT, code) && DECISION_TEXT[code]) || reasonLabel(code)
}

/** @param {string} [cause] @returns {ReasonInfo} */
export function enqueueCauseInfo (cause) {
  return (cause && Object.hasOwn(ENQUEUE_CAUSES, cause) && ENQUEUE_CAUSES[cause]) || REASONS.enqueue_failed
}

/**
 * The words for a grab record (the poster's mark). `detailMessage` is one more plain line when there is something to name: the
 * groups being waited for (the server's own message), the private tracker, the Usenet site that needs a key; else ''. No other
 * stored message is ever shown: a download error's own text is for the log, not the viewer.
 * @param {import('./types.js').GrabEvent | null | undefined} ev
 * @returns {ReasonInfo & { code?: string, detailMessage?: string }}
 */
export function eventReasonInfo (ev) {
  if (!ev) return { ...UNKNOWN }
  const code = ev.reason || (ev.status === 'failed' ? 'enqueue_failed' : 'unknown')
  const base = code === 'enqueue_failed' ? enqueueCauseInfo(ev.detail?.cause) : reasonInfo(code)
  const stored = ev.detail?.message || ''
  const plain = stored && (ev.detail?.served || ev.detail?.cause === 'usenet_key_missing')
  const detailMessage = plain ? stored : (code === 'private_tracker_only' ? privatelyAvailableText(ev.privatelyAvailable) : '')
  return { ...base, code, detailMessage }
}
