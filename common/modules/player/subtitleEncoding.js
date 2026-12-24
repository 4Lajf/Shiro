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
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return read('utf-8')

  // Below 0xC0 only these can be Polish letters (in Windows-1250 or ISO-8859-2), and these the signs that stand beside them.
  const lowLetters = [0xa3, 0xaf, 0xb3, 0xbf, 0xb9, 0x9c, 0x9f, 0xa5, 0x8c, 0x8f, 0xb1, 0xb6, 0xbc, 0xa1, 0xa6, 0xac]
  const lowSigns = [0x82, 0x84, 0x85, 0x91, 0x92, 0x93, 0x94, 0x96, 0x97, 0xa0, 0xab, 0xbb]

  // UTF-8, also with a few damaged bytes (a file cut in the middle of a letter): only those are lost then.
  const utf8 = read('utf-8')
  const damaged = (utf8.match(/\ufffd/g) || []).length
  // Neighbours in a Windows-1250 file ("ÓŁ", "ĘŻ", "ć…") can happen to be UTF-8 too, for a sign of another script. Such a sign right
  // beside a Latin letter speaks against UTF-8, the others for it.
  let good = 0
  let byChance = 0
  const isLatinAt = (at) => /[a-z]/i.test(utf8[at] || '') && !(utf8[at - 1] === '\\' && /[Nnh]/.test(utf8[at])) // not the N of an .ass line break
  for (let i = 0; i < utf8.length && good <= damaged; i++) {
    if (utf8.charCodeAt(i) < 0x80 || utf8[i] === '\ufffd') continue
    const code = utf8.codePointAt(i)
    const end = code > 0xffff ? i + 2 : i + 1
    // What Ć Ę Ń Ó ć ę ń ó start as UTF-8, followed by nothing but Polish letters, quotes and dashes.
    const rare = code >= 0x4c0 && code <= 0x4ff
    const otherScript = (code >= 0x180 && code <= 0x1bf) || (code >= 0x280 && code <= 0x2bf) || (code >= 0x440 && code <= 0x47f) || rare || (code >= 0x6000 && code <= 0x6fff) || (code >= 0xa000 && code <= 0xafff) || code >= 0x40000
    const polishBytes = otherScript && new TextEncoder().encode(utf8.slice(i, end)).slice(1).every((byte) => lowLetters.indexOf(byte) !== -1 || lowSigns.indexOf(byte) !== -1)
    const alone = !(utf8.charCodeAt(i - 1) >= 0x80) && !(utf8.charCodeAt(end) >= 0x80)
    if (polishBytes && (isLatinAt(i - 1) || isLatinAt(end) || (rare && alone))) byChance++
    else good++
    i = end - 1
  }
  if (good > damaged || (!damaged && !byChance)) return utf8

  let high = 0
  for (const byte of bytes) if (byte > 0x7f) high++
  // Japanese: only a real Shift_JIS file decodes without a fault into kana and kanji.
  try {
    const text = new TextDecoder('shift_jis', { fatal: true }).decode(bytes)
    if (/[\u3040-\u30ff]/.test(text) && (text.match(/[\u3000-\u30ff\u4e00-\u9fff\uff01-\uff5e]/g) || []).length * 3 > high) return text
  } catch {}

  // Korean and Chinese pair their bytes; the second one is often between A1 and BF, where Cyrillic text has only і ї є ґ ё.
  const cyrillicLow = [0xa1, 0xa2, 0xa5, 0xa8, 0xaa, 0xaf, 0xb2, 0xb3, 0xb4, 0xb8, 0xba, 0xbf]
  if (high >= 12 && bytes.filter((byte) => byte >= 0xa1 && byte <= 0xbf && cyrillicLow.indexOf(byte) === -1).length > high * 0.05) {
    for (const [label, letters] of [['euc-kr', /[\uac00-\ud7a3]/g], ['gbk', /[\u4e00-\u9fff\u3000-\u303f\uff01-\uff5e]/g]]) {
      try {
        const text = new TextDecoder(label, { fatal: true }).decode(bytes)
        if ((text.match(letters) || []).length * 2 >= high * 0.8) return text
      } catch {}
    }
  }

  // The rest is one byte per letter. Each accented byte is looked at beside its neighbours, because an .ass file is mostly
  // plain letters whatever its language, and because the same byte is ż in Polish and ¿ in Spanish.
  const isLatin = (byte) => (byte >= 0x41 && byte <= 0x5a) || (byte >= 0x61 && byte <= 0x7a)
  const isUpper = (byte) => byte >= 0x41 && byte <= 0x5a
  const isLetter = (byte) => isLatin(byte) || byte >= 0xc0
  const has = (list, byte) => list.indexOf(byte) !== -1
  let accented = 0
  let cyrillic = 0
  let cyrillicInRow = 0
  let besideLatin = 0
  const fits = { 'windows-1250': 0, 'iso-8859-2': 0 } // bytes that are a Polish letter where they stand
  const sure = { 'windows-1250': 0, 'iso-8859-2': 0 } // of those, the ones that are hardly anything else
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i]
    if (byte < 0xc0 && !has(lowLetters, byte)) continue
    const before = bytes[i - 2] === 0x5c ? 0x20 : bytes[i - 1] || 0 // \N and \h are line breaks and spaces of an .ass file
    const after = bytes[i + 1] || 0
    const startsWord = !isLetter(before) && before < 0x80
    const endsWord = !isLetter(after) && (after < 0x80 || !has(lowLetters, after))
    accented++
    if (byte >= 0xc0) {
      cyrillic++
      if (before >= 0xc0 || after >= 0xc0) cyrillicInRow++
      if (isLatin(before) || isLatin(after)) besideLatin++
    }
    const inWord = isLatin(before) || isLatin(after)
    const besideLetter = isLetter(before) || isLetter(after)
    if (has([0xea, 0xe6, 0xf1, 0xf3, 0xc6, 0xca, 0xd1, 0xd3], byte)) { // ę ć ń ó, the same in both encodings
      const known = has([0xea, 0xe6, 0xca, 0xc6, 0xf1, 0xd1], byte) && endsWord && !startsWord // French, Danish and Spanish do not end words in ê, æ or ñ
      for (const label of Object.keys(fits)) { fits[label]++; if (known) sure[label]++ }
    } else if (byte === 0xb3 || byte === 0xa3 || byte === 0xbf || byte === 0xaf) { // ł Ł ż Ż, or ³ £ ¿ ¯
      if ((byte === 0xbf && startsWord && isUpper(after)) || (byte === 0xa3 && !isLetter(after) && !isLetter(before))) continue
      if (byte === 0xb3 && endsWord && (before === 0x6d || before === 0x4d)) continue // m³
      for (const label of Object.keys(fits)) { fits[label]++; if ((byte === 0xb3 && inWord) || (byte === 0xbf && (isLatin(before) || (after === 0x65 && !isLetter(bytes[i + 2] || 0)))) || ((byte === 0xa3 || byte === 0xaf) && (isLetter(after) || (isLetter(before) && !(after >= 0x30 && after <= 0x39))))) sure[label]++ } // £ stands before a number, and "że" is no Spanish word after ¿
    } else if (has([0xb9, 0x9c, 0x9f, 0xa5, 0x8c, 0x8f], byte)) { // ą ś ź Ą Ś Ź
      fits['windows-1250']++
      const french = (byte === 0x9c || byte === 0x8c) && has([0x75, 0x55, 0x69, 0x49, 0x64, 0x44], after) // cœur, œil, œdème
      if (besideLetter && !french) sure['windows-1250']++
    } else if (has([0xb1, 0xb6, 0xbc, 0xa1, 0xa6, 0xac], byte)) { // the same letters in ISO-8859-2
      if (byte === 0xa1 && startsWord) continue // ¡
      fits['iso-8859-2']++
      if (besideLetter) sure['iso-8859-2']++
    }
  }
  // Cyrillic letters stand beside each other and never beside a Latin one.
  if (cyrillicInRow > 0 && cyrillic >= accented * 0.5 && besideLatin <= cyrillic * 0.1) return read('windows-1251')
  const polish = fits['iso-8859-2'] > fits['windows-1250'] ? 'iso-8859-2' : 'windows-1250'
  // A few plain signs are enough when nearly every letter fits; many signs outweigh a foreign name in every fourth line.
  const share = sure[polish] >= accented * 0.2 ? 0.7 : 0.9
  return read(sure[polish] > 0 && fits[polish] >= accented * share ? polish : 'windows-1252')
}
