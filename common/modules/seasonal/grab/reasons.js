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
  label: 'No download confirmed as this episode',
  summary: 'Shiro could not make sure that any download it found is this episode, so it downloaded nothing.'
}
// The plain endings when nothing can be downloaded (design accepted 2026-11-10 23:08): the episode is waited for
// (waitingEpisodes.js), so both say so.
const NOT_FOUND = {
  label: 'Nobody has uploaded it yet',
  summary: 'Nobody has uploaded this episode yet. Shiro keeps looking.'
}

/** @type {Record<string, ReasonInfo>} */
const REASONS = {
  // What the server found and why it took none of it.
  wrong_group: {
    label: 'Waiting for your group',
    summary: 'This episode was uploaded, but not yet by the group you use for this show.'
  },
  blacklisted_group: {
    label: 'Only from a group you blocked',
    summary: 'So far only a group you blocked in Settings has uploaded this episode.'
  },
  not_trusted: {
    label: 'Only from uploaders not marked as trusted',
    summary: 'So far only uploaders who are not marked as trusted have this episode, so it was not downloaded automatically.'
  },
  // An upload under a known group's name from an uploader the site does not mark as trusted, held back while the episode is under
  // 14 days old (open work 4.4; the server's p4-4-4-sentences build). Label matches the server's ('New upload held back', R456);
  // plain sentence in the app's own voice (R71), listed for the owner to correct.
  trusted_upload_expected: {
    label: 'New upload held back',
    summary: "An upload under a known group's name came from an uploader the site does not mark as trusted, and the episode is less than 14 days old, so Shiro does not download it automatically yet."
  },
  // The code is Nyaa's own flag name; the words say what the flag means.
  remake: {
    label: 'Only re-encodes',
    summary: "So far there are only re-encodes of another group's upload, often in lower quality. Your settings skip those."
  },
  wrong_resolution: {
    label: 'Not in your resolution',
    summary: 'This episode was uploaded, but not in the resolution you chose.'
  },
  wrong_season: {
    label: 'Wrong season',
    summary: 'What was found belongs to another season of this show.'
  },
  wrong_sibling: {
    label: 'Related movie or side story',
    summary: 'What was found is a related movie or side story, not this show.'
  },
  wrong_episode: {
    label: 'Wrong episode number',
    summary: 'What was found is numbered as other episodes.'
  },
  junk_extra: {
    label: 'Only openings, endings or trailers',
    summary: 'What was found is only the opening, the ending or a trailer, not the episode.'
  },
  raw_disc: {
    label: 'Only whole-disc downloads',
    summary: 'What was found is a whole Blu-ray or DVD, which cannot be played as an episode.'
  },
  derivative_work: {
    label: 'Only fan-made versions',
    summary: 'What was found is a fan-made re-dub or a shortened parody version. Shiro never downloads those automatically.'
  },
  parse_failed: {
    label: 'File names unclear',
    summary: 'Shiro could not tell the group or the episode number from the file names.'
  },
  duplicate: {
    label: 'Already downloaded or queued',
    summary: 'This episode was already downloaded or queued.'
  },
  no_result: NOT_FOUND,
  missing_anidb_eid: NOT_FOUND,
  // Everything found was out before the show or the episode aired (older works, earlier episodes): this episode is not uploaded
  // yet (open work 8.22; the server's benchmarkVerifier.js `released_before_*`).
  released_before_target_aired: NOT_FOUND,
  released_before_episode_aired: NOT_FOUND,
  no_match: {
    label: 'Nothing matched this episode',
    summary: 'Shiro found uploads with a similar name, but none is this show and episode.'
  },
  foreign_only: {
    label: 'Nothing in English yet',
    summary: 'Every download so far has no subtitles or is in another language.'
  },
  no_seeders: {
    label: 'Nobody online',
    // The release window adds how it arrives (by itself, or an Inbox note with automatic downloads off): this line is read where
    // that is not known.
    summary: 'This episode was uploaded, but nobody who has it is online right now. Shiro keeps looking.'
  },
  verified_delivery_availability_unknown: {
    label: 'Seeders unknown',
    summary: 'The right download was found, but Shiro could not check whether anyone who has it is online, so it did not download it.'
  },
  stronger_release_pending: {
    label: 'Waiting to check a better download',
    summary: 'A better download exists but could not be checked yet, so Shiro did not take a worse one.'
  },
  // Downloads were found, but none of their file lists has been read yet (open work 8.23; the server's p8-8-23 build). Words
  // proposed and accepted by a chat under R456 (21 Nov), listed for the owner to correct.
  files_not_read: {
    label: 'Downloads found, not checked yet',
    summary: 'Downloads exist for this episode, but what is inside them has not been read yet.'
  },
  delivery_unproven: NOT_CONFIRMED,
  over_size_band: NOT_CONFIRMED,
  size_band_held: NOT_CONFIRMED,
  size_band_held_unchecked: NOT_CONFIRMED,
  size_band_exhausted: NOT_CONFIRMED,
  unread_delivery_unverified: {
    label: 'Usenet download not confirmed',
    summary: 'The best download is on Usenet, and Shiro could not make sure it is this episode.'
  },
  private_tracker_only: {
    label: 'Only on a private tracker',
    summary: 'The only download is on a private tracker. Shiro never downloads from those.'
  },
  // The episode only comes split into several part files (the server's `part_only_episode`, R464). The label is the owner's own
  // wording (R129, R464); the sentence was proposed and accepted under R456 (review-342), listed for the owner to correct.
  part_only_episode: {
    label: 'Download manually (not supported)',
    summary: 'This episode only comes split into several parts, which Shiro does not handle.'
  },
  nyaa_existence_unconfirmed: {
    label: 'Checking it is still on Nyaa',
    summary: 'Shiro could not check that the best download is still on Nyaa, the site it was uploaded to, so nothing was downloaded yet.'
  },
  nyaa_unavailable: {
    label: 'Nyaa is not answering. Shiro will try again.',
    summary: 'Nyaa, the site most episodes are uploaded to, did not answer, so Shiro did not choose from half a list.'
  },
  nyaa_deleted: {
    label: 'Removed from Nyaa',
    summary: 'Nyaa removed the best download. Shiro never downloads an upload the site removed.'
  },
  unsafe_torrent: {
    label: 'Unsafe files inside',
    summary: 'This download contains files that could harm your computer, so Shiro did not download it.'
  },

  // The app could not ask, or cannot take what the server offers.
  index_unavailable: {
    label: 'Search service unavailable. Shiro will try again.',
    summary: 'Shiro could not connect to the search service, so it could not look for this episode this time.'
  },
  index_busy: {
    label: 'Search service busy. Shiro will try again.',
    summary: "Shiro's search service was busy, so it could not look for this episode this time."
  },
  index_looking: {
    label: 'Still looking for downloads',
    summary: 'Shiro is still looking for downloads of this episode. It will try again.'
  },
  needs_download_folder: {
    label: 'Waiting for you to choose where downloads go',
    summary: 'Automatic downloads start once you choose a download folder.'
  },
  needs_shiro_source: {
    label: "Shiro's own search is turned off",
    summary: "Automatic downloads use Shiro's own search, which is turned off in Settings → Extensions."
  },
  usenet_unnamed: {
    label: 'Usenet download not ready. Shiro will try again.',
    summary: 'The best download is on Usenet and is not ready yet.'
  },
  usenet_not_ready: {
    label: 'Only on Usenet, which is not set up',
    summary: 'The only download is on Usenet, a paid download network, and Usenet is not set up in Settings → Seasonal.'
  },
  usenet_key_missing: {
    label: 'Usenet download needs your key',
    summary: 'The only download is on a Usenet site that asks for your own key (a code from your account there), and none is saved in Settings.'
  },
  nzb_failed: {
    label: 'Usenet download failed',
    summary: 'Your Usenet app could not finish this download. Shiro takes another one when there is one.'
  },
  adult_blocked: {
    label: 'Adult content is off',
    summary: 'This show is adult content, which your settings hide.'
  },
  disabled: {
    label: 'Automatic downloads are off',
    summary: 'Automatic downloads are turned off for this show.'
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
    label: 'Already downloaded',
    summary: 'This episode is already on your device.'
  },
  // An automatic download the built-in Usenet downloader finished (enqueue.js `downloadNzbBuiltIn`).
  usenet_downloaded: {
    label: 'Downloaded',
    summary: 'This episode was downloaded over Usenet into your download folder.'
  },
  enqueue_failed: {
    label: 'Download did not start',
    summary: 'A download was found, but it did not start.'
  },
  // A download that kept nothing of its file for twelve minutes (statusBridge.js). Owner 2026-11-06: "dead swarm is too technical".
  dead_swarm: {
    label: 'Stuck: nobody who has it is online',
    summary: 'Nothing arrived for 12 minutes, so Shiro stopped this download.'
  },
  delivery_unverified: {
    label: 'Downloaded, but it may not be this episode',
    summary: 'The download finished, but Shiro could not make sure any file in it is this episode.'
  },
  // In Downloads, not finished, and nothing works on it right now: the server it comes from did not answer, or it was not started with the app (statusBridge.js).
  waiting_to_continue: {
    label: 'Waiting to continue',
    summary: 'This download has stopped for now. You can resume it in Downloads.'
  },
  // The Download Server does not answer or is busy: the engine asks it again by itself (client/core/webtorrent.js `_waitForRelay`).
  waiting_for_server: {
    label: 'Waiting for your download server',
    summary: 'Your download server has not taken this download yet. Shiro asks it again by itself.'
  },
  no_disk_space: {
    label: 'Not enough free space',
    summary: 'There was not enough free space for this download. Shiro waits an hour before it tries again.'
  },
  // The viewer's Download Server turned the release down, or takes nothing at the moment (refusedReleases.js).
  server_refused: {
    label: 'Your download server refused it',
    summary: 'Your download server does not take this download. Shiro looks for another one.'
  },
  server_pass_refused: {
    label: 'Your download server takes no more',
    summary: 'The access pass for your download server has reached its limit or has ended. Shiro waits an hour before it tries again.'
  },
  paused: {
    label: 'Paused',
    summary: 'This download is paused in Downloads.'
  }
}

