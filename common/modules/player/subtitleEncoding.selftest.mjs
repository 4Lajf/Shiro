import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { decodeSubtitleBytes } from './subtitleEncoding.js'
import { downloadOnlineSubtitle, searchOnlineSubtitles, resolveExternalIdsFromMappings } from './subtitleSearch.js'
import { friendlyDownloadError, friendlySearchError } from './subtitleErrors.js'
import { renderDropPageHtml } from '../../../electron/src/main/remoteHost/dropPage.js'

/** Bytes of a text in a one-byte encoding, made from the decoder's own table. */
function encode (text, label) {
  const table = new Map()
  for (let code = 0; code < 256; code++) table.set(new TextDecoder(label).decode(Uint8Array.of(code)), code)
  return Uint8Array.from([...text], (ch) => {
    assert.ok(table.has(ch), `${label} has no ${ch}`)
    return table.get(ch)
  })
}
const srt = (line) => `1\r\n00:00:01,000 --> 00:00:04,000\r\n${line}\r\n`
const polish = srt('Zażółć gęślą jaźń. „Święta Łódź” – źle, ćma, ŚĆŻŹĄĘŃÓ…')

assert.equal(decodeSubtitleBytes(new TextEncoder().encode(polish)), polish, 'UTF-8')
assert.equal(decodeSubtitleBytes(encode(polish, 'windows-1250')), polish, 'Windows-1250')
const plainPolish = srt('Zażółć gęślą jaźń. Święta Łódź, źle, ćma, ŚĆŻŹĄĘŃÓ')
assert.equal(decodeSubtitleBytes(encode(plainPolish, 'iso-8859-2')), plainPolish, 'ISO-8859-2')
assert.equal(decodeSubtitleBytes(encode(srt('Co się stało?'), 'windows-1250')), srt('Co się stało?'), 'a few letters are enough')
for (const [text, label] of [['Où êtes-vous ? Ça va, très bien, à bientôt.', 'windows-1252'], ['¿Dónde está el niño? ¡Mañana será mejor!', 'windows-1252'], ['Schöne Grüße, bis später', 'windows-1252'], ['Привет, как дела? Всё хорошо.', 'windows-1251']]) {
  assert.equal(decodeSubtitleBytes(encode(srt(text), label)), srt(text), label)
}
// The body of a real .ass file is mostly plain letters, whatever its language; short lines carry few accents to go by.
const ass = (line) => `[Script Info]\r\nTitle: Default Aegisub file\r\nScriptType: v4.00+\r\n[V4+ Styles]\r\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic\r\nStyle: Default,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0\r\n[Events]\r\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\r\nDialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,{\\i1}${line}{\\i0}\r\n`
for (const [label, ...lines] of [
  ['windows-1250', 'Nie chcę.', 'Być może.', 'że też', 'ŻÓŁĆ! UCIEKAĆ!', 'Łąka', 'Łśnić!', 'Łżesz!', 'ZACZĘŁO SIĘ!', 'WZIĘŁA TO!', 'ŻÓŁĆ! WZIĘŁA!', 'ŁŻESZ!', 'ŁĄKA!', 'ŁŚNIĆ!', 'WZIĄŁ', 'KŁÓĆ', 'DZIEŃ\u00a0DOBRY!', 'DZIEŃ\u00a01', 'Śmierć.', 'Więc?', 'PIĘKNY', 'To ćwierć', 'ŚMIERĆ', 'TO SIĘ\u00a0UDA!', 'Hej\\Nżółw\\Nłódź', 'Dziś świętujemy, księżniczko'],
  ['iso-8859-2', 'Są źli na coś.', 'Zażółć gęślą jaźń'],
  ['windows-1252', 'That costs £50. Señor, a piñata!', '¿Cómo? ¡Niño! ¡Atención!', '¿Sí?\\N¿Cómo?', 'Peut-être mon cœur...', 'Ma sœur et ton œil, la fenêtre', 'è vero, perché, più', 'Atenção! Coração!', 'Schöne Grüße', 'være så god, blåbærsyltetøy'],
  ['windows-1251', 'Привет, как дела? Всё хорошо, спасибо!', 'Да.\\NПривет\\NНет', 'Я и ты']
]) for (const line of lines) for (const make of [srt, ass]) assert.equal(decodeSubtitleBytes(encode(make(line), label)), make(line), `${label}: ${line}`)

// Every Polish letter before a plain one, none at the end of a word: each such pair is a Chinese letter in GBK.
for (const line of ['Łukasz ciągle pływa, ćwiczy, śpiewa, żartuje, łączy wątki, świętuje, próbuje, dąży, służy, rządzi.']) {
  for (const label of ['windows-1250', 'iso-8859-2']) for (const make of [srt, ass]) assert.equal(decodeSubtitleBytes(encode(make(line), label)), make(line), label)
}

