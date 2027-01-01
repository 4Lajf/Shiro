/**
 * A download asked for by a link opened outside the app: a `magnet:` link on a web page, or `shiro://torrent/...` (security audit
 * 2026-11-11, row 9). Any page can carry such a link and one click was enough to add its torrent. Two rules:
 * - only a magnet link that names its torrent's fingerprint is accepted (never a web address, a local path or a bare word);
 * - what is added is a magnet built anew from that fingerprint, the name and the link's ordinary trackers (http, https, udp,
 *   on a public host: never this computer or the viewer's own network).
 *   Nothing else a link can carry is passed on: no address to fetch the torrent from, no web seed, no peer address, no file
 *   choice;
 * - the viewer is asked first, and nothing is added unless they say so.
 * What the viewer does inside the app (pasting a magnet, opening a .torrent file) is their own act and is not asked about.
 *
 * Pure: the caller gives the question's display (`show`) and what adds the download (`add`).
 */
import { isPublicInternetHost } from './publicHost.js'
import { expectedInfoHashMagnet, resolveVerifiedTorrentStagePayload } from './seasonal/grab/torrentPayload.js'

const FINGERPRINT = /[?&]xt=urn:btih:([0-9a-f]{40}|[a-z2-7]{32})(?=&|$)/i
const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567'

/** A fingerprint in its 40-character form (the 32-letter form names the same 20 bytes). @param {string} fingerprint */
function hex40 (fingerprint) {
  const text = fingerprint.toLowerCase()
  if (text.length === 40) return text
  let bits = ''
  for (const letter of text) bits += BASE32.indexOf(letter).toString(2).padStart(5, '0')
  let hex = ''
  for (let i = 0; i < 160; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16)
  return hex
}

/**
 * Whether a host is this computer or sits on the viewer's own network: every address that is not one of the public internet (also one
 * written as a number, or carried inside an IPv6 one), `localhost` and names that only a home or office network answers (`nas.local`,
 * `router`). A tracker there is no tracker of a public release: an outside link naming one would make the app send requests to the
 * viewer's router or to a program on this computer (security audit 2026-11-12). A name whose ending is not one of the public internet's
 * (`my.router`, `x.svc`, `x.test`) is taken for the viewer's own network too.
 * Stated limit: a name is never looked up. A public name that answers with a private address gets one request the app cannot
 * see the target of, after the viewer chose "Add": the same as any tracker in a torrent's own list.
 * @param {unknown} hostname a URL's host, with or without the brackets of an IPv6 address
 */
export const isOwnNetworkHost = (hostname) => !isPublicInternetHost(hostname)

/**
 * The link's trackers that are ordinary tracker addresses (http, https or udp) on a public host, in its order, without repeats.
 * @param {string} magnet
 */
function ordinaryTrackers (magnet) {
  const out = []
  for (const match of magnet.matchAll(/[?&]tr(?:\.\d+)?=([^&]*)/gi)) {
    let value = ''
    try { value = decodeURIComponent(match[1].replace(/\+/g, ' ')).trim() } catch { continue }
    let address = null
    try { address = new URL(value) } catch { continue }
    if (!['http:', 'https:', 'udp:'].includes(address.protocol) || !address.hostname || address.username || address.password) continue
    // Judged as the address reader gives the host and as the link wrote it (the reader tidies "1.1.1.1." into "1.1.1.1").
    const written = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/?#]*@)?(\[[^\]]*\]|[^:/?#]*)/i.exec(value)?.[1] || ''
    if (isOwnNetworkHost(address.hostname) || isOwnNetworkHost(written)) continue
    if (!out.includes(value)) out.push(value)
  }
  return out
}

/**
 * The magnet link an outside link names, or null when it names anything else.
 * @param {unknown} text what arrived: a magnet link, or the part after `shiro://torrent/` (possibly percent-encoded)
 * @returns {{ magnet: string, hash: string, name: string } | null} `magnet`: the magnet to add, built anew; `hash`: the
 *   fingerprint in its 40-character form
 */
