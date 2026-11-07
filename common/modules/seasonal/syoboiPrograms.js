/**
 * Syoboi Calendar (cal.syoboi.jp, the Japanese TV listings) programmes for a set of titles, for the poster's broadcast-break banner
 * (delayNoticeCore.js `breakNoticeFrom`). Pure: the request is the Electron main process's (`common:syoboiPrograms`; the site sends no
 * CORS headers, so the renderer cannot read it). Public `db.php`, no key; at most 5,000 programmes an answer (one week of every channel is
 * ~500-800, so a few dozen titles over three weeks stay far below it).
 */

/** "20261101_000000": Syoboi's Range format, in Japan time. */
export function syoboiRangeTime (ms) {
  const d = new Date(ms + 9 * 3600 * 1000)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}_${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`
}

/** The ProgLookup url for title ids (Syoboi TIDs) between two times. Null when no valid id is given. */
export function syoboiProgramsUrl (tids, fromMs, toMs) {
  const ids = [...new Set((Array.isArray(tids) ? tids : []).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))].sort((a, b) => a - b)
  if (!ids.length || !Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) return null
  return `https://cal.syoboi.jp/db.php?Command=ProgLookup&TID=${ids.join(',')}&Range=${syoboiRangeTime(fromMs)}-${syoboiRangeTime(toMs)}`
}

const tag = (item, name) => {
  const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(item)
  return m ? m[1] : ''
}
const unescape = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')

/**
 * ProgLookup's XML as programmes: `{ tid, chId, st, count, comment }` (st in ms; count null for a programme with no episode number, a
 * recap or special). Deleted programmes are left out. Null when the answer is not ProgLookup XML or says an error.
 */
export function parseSyoboiPrograms (xml) {
  if (typeof xml !== 'string' || !/<ProgLookupResponse>/.test(xml)) return null
  const code = tag(xml, 'Code')
  if (code && code !== '200') return null
  const out = []
  for (const item of xml.match(/<ProgItem[\s\S]*?<\/ProgItem>/g) || []) {
    if (tag(item, 'Deleted') === '1') continue
    // StTime is Japan time, "2026-11-08 16:30:00".
    const st = Date.parse(tag(item, 'StTime').replace(' ', 'T') + '+09:00')
    const tid = Number(tag(item, 'TID'))
    if (!Number.isFinite(st) || !tid) continue
    const count = tag(item, 'Count')
    out.push({ tid, chId: Number(tag(item, 'ChID')), st, count: /^\d+$/.test(count) ? Number(count) : null, comment: unescape(tag(item, 'ProgComment')) })
  }
  return out
}
