// Offline upgrade of a retained probe's target snapshot to the current target builder.
//
// Measurement replays (tv-selection-replay, benchmark-stages) refuse a snapshot of another
// builder: the current verifier would read an `audit-target-v13` snapshot (`collidedAliasKeys`,
// absolutes without own-count renumbering) as a target with no ownership facts. Every corpus
// retained before audit-target-v14 is such a snapshot, so without an upgrade none of them can be
// replayed against the current code. The builders since v13 differ only in facts that can be
// derived again offline, from evidence the probe already carries:
//
// - v14 applies `ownEpisodeRenumbering` to `absoluteEpisode`, `mappedEpisode` and
//   `absoluteEpisodePrior`. It reads the entry's own count, format and relation edges, which
//   the snapshot's frozen media evidence (`targetEvidence.media`) holds. The rule maps a number
//   to itself or to null, so applying it again to a v14+ value changes nothing.
// - v15..v20 replace `collidedAliasKeys` with `aliasOwners` and refine the ledger definition
//   (list entries + relation nodes, Latin projections, numbering reach, per-work keys, a format
//   word's own count kept in the name). The rows are rebuilt with the current definition over
//   the corpus's frozen library (`library-all.json` beside the probes), as the probe itself
//   builds them.
// - v21 adds the calendar facts (`episodeAirDate`, `startAirDate`, `sceneNumbering`) the verifier
//   checks a release's publication date against, read again from the frozen ani.zip mapping and
//   media evidence (`targetCalendarFacts`), and drops a first part's absolute past its own count
//   (`ownEpisodeRenumbering`, applied again above).
// - v22 adds `followingAirDate` (when the next key aired) and reads `sceneNumbering` for every
//   key (one TVDB files as a special, the second half of a merged episode), again from the frozen
//   ani.zip mapping (`targetCalendarFacts`).
// - v23 moves `episodeAirDate` earlier by a stream's lead over the broadcast ani.zip dates (AniList's
//   premiere up to a week before key 1's date), again from the frozen media and mapping.
// - v24 reads `sceneNumbering` again: a merge shift only where TVDB numbers broadcast slots
//   (most keys merged), and the `beyond` shift of a key one past the mapping's last.
// - v25 reads the calendar facts again (the `counted` shift of a special TVDB numbers among the
//   regular episodes; `episodeTitles`, the ani.zip titles around the key), and a later season whose
//   only prequel is an extra keeps ani.zip's numbers past its own count (`ownEpisodeRenumbering`),
//   read again from the frozen mapping where the snapshot dropped them.
// - v26 reads `sceneNumbering` again: the `zero` shift of an entry AniList counts an episode 0 of
//   (`zeroEpisodeOffset`), whose numbers all run one past ani.zip's keys.
// - v27 reads `episodeTitles` again: its `split` says whether the entry's keys hold several ` / `
//   stories or `Part 1:` / `Part 2:` halves, which groups may number on their own.
// - v28 adds `mappedSeason`, the TVDB season ani.zip files the key under (the season of `mappedEpisode`).
// - v29 reads `sceneNumbering` again (TVDB numbers running backwards in a season are no numbering) and drops
//   `mappedEpisode` for a key TVDB splits into several episodes (`mappedEpisodeFromMappings`), from the frozen mapping.
// - v30 drops ani.zip's `mappedEpisode`, `absoluteEpisode` and `absoluteEpisodePrior` of an entry whose TVDB slots or
//   absolutes ani.zip gives two keys (`mappedEpisodeFromMappings`, `absoluteFromMappings`), from the frozen mapping. A
//   prequel-chain absolute the builder now derives instead is not recovered: the snapshot does not carry the chain.
// - v31 reads `sceneNumbering` again: a key TVDB numbers ahead of AniList in a forward season whose slot is dropped
//   (segment numbering, a key TVDB splits) carries the `drift` shift, from the frozen mapping.
// - v32 keeps ani.zip's TVDB number for the lowest of the keys sharing it, and a broadcast slot's number for its lowest key
//   (`ownMappedEpisode`), read again from the frozen mapping. An absolute v30 dropped for such a key is not recovered.
// - v33 keys a romanized word by its short spelling and adds the rows of the target's main names (`Show` of `Show:
//   Subtitle`): the ledger rows (`aliasOwnersFor`) are recomputed above for every upgrade.
// - v35 adds `weeklyRelease` (the numbers a weekly release of the key may state and the end of its airing window), from
//   the frozen mapping (`targetCalendarFacts`).
// - v36 dates each relation by its start date when the month is known (`premiered`, YYYYMMDD with day 00 when unknown),
//   from the frozen media's relation nodes.
// - v37 reads the frozen mapping keyed as AniList numbers the entry (`aniListKeyedMappings`: a prologue special AniList
//   counts is its episode 1, every regular key one up), for every fact above, and re-reads `mappedEpisode`
//   (`ownMappedEpisode`: TVDB's number one behind AniList's where AniList counts a prologue TVDB files as a special);
//   for a keyed entry also `anidbEid`, the ani.zip absolutes and the calendar facts.
// - v46 dates a direct serial sequel's run end (`runEnd`: `ended` / `unended`) by its media, which a snapshot does not carry:
//   an upgraded relation stays dated by its premiere and count, as before. Ledger rows of list entries carry it (recomputed above).
// - v47 adds `weeklyRelease.counted` (a key's other counts, ani.zip's absolute and AniList's chain count, each with the air date of
//   the first key numbered so), recomputed from the frozen mapping and the snapshot's `chainEpisodes` (`targetCalendarFacts`).
// - v48 leaves the last key's count no other key carries open (`until` null, `countedKeyNumber`), recomputed as v47.
// - v49 counts nothing on for a one-episode work and leaves no count within the entry's own episode count past ani.zip's last
//   key (that is the entry's own unmapped episode), recomputed as v47.
// - v50 counts AniList's chain count of a key an earlier key holds by ani.zip's absolute alone within a day of the key's airing,
//   recomputed as v47.
// - v52 adds `episodeTitles.through` (the last number the mapping counts the entry to: its regular keys and the specials it
//   numbers on from key 1), read again from the frozen mapping (`targetCalendarFacts`).
// - v53 adds `episodeTitles.unplaced` (the specials AniDB keeps with no place, number or air date where every regular key aired),
//   read again the same way.
// - v54 lists an extra's serial parent's other extras (`extras` on the parent relation) from the parent's media, which a
//   snapshot does not carry: an upgraded parent lists none, so no count past the parent's run reads the extra.
// - `allowedEpisodes` follows from the episode facts above.
//
// Everything else the verifier and picker read (titles, relations, season and part hints, the
// runtime clock) is the same derivation in every builder since v13. An upgraded target is
// marked (`upgradedFrom`), and the replays tally its rows apart: the replay is current code over
// retained evidence, not the recording run's own target.
//
// Pure: the caller passes the workspace's own functions, so the upgrade always matches the code
// under replay.

