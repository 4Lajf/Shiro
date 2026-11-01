/**
 * Human-readable AutoGrab skip / failure reasons + fix steps.
 * Codes stay machine-stable; UI should always go through these helpers.
 */
import { privatelyAvailableText } from './privateAvailability.js'
import { hostLabel } from './nsfwHosts.js'

/**
 * @typedef {Object} ReasonInfo
 * @property {string} label Short badge / toast label
 * @property {string} summary One-line explanation of what failed
 * @property {string[]} steps Concrete actions the user can take (ordered)
 */

/** @type {Record<string, ReasonInfo>} */
const REASONS = {
  wrong_group: {
    // A *hold* rather than a dead end: the episode is waiting for the group the show was last
    // played in (either Group priority mode), or for a higher rung of the ladder, and the
    // search re-runs every poll. Phrased so a user reading it on a poster does not conclude
    // the grab has failed and start fixing things that are not broken. The accompanying
    // `detail.message` names the groups being waited for and, on a ladder, the one that
    // joins next. A day after airing it joins the pending-decisions banner.
    label: 'Waiting for your group',
    summary: 'Releases exist, but not from the group you watch this show in (or one high enough on your ladder).',
    steps: [
      'Nothing to do — the next sweep re-checks, and a day after airing the episode is listed for you to decide.',
      'To take one of the releases now, open the search modal and pick it by hand.',
      'To follow another group from now on, pick it in the search modal or pin it in Fix the search.',
      'On a ladder, shorten the step or reorder Settings → Seasonal → Group priority to wait less.'
    ]
  },
  blacklisted_group: {
    label: 'Group blacklisted',
    summary: 'Matching releases came from a group on your blacklist.',
    steps: [
      'Remove that group from Settings → Seasonal → Blacklist Groups.',
      'Or wait for a preferred group to release the episode.'
    ]
  },
  not_trusted: {
    label: 'Not trusted on Nyaa',
    summary: 'Only untrusted uploads matched — AutoGrab is set to prefer trusted releases.',
    steps: [
      'Enable “Allow untrusted downloads” in Settings → Seasonal (with care), or',
      'Open Fix the search for this show and turn on Enable untrusted, or',
      'Wait for a trusted release from a preferred group.'
    ]
  },
  // The key stays `remake` — it is Nyaa's own flag name and the filter reads it — but every
  // word the user sees says re-encode, which is what the flag actually asserts.
  remake: {
    label: 'Re-encodes filtered out',
    summary: "The only matches were flagged on Nyaa as someone's re-encode of another release, and Allow re-encodes is off.",
    steps: [
      'Enable Allow re-encodes in Settings → Seasonal, or',
      'Wait for an original release from a preferred group.'
    ]
  },
  wrong_resolution: {
    label: 'Wrong resolution',
    summary: 'Releases existed but not at your preferred resolution.',
    steps: [
      'Change resolution in Settings → Seasonal (or per-show override).',
      'Enable resolution fallback if you accept nearby resolutions (e.g. 720 when 1080 is missing).'
    ]
  },
  wrong_season: {
    label: 'Wrong season',
    summary: 'Releases named a season other than the one AutoGrab asked for.',
    steps: [
      'Check the season this entry maps to — a franchise whose seasons share a name is the usual cause.',
      'If a release really is this season under a different numbering, open Fix the search → Find on Nyaa and pick it so AutoGrab learns the mapping.',
      'Open debug to see which season each Nyaa title declared.'
    ]
  },
  wrong_sibling: {
    label: 'Related movie / side story',
    summary: 'The release explicitly named a separately catalogued related work, not this entry.',
    steps: [
      'Open the torrent search modal to inspect the relation name and choose it manually only if that is what you want.',
      'If the release is a collection that really contains this episode, choose a file with the correct series and episode name.',
      'Open debug to see the sibling identity AutoGrab refused.'
    ]
  },
  wrong_episode: {
    label: 'Wrong episode number',
    summary: 'Parsed episode numbers did not match the episode AutoGrab wanted.',
    steps: [
      'Confirm AniList progress is correct for this show.',
      'If the release uses absolute numbering, open Fix the search → Find on Nyaa and pick a release so AutoGrab learns the mapping.',
      'Open debug to see which episode numbers were parsed from Nyaa titles.'
    ]
  },
  junk_extra: {
    label: 'Creditless OP/ED / promo',
    summary: 'Matching titles were creditless openings/endings, PVs, or other disc extras — not the episode.',
    steps: [
      'AutoGrab skipped NCED/NCOP/creditless singles so they cannot satisfy a normal TV episode.',
      'If the only uploads are extras, wait for a real episode release or open the search modal to pick a pack that includes the episode.'
    ]
  },
  duplicate: {
    label: 'Already grabbed',
    summary: 'This episode (or infohash) was already claimed earlier.',
    steps: [
      'Check Continue Watching / your download folder — it may already be on disk.',
      'If it failed mid-download, use Retry or dismiss the old grab event and grab again.'
    ]
  },
  disabled: {
    label: 'AutoGrab disabled',
    summary: 'AutoGrab is turned off for this show.',
    steps: [
      'Right-click the poster → Enable AutoGrab for show.',
      'Or open Fix the search and turn the show back on.'
    ]
  },
  quiet_hours: {
    label: 'Quiet hours',
    summary: 'Automatic polls are paused during quiet hours (manual grab still works).',
    steps: [
      'Use Grab next from the poster menu (manual grabs ignore quiet hours).',
      'Or adjust Quiet hours in Settings → Seasonal.'
    ]
  },
  no_result: {
    label: 'Nothing on Nyaa',
    summary: 'Nyaa returned no torrents for the search titles AutoGrab used.',
    steps: [
      'Open Fix the search → Find on Nyaa and pick a real release so AutoGrab learns the title stem.',
      'Try Grab next with Shift held to capture a fresh debug sweep.',
      'Confirm the episode has actually been released by your preferred groups.'
    ]
  },
  no_seeders: {
    label: 'Only dead torrents',
    summary: 'Matching releases were found, but every one has zero seeders and cannot be downloaded.',
    steps: [
      'Open the search modal and expand "Unseeded results" to see them — you can still start one manually if you want to wait for a peer.',
      'Try Extended search: slower mirrors sometimes carry a seeded copy of the same release.',
      'Older shows often only seed after a request on the tracker, or via Usenet — enable Seasonal → Usenet archives if you have an indexer.'
    ]
  },
  // The walk held back a weaker release while a stronger one could not be checked yet (verifiedSelection.js v17,
  // `stronger_release_pending`): nothing was downloaded, and the next poll tries the stronger release again.
  stronger_release_pending: {
    label: 'Waiting on a better release',
    summary: 'A stronger release (a better resolution, SeaDex, your group or a known group) could not be checked yet, so AutoGrab did not settle for a weaker one this time.',
    steps: [
      'Its torrent details timed out or its inspection failed. AutoGrab tries it again on the next check, and takes a weaker release only once the stronger one is settled.',
      'Open the search modal — every release is listed, and you can start one yourself.'
    ]
  },
  // Size never refuses a release (pick.js / verifiedSelection.js `sizeOrdersOnly`, 2026-10-31): it only orders them, so no walk
  // or pick ends for size any more. These four codes stay for events recorded before, and their copy says what actually
  // stopped the grab, which was never the size itself: the releases left could not be proven, or one was still being checked.
  over_size_band: {
    label: 'No release could be proven',
    summary: 'Matching releases were found, but none of the ones AutoGrab could still take was proven to hold this episode before downloading, so nothing was downloaded.',
    steps: [
      'AutoGrab only downloads a release once its listing or its files prove it is this exact episode. The releases left were ones it could not check that way (torrents without a usable hash, or Usenet posts whose file list could not be read).',
      'Open the search modal — the releases are all there, and you can start one yourself.'
    ]
  },
  // Through verified-selection-v12, a release that was tried and not proven unusable (its metadata timed out, or its files
  // were not yet proven) made the walk wait for the next poll.
  size_band_held: {
    label: 'Waiting on a release to confirm',
    summary: 'A release was tried but could not be confirmed yet (its torrent details timed out, or its files were not yet proven to hold this episode), so nothing was downloaded this time.',
    steps: [
      'AutoGrab tries again on the next check.',
      'Open the search modal — every release is listed, and you can start one yourself.'
    ]
  },
  // A release the walk can never attempt (an NZB, or a torrent without a usable hash) kept the walk waiting.
  size_band_held_unchecked: {
    label: 'Release cannot be checked',
    summary: 'A matching release is listed, but AutoGrab cannot check it before downloading, and every torrent it could check failed, so nothing was downloaded.',
    steps: [
      'The release is a torrent without a usable hash, or a Usenet post whose file list could not be read, so AutoGrab cannot confirm its files hold this exact episode before starting it. It tries again on the next check.',
      'Open the search modal — the release is listed, and you can start it yourself.'
    ]
  },
  // The walk's releases all failed their delivery check, and the ones left could not stand in.
  size_band_exhausted: {
    label: 'No usable release left',
    summary: 'The releases AutoGrab tried failed their delivery check, and the matches left could not be proven or checked, so nothing was downloaded.',
    steps: [
      'A release fails when its torrent details could not be fetched, its swarm is measured dead, its files are not proven to be this exact episode, or it is unsafe. A raw or non-English release is not taken while English releases exist.',
      'Open the search modal — every release is listed with its seeders, and you can start one yourself.'
    ]
  },
  // The walk's only acceptable releases are private-tracker torrents (privateTrackerOnlyOutcome
  // in verifiedSelection.js). Never downloaded; the grab keeps `privatelyAvailable` (hosts only)
  // and the hover names the tracker.
  private_tracker_only: {
    label: 'Only on a private tracker',
    summary: 'The only release of this episode is a private-tracker torrent, which needs an account on that tracker, so AutoGrab does not download it.',
    steps: [
      'AutoGrab keeps checking; a public release is taken as soon as one appears.',
      'If you are a member of that tracker, you can download it there yourself.'
    ]
  },
  // Verified delivery stopped because nyaa could not confirm the chosen torrent still exists
  // (see nyaaExistence.js). Nothing was downloaded; the next poll retries.
  nyaa_existence_unconfirmed: {
    label: 'Waiting to confirm the release on Nyaa',
    summary: 'The best release is a Nyaa torrent, and Nyaa could not be reached to confirm it has not been deleted, so nothing was downloaded yet.',
    steps: [
      'Torrents Nyaa deleted can still be listed by mirrors, and deleted uploads can be harmful, so AutoGrab only takes a Nyaa torrent once Nyaa confirms it still exists. It tries again on the next check.',
      'If Nyaa is down for a while, open the search modal and start a release yourself.'
    ]
  },
  // Events recorded before 2026-11-01: a failed nyaa search held the pick back. Since then no source outage holds a pick (the
  // owner: "dont wait on any source just note the outage and return 0"); the outage rides on the event (`sourceOutages`).
  nyaa_unavailable: {
    label: 'Nyaa unavailable, retrying next check',
    summary: 'Nyaa did not answer the search (it timed out, errored or was rate-limited, even after a few retries), so AutoGrab picked nothing rather than choose from an incomplete list.',
    steps: [
      'Nyaa is the only source for its listings: AutoGrab does not answer a failed Nyaa search from a mirror, because mirrors keep torrents Nyaa deleted. It searches again on the next check.',
      'If Nyaa is down for a while, open the search modal and start a release yourself.'
    ]
  },
  // A Usenet pick whose source nyaa torrent was deleted, and nothing else in the pool could
  // stand in for it (see screenNzbDelivery in verifiedSelection.js). Nothing was queued.
  nyaa_deleted: {
    label: 'Release was deleted on Nyaa',
    summary: 'The best release was posted from a Nyaa torrent that Nyaa has since deleted, and no other release could replace it, so nothing was downloaded.',
    steps: [
      'Nyaa deletes uploads for a reason (some are harmful), and mirrors keep listing them, so AutoGrab never takes one — not even as a Usenet post of the same files.',
      'AutoGrab keeps checking; a new upload of this episode is picked up on a later poll.',
      'Open the search modal to look for another release yourself.'
    ]
  },
  // A Usenet pick whose listing does not prove the episode (`listingRefusal` in pick.js), and nothing else in the pool could
  // stand in for it (see screenNzbDelivery in verifiedSelection.js). Nothing was queued.
  unread_delivery_unverified: {
    label: 'Usenet release not proven',
    summary: 'The best release is a Usenet download, and neither its name nor the file list read from its NZB proves it holds this exact episode, so AutoGrab did not take it.',
    steps: [
      'AutoGrab keeps checking; a release whose name or files prove this episode is picked up on a later poll.',
      'Open the search modal — the Usenet release is listed there, and you can start it yourself if you know it is right.'
    ]
  },
  raw_disc: {
    label: 'Only raw disc dumps',
    summary: 'Matching releases were whole-disc images (BDMV / ISO / BD50), not playable episode encodes.',
    steps: [
      'Open the search modal — those dumps are listed further down, and you can start one yourself if you really want the disc image.',
      'Wait for an encode of the same show; AutoGrab will not start a raw disc dump unattended.'
    ]
  },
  missing_anidb_eid: {
    label: 'Missing AniDB episode ID',
    summary: 'AnimeTosho (ID search) was skipped because this episode has no AniDB eid mapping.',
    steps: [
      'AutoGrab fell back to title search on Nyaa — less reliable than AnimeTosho.',
      'Wait for ani.zip / AniDB mappings to update, or retry later.',
      'If Nyaa also failed, use Fix the search → Find on Nyaa to teach the release title.'
    ]
  },
  no_match: {
    label: 'No matching release',
    summary: 'Nyaa returned torrents, but every one was rejected by filters or title matching.',
    steps: [
      'Open the torrent search modal and expand “Possible matches (unverified)” if shown — soft title overlaps that failed strict matching.',
      'Open debug → Filter rejects to see the top reject reasons.',
      'If titles look unrelated, use Fix the search → Find on Nyaa to teach the Nyaa spelling.',
      'If rejects are mostly wrong_group / not_trusted, loosen Preferred Groups or enable Allow untrusted downloads / per-show Enable untrusted.',
      'If rejects are wrong_episode, check progress or teach absolute numbering via Find on Nyaa.'
    ]
  },
  foreign_only: {
    label: 'Only non-English / RAW',
    summary: 'Matching releases exist, but every one is raw or subtitled in another language, and none of them passed AutoGrab\'s checks. AutoGrab takes a non-English release only when no English one exists and it passes the same checks.',
    steps: [
      'Open the torrent search modal and expand “Other language / RAW results” to review them.',
      'If that fold is empty, expand “Possible matches (unverified)” for soft title overlaps that failed strict matching.',
      'Download manually from that fold if you are fine with a non-English release.',
      'Wait for an English-translated release, or teach a better title via Fix the search if one already exists under another spelling.'
    ]
  },
  derivative_work: {
    label: 'Only fan re-dubs',
    summary: 'Releases exist under this name, but every one is an abridged series or fandub — a different, fan-made work. AutoGrab never downloads those unattended.',
    steps: [
      'Open the torrent search modal and expand “Possible matches (unverified)” — the re-dubs are listed there, and can be downloaded by hand if that is what you wanted.',
      'A bundle that ships the re-dub alongside the genuine episodes lands in the same fold; pick it there if you want the whole set.',
      'If the show you are tracking *is* the abridged series, make sure its AniList entry carries the word in its title — a show is never vetoed by a word it owns.'
    ]
  },
  parse_failed: {
    label: 'Could not parse title',
    summary: 'Anitomy could not read group/episode from the torrent filename.',
    steps: [
      'Open debug and inspect the raw Nyaa titles.',
      'Use Fix the search → Find on Nyaa so search is more specific, then retry.',
      'Unusual batch or movie naming may need a manual torrent pick from the torrent modal.'
    ]
  },
  already_local: {
    label: 'Already on disk',
    summary: 'This episode is already present locally — nothing to download.',
    steps: [
      'Play it from Continue Watching or the poster.',
      'If the file is wrong, delete it and Retry grab.'
    ]
  },
  enqueue_failed: {
    label: 'Download failed to start',
    summary: 'A release was matched, but Shiru could not stage it into the torrent client.',
    steps: [
      'Open debug → Enqueue failure for the exact cause.',
      'If WebTorrent is unavailable, wait for the app to finish loading or restart after webpack is ready.',
      'Retry the grab; if it keeps failing, try opening the torrent modal and picking the release manually.'
    ]
  },
  delivery_unverified: {
    label: 'Downloaded file could not be verified',
    summary: 'The torrent completed, but Shiru could not prove that any completed file is this exact season and episode.',
    steps: [
      'The files were kept, but this episode was not marked ready because the identity evidence was ambiguous.',
      'Open the torrent or episode picker to identify the correct file manually if you can verify it.',
      'Retry grab to try a release with an explicit season and episode filename.'
    ]
  },
  // Verified delivery read the file lists of the best releases before downloading anything and
  // none proved to be this episode (see deliveryWalkFailureReason; the walk's own reason, such
  // as delivery_attempt_limit, is in detail.cause). Nothing was downloaded; the next poll retries.
  delivery_unproven: {
    label: 'No release proven to be this episode',
    summary: 'Matching releases were found, but none of the ones checked had a file Shiru could prove is this exact season and episode, so nothing was downloaded.',
    steps: [
      'AutoGrab reads each release\'s file list before downloading and checks at most 7 releases per poll; it tries again on the next check.',
      'Open the search modal to pick a release yourself if you can tell which one is right.'
    ]
  },
  paused: {
    label: 'Paused',
    summary: 'This AutoGrab download is paused in Downloads.',
    steps: [
      'Open Downloads and resume the torrent.',
      'Or Retry grab if you want a fresh download.'
    ]
  },
  unknown: {
    label: 'Grab issue',
    summary: 'AutoGrab could not finish this episode.',
    steps: [
      'Open the debug window for this show to see queries, rejects, and matches.',
      'Retry the grab, or use Fix the search / Preferred Groups based on what debug shows.'
    ]
  }
}