// A long Polish file with a foreign name in every fourth line, signs in between, and its counterpart in French.
const long = (...lines) => Array.from({ length: 240 }, (_, i) => srt(lines[i % lines.length])).join('\r\n')
const pokemon = long('Mogę złapać Pokémona, żeby był mój.', 'Nie wiem, co się stało.', 'Tłumaczenie © Łukasz, 20°', 'Dziękuję, że jesteś.')
assert.equal(decodeSubtitleBytes(encode(pokemon, 'windows-1250')), pokemon)
const french = long('Peut-être que ma sœur a mangé.', 'Où êtes-vous ? À bientôt, très cher.', 'Le cœur a ses raisons, bébé. ©', 'La fenêtre est fermée, même là.')
assert.equal(decodeSubtitleBytes(encode(french, 'windows-1252')), french)
const metres = srt('It holds 50 m³ of water.')
assert.equal(decodeSubtitleBytes(encode(metres, 'windows-1252')), metres)

// Short files, with nothing but a capital or two to go by.
for (const line of ['Życie jest trudne.', 'Ładnie tu.', 'Łódź', 'ÓŚMA GODZINA!', 'PÓŁNOC', 'PODRÓŻ', 'Koń', 'że co?', 'stół.', 'W dół!', 'To 5 zł.', 'pół godziny', 'podróż.', 'nóż', 'ÓŁ!', 'CIĘŻKI', 'MĘŻCZYZNA', 'GĘŚ', 'WIĘŹ', 'UCIEKAĆ…', 'DZIEŃ…', 'Chcę…”', 'Być…”', 'STÓŁ', 'ANIOŁ', 'PIĘŚĆ…', 'PIĘŚĆ…”', 'PIĘŚĆ—', 'ZACIŚNIJ PIĘŚĆ… NIE PODDAWAJ SIĘ!', 'Gęś…', 'O rany, mój stół…”', 'Óśma godzina.', 'ŻÓŁĆ…', 'Wróćmy do domu.', 'Róbcie, wróćcie', 'ŻÓŁTY', 'TO ŻÓŁW!', 'BYĆ…”', 'DZIEŃ…”', 'PIĘŚĆ', 'WĘŻA I ŻÓŁWIA', 'GĘŚ i KSIĘŻYC, a potem coś'].flatMap((text) => [text, `${text}\r\n${text}`])) {
  assert.equal(decodeSubtitleBytes(encode(srt(line), 'windows-1250')), srt(line), line)
  assert.equal(decodeSubtitleBytes(new TextEncoder().encode(srt(line))), srt(line), `UTF-8: ${line}`)
}
for (const line of ['It costs £20.', 'Paid in £ or $', 'That is US£20.', '¿es él?', '3x³ + 2x² = 5']) assert.equal(decodeSubtitleBytes(encode(srt(line), 'windows-1252')), srt(line), line)
assert.equal(decodeSubtitleBytes(new TextEncoder().encode(srt('Тоҷикӣ, ӯ ҳамон'))), srt('Тоҷикӣ, ӯ ҳамон'), 'a language that has those letters')

for (const line of ['T恤', 'VIP室で待つ', 'Это USB-кабель', 'ʔaʃ']) assert.equal(decodeSubtitleBytes(new TextEncoder().encode(srt(`${line} — 本 и`))), srt(`${line} — 本 и`), line)
// "안녕하세요 반갑습니다" in EUC-KR and "你好世界，我们去看海吧" in GBK; Russian of the same length stays Russian.
for (const [hex, text] of [['bec8b3e7c7cfbcbcbfe420b9ddb0a9bdc0b4cfb4d9', '안녕하세요 반갑습니다'], ['c4e3bac3cac0bde7a3accED2c3c7c8a5bfb4baa3b0c9', '你好世界，我们去看海吧']]) {
  assert.equal(decodeSubtitleBytes(Uint8Array.from(hex.match(/../g), (byte) => parseInt(byte, 16))), text)
}
for (const line of ['Lee李', 'așa', 'Ștefan', 'OK\\NЯ', 'A\\NД', 'T恤', 'ʔaʃ', 'aБ', 'Și tu, toți sunt aici!', 'Sən gəl, mən gedirəm.', 'Tơi ngươi mơi, cư di thơi!', 'I donʼt know, Junʼichi.', 'Hawaiʻi', '2nd本', 'TVя', 'TƠ!', 'BƠ.', 'a无.', 'my旅!', 'OKт!', 'Sơn, wait!', 'Əli', 'ƏLI', 'It is 本.', 'x²', 'He said ʻno'].flatMap((text) => [text, `${text}\r\n`.repeat(300)])) assert.equal(decodeSubtitleBytes(new TextEncoder().encode(srt(line))), srt(line), line)
for (const line of ['Привіт. Ні, ні, ні! Свій', 'Привет, как дела? Всё хорошо.', 'Да', 'ОН УШЁЛ ДОМОЙ']) {
  const bytes = Uint8Array.from(line, (c) => (c === 'і' ? 0xb3 : c === 'ё' ? 0xb8 : c === 'Ё' ? 0xa8 : c.charCodeAt(0) >= 0x410 ? c.charCodeAt(0) - 0x350 : c.charCodeAt(0)))
  assert.equal(decodeSubtitleBytes(bytes), line)
}

