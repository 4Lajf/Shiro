/**
 * Turns the bytes of a subtitle file into text. Many Polish subtitles are still saved as Windows-1250 (or ISO-8859-2);
 * read as UTF-8 they lose every ą, ę and ł.
 *
 * Self-contained on purpose: the phone page of the PC host runs this very function in the browser (dropPage.js puts its
 * source into the page), so it must not use anything outside itself.
 *
 * @param {Uint8Array | ArrayBuffer | null | undefined} input
 * @returns {string}
 */
export function decodeSubtitleBytes (input) {
  if (!input || !input.byteLength) return ''
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  const read = (label, from = 0) => new TextDecoder(label).decode(from ? bytes.subarray(from) : bytes)
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return read('utf-16le', 2)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return read('utf-16be', 2)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {}

  const count = new Array(256).fill(0)
  for (const byte of bytes) count[byte]++
  const sum = (codes) => codes.reduce((total, code) => total + count[code], 0)
  let high = 0
  for (let code = 0x80; code < 0x100; code++) high += count[code]
  let letters = 0
  for (let code = 0x41; code <= 0x7a; code++) letters += count[code]

  // Japanese: only a real Shift_JIS file decodes without a fault and is full of kana.
  try {
    const text = new TextDecoder('shift_jis', { fatal: true }).decode(bytes)
    if ((text.match(/[\u3040-\u30ff]/g) || []).length * 4 > high) return text
  } catch {}

  // Quotes, dashes and the like (0x82-0x97, 0xA0, 0xAB, 0xBB) say nothing about the language.
  const marks = sum([0x82, 0x84, 0x85, 0x91, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0xa0, 0xab, 0xbb])
  const accented = high - marks
  const shared = [0xe6, 0xea, 0xb3, 0xf1, 0xf3, 0xbf, 0xc6, 0xca, 0xa3, 0xd1, 0xd3, 0xaf] // ć ę ł ń ó ż
  const windows = sum([0xb9, 0x9c, 0x9f, 0xa5, 0x8c, 0x8f]) // ą ś ź as Windows-1250 has them
  const iso = sum([0xb1, 0xb6, 0xbc, 0xa1, 0xa6, 0xac]) // the same letters in ISO-8859-2
  if (accented > 0 && sum(shared) + Math.max(windows, iso) >= accented * 0.9) return read(iso > windows ? 'iso-8859-2' : 'windows-1250')
  // Cyrillic: nearly every letter is above 0x7F, and the text is not Latin with accents.
  if (sum(Array.from({ length: 64 }, (_, i) => 0xc0 + i)) > letters) return read('windows-1251')
  return read('windows-1252')
}