export function linkedMagnet (text) {
  let value = typeof text === 'string' ? text.trim() : ''
  if (!value) return null
  if (!/^magnet:/i.test(value) && /^magnet%3a/i.test(value)) {
    try { value = decodeURIComponent(value) } catch { return null }
  }
  if (!/^magnet:\?/i.test(value)) return null
  const fingerprint = FINGERPRINT.exec(value)
  if (!fingerprint) return null
  let name = ''
  const named = /[?&]dn=([^&]*)/i.exec(value)
  if (named) {
    try { name = decodeURIComponent(named[1].replace(/\+/g, ' ')) } catch { name = '' }
  }
  // One line of plain text, however the link wrote it.
  // eslint-disable-next-line no-control-regex
  name = name.replace(/[\u0000-\u001F\u007F]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120)
  const hash = hex40(fingerprint[1])
  // Built anew (torrentPayload.js): the fingerprint, the name, at most 24 ordinary trackers.
  return { magnet: expectedInfoHashMagnet(hash, { title: name, trackers: ordinaryTrackers(value) }), hash, name }
}

/**
 * A fingerprint in a form a person can compare by eye: its first 8 and last 4 characters ("c12fe1c0…a88a"). The whole 40 are a
 * string nobody reads; they are the hover text, what a click on the short form copies, and what is written out with "Show Error
 * Details" on (owner 2026-11-11: raw details behind that one switch).
 * @param {string} fingerprint
 */
export function shortFingerprint (fingerprint) {
  const text = String(fingerprint || '')
  return text.length > 14 ? `${text.slice(0, 8)}…${text.slice(-4)}` : text
}

/**
 * Ask before adding a download an outside link asked for. Nothing is added until the viewer chooses "Add"; a link that is not a
 * magnet link is refused and said so.
 * The question's `description` is its text as one line; `name` and `fingerprint` (`{ short, full, shown }`) are the same text in
 * parts, for a display that can put the whole fingerprint behind the short one (components/LinkQuestionText.svelte).
 * @param {unknown} text the link (see `linkedMagnet`)
 * @param {{ add: (magnet: string) => void, show: any, details?: boolean }} how `show`: the app's toast (`show(title, options)`,
 *   `show.error`); `details`: "Show Error Details" is on, the whole fingerprint is written out
 * @returns {'asked' | 'refused'}
 */
export function askLinkDownload (text, { add, show, details = false }) {
  const link = linkedMagnet(text)
  if (!link) {
    show.error?.("Shiro didn't add that link", { description: 'Only magnet links can be added from outside the app.', duration: 10_000 })
    return 'refused'
  }
  show('Add this download?', {
    // The code (the download's fingerprint) is what the download really is; the name is only what the link calls it.
    description: `${link.name ? `${link.name}. ` : ''}Download code ${details ? link.hash : shortFingerprint(link.hash)}. A link outside Shiro asked to add it.`,
    name: link.name,
    fingerprint: { short: shortFingerprint(link.hash), full: link.hash, shown: details ? link.hash : shortFingerprint(link.hash) },
    duration: 60_000,
    action: { label: 'Add', onClick: () => add(link.magnet) },
    cancel: { label: "Don't add", onClick: () => {} }
  })
  return 'asked'
}

/**
 * The app's own download from a notification's button (ownLinks.js): what is handed to the engine.
 * With the fingerprint the button was shown for, the verified way (torrentPayload.js): a .torrent address is fetched and used
 * only when it is that very torrent; when it is not, or does not answer, a magnet for the fingerprint. A link that names another
 * torrent than the fingerprint hands over nothing. A button that states no fingerprint hands its link on as the app's Inbox does.
 * @param {unknown} link the button's link: a magnet or a .torrent address
 * @param {unknown} hash the fingerprint (40 characters), or nothing
 * @param {{ resolve?: typeof resolveVerifiedTorrentStagePayload, trackers?: unknown[] }} [how]
 * @returns {Promise<Uint8Array | string>} '' when nothing may be added
 */
export async function ownDownload (link, hash, { resolve = resolveVerifiedTorrentStagePayload, trackers = [] } = {}) {
  if (!hash) return typeof link === 'string' ? link.trim() : ''
  const resolved = await resolve(link, hash, { trackers })
  return resolved?.payload || ''
}