/** @type {Record<string, ReasonInfo>} */
const OUTCOMES = {
  no_result: REASONS.no_result,
  filtered: REASONS.no_match,
  foreign_only: REASONS.foreign_only,
  enqueue_failed: REASONS.enqueue_failed,
  already_local: REASONS.already_local,
  enqueued: {
    label: 'Queued',
    summary: 'Matched a release and staged it for download.',
    steps: []
  },
  matched: {
    label: 'Matched',
    summary: 'Found an acceptable release.',
    steps: []
  }
}

/** @type {Record<string, ReasonInfo>} */
const ENQUEUE_CAUSES = {
  missing_candidate: {
    label: 'Missing candidate',
    summary: 'Enqueue ran without a Nyaa item or show target.',
    steps: ['Retry Grab next. If it keeps happening, open debug and report the sweep.']
  },
  missing_torrent_id: {
    label: 'No magnet / torrent link',
    summary: 'The Nyaa item had no infohash or download link.',
    steps: [
      'Retry later — the listing may be incomplete.',
      'Open the torrent modal and pick a release manually.'
    ]
  },
  webtorrent_unavailable: {
    label: 'Torrent engine not ready',
    summary: 'WebTorrent background window is not connected yet.',
    steps: [
      'Wait a few seconds after startup (especially in dev) and Retry.',
      'Restart the app once webpack / the main window is fully ready.'
    ]
  },
  stage_timeout: {
    label: 'Torrent did not appear',
    summary: 'The client never listed the infohash after staging.',
    steps: [
      'Retry the grab.',
      'Check network / tracker reachability.',
      'Try the same magnet from the torrent modal.'
    ]
  },
  stage_exception: {
    label: 'Staging error',
    summary: 'An exception was thrown while adding the torrent.',
    steps: [
      'Read the error text in debug.',
      'Restart the app and Retry.',
      'Fall back to the torrent modal if it keeps failing.'
    ]
  }
}

