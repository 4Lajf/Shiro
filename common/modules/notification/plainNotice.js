/**
 * The plain form of a feed notice. rss.js is upstream's file, kept byte for byte, and it words its notices like an advert ("The wait
 * is over! … this season is now ready to binge!"). This rewrites those lines as they are queued (notification/manager.js
 * `queueNotification`); every other notice passes through as it is.
 */

/**
 * @param {unknown} message
 * @returns {unknown} the plain sentence for one of rss.js's lines, else the message unchanged
 */
export function plainNoticeMessage (message) {
  if (typeof message !== 'string') return message
  const said = /^(The wait is over! )?(.+ \((?:Sub|Dub)\)) (is out(, this season is now ready to binge)?|is now ready to binge)!$/.exec(message)
  if (!said) return message
  const [, , subject, verb, lastOne] = said
  if (verb === 'is now ready to binge') return subject.startsWith('Batch ') ? `All episodes ${subject.slice('Batch '.length)} are out.` : `${subject} is out.`
  return lastOne ? `${subject} is out. It is the last one of the season.` : `${subject} is out.`
}

/**
 * @template T
 * @param {T} notification a notification payload
 * @returns {T} the same payload with a plain message
 */
export function plainNotice (notification) {
  const message = /** @type {any} */ (notification)?.message
  const plain = plainNoticeMessage(message)
  return plain === message ? notification : { ...notification, message: plain }
}
