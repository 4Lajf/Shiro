/**
 * Pure Local List Import & Export helpers (MyAnimeList XML and Shiro JSON).
 * Zero browser/app imports so plain-Node selftests verify every parser/serializer directly.
 */

import { VALID_LIST_STATUSES as VALID_STATUSES } from '../providers/statusMap.js'

const STATUS_TO_MAL_XML = Object.freeze({
  CURRENT: 'Watching',
  REPEATING: 'Watching',
  COMPLETED: 'Completed',
  PAUSED: 'On-Hold',
  DROPPED: 'Dropped',
  PLANNING: 'Plan to Watch'
})

const MAL_XML_TO_STATUS = Object.freeze({
  watching: 'CURRENT',
  current: 'CURRENT',
  completed: 'COMPLETED',
  'on-hold': 'PAUSED',
  'on hold': 'PAUSED',
  paused: 'PAUSED',
  dropped: 'DROPPED',
  'plan to watch': 'PLANNING',
  plan_to_watch: 'PLANNING',
  planning: 'PLANNING',
  rewatching: 'REPEATING',
  repeating: 'REPEATING'
})

function escapeXml (str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function unescapeXml (str) {
  return String(str ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim()
}

function formatMalDate (d) {
  if (!d || !Number(d.year)) return '0000-00-00'
  const y = String(Math.max(0, Math.floor(Number(d.year)))).padStart(4, '0')
  const m = String(Math.max(0, Math.floor(Number(d.month) || 0))).padStart(2, '0')
  const day = String(Math.max(0, Math.floor(Number(d.day) || 0))).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function parseXmlDate (str) {
  const m = String(str || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!m) return null
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  if (!year) return null
  return { year, month: month || null, day: day || null }
}

/**
 * Export Local List entries to standard MyAnimeList XML format (importable by MAL and AniList).
 * @param {Array<Record<string, any>>} entries
 * @param {Record<string | number, any>} [mediaById]
 * @returns {string}
 */
export function exportLocalListToMalXml (entries = [], mediaById = {}) {
  const list = Array.isArray(entries) ? entries : []
  const counts = { total: 0, watching: 0, completed: 0, onhold: 0, dropped: 0, ptw: 0 }
  const blocks = []

  for (const e of list) {
    if (!e || !VALID_STATUSES.has(e.status)) continue
    const media = mediaById?.[e.mediaId] || mediaById?.[String(e.mediaId)] || null
    const idMal = Number(e.idMal || e.meta?.idMal || media?.idMal) || 0
    const title = media?.title?.userPreferred || media?.title?.romaji || media?.title?.english || e.meta?.title?.userPreferred || e.meta?.title?.romaji || e.meta?.title?.english || e.title || `AniList #${e.mediaId}`
    const totalEps = Number(media?.episodes) || 0
    const malStatus = STATUS_TO_MAL_XML[e.status] || 'Plan to Watch'
    const score10 = Math.max(0, Math.min(10, Math.round(Number(e.score) > 10 ? Number(e.score) / 10 : (Number(e.score) || 0))))
    const progress = Math.max(0, Math.floor(Number(e.progress) || 0))
    const repeat = Math.max(0, Math.floor(Number(e.repeat) || 0))

    counts.total += 1
    if (e.status === 'CURRENT' || e.status === 'REPEATING') counts.watching += 1
    else if (e.status === 'COMPLETED') counts.completed += 1
    else if (e.status === 'PAUSED') counts.onhold += 1
    else if (e.status === 'DROPPED') counts.dropped += 1
    else if (e.status === 'PLANNING') counts.ptw += 1

    blocks.push([
      '  <anime>',
      `    <series_animedb_id>${idMal}</series_animedb_id>`,
      `    <series_title><![CDATA[${String(title).replace(/\]\]>/g, ']]]]><![CDATA[>')}]]></series_title>`,
      `    <series_episodes>${totalEps}</series_episodes>`,
      `    <my_watched_episodes>${progress}</my_watched_episodes>`,
      `    <my_start_date>${formatMalDate(e.startedAt)}</my_start_date>`,
      `    <my_finish_date>${formatMalDate(e.completedAt)}</my_finish_date>`,
      `    <my_score>${score10}</my_score>`,
      `    <my_status>${escapeXml(malStatus)}</my_status>`,
      `    <my_times_watched>${repeat}</my_times_watched>`,
      `    <my_rewatching>${e.status === 'REPEATING' ? 1 : 0}</my_rewatching>`,
      ...(typeof e.notes === 'string' && e.notes.trim() ? [`    <my_comments><![CDATA[${String(e.notes).replace(/\]\]>/g, ']]]]><![CDATA[>')}]]></my_comments>`] : []),
      `    <shiro_anilist_id>${Number(e.mediaId) || 0}</shiro_anilist_id>`,
      '    <update_on_import>1</update_on_import>',
      '  </anime>'
    ].join('\n'))
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<myanimelist>',
    '  <myinfo>',
    '    <user_export_type>1</user_export_type>',
    `    <user_total_anime>${counts.total}</user_total_anime>`,
    `    <user_total_watching>${counts.watching}</user_total_watching>`,
    `    <user_total_completed>${counts.completed}</user_total_completed>`,
    `    <user_total_onhold>${counts.onhold}</user_total_onhold>`,
    `    <user_total_dropped>${counts.dropped}</user_total_dropped>`,
    `    <user_total_plantowatch>${counts.ptw}</user_total_plantowatch>`,
    '  </myinfo>',
    ...blocks,
    '</myanimelist>',
    ''
  ].join('\n')
}

function readXmlTag (block, tag) {
  const rx = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i')
  const m = block.match(rx)
  return m ? unescapeXml(m[1]) : ''
}

/**
 * Parse a MyAnimeList XML export string into normalized import entries.
 * @param {string} xmlText
 * @returns {Array<{ mediaId: number | null, idMal: number | null, title: string, status: string, progress: number, score: number, repeat: number, startedAt: any, completedAt: any }>}
 */
export function parseMalXmlImport (xmlText) {
  const src = String(xmlText || '')
  const out = []
  const rx = /<anime\b[^>]*>([\s\S]*?)<\/anime>/gi
  let match
  while ((match = rx.exec(src)) !== null) {
    const block = match[1]
    const rawIdMal = Number(readXmlTag(block, 'series_animedb_id'))
    const rawAniId = Number(readXmlTag(block, 'shiro_anilist_id'))
    const idMal = Number.isSafeInteger(rawIdMal) && rawIdMal > 0 ? rawIdMal : null
    const mediaId = Number.isSafeInteger(rawAniId) && rawAniId > 0 ? rawAniId : null
    if (!idMal && !mediaId) continue
    const title = readXmlTag(block, 'series_title')
    const rawStatus = readXmlTag(block, 'my_status').toLowerCase()
    const rewatching = readXmlTag(block, 'my_rewatching') === '1'
    const status = rewatching ? 'REPEATING' : (MAL_XML_TO_STATUS[rawStatus] || 'PLANNING')
    const progress = Math.max(0, Math.floor(Number(readXmlTag(block, 'my_watched_episodes')) || 0))
    const score = Math.max(0, Math.min(10, Math.round(Number(readXmlTag(block, 'my_score')) || 0)))
    const repeat = Math.max(0, Math.floor(Number(readXmlTag(block, 'my_times_watched')) || 0))
    const startedAt = parseXmlDate(readXmlTag(block, 'my_start_date'))
    const completedAt = parseXmlDate(readXmlTag(block, 'my_finish_date'))
    const notes = readXmlTag(block, 'my_comments')
    out.push({ mediaId, idMal, title, status, progress, score, repeat, startedAt, completedAt, ...(notes ? { notes } : {}) })
  }
  return out
}

/**
 * Export Local List entries to portable JSON backup format.
 * @param {Array<Record<string, any>>} entries
 * @param {Record<string | number, any>} [mediaById]
 * @returns {string}
 */
export function exportLocalListToJson (entries = [], mediaById = {}) {
  const list = (Array.isArray(entries) ? entries : [])
    .filter((e) => e && Number(e.mediaId) > 0 && VALID_STATUSES.has(e.status))
    .map((e) => {
      const media = mediaById?.[e.mediaId] || mediaById?.[String(e.mediaId)] || null
      return {
        mediaId: Number(e.mediaId),
        idMal: Number(e.idMal || e.meta?.idMal || media?.idMal) || null,
        title: media?.title?.userPreferred || media?.title?.romaji || e.meta?.title?.userPreferred || e.meta?.title?.romaji || e.meta?.title?.english || e.title || '',
        status: e.status,
        progress: Math.max(0, Math.floor(Number(e.progress) || 0)),
        score: Math.max(0, Math.min(10, Math.round(Number(e.score) > 10 ? Number(e.score) / 10 : (Number(e.score) || 0)))),
        repeat: Math.max(0, Math.floor(Number(e.repeat) || 0)),
        startedAt: e.startedAt || null,
        completedAt: e.completedAt || null,
        ...(typeof e.notes === 'string' && e.notes ? { notes: e.notes } : {}),
        ...(Number(e.notesAt) > 0 ? { notesAt: Number(e.notesAt) } : {}),
        updatedAt: Number(e.updatedAt) || 0
      }
    })
  return JSON.stringify({
    format: 'shiro-local-list',
    version: 1,
    exportedAt: new Date().toISOString(),
    entries: list
  }, null, 2) + '\n'
}

/**
 * Parse a Shiro Local List JSON backup string into normalized import entries.
 * @param {string} jsonText
 */
export function parseLocalListJson (jsonText) {
  const parsed = JSON.parse(String(jsonText || ''))
  const rawList = Array.isArray(parsed)
    ? parsed
    : (Array.isArray(parsed?.entries) ? parsed.entries : (parsed?.entries && typeof parsed.entries === 'object' ? Object.values(parsed.entries) : []))
  const out = []
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue
    const mediaId = Number.isSafeInteger(Number(item.mediaId)) && Number(item.mediaId) > 0 ? Number(item.mediaId) : null
    const idMal = Number.isSafeInteger(Number(item.idMal)) && Number(item.idMal) > 0 ? Number(item.idMal) : null
    if (!mediaId && !idMal) continue
    const status = VALID_STATUSES.has(item.status) ? item.status : (MAL_XML_TO_STATUS[String(item.status || '').toLowerCase()] || 'PLANNING')
    out.push({
      mediaId,
      idMal,
      title: String(item.title || ''),
      status,
      progress: Math.max(0, Math.floor(Number(item.progress) || 0)),
      score: Math.max(0, Math.min(10, Math.round(Number(item.score) > 10 ? Number(item.score) / 10 : (Number(item.score) || 0)))),
      repeat: Math.max(0, Math.floor(Number(item.repeat) || 0)),
      startedAt: item.startedAt?.year ? item.startedAt : null,
      completedAt: item.completedAt?.year ? item.completedAt : null,
      ...(typeof item.notes === 'string' && item.notes.trim() ? { notes: item.notes } : {})
    })
  }
  return out
}
