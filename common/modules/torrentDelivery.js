/**
 * Delivery hints for a torrent staged by hand (the search modal's "queue"), derived the way
 * AutoGrab derives them.
 *
 * AutoGrab hands the worker `extrasTarget` / `extrasKind` / `seasonHint` from
 * `seasonalDeliveryPlan`, so a parent season pack staged for an OVA picks the OVA's file
 * instead of the TV episode with the same number. The manual queue called `stage()` with only
 * `{ media, episode }`, so the same pack queued for the same OVA downloaded episode 1 of the
 * series. This builds the AutoGrab target fields `seasonalDeliveryPlan` reads from the AniList
 * media and asks that same helper, so the two paths cannot disagree about what an extra is.
 *
 * Kept apart from `torrent.js` (and imported lazily by it) because the seasonal helpers are a
 * large module graph that a plain playback add does not need.
 */
import { seasonalDeliveryPlan } from './seasonal/grab/deliveryPlan.js'
import { resolveSeasonHint } from './seasonal/grab/episodeMapping.js'
import { benchmarkRelatedTitleSnapshot } from './seasonal/grab/benchmarkVerifier.js'

/**
 * Fields only a delivery-aware caller sets. When any is present the caller (AutoGrab, a
 * provider hint) already decided, and nothing is derived over it.
 */
const CALLER_DELIVERY_FIELDS = ['extrasTarget', 'extrasKind', 'seasonHint', 'targetMediaId', 'targetEpisode', 'runtimeProof', 'fileIndexHints']

/** @param {any} opts */
export function callerSetDeliveryOpts (opts) {
  return !!opts && typeof opts === 'object' && CALLER_DELIVERY_FIELDS.some((field) => opts[field] !== undefined)
}

/**
 * The slice of an AutoGrab target (`workQueue.js`) that `seasonalDeliveryPlan` and
 * `seasonalTargetIsExtra` read, built from AniList media alone. No ani.zip mappings are
 * fetched here, so the season is the one `resolveSeasonHint` reads off the titles and
 * relations — the same helper AutoGrab starts from.
 *
 * @param {any} media
 * @param {unknown} [episode]
 */
export function manualGrabTarget (media, episode) {
  const titles = [...new Set([
    media?.title?.romaji,
    media?.title?.english,
    media?.title?.userPreferred,
    media?.title?.native,
    ...(Array.isArray(media?.synonyms) ? media.synonyms : [])
  ].map((value) => String(value || '').trim()).filter(Boolean))]
  const nextEpisode = Number(episode)
  const seasonHint = resolveSeasonHint(media, null, Number.isInteger(nextEpisode) && nextEpisode > 0 ? nextEpisode : 1)
  const { relatedTitles } = benchmarkRelatedTitleSnapshot(media)
  return {
    anilistId: Number(media?.id) || undefined,
    format: media?.format || undefined,
    episodes: Number(media?.episodes) > 0 ? Number(media.episodes) : undefined,
    titles,
    title: media?.title?.romaji || undefined,
    english: media?.title?.english || undefined,
    ...(Number.isInteger(nextEpisode) && nextEpisode >= 0 ? { nextEpisode } : {}),
    relatedTitles: relatedTitles.map(({ nodeType, ...relation }) => relation),
    ...(Number(seasonHint) > 0 ? { seasonHint: Number(seasonHint) } : {})
  }
}

/**
 * `opts` for a manual `stage()`, with the AutoGrab delivery hints filled in when the caller
 * gave none. Returns `opts` untouched when the caller set any delivery field or the search
 * has no media format to go by.
 *
 * Never adds `targetMediaId` / `targetEpisode`: those mark an AutoGrab stage, which the
 * worker only accepts with a verified payload.
 *
 * @param {{ media?: any, episode?: unknown } | null | undefined} search
 * @param {any} [opts]
 */
export function manualDeliveryOpts (search, opts) {
  if (callerSetDeliveryOpts(opts)) return opts
  const media = search?.media
  if (!media || !media.format) return opts
  const plan = seasonalDeliveryPlan(manualGrabTarget(media, search?.episode), '', { format: media.format })
  const derived = {
    ...(plan.extrasTarget ? { extrasTarget: true, ...(plan.extrasKind ? { extrasKind: plan.extrasKind } : {}) } : {}),
    ...(Number(plan.seasonHint) > 0 ? { seasonHint: Number(plan.seasonHint) } : {})
  }
  return Object.keys(derived).length ? { ...(opts || {}), ...derived } : opts
}
