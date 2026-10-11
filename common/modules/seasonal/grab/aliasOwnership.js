/**
 * Alias ownership: which works answer to the name a release uses.
 *
 * A literal title proves the target only when no other work that could hold the stated
 * episode answers to the same canonical name. "Canonical" reads a title the way release
 * names vary it: case, punctuation, a title year, format words (`The Animation`, `Movie`,
 * `Gekijouban`, `OVA`, `Specials`, `TV`), an `HD Remaster` tag, and the season / part
 * spellings (`S2`, `Season 2`, `2nd Season`, `Second Season`, a trailing `II` or `2`,
 * `Part 2`, `2nd Cour`) all fold into one key `base|season|part`.
 *
 * The owners of a key come from two places, and both are needed:
 * - the target's direct relations (`relatedTitles`), which carry each work's episode count
 *   and year, so an owner that cannot hold the stated episode is set aside;
 * - the list ledger (`aliasOwners`, built by `aliasOwnersFor` over `listAliasOwnershipIndex`),
 *   which also finds homonyms and works several relation hops away.
 *
 * One ledger definition serves every builder (the app's work queue, the benchmark probe, the
 * report's replay and the audit harness): the AniList titles and synonyms of every entry of the
 * list, plus those of every direct ANIME relation the list's entries carry. ani.zip titles are
 * not part of it: the app cannot fetch them for a whole list, and the report cannot replay
 * them from the frozen library. The ledger is only as complete as the list, so the verifier
 * never treats an empty owner set as proof on its own (see `unproven_unqualified_head`).
 */

const ROMAN = { ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10 }
const ORDINAL = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6 }
const SERIAL = new Set(['TV', 'TV_SHORT', 'ONA'])

