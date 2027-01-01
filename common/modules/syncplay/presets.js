/** Built-in Syncplay public servers (official syncplay.pl cluster). */
export const DEFAULT_SYNCPLAY_SERVERS = [
  { label: 'syncplay.pl:8996 (France)', value: 'syncplay.pl:8996' },
  { label: 'syncplay.pl:8997 (France)', value: 'syncplay.pl:8997' },
  { label: 'syncplay.pl:8998 (France)', value: 'syncplay.pl:8998' },
  { label: 'syncplay.pl:8999 (France)', value: 'syncplay.pl:8999' }
]

/**
 * Format host + port, re-bracketing bare IPv6 addresses so URLs and reconnect fields stay valid.
 * @param {string} host
 * @param {number} [port]
 */
export function formatServerAddress (host, port = 8997) {
  const h = String(host || '').trim()
  const p = Number(port) || 8997
  if (!h) return ''
  return h.includes(':') && !h.startsWith('[') ? `[${h}]:${p}` : `${h}:${p}`
}

/**
 * @param {string} raw
 * @returns {{ host: string, port: number, value: string } | null}
 */
export function parseServerAddress (raw) {
  const s = String(raw || '').trim()
  if (!s) return null
  // host:port or [ipv6]:port
  let host = s
  let port = 8997
  const ipv6 = s.match(/^\[([^\]]+)\](?::(\d{1,5}))?$/)
  if (ipv6) {
    host = ipv6[1].trim()
    port = ipv6[2] ? Number(ipv6[2]) : 8997
    if (!host) return null
    return { host, port, value: `[${host}]:${port}` }
  }
  const m = s.match(/^(.*?):(\d{1,5})$/)
  if (m) {
    host = m[1].trim()
    port = Number(m[2]) || 8997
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
 * The password field after the server field was left, or an invite filled it in: the one saved for that server. While it is still the
 * same server, what is typed stays (it is saved only once connected); one typed for another server is never kept for this one.
 * @param {string} server what the server field holds
 * @param {Record<string, string>} saved passwords by server
 * @param {{ server: string, password: string }} [typed] what the password field holds, and the server it was filled for
 * @returns {{ server: string, password: string }}
 */
export function passwordForServer (server, saved = {}, typed = { server: '', password: '' }) {
  const value = parseServerAddress(server)?.value || ''
  return value && value === typed.server ? typed : { server: value, password: saved?.[value] || '' }
}

/**
 * Saved history only; every entry is deletable.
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
