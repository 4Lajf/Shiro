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

  // UTF-8, also with a few damaged bytes (a file cut in the middle of a letter): only those are lost then.
  const utf8 = read('utf-8')
  const damaged = utf8.indexOf('\ufffd') !== -1
  // Neighbours in a file of Windows-1250 or ISO-8859-2 can happen to be UTF-8 too ("MĘŻCZYZNA", "Gęś…", "ć…”"), and nearly every file has
  // some that are not. So each run of bytes above 7F is looked at by itself: one that reads as Polish letters where they stand says
  // nothing, any other either is UTF-8 or is not.
  const alphabets = [
    { small: [0xb9, 0xe6, 0xea, 0xb3, 0xf1, 0xf3, 0x9c, 0x9f, 0xbf], large: [0xa5, 0xc6, 0xca, 0xa3, 0xd1, 0xd3, 0x8c, 0x8f, 0xaf], open: [0x85, 0x96, 0x97], close: [0x92, 0x94, 0xbb] },
    { small: [0xb1, 0xe6, 0xea, 0xb3, 0xf1, 0xf3, 0xb6, 0xbc, 0xbf], large: [0xa1, 0xc6, 0xca, 0xa3, 0xd1, 0xd3, 0xa6, 0xac, 0xaf], open: [], close: [0xbb] }
  ]
  const names = 'ąćęłńóśźż'
  // Which of these letters follow each other in Polish words.
  const pairs = 'żó żą żę łą łę łó ół ęł ął ńś óż óź óś óć ęż ęź ęś ęć ść źć źń śń żń śł źł żł łć łż ąż ąź ąś ąć'.split(' ')
  const isPolishRun = (from, to) => to - from < 24 && alphabets.some(({ small, large, open, close }) => {
    const at = (i) => String.fromCharCode(bytes[i] || 0)
    const before = at(from - 2) === '\\' ? '' : at(from - 1) // the N of an .ass line break is no letter
    let word = ''
    let sizes = /[a-z]/i.test(before) ? (/[a-z]/.test(before) ? 'a' : 'A') : ''
    let i = from
    for (; i < to; i++) {
      const low = small.indexOf(bytes[i])
      const up = large.indexOf(bytes[i])
      if (low === -1 && up === -1) break
      word += names[low === -1 ? up : low]
      sizes += low === -1 ? 'A' : 'a'
    }
    if (!word) return false
    for (let k = 1; k < word.length; k++) if (pairs.indexOf(word.slice(k - 1, k + 1)) === -1) return false
    if (word.length < 3 && !/[a-z]/i.test(before + at(to)) && word !== 'ół') return false // stands alone and is no word
    const signsFrom = i
    if (i < to && open.indexOf(bytes[i]) !== -1) i++
    while (i < to && close.indexOf(bytes[i]) !== -1) i++
    if (i === to - 1 && bytes[i] === 0xa0 && /[a-z0-9]/i.test(at(to))) return /^(?:A?a*|A+)$/.test(sizes) // a space that keeps two words on one line
    if (i < to) return false
    if (signsFrom < to) return !/[a-z0-9]/i.test(at(to)) && /^(?:A?a*|A+)$/.test(sizes)
    if (/[a-z]/i.test(at(to))) sizes += /[a-z]/.test(at(to)) ? 'a' : 'A'
    return /^(?:A?a*|A+)$/.test(sizes)
  })
  // A capital of Windows-1252 with a sign behind it ("CAFÉ…", "Ó’Brien") or a small letter with two ("café…”") can be UTF-8 as well: for a
  // letter of another alphabet or a rare one of ours, which does not stand beside a plain letter. That says nothing either.
  const isWesternRun = (from, to) => {
    const lead = bytes[from]
    const isLatinAt = (i) => /[a-z]/i.test(String.fromCharCode(bytes[i] || 0)) && !(bytes[i - 1] === 0x5c && i < from)
    for (let i = from + 1; i < to; i++) if ([0x85, 0x92, 0x94, 0x96, 0x97].indexOf(bytes[i]) === -1) return false
    if (to - from === 3) return lead >= 0xe1 && lead <= 0xef && bytes[from + 1] === 0x85 && isLatinAt(from - 1)
    if (to - from !== 2) return false
    if (lead >= 0xd0 && lead <= 0xdf) return isLatinAt(from - 1) || isLatinAt(to)
    return lead >= 0xc8 && lead <= 0xcf && !isLatinAt(to) && (/[A-Z]/.test(String.fromCharCode(bytes[from - 1] || 0)) && isLatinAt(from - 1) || (lead <= 0xcb && bytes[from + 1] === 0x85))
  }
  const loose = new TextDecoder('utf-8')
  let good = 0
  let bad = 0
  let unsure = 0
  let broken = 0 // of the unsure ones, those that are no UTF-8: a file full of them is not saved by one that happens to be
  // A few thousand letters tell as much as all of a big file, which a TV would take many seconds to go through.
  for (let i = 0; i < bytes.length && good + bad + unsure < 3000; i++) {
    if (bytes[i] < 0x80) continue
    let end = i
    while (end < bytes.length && bytes[end] >= 0x80) end++
    const text = loose.decode(bytes.subarray(i, Math.min(end, i + 3000)))
    const lost = text.split('\ufffd').length - 1
    // "Ні", "Ді", "Лі" of Windows-1251 are each a sign that no subtitles are written with.
    if (isPolishRun(i, end) || isWesternRun(i, end) || /^[\u0133\u02f3\u0333\u0373]$/.test(text)) {
      unsure++
      if (lost) broken++
    } else {
      if (Array.from(text).length > lost * 2) good++
      else bad++
      if (good && !damaged) return utf8
    }
    i = end
  }
  if ((good && good >= bad + broken) || (!damaged && !unsure)) return utf8

  let high = 0
  for (const byte of bytes) if (byte > 0x7f) high++
  // Japanese: only a real Shift_JIS file decodes without a fault into kana and kanji.
  try {
    const text = new TextDecoder('shift_jis', { fatal: true }).decode(bytes)
    if (/[\u3040-\u30ff]/.test(text) && (text.match(/[\u3000-\u30ff\u4e00-\u9fff\uff01-\uff5e]/g) || []).length * 3 > high) return text
  } catch {}

  // Korean and Chinese pair their bytes; the second one is often between A1 and BF, where Cyrillic text has only і ї є ґ ё.
  const cyrillicLow = [0xa1, 0xa2, 0xa5, 0xa8, 0xaa, 0xaf, 0xb2, 0xb3, 0xb4, 0xb8, 0xba, 0xbf]
  // Nearly all of them stand side by side; a Polish letter mostly stands beside plain ones, and GBK takes such a pair for a sign too.
  let seen = 0
  let sideBySide = 0
  let between = 0
  for (let i = 0; i < bytes.length && seen < 5000; i++) {
    const byte = bytes[i]
    if (byte <= 0x7f) continue
    seen++
    if (bytes[i - 1] > 0x7f || bytes[i + 1] > 0x7f) sideBySide++
    if (byte >= 0xa1 && byte <= 0xbf && cyrillicLow.indexOf(byte) === -1) between++
  }
  // Where nearly every run of them reads as Polish letters (Cześć, Gość), that is what they are.
  const isMostlyPolish = unsure > (good + bad + unsure) * 0.9
  if (!isMostlyPolish && seen >= 12 && sideBySide > seen * 0.85 && between > seen * 0.05) {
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
  // Below 0xC0 only these can be Polish letters; the rest there are quotes, dashes, © and the like and say nothing.
  const lowLetters = [0xa3, 0xaf, 0xb3, 0xbf, 0xb9, 0x9c, 0x9f, 0xa5, 0x8c, 0x8f, 0xb1, 0xb6, 0xbc, 0xa1, 0xa6, 0xac]
  const hasQuestionMark = (from) => bytes.subarray(from, from + 400).indexOf(0x3f) !== -1
  // Greek, Hebrew, Arabic and KOI8-R have letters at the same bytes as Windows-1251. Each has something no text of that one has.
  const otherAlphabet = () => {
    const seenAt = new Array(256).fill(0)
    const inside = new Array(256).fill(0) // with another letter behind it
    const isOne = (byte) => byte >= 0xc0
    let all = 0
    let articles = 0
    let articlesIso = 0
    let accents = 0
    for (let i = 0; i < bytes.length && all < 5000; i++) {
      const byte = bytes[i]
      if (!isOne(byte)) continue
      all++
      seenAt[byte]++
      if (isOne(bytes[i + 1])) inside[byte]++
      if (byte === 0xc7 && bytes[i + 1] === 0xe1) articles++
      if (byte === 0xc7 && bytes[i + 1] === 0xe4) articlesIso++
      if (byte >= 0xdc && byte <= 0xdf && (bytes[i - 1] >= 0xe1 || bytes[i + 1] >= 0xe1)) accents++ // \u03ac \u03ad \u03ae \u03af beside small letters
    }
    const sum = (list, from = seenAt) => list.reduce((total, byte) => total + from[byte], 0)
    const range = (from, to) => { let total = 0; for (let byte = from; byte <= to; byte++) total += seenAt[byte]; return total }
    // Hebrew has no capitals, and five letters that only end words; in Russian these are \u043a, \u043d, \u043f, \u0443 and \u0445, which stand anywhere.
    const last = [0xea, 0xed, 0xef, 0xf3, 0xf5]
    if (all >= 8 && range(0xe0, 0xfa) === all && sum(last) > 0 && sum(last, inside) === 0 && sum([0xe5, 0xe9]) >= all * 0.08) return 'windows-1255'
    // Arabic: "al-" before every other word, and alef the most common letter. Seen as Russian that is "\u0417\u0431".
    if (articles + articlesIso >= 2 && articles + articlesIso >= all * 0.015 && seenAt[0xc7] >= all * 0.08) return articles >= articlesIso ? 'windows-1256' : 'iso-8859-6'
    // Greek: \u03c2 ends words and stands nowhere else (it is the Russian \u0442), and accented letters stand among the small ones.
    if (accents >= 2 && accents >= all * 0.03 && inside[0xf2] === 0 && sum([0xe1, 0xef, 0xe9, 0xf4, 0xe5]) >= all * 0.2) return counted(0xb6) > counted(0xa2) ? 'iso-8859-7' : 'windows-1253'
    // KOI8-R: small letters stand before the capitals, and the common ones (\u043e \u0435 \u0430 \u0438 \u0442 \u043d) are others than in a line of capitals.
    if (range(0xc0, 0xdf) >= all * 0.6 && sum([0xcf, 0xc5, 0xc1, 0xc9, 0xd4, 0xce]) > sum([0xce, 0xc5, 0xc0, 0xc8, 0xd2, 0xcd]) * 1.2) return 'koi8-u'
    return ''
  }
  const counted = (one) => { let total = 0; for (let i = 0; i < bytes.length; i++) if (bytes[i] === one && bytes[i + 1] >= 0xc0) total++; return total }
  let accented = 0
  let cyrillic = 0
  let cyrillicInRow = 0
  let besideLatin = 0
  const fits = { 'windows-1250': 0, 'iso-8859-2': 0 } // bytes that are a Polish letter where they stand
  const sure = { 'windows-1250': 0, 'iso-8859-2': 0 } // of those, the ones that are hardly anything else
  for (let i = 0; i < bytes.length && accented < 5000; i++) {
    const byte = bytes[i]
    if (byte < 0xc0 && !has(lowLetters, byte)) continue
    const before = bytes[i - 2] === 0x5c ? 0x20 : bytes[i - 1] || 0 // \N and \h are line breaks and spaces of an .ass file
    const after = bytes[i + 1] || 0
    const startsWord = !isLetter(before) && before < 0x80
    const endsWord = !isLetter(after) && (after < 0x80 || !has(lowLetters, after))
    accented++
    if (byte >= 0xc0) {
      cyrillic++
      // The same letter twice ("Öö", "Ää") starts words in Estonian and Finnish, and hardly any in Cyrillic.
      const isOther = (one) => one >= 0xc0 && (one | 0x20) !== (byte | 0x20)
      if (isOther(before) || isOther(after)) cyrillicInRow++
    }
    if (isLatin(before) || isLatin(after)) besideLatin++
    const besideLetter = isLetter(before) || isLetter(after)
    if (has([0xea, 0xe6, 0xf1, 0xf3, 0xc6, 0xca, 0xd1, 0xd3], byte)) { // ę ć ń ó, the same in both encodings
      // Danish and Norwegian end words in æ behind a consonant (træ, knæ), Polish ones end in ć there only in "śmierć" and the like.
      const isDanish = (byte === 0xe6 || byte === 0xc6) && has([0x62, 0x64, 0x66, 0x67, 0x68, 0x6b, 0x6c, 0x6d, 0x6e, 0x70, 0x72, 0x73, 0x74, 0x76], before | 0x20) && !((before | 0x20) === 0x72 && (bytes[i - 2] | 0x20) === 0x65)
      // Portuguese does in ê behind "voc", "qu", "cr", "beb" and v, and in "lê", "dê" and "mercê", where no Polish word has ę.
      const lettersBefore = String.fromCharCode(bytes[i - 5] || 0, bytes[i - 4] || 0, bytes[i - 3] || 0, bytes[i - 2] || 0, bytes[i - 1] || 0).toLowerCase().replace(/^.*\\[nh]/, ' ')
      const isPortuguese = (byte === 0xea || byte === 0xca) && /voc$|qu$|v$|cr$|beb$|(?:^|[^a-z\x80-\xff])(?:[ld]|merc)$/.test(lettersBefore)
      // Nor does any other have ię inside a word (więc, piękny), but for Portuguese before n (ciência).
      const isMiddle = (byte === 0xea || byte === 0xca) && (before | 0x20) === 0x69 && isLatin(after) && !has([0x6e, 0x6d], after | 0x20)
      // Nor ę between these letters: French has ê in être, même, pêche, rêve, crêpe, Portuguese in três, bêbado, êxito. (język, będzie, ręce,
      // często, następny, zęby, sprzęt, chętnie, wnętrze, skręt). Nor ń before a consonant (końcu, tańczy): a Spanish ñ has a vowel behind it.
      const next = after | 0x20
      const around = `${lettersBefore.slice(-2)}ê${String.fromCharCode(after, bytes[i + 2] || 0, bytes[i + 3] || 0).toLowerCase()}`
      const isBefore = byte === 0xea || byte === 0xca
        ? /ê(?:[gkzd]|c[^h]|s[tk]|t[ln])|[^ru]êp|[^b]êb|(?:[zj]|[kt]r)êt|nêtrz/.test(around)
        : (byte === 0xf1 || byte === 0xd1) && isLatin(after) && !has([0x61, 0x65, 0x69, 0x6f, 0x75, 0x79], next)
      const known = !isDanish && !isPortuguese && has([0xea, 0xe6, 0xca, 0xc6, 0xf1, 0xd1], byte) && ((endsWord && !startsWord) || isMiddle || isBefore || (has([0xea, 0xe6, 0xca, 0xc6], byte) && (has([0xf3, 0xd3], before) || has([0xf3, 0xd3], after)))) // no other language has ó beside ę or ć; French, Danish and Spanish do not end words in ê, æ or ñ
      for (const label of Object.keys(fits)) { fits[label]++; if (known) sure[label]++ }
    } else if (byte === 0xb3 || byte === 0xa3 || byte === 0xbf || byte === 0xaf) { // ł Ł ż Ż, or ³ £ ¿ ¯
      const besidePolish = byte === 0xa3 && [before, after].some((one) => has([0xb9, 0x9c, 0x9f, 0xbf, 0xb1, 0xb6, 0xbc, 0xa5, 0x8c, 0x8f, 0xaf, 0xa1, 0xa6, 0xac], one)) // Łą, ŁĄ or ĄŁ, not £5
      if ((byte === 0xbf && startsWord && isUpper(after)) || (byte === 0xa3 && !isLetter(after) && !isLetter(before) && !besidePolish)) continue
      if (byte === 0xb3 && endsWord && (before === 0x6d || before === 0x4d || (has([0x78, 0x79, 0x6e, 0x72, 0x61, 0x62], before) && (!(isLetter(bytes[i - 2] || 0) || has(lowLetters, bytes[i - 2])) || bytes[i - 3] === 0x5c)))) continue // m³, x³, also behind the \N of an .ass file, but not wołał
      for (const label of Object.keys(fits)) { fits[label]++; if (besidePolish || (byte === 0xb3 && besideLetter) || (byte === 0xbf && (isLetter(before) || (after === 0x65 && !isLetter(bytes[i + 2] || 0)) || !hasQuestionMark(i))) || ((byte === 0xa3 || byte === 0xaf) && (isLetter(after) || (isLetter(before) && !(after >= 0x30 && after <= 0x39))))) sure[label]++ } // £ stands before a number, and "że" is no Spanish word after ¿, nor is a question without its end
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
  if (cyrillicInRow > 0 && cyrillic >= accented * 0.5 && besideLatin <= cyrillic * 0.1) return read(otherAlphabet() || 'windows-1251')
  const polish = fits['iso-8859-2'] > fits['windows-1250'] ? 'iso-8859-2' : 'windows-1250'
  // A few plain signs are enough when nearly every letter fits; many signs outweigh a foreign name in every fourth line.
  const share = sure[polish] >= accented * 0.2 ? 0.7 : 0.9
  // Croatian and Slovene in ISO-8859-2 have \u0161 where Windows-1250 has \u0105, beside \u010d, \u017e and \u0111, and none of the Polish \u0142, \u0119, \u017c.
  const isSouthern = bytes.some((byte) => has([0xbe, 0xae, 0xe8, 0xc8, 0xf0, 0xd0], byte)) && !bytes.some((byte) => has([0xb3, 0xa3, 0xea, 0xca, 0xbf, 0xaf], byte))
  if (sure[polish] > 0 && fits[polish] >= accented * share && !isSouthern) return read(polish)

  // Of the other languages the ones whose letters Windows-1252 has not: told by letters that stand in one text only there.
  const counts = new Array(256).fill(0)
  let letters = 0
  for (let i = 0; i < bytes.length && letters < 5000; i++) {
    if (bytes[i] < 0x80) continue
    counts[bytes[i]]++
    if (bytes[i] >= 0xc0 || has([0x8a, 0x8e, 0x9a, 0x9e, 0xaa, 0xba], bytes[i])) letters++
  }
  // Each with its capital, which is 0x20 before it (0x10 for the ones below 0xC0).
  const count = (...small) => small.reduce((sum, byte) => sum + counts[byte] + counts[byte - (byte < 0xc0 ? 0x10 : 0x20)], 0)
  const few = letters * 0.02
  // Turkish: \u0131 above all, with \u015f and \u011f. Icelandic has the same bytes for other letters, beside \u00e1, \u00ed, \u00f3, \u00fa and \u00e6; Czech \u00fd beside those too.
  if (letters >= 4 && count(0xfd) >= letters * 0.15 && count(0xfd, 0xfe, 0xf0) >= letters * 0.25 && count(0xe1, 0xe9, 0xed, 0xf3, 0xfa, 0xe6) <= few) return read('windows-1254')
  // \u0161 \u017e \u0165 stand elsewhere in ISO-8859-2, which has no letters below A0 at all: there \u00b9 and \u00be are no signs beside letters.
  const isIso = count(0x9a, 0x9e) + counts[0x9d] + counts[0x8d] === 0 && !counts.some((n, byte) => n && byte < 0xa0) && count(0xb9, 0xbe) > 0
  const caron = isIso ? count(0xb9, 0xbe) : count(0x9a, 0x9e) // \u0161 \u017e
  const acute = count(0xe1, 0xed, 0xfd, 0xfa)
  const isCzech = (caron > 0 || (count(0xf8) > 0 && count(0xec, 0xe8) > 0)) && acute > 0 && count(0xec, 0xf8, 0xe8, 0xf9) + caron >= letters * 0.15 && count(0xe0, 0xea, 0xe5, 0xe6, 0xe3, 0xf5) <= few
  const isCroatian = caron > 0 && count(0xe8, 0xe6, 0xf0) > 0 && count(0xe8, 0xe6, 0xf0) + caron >= letters * 0.9
  const isHungarian = count(0xf5, 0xfb) > 0 && count(0xf6, 0xfc) > 0 && count(0xe1, 0xe9, 0xed) > 0 && count(0xe0, 0xe3, 0xe4, 0xe7, 0xe8, 0xea) <= few
  const isRomanian = count(0xba, 0xfe) >= letters * 0.12 && count(0xe3) > 0 && count(0xe9, 0xe7, 0xf5, 0xf3, 0xf0) <= few
  return read(isCzech || isCroatian || isHungarian || isRomanian ? (isIso && (isCzech || isCroatian) ? 'iso-8859-2' : 'windows-1250') : 'windows-1252')
}