const fold = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[×✕]/g, 'x').replace(/&/g, ' and ').replace(/['’`]/g, '')
// Letters of every script: a Cyrillic or Greek title is a name, not the digits left over when
// its letters are dropped (`Name 2` in Cyrillic must not read as the bare key `2`).
const words = (s) => fold(s).replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim()
// Trailing qualifiers a title or a release headline may carry after its punctuation run:
// `Show!! (TV)`, `Show!! (2021)`, `Show!! [BD]`.
const TRAILING_QUALIFIERS = /(?:\s*(?:\([^()]*\)|\[[^\]]*\]|（[^（）]*）))+\s*$/

/**
 * @param {string} title
 * @returns {{ base: string, season: number | null, part: number | null, year: number | null, marks: number, run: number, formatted: boolean }}
 *   `run` is the closing punctuation run as spelled (0 when the title carries none); `marks`
 *   is that run when it numbers an installment (two or more), else 0.
 */
export function canonicalTitle (title) {
  // `Show!!` is the second season of `Show!` in franchises that number with punctuation; a
  // single closing mark is just part of the name. The run is read before any trailing
  // qualifier: `Show!! (TV)` and `Show!! (2021)` end their name in `!!` too.
  const run = /([!?♪]+)\s*$/.exec(String(title || '').trim().replace(TRAILING_QUALIFIERS, ''))?.[1].length || 0
  const marks = run >= 2 ? run : 0
  let w = ` ${words(title)} `
  let season = null
  let part = null
  let year = null
  const take = (re, f) => { const m = re.exec(w); if (m) { f(m); w = w.replace(m[0], ' ') } }
  take(/ (19[5-9]\d|20[0-3]\d) /, (m) => { year = Number(m[1]) })
  // Format words say how a work was released, not which work it is: `Show Specials`,
  // `Gekijouban Show` and `Show (TV)` all answer to `Show`. A title that answers only through
  // an extra's or a film's word is `formatted`; the `(TV)` / `The Animation` qualifiers are
  // not, because a series' releases drop them.
  const unformatted = w.replace(/ (?:the )?movie(?= )/g, '').replace(/ (?:gekijou?ban|ova|oad|oav|ona|specials?)(?= )/g, '')
  const formatted = unformatted !== w
  w = unformatted.replace(/ (?:the )?animation(?= )| tv(?= )| (?:hd )?remaster(?:ed)?(?= )/g, '')
  take(/ (?:season|saison|series) (\d{1,2}) /, (m) => { season = Number(m[1]) })
  take(/ (\d{1,2})(?:st|nd|rd|th) season /, (m) => { season = Number(m[1]) })
  take(/ (first|second|third|fourth|fifth|sixth) season /, (m) => { season = ORDINAL[m[1]] })
  take(/ s(\d{1,2}) /, (m) => { season = Number(m[1]) })
  take(/ (?:part|cour) (\d{1,2}) /, (m) => { part = Number(m[1]) })
  take(/ (\d)(?:st|nd|rd|th) (?:part|cour) /, (m) => { part = Number(m[1]) })
  const tokens = w.trim().split(' ').filter(Boolean)
  if (season == null && tokens.length > 1) {
    const last = tokens.at(-1)
    if (ROMAN[last]) { season = ROMAN[last]; tokens.pop() } else if (/^[2-9]$/.test(last)) { season = Number(last); tokens.pop() }
  }
  return { base: tokens.join(''), season, part, year, marks, run, formatted }
}

/**
 * The title as the Latin-only identity fold reads it, or null when it has no letter of
 * another script. Release lines are matched by `foldAlnum`, which drops every non-Latin
 * letter: `Macross Δ` matches a line as `Macross`, and `<kanji> KINGDOM` as `Kingdom`. A
 * target whose title mixes scripts answers to that projection too, so the ledger rows of
 * the projected name are its competitors as well (`aliasOwnersFor`).
 *
 * @param {string} title
 * @returns {string | null}
 */
export function latinProjection (title) {
  const text = String(title || '')
  if (!/[^\p{Script=Latin}\P{L}]/u.test(text)) return null
  return text.normalize('NFKD').replace(/[\p{L}\p{M}]/gu, (ch) => /\p{Script=Latin}|[̀-ͯ]/u.test(ch) ? ch : ' ')
    .replace(/\s+/g, ' ').trim()
}

/**
 * Whether a stated number past a direct serial PREQUEL's own count may still be that
 * prequel's numbering carried on into the target: `Show - 15` after a 13-episode first
 * season is the sequel's episode 2 to a group numbering continuously, and its episode 15 to
 * one numbering locally. Only a number past the target's own count settles it (no local
 * reading is left); a target of unknown length leaves it open. So does a stated season the
 * prequel is not (`Show S02E21` after a first season numbers within season 2); a stated
 * season the prequel is too (`Show S3 - 17` after `Show Season 3`'s first part) does not.
 *
 * @param {any} target `episodes`
 * @param {{ relationType?: string, format?: string | null, episodes?: number | null, titles?: string[] }} relation
 * @param {number | null | undefined} episode
 * @param {number | null} [statedSeason] the season the line states, if any
 */
export function prequelNumberingContinues (target, relation, episode, statedSeason = null) {
  if (relation?.relationType !== 'PREQUEL' || !SERIAL.has(String(relation.format || '').toUpperCase())) return false
  const n = Number(relation.episodes)
  const stated = Number(episode)
  if (!(n > 0) || episode == null || !Number.isFinite(stated) || stated <= n) return false
  if (Number(statedSeason) > 0 && !(relation.titles || []).some((title) => (canonicalTitle(title).season ?? 1) === Number(statedSeason))) return false
  const count = Number(target?.episodes)
  return !(count > 0 && stated > count)
}

/** @param {{ base: string, season?: number | null, part?: number | null }} c */
export const ownershipKey = (c) => `${c.base}|${c.season ?? 1}|${c.part ?? 1}`

/**
 * How a title spells its key: its closing punctuation run as spelled (`0` when it carries
 * none), and an `f` when it carried a format word.
 */
const spelling = (c) => `${c.run}${c.formatted ? 'f' : ''}`

const VIDEO_EXTENSION = /\.(?:mkv|mp4|m4v|avi|mov|webm|m2ts|mts|ts|wmv|ogv|ogm)$/i
// Where a release line's work name ends: an episode or season marker, a bracket, or a
// resolution / source tag. A bare number does not end it (`Mobile Suit Gundam 0083`).
const TITLE_END = /\s[-–—~]\s*\d|\bS\d{1,2}(?:E\d{1,4})?\b|\b(?:EP?|Episode|Ep\.)\s*\d|\s#\d|\s[[(（【]|\b\d{3,4}p\b|\b(?:BD|BDRip|Blu-?ray|WEB(?:-?DL|-?Rip)?|DVD(?:Rip)?|HDTV)\b/i

/**
 * The work name a release line leads with, the way a release parser reads it: leading group
 * brackets dropped, `_` and scene dots read as spaces, cut at the first episode, season,
 * bracket or source tag. `[Group] Show - 05 (BD 1080p)` and `Show.S01E05.Title.1080p` both
 * read `Show`.
 *
 * @param {string} line
 */
export function releaseTitlePrefix (line) {
  let s = String(line || '').replace(/\\/g, '/').split('/').at(-1).replace(VIDEO_EXTENSION, '').replace(/_/g, ' ')
  if (!/\s/.test(s.replace(/^(?:\[[^\]]*\]\s*)+/, '').trim())) s = s.replace(/\.(?!\d(?:\b|ch))/g, ' ')
  s = s.replace(/^(?:\s*(?:\[[^\]]*\]|【[^】]*】|\([^)]*\)))+/, '').trim()
  const end = TITLE_END.exec(s)
  return (end ? s.slice(0, end.index) : s).replace(/[\s\-–—~:.]+$/, '').trim()
}