const MIN_UPGRADABLE_BUILDER = 13
const builderNumber = (version) => Number(/^audit-target-v(\d+)$/.exec(String(version || ''))?.[1]) || null

/**
 * @param {any} snapshot a probe's `targetSnapshot`
 * @param {{ builderVersion: string, aliasOwnership: Map<string, any[]> | null, aliasOwnersFor: Function, ownEpisodeRenumbering: Function, allowedSearchEpisodes: Function, targetCalendarFacts?: Function, mappedEpisodeFromMappings?: Function, absoluteFromMappings?: Function, ownMappedEpisode?: Function, aniListKeyedMappings?: Function }} deps
 * @returns {{ target: any, upgradedFrom: string | null }}
 */
export function upgradeTargetSnapshot (snapshot, { builderVersion, aliasOwnership, aliasOwnersFor, ownEpisodeRenumbering, allowedSearchEpisodes, targetCalendarFacts = null, mappedEpisodeFromMappings = null, absoluteFromMappings = null, ownMappedEpisode = null, aniListKeyedMappings = null }) {
  if (!snapshot || typeof snapshot !== 'object') throw new Error('target_snapshot_builder_version_mismatch')
  if (snapshot.builderVersion === builderVersion) return { target: structuredClone(snapshot), upgradedFrom: null }
  const from = builderNumber(snapshot.builderVersion)
  const to = builderNumber(builderVersion)
  if (!from || !to || from < MIN_UPGRADABLE_BUILDER || from >= to) throw new Error('target_snapshot_builder_version_mismatch')
  const media = snapshot.targetEvidence?.media
  if (!media || typeof media !== 'object' || Number(media.id) !== Number(snapshot.anilistId)) throw new Error('target_snapshot_upgrade_media_missing')
  if (!(aliasOwnership instanceof Map)) throw new Error('target_snapshot_upgrade_ledger_missing')
  const target = structuredClone(snapshot)
  const episode = Number(target.nextEpisode)
  const raw = snapshot.targetEvidence?.aniZipMapping ?? null
  if (to >= 37 && raw && typeof aniListKeyedMappings !== 'function') throw new Error('target_snapshot_upgrade_mapping_missing')
  const keyedMapping = to >= 37 && raw ? aniListKeyedMappings(media, raw) : raw
  target.absoluteEpisode = ownEpisodeRenumbering(target.absoluteEpisode, episode, media)
  target.mappedEpisode = ownEpisodeRenumbering(target.mappedEpisode, episode, media)
  target.absoluteEpisodePrior = episode > 1 ? ownEpisodeRenumbering(target.absoluteEpisodePrior, episode - 1, media) : null
  if (from < 25 && ['TV', 'TV_SHORT'].includes(String(media.format || '').toUpperCase())) {
    const row = (key) => keyedMapping?.episodes?.[key]
    const mapped = (key, field) => ownEpisodeRenumbering(Number(row(key)?.[field]) || null, key, media)
    target.absoluteEpisode ??= mapped(episode, 'absoluteEpisodeNumber')
    target.mappedEpisode ??= mapped(episode, 'episodeNumber')
    if (episode > 1) target.absoluteEpisodePrior ??= mapped(episode - 1, 'absoluteEpisodeNumber')
  }
  delete target.collidedAliasKeys
  target.aliasOwners = aliasOwnersFor(target.anilistId, target.rawSearchTitles || target.titles || [], aliasOwnership)
  if (to >= 21 && from < 31) {
    if (typeof targetCalendarFacts !== 'function') throw new Error('target_snapshot_upgrade_calendar_missing')
    const calendar = targetCalendarFacts(media, keyedMapping, episode)
    target.episodeAirDate = calendar.episodeAirDate ?? null
    if (to >= 22) target.followingAirDate = calendar.followingAirDate ?? null
    target.startAirDate = calendar.startAirDate ?? null
    target.sceneNumbering = calendar.sceneNumbering ?? null
    if (to >= 25) target.episodeTitles = calendar.episodeTitles ?? null
    if (to >= 28) target.mappedSeason = calendar.mappedSeason ?? null
    if (to >= 29) {
      if (typeof mappedEpisodeFromMappings !== 'function') throw new Error('target_snapshot_upgrade_mapping_missing')
      if (target.mappedEpisode != null && mappedEpisodeFromMappings(keyedMapping, episode) == null) target.mappedEpisode = null
    }
    if (to >= 30) {
      if (typeof absoluteFromMappings !== 'function') throw new Error('target_snapshot_upgrade_mapping_missing')
      const mapping = keyedMapping
      const stated = (key) => Number(mapping?.episodes?.[key]?.absoluteEpisodeNumber) || null
      for (const [field, key] of [['absoluteEpisode', episode], ['absoluteEpisodePrior', episode - 1]]) {
        if (target[field] != null && target[field] === stated(key) && absoluteFromMappings(mapping, key) == null) target[field] = null
      }
    }
  }
  if (to >= 32 && from < 37 && keyedMapping) {
    if (typeof ownMappedEpisode !== 'function') throw new Error('target_snapshot_upgrade_mapping_missing')
    target.mappedEpisode = ownMappedEpisode(keyedMapping, episode, media)
  }
  if (to >= 35 && from < 35) {
    if (typeof targetCalendarFacts !== 'function') throw new Error('target_snapshot_upgrade_calendar_missing')
    target.weeklyRelease = targetCalendarFacts(media, keyedMapping, episode).weeklyRelease ?? null
  }
  if (to >= 37 && from < 37 && keyedMapping !== raw) {
    if (typeof targetCalendarFacts !== 'function' || typeof absoluteFromMappings !== 'function') throw new Error('target_snapshot_upgrade_mapping_missing')
    const row = keyedMapping.episodes?.[episode]
    target.anidbEid = Number.isFinite(Number(row?.anidbEid ?? row?.anidb_eid)) && (row?.anidbEid ?? row?.anidb_eid) != null ? Number(row.anidbEid ?? row.anidb_eid) : null
    target.absoluteEpisode = ownEpisodeRenumbering(absoluteFromMappings(keyedMapping, episode), episode, media)
    target.absoluteEpisodePrior = episode > 1 ? ownEpisodeRenumbering(absoluteFromMappings(keyedMapping, episode - 1), episode - 1, media) : null
    const calendar = targetCalendarFacts(media, keyedMapping, episode)
    for (const field of ['episodeAirDate', 'followingAirDate', 'startAirDate', 'mappedSeason', 'sceneNumbering', 'episodeTitles', 'weeklyRelease']) target[field] = calendar[field] ?? null
  }
  if (to >= 47 && from < 50 && keyedMapping) {
    if (typeof targetCalendarFacts !== 'function') throw new Error('target_snapshot_upgrade_calendar_missing')
    target.weeklyRelease = targetCalendarFacts(media, keyedMapping, episode, target.chainEpisodes ?? null).weeklyRelease ?? null
  }
  if (to >= 52 && from < 53 && keyedMapping) {
    if (typeof targetCalendarFacts !== 'function') throw new Error('target_snapshot_upgrade_calendar_missing')
    target.episodeTitles = targetCalendarFacts(media, keyedMapping, episode).episodeTitles ?? null
  }
  if (to >= 36 && from < 36 && Array.isArray(target.relatedTitles)) {
    const nodes = new Map((media.relations?.edges || []).map((edge) => [Number(edge?.node?.id), edge?.node]))
    for (const relation of target.relatedTitles) {
      const start = nodes.get(Number(relation?.id))?.startDate
      if (Number(start?.year) > 1900 && Number(start?.month) >= 1) relation.premiered = Number(start.year) * 10000 + Number(start.month) * 100 + (Number(start.day) || 0)
    }
  }
  if (to >= 45 && from < 45) {
    // audit-target-v45: the serial sequels past the direct relations (v44 appended them to `relatedTitles`) are the sequel chain.
    const direct = new Set((media.relations?.edges || []).map((edge) => Number(edge?.node?.id)))
    const relations = Array.isArray(target.relatedTitles) ? target.relatedTitles : []
    target.sequelChain = relations.filter((relation) => !direct.has(Number(relation?.id)))
    if (Array.isArray(target.relatedTitles)) target.relatedTitles = relations.filter((relation) => direct.has(Number(relation?.id)))
  }
  target.allowedEpisodes = allowedSearchEpisodes(target)
  target.builderVersion = builderVersion
  target.upgradedFrom = snapshot.builderVersion
  return { target, upgradedFrom: snapshot.builderVersion }
}

/**
 * The frozen library a corpus directory was probed over (`library-all.json`), as the ledger
 * the probe builds: every entry, through the workspace's `listAliasOwnershipIndex`. Cached per
 * directory.
 *
 * @param {string} directory
 * @param {(entries: any[]) => Map<string, any[]>} listAliasOwnershipIndex
 * @param {{ readFileSync: Function, existsSync: Function, join: Function }} io
 * @param {Map<string, Map<string, any[]>>} [cache]
 */
export function corpusAliasOwnership (directory, listAliasOwnershipIndex, io, cache = new Map()) {
  if (cache.has(directory)) return cache.get(directory)
  const file = io.join(directory, 'library-all.json')
  if (!io.existsSync(file)) throw new Error('target_snapshot_upgrade_library_missing')
  const entries = JSON.parse(io.readFileSync(file, 'utf8'))?.entries
  if (!Array.isArray(entries) || !entries.length) throw new Error('target_snapshot_upgrade_library_missing')
  const ledger = listAliasOwnershipIndex(entries)
  cache.set(directory, ledger)
  return ledger
}
