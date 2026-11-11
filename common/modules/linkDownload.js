/**
 * A download asked for by a link opened outside the app: a `magnet:` link on a web page, or `shiru://torrent/...` (security audit
 * 2026-11-11, row 9). Any page can carry such a link and one click was enough to add its torrent. Two rules:
 * - only a magnet link that names its torrent's fingerprint is accepted (never a web address, a local path or a bare word);
 * - the viewer is asked first, and nothing is added unless they say so.
 * What the viewer does inside the app (pasting a magnet, opening a .torrent file) is their own act and is not asked about.
 *
 * Pure: the caller gives the question's display (`show`) and what adds the download (`add`).
 */

const FINGERPRINT = /[?&]xt=urn:btih:([0-9a-f]{40}|[a-z2-7]{32})(?=&|$)/i

/**
 * The magnet link an outside link names, or null when it names anything else.
 * @param {unknown} text what arrived: a magnet link, or the part after `shiru://torrent/` (possibly percent-encoded)
 * @returns {{ magnet: string, hash: string, name: string } | null}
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
  return { magnet: value, hash: fingerprint[1].toLowerCase(), name }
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
    description: `${link.name || link.hash}. A link outside Shiru asked to add it.`,
    duration: 60_000,
    action: { label: 'Add', onClick: () => add(link.magnet) },
    cancel: { label: "Don't add", onClick: () => {} }
  })
  return 'asked'
}
