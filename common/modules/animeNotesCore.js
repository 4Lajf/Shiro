/**
 * Pure, import-free helpers for Shiro's in-app Anime Notes system.
 * In-app notes are kept locally in Shiro (`shiro-local-anime-notes`) and are strictly
 * separate from AniList `notes`, MyAnimeList `comments`, and LocalList list-entry `notes`.
 *
 * Plain text format:
 *   First non-empty line = short badge label (e.g. "With Sarah", "With Alex, Sam")
 *   Remaining lines = optional details (shown in Details, Editor, and hover tooltip)
 */

export const MAX_NOTE_LENGTH = 2000
export const MAX_LABEL_LENGTH = 80

/** Six calm, distinct accent hues aligned with Shiro's dark-UI palette for deterministic per-label note chips. */
export const NOTE_HUES = Object.freeze([
  Object.freeze({ name: 'violet', hex: '#9d8be0' }),
  Object.freeze({ name: 'rose', hex: '#d67a90' }),
  Object.freeze({ name: 'sky', hex: '#5ea9d6' }),
  Object.freeze({ name: 'amber', hex: '#d99a6c' }),
  Object.freeze({ name: 'sage', hex: '#7ab38a' }),
  Object.freeze({ name: 'slate', hex: '#919eb0' })
])

const WITH_PREFIX_RX = /^\s*with\s*[:\-]?\s+(.+)$/i
const PEOPLE_SPLIT_RX = /\s*(?:,|&|\+|\band\b)\s*/i

/**
 * Normalize a note label for case-insensitive grouping, filtering, and deduplication.
 * @param {string} label
 * @returns {string}
 */
export function normalizeNoteKey (label) {
  return String(label || '').trim().replace(/\s+/g, ' ').toLowerCase()
}

/**
 * Read the raw plain-text in-app note from a note entry or record.
 * @param {any} item
 * @returns {string}
 */
export function noteOf (item) {
  if (typeof item === 'string') return item
  const raw = item?.text ?? item?.notes ?? item?.mediaListEntry?.notes
  return typeof raw === 'string' ? raw : ''
}

/**
 * Parse a plain-text anime note into its short display label (first non-empty line),
 * optional multi-line details, normalized lookup key, and extracted people names (if any).
 * @param {string} raw
 * @returns {{ raw: string, label: string, details: string, key: string, people: string[] }}
 */
export function parseAnimeNote (raw) {
  const text = String(raw || '').replace(/\r\n?/g, '\n')
  const lines = text.split('\n')
  const firstIdx = lines.findIndex((line) => line.trim().length > 0)
  if (firstIdx < 0) {
    return { raw: '', label: '', details: '', key: '', people: [] }
  }
  const label = lines[firstIdx].trim()
  const details = lines.slice(firstIdx + 1).join('\n').trim()
  const key = normalizeNoteKey(label)

  const people = []
  const seenPeople = new Set()
  const withMatch = WITH_PREFIX_RX.exec(label)
  if (withMatch?.[1]) {
    for (const part of withMatch[1].split(PEOPLE_SPLIT_RX)) {
      const name = part.trim().slice(0, 40)
      const lower = name.toLowerCase()
      if (name && !seenPeople.has(lower)) {
        seenPeople.add(lower)
        people.push(name)
      }
    }
  }

  return { raw: text.trim(), label, details, key, people }
}

/**
 * Compose a label and optional details back into clean plain text for Shiro's in-app notes.
 * @param {string} label
 * @param {string} [details]
 * @returns {string}
 */
export function composeAnimeNote (label, details = '') {
  const cleanLabel = String(label || '').replace(/\r\n?/g, ' ').replace(/\n+/g, ' ').trim()
  const cleanDetails = String(details || '').replace(/\r\n?/g, '\n').trim()
  if (!cleanLabel && !cleanDetails) return ''
  if (!cleanLabel) return cleanDetails.slice(0, MAX_NOTE_LENGTH)
  if (!cleanDetails) return cleanLabel.slice(0, MAX_NOTE_LENGTH)
  return `${cleanLabel}\n${cleanDetails}`.slice(0, MAX_NOTE_LENGTH)
}

/**
 * Deterministic hue for any note label (same label always maps to the same color across all screens).
 * @param {string} label
 * @returns {{ name: string, hex: string }}
 */