/** A code with no words of its own (a new server code, an internal one) never shows as a code. */
const UNKNOWN = {
  label: 'Could not download this episode',
  summary: 'Shiro could not download this episode.'
}

/** Why a found release did not start downloading (`detail.cause` of `enqueue_failed`, written by enqueue.js). */
/** @type {Record<string, ReasonInfo>} */
const ENQUEUE_CAUSES = {
  missing_candidate: {
    label: 'Nothing to download',
    summary: 'Something went wrong inside Shiro: the download started with nothing chosen. Try again.'
  },
  missing_torrent_id: {
    label: 'No download link',
    summary: 'This download had no link.'
  },
  webtorrent_unavailable: {
    label: 'Downloader not ready',
    summary: 'Shiro’s downloader had not started yet.'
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
    label: 'Its files could not be checked',
    summary: 'Shiro could not read the list of files in this download, so it did not download it.'
  },
  usenet_disabled: {
    label: 'Usenet is off',
    summary: 'The best download is on Usenet, and Usenet downloads are turned off.'
  },
  usenet_key_missing: {
    label: 'Usenet key needed',
    summary: 'The best download is on a Usenet site that asks for your own key, and none is saved.'
  },
  nzb_client_error: {
    label: 'Usenet app refused it',
    summary: 'Your Usenet app (SABnzbd or NZBGet) did not accept this download.'
  },
  usenet_app_silent: {
    label: 'Usenet app not answering',
    summary: 'Your Usenet app (SABnzbd or NZBGet) did not answer. Check that it is running. Shiro tries again at the next check.'
  },
  usenet_app_address: {
    label: 'Usenet app not found',
    summary: 'Your Usenet app (SABnzbd or NZBGet) was not found at its address. Check the address in Settings → Seasonal → Usenet.'
  },
  usenet_site_unreachable: {
    label: 'Usenet site not answering',
    summary: "The Usenet site this download comes from didn't answer properly. Shiro tries again at the next check, and another download if it goes on."
  },
  usenet_post_gone: {
    label: 'No longer on the Usenet site',
    summary: 'The Usenet site no longer has the download found for this episode. Shiro looks for another one.'
  },
  // The built-in Usenet download of an automatic download (enqueue.js `downloadNzbBuiltIn`).
  usenet_no_folder: {
    label: 'Download folder needed',
    summary: 'Choose where downloads go in Settings → Client → Download location. This Usenet download starts after that.'
  },
  usenet_post_unusable: {
    label: 'Usenet download incomplete',
    summary: 'Parts of the Usenet download found for this episode are missing or damaged, or it is packed like a zip file. Shiro looks for another download.'
  },
  usenet_unsafe_file: {
    label: 'Not a file Shiro downloads',
    summary: 'The Usenet download found for this episode holds a kind of file Shiro does not download. Shiro looks for another download.'
  },
  usenet_not_saved: {
    label: 'Could not save the download',
    summary: 'The Usenet download could not be saved in the download folder. Check the free space and the folder.'
  },
  usenet_server_trouble: {
    label: 'Usenet server trouble',
    summary: 'Your Usenet server could not be reached or refused the login. Shiro tries again at the next check.'
  },
  usenet_account_full: {
    label: 'Usenet account is busy',
    summary: 'Your Usenet account has no free connections. Close other apps that use it, or lower Connections in Settings → Seasonal → Usenet.'
  },
  usenet_interrupted: {
    label: 'Download was cut off',
    summary: 'Shiro was closed while this episode was downloading. It looks for the episode again.'
  },
  // Stopped in Downloads for six hours with nothing working on it (statusBridge.js `STOPPED_MS`).
  download_stopped: {
    label: 'Download stopped',
    summary: 'This download did not go on for hours, so Shiro looks for the episode again.'
  },
  usenet_not_set_up: {
    label: 'Usenet is not set up',
    summary: 'The best download is on Usenet, and neither a Usenet account nor a Usenet app is set up in Settings → Seasonal → Usenet.'
  },
  usenet_key_refused: {
    label: 'Usenet site did not accept your key',
    summary: 'Check the key in Settings → Seasonal → Usenet. Shiro tries again at the next check.'
  },
  // The app's own stop at a Usenet site's allowance for the day (newznab.js `dailyLimit`); checked again by itself the next day.
  usenet_day_limit: {
    label: "Usenet site's limit for today reached",
    summary: "Today's limit for that Usenet site is used up. Shiro tries again tomorrow."
  },
  // An automatic Usenet download the server proved no files for, whose post names no video (enqueue.js; nzbSelection.js).
  usenet_no_video: {
    label: 'No video in the Usenet download',
    summary: 'The Usenet download found for this episode lists no video file, so Shiro did not download it by itself.'
  }
}

