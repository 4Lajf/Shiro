/**
 * What a release name states about where it came from and its resolution: the streaming service (`detectStreamingService`, the
 * modal's chip, and `stripStreamingServiceTokens` for the name beside it) and the resolution (`detectResolution`).
 * Ordering by quality runs locally in `listOrderRules.js`.
 */

/**
 * The streaming service a web release states it came from (`[CR WEB-DL]`, `.NF.WEB-DL.`,
 * `AMZN`, `HIDIVE`), or '' when it states none. Long service names count wherever they stand
 * as their own token; the two- and three-letter codes (CR, NF, ADN, ...) also spell ordinary
 * words, so they count only when the name also carries a WEB source tag.
 * @param {string} [title]
 * @returns {string} display name, e.g. 'Crunchyroll'
 */
export function detectStreamingService (title) {
  const hay = ` ${String(title || '').toUpperCase().replace(/[[\](){}._+-]/g, ' ').replace(/\s+/g, ' ')} `
  for (const [name, re] of STREAMING_SERVICE_NAMES) if (re.test(hay)) return name
  if (!/ WEB(?: ?DL| ?RIP)? /.test(hay)) return ''
  for (const [name, re] of STREAMING_SERVICE_CODES) if (re.test(hay)) return name
  return ''
}

/**
 * Every token `detectStreamingService` reads, removed from a display name once the service is shown as its own chip (owner
 * 2026-11-01: the name should not repeat what the labels say, e.g. "[CR]" beside a Crunchyroll chip).
 * @param {string} [text]
 */
export function stripStreamingServiceTokens (text) {
  return String(text || '').replace(/(^|[\s[\](){}._+-])(?:CRUNCHYROLL|NETFLIX|AMZN|DSNP|HIDIVE|HULU|ABEMA|B-?GLOBAL|BILIBILI(?:[\s._-]+INTERNATIONAL)?|BSTATION|BAHA|U-?NEXT|FUNIMATION|IQIYI|TVER|WETV|TENCENT|VIKI|SHAHID|ATVP|VRV|MGTV|KKTV|ANIMAX|ANI-?ONE|ANIMELAB|WAKANIM|LINETV|ANIMEONEGAI|CR|NF|AMZ|DSNY|ADN|HMAX|FUNI|IQ|DMM|HAMI|WAKA|BILI)(?=$|[\s[\](){}._+-])/gi, '$1')
}

/**
 * Service names unambiguous on their own (the haystack is upper-case, separators as spaces). Every service the benchmark
 * corpora name beside a WEB tag (34,081 such release names, 2026-11-02), so each gets its own chip and colour.
 */
const STREAMING_SERVICE_NAMES = Object.freeze([
  ['Crunchyroll', / CRUNCHYROLL /],
  ['Netflix', / NETFLIX /],
  ['Amazon', / AMZN /],
  ['Disney+', / DSNP /],
  ['HIDIVE', / HIDIVE /],
  ['Hulu', / HULU /],
  ['ABEMA', / ABEMA /],
  ['Bilibili', / (?:B GLOBAL|BILIBILI|BSTATION) /],
  ['Bahamut', / BAHA /],
  ['U-NEXT', / U NEXT /],
  ['Funimation', / FUNIMATION /],
  ['iQIYI', / IQIYI /],
  ['TVer', / TVER /],
  ['WeTV', / (?:WETV|TENCENT) /],
  ['Viki', / VIKI /],
  ['Shahid', / SHAHID /],
  ['Apple TV+', / ATVP /],
  ['VRV', / VRV /],
  ['MGTV', / MGTV /],
  ['KKTV', / KKTV /],
  ['Animax', / ANIMAX /],
  ['Ani-One', / ANI ONE /],
  ['AnimeLab', / ANIMELAB /],
  ['Wakanim', / WAKANIM /],
  ['LINE TV', / LINETV /],
  ['AnimeOnegai', / ANIMEONEGAI /]
])
/** Short codes that are a service only beside a WEB tag. */
const STREAMING_SERVICE_CODES = Object.freeze([
  ['Crunchyroll', / CR /],
  ['Netflix', / NF /],
  ['Amazon', / AMZ /],
  ['Disney+', / DSNY /],
  ['ADN', / ADN /],
  ['Max', / HMAX /],
  ['Funimation', / FUNI /],
  ['iQIYI', / IQ /],
  ['DMM', / DMM /],
  ['Hami Video', / HAMI /],
  ['Wakanim', / WAKA /],
  ['Bilibili', / BILI /]
])

/**
 * @param {string} hay
 * @param {any} parsed
 * @returns {string}
 */
export function detectResolution (hay, parsed) {
  const rawParsed = String(
    parsed?.videoResolution ||
    parsed?.video_resolution ||
    parsed?.raw?.video_resolution ||
    ''
  ).trim()
  if (rawParsed) {
    const cleaned = rawParsed.replace(/[pi]$/i, '')
    if (/^(2160|1080|720|540|480)$/.test(cleaned)) return cleaned
    if (/^(?:4k|uhd)$/i.test(rawParsed)) return '2160'
    const dimParsed = /^\d{3,4}[x×](2160|1080|720|540|480)$/i.exec(rawParsed)
    if (dimParsed) return dimParsed[1]
  }
  const text = String(hay || '')
  const explicit = text.match(/(?<![A-Za-z0-9])(2160|1080|720|540|480)[pi](?![A-Za-z0-9])/i)
  if (explicit) return explicit[1]
  if (/(?<![A-Za-z0-9])(?:4k|uhd)(?![A-Za-z0-9])/i.test(text)) return '2160'
  const dim = text.match(/(?<![A-Za-z0-9])(?:3840[x×](2160)|(?:1920|1440)[x×](1080)|1280[x×](720)|960[x×](540)|(?:854|848|720|640)[x×](480))(?![A-Za-z0-9])/i)
  if (dim) return dim[1] || dim[2] || dim[3] || dim[4] || dim[5] || ''
  return ''
}