export function noteHueFor (label) {
  const key = normalizeNoteKey(label)
  if (!key) return NOTE_HUES[NOTE_HUES.length - 1]
  let hash = 2166136261
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  const idx = (hash >>> 0) % NOTE_HUES.length
  return NOTE_HUES[idx]
}

/**
 * Collect distinct note labels across an iterable of media objects, ordered by frequency desc
 * then alphabetically, keeping the first-seen display casing per normalized key.
 * @param {Iterable<any>} medias
 * @param {{ limit?: number }} [opts]
 * @returns {Array<{ label: string, key: string, count: number, hue: { name: string, hex: string } }>}
 */
export function collectKnownNoteLabels (medias, { limit = 12 } = {}) {
  /** @type {Map<string, { label: string, key: string, count: number, lastAt: number }>} */
  const counts = new Map()
  const seenIds = new Set()
  for (const media of medias || []) {
    if (!media) continue
    const id = media.id
    if (id != null) {
      if (seenIds.has(id)) continue
      seenIds.add(id)
    }
    const parsed = parseAnimeNote(noteOf(media))
    if (!parsed.key) continue
    const updatedAt = Number(media?.updatedAt ?? media?.mediaListEntry?.updatedAt) || 0
    const prev = counts.get(parsed.key)
    if (prev) {
      prev.count += 1
      if (updatedAt > prev.lastAt) prev.lastAt = updatedAt
    } else {
      counts.set(parsed.key, { label: parsed.label, key: parsed.key, count: 1, lastAt: updatedAt })
    }
  }
  const list = [...counts.values()].sort((a, b) =>
    (b.count - a.count) ||
    (b.lastAt - a.lastAt) ||
    a.label.localeCompare(b.label, undefined, { sensitivity: 'base' })
  )
  return list.slice(0, Math.max(1, limit)).map((item) => ({
    label: item.label,
    key: item.key,
    count: item.count,
    hue: noteHueFor(item.label)
  }))
}

const DEFAULT_COLLATOR = new Intl.Collator(undefined, { sensitivity: 'base' })

/**
 * Compare two items by their note label, keeping items WITHOUT a note strictly at the bottom
 * in BOTH ascending and descending sort directions. Ties break by `sortTitle`.
 * @param {{ noteLabel?: string, noteDetails?: string, sortTitle?: string }} a
 * @param {{ noteLabel?: string, noteDetails?: string, sortTitle?: string }} b
 * @param {{ asc?: boolean, collator?: Intl.Collator }} [opts]
 * @returns {number}
 */
export function compareByNote (a, b, { asc = true, collator = DEFAULT_COLLATOR } = {}) {
  const aLabel = String(a?.noteLabel || '').trim()
  const bLabel = String(b?.noteLabel || '').trim()
  const aHas = aLabel.length > 0
  const bHas = bLabel.length > 0
  if (aHas !== bHas) return aHas ? -1 : 1
  if (!aHas && !bHas) {
    return collator.compare(a?.sortTitle || '', b?.sortTitle || '')
  }
  let cmp = collator.compare(aLabel, bLabel)
  if (cmp === 0) cmp = collator.compare(a?.noteDetails || '', b?.noteDetails || '')
  if (cmp !== 0) return asc ? cmp : -cmp
  return collator.compare(a?.sortTitle || '', b?.sortTitle || '')
}

/**
 * Match a library card's note against a selected filter chip:
 * - `'all'` (or empty): matches every card
 * - `'has_note'`: matches cards with any non-empty note
 * - `'no_note'`: matches cards without a note
 * - `'label:<normalizedKey>'`: matches cards whose normalized first-line label equals `<normalizedKey>`
 * @param {{ noteKey?: string }} meta
 * @param {string} noteFilter
 * @returns {boolean}
 */
export function matchesNoteFilter (meta, noteFilter) {
  if (!noteFilter || noteFilter === 'all') return true
  const key = String(meta?.noteKey || '')
  if (noteFilter === 'has_note') return key.length > 0
  if (noteFilter === 'no_note') return key.length === 0
  if (noteFilter.startsWith('label:')) {
    return key === noteFilter.slice('label:'.length)
  }
  return true
}