{
  const film = new TextEncoder().encode('Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,{\\\\pos(100,200)}Zażółć hello world 1234567890\\r\\n'.repeat(60_000))
  const from = performance.now()
  assert.ok(decodeSubtitleBytes(film).includes('Zażółć'))
  assert.ok(performance.now() - from < 2500, 'a file of several megabytes is read at once')
  const old = encode('Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,Zażółć gęślą jaźń, już późno\r\n'.repeat(60_000), 'windows-1250')
  const then = performance.now()
  assert.ok(decodeSubtitleBytes(old).endsWith('Zażółć gęślą jaźń, już późno\r\n'))
  assert.ok(performance.now() - then < 2500, `nor is one in an old encoding slow: ${Math.round(performance.now() - then)} ms`)
}
// A few damaged bytes cost only themselves, never the rest of a UTF-8 file.
const utf8 = new TextEncoder().encode(srt('Zażółć gęślą jaźń'))
assert.ok(decodeSubtitleBytes(Uint8Array.of(...utf8, 0xff)).startsWith(srt('Zażółć gęślą jaźń')))
assert.ok(decodeSubtitleBytes(new TextEncoder().encode('Zażółć').subarray(0, -1)).startsWith('Zażół'))
assert.ok(decodeSubtitleBytes(new TextEncoder().encode('こんにちは').subarray(0, -1)).startsWith('こんにち'))

// More kanji than kana: 「魔法少女」の戦いが始まる！
assert.equal(decodeSubtitleBytes(Uint8Array.from('8175968296408fad8f978176 82cc90ed82a282aa8e6e82dc82e98149'.replace(' ', '').match(/../g), (hex) => parseInt(hex, 16))), '「魔法少女」の戦いが始まる！')
// "こんにちは、せかい" in Shift_JIS.
assert.equal(decodeSubtitleBytes(Uint8Array.of(0x82, 0xb1, 0x82, 0xf1, 0x82, 0xc9, 0x82, 0xbf, 0x82, 0xcd, 0x81, 0x41, 0x82, 0xb9, 0x82, 0xa9, 0x82, 0xa2)), 'こんにちは、せかい')
assert.equal(decodeSubtitleBytes(Buffer.from('\ufeffZażółć', 'utf16le')), 'Zażółć', 'UTF-16 with a mark')
assert.equal(decodeSubtitleBytes(new TextEncoder().encode('\ufeffZażółć')), 'Zażółć', 'the UTF-8 mark is left out')
assert.equal(decodeSubtitleBytes(encode(polish, 'windows-1250').buffer), polish, 'an ArrayBuffer as File.arrayBuffer() gives it')
assert.equal(decodeSubtitleBytes(new Uint8Array()), '')

// A download from a subtitle site, plain and gzipped.
for (const body of [encode(polish, 'windows-1250'), gzipSync(encode(polish, 'windows-1250'))]) {
  const got = await downloadOnlineSubtitle('https://subs.example/a.srt', { fetchImpl: async () => new Response(body) })
  assert.deepEqual(got, { ok: true, content: polish })
}

// The phone page carries the same function: taken out of the page and run on its own, as the phone's browser runs it.
const page = renderDropPageHtml({ token: 't', deviceName: 'TV', serverName: 'PC', mode: 'subtitle' })
const source = /const decodeSubtitleBytes = (function[\s\S]*?\n?\});\n/.exec(page)?.[1]
assert.ok(source, 'the page has the decoder')
assert.equal(new Function(`return ${source}`)()(encode(polish, 'windows-1250')), polish)
assert.ok(page.includes('decodeSubtitleBytes(await chosenSub.arrayBuffer())'), 'and uses it')

// One pair of bytes that happens to be UTF-8 does not make a file of a hundred Polish lines one.
for (const odd of ['DZIEŃ\u00a0DOBRY!', 'MOŻE BYĆ\u00a0GORZEJ!', 'TO PAŃŚKI DOM']) for (const label of ['windows-1250', 'iso-8859-2']) {
  const long = srt([...Array(100).fill('Zażółć gęślą jaźń, nie mogę uwierzyć!'), odd].join('\r\n'))
  assert.equal(decodeSubtitleBytes(encode(long, label)), long, `${label}: ${odd}`)
}

for (const line of ['Paciência!', 'CIÊNCIA', 'Você sabe?', 'O que você quer?', 'Eu amo você.', 'POR QUÊ?', 'Ele vê.', 'Et træ og et knæ.', 'I læ.', 'FRØ OG TRÆ']) assert.equal(decodeSubtitleBytes(encode(srt(line), 'windows-1252')), srt(line), line)