/**
 * Ledger over exactly the media given: canonical key -> every entry answering to it, from each
 * entry's AniList titles and synonyms. Builders call `listAliasOwnershipIndex`, which also
 * adds the list's relation nodes; this lower-level form is for fixtures.
 *
 * @param {any[]} mediaList
 * @returns {Map<string, Array<{ id: number, episodes: number | null, year: number | null, format: string | null, spellings: string[] }>>}
 */
export function aliasOwnershipIndex (mediaList) {
  const index = new Map()
  for (const media of Array.isArray(mediaList) ? mediaList : []) {
    const id = Number(media?.id)
    if (!Number.isSafeInteger(id) || id <= 0) continue
    const titles = [media?.title?.romaji, media?.title?.english, media?.title?.userPreferred,
      ...(media?.synonyms || [])]
    for (const title of titles) {
      const c = canonicalTitle(title)
      if (!c.base) continue
      const key = ownershipKey(c)
      const owners = index.get(key) || []
      let owner = owners.find((o) => o.id === id)
      if (!owner) {
        owner = { id, episodes: Number(media?.episodes) || null, year: Number(media?.startDate?.year) || Number(media?.seasonYear) || null, format: media?.format || null, spellings: [] }
        owners.push(owner)
        index.set(key, owners)
      }
      if (!owner.spellings.includes(spelling(c))) owner.spellings.push(spelling(c))
    }
  }
  return index
}

/**
 * The one ledger definition every builder uses (the app's work queue over the user's whole
 * list, the benchmark probe and the report replay over the frozen library, the audit harness):
 * every list entry, then every direct ANIME relation node those entries carry (AniList titles
 * and synonyms, episode count, format, year). A relation node reaches works the list does not
 * hold: the completed first season, the original of a remake, a sequel two hops away through
 * an OVA. A list entry's own facts win over a relation node's copy of the same work.
 *
 * @param {any[]} mediaList
 */
export function listAliasOwnershipIndex (mediaList) {
  const list = (Array.isArray(mediaList) ? mediaList : []).filter(Boolean)
  const media = [...list]
  for (const entry of list) {
    for (const edge of entry?.relations?.edges || []) {
      const node = edge?.node
      // Manga and novels share the anime's name; only anime can be what a release holds.
      if (node && String(node.type || '') === 'ANIME') media.push(node)
    }
  }
  return aliasOwnershipIndex(media)
}

/**
 * The ledger rows a target carries: every other entry answering to a key whose base is one
 * of the target's own canonical bases (any season or part of it), the Latin projection of a
 * mixed-script title included.
 *
 * @param {number} selfId
 * @param {string[]} titles the target's own titles
 * @param {ReturnType<typeof aliasOwnershipIndex> | null | undefined} index
 * @returns {Array<{ key: string, id: number, episodes: number | null, year: number | null, format: string | null, spellings: string[] }>}
 */
export function aliasOwnersFor (selfId, titles, index) {
  if (!index?.size) return []
  // A mixed-script title answers to its Latin projection too: the identity fold matches a
  // line by it, so the works owning that projected name compete for the line as well.
  const bases = new Set((titles || []).flatMap((title) => [title, latinProjection(title)])
    .filter(Boolean).map((title) => canonicalTitle(title).base).filter(Boolean))
  const out = []
  for (const [key, owners] of index) {
    if (!bases.has(key.slice(0, key.indexOf('|')))) continue
    for (const owner of owners) if (owner.id !== Number(selfId)) out.push({ key, ...owner, spellings: owner.spellings.slice() })
  }
  return out
}