/**
 * @param {string} [code]
 * @returns {ReasonInfo}
 */
export function reasonInfo (code) {
  if (!code) return REASONS.unknown
  return REASONS[code] || {
    label: String(code).replace(/_/g, ' '),
    summary: `AutoGrab stopped with code “${code}”.`,
    steps: REASONS.unknown.steps
  }
}

/**
 * @param {string} [code]
 * @returns {string}
 */
export function reasonLabel (code) {
  return reasonInfo(code).label
}

/**
 * @param {string} [outcome]
 * @returns {ReasonInfo}
 */
export function outcomeInfo (outcome) {
  if (!outcome) return REASONS.unknown
  return OUTCOMES[outcome] || {
    label: String(outcome).replace(/_/g, ' '),
    summary: `Sweep outcome: ${outcome}`,
    steps: []
  }
}

/**
 * @param {string} [cause]
 * @returns {ReasonInfo}
 */
export function enqueueCauseInfo (cause) {
  if (!cause) return REASONS.enqueue_failed
  return ENQUEUE_CAUSES[cause] || {
    label: String(cause).replace(/_/g, ' '),
    summary: `Enqueue failed (${cause}).`,
    steps: REASONS.enqueue_failed.steps
  }
}

/**
 * The grab-event reason for a verified-delivery walk that ended without a release.
 * A walk that ends at `over_size_band` downloaded nothing, so the `delivery_unverified` copy
 * ("The torrent completed…") would be false. The walk's own `sizeBandHold` decides which
 * account is true: held by an in-band attempt not proven unusable (`size_band_held`, walks
 * through verified-selection-v12; from v13 a failed attempt's hold expires), held
 * only by an in-band row the walk cannot attempt (`size_band_held_unchecked`), or not held
 * at all — the in-band releases were proven unusable and the picker refused the larger rows
 * (`size_band_exhausted`). A walk nyaa could not vouch for (`existence_unconfirmed`) is
 * `nyaa_existence_unconfirmed`. Every other failed walk read only torrent file lists and
 * downloaded nothing either, so it is `delivery_unproven` (its walk reason, such as
 * `delivery_attempt_limit`, stays in the event's `detail.cause`); `delivery_unverified` is left
 * to a torrent that really completed (statusBridge.js).
 * @param {string | null | undefined} walkReason `selectVerifiedRelease(...).reason`
 * @param {'attempt' | 'undeliverable' | null | undefined} [sizeBandHold] `selectVerifiedRelease(...).sizeBandHold`
 * A walk that held a weaker release back for a stronger unsettled one is `stronger_release_pending` (v17).
 * @returns {'size_band_held' | 'size_band_held_unchecked' | 'size_band_exhausted' | 'nyaa_existence_unconfirmed' | 'stronger_release_pending' | 'delivery_unproven'}
 */
