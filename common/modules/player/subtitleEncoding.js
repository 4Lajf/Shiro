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
  // BOM-less UTF-16LE / UTF-16BE: ASCII timestamps and tags place 0x00 on every other byte.
  if (bytes.length >= 8) {
    const sampleLen = Math.min(bytes.length, 4096)
    let evenZero = 0
    let oddZero = 0
    let pairs = 0
    for (let i = 0; i + 1 < sampleLen; i += 2) {
      pairs++
      if (bytes[i] === 0) evenZero++
      if (bytes[i + 1] === 0) oddZero++
    }
    if (pairs >= 4 && oddZero >= pairs * 0.3 && evenZero <= pairs * 0.05) return read('utf-16le')
    if (pairs >= 4 && evenZero >= pairs * 0.3 && oddZero <= pairs * 0.05) return read('utf-16be')
  }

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

  // Korean, Chinese, EUC-JP and Thai stand in runs of high bytes; inspect up to 5000 of them once.
  const cyrillicLow = [0xa1, 0xa2, 0xa5, 0xa8, 0xaa, 0xaf, 0xb2, 0xb3, 0xb4, 0xb8, 0xba, 0xbf]
  let seen = 0
  let sideBySide = 0
  let between = 0
  let thaiValid = 0
  let thaiCons = 0
  let thaiConsLow = 0
  let thaiVowels = 0
  let thaiInvalid = 0
  let thaiBadOrder = 0
  for (let i = 0; i < bytes.length && seen < 5000; i++) {
    const byte = bytes[i]
    if (byte <= 0x7f) continue
    seen++
    const prev = bytes[i - 1] || 0
    if (prev > 0x7f || bytes[i + 1] > 0x7f) sideBySide++
    if (byte >= 0xa1 && byte <= 0xbf && cyrillicLow.indexOf(byte) === -1) between++
    if ((byte >= 0xa1 && byte <= 0xda) || byte === 0xdf || (byte >= 0xe0 && byte <= 0xec) || (byte >= 0xf0 && byte <= 0xf9)) {
      thaiValid++
      if (byte >= 0xa1 && byte <= 0xce) thaiCons++
      if (byte >= 0xa1 && byte <= 0xbf && byte !== 0xb3) thaiConsLow++
      if ((byte >= 0xd0 && byte <= 0xda) || (byte >= 0xe0 && byte <= 0xec)) thaiVowels++
      const isPostOrMark = (byte >= 0xd0 && byte <= 0xda) || (byte >= 0xe5 && byte <= 0xec)
      if (isPostOrMark && prev < 0xa1) thaiBadOrder++ // Thai words never start with post-vowels or tone marks
      if ((byte === 0xd1 || (byte >= 0xd4 && byte <= 0xda) || (byte >= 0xe7 && byte <= 0xec)) && prev >= 0xe0 && prev <= 0xe4) thaiBadOrder++ // combining mark never follows leading vowel
    } else if ((byte >= 0x81 && byte <= 0x84) || (byte >= 0x86 && byte <= 0x90) || (byte >= 0x98 && byte <= 0x9f) || (byte >= 0xdb && byte <= 0xde) || (byte >= 0xed && byte <= 0xef) || byte >= 0xfa) {
      thaiInvalid++
    }
  }
  // Where nearly every run of them reads as Polish letters (Cześć, Gość), that is what they are.
  const isMostlyPolish = unsure > (good + bad + unsure) * 0.9
  const looksThai = !isMostlyPolish && seen >= 4 && thaiInvalid === 0 && thaiBadOrder === 0 && sideBySide >= seen * 0.8 && thaiValid >= seen * 0.9 && thaiCons >= seen * 0.35 && thaiConsLow >= 1 && thaiConsLow >= seen * 0.1 && thaiVowels >= seen * 0.15

  if (!isMostlyPolish && high >= 4) {
    // EUC-JP with kana: checked before GBK because both map hiragana/katakana to 0xA4/0xA5.
    try {
      const text = new TextDecoder('euc-jp', { fatal: true }).decode(bytes)
      const kana = (text.match(/[\u3040-\u30ff]/g) || []).length
      const jp = (text.match(/[\u3000-\u30ff\u4e00-\u9fff\uff01-\uff5e]/g) || []).length
      if (jp * 2 >= high * 0.8 && (kana >= 2 || (kana >= 1 && !looksThai))) return text
    } catch {}

    // Korean (EUC-KR): Hangul syllables scored against common Korean subtitle syllables (or pure Hangul runs).
    try {
      const text = new TextDecoder('euc-kr', { fatal: true }).decode(bytes)
      const hangul = text.match(/[\uac00-\ud7a3]/g) || []
      if (hangul.length >= 2 && hangul.length * 2 >= high * 0.7) {
        const koCommon = '이가은는을를에의로와과도만서하다지않어아야요죠네나너우리그저것수있없되보알말생각사람시간일해할했습니까감사안녕죄송미안데기면라자게겠잖좋싫크작많적빠늦여거왜뭐누구어디언제괜찮반갑고마워내친구'
        let koHits = 0
        for (let i = 0; i < hangul.length && i < 3000; i++) if (koCommon.indexOf(hangul[i]) !== -1) koHits++
        if (koHits >= 2 || (hangul.length <= 5 && koHits >= 1) || (hangul.length >= 4 && hangul.length * 2 >= high * 0.95 && between > 0)) return text
      }
    } catch {}

    // Chinese (GBK vs Big5) and kana-free EUC-JP: overlapping byte ranges, so decode each and score common characters & mojibake markers.
    const zhCommon = '的一是不了人我在有他这为之大来以个中上们到说国和地也子时道出而要于就下得可你年生自会那后能对着事其里所去行过家十用发天如然作方成者多日都三小军二无同么经法当起与好看学进种将还分此心前面又定见只主没公从嗎呢吧啊哦呀嘛啦怎誰什哪給讓把被很太真快別走跑看聽說想知覺愛怕死活救逃早晚明今昨已才剛再請謝這為來個們說國時於後對裏過發還見進種將從沒經會點麼吗谁给让听觉爱谢点世海吧丈夫，。？！「」『』、：；'
    let bestZh = ''
    let bestZhScore = -Infinity
    for (const label of ['euc-jp', 'gbk', 'big5']) {
      try {
        const text = new TextDecoder(label, { fatal: true }).decode(bytes)
        let cjk = 0
        let cjkAdjacent = 0
        let cjkBesideLatin = 0
        let junk = 0
        let hits = 0
        let inspected = 0
        const isCjkCode = (c) => (c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3000 && c <= 0x303f) || (c >= 0xff01 && c <= 0xff5e)
        const isAsciiAlpha = (c) => (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a)
        for (let i = 0; i < text.length && inspected < 3000; i++) {
          const code = text.charCodeAt(i)
          if (code < 0x80) continue
          inspected++
          if (isCjkCode(code)) {
            cjk++
            if (zhCommon.indexOf(text[i]) !== -1) hits++
            const prevCode = i > 0 ? text.charCodeAt(i - 1) : 0
            const nextCode = i + 1 < text.length ? text.charCodeAt(i + 1) : 0
            if (isCjkCode(prevCode) || isCjkCode(nextCode)) cjkAdjacent++
            if (isAsciiAlpha(prevCode) || isAsciiAlpha(nextCode)) cjkBesideLatin++
          } else if ((code >= 0xe000 && code <= 0xf8ff) || (code >= 0x3100 && code <= 0x312f) || (code >= 0x0400 && code <= 0x04ff) || (code >= 0x0370 && code <= 0x03ff) || (code >= 0x2500 && code <= 0x257f)) {
            junk++
          }
        }
        // Reject accidental Big5/GBK hits inside Latin words (e.g. German Windows-1252 "üc" -> Big5 "點"):
        // real CJK subtitles do not consist purely of isolated single CJK characters embedded inside ASCII letters.
        const looksLatinMojibake = cjkAdjacent === 0 && cjkBesideLatin >= cjk * 0.5
        const enough = (hits >= 2 && hits >= cjk * 0.15) || (cjk <= 5 && hits >= 1 && hits >= cjk * 0.35)
        const minCjk = inspected >= 3000 ? inspected * 0.7 : high * 0.35
        if (!looksLatinMojibake && cjk >= 2 && cjk >= minCjk && junk * 10 <= cjk && enough) {
          const score = hits * 4 - junk * 10
          if (score > bestZhScore) {
            bestZhScore = score
            bestZh = text
          }
        }
      } catch {}
    }
    if (bestZh) return bestZh

    // Thai (Windows-874 / TIS-620): unbroken runs with consonants in 0xA1-0xBF and vowels/tone marks in 0xD0-0xDA / 0xE0-0xEC.
    if (looksThai) {
      try {
        return new TextDecoder('windows-874', { fatal: true }).decode(bytes)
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
    let accentsEnd = 0
    let greekCapAcc = 0
    let koiCaps = 0
    let winCaps = 0
    let koiUkr = 0
    for (let i = 0; i < bytes.length && all < 5000; i++) {
      const byte = bytes[i]
      if (!isOne(byte)) {
        if (!isOne(bytes[i - 1]) && has([0xa2, 0xb6, 0xb8, 0xb9, 0xba, 0xbc, 0xbe, 0xbf], byte) && bytes[i + 1] >= 0xc1 && bytes[i + 1] <= 0xf9) greekCapAcc++
        if (has([0xa4, 0xa6, 0xa7, 0xad], byte) && ((bytes[i - 1] >= 0xc0 && bytes[i - 1] <= 0xdf) || (bytes[i + 1] >= 0xc0 && bytes[i + 1] <= 0xdf))) koiUkr++
        if ((has([0xb4, 0xb7, 0xbd], byte) && (bytes[i - 1] >= 0xe0 || bytes[i + 1] >= 0xe0)) || (byte === 0xb6 && bytes[i - 1] >= 0xe0 && bytes[i + 1] >= 0xe0)) koiUkr++
        continue
      }
      all++
      seenAt[byte]++
      if (isOne(bytes[i + 1])) inside[byte]++
      if (byte === 0xc7 && bytes[i + 1] === 0xe1) articles++
      if (byte === 0xc7 && bytes[i + 1] === 0xe4) articlesIso++
      if (byte >= 0xdc && byte <= 0xdf && (bytes[i - 1] >= 0xe1 || bytes[i + 1] >= 0xe1)) accents++ // \u03ac \u03ad \u03ae \u03af beside small letters
      if (byte >= 0xfc && byte <= 0xfe && ((bytes[i - 1] >= 0xe1 && bytes[i - 1] <= 0xf9) || (bytes[i + 1] >= 0xe1 && bytes[i + 1] <= 0xf9))) accentsEnd++ // \u03cc \u03cd \u03ce
      if (!isOne(bytes[i - 1]) && byte >= 0xe0 && bytes[i + 1] >= 0xc0 && bytes[i + 1] <= 0xdf) koiCaps++
      if (!isOne(bytes[i - 1]) && byte >= 0xc0 && byte <= 0xdf && bytes[i + 1] >= 0xe0) winCaps++
    }
    const sum = (list, from = seenAt) => list.reduce((total, byte) => total + from[byte], 0)
    const range = (from, to) => { let total = 0; for (let byte = from; byte <= to; byte++) total += seenAt[byte]; return total }
    // Hebrew has no capitals, and five letters that only end words; in Russian these are \u043a, \u043d, \u043f, \u0443 and \u0445, which stand anywhere.
    // Short Hebrew lines without any of the 5 final letters still sit strictly in 0xE0-0xFA (no Russian capitals or 0xFB-0xFF)
    // and contain frequent Hebrew tav (0xFA, which is the rare Russian hard sign \u044a that never starts/ends words) alongside \u05d0/\u05d4/\u05d5/\u05d9/\u05dc.
    const last = [0xea, 0xed, 0xef, 0xf3, 0xf5]
    if (all >= 8 && range(0xe0, 0xfa) === all && sum(last, inside) === 0 && sum([0xe5, 0xe9]) >= all * 0.08 && (sum(last) > 0 || (seenAt[0xfa] > 0 && sum([0xe0, 0xe4, 0xe5, 0xe9, 0xec, 0xfa]) >= all * 0.45 && (seenAt[0xe9] >= all * 0.08 || !inside[0xfa] || seenAt[0xfa] >= 2)))) return 'windows-1255'
    // Arabic: "al-" before every other word, alef the most common letter, and zero bytes in Russian-heavy non-Arabic slots.
    const nonArabic1256 = sum([0xe0, 0xe2, 0xe7, 0xe8, 0xe9, 0xea, 0xeb, 0xee, 0xef, 0xf0, 0xf1, 0xf2, 0xf4, 0xf7, 0xf9, 0xfb, 0xfc, 0xff])
    const nonArabicIso = sum([0xdb, 0xdc, 0xdd, 0xde, 0xdf, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa, 0xfb, 0xfc, 0xfd, 0xfe, 0xff])
    if (articles + articlesIso >= 2 && articles + articlesIso >= all * 0.015 && seenAt[0xc7] >= all * 0.08) return articles >= articlesIso ? 'windows-1256' : 'iso-8859-6'
    if (all >= 6 && seenAt[0xc7] >= all * 0.08 && ((articles >= 1 && nonArabic1256 <= all * 0.05) || (nonArabic1256 === 0 && sum([0xc7, 0xe1, 0xed, 0xe4, 0xe3, 0xe6, 0xd1, 0xca]) >= all * 0.45))) return 'windows-1256'
    if (all >= 6 && seenAt[0xc7] >= all * 0.08 && ((articlesIso >= 1 && nonArabicIso === 0) || (nonArabicIso === 0 && sum([0xc7, 0xe4, 0xea, 0xe6, 0xe5, 0xe8, 0xd1, 0xca]) >= all * 0.45))) return 'iso-8859-6'
    // Greek: \u03c2 ends words and stands nowhere else (it is the Russian \u0442), and accented letters stand among the small ones.
    const greekCommon = sum([0xe1, 0xef, 0xe9, 0xf4, 0xe5])
    const rusLower = sum([0xe0, 0xee, 0xe8, 0xed, 0xf2, 0xf1])
    if (koiUkr === 0 && inside[0xf2] === 0 && greekCommon >= all * 0.2 && ((accents >= 2 && accents >= all * 0.03) || (all >= 5 && accents + accentsEnd + greekCapAcc >= 1 && greekCommon + seenAt[0xf3] > rusLower * 1.2 && koiCaps === 0))) return counted(0xb6) > counted(0xa2) ? 'iso-8859-7' : 'windows-1253'
    // All-caps Greek lives strictly in 0xC1-0xD9 with no 0xC0/0xD2/0xDA-0xFF (which are ~21% of Russian caps and ~11% of KOI8-R lowercase).
    if (all >= 4 && seenAt[0xc0] === 0 && seenAt[0xd2] === 0 && range(0xda, 0xff) === 0 && seenAt[0xce] + seenAt[0xd8] <= all * 0.05 && sum([0xc1, 0xcf, 0xc9, 0xd4, 0xd3, 0xc5]) > sum([0xc0, 0xce, 0xc8, 0xd2, 0xc2, 0xcb]) * 1.5 && sum([0xc1, 0xcd, 0xd0, 0xd3, 0xd4, 0xcf]) > sum([0xce, 0xd7, 0xd8, 0xc4, 0xc6]) * 1.5) return counted(0xb6) > counted(0xa2) ? 'iso-8859-7' : 'windows-1253'
    // KOI8-R / KOI8-U: mixed case starts words in 0xE0-0xFF followed by 0xC0-0xDF; all-lowercase lives in 0xC0-0xDF; all-caps lives in 0xE0-0xFF.
    if (koiCaps > 0 && winCaps === 0 && range(0xc0, 0xdf) >= all * 0.5) return 'koi8-u'
    if (range(0xc0, 0xdf) >= all * 0.6 && (koiUkr > 0 || sum([0xcf, 0xc1, 0xc9, 0xd4, 0xd3, 0xd7]) > sum([0xc0, 0xc8, 0xcd, 0xd1, 0xd0, 0xc2, 0xcb]) * 1.2)) return 'koi8-u'
    const koiUpper = sum([0xef, 0xe1, 0xe9, 0xf4, 0xf3, 0xf7]) + sum([0xe1, 0xe9, 0xef, 0xf5, 0xf9, 0xfc, 0xf1])
    const winLower = sum([0xe0, 0xe8, 0xed, 0xf1, 0xf0, 0xe2, 0xeb]) + sum([0xe0, 0xe8, 0xee, 0xf3, 0xfb, 0xfd, 0xfe, 0xff])
    if (range(0xe0, 0xff) >= all * 0.85 && winCaps === 0 && (koiUkr > 0 || (all >= 6 && koiUpper >= 4 && koiUpper > winLower * 1.35))) return 'koi8-u'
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
      // Polish ą never stands before a Latin vowel (Došao in ISO-8859-2 has š = 0xB9 before a).
      if (byte === 0xb9 && has([0x61, 0x65, 0x69, 0x6f, 0x75, 0x79, 0xe1, 0xe9, 0xed, 0xf3, 0xfa, 0xec], after | 0x20)) continue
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
  let slovak1250 = 0
  let slovakIso = 0
  let slovakIsoAfter = 0
  let caronIsoWord = 0
  let cCaronVowel = 0
  let romanianLetter = 0
  const isDigit = (byte) => byte >= 0x30 && byte <= 0x39
  for (let i = 0; i < bytes.length && letters < 5000; i++) {
    const byte = bytes[i]
    if (byte < 0x80) continue
    counts[byte]++
    if (byte >= 0xc0 || has([0x8a, 0x8e, 0x9a, 0x9e, 0xaa, 0xba], byte)) letters++
    const prev = bytes[i - 2] === 0x5c ? 0x20 : bytes[i - 1] || 0
    const next = bytes[i + 1] || 0
    if (byte === 0x8d || byte === 0x9d || ((byte === 0xbc || byte === 0xbe) && !isDigit(prev) && (isLatin(prev) || isLatin(next)))) slovak1250++
    if (byte === 0xb5 && isLatin(prev) && !isDigit(prev) && (!isLatin(next) || (next | 0x20) !== 0x6d)) slovakIso++ // ľ in ISO-8859-2, not µm
    if (byte === 0xbb && !isDigit(prev)) {
      if (isLatin(next)) slovakIso++ // ť before letter (ťa), never closing French »
      else if (isLatin(prev)) slovakIsoAfter++ // ť at word end (uveriť); only counts when no opening « (0xAB) exists
    }
    if (byte === 0xa5 && !isLatin(prev) && has([0x61, 0x65, 0x69, 0x6f, 0x75, 0x79, 0xe1, 0xe9, 0xed, 0xf3, 0xfa], next | 0x20)) slovakIso++ // Ľ before vowel in ISO-8859-2
    if ((byte === 0xb9 || byte === 0xbe || byte === 0xa9 || byte === 0xae) && !isDigit(prev) && (isLatin(prev) || isLatin(next))) caronIsoWord++
    if ((byte === 0xc8 || byte === 0xe8) && has([0x61, 0x65, 0x69, 0x6f, 0x75, 0x79], next | 0x20)) cCaronVowel++ // č/Č before vowel (never French/Italian è)
    if ((byte === 0xba || byte === 0xaa) && !isDigit(prev) && (isLatin(prev) || isLatin(next))) romanianLetter++ // ş/Ş beside Latin, not 1º/2ª
  }
  if (counts[0xab] === 0) slovakIso += slovakIsoAfter
  // Each with its capital, which is 0x20 before it (0x10 for the ones below 0xC0).
  const count = (...small) => small.reduce((sum, byte) => sum + counts[byte] + counts[byte - (byte < 0xc0 ? 0x10 : 0x20)], 0)
  const few = letters * 0.02
  // Baltic (Lithuanian & Latvian in Windows-1257): š=0xF0 / ž=0xFE paired with Baltic-only macrons/dots/cedillas
  // (ė=0xEB, ū=0xFB, ų=0xF8, ā=0xE2, ī=0xEE, ļ=0xEF, ņ=0xF2, ģ=0xEC), or Lithuanian č+ū ("Ačiū"), without Turkish/Western letters.
  const balticSibilant = count(0xf0, 0xfe) // š ž
  const balticDistinct = count(0xeb, 0xfb, 0xf8, 0xe2, 0xee, 0xef, 0xf2, 0xec) // ė ū ų ā ī ļ ņ ģ
  const balticAll = balticSibilant + balticDistinct + count(0xe7, 0xe8, 0xe0, 0xe1, 0xe6, 0xed) // + ē č ą į ę ķ
  const nonBaltic = count(0xe9, 0xfa, 0xfd, 0xf3, 0xe4, 0xf6, 0xfc) + counts[0xdf]
  if (((letters >= 2 && balticSibilant > 0 && balticDistinct > 0) || (cCaronVowel > 0 && count(0xfb) > 0)) && balticAll >= letters * 0.85 && nonBaltic <= few && romanianLetter === 0 && count(0x9a, 0x9e, 0xb9, 0xbe, 0xe3, 0xba) === 0) return read('windows-1257')
  // Turkish: \u0131 above all, with \u015f and \u011f. Icelandic has the same bytes for other letters, beside \u00e1, \u00ed, \u00f3, \u00fa and \u00e6 (never \u00fc or \u00e7).
  if (((letters >= 4 && count(0xfd) >= letters * 0.15 && count(0xfd, 0xfe, 0xf0) >= letters * 0.25) || (letters >= 2 && count(0xfd, 0xfe, 0xf0) > 0 && count(0xfc, 0xe7) > 0)) && count(0xe1, 0xe9, 0xed, 0xf3, 0xfa, 0xe6) <= few) return read('windows-1254')
  // \u0161 \u017e \u0165 stand elsewhere in ISO-8859-2, which has no letters below A0 at all: there \u00b9 and \u00be are no signs beside letters.
  // In Windows-1250, 0xBE is Slovak ľ (alongside Ď=0xCF / ô=0xF4); do not flip Slovak 1250 to ISO-8859-2 when 0xB9/0xAE/0xA9 are absent.
  const slovakOnly1250 = counts[0xbe] > 0 && (counts[0xcf] > 0 || counts[0xf4] > 0) && count(0xb9) === 0 && counts[0xae] === 0 && counts[0xbb] === 0 && counts[0xab] === 0 && slovakIso === 0
  const isIso = !slovakOnly1250 && count(0x9a, 0x9e) + counts[0x9d] + counts[0x8d] === 0 && !counts.some((n, byte) => n && byte < 0xa0) && (count(0xb9, 0xbe) > 0 || slovakIso > 0)
  const caron = isIso ? count(0xb9, 0xbe) : count(0x9a, 0x9e) // \u0161 \u017e
  const acute = count(0xe1, 0xe9, 0xed, 0xfd, 0xfa)
  const isCzech = (((caron > 0 || (count(0xf8) > 0 && count(0xec, 0xe8) > 0)) && acute > 0 && count(0xec, 0xf8, 0xe8, 0xf9) + caron >= letters * 0.15) || slovak1250 > 0 || slovakIso > 0 || cCaronVowel > 0) && count(0xe0, 0xea, 0xe5, 0xe6, 0xe3, 0xf5) <= few
  const isCroatian = ((caron > 0 && count(0xe8, 0xe6, 0xf0) > 0 && count(0xe8, 0xe6, 0xf0) + caron >= letters * 0.9) || (isIso && caronIsoWord > 0 && !counts[0xe4] && !counts[0xf5] && !counts[0xf6] && !counts[0xfc]))
  const isHungarian = count(0xf5, 0xfb) > 0 && count(0xf6, 0xfc) > 0 && (count(0xe1, 0xe9, 0xed) > 0 || count(0xfb) > 0) && count(0xe0, 0xe3, 0xe4, 0xe7, 0xe8, 0xea) <= few
  const isRomanian = ((count(0xba, 0xfe) >= letters * 0.12 && count(0xe3) > 0) || romanianLetter > 0) && count(0xe9, 0xe7, 0xf5, 0xf3, 0xf0) <= few
  return read(isCzech || isCroatian || isHungarian || isRomanian ? (isIso && (isCzech || isCroatian) ? 'iso-8859-2' : 'windows-1250') : 'windows-1252')
}
