import { createHash } from 'node:crypto'

/**
 * The file name a notification's picture is kept under, inside the app's own picture folder (app.js `getImage`).
 *
 * It used to be built from the last part of the picture's address and the notification's id, both of which come from the
 * page. On Windows a backslash is a folder separator, so an address ending in `..\..\name` put the file outside that folder
 * (security audit 2026-11-12; it needs script in the page to send such an address). The name is now made here from a
 * fingerprint of the two, with one of a few picture endings: nothing of the address is used as a path.
 * @param {unknown} id @param {unknown} url
 * @returns {string} letters, digits and one dot
 */
export function notificationImageName (id, url, wideScreen) {
  const address = String(url ?? '')
  const last = address.split(/[?#]/)[0].split(/[\\/]/).pop() || ''
  const ending = (/\.([A-Za-z0-9]{1,5})$/.exec(last)?.[1] || '').toLowerCase()
  const kept = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(ending) ? ending : 'png'
  const variant = typeof wideScreen === 'boolean' ? `\n${wideScreen ? 'wide' : 'square'}` : ''
  return `${createHash('sha256').update(`${String(id ?? '')}\n${address}${variant}`).digest('hex').slice(0, 32)}.${kept}`
}