export function deliveryWalkFailureReason (walkReason, sizeBandHold = null) {
  if (walkReason === 'existence_unconfirmed') return 'nyaa_existence_unconfirmed'
  if (walkReason === 'stronger_release_pending') return 'stronger_release_pending'
  if (walkReason !== 'over_size_band') return 'delivery_unproven'
  if (sizeBandHold === 'attempt') return 'size_band_held'
  if (sizeBandHold === 'undeliverable') return 'size_band_held_unchecked'
  return 'size_band_exhausted'
}

/**
 * Best explanation for a grab ledger event (poster hover / toasts).
 * @param {import('./types.js').GrabEvent | null | undefined} ev
 * @returns {ReasonInfo & { code?: string, detailMessage?: string }}
 */
export function eventReasonInfo (ev) {
  if (!ev) return { ...REASONS.unknown }
  const code = ev.reason || (ev.status === 'failed' ? 'enqueue_failed' : 'unknown')
  const base = reasonInfo(code)
  const cause = ev.detail?.cause ? enqueueCauseInfo(ev.detail.cause) : null
  // A private-tracker-only refusal names the tracker host(s) it kept: "Only available on a private tracker (bakabt.me)."
  const detailMessage = ev.detail?.message || (code === 'private_tracker_only' ? privatelyAvailableText(ev.privatelyAvailable) : '')
  return {
    ...base,
    label: cause && code === 'enqueue_failed' ? cause.label : base.label,
    summary: cause && code === 'enqueue_failed' ? cause.summary : base.summary,
    steps: cause && code === 'enqueue_failed' && cause.steps.length ? cause.steps : base.steps,
    code,
    detailMessage,
    outageMessage: sourceOutageText(ev.sourceOutages)
  }
}

