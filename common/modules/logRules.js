/**
 * The rules logSecrets.js goes by for keys and passwords in a line of text, in the order they are used. (Fields in JSON and lists are
 * read by a parser there, addresses by urlSecrets.js, and what the settings hold is cut out word for word.)
 *
 * Each has an example it is needed for: logSecrets.selftest.mjs takes the rules away one by one and sees the example leak its key. So a
 * rule that has become needless shows, and one that is changed is tried on what it is for. Pure, nothing but patterns.
 */
import { SECRET_WORD, SECRET_WHOLE_WORD, SECRET_IN_LOG, PASS_NAME, PW_NAME, INNER_QUOTE, isMadeOfWords, keysByLooks } from './urlSecrets.js'

export const HIDDEN = '(hidden)'
// Names are looked at up to a length, or a long line of the same word would take the app minutes.
export const SECRET_NAME = `(?:[\\w-]{0,64}${SECRET_WORD}[\\w-]{0,64}|${SECRET_WHOLE_WORD}|${SECRET_IN_LOG})`

// What stands for "nothing here" or was hidden already.
const NO_VALUE = '(?!\\\\*["\'`]|[{[]|(?:\\w{1,40}\\(\\d{1,9}\\) )?\\(hidden\\)|(?:undefined|null|true|false)(?:$|[\\s,;}\\])]))'

// What a rule needs to be there at all, where that is less common than the words of HAS_NAME.
const HEADERS = /authorization|cookie|x-/i
const PASSWORDS = /passw|passphrase/i
const INDEXES = /index|sources?url/i

/** Whether a word in the open is a password or key and none of the words a sentence goes on with: letters and digits (or other signs) mixed. */
const isKeyInText = (word) => {
  const text = word.replace(/[.,;:!?)\]}"'`]+$/, '')
  return text.length >= 6 && !/^\d{4}-\d\d-\d\d|^\(hidden|:\/\//.test(text) && /[a-z]/i.test(text) && (/\d/.test(text) || /\w[&%$#!*^+]\w/.test(text)) && !isMadeOfWords(text)
}
const looksLikeOne = (text) => keysByLooks(text).length > 0
// What is said of a password. Any other word behind "password is" is the password.
const SAID = 'wrong|incorrect|invalid|not|no|missing|empty|required|needed|necessary|set|unset|expired|correct|right|ok|okay|fine|good|bad|valid|unknown|too|very|still|already|now|never|always|only|also|being|been|the|a|an|in|on|at|of|for|from|with|without|by|to|as|same|different|new|old|saved|stored|kept|hidden|sent|used|unused|checked|changed|rejected|refused|accepted|denied|asked|given|gone|lost|undefined|null|true|false|longer|shorter|short|long|protected|encrypted|optional|blank|present|there|here|this|that|what|weak|strong|removed|deleted|cleared|left|read|written|ready|received|loaded|available|unavailable|and|or|but'

/**
 * @typedef {{ name: string, find: RegExp, put: string | ((...found: string[]) => string), needed?: RegExp, example: string, key?: string }} LogRule
 * `needed`: what has to be in the text at all. `key`: what must not be left of the example, "PLAIN" unless it says otherwise.
 */

