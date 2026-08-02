/**
 * Known fansub groups, generated — do not edit by hand.
 *
 * Source: https://fansubdb.com/wiki/Archive, seasons 2010–2026.
 * Regenerate with: node .local/scripts/scrape-fansubdb.mjs
 *
 * Only groups the site marks green ("released at least 1 episode") are listed. Simulcasts
 * are excluded — they are a streaming service's subtitles, not a fansub, and they are never
 * what the reserved slot is for. A group struck through ("dropped after releasing
 * something") is kept only where nothing else subbed that show, because for those titles it
 * is the only fansub release that exists.
 *
 * FANSUB_SHOWS maps a folded show title (`foldAlnum`) to the groups that subbed it, for the
 * targeted follow-up query. Written by the same run from the same rows as FANSUB_GROUPS, so
 * the two cannot disagree.
 *
 * 790 groups and 1571 shows across 66 season pages.
 */

import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const data = JSON.parse(readFileSync(join(__dirname, 'fansubGroups.json'), 'utf-8'))

/** @type {ReadonlySet<string>} */
export const FANSUB_GROUPS = new Set(data.groups)

/** Show title → groups mapping. */
export const FANSUB_SHOWS = data.shows