/**
 * The sources a check could not reach, for the poster and AutoGrab's log: "SeaDex (seadex_http_503) and Anime Tosho (timed out)
 * did not answer this check; their releases were not considered." Each counted as no rows; none held the pick back.
 * @param {Array<{ host?: string, error?: string, timedOut?: boolean }> | undefined} outages
 */
export function sourceOutageText (outages) {
  const list = (Array.isArray(outages) ? outages : []).filter((o) => o?.host)
  if (!list.length) return ''
  const named = list.map((o) => `${hostLabel(String(o.host))} (${o.timedOut ? 'timed out' : String(o.error || 'failed').slice(0, 80)})`)
  const joined = named.length === 1 ? named[0] : `${named.slice(0, -1).join(', ')} and ${named.at(-1)}`
  return `${joined} did not answer this check; ${list.length === 1 ? 'its' : 'their'} releases were not considered.`
}

/**
 * Format a skipReasons tally map for debug UI.
 * @param {Record<string, number>} [reasons]
 * @returns {string}
 */
export function formatReasonTally (reasons = {}) {
  return Object.entries(reasons)
    .sort((a, b) => b[1] - a[1])
    .map(([r, n]) => `${reasonLabel(r)} ×${n}`)
    .join(' · ')
}

/**
 * Human-readable story of how a release was chosen from the Preferred Groups ladder.
 * @param {object} t Debug target from grabDebugLog
 * @returns {string[]}
 */
