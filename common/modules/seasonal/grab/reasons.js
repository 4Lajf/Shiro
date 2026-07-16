/**
 * Human-readable AutoGrab skip / failure reasons + fix steps.
 * Codes stay machine-stable; UI should always go through these helpers.
 */

/**
 * @typedef {Object} ReasonInfo
 * @property {string} label Short badge / toast label
 * @property {string} summary One-line explanation of what failed
 * @property {string[]} steps Concrete actions the user can take (ordered)
 */

/** @type {Record<string, ReasonInfo>} */
const REASONS = {
  wrong_group: {
    label: 'Wrong fansub group',
    summary: 'Nyaa had releases, but none matched your preferred groups.',
    steps: [
      'Open Manage overrides for this show and set Preferred group to the group that actually released it (check the debug list).',
      'Or add that group to Settings → Seasonal → Preferred Groups (higher in the list = higher priority).',
      'If you want any group, clear Preferred Groups / per-show preferred group.'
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
    summary: 'Only untrusted uploads matched — Trusted only is on.',
    steps: [
      'Turn off Trusted only in Settings → Seasonal if you accept untrusted uploads.',
      'Or wait for a trusted release from a preferred group.'
    ]
  },
  remake: {
    label: 'Remake filtered out',
    summary: 'The only matches were Nyaa remakes, and Allow remakes is off.',
    steps: [
      'Enable Allow remakes in Settings → Seasonal, or',
      'Wait for a non-remake release from a preferred group.'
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
  wrong_episode: {
    label: 'Wrong episode number',
    summary: 'Parsed episode numbers did not match the episode AutoGrab wanted.',
    steps: [
      'Confirm AniList progress is correct for this show.',
      'If the release uses absolute / weird numbering, add a title override so search finds the right file, then retry.',
      'Open debug to see which episode numbers were parsed from Nyaa titles.'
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
      'Or open Manage overrides and turn the show back on.'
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
      'Open debug and check the Nyaa queries — if titles look wrong, add a Title override (the exact Nyaa anime name).',
      'Try Grab next with Shift held to capture a fresh debug sweep.',
      'Confirm the episode has actually been released by your preferred groups.'
    ]
  },
  no_match: {
    label: 'No matching release',
    summary: 'Nyaa returned torrents, but every one was rejected by filters or title matching.',
    steps: [
      'Open debug → Filter rejects to see the top reject reasons.',
      'If titles look unrelated, add a Title override with the Nyaa spelling.',
      'If rejects are mostly wrong_group / not_trusted, loosen Preferred Groups or Trusted only.',
      'If rejects are wrong_episode, check progress and episode numbering.'
    ]
  },
  parse_failed: {
    label: 'Could not parse title',
    summary: 'Anitomy could not read group/episode from the torrent filename.',
    steps: [
      'Open debug and inspect the raw Nyaa titles.',
      'Add a Title override so search is more specific, then retry.',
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
  unknown: {
    label: 'Grab issue',
    summary: 'AutoGrab could not finish this episode.',
    steps: [
      'Open the debug window for this show to see queries, rejects, and matches.',
      'Retry the grab, or adjust overrides / Preferred Groups based on what debug shows.'
    ]
  }
}

/** @type {Record<string, ReasonInfo>} */
const OUTCOMES = {
  no_result: REASONS.no_result,
  filtered: REASONS.no_match,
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
 * Best explanation for a grab ledger event (poster hover / toasts).
 * @param {import('./types.js').GrabEvent | null | undefined} ev
 * @returns {ReasonInfo & { code?: string, detailMessage?: string }}
 */
export function eventReasonInfo (ev) {
  if (!ev) return { ...REASONS.unknown }
  const code = ev.reason || (ev.status === 'failed' ? 'enqueue_failed' : 'unknown')
  const base = reasonInfo(code)
  const cause = ev.detail?.cause ? enqueueCauseInfo(ev.detail.cause) : null
  const detailMessage = ev.detail?.message || ''
  return {
    ...base,
    label: cause && code === 'enqueue_failed' ? cause.label : base.label,
    summary: cause && code === 'enqueue_failed' ? cause.summary : base.summary,
    steps: cause && code === 'enqueue_failed' && cause.steps.length ? cause.steps : base.steps,
    code,
    detailMessage
  }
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
 * Build ordered “what we tried / how to fix” steps for a debug target row.
 * @param {object} t Debug target from grabDebugLog
 * @returns {{ happened: string[], fix: string[] }}
 */
export function debugTargetGuide (t) {
  /** @type {string[]} */
  const happened = []
  const queries = t?.queries || []
  if (queries.length) {
    const hits = queries.reduce((n, q) => n + (Number(q.count) || 0), 0)
    happened.push(`Searched Nyaa with ${queries.length} quer${queries.length === 1 ? 'y' : 'ies'} → ${hits} raw hit${hits === 1 ? '' : 's'} (merged ${t.itemCount ?? 0} item${(t.itemCount ?? 0) === 1 ? '' : 's'}).`)
    for (const q of queries.slice(0, 4)) {
      happened.push(`Query “${q.q}” → ${q.ok ? `${q.count} hit${q.count === 1 ? '' : 's'}` : (q.error || 'request failed')}`)
    }
  } else {
    happened.push('No Nyaa queries were recorded for this target.')
  }

  const tally = t?.skipReasons || {}
  const top = Object.entries(tally).sort((a, b) => b[1] - a[1])
  if (top.length) {
    happened.push('Filter rejects: ' + top.map(([r, n]) => `${reasonLabel(r)} ×${n}`).join(', '))
  }

  if (t?.outcome === 'enqueue_failed' || t?.enqueue?.ok === false) {
    const cause = enqueueCauseInfo(t.enqueue?.cause)
    happened.push(`Matched a release but enqueue failed: ${cause.summary}`)
    if (t.enqueue?.message) happened.push(t.enqueue.message)
  } else if (t?.outcome === 'no_result' || t?.outcome === 'filtered') {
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
    fix: info.steps?.length ? info.steps : REASONS.unknown.steps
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
  if (t?.outcome === 'filtered') {
    return dominantReasonCode(t.skipReasons) || (REASONS[t.reason] ? t.reason : 'no_match')
  }
  if (REASONS[t?.reason]) return t.reason
  return dominantReasonCode(t?.skipReasons) || 'unknown'
}