/** @type {LogRule[]} */
export const RULES = [
  // The two lines older versions wrote, whatever the tokens looked like.
  {
    name: 'old lines about MyAnimeList\'s tokens',
    find: /((?:refresh authorization token|updated to token)\s+)\S+(\s+with the refresh token\s+)\S+/gi,
    put: `$1${HIDDEN}$2${HIDDEN}`,
    example: 'updated to token PLAIN with the refresh token PLAIN'
  },
  // A sign-in token in its usual form: three dot-joined runs starting "eyJ" (AniList, MyAnimeList access tokens).
  {
    name: 'sign-in token by its form',
    // (Inside a longer run only a short one is looked for, or a text full of "-eyJ" would be gone through once for each.)
    find: /(?:(?<![\w-])eyJ[\w-]{8,}|\beyJ[\w-]{8,1000})\.[\w-]{8,}\.[\w-]{8,}/g,
    put: HIDDEN,
    example: 'got eyJPLAINabcdef.eyJzdWIiOiIx.SflKxwRJSMeK'
  },
  // MyAnimeList's refresh token: a long run of hex digits starting "def50".
  {
    name: 'MyAnimeList\'s refresh token by its form',
    find: /\bdef50[0-9a-f]{60,}/gi,
    put: HIDDEN,
    example: `got def50${'a1b2c3'.repeat(11)}`,
    key: 'a1b2c3'
  },
  // Shiru remote host / companion bearer tokens and derived WoL relay tokens.
  // without a capital or digit it is a name, like shiru-anime-extensions
  {
    name: 'token of the PC host',
    find: /\bshiru-(?=[\w-]{0,64}[A-Z\d])[A-Za-z0-9_-]{20,}/g,
    put: HIDDEN,
    example: 'got shiru-PLAIN0123456789abcdef'
  },
  {
    name: 'token to wake the PC',
    find: /\bwol-[0-9a-f]{32,}\b/gi,
    put: HIDDEN,
    example: `got wol-${'a1b2c3d4'.repeat(4)}`,
    key: 'a1b2c3'
  },
  // Request headers that sign in, as they stand in a request: up to the end of the line. (In quotes they are fields like those above.)
  {
    name: 'header, to the end of the line',
    find: /(?<![\w-])((?:(?:[\w-]{0,40}-)?authorization|(?:set-)?cookie|x-[\w-]{0,40}(?:key|token|auth))[^\S\r\n]*[:=][^\S\r\n]*)(?!\\*["'`]|[{[]|\(hidden\))[^\s][^\r\n]*/gi,
    put: `$1${HIDDEN}`,
    needed: HEADERS,
    example: 'Cookie: a=1; PLAIN'
  },
  // Of one that starts with a bracket the first part was hidden as a list.
  {
    name: 'header that starts with a bracket',
    find: /(?<![\w-])((?:(?:[\w-]{0,40}-)?authorization|(?:set-)?cookie|x-[\w-]{0,40}(?:key|token|auth))[^\S\r\n]*[:=][^\S\r\n]*\(hidden\))[^\S\r\n]+[^\s,}\])][^\r\n]*/gi,
    put: '$1',
    needed: HEADERS,
    example: 'Cookie: [1] PLAIN'
  },
  // Of such a line only the first part can stand in quotes (`Cookie: "a"=b; c`). In an object a comma or bracket follows.
  {
    name: 'header that starts in quotes',
    find: /(?<![\w-])((?:(?:[\w-]{0,40}-)?authorization|(?:set-)?cookie|x-[\w-]{0,40}(?:key|token|auth))[^\S\r\n]*[:=][^\S\r\n]*["'`](?:\(hidden\))?["'`])[^\S\r\n]*[^\s,}\])][^\r\n]*/gi,
    put: '$1',
    needed: HEADERS,
    example: 'Cookie="a"=b, PLAIN'
  },
  // Likewise what follows such a quote without a space: `password: "a"b`.
  {
    name: 'what stands right behind a quoted value',
    find: new RegExp(`(?<![\\w-])(${SECRET_NAME}[^\\S\\r\\n]*[:=][^\\S\\r\\n]*["'\`]\\(hidden\\)["'\`])[^\\s,;}\\])"'\`\\\\<>&][^\\s,;}\\])]*`, 'gi'),
    put: '$1',
    example: 'token: "a"PLAIN'
  },
  // What a device is paired with, or a PIN: it stands in sentences as well, and the app writes it in two halves. Before the rules for any
  // value, which end at the space between them; and only when there is nothing else to it, for those know better about the rest.
  {
    name: 'pairing code',
    find: /(?<![\w-])((?:pin|[\w-]{0,64}pair(?:ing)?[ _-]?code)[^\w\r\n]{1,24}(?:(?:is|was)[^\w\r\n]{1,12})?)(?:\d{4,8}|\d{3}[ -]\d{3})(?=[.,;:!?]?(?:[\s"'`)\]}\\]|$))/gi,
    put: `$1${HIDDEN}`,
    example: 'pairing code: 482 913',
    key: '913'
  },
  // A token, key or password written as name=value. ("name": "value" is read by hideFields.)
  {
    name: 'name=value',
    find: new RegExp(`(?<![\\w-])(${SECRET_NAME}(?:\\[[\\w-]{0,20}\\])?)=(?!>)(?!\\(hidden\\))(?:[^&\\s"'\`<>]|${INNER_QUOTE})+`, 'gi'),
    put: `$1=${HIDDEN}`,
    example: 'token=PLAIN'
  },
  // The same percent-encoded: such a value ends at an "&" or "#" encoded as many times as its "=".
  {
    name: 'name=value, encoded',
    find: new RegExp(`(?<![\\w-])(${SECRET_NAME}%((?:25)*)3D)(?:(?!%\\2(?:26|23))(?:[^&\\s"'\`<>]|${INNER_QUOTE}))+`, 'gi'),
    put: `$1${HIDDEN}`,
    example: 'token%3DPLAIN'
  },
  // A field of JSON that stands encoded in an address.
  {
    name: 'field of JSON, encoded',
    find: new RegExp(`(%(?:25)*22(?:${SECRET_NAME})%(?:25)*22(?:%(?:25)*20)*%(?:25)*3A(?:%(?:25)*20)*%(?:25)*22)(?:(?!%(?:25)*22)[^&\\s"'<>])+`, 'gi'),
    put: `$1${HIDDEN}`,
    example: encodeURIComponent('{"apiKey":"PLAIN"}')
  },
  // A password can be several words, with commas: up to the end of the line.
  {
    name: 'password of several words',
    find: new RegExp(`(?<![\\w-])([\\w-]{0,64}(?:passw|passphrase)[\\w-]{0,64}(?:[^\\S\\r\\n]{1,8}is)?(?:[^\\S\\r\\n]*:|[^\\S\\r\\n]+=(?=[^\\S\\r\\n]))[^\\S\\r\\n]*)${NO_VALUE}[^\\s][^\\r\\n]*`, 'gi'),
    put: `$1${HIDDEN}`,
    needed: PASSWORDS,
    example: 'password: a, PLAIN'
  },
  // As it stands in code: `setApiKey('...')`.
  {
    name: 'name("value")',
    find: new RegExp(`(?<![\\w-])(${SECRET_NAME}\\(\\s{0,8}\\\\{0,16}["'\`])(?!\\(hidden\\))[^"'\`\\\\\\r\\n]{6,}(?=\\\\{0,16}["'\`])`, 'gi'),
    put: `$1${HIDDEN}`,
    example: "setApiKey('PLAIN-1')"
  },
  // In quotes right behind the name: `password "..." rejected`.
  {
    name: 'name "value"',
    find: new RegExp(`(?<![\\w-])(${SECRET_NAME}[^\\S\\r\\n]{1,8}\\\\{0,16}["'\`])(?!\\(hidden\\))[^"'\`\\\\\\r\\n]{6,}(?=\\\\{0,16}["'\`])`, 'gi'),
    put: `$1${HIDDEN}`,
    example: 'password "PLAIN-1" rejected'
  },
  // Said in a sentence: in quotes any value, else one with a digit in it. ("password is wrong", "token is expired")
  {
    name: 'name is value',
    find: new RegExp(`(?<![\\w-])(${SECRET_NAME}[^\\S\\r\\n]{1,8}(?:is|was)[^\\S\\r\\n]{1,8})(?:(\\\\{0,16}["'\`])(?!\\(hidden\\))[^"'\`\\\\\\r\\n]+|(?=[^\\s\\d]{0,64}\\d)[^\\s"'\`]{6,})`, 'gi'),
    put: `$1$2${HIDDEN}`,
    example: 'token is PLAIN-1'
  },
  // The address of a search index: any path of it can be the key (see isPrivateAddress).
  {
    name: 'search index address',
    find: /(?<![\w-])((?:[\w-]{0,64}index[\w-]{0,64}|sources?url)\\{0,16}["'`]?(?:\s*(?:[=-]>|[:=,])\s*|[^\S\r\n]+)\\{0,16}["'`]?https?:(?:\\{0,16}\/){2}[^\s"'`\\/?#,;}]+)\\{0,16}\/[^\s"'`\\,;}](?:[^\s"'`,;}\\]|\\+\/|[,;}](?=[^\s"'`]))*/gi,
    put: `$1/${HIDDEN}`,
    needed: INDEXES,
    example: 'indexUrl: https://a.example/PLAIN'
  },
  {
    name: 'search index address before its name',
    find: /((?<![\w-])value\\{0,16}["'`]?\s{0,8}:\s{0,8}\\{0,16}["'`]https?:(?:\\{0,16}\/){2}[^\s"'`\\/?#,;}]+)\\{0,16}\/(?:[^\s"'`\\]|\\+\/)+(?=\\{0,16}["'`]\s{0,8},[^{}[\]\r\n]{0,200}?(?:name|key|id|header)\\{0,16}["'`]?\s{0,8}:\s{0,8}\\{0,16}["'`](?:[\w-]{0,64}index[\w-]{0,64}|sources?url)\\{0,16}["'`])/gi,
    put: `$1/${HIDDEN}`,
    needed: INDEXES,
    example: '{"value":"https://a.example/PLAIN","name":"indexUrl"}'
  },
  {
    name: 'search index address, encoded',
    find: /(?<![\w-])((?:[\w-]{0,64}index[\w-]{0,64}|sources?url)(?:=|%(?:25)*3D)https?%(?:25)*3A(?:%(?:25)*2F){2}(?:[^%\s"'`&]|%(?:25)*(?:3A|40|5B|5D))+%(?:25)*2F)[^\s"'`&]+/gi,
    put: `$1${HIDDEN}`,
    needed: INDEXES,
    example: 'indexUrl=https%3A%2F%2Fa.example%2FPLAIN'
  },
  {
    name: 'search index address beside its name',
    find: /(?<![\w-])((?:name|key|id|header)\\{0,16}["'`]?\s{0,8}:\s{0,8}\\{0,16}["'`](?:[\w-]{0,64}index[\w-]{0,64}|sources?url)\\{0,16}["'`]\s{0,8},[^{}[\]\r\n]{0,200}?value\\{0,16}["'`]?\s{0,8}:\s{0,8}\\{0,16}["'`]https?:(?:\\{0,16}\/){2}[^\s"'`\\/?#,;}]+)\\{0,16}\/(?:[^\s"'`\\]|\\+\/)+/gi,
    put: `$1/${HIDDEN}`,
    needed: INDEXES,
    example: '{"name":"indexUrl","value":"https://a.example/PLAIN"}'
  },
  // A field written as a line of settings: `apiKey: value`, `password = value`. Of a "token" also a word can be said ("token: received").
  {
    name: 'name: value',
    find: new RegExp(`(?<![\\w-])((?:[\\w-]{0,64}(?:passw|passphrase|passkey|passcode|pin[-_]?code|secret|pwd|credential|code_verifier|key)[\\w-]{0,64}|pin|${PW_NAME}|${PASS_NAME}|auth)(?<=${SECRET_NAME})(?:[^\\S\\r\\n]{1,8}is)?[^\\S\\r\\n]*(?:[=-]>|[:=](?!>))[^\\S\\r\\n]*)${NO_VALUE}\\S*[^\\s,;}\\])]`, 'gi'),
    put: `$1${HIDDEN}`,
    example: 'apiKey: PLAIN'
  },
  // The other words of a password of which one was hidden, up to the next name with a value or the end of the line.
  {
    name: 'further words of a password',
    find: new RegExp(`(?<![\\w-])([\\w-]{0,64}(?:passw|passphrase)[\\w-]{0,64}[^\\S\\r\\n]*[:=][^\\S\\r\\n]*\\(hidden\\))(?:[^\\S\\r\\n]+(?![\\w-]{1,64}[:=])[^\\s}\\])]+)+`, 'gi'),
    put: '$1',
    needed: PASSWORDS,
    example: 'password=a, PLAIN'
  },
  // One that starts with a digit, which JSON writes without quotes when it is only digits.
  {
    name: 'number as a password',
    find: /(?<![\w-])((?:pin|[\w-]{0,64}(?:passw|passcode|pin[-_]?code|pwd|pair(?:ing)?[-_]?code)[\w-]{0,64})\\{0,16}["'`]?(?:\s{1,4}is)?\s*[:=]\s*)\d[^\s,;}\])"'`\\]*/gi,
    put: `$1${HIDDEN}`,
    example: '{"pwd":123456}',
    key: '123456'
  },
  {
    name: 'name: value that looks like a key',
    find: new RegExp(`(?<![\\w-])(${SECRET_NAME}[^\\S\\r\\n]*(?:[=-]>|[:=])[^\\S\\r\\n]*)(?=[^\\s"',;}]{0,200}[\\d_]|[^\\s"',;}]{20})[^\\s"',;{}()[\\]]{8,}`, 'gi'),
    put: `$1${HIDDEN}`,
    example: 'token: PLAIN12345'
  },
  // Of letters alone it is no word when small and capital ones are mixed. (A rule that sees no difference between them finds it.)
  {
    name: 'name: letters that look like a key',
    find: new RegExp(`(?<![\\w-])(${SECRET_NAME}[^\\S\\r\\n]*(?:[=-]>|[:=])[^\\S\\r\\n]*)([a-z-]{12,19})(?![\\w-])`, 'gi'),
    put: (all, name, value) => /[a-z]/.test(value) && /.[A-Z]/.test(value) ? `${name}${HIDDEN}` : all,
    example: 'token: abcPLAINxyzq'
  },
  // On a command line, in the sign-in of a news server, and as XML.
  {
    name: 'option on a command line',
    find: new RegExp(`(--?${SECRET_NAME}[^\\S\\r\\n]+)(?!--?[a-z][a-z-]{0,30}(?:[=\\s]|$))(?:"[^"\\r\\n]*"|'[^'\\r\\n]*'|[^\\s])+`, 'gi'),
    put: `$1${HIDDEN}`,
    example: 'run --token PLAIN'
  },
  {
    name: 'sign-in of a news server',
    find: /(\bAUTHINFO\s+(?:USER|PASS)\s+)[^\r\n]+/gi,
    put: `$1${HIDDEN}`,
    example: 'AUTHINFO PASS PLAIN'
  },
  {
    name: 'XML',
    find: new RegExp(`(<${SECRET_NAME}(?:\\s[^<>]{0,200})?>)[^<]+`, 'gi'),
    put: `$1${HIDDEN}`,
    example: '<apikey>PLAIN</apikey>'
  },
  // Written apart, and names that say so only here.
  {
    name: 'api key written apart',
    find: /(?<![\w-])((?:(?:api|secret|access|private|license) key|bearer)[^\S\r\n]*[:=][^\S\r\n]*)(?!\(hidden\))[^\s,;}\])]+/gi,
    put: `$1${HIDDEN}`,
    example: 'api key: PLAIN'
  },
  {
    name: 'api key in a sentence',
    find: /(?<![\w-])((?:api|secret|access|private|license) key[^\S\r\n]+(?:is[^\S\r\n]+)?["'`]?)(?=[^\s"'`]{0,200}\d|[^\s"'`]{20})[^\s"'`,;}\])]{8,}/gi,
    put: `$1${HIDDEN}`,
    example: 'API key is PLAIN12345'
  },
  // A session by its number, and a sign-in without the name of its header.
  {
    name: 'session',
    find: /(?<![\w-])([\w-]{0,40}sess(?:ion)?=)(?!\(hidden\))[^&\s"'`<>;]{6,}/gi,
    put: `$1${HIDDEN}`,
    example: 'phpsess=PLAIN12'
  },
  {
    name: 'Basic without its header',
    find: /\b(Basic\s+)(?=[A-Za-z0-9+/]*(?:[a-z][A-Z]|\d|={1,2}(?![\w=])))[A-Za-z0-9+/]{8,}={0,2}/g,
    put: `$1${HIDDEN}`,
    example: 'sent Basic PLAINplain12'
  },
  {
    name: 'Bearer without its header',
    find: /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/g,
    put: `$1${HIDDEN}`,
    example: 'sent Bearer PLAINplain'
  },
  {
    name: 'bearer in small letters',
    find: /\b(bearer\s+)(?=[\w.~+/=-]*\d)[\w.~+/=-]{16,}/gi,
    put: `$1${HIDDEN}`,
    example: 'sent bearer PLAINplainplain12'
  },
  // Said in the open, with nothing between the name and the value: `apikey <key>`, `pairing secret <key>`.
  {
    name: 'name value',
    find: new RegExp(`(?<![\\w-])(${SECRET_NAME}[^\\S\\r\\n]{1,8})([^\\s"'\`<>()[\\]{}=:]{8,})(?![^\\s.,;)\\]}])`, 'gi'),
    put: (all, name, value) => (isKeyInText(value) ? `${name}${HIDDEN}` : all),
    example: 'apikey PLAIN4k9Xp3Lm7'
  },
  {
    name: 'password is a word',
    find: new RegExp(`(?<![\\w-])([\\w-]{0,64}(?:passw|passphrase)[\\w-]{0,64}[^\\S\\r\\n]{1,8}(?:is|was)[^\\S\\r\\n]{1,8})(?!(?:${SAID})(?![\\w-])|\\(hidden\\))[^\\s"'\`]{4,}`, 'gi'),
    put: `$1${HIDDEN}`,
    needed: PASSWORDS,
    example: 'password is PLAINhunter'
  },
  // Of whom or for what it is: `password for <server> is <password>`, `token of <name>: <key>`.
  {
    name: 'password for something',
    find: new RegExp(`(?<![\\w-])([\\w-]{0,64}(?:passw|passphrase)[\\w-]{0,64}[^\\S\\r\\n]{1,8}(?:for|of|to|at|on)[^\\S\\r\\n]{1,8}[^\\r\\n]{1,200}?(?::[^\\S\\r\\n]{1,8}|[^\\S\\r\\n]{1,8}(?:=|is|was)[^\\S\\r\\n]{1,8}))(?!(?:${SAID})(?![\\w-])|\\(hidden\\))[^\\s][^\\r\\n]*`, 'gi'),
    put: `$1${HIDDEN}`,
    needed: PASSWORDS,
    example: 'password for a.example is PLAIN words'
  },
  {
    name: 'key of something',
    find: new RegExp(`(?<![\\w-])(${SECRET_NAME}[^\\S\\r\\n]{1,8}(?:for|of|to|at|on)[^\\S\\r\\n]{1,8}[^\\s]{1,200}?(?::[^\\S\\r\\n]{1,8}|[^\\S\\r\\n]{1,8}(?:=|is|was)[^\\S\\r\\n]{1,8}))([^\\s"'\`]{6,})`, 'gi'),
    put: (all, name, value) => (isKeyInText(value) ? `${name}${HIDDEN}` : all),
    needed: /\s(?:for|of|to|at|on)\s/i,
    example: 'token of bob is PLAIN4k9Xp3Lm7'
  },
  // In a line of its own under the name, as in YAML or a note.
  {
    name: 'value under its name',
    find: new RegExp(`(?<![\\w-])(${SECRET_NAME}[^\\S\\r\\n]*:?[^\\S\\r\\n]*\\r?\\n[^\\S\\r\\n]*(?:-[^\\S\\r\\n]+)?["'\`]?)([^\\s"'\`]{6,})(?=["'\`]?[^\\S\\r\\n]*(?:\\r?\\n|$))`, 'gi'),
    put: (all, name, value) => (isKeyInText(value) ? `${name}${HIDDEN}` : all),
    needed: /[a-z][^\S\r\n]*:?[^\S\r\n]*\r?\n[^\S\r\n]*["\'`-]?[^\s[]/i,
    example: 'password\nPLAIN-4k9Xp3\n'
  },
  {
    name: 'sign-in of curl',
    find: /(?<=\bcurl\b[^\r\n]{0,2000}?\s)((?:-[a-z]{0,8}u|--(?:proxy-)?user)(?:=|[^\S\r\n]{0,8}))(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s"'=][^\s]*:[^\s]*)/gi,
    put: `$1${HIDDEN}`,
    needed: /curl/i,
    example: 'curl -u bob:PLAIN https://a.example'
  },
  {
    name: 'name:password of who signs in',
    find: /(\b(?:log[- ]?[io]n|sign[- ]?in|auth\w{0,12})\b[^\r\n:]{0,60}\b(?:for|as|of|with|by)[^\S\r\n]{1,8}[^\s:/]{1,64}:)(?!\d{1,5}(?![\w&%$#!*^+-])|\/\/|\(hidden\))[^\s]{4,}/gi,
    put: `$1${HIDDEN}`,
    needed: /(?:log|sign|auth).{0,90}:\S/i,
    example: 'login failed for bob:PLAINword'
  },
  // In other languages people write in.
  {
    name: 'password in another language',
    find: /((?:has[łl](?:o|a|em)|kennwort|contrase(?:ñ|n)a|senha|mot de passe|парол[ьяю])[^\S\r\n]*(?::|=|[^\S\r\n](?:to|jest|ist|es|é|est)[^\S\r\n])[^\S\r\n]*)(?!\(hidden\))[^\s][^\r\n]*/gi,
    put: `$1${HIDDEN}`,
    needed: /has[łl]|kennwort|contrase|senha|mot de passe|парол/i,
    example: 'hasło: PLAIN słowo'
  },
  // What a call is given beside the key, or a key without quotes: `setApiKey(1, '<key>')`, `token: (<key>)`.
  {
    name: 'name(..., value)',
    find: new RegExp(`(?<![\\w-])(${SECRET_NAME}(?:[^\\S\\r\\n]{0,8}[:=][^\\S\\r\\n]{0,8})?\\()([^()\\r\\n]{6,400})(?=\\))`, 'gi'),
    put: (all, name, given) => name + given.replace(/(["'`])((?:(?!\1).){6,})\1/g, (quoted, sign, value) => (isKeyInText(value) || looksLikeOne(value) ? `${sign}${HIDDEN}${sign}` : quoted)).replace(/[\w+/=.-]{8,}/g, (word) => (isKeyInText(word) ? HIDDEN : word)),
    needed: /\([^()\r\n]{6}/,
    example: "setApiKey(1, 'PLAIN4k9Xp3Lm7')"
  },
  {
    name: 'XML attributes',
    find: new RegExp(`((?<![\\w-])(?:name|key|id)=(["'])${SECRET_NAME}\\2[^<>\\r\\n]{0,200}?\\svalue=(["']))(?:(?!\\3)[^\\r\\n])+`, 'gi'),
    put: `$1${HIDDEN}`,
    needed: /value=/i,
    example: '<add key="apikey" value="PLAIN"/>'
  },
  {
    name: 'XML attributes, value first',
    find: new RegExp(`((?<![\\w-])value=(["']))(?:(?!\\2)[^\\r\\n]){1,2000}(?=\\2[^<>\\r\\n]{0,200}?\\s(?:name|key|id)=(["'])${SECRET_NAME}\\3)`, 'gi'),
    put: `$1${HIDDEN}`,
    needed: /value=/i,
    example: '<add value="PLAIN" key="apikey"/>'
  },
  // Names that mean many things: only what looks like a key is one.
  {
    name: 'key, code or protocol that looks like a key',
    find: /(?<![\w-])((?:key|code|ticket|sec-websocket-protocol)\\{0,16}["'`]?[^\S\r\n]*[:=][^\S\r\n]*\\{0,16}["'`]?)([\w+/=.-]{16,})/gi,
    put: (all, name, value) => (looksLikeOne(value) ? `${name}${HIDDEN}` : all),
    example: 'key=PLAIN4k9Xp3Lm7Qa2W'
  }
]