export function formatMatchStory (t) {
  /** @type {string[]} */
  const lines = []
  const pick = t?.pick
  const winner = pick?.winner
  const groups = (pick?.preferredGroups || t?.preferredGroups || []).filter(Boolean)

  if (winner) {
    const resLabel = !winner.resolution || winner.resolution === 'any'
      ? 'any resolution'
      : `${winner.resolution}p`
    lines.push(
      `Accepted [${winner.releaseGroup}] for season episode ${winner.matchedEpisode} at ${resLabel}.`
    )
    if (
      Number.isFinite(winner.parsedEpisode) &&
      Number.isFinite(winner.matchedEpisode) &&
      Number(winner.parsedEpisode) !== Number(winner.matchedEpisode)
    ) {
      lines.push(
        `Release title numbered episode ${winner.parsedEpisode}; mapped onto season episode ${winner.matchedEpisode}.`
      )
    }
  } else if (t?.pickedTitle) {
    lines.push(`Picked [${t.pickedGroup || '?'}] ${t.pickedTitle}`)
  }

  if (groups.length) {
    lines.push(`Preferred Groups: ${groups.join(', ')} (equal preference).`)
  }

  if (winner && groups.length) {
    const winSlot = winner.preferredSlot || winner.releaseGroup
    const inPreferred = groups.some((g) => String(g).toLowerCase() === String(winSlot).toLowerCase())
    if (inPreferred) {
      lines.push(`[${winner.releaseGroup}] is in your Preferred Groups.`)
    } else {
      lines.push(
        `[${winner.releaseGroup}] was not in Preferred Groups — picked after preferred groups had no acceptable release.`
      )
    }
  }

  const hint = (t?.queries || []).find((q) => q.role === 'group_hint' || q.groupHint)
  if (hint) {
    const name = hint.groupHint || 'that group'
    lines.push(
      `Note: query “${hint.q}” only biases Nyaa toward ${name}; matching still walks the full Preferred Groups list on all merged hits.`
    )
    if (hint.count === 0) {
      lines.push(`That group-hint query returned 0 hits — the winner came from the broader title searches.`)
    }
  }

  if (t?.targetEpisode != null && t?.absoluteEpisode != null && Number(t.absoluteEpisode) !== Number(t.targetEpisode)) {
    lines.push(
      `Episode mapping: season ep ${t.targetEpisode}, absolute ep ${t.absoluteEpisode}` +
      (t.episodeNumbering ? ` (${t.episodeNumbering})` : '') +
      '.'
    )
  }

  return lines
}

