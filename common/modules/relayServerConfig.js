/**
 * Pure configuration & input-parsing helpers for a Download Server
 * (a personal remote download server accessed with an invite pass).
 *
 * Zero Node or browser imports so it is shared cleanly between Settings UI,
 * renderer modules, the background worker, and Node selftests.
 */

const TOKEN_RX = /^[A-Za-z0-9_-]{6,64}$/
const FRIEND_PATH_RX = /\/(?:api\/)?f\/([A-Za-z0-9_-]{6,64})(?:[/?#]|$)/i
const FULL_INVITE_HOST_RX = /^(?:https?:\/\/|(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\/|[^/\s]+\.[^/\s]+(?::\d+)?\/)/i

export const DEFAULT_RELAY_SERVER_SETTINGS = Object.freeze({
  enabled: true,
  url: '',
  token: '',
  fallbackP2p: false
})

/**
 * Normalize a download server base URL (`https://downloads.example.com`).
 * Accepts bare hostnames like `downloads.example.com` (defaults to `https://`, or `http://` for loopback).
 * Rejects bare relative paths such as `/f/AbCd1234`.
 * Strips credentials, query strings, hashes, trailing slashes, and any `/f/<token>` suffix.
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeRelayServerUrl (raw) {
  let text = String(raw || '').trim()
  if (!text || text.startsWith('/')) return ''
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    const isLocal = /^(?:localhost|127\.0\.0\.1|\[::1\])(?:[:/]|$)/i.test(text)
    text = `${isLocal ? 'http' : 'https'}://${text}`
  }
  try {
    const u = new URL(text)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return ''
    if (!u.hostname) return ''
    const host = u.hostname.toLowerCase()
    const isLocalHost = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]'
    if (!isLocalHost && !host.includes('.')) return ''
    u.username = ''
    u.password = ''
    u.search = ''
    u.hash = ''
    let pathname = u.pathname.replace(/\/+$/, '')
    // Strip an invite or share/API path if the user pasted a full link into the server box.
    pathname = pathname.replace(/\/(?:api\/)?f\/[A-Za-z0-9_-]{6,64}.*$/i, '')
    return `${u.origin}${pathname}`
  } catch {
    return ''
  }
}

/**
 * Extract a pass code from either a bare code (`AbCd1234`), `/f/AbCd1234`,
 * or a full invite link (`https://downloads.example.com/f/AbCd1234`). Returns `''` if invalid.
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeRelayPassToken (raw) {
  const text = String(raw || '').trim()
  if (!text) return ''
  const pathMatch = FRIEND_PATH_RX.exec(text)
  if (pathMatch) return pathMatch[1]
  const stripped = text.replace(/^\/+(?:api\/)?f\/+/i, '').replace(/\/+$/, '')
  return TOKEN_RX.test(stripped) ? stripped : ''
}

/**
 * True when `raw` looks like a complete invite link carrying BOTH a server host and `/f/<token>`.
 * Bare paths like `/f/AbCd1234` return `false`.
 * @param {unknown} raw
 * @returns {boolean}
 */
export function isFullRelayInviteLink (raw) {
  const text = String(raw || '').trim()
  if (!text || text.startsWith('/')) return false
  return FULL_INVITE_HOST_RX.test(text) && FRIEND_PATH_RX.test(text) && Boolean(normalizeRelayServerUrl(text))
}

/**
 * Parse user-entered Server URL and Access Pass fields together.
 * If a full invite link (`https://downloads.example.com/f/<token>`) is entered in either field,
 * both the server URL and the pass code from that link take precedence over stale values in the other field.
 * @param {unknown} rawUrl
 * @param {unknown} rawToken
 * @param {{ sourceField?: 'url' | 'token' }} [opts]
 * @returns {{ url: string, token: string }}
 */
export function parseRelayServerInput (rawUrl, rawToken, { sourceField } = {}) {
  const urlText = String(rawUrl || '').trim()
  const tokenText = String(rawToken || '').trim()

  const urlHasInvite = isFullRelayInviteLink(urlText)
  const tokenHasInvite = isFullRelayInviteLink(tokenText)

  if (sourceField === 'url' && urlHasInvite) {
    return {
      url: normalizeRelayServerUrl(urlText),
      token: normalizeRelayPassToken(urlText)
    }
  }
  if (sourceField === 'token' && tokenHasInvite) {
    return {
      url: normalizeRelayServerUrl(tokenText),
      token: normalizeRelayPassToken(tokenText)
    }
  }

  // Without an explicit sourceField, prefer a complete invite link over a stale opposite field.
  if (urlHasInvite && !tokenHasInvite) {
    return {
      url: normalizeRelayServerUrl(urlText),
      token: normalizeRelayPassToken(urlText)
    }
  }
  if (tokenHasInvite && !urlHasInvite) {
    return {
      url: normalizeRelayServerUrl(tokenText),
      token: normalizeRelayPassToken(tokenText)
    }
  }

  let url = normalizeRelayServerUrl(urlText)
  let token = normalizeRelayPassToken(tokenText)

  if (!token && urlText) {
    const fromUrl = FRIEND_PATH_RX.exec(urlText)
    if (fromUrl) token = fromUrl[1]
  }
  if (!url && tokenHasInvite) {
    url = normalizeRelayServerUrl(tokenText)
  }

  return { url, token }
}

/**
 * Translate raw Download Server / transport error strings into plain viewer copy (R12: no HTTP codes,
 * no Node socket errors, no internal server keys or millisecond counts).
 * @param {unknown} raw
 * @returns {string}
 */
export function plainRelayError (raw) {
  const text = String(raw instanceof Error ? raw.message : (raw ?? '')).trim()
    .replace(/^Download server:\s*/i, '')
    .trim()
  if (!text) return 'The download server ran into a problem.'
  if (/private releases are not supported/i.test(text)) return 'Private releases are not supported with this pass. Turn on regular downloads on error in Settings to get them directly.'
  if (/no playable video file was found/i.test(text)) return 'The server finished, but no playable video file was found.'
  if (/no safe downloadable files/i.test(text)) return 'No safe files matched this request on the download server.'
  if (/already writing this file|already at this place/i.test(text)) return 'A file is already saved in that folder.'
  if (/not configured/i.test(text)) return 'Set up your download server in Settings first.'
  if (/pass_inactive|expired or revoked|revoked|expired|\b403\b/i.test(text)) return 'This access pass is expired or no longer active.'
  if (/not_found|not found|\b404\b|\b410\b|no longer available/i.test(text)) return 'This access pass or transfer could not be found on the server.'
  if (/quota|limit|capped|too large|max.?size|slots/i.test(text)) return 'This access pass has reached its server limit.'
  if (/timed out|timeout|ETIMEDOUT|ESOCKETTIMEDOUT/i.test(text)) return 'The download server took too long to respond.'
  if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|ECONNRESET|socket hang up|lost connection|could not reach/i.test(text)) return 'Could not reach the download server. Check the address and your connection.'
  if (/web page instead of the file/i.test(text)) return 'The download server returned an unexpected response instead of the video file.'
  if (/invalid url|unsupported protocol/i.test(text)) return 'Check the download server address in Settings.'
  if (/bytes are on the disk|ended early|sent \d+ bytes/i.test(text)) return 'The transfer was interrupted before the file finished. Try again.'
  if (/returned no files/i.test(text)) return 'The download server could not find any files for this release.'
  if (/stopped this transfer/i.test(text)) return 'The download server stopped this transfer.'
  // Never pass raw HTTP codes, Node error codes, internal snake_case keys, or ms counts to viewers.
  if (/\b(?:HTTP\s*\d{3}|CDN|E[A-Z]{4,}|getaddrinfo|\d+ms)\b|^[a-z0-9]+_[a-z0-9_]+$/i.test(text)) {
    return 'The download server could not complete this request. Try again in a moment.'
  }
  return text
}

/**
 * Normalize a persisted `settings.relayServer` object with safe defaults.
 * @param {unknown} raw
 * @returns {{ enabled: boolean, url: string, token: string, fallbackP2p: boolean }}
 */
export function normalizeRelayServerConfig (raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const { url, token } = parseRelayServerInput(src.url, src.token)
  return {
    enabled: src.enabled !== false,
    url,
    token,
    fallbackP2p: src.fallbackP2p === true
  }
}

/**
 * True when a Download Relay Server is enabled and has both a valid URL and Friend Pass token.
 * @param {unknown} raw
 * @returns {boolean}
 */
export function isRelayServerConfigured (raw) {
  const cfg = normalizeRelayServerConfig(raw)
  return Boolean(cfg.enabled && cfg.url && cfg.token)
}
