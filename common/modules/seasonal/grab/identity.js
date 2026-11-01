/**
 * The identity judgement: whether a release is the target's episode, and why.
 *
 * One matcher. Every gate that admits a search row (the picker, the search ladder's stop test, the foreign-language fallback,
 * the torrent modal) asks `judgeRelease`, and the identity service (`identifyRelease` in identityService.js, over IPC and the
 * opt-in local HTTP endpoint) asks it too. It reads the row twice on the same target: the name, season and episode gate
 * (`resolveReleaseToTarget`) and the listing verifier (`verifyBenchmarkCandidate`, through `listingRefusal` /
 * `listingContradiction`). A row passes only when neither refuses it: where the two readings disagree, the stricter one stands.
 * Proof outside the name (`rowProof`: the release index's hash, SeaDex's listing of the target's id, the episode's own title in a
 * file) admits a row the name refuses; the delivery walk reads the files again (`verifyBenchmarkTorrentManifest`).
 *
 * Seasons (`seasonEvidence`): the target's AniList season is the one its own catalog names declare, else its place after its
 * serial prequels (`targetInstallment` without a frozen hint); TVDB's season for the key (ani.zip, `mappedSeason`) is an accepted
 * alternate, never the season by itself. The gates read the target's `seasonHint` (`resolveSeasonHint`: the title, then ani.zip, except
 * that an entry with no serial prequel in AniList's chain is season 1 whatever season TVDB files it under); where that and the AniList
 * season still differ the stricter reading stands, and `globalThis.__shiruIdentityTrace` (an array, set by the replay
 * harness) records every row the two matchers or the two season sources read differently, so a looser rule is adopted only
 * on a measured replay.
 */
import { resolveReleaseToTarget } from './resolve.js'
import { ADULT_TRACKER_UNPROVEN, adultTrackerUnproven, listingContradiction, listingRefusal, rowProof } from './pick.js'
import { targetInstallment, verifyBenchmarkCandidate } from './benchmarkVerifier.js'
import { declaredSeasonFromMediaTitle, seasonTokenFromReleaseTitle } from './titleNormalize.js'

/** The trace's cap per process: a replay row's walk reads at most a few hundred rows. */
const TRACE_CAP = 400

/**
 * The target's season by source: AniList's own (a season its catalog names declare, else its place after its serial prequels),
 * TVDB's for the key (ani.zip), and the `seasonHint` the gates read (with where it came from).
 * @param {any} target
 * @returns {{ anilist: number | null, tvdb: number | null, hint: number | null, hintSource: 'anilist' | 'tvdb' | 'title' | 'other' | null }}
 */
export function seasonEvidence (target) {
  const declared = [target?.title, target?.english].map((title) => declaredSeasonFromMediaTitle(String(title || ''))).find((season) => season > 0) ?? null
  let chain = null
  try {
    chain = targetInstallment({ ...target, seasonHint: undefined, extrasParentSeasonHint: undefined })
  } catch {}
  const anilist = declared ?? (Number(chain) > 0 ? Number(chain) : null)
  const tvdb = Number(target?.mappedSeason) > 0 ? Number(target.mappedSeason) : null
  const hint = Number(target?.seasonHint) > 0 ? Number(target.seasonHint) : null
  const hintSource = hint == null ? null : declared === hint ? 'title' : anilist === hint ? 'anilist' : tvdb === hint ? 'tvdb' : 'other'
  return { anilist, tvdb, hint, hintSource }
}

/** Whether a season the line states is the target's by either source (AniList's, or TVDB's as the alternate). */
function statedSeasonAccepted (line, season) {
  const stated = seasonTokenFromReleaseTitle(line)
  if (!Number.isFinite(stated)) return null
  return stated === season.anilist || stated === season.tvdb
}

/** Targets whose season-hint disagreement is already traced (once per target, not per row). */
const hintTraced = new WeakSet()

/** @param {any} entry */
function trace (entry) {
  const sink = globalThis.__shiruIdentityTrace
  if (!Array.isArray(sink) || sink.length >= TRACE_CAP) return
  sink.push(entry)
}

/**
 * The resolver's options for a search row: SeaDex rows are keyed by the AniList id they were asked for, Anime Tosho's episode
 * endpoint ties a row to the wanted episode, and the publication date dates the line.
 * @param {any} item
 */
export function resolveOptionsFor (item) {
  return {
    seadex: !!(item?.seadex || item?.seadexBest || item?.host === 'seadex'),
    sourceAnilistId: item?.sourceAnilistId,
    host: item?.host,
    episodeAddressed: item?.episodeAddressed,
    releaseTitle: item?.title,
    pubDate: item?.pubDate
  }
}

/**
 * Judge one search row against the target.
 *
 * `listing`: which of the listing verifier's answers refuses a row the resolver admitted. `'refusal'` (unattended delivery: the
 * picker, the ladder's stop test, the foreign fallback) is the contradiction plus what an unread delivery or an adult-tracker row
 * must prove (`listingRefusal`); `'contradiction'` (the modal, where the user chooses) is the contradiction alone. `proof`: a row's
 * proof outside its name (`rowProof`) admits it whatever the name says, as the picker does, except an unproven adult-tracker row
 * (`adultTrackerUnproven`), which only a hash proof admits.
 *
 * @param {any} item the search row
 * @param {any} target
 * @param {any} parsed the row's parsed title (anitomy + indexer metadata)
 * @param {{ listing?: 'refusal' | 'contradiction', filesPending?: boolean, manifestPending?: boolean, proof?: boolean, gate?: string }} [opts]
 * @returns {Promise<{ ok: boolean, episode?: number, reason: string | null, proof?: string, resolved: any }>}
 */