/**
 * Build ordered “what we tried / how to fix” steps for a debug target row.
 * @param {object} t Debug target from grabDebugLog
 * @returns {{ happened: string[], fix: string[], matchStory: string[] }}
 */
export function debugTargetGuide (t) {
  /** @type {string[]} */
  const happened = []
  const queries = t?.queries || []
  if (queries.length) {
    const hits = queries.reduce((n, q) => n + (Number(q.count) || 0), 0)
    happened.push(
      `Step 1 — Search: ${queries.length} Nyaa quer${queries.length === 1 ? 'y' : 'ies'} → ${hits} raw hit${hits === 1 ? '' : 's'} (merged to ${t.itemCount ?? 0} unique).`
    )
    for (const q of queries.slice(0, 4)) {
      const phase = q.phase && q.phase !== 'primary' ? ` [${q.phase}]` : ''
      const role = q.label ? ` — ${q.label}` : ''
      happened.push(
        `Query “${q.q}”${phase}${role} → ${q.ok ? `${q.count} hit${q.count === 1 ? '' : 's'}` : (q.error || 'request failed')}`
      )
    }
  } else {
    happened.push('No Nyaa queries were recorded for this target.')
  }
  const outages = sourceOutageText(t?.sourceOutages)
  if (outages) happened.push(`Sources down: ${outages}`)

  if (t?.probe?.inferred) {
    const inf = t.probe.inferred
    happened.push(
      `Prior-episode probe inferred stem “${inf.stem}”` +
      (inf.group ? `, group ${inf.group}` : '') +
      `, numbering ${inf.episodeNumbering}` +
      (inf.episodeOffset != null ? ` (offset ${inf.episodeOffset})` : '') +
      (t.probeRecovered ? ' — retry matched.' : '.')
    )
  } else if (t?.probe && t.probe.ok === false && t.probe.reason) {
    happened.push(`Prior-episode probe skipped (${t.probe.reason}).`)
  }

  const matchStory = formatMatchStory(t)
  if (matchStory.length) {
    happened.push('Step 2 — Match (Preferred Groups ladder):')
    for (const line of matchStory) happened.push(line)
  }

  const tally = t?.skipReasons || {}
  const top = Object.entries(tally).sort((a, b) => b[1] - a[1])
  if (top.length && !matchStory.length) {
    happened.push('Filter rejects: ' + top.map(([r, n]) => `${reasonLabel(r)} ×${n}`).join(', '))
  }

  if (t?.outcome === 'enqueue_failed' || t?.enqueue?.ok === false) {
    const cause = enqueueCauseInfo(t.enqueue?.cause)
    happened.push(`Step 3 — Download: matched a release but enqueue failed: ${cause.summary}`)
    if (t.enqueue?.message) happened.push(t.enqueue.message)
  } else if (t?.outcome === 'enqueued' || t?.outcome === 'already_local') {
    happened.push(
      t.outcome === 'already_local'
        ? 'Step 3 — Download: file already local; marked ready.'
        : 'Step 3 — Download: staged into Shiru torrents.'
    )
  } else if (t?.outcome === 'no_result' || t?.outcome === 'filtered' || t?.outcome === 'foreign_only') {
    const code = resolveGuideCode(t)
    if (REASONS[t?.reason]) {
      happened.push(reasonInfo(t.reason).summary)
    } else if (typeof t?.reason === 'string' && t.reason && !REASONS[code]) {
      happened.push(t.reason)
    } else {
      happened.push(reasonInfo(code).summary)
    }
  }

  const code = resolveGuideCode(t)
  const info = t?.enqueue?.cause && (t.outcome === 'enqueue_failed' || t?.enqueue?.ok === false)
    ? enqueueCauseInfo(t.enqueue.cause)
    : reasonInfo(code)

  return {
    happened,
    fix: info.steps?.length ? info.steps : REASONS.unknown.steps,
    matchStory
  }
}

/**
 * @param {Record<string, number>} tally
 * @returns {string | null}
 */
function dominantReasonCode (tally) {
  const top = Object.entries(tally || {}).sort((a, b) => b[1] - a[1])[0]
  return top?.[0] || null
}

/**
 * @param {object} t
 * @returns {string}
 */
function resolveGuideCode (t) {
  if (t?.outcome === 'enqueue_failed') return 'enqueue_failed'
  if (t?.outcome === 'no_result') return 'no_result'
  if (t?.outcome === 'foreign_only') return 'foreign_only'
  if (t?.outcome === 'filtered') {
    return dominantReasonCode(t.skipReasons) || (REASONS[t.reason] ? t.reason : 'no_match')
  }
  if (REASONS[t?.reason]) return t.reason
  return dominantReasonCode(t?.skipReasons) || 'unknown'
}
