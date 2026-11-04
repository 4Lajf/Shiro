/**
 * Title folding the display reads (a release's identity on the modal's rows, a fansub group's name): lower case, no diacritics, no
 * punctuation. Moved out of the finder's `titleNormalize.js` (port audit 6 G5: the finder lives in the index server); the same
 * folds, so a name folds as it did. Pure, bounded caches.
 */
const punctuationCache = new Map()
const alnumCache = new Map()
const TITLE_CACHE_MAX = 1024

/** @param {Map<string, string>} cache @param {string} key @param {() => string} build */
function memoTitle (cache, key, build) {
  if (key.length > 2048) return build()
  const hit = cache.get(key)
  if (hit !== undefined) return hit
  const value = build()
  if (cache.size >= TITLE_CACHE_MAX) cache.clear()
  cache.set(key, value)
  return value
}

/** @param {string} title */
export function foldDiacritics (title) {
  return String(title || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
}

/**
 * @param {string} title
 * @returns {string}
 */
export function foldPunctuation (title) {
  const text = String(title || '')
  const cacheable = text.length <= 2048
  if (cacheable && punctuationCache.has(text)) return punctuationCache.get(text)
  const folded = foldDiacritics(text)
    .normalize('NFKD')
    .toLowerCase()
    // Season markers ×× / × (Kakegurui ××) → xx / x
    .replace(/××/g, ' xx ')
    .replace(/×/g, ' x ')
    .replace(/[☆★✦✧＊*]/g, ' ')
    // Scene lines glue words with underscores (`Kouchou_sensei_to_kujira`); treat like spaces.
    .replace(/_/g, ' ')
    // British / American spelling for theatre anthologies (`Comic Deformed Theatre`).
    .replace(/\btheatre\b/g, 'theater')
    .replace(/\bcomically\b/g, 'comic')
    .replace(/[~"'`“”‘’「」『』【】—–\-_:!?.,/\\[\](){}]/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/\s+/g, ' ')
    .trim()
  if (cacheable) {
    if (punctuationCache.size >= 1024) punctuationCache.delete(punctuationCache.keys().next().value)
    punctuationCache.set(text, folded)
  }
  return folded
}

/**
 * @param {string} title
 * @returns {string}
 */
export function foldAlnum (title) {
  const text = String(title || '')
  return memoTitle(alnumCache, text, () => foldPunctuation(text).replace(/[^a-z0-9]+/g, ''))
}

/**
 * The folded keys of a title and of it without its trailing parentheses (`Show (2024)` -> `show2024`, `show`).
 * @param {string} title
 * @returns {string[]}
 */
export function foldedTitleKeys (title) {
  const out = []
  let cur = String(title || '').trim()
  for (let i = 0; i < 4 && cur; i++) {
    const key = foldAlnum(cur)
    if (key && !out.includes(key)) out.push(key)
    const stripped = cur.replace(/\s*\([^()]*\)\s*$/, '').trim()
    if (stripped === cur) break
    cur = stripped
  }
  return out
}