for (const line of ['Cześć. Gość. Kość. Radość. Dość. Złość.', Array(6).fill('Cześć').join('\r\n')]) for (const label of ['windows-1250', 'iso-8859-2']) assert.equal(decodeSubtitleBytes(encode(srt(line), label)), srt(line), `${label}: ${line}`)
// Letters that stand where only Polish has them, in files with no other to go by; and the same bytes where French, Spanish and Portuguese have theirs.
for (const line of ['Będziemy tam. Będziesz?', 'Wszędzie tu byl spokój. Będziemy czekac.', 'BĘDZIE DOBRZE', 'Moja ręka!', 'Ręce do góry!', 'Mordercę!', 'Będę tam jutro.', 'Zaraz będę!', 'Idę na lekcję.', 'Skończ to.', 'Tańcz!', 'KOŃCZ']) for (const label of ['windows-1250', 'iso-8859-2']) assert.equal(decodeSubtitleBytes(encode(srt(line), label)), srt(line), `${label}: ${line}`)
for (const line of ['Être prêt pour la fête.', 'La pêche, même en forêt.', 'EMPÊCHEZ-LE !', 'El niño soñó. Mañana.', '¡SEÑOR! ¡AÑO NUEVO!', 'Três meses em português.', 'Você tem razão.', 'Ele lê muito.', 'Mercê de Deus.', 'Dê um passo.', 'Ele não crê.', 'O bebê dorme.', 'Lê isto!', 'Ele\\Nlê muito.', 'Quero que ele me\\Ndê um beijo.', 'Je pêche. Quel évêché !']) assert.equal(decodeSubtitleBytes(encode(srt(line), 'windows-1252')), srt(line), line)

// Every country, language and currency with a letter of its own that Node has a name for, as a file of one line.
{
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
  const pairs = [...letters].flatMap((a) => [...letters].map((b) => a + b))
  const codes = { region: pairs, language: pairs.map((pair) => pair.toLowerCase()), currency: Intl.supportedValuesOf('currency') }
  const wrong = []
  let tried = 0
  for (const [language, label] of [['pl', 'windows-1250'], ['pl', 'iso-8859-2'], ['fr', 'windows-1252'], ['pt', 'windows-1252'], ['pt-PT', 'windows-1252'], ['es', 'windows-1252'], ['da', 'windows-1252'], ['nl', 'windows-1252'], ['is', 'windows-1252'], ['ca', 'windows-1252']]) {
    const names = new Set(Object.entries(codes).flatMap(([type, list]) => { const name = new Intl.DisplayNames([language], { type, fallback: 'none' }); return list.map((code) => name.of(code)).filter((one) => /[^\0-\x7f]/.test(one || '')) }))
    for (const name of names) {
      let bytes
      try { bytes = encode(srt(name), label) } catch { continue } // it has a letter this encoding does not
      tried++
      if (decodeSubtitleBytes(bytes) !== srt(name)) wrong.push(`${language} ${label} ${name}`)
    }
  }
  assert.ok(tried > 1000)
  assert.deepEqual(wrong, ['fr windows-1252 Viêt Nam', 'pt-PT windows-1252 Niuê'])
}
for (const line of ['To jest następny odcinek.', 'Znasz ten język?', 'Często tu bywam.', 'Zęby!', 'Tędy!', 'Dobry sprzęt.', 'Dostęp i wstęp.', 'Po węgiersku.', 'Węgiel.', 'Chętnie.', 'We wnętrzu.', 'Ostry zakręt!', 'Klęska.', 'żona i żaba']) for (const label of ['windows-1250', 'iso-8859-2']) assert.equal(decodeSubtitleBytes(encode(srt(line), label)), srt(line), `${label}: ${line}`)
for (const line of ['Une crêpe, une guêpe.', 'Un arrêt, une enquête.', 'Honnête, le hêtre.', 'Bêbado três vezes.', 'Êxito!', '¿ese es tu hermano?', '¿y ahora qué, niño?']) assert.equal(decodeSubtitleBytes(encode(srt(line), 'windows-1252')), srt(line), line)

// A letter and the sign behind it can be UTF-8 for a letter of another alphabet, in a file with little else to go by.
for (const line of ['LE CAFÉ…', 'LE CAFÉ…\r\nVoilà.', 'Señor Ó’Brien', '“OLÉ”', 'É…', 'Au café…”', 'JAMÁS… ¿QUÉ?', 'DÉJÀ VU…']) assert.equal(decodeSubtitleBytes(encode(srt(line), 'windows-1252')), srt(line), line)
for (const line of ['Nǐ hǎo, wǒ ài nǐ.', 'wǒ', 'Δt = 5', 'xΔ', 'Да.', 'В', 'я', 'ה', 'ɔ', 'Ɔ', 'Bɔkina Faso', '酔', 'Åse, Òscar, Ôter, Örjan', 'SMÅ', 'Ē', 'ą', 'Œuvre', 'Ŕ', '3×4']) assert.equal(decodeSubtitleBytes(new TextEncoder().encode(srt(line))), srt(line), line)

