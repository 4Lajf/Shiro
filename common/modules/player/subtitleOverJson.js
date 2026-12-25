/**
 * The engine on Android and the page speak in JSON, which makes an object of bytes that nobody can read as a file any more. So a subtitle
 * file crosses as base64. It is not decoded before: the Node of the Android app knows no old encodings.
 */

/** For the engine: a message to the page. @template T @param {T} message @returns {T} */
export function packSubtitle (message) {
  const file = message?.type === 'subtitleFile' ? message.data : null
  if (!(file?.data instanceof Uint8Array)) return message
  const { buffer, byteOffset, byteLength } = file.data
  return { ...message, data: { name: file.name, base64: Buffer.from(buffer, byteOffset, byteLength).toString('base64') } }
}

/** For the page: the file as the engine had it. @param {any} file */
export function unpackSubtitle (file) {
  if (typeof file?.base64 !== 'string') return file
  const text = atob(file.base64)
  const data = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) data[i] = text.charCodeAt(i)
  return { name: file.name, data }
}
