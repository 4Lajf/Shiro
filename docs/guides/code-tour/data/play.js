// Generated verbatim (export dropped) from anime-release-index@ce39e780 (pin 8d5d7a945adb) and Shiru@371bce057.
window.PLAY_SRC = {
  "bands": {
    "path": "src/cloud/swarm.mjs",
    "repo": "anime-release-index",
    "commit": "ce39e780",
    "ranges": [
      [29, 31],
      [75, 88]
    ],
    "prelude": "",
    "code": "const MIN = 60e3\nconst HOUR = 60 * MIN\nconst DAY = 24 * HOUR\nconst BANDS = [\n  { upTo: 3 * HOUR, every: 15 * MIN },\n  { upTo: DAY, every: HOUR },\n  { upTo: 7 * DAY, every: DAY },\n  { upTo: 30 * DAY, every: 2 * DAY },\n  { upTo: 90 * DAY, every: 7 * DAY },\n  { upTo: Infinity, every: 30 * DAY }\n]\n// A plain loop: BANDS.find's arrow made a closure per call, and swarm.due asks it for every listed hash (~1.39M a poll loop).\nconst periodOf = (uploadedMs, now = Date.now()) => {\n  const age = now - uploadedMs\n  for (let i = 0; i < BANDS.length; i++) if (age < BANDS[i].upTo) return BANDS[i].every\n  return BANDS[BANDS.length - 1].every\n}",
    "returns": ["BANDS", "periodOf"]
  },
  "receipt": {
    "path": "src/live/receipt.mjs",
    "repo": "anime-release-index",
    "commit": "ce39e780",
    "ranges": [
      [12, 14],
      [29, 39]
    ],
    "prelude": "",
    "code": "const PIPELINE = 'shiru'\nconst RECEIPT_KEYS = ['pipeline', 'commit', 'target', 'verdict']\nconst SHA40 = /^[0-9a-f]{40}$/\n/** Why `receipt` is not a valid Shiru pipeline receipt (optionally for `commit`), or null. */\nfunction receiptProblem (receipt, commit = null) {\n  if (!receipt || typeof receipt !== 'object') return 'no receipt'\n  for (const k of RECEIPT_KEYS) if (receipt[k] == null || receipt[k] === '') return `receipt has no ${k}`\n  if (receipt.pipeline !== PIPELINE) return `receipt pipeline is ${JSON.stringify(receipt.pipeline)}, not \"${PIPELINE}\"`\n  if (!SHA40.test(receipt.commit)) return 'receipt commit is not a full 40-hex Shiru sha'\n  // `commit`: the one commit a new answer must carry (the pinned one), or the set of certified pins a served row may carry.\n  if (typeof commit === 'string' && receipt.commit !== commit) return `receipt commit ${receipt.commit.slice(0, 12)} is not the pinned ${commit.slice(0, 12)}`\n  if (commit instanceof Set && !commit.has(receipt.commit)) return `receipt commit ${receipt.commit.slice(0, 12)} is not a certified pin`\n  return null\n}",
    "returns": ["receiptProblem"]
  },
  "guard": {
    "path": "src/live/publish-guard.mjs",
    "repo": "anime-release-index",
    "commit": "ce39e780",
    "ranges": [
      [33, 44]
    ],
    "prelude": "",
    "code": "const NOT_CLASS_APPROVABLE = /^(DEFECT|WORSE|UNSURE)\\b/i\nconst ownerApproved = (a) => a?.by === 'owner' && !!a.quote\n// Owner 2026-11-13 (R303): \"Re-mark them 'approved by the coordinator on your behalf' so they never read as yours.\" A ROW approval the\n// owner did not give himself says so: { by: 'coordinator', onBehalfOf: 'owner', quote (his delegation, in his words), at, delegatedTo\n// (the coordinator's decision it rests on) }. It counts only with all of those; a bare re-stamp is refused. Classes stay his alone.\nconst approvedOnBehalf = (a) => a?.by === 'coordinator' && a.onBehalfOf === 'owner' && !!a.quote && !!String(a.delegatedTo || '').trim()\nconst rowApproved = (a) => ownerApproved(a) || approvedOnBehalf(a)\n/** The differing rows the owner has not approved, by their own approval or their class's. */\nfunction unexplainedRows (parity) {\n  const classes = new Set((parity.approvals || []).filter((a) => ownerApproved(a) && a.class && !NOT_CLASS_APPROVABLE.test(a.class)).map((a) => a.class))\n  return (parity.differ || []).filter((d) => !(d?.reason && (rowApproved(d.approved) || (d.class && classes.has(d.class)))))\n}",
    "returns": ["unexplainedRows"]
  },
  "origin": {
    "path": "src/live/post-origin.mjs",
    "repo": "anime-release-index",
    "commit": "ce39e780",
    "ranges": [
      [20, 42]
    ],
    "prelude": "",
    "code": "const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]'])\n\n/** @param {string | undefined} list */\nconst parseOrigins = (list) => new Set(String(list || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean))\n\n/**\n * Whether a POST with this `Origin` header is taken.\n * @param {{ origin?: string | null, host?: string | null, allowNull?: boolean, extra?: Set<string> }} o `host`: the request's own host\n *   (X-Forwarded-Host, else Host), for the same-origin case.\n */\nfunction postOriginAllowed ({ origin, host = null, allowNull = false, extra = new Set() }) {\n  if (origin == null || origin === '') return true\n  const o = String(origin).trim().toLowerCase()\n  if (o === 'null') return allowNull\n  if (o === 'file://') return true\n  if (extra.has(o)) return true\n  let u\n  try { u = new URL(o) } catch { return false }\n  if (u.protocol !== 'http:' && u.protocol !== 'https:' && u.protocol !== 'capacitor:') return false\n  if (LOCAL.has(u.hostname)) return true\n  if (u.protocol === 'capacitor:') return false\n  return !!host && u.host === String(host).trim().toLowerCase()\n}",
    "returns": ["postOriginAllowed", "parseOrigins"]
  },
  "deletionrule": {
    "path": "src/live/deletion-rule.mjs",
    "repo": "anime-release-index",
    "commit": "ce39e780",
    "ranges": [
      [27, 63]
    ],
    "prelude": "",
    "code": "/** How long after its last look a mark that is not settled (rule 3: its page names no hash; rule 4: made before the control) is due. */\nconst LOOK_AGAIN_MS = 86400000\n/** A control's answer stands for the \"not found\" answers of the next minute; after that the control is asked again. */\nconst CONTROL_FRESH_MS = 60000\n/** How many of a book's newest \"there\" entries a control tries: one that reads not found may itself have just been deleted. */\nconst CONTROL_TRIES = 3\n\n/**\n * Whether a mark says GONE (rule 2 and 3): written so (`final`), or made with a control behind it and nothing unsettled noted on it.\n * The second form is a mark of the longer rule's day (2026-11-13, R295) that waited for a second look: its control held, so it is\n * gone without one.\n */\nconst isFinal = (e) => e?.status === 'deleted' && (e.final === true || (e.ctl != null && e.restoreRefused == null))\n/** A mark made before the control existed: nothing proved the site was up (rule 4). */\nconst isOldMark = (e) => e?.status === 'deleted' && !isFinal(e) && e.ctl == null\n\n/**\n * When a mark's look is due (ms), or null: not a mark, or gone. A mark made before the control a day after it was made (for nearly\n * all: now); one whose page named no hash a day after that look.\n */\nfunction lookDueAt (e) {\n  if (e?.status !== 'deleted' || isFinal(e)) return null\n  const since = Date.parse(e.since || e.checkedAt || '')\n  const checked = Date.parse(e.checkedAt || '')\n  if (!Number.isFinite(since) && !Number.isFinite(checked)) return null\n  const from = isOldMark(e) ? (Number.isFinite(since) ? since : checked) : Math.max(Number.isFinite(since) ? since : 0, Number.isFinite(checked) ? checked : 0)\n  return from + LOOK_AGAIN_MS\n}\n\n/**\n * The entry of a copy that is gone: its number, when it was first marked (`since`), the look that settled it (`checkedAt`) and the\n * control behind that look (`ctl`). `e`: the entry before (a mark being settled, or none).\n */\nfunction finalOf (e, { at, ctl }) {\n  const { again, restoreRefused, held, finalAt, finalWhy, old, ...rest } = e || {}\n  return { ...rest, status: 'deleted', since: e?.status === 'deleted' ? (e.since || e.checkedAt || at) : at, checkedAt: at, ctl, final: true }\n}",
    "returns": ["isFinal", "isOldMark", "lookDueAt", "finalOf", "LOOK_AGAIN_MS", "CONTROL_FRESH_MS", "CONTROL_TRIES"]
  },
  "poll": {
    "path": "common/modules/seasonal/grab/client.js",
    "repo": "Shiru",
    "commit": "371bce057",
    "ranges": [
      [78, 79],
      [94, 98]
    ],
    "prelude": "",
    "code": "// The soonest a busy index's retry-after brings the next automatic poll forward to.\nconst INDEX_RETRY_FLOOR_SEC = 15\nfunction nextPollDelaySec (intervalSec, retryAfterSeconds = null) {\n  const sec = Math.max(60, Number(intervalSec) || 300)\n  const after = Number(retryAfterSeconds)\n  return Number.isFinite(after) && after > 0 ? Math.min(sec, Math.max(INDEX_RETRY_FLOOR_SEC, Math.ceil(after))) : sec\n}",
    "returns": ["nextPollDelaySec"]
  },
  "preflight": {
    "path": "common/modules/seasonal/grab/servedPreflight.js",
    "repo": "Shiru",
    "commit": "371bce057",
    "ranges": [
      [13, 13],
      [21, 31],
      [39, 49],
      [57, 63]
    ],
    "prelude": "",
    "code": "const HEX40 = /^[a-f0-9]{40}$/\nfunction listedExistenceOf (hash, rows) {\n  const h = String(hash || '').toLowerCase()\n  let stated = null\n  for (const row of Array.isArray(rows) ? rows : []) {\n    if (String(row?.btih || '').toLowerCase() !== h || !row.existence || typeof row.existence !== 'object') continue\n    const status = row.existence.status\n    if (status === 'present' || status === 'deleted') return status\n    stated = 'unknown'\n  }\n  return stated\n}\nasync function servedExistenceOf (hash, { existence }) {\n  const h = String(hash || '').toLowerCase()\n  if (!HEX40.test(h) || typeof existence !== 'function') return null\n  try {\n    const got = await existence(h)\n    if (got?.stale) return null\n    return got?.status === 'deleted' || got?.status === 'present' ? got.status : null\n  } catch {\n    return null\n  }\n}\nasync function servedPreflight ({ item, rows = [], existence = null }) {\n  const hash = String(item?.infoHash || '').toLowerCase()\n  if (!HEX40.test(hash)) return { take: true }\n  const listed = listedExistenceOf(hash, rows) ?? await servedExistenceOf(hash, { existence })\n  if (listed !== 'deleted') return { take: true }\n  return { take: false, reason: 'nyaa_deleted', detail: { cause: item?.kind === 'nzb' ? 'served_nzb_source_gone' : 'served_existence_gone', hash, transient: true, served: true } }\n}",
    "returns": ["servedPreflight", "listedExistenceOf"]
  },
  "rematch": {
    "path": "common/modules/seasonal/grab/hashRematch.js",
    "repo": "Shiru",
    "commit": "371bce057",
    "ranges": [
      [27, 30],
      [81, 93]
    ],
    "prelude": "",
    "code": "const DEAD_SWARM_MS = 720_000\n\n/** Give up on an episode after this many stuck picks rather than cycling forever. */\nconst MAX_DEAD_RETRIES = 3\nfunction deadSwarmVerdict (ev, opts = {}) {\n  const no = { dead: false, exhausted: false }\n  if (!ev || (ev.status !== 'queued' && ev.status !== 'downloading') || ev.reason === 'paused') return no\n  const idleSince = Number(opts.idleSince) || 0\n  if (!idleSince) return no\n\n  const now = Number(opts.now) || Date.now()\n  const since = Math.max(idleSince, Number(ev.updatedAt) || 0)\n  if (now - since < (opts.deadAfterMs ?? DEAD_SWARM_MS)) return no\n\n  const retries = Number(ev.deadRetries) || 0\n  return { dead: true, exhausted: retries + 1 >= (opts.maxRetries ?? MAX_DEAD_RETRIES) }\n}",
    "returns": ["deadSwarmVerdict", "DEAD_SWARM_MS", "MAX_DEAD_RETRIES"]
  }
};
window.PLAY_FN = {
  "bands": (function () {
    const MIN = 60e3
    const HOUR = 60 * MIN
    const DAY = 24 * HOUR
    const BANDS = [
      { upTo: 3 * HOUR, every: 15 * MIN },
      { upTo: DAY, every: HOUR },
      { upTo: 7 * DAY, every: DAY },
      { upTo: 30 * DAY, every: 2 * DAY },
      { upTo: 90 * DAY, every: 7 * DAY },
      { upTo: Infinity, every: 30 * DAY }
    ]
    const periodOf = (uploadedMs, now = Date.now()) => {
      const age = now - uploadedMs
      for (let i = 0; i < BANDS.length; i++) if (age < BANDS[i].upTo) return BANDS[i].every
      return BANDS[BANDS.length - 1].every
    }
    return { BANDS, periodOf }
  })(),
  "receipt": (function () {
    const PIPELINE = 'shiru'
    const RECEIPT_KEYS = ['pipeline', 'commit', 'target', 'verdict']
    const SHA40 = /^[0-9a-f]{40}$/
    function receiptProblem (receipt, commit = null) {
      if (!receipt || typeof receipt !== 'object') return 'no receipt'
      for (const k of RECEIPT_KEYS) if (receipt[k] == null || receipt[k] === '') return `receipt has no ${k}`
      if (receipt.pipeline !== PIPELINE) return `receipt pipeline is ${JSON.stringify(receipt.pipeline)}, not "${PIPELINE}"`
      if (!SHA40.test(receipt.commit)) return 'receipt commit is not a full 40-hex Shiru sha'
      if (typeof commit === 'string' && receipt.commit !== commit) return `receipt commit ${receipt.commit.slice(0, 12)} is not the pinned ${commit.slice(0, 12)}`
      if (commit instanceof Set && !commit.has(receipt.commit)) return `receipt commit ${receipt.commit.slice(0, 12)} is not a certified pin`
      return null
    }
    return { receiptProblem }
  })(),
  "guard": (function () {
    const NOT_CLASS_APPROVABLE = /^(DEFECT|WORSE|UNSURE)\b/i
    const ownerApproved = (a) => a?.by === 'owner' && !!a.quote
    const approvedOnBehalf = (a) => a?.by === 'coordinator' && a.onBehalfOf === 'owner' && !!a.quote && !!String(a.delegatedTo || '').trim()
    const rowApproved = (a) => ownerApproved(a) || approvedOnBehalf(a)
    function unexplainedRows (parity) {
      const classes = new Set((parity.approvals || []).filter((a) => ownerApproved(a) && a.class && !NOT_CLASS_APPROVABLE.test(a.class)).map((a) => a.class))
      return (parity.differ || []).filter((d) => !(d?.reason && (rowApproved(d.approved) || (d.class && classes.has(d.class)))))
    }
    return { unexplainedRows }
  })(),
  "origin": (function () {
    const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]'])
    const parseOrigins = (list) => new Set(String(list || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean))
    function postOriginAllowed ({ origin, host = null, allowNull = false, extra = new Set() }) {
      if (origin == null || origin === '') return true
      const o = String(origin).trim().toLowerCase()
      if (o === 'null') return allowNull
      if (o === 'file://') return true
      if (extra.has(o)) return true
      let u
      try { u = new URL(o) } catch { return false }
      if (u.protocol !== 'http:' && u.protocol !== 'https:' && u.protocol !== 'capacitor:') return false
      if (LOCAL.has(u.hostname)) return true
      if (u.protocol === 'capacitor:') return false
      return !!host && u.host === String(host).trim().toLowerCase()
    }
    return { postOriginAllowed, parseOrigins }
  })(),
  "deletionrule": (function () {
    const LOOK_AGAIN_MS = 86400000
    const CONTROL_FRESH_MS = 60000
    const CONTROL_TRIES = 3
    const isFinal = (e) => e?.status === 'deleted' && (e.final === true || (e.ctl != null && e.restoreRefused == null))
    const isOldMark = (e) => e?.status === 'deleted' && !isFinal(e) && e.ctl == null
    function lookDueAt (e) {
      if (e?.status !== 'deleted' || isFinal(e)) return null
      const since = Date.parse(e.since || e.checkedAt || '')
      const checked = Date.parse(e.checkedAt || '')
      if (!Number.isFinite(since) && !Number.isFinite(checked)) return null
      const from = isOldMark(e) ? (Number.isFinite(since) ? since : checked) : Math.max(Number.isFinite(since) ? since : 0, Number.isFinite(checked) ? checked : 0)
      return from + LOOK_AGAIN_MS
    }
    function finalOf (e, { at, ctl }) {
      const { again, restoreRefused, held, finalAt, finalWhy, old, ...rest } = e || {}
      return { ...rest, status: 'deleted', since: e?.status === 'deleted' ? (e.since || e.checkedAt || at) : at, checkedAt: at, ctl, final: true }
    }
    return { isFinal, isOldMark, lookDueAt, finalOf, LOOK_AGAIN_MS, CONTROL_FRESH_MS, CONTROL_TRIES }
  })(),
  "poll": (function () {
    const INDEX_RETRY_FLOOR_SEC = 15
    function nextPollDelaySec (intervalSec, retryAfterSeconds = null) {
      const sec = Math.max(60, Number(intervalSec) || 300)
      const after = Number(retryAfterSeconds)
      return Number.isFinite(after) && after > 0 ? Math.min(sec, Math.max(INDEX_RETRY_FLOOR_SEC, Math.ceil(after))) : sec
    }
    return { nextPollDelaySec }
  })(),
  "preflight": (function () {
    const HEX40 = /^[a-f0-9]{40}$/
    function listedExistenceOf (hash, rows) {
      const h = String(hash || '').toLowerCase()
      let stated = null
      for (const row of Array.isArray(rows) ? rows : []) {
        if (String(row?.btih || '').toLowerCase() !== h || !row.existence || typeof row.existence !== 'object') continue
        const status = row.existence.status
        if (status === 'present' || status === 'deleted') return status
        stated = 'unknown'
      }
      return stated
    }
    async function servedExistenceOf (hash, { existence }) {
      const h = String(hash || '').toLowerCase()
      if (!HEX40.test(h) || typeof existence !== 'function') return null
      try {
        const got = await existence(h)
        if (got?.stale) return null
        return got?.status === 'deleted' || got?.status === 'present' ? got.status : null
      } catch {
        return null
      }
    }
    async function servedPreflight ({ item, rows = [], existence = null }) {
      const hash = String(item?.infoHash || '').toLowerCase()
      if (!HEX40.test(hash)) return { take: true }
      const listed = listedExistenceOf(hash, rows) ?? await servedExistenceOf(hash, { existence })
      if (listed !== 'deleted') return { take: true }
      return { take: false, reason: 'nyaa_deleted', detail: { cause: item?.kind === 'nzb' ? 'served_nzb_source_gone' : 'served_existence_gone', hash, transient: true, served: true } }
    }
    return { servedPreflight, listedExistenceOf }
  })(),
  "rematch": (function () {
    const DEAD_SWARM_MS = 720_000
    const MAX_DEAD_RETRIES = 3
    function deadSwarmVerdict (ev, opts = {}) {
      const no = { dead: false, exhausted: false }
      if (!ev || (ev.status !== 'queued' && ev.status !== 'downloading') || ev.reason === 'paused') return no
      const idleSince = Number(opts.idleSince) || 0
      if (!idleSince) return no
      const now = Number(opts.now) || Date.now()
      const since = Math.max(idleSince, Number(ev.updatedAt) || 0)
      if (now - since < (opts.deadAfterMs ?? DEAD_SWARM_MS)) return no
      const retries = Number(ev.deadRetries) || 0
      return { dead: true, exhausted: retries + 1 >= (opts.maxRetries ?? MAX_DEAD_RETRIES) }
    }
    return { deadSwarmVerdict, DEAD_SWARM_MS, MAX_DEAD_RETRIES }
  })()
};