for (const line of ['Öö on pikk.', 'Ää, ei!', 'Åå nei!', 'Öö. Ää. Üü.', 'Area:\\Nx³', 'x³\\Ny³']) assert.equal(decodeSubtitleBytes(encode(srt(line), 'windows-1252')), srt(line), line)
for (const line of ['Ні.\\NТак.', 'Так. Ні.', 'Ні!\\NҐанок', 'Добре.\\NЛі?', 'Ні, дякую.']) assert.equal(decodeSubtitleBytes(encode(srt(line), 'windows-1251')), srt(line), line)
for (const line of ['Да.', 'Нет, я не хочу.', 'Ну да!', 'Что?', 'Он там.', 'И всё?']) assert.equal(decodeSubtitleBytes(encode(srt(line), 'windows-1251')), srt(line), line)

// A damaged file with one endless run of such bytes takes no longer than reading it does.
for (const byte of [0xb3, 0xe6, 0xd3, 0x80, 0xc5]) {
  const damagedFile = new Uint8Array(4_000_000).fill(byte)
  const from = process.cpuUsage() // the time it works, not the time that passes on a busy machine
  decodeSubtitleBytes(damagedFile)
  const { user, system } = process.cpuUsage(from)
  assert.ok(user + system < 3_000_000, `${byte}: ${Math.round((user + system) / 1000)} ms`)
}

// "wołał" ends as x³ does, with a letter before it that only the old encodings have there.
{
  const letters = { ł: 0xb3, ę: 0xea, ż: 0xbf } // the same in both
  for (const text of ['Wołał cię.', 'Posłał go.', 'To działał system.', 'Leżał tam.']) assert.equal(decodeSubtitleBytes(Uint8Array.from([...text].map((one) => letters[one] ?? one.charCodeAt(0)))), text)
}
assert.equal(decodeSubtitleBytes(Uint8Array.from([...'Vol: 5x\xb3 + a\xb3'].map((one) => one.charCodeAt(0)))), 'Vol: 5x³ + a³')

// From the engine on Android to the page they go through JSON, and are the same there.
{
  const { packSubtitle, unpackSubtitle } = await import('./subtitleOverJson.js')
  const old = Uint8Array.from([0, 90, 97, 0xbf, 0xf3, 0xb3, 0xe6, 10, 0]).subarray(1, 8) // a part of a larger piece of memory, as Node reads files
  const message = { type: 'subtitleFile', data: { name: 'film.srt', data: old } }
  const there = unpackSubtitle(JSON.parse(JSON.stringify(packSubtitle(message))).data)
  assert.deepEqual([there.name, there.data instanceof Uint8Array, [...there.data], decodeSubtitleBytes(there.data)], ['film.srt', true, [...old], 'Zażółć\n'])
  assert.equal(decodeSubtitleBytes(JSON.parse(JSON.stringify(message)).data.data), '', 'as they are they do not arrive')
  const other = { type: 'files', data: [{ name: 'a' }] }
  assert.equal(packSubtitle(other), other)
  assert.deepEqual(unpackSubtitle({ name: 'a.srt', data: old }), { name: 'a.srt', data: old })
}

// Languages whose letters Windows-1252 has not, and the ones that have the same bytes for letters of their own.
for (const [label, ...lines] of [
  ['windows-1250', 'Děkuji ti, příteli.', 'Všechno bude v pořádku.', 'Můj bratr je silnější než ty.'],
  ['windows-1250', 'Ďakujem ti, priateľ môj.', 'Prišiel som ťa zachrániť.', 'Žiadny problém.'],
  ['windows-1250', 'Tűnj el innen, te őrült!', 'Köszönöm, barátom.', 'Erősebb vagyok, mint te.'],
  ['windows-1250', 'Došao sam te spasiti.', 'Tko je taj čovjek?', 'Možeš li mi pomoći?'],
  ['windows-1250', 'Aşteaptă-mă!', 'Mâine mergem la şcoală.', 'Mulţumesc, prietene.'],
  ['windows-1254', 'Bunca zaman neredeydin?', 'Gitmemiz lazım, artık çok geç.', 'Ağabeyim senden daha güçlü.', 'Teşekkür ederim, arkadaşım.'],
  ['windows-1252', 'Við verðum að fara, það er orðið seint.', 'Nýr dagur, ný ævintýri.', 'Þakka þér, bróðir minn.'],
  ['windows-1252', 'Où êtes-vous ? Tu es sûr ?', 'Noël chez mon cœur', 'L’hôtel brûle, dépêche-toi !'],
  ['windows-1252', 'Põe as mãos no chão!', 'É o 1º lugar, da 2ª vez.'],
  ['windows-1252', 'Šokolaad ja žanr, öö ja õhtu.', 'Aitäh, sõber.'],
  ['windows-1252', 'Han er stærkere end dig, søster!', 'Hvad gør du på gården?']
]) { const text = lines.map(srt).join('\r\n'); assert.equal(decodeSubtitleBytes(encode(text, label)), text, lines[0]) }