/** Every reason code with its own words, in the order written above: the UI Kit lists them all (R339). */
export const REASON_CODES = Object.freeze(Object.keys(REASONS))
/** Every cause a download that did not start can carry (`enqueueCauseInfo`), for the UI Kit. */
export const ENQUEUE_CAUSE_CODES = Object.freeze(Object.keys(ENQUEUE_CAUSES))

/** @param {string} [code] @returns {ReasonInfo} */
export function reasonInfo (code) {
  return (code && Object.hasOwn(REASONS, code) && REASONS[code]) || (code && Object.hasOwn(REASONS, baseCode(code)) && REASONS[baseCode(code)]) || UNKNOWN
}

/**
 * A code the server writes with the work it names after a colon (`wrong_sibling:5`) has the words of its own name (open work 8.28).
 * @param {string} code
 */
const baseCode = (code) => String(code).split(':')[0]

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
  wrong_group: 'Not uploaded by your groups',
  nyaa_unavailable: 'Nyaa did not answer',
  index_unavailable: 'The search service did not answer',
  index_busy: 'The search service was busy',
  index_looking: 'Shiro was still looking for downloads',
  usenet_unnamed: 'Usenet download was not ready',
  nyaa_existence_unconfirmed: 'Could not check it is still on Nyaa',
  delivery_unverified: 'Downloaded, but it may not be this episode'
}

