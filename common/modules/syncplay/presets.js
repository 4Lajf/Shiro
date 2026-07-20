/**
 * Built-in Syncplay public servers (official syncplay.pl cluster).
 * Four mid-range ports — 8995/8999 are often busier.
 */
export const DEFAULT_SYNCPLAY_SERVERS = [
  { label: 'syncplay.pl:8996 (France)', value: 'syncplay.pl:8996' },
  { label: 'syncplay.pl:8997 (France)', value: 'syncplay.pl:8997' },
  { label: 'syncplay.pl:8998 (France)', value: 'syncplay.pl:8998' },
  { label: 'syncplay.pl:8999 (France)', value: 'syncplay.pl:8999' }
]

/**
 * @param {string} raw
 * @returns {{ host: string, port: number, value: string } | null}
 */
export function parseServerAddress (raw) {
  const s = String(raw || '').trim()
  if (!s) return null
  // host:port or [ipv6]:port
  let host = s
  let port = 8999
  const m = s.match(/^(.*?):(\d{1,5})$/)
  if (m) {
    host = m[1].trim()
    port = Number(m[2]) || 8999
  }
  if (!host) return null
  return { host, port, value: `${host}:${port}` }
}

/**
 * @param {string[]} custom
 * @returns {{ label: string, value: string, custom?: boolean }[]}
 */
export function mergeServerList (custom = []) {
  const seen = new Set()
  /** @type {{ label: string, value: string, custom?: boolean }[]} */
  const out = []
  for (const row of DEFAULT_SYNCPLAY_SERVERS) {
    if (seen.has(row.value)) continue
    seen.add(row.value)
    out.push({ ...row, custom: false })
  }
  for (const raw of custom || []) {
    const parsed = parseServerAddress(raw)
    if (!parsed || seen.has(parsed.value)) continue
    seen.add(parsed.value)
    out.push({ label: parsed.value, value: parsed.value, custom: true })
  }
  return out
}

/**
 * Saved history only — every entry is deletable.
 * @param {string[]} custom
 */
export function mergeStringList (custom = []) {
  const seen = new Set()
  /** @type {{ label: string, value: string, custom?: boolean }[]} */
  const out = []
  for (const raw of custom || []) {
    const v = String(raw || '').trim()
    if (!v || seen.has(v.toLowerCase())) continue
    seen.add(v.toLowerCase())
    out.push({ label: v, value: v, custom: true })
  }
  return out
}

/**
 * Upsert a trimmed value into a string list (max 24).
 * @param {string[]} list
 * @param {string} value
 */
export function rememberInList (list, value) {
  const v = String(value || '').trim()
  if (!v) return Array.isArray(list) ? [...list] : []
  const next = [v, ...(list || []).filter((x) => String(x).trim().toLowerCase() !== v.toLowerCase())]
  return next.slice(0, 24)
}

/**
 * @param {string[]} list
 * @param {string} value
 */
export function removeFromList (list, value) {
  const v = String(value || '').trim().toLowerCase()
  return (list || []).filter((x) => String(x).trim().toLowerCase() !== v)
}