// Alphabets that share their bytes with Windows-1251, and ISO-8859-2 of Czech, Slovak and Croatian. Two cues are enough; each start is tried.
for (const [labels, ...lines] of [
  [['windows-1250', 'iso-8859-2'], 'Děkuji ti, příteli.', 'Všechno bude v pořádku.', 'Můj bratr je silnější než ty.', 'Musíme okamžitě odejít!'],
  [['windows-1250', 'iso-8859-2'], 'Ďakujem ti, priateľ môj, že si ma prišiel zachrániť.', 'Žiadny problém, všetko bude dobré.', 'Čo sa deje? Musíme ísť preč, už je príliš neskoro!'],
  [['windows-1250', 'iso-8859-2'], 'Došao sam te spasiti, čovječe.', 'Možeš li mi pomoći?', 'Nećeš pobjeći! Što želiš?'],
  [['windows-1253', 'iso-8859-7'], 'Καλημέρα, τι κάνεις;', 'Πρέπει να φύγουμε αμέσως!', 'Δεν ξέρω τι συμβαίνει εδώ.', 'Άκουσέ με, σε παρακαλώ.'],
  [['windows-1255', 'iso-8859-8'], 'שלום, מה שלומך?', 'אנחנו חייבים ללכת עכשיו!', 'אני לא יודע מה קורה כאן.', 'לאן הם הולכים?'],
  [['windows-1256', 'iso-8859-6'], 'يجب أن نذهب الآن إلى المدينة!', 'لا أعرف ما الذي يحدث هنا.', 'أين ذهب الناس في الصباح؟ البيت خال.'],
  [['windows-1251', 'koi8-r'], 'Привет, как дела?', 'Нам нужно уходить прямо сейчас!', 'Я не знаю, что здесь происходит.', 'Куда они идут?'],
  [['windows-1251', 'koi8-u'], 'Привіт, як справи?', 'Я не знаю, що тут відбувається.', 'Дякую тобі, друже.'],
  [['windows-1251'], 'Здравей, как си?', 'Трябва да тръгваме веднага!', 'ТОВА Е КРАЯТ!'],
  [['windows-1251'], 'Морамо одмах да идемо!', 'Не знам шта се овде дешава.', 'Хвала ти, пријатељу.']
]) for (const label of labels) for (const make of [srt, ass]) for (let at = 0, signs = new TextDecoder(label).decode(Uint8Array.from({ length: 256 }, (_, code) => code)); at < lines.length; at++) {
  const text = [lines[at], lines[(at + 1) % lines.length]].map(make).join('\r\n')
  // What an encoding lacks (a few signs of Arabic in ISO-8859-6) is left out of the text first.
  const written = [...text].filter((ch) => signs.includes(ch)).join('')
  assert.equal(decodeSubtitleBytes(encode(written, label)), written, `${label}: ${lines[at]}`)
}

/** Bytes of a text in a two-byte legacy encoding (Big5, GBK, EUC-JP, EUC-KR, Shift_JIS), made from TextDecoder. */
const multiTables = new Map()
function encodeMulti (text, label) {
  let table = multiTables.get(label)
  if (!table) {
    table = new Map()
    const dec = new TextDecoder(label)
    for (let i = 0; i < 128; i++) table.set(String.fromCharCode(i), [i])
    for (let a = 0x81; a <= 0xfe; a++) {
      for (let b = 0x40; b <= 0xfe; b++) {
        if (b === 0x7f) continue
        const ch = dec.decode(Uint8Array.of(a, b))
        if (ch.length === 1 && ch !== '\ufffd' && !table.has(ch)) table.set(ch, [a, b])
      }
    }
    multiTables.set(label, table)
  }
  const out = []
  for (const ch of text) {
    assert.ok(table.has(ch), `${label} has no ${ch}`)
    out.push(...table.get(ch))
  }
  return Uint8Array.from(out)
}

// Thai (Windows-874), Big5, EUC-JP, short EUC-KR/GBK, all-caps Greek & KOI8-R/U, and single-line files across legacy encodings.
for (const [label, ...lines] of [
  ['big5', '你好世界，我們去看海吧！', '這到底是怎麼回事？我不知道。', '快點逃走！已經來不及了！', '謝謝你，我的朋友。', '不要放棄！', '你在說什麼？', '你好嗎？', '別走！'],
  ['gbk', '你好世界，我们去看海吧！', '这到底是怎么回事？我不知道。', '快点逃走！已经来不及了！', '谢谢你，我的朋友。', '不要放弃！', '你在说什么？', '你好吗？', '别走！'],
  ['euc-jp', 'こんにちは、世界！', '「魔法少女」の戦いが始まる！', '早く逃げろ！もう時間がない！', 'ありがとう、友達よ。', '大丈夫？', '行こう！', 'もう大丈夫だ。', '信じられない…'],
  ['shift_jis', 'もう大丈夫だ。', '何をしているんだ？', 'みんな、行くぞ！', '信じられない…'],
  ['euc-kr', '안녕하세요 반갑습니다', '빨리 도망쳐! 시간이 없어!', '고마워, 내 친구.', '미안해.', '괜찮아?', '포기하지 마!']
]) for (const line of lines) for (const make of [srt, ass]) {
  assert.equal(decodeSubtitleBytes(encodeMulti(make(line), label)), make(line), `${label}: ${line}`)
}