/**
 * The line the pending-decisions list shows for a reason.
 * @param {string} [code]
 * @returns {string}
 */
export function decisionReasonText (code) {
  return (code && Object.hasOwn(DECISION_TEXT, baseCode(code)) && DECISION_TEXT[baseCode(code)]) || reasonLabel(code)
}

/** An automatic download whose release has several videos, none of which could be matched to the episode (torrentSelection.js). */
export const NO_FILE_FOR_EPISODE = Object.freeze({
  label: 'Could not tell which file is the episode',
  summary: 'Shiro could not tell which file of this download is the episode, so it downloaded nothing of it and looks for another one.'
})

/** An automatic download that trickled for 12 minutes at a pace that would take over a day to finish (5.27, hashRematch.js). */
export const TRICKLING_DOWNLOAD = Object.freeze({
  label: 'Too slow to finish',
  summary: 'This download trickled for 12 minutes at a pace that would take over a day, so Shiro moved on to another release.'
})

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
  // A download given up because none of its videos could be matched to the episode is recorded with the stuck download's code
  // (the same tries and the same day of being left out); its words are its own.
  const base = code === 'enqueue_failed'
    ? enqueueCauseInfo(ev.detail?.cause)
    : code === 'dead_swarm' && ev.detail?.cause === 'no_file_for_episode'
      ? NO_FILE_FOR_EPISODE
      : code === 'dead_swarm' && ev.detail?.cause === 'trickling'
        ? TRICKLING_DOWNLOAD
        : reasonInfo(code)
  const stored = ev.detail?.message || ''
  // The server's own sentence, from the episode's file (`served`) or from a list's pick (`ranked`), and the app's line for a missing key.
  const plain = stored && (ev.detail?.served || ev.detail?.ranked || ev.detail?.cause === 'usenet_key_missing')
  const detailMessage = plain ? stored : (code === 'private_tracker_only' ? privatelyAvailableText(ev.privatelyAvailable) : '')
  return { ...base, code, detailMessage }
}
