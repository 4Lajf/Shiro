/**
 * A download asked for by a link opened outside the app: a `magnet:` link on a web page, or `shiru://torrent/...` (security audit
 * 2026-11-11, row 9). Any page can carry such a link and one click was enough to add its torrent. Two rules:
 * - only a magnet link that names its torrent's fingerprint is accepted (never a web address, a local path or a bare word);
 * - what is added is a magnet built anew from that fingerprint, the name and the link's ordinary trackers (http, https, udp).
 *   Nothing else a link can carry is passed on: no address to fetch the torrent from, no web seed, no peer address, no file
 *   choice;
 * - the viewer is asked first, and nothing is added unless they say so.
 * What the viewer does inside the app (pasting a magnet, opening a .torrent file) is their own act and is not asked about.
 *
 * Pure: the caller gives the question's display (`show`) and what adds the download (`add`).
 */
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

/** The link's trackers that are ordinary tracker addresses (http, https or udp), in its order, without repeats. @param {string} magnet */
function ordinaryTrackers (magnet) {
  const out = []
  for (const match of magnet.matchAll(/[?&]tr(?:\.\d+)?=([^&]*)/gi)) {
    let value = ''
    try { value = decodeURIComponent(match[1].replace(/\+/g, ' ')).trim() } catch { continue }
    let address = null
    try { address = new URL(value) } catch { continue }
    if (!['http:', 'https:', 'udp:'].includes(address.protocol) || !address.hostname || address.username || address.password) continue
    if (!out.includes(value)) out.push(value)
  }
  return out
}

/**
 * The magnet link an outside link names, or null when it names anything else.
 * @param {unknown} text what arrived: a magnet link, or the part after `shiru://torrent/` (possibly percent-encoded)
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
 * Ask before adding a download an outside link asked for. Nothing is added until the viewer chooses "Add"; a link that is not a
 * magnet link is refused and said so.
 * @param {unknown} text the link (see `linkedMagnet`)
 * @param {{ add: (magnet: string) => void, show: any }} how `show`: the app's toast (`show(title, options)`, `show.error`)
 * @returns {'asked' | 'refused'}
 */
export function askLinkDownload (text, { add, show }) {
  const link = linkedMagnet(text)
  if (!link) {
    show.error?.("Shiru didn't add that link", { description: 'Only magnet links can be added from outside the app.', duration: 10_000 })
    return 'refused'
  }
  show('Add this download?', {
    // The fingerprint is what the download really is; the name is only what the link calls it.
    description: `${link.name ? `${link.name}. ` : ''}Fingerprint ${link.hash}. A link outside Shiru asked to add it.`,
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