for (const [label, ...lines] of [
  ['windows-874', 'สวัสดีครับ สบายดีไหม', 'เราต้องรีบไปเดี๋ยวนี้เลย', 'ฉันไม่รู้ว่าเกิดอะไรขึ้นที่นี่', 'ขอบคุณมากนะ เพื่อนรัก', 'ไปกันเถอะ!', 'คนดี', 'ไม่เป็นไร', 'เกิดอะไรขึ้น?', 'อย่ายอมแพ้นะ!', 'คุณกำลังพูดอะไรอยู่?'],
  ['windows-1253', 'Άκουσέ με, σε παρακαλώ.', 'ΚΑΛΗΜΕΡΑ, ΤΙ ΚΑΝΕΙΣ;', 'ΠΡΕΠΕΙ ΝΑ ΦΥΓΟΥΜΕ ΑΜΕΣΩΣ!', 'ΔΕΝ ΞΕΡΩ ΤΙ ΣΥΜΒΑΙΝΕΙ ΕΔΩ!', 'ΟΧΙ, ΜΗΝ ΦΥΓΕΙΣ!', 'ΕΥΧΑΡΙΣΤΩ ΠΟΛΥ!', 'ΣΤΑΜΑΤΑ ΤΩΡΑ!'],
  ['iso-8859-7', 'Άκουσέ με, σε παρακαλώ.', 'ΚΑΛΗΜΕΡΑ, ΤΙ ΚΑΝΕΙΣ;', 'ΠΡΕΠΕΙ ΝΑ ΦΥΓΟΥΜΕ ΑΜΕΣΩΣ!', 'ΟΧΙ, ΜΗΝ ΦΥΓΕΙΣ!', 'ΕΥΧΑΡΙΣΤΩ ΠΟΛΥ!'],
  ['koi8-r', 'Привет, как дела?', 'Нам нужно уходить прямо сейчас!', 'привет, как дела?', 'нам нужно уходить прямо сейчас!', 'ПРИВЕТ, КАК ДЕЛА?', 'НАМ НУЖНО УХОДИТЬ ПРЯМО СЕЙЧАС!', 'ПОДОЖДИ МЕНЯ!', 'ЧТО ПРОИСХОДИТ?', 'ОСТАНОВИСЬ!'],
  ['koi8-u', 'Привіт, як справи?', 'Дякую тобі, друже.', 'привіт, як справи?', 'ПРИВІТ, ЯК СПРАВИ?', 'ЩО ВІДБУВАЄТЬСЯ?', 'МИ ПОВИННІ ЙТИ!'],
  ['windows-1251', 'ПРИВЕТ, КАК ДЕЛА?', 'НАМ НУЖНО УХОДИТЬ ПРЯМО СЕЙЧАС!', 'ЗДРАВЕЙ, КАК СИ?', 'ТРЯБВА ДА ТРЪГВАМЕ ВЕДНАГА!', 'МОРАМО ОДМАХ ДА ИДЕМО!', 'привет, как дела?', 'он ушёл домой.', 'где он?'],
  ['windows-1250', 'Ďakujem ti, priateľ môj.', 'Žiadny problém.', 'Čo sa deje?', 'Došao sam te spasiti.', 'Tko je taj čovjek?', 'Tűnj el innen, te őrült!', 'Aşteaptă-mă!', 'Mâine mergem la şcoală.'],
  ['iso-8859-2', 'Ďakujem ti, priateľ môj.', 'Žiadny problém.', 'Čo sa deje?', 'Došao sam te spasiti.', 'Tko je taj čovjek?', 'Možeš li mi pomoći?'],
  ['windows-1254', 'Bunca zaman neredeydin?', 'Gitmemiz lazım, artık çok geç.', 'Ağabeyim senden daha güçlü.', 'Teşekkür ederim, arkadaşım.'],
  ['windows-1256', 'يجب أن نذهب الآن إلى المدينة!', 'لا أعرف ما الذي يحدث هنا.', 'أين ذهب الناس في الصباح؟', 'مرحبا، كيف حالك؟'],
  ['iso-8859-6', 'يجب أن نذهب الآن إلى المدينة!', 'لا أعرف ما الذي يحدث هنا.', 'أين ذهب الناس في الصباح؟'],
  ['windows-1255', 'שלום, מה שלומך?', 'אנחנו חייבים ללכת עכשיו!', 'אני לא יודע מה קורה כאן.', 'לאן הם הולכים?'],
  ['windows-1257', 'Šiandien mes turime skubėti, nežinau kas čia vyksta.', 'Ačiū labai, mano brangus drauge, viskas bus gerai.', 'Šodien mums jāsteidzas, es nezinu, kas te notiek.', 'Liels paldies, mans dārgais draugs, šī ir mūsu iespēja!'],
  ['windows-1252', 'È vero!', 'Caffè e tè.', 'Aitäh, sõber.', 'Šokolaad ja žanr.', 'Við verðum að fara.', 'Þakka þér!', '10µm film', '«Bonjour»', '1¾ cups']
]) for (const line of lines) for (const make of [srt, ass]) {
  assert.equal(decodeSubtitleBytes(encode(make(line), label)), make(line), `${label}: ${line}`)
}