export async function judgeRelease (item, target, parsed, opts = {}) {
  const listing = opts.listing || 'refusal'
  const resolved = await resolveReleaseToTarget(parsed, target, resolveOptionsFor(item))
  const refusal = !resolved.ok
    ? resolved.reason
    : listing === 'contradiction'
      ? listingContradiction(item, target)
      : listingRefusal(item, target, { filesPending: opts.filesPending === true, manifestPending: opts.manifestPending === true,
        matchedEpisode: Number(resolved.episode) })
  if (Array.isArray(globalThis.__shiruIdentityTrace)) traceDisagreement(item, target, resolved, refusal, opts.gate || listing)
  if (target?.metadataSource) return judgeOnFallbackMetadata(item, target, resolved, refusal)
  // The proof rides on every row that has one (the picker ranks by it); it admits only the rows the name refuses.
  const proof = opts.proof ? rowProof(item, target) : null
  if (!refusal) return { ok: true, episode: resolved.episode, reason: null, ...(proof ? { proof } : {}), resolved }
  // Only the release index's hash lifts the adult-tracker refusal (`adultTrackerUnproven`): a SeaDex or episode-title proof never
  // admits an unproven adult-tracker row, whichever reading refused it.
  if (proof && proof !== 'hash' && adultTrackerUnproven(item, target)) return { ok: false, reason: ADULT_TRACKER_UNPROVEN, resolved }
  if (proof) return { ok: true, episode: Number(target?.nextEpisode) || 1, reason: null, proof, resolved: { ...resolved, ok: true, episode: Number(target?.nextEpisode) || 1, proof } }
  return { ok: false, reason: refusal, resolved }
}

/** The refusal of a row for a target built from the outage fallback alone that no proof bound to the target's ids admits. */
export const FALLBACK_METADATA_UNPROVEN = 'fallback_metadata_unproven'

/**
 * A target built while AniList was out, from the fallback alone (`metadataSource`: Kitsu / Jikan; owner 2026-11-01, E7): it has no
 * relations and few synonyms, so its name cannot tell it from its sequels and siblings. A row is taken only on a proof bound to the
 * target's own ids, whatever its name says: the release index's hash for the AniList id's episode, or SeaDex's listing for the
 * AniList id (`rowProof` 'hash' / 'seadex'; not the episode-title proof, which a name settles). The adult-tracker rule stands as
 * everywhere (only the hash lifts it). Anything else waits for AniList: the name's own refusal, else `FALLBACK_METADATA_UNPROVEN`.
 * @param {any} item @param {any} target @param {any} resolved @param {string | null} refusal
 */
function judgeOnFallbackMetadata (item, target, resolved, refusal) {
  const proof = rowProof(item, target)
  if (proof !== 'hash' && proof !== 'seadex') return { ok: false, reason: refusal || FALLBACK_METADATA_UNPROVEN, resolved }
  if (proof !== 'hash' && adultTrackerUnproven(item, target)) return { ok: false, reason: ADULT_TRACKER_UNPROVEN, resolved }
  const episode = resolved.ok && !refusal ? resolved.episode : Number(target?.nextEpisode) || 1
  return { ok: true, episode, reason: null, proof, resolved: { ...resolved, ok: true, episode, proof } }
}

/**
 * Record where the two readings of one row part ways (replay only): the resolver admits what the listing verifier contradicts,
 * the resolver refuses what the verifier verifies, or a season refusal of a season AniList (or TVDB as the alternate) gives the
 * target.
 * @param {any} item @param {any} target @param {any} resolved @param {string | null} refusal @param {string} gate
 */
function traceDisagreement (item, target, resolved, refusal, gate) {
  let listing = null
  try {
    listing = verifyBenchmarkCandidate(item, target)
  } catch {}
  const season = seasonEvidence(target)
  const base = { gate, title: String(item?.title || '').slice(0, 200), host: item?.host || null, resolve: resolved.ok ? 'ok' : resolved.reason,
    listing: listing?.verdict || null, conflicts: listing?.conflicts?.slice(0, 4) || [], season }
  if (resolved.ok && refusal) trace({ ...base, kind: 'resolve_ok_listing_refused', refusal })
  else if (!resolved.ok && listing?.verdict === 'verified' && !listing.conflicts.length) trace({ ...base, kind: 'resolve_refused_listing_verified' })
  if (!resolved.ok && /season/.test(String(resolved.reason)) && statedSeasonAccepted(String(item?.title || ''), season)) {
    trace({ ...base, kind: 'season_refused_own_season' })
  }
  if (season.hint != null && season.anilist != null && season.hint !== season.anilist && season.hintSource === 'tvdb' && !hintTraced.has(target)) {
    hintTraced.add(target)
    trace({ ...base, kind: 'hint_tvdb_not_anilist' })
  }
}