/**
 * Other works that answer to `key` and could hold what the line states.
 * - An owner with fewer episodes than the stated number cannot hold it. An installment index
 *   (a film's `24`) is not an episode count, though: a series answering to the name may
 *   number continuously past its own count, so it stays an owner. So does a direct serial
 *   prequel whose numbering may carry on into the target (`prequelNumberingContinues`):
 *   `Show - 15` after its 13 episodes may be the target's episode 2.
 * - A line stating no episode number at all names a one-episode work; a multi-episode owner
 *   cannot be it.
 * - A line stating the target's own year leaves out owners that started in another year.
 * - A line ending in a punctuation run (`Show!!`) leaves out an owner whose own spellings carry
 *   only other runs (`Show!`). An owner never spelled with closing punctuation still competes:
 *   its run is unknown, not different.
 * - An owner answering only through a format word (`Show Specials`) is not named by a line
 *   without one; a line carrying the target's own format marker (`Show OVA`) leaves out
 *   owners of another format.
 * - `headPresumed` (a sequel or an extra target): its prequel or parent series, when that
 *   series' name begins with the claimed name, owns it too. `Show - 05` names the first
 *   season, not the sequel that also answers to `Show`, and not the OVA named `Show` beside
 *   its parent series `Show Days`.
 *
 * @param {any} target `relatedTitles` and `aliasOwners`
 * @param {string} key
 * - A line carrying `(TV)` names a series: a film, OVA or ONA of the name is not it.
 *
 * @param {{ episode?: number | null, numberless?: boolean, years?: number[], marks?: number, formatted?: boolean, formatMarked?: boolean, tvMarked?: boolean, installmentIndex?: boolean, headPresumed?: boolean }} line
 * @returns {number[]} owner ids
 */
export function competingOwners (target, key, { episode = null, numberless = false, years = [], marks = 0, formatted = false, formatMarked = false, tvMarked = false, installmentIndex = false, headPresumed = false } = {}) {
  const [base, ...installment] = key.split('|')
  const owners = new Map()
  const selfId = Number(target?.anilistId)
  const add = (id, facts, spellings, continues = false) => {
    if (!id || id === selfId) return
    const owner = owners.get(id) || { ...facts, spellings: [] }
    owner.spellings.push(...spellings)
    owner.continues = owner.continues || continues
    owners.set(id, owner)
  }
  for (const [index, relation] of (target?.relatedTitles || []).entries()) {
    for (const title of relation.titles || []) {
      const c = canonicalTitle(title)
      // A parent series owns every season the line states of its name: an extra filed under
      // it is not named by `Show S2 - 02`.
      const head = headPresumed && ['PREQUEL', 'PARENT'].includes(relation.relationType) &&
        SERIAL.has(String(relation.format || '').toUpperCase()) && c.base.startsWith(base) &&
        (relation.relationType === 'PARENT' || `${c.season ?? 1}|${c.part ?? 1}` === installment.join('|'))
      if (c.base && (ownershipKey(c) === key || head)) {
        add(Number(relation.id) || `related:${index}`, { episodes: Number(relation.episodes) || null, year: Number(relation.year) || null, format: relation.format || null }, [spelling(c)],
          prequelNumberingContinues(target, relation, episode, Number(installment[0])))
      }
    }
  }
  for (const row of target?.aliasOwners || []) {
    if (row?.key === key) add(Number(row.id), { episodes: row.episodes ?? null, year: row.year ?? null, format: row.format ?? null }, row.spellings || ['0'])
  }
  const ownYear = Number(target?.year)
  const statesOwnYear = ownYear > 0 && years.includes(ownYear)
  const out = []
  for (const [id, owner] of owners) {
    const n = Number(owner.episodes) || null
    if (n && Number.isFinite(episode) && episode > n && !owner.continues &&
        !(installmentIndex && SERIAL.has(String(owner.format || '').toUpperCase()))) continue
    if (n && n > 1 && episode == null && numberless) continue
    if (statesOwnYear && owner.year && owner.year !== ownYear) continue
    const named = owner.spellings.filter((s) => formatted || !s.endsWith('f'))
    const runs = named.map((s) => parseInt(s, 10)).filter((run) => run > 0)
    if (!named.length || (marks > 0 && runs.length && !runs.includes(marks))) continue
    if (formatMarked && owner.format && owner.format !== target?.format) continue
    if (tvMarked && owner.format && !['TV', 'TV_SHORT'].includes(String(owner.format).toUpperCase())) continue
    out.push(id)
  }
  return out
}