// BOM-less UTF-16LE and UTF-16BE
{
  const sample = srt('Zażółć gęślą jaźń — Hello!')
  const le = Buffer.from(sample, 'utf16le')
  assert.equal(decodeSubtitleBytes(le), sample, 'BOM-less UTF-16LE')
  const be = Buffer.alloc(le.length)
  for (let i = 0; i + 1 < le.length; i += 2) { be[i] = le[i + 1]; be[i + 1] = le[i] }
  assert.equal(decodeSubtitleBytes(be), sample, 'BOM-less UTF-16BE')
  for (const cut of [le, be]) assert.ok(decodeSubtitleBytes(cut.subarray(0, -1)).startsWith(sample.slice(0, -1)), 'cut in the middle of its last letter, only that one is lost')
}

// Why a search or a download failed.
{
  const failing = (error) => downloadOnlineSubtitle('https://subs.example/a.srt', { fetchImpl: async () => { throw error } })
  assert.match(friendlyDownloadError((await failing(new TypeError('Failed to fetch'))).error), /connection/)
  assert.match(friendlyDownloadError((await failing(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))).error), /too long/)
  assert.equal(friendlyDownloadError((await failing(new Error('bad archive'))).error), 'Try another result.')
  assert.doesNotMatch(friendlySearchError(['AnimeTosho HTTP 403']), /key/i, 'it has none')
  assert.match(friendlySearchError(['SubDL HTTP 401']), /key/i)
  assert.match(friendlySearchError(['Jimaku: signal timed out']), /timed out/)
  const found = await searchOnlineSubtitles({ anilistId: 1, episode: 3, jimakuApiKey: 'k', fetchImpl: async (url) => url.includes('/search') ? Response.json([{ id: 5 }]) : new Response('', { status: 429 }) })
  assert.deepEqual([found.ok, found.errors], [false, ['Jimaku HTTP 429']], 'a refused file list is not "none found"')
}

// Episode 0: asked for as such, and never answered with another episode.
{
  const zero = (row) => resolveExternalIdsFromMappings({ mappings: { imdb_id: 'tt1234567' }, episodes: row ? { 0: row } : {} }, 0)
  assert.deepEqual([zero().seasonNumber, zero().episodeNumber], [1, 0])
  assert.deepEqual([zero({ seasonNumber: 0, episodeNumber: 2 }).seasonNumber, zero({ seasonNumber: 0, episodeNumber: 2 }).episodeNumber], [0, 2])
  const asked = []
  const search = (given, subtitles) => searchOnlineSubtitles({ anilistId: 1, title: 'Show', episode: 0, imdbId: 'tt1234567', jimakuApiKey: 'j', subdlApiKey: 's', ...given,
    fetchImpl: async (url) => {
      asked.push(String(url))
      if (url.includes('subdl')) return Response.json({ subtitles })
      return Response.json(url.includes('/search') ? [{ id: 5 }] : [])
    } })
  const sub = (n, name, extra = {}) => ({ n_id: n, release_name: name, languageCode: 'EN', url: `/subtitle/${n}.zip`, ...extra })
  const plain = await search({ seasonNumber: 1, episodeNumber: 0 }, [sub(1, 'Show.S01E01'), sub(2, 'Show.S01E00'), sub(3, 'Show season pack', { episode: null })])
  assert.deepEqual(plain.results.map((r) => r.label), ['Show.S01E00'])
  assert.ok(asked.some((url) => url.includes('tt1234567:1:0.json')) && asked.some((url) => url.includes('files?episode=0')) && asked.some((url) => url.includes('q=Show%2000')))
  const special = await search({ seasonNumber: 0, episodeNumber: 2 }, [sub(1, 'Show.S01E02'), sub(2, 'Show.S00E02'), sub(3, 'Show - 02')])
  assert.deepEqual(special.results.map((r) => r.label), ['Show.S00E02'])
}

console.log('subtitleEncoding selftest passed')
