<script context='module'>
  import { settings } from '@/modules/settings.js'
  import { debounce, matchPhrase } from '@/modules/util.js'
  import { sanitiseTerms } from '@/modals/torrent/components/TorrentCard.svelte'
  import { add, stage } from '@/modules/torrent.js'
  import { scoreReleaseQuality } from '@/modules/seasonal/grab/releaseQuality.js'
  import {
    aliveRank,
    totalReleaseScore,
    compareReleaseCandidates
  } from '@/modules/seasonal/grab/rankCandidates.js'
  import { enrichResultScores, sortEngineFromSettings, compareSortPrelude } from '@/modules/seasonal/grab/sortEngine.js'
  import { arrangeLadder, crownBestRelease, dedupeByIdentity, episodeMinutesForSize } from '@/modules/seasonal/grab/variety.js'
  import { compareModalCandidates } from '@/modules/seasonal/grab/modalCompare.js'
  import { relaxResolution, hideSupersededRevisions, splitUnconfirmedCopies, releaseCopyKey, displayCardType, isAutoplayRow, modalResolution, sameRelease, scrapeableHash, releasePageUrl, modalPackSpan, splitUnmeasuredProven, splitUsenetRows, modalDeliveryRoute, readSeederChecks, saveSeederChecks, applySeederCheck, mergeSeederChecks, snapshotView, holdSections, meritRankContext, leadRecommended } from '@/modules/seasonal/grab/modalView.js'
  import { releaseIndexClient, shareMeasuredSeeders } from '@/modules/seasonal/grab/releaseIndexClient.js'
  import { usenetDownloadReady } from '@/modules/seasonal/grab/usenetReady.js'
  import { nzbFetchAuth } from '@/modules/seasonal/grab/usenetIndexers.js'
  import { nowPlaying as currentMedia } from '@/components/MediaHandler.svelte'
  import { animeSchedule } from '@/modules/anime/animeschedule.js'
  import { cache, caches } from '@/modules/cache.js'
  import { status } from '@/modules/networking.js'
  import { TORRENT } from '@/modules/bridge.js'
  import { youTubeEmbedOrigin, youTubeFallback } from '@/modules/lib/youtube.js'
  import { anitomyscript, getMediaMaxEp, getKitsuMappings, getEpisodeMetadataForMedia, getAniMappings } from '@/modules/anime/anime.js'
  import { anidbEidFromMappings } from '@/modules/anime/aniIds.js'
  import { applyInferredReleaseGroup, isWeakReleaseGroup } from '@/modules/anime/anitomyGroup.js'
  import { loadedTorrent, completedTorrents, seedingTorrents, stagingTorrents } from '@/modules/torrent.js'
  import { dedupe, getTorrentResults } from '@/modules/extensions/handler.js'
  import { getId, getHash } from '@/modules/anime/animehash.js'
  import AnimeResolver from '@/modules/anime/animeresolver.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { click } from '@/modules/lib/click.js'
  import { toast } from 'svelte-sonner'
  import NestedDropdown from '@/components/overlays/NestedDropdown.svelte'
  import { X, Search, EllipsisVertical, Timer, Clapperboard, MonitorCog, ArrowDownWideNarrow, Paintbrush, ListMusic, ChevronUp, ChevronDown, RefreshCw, Telescope, Radio, AlertTriangle, RotateCcw, TvMinimalPlay, ExternalLink, Lock } from 'lucide-svelte'
  import { hoverTip } from '@/modules/lib/hoverTip.js'
  import { confirmOfficialUpload } from '@/modules/seasonal/grab/officialUpload.js'
  import { POSSIBLY_INACCURATE_TITLE, possiblyInaccurateBadge, possiblyInaccurateWhy } from '@/modules/seasonal/grab/possiblyInaccurate.js'
  import Debug from 'debug'
  const debug = Debug('ui:torrents')

  /** @typedef {import('@/modules/providers/anilist/al.d.ts').Media} Media */
  /** @typedef {import('anitomyscript').AnitomyResult} AnitomyResult */
  /** @typedef {import('../../../../extensions').TorrentResult} Result */

  /** @param {Media} media */
  function isMovie (media) {
    if (!media) return false
    if (media.format === 'MOVIE') return true
    const titles = [...Object.values(media.title || {}), ...(media.synonyms || [])]
    if (titles.some(title => title?.toLowerCase().includes('movie') && !title?.toLowerCase().includes('short'))) return true // TODO: revisit this, it causes false positives since the term "movie" is used randomly on shorts that are clearly not movie length.
    // if (!getParentForSpecial(media)) return true // TODO: this is good for checking movies, but false positives with normal TV shows
    return media.duration > 80 && media.episodes === 1
  }

  /**
   * @param {Object} search
   * @param {AnitomyResult} result
   * @param {string} audioLang
   * @param {boolean} exactMatch
   */
  async function getRequestedAudio(search, result, audioLang, exactMatch = true) {
    const terms = [...new Map((await sanitiseTerms(search, result))?.map(term => [term.term.text, term.term])).values()]
    const checkTerm = (term, keyword) => (Array.isArray(term.text) ? term.text : [term.text]).some(text => text.toLowerCase().includes(keyword.toLowerCase()))
    const exactAudio = terms.some(term => checkTerm(term, audioLang))
    const dualAudio = terms.some(term => checkTerm(term, 'dual'))
    return exactAudio || (exactMatch ? exactAudio : dualAudio)
  }

  /**
   * Pinned / autoplay pick — must match Sort Engine order and the "Best Release" badge.
   * Do not hard-filter by seeder count here: that used to pin a lower-scoring, better-seeded
   * release above the Sort Engine winner (e.g. WEB-DL 359 pts / 11 seeds over WEBRip 366 / 5).
   * @param {Object} search
   * @param {Result[]} results
   * @param {string} audioLang
   * @param {string[]} torrentProvider
   * @param {string} [wantRes] the modal's effective resolution ('' = Any)
   */
  async function getBest(search, results, audioLang, torrentProvider = [], wantRes = '') {
    if (!results || !results.length) return null
    /** @type {Result[]} */
    let pool = results.filter((r) => r.type === 'best' || r.type === 'alt')
    if (!pool.length) pool = results

    if (audioLang !== 'jpn') {
      const checks = await Promise.all(
        results.map(async result => ({
          result,
          exact: await getRequestedAudio(search, result.parseObject, audioLang),
          dual: await getRequestedAudio(search, result.parseObject, audioLang, false),
          alive: aliveRank(result) > 0
        })))
      const exactAlive = checks.filter((c) => c.exact && c.alive).map((c) => c.result)
      const dualAlive = checks.filter((c) => c.dual && c.alive).map((c) => c.result)
      const exactAny = checks.filter((c) => c.exact).map((c) => c.result)
      const dualAny = checks.filter((c) => c.dual).map((c) => c.result)
      const audioPool = exactAlive.length ? exactAlive
        : dualAlive.length ? dualAlive
        : exactAny.length ? exactAny
        : dualAny
      if (audioPool.length) pool = audioPool
    }

    if (torrentProvider?.length) {
      const filteredByProvider = pool.filter(result => result.parseObject?.release_group && torrentProvider.some(provider => result.parseObject.release_group.toLowerCase().includes(provider.toLowerCase())))
      if (filteredByProvider.length) pool = filteredByProvider
    }

    const rank = rankContext(search?.media, settings.value?.seasonal?.trustedFirst !== false, wantRes)
    return [...pool].sort((x, y) => compareModal(x, y, rank))[0] || results[0]
  }

  /**
   * The two group signals, kept apart for *ranking*.
   *
   * The comparator places SeaDex between them: a group the user actually took outranks a
   * curated pick, a group merely pinned in Fix the search does not. And only the taken one
   * may fill the ladder's "recently selected" section. The cards still blend them for the
   * PINNED / LAST USED badge, which is a different question.
   * @param {number} [mediaId]
   */
  function rankGroupsFor (mediaId) {
    return {
      lastPlayedGroup: lastGroupFor(mediaId)?.group || '',
      // The rest of the line it was taken in (`releaseLine.js`): inside that group the order is AutoGrab's continuity, so the
      // "Recently selected" row is the release AutoGrab would take next.
      lastPlayedLine: lastLineFor(mediaId),
      preferredGroup: settings.value?.seasonal?.perShow?.[mediaId]?.preferredGroup || ''
    }
  }

  /**
   * Everything the modal comparator reads, built once per sort.
   *
   * `settings` carries the modal's effective resolution in place of AutoGrab's, so the
   * identity prelude's resolution gate (the rule AutoGrab ranks by) gates on what this list
   * shows. Without an override the two are the same setting (owner B4).
   * @param {any} media the searched media (its episode count sizes packs, A2)
   * @param {boolean} trustedFirst @param {string} wantRes
   */
  function rankContext (media, trustedFirst, wantRes) {
    const seasonal = settings.value?.seasonal || {}
    return {
      trustedFirst,
      sortEngine: sortEngineFromSettings(seasonal),
      // The modal's own score rules; AutoGrab's score sets neither: `dualAudioBonus` (C8), and
      // `healthOverSize` (A4: size points stay below one seed-health step).
      settings: { ...seasonal, resolution: wantRes, dualAudioBonus: true, healthOverSize: true },
      media,
      ...rankGroupsFor(media?.id)
    }
  }

  /**
   * The modal's order: AutoGrab's prelude (alive, season, resolution, last played, SeaDex,
   * pinned group), then the group standing (known group > named > no name), then the score.
   *
   * The standing sits above the score so its size points can never carry a no-name release
   * over a known group (owner A4 / audit "modal no-name first"). It is one shared function
   * (`knownGroup.js`) so AutoGrab's prelude can call the same rule.
   * @param {Result} a @param {Result} b @param {ReturnType<typeof rankContext>} rank
   */
  function compareModal (a, b, rank) {
    return compareModalCandidates(asCandidate(a, rank.media), asCandidate(b, rank.media), rank)
  }

  /**
   * Not a duplicate of `toRankCandidate`, and it cannot call it.
   *
   * The factory builds a candidate from a raw `NyaaItem` plus its anitomy parse. By the
   * time a row reaches this component it has already been through `judgeModalResults` and
   * is a mapped `TorrentResult` — a different shape, with the item and the parse flattened
   * away. Feeding one to the factory would produce a candidate with empty quality inputs.
   *
   * What it does instead is fill in the score fields the mapped row may be missing, so the
   * comparator sees the same numbers on both sides. It is a shim for one shape, not a
   * second implementation of the ranking.
   */
  function asCandidate (result, media = null) {
    const engine = sortEngineFromSettings(settings.value?.seasonal)
    if (!result._breakdown) {
      enrichResultScores(result, {
        preferredResolution: settings.value?.seasonal?.resolution,
        preferredCodecs: engine.preferredCodecs,
        seadex: !!result.seadex
      })
    }
    const qualityScore = typeof result.qualityScore === 'number'
      ? result.qualityScore
      : scoreReleaseQuality(result.title, result.parseObject, {
        preferredResolution: settings.value?.seasonal?.resolution,
        preferredCodecs: engine.preferredCodecs,
        assumeDefaults: !result.seadex
      })
    const totalScore = typeof result.totalScore === 'number'
      ? result.totalScore
      : totalReleaseScore(result.title, result.parseObject, {
        preferredResolution: settings.value?.seasonal?.resolution,
        preferredCodecs: engine.preferredCodecs,
        assumeDefaults: !result.seadex,
        seeders: result.seeders
      })
    return {
      ...result,
      seeders: result.seeders,
      trusted: result.trusted,
      seadex: result.seadex,
      seadexBest: result.seadexBest,
      // Never invent preference from Best badge — that caused list/badge desync
      preferenceRank: result.preferenceRank ?? 50,
      qualityScore,
      totalScore,
      source: result.source,
      // A pack that states no range is sized per episode from the show's episode count (A2),
      // the same figure its card shows; otherwise its span as judged.
      episodesCovered: modalPackSpan(result, media)
    }
  }

  /**
   * @param {Result[]} results
   * @param {string} sort
   * @param {boolean} [trustedFirst]
   * @param {string} [wantRes] the modal's effective resolution (`modalResolution`): '1080' | '720' | … | '' (Any)
   * @param {any} [media] the searched media: this module-scope function cannot read the instance's `search` prop
   * @param {((row: Result) => boolean) | null} [recent] recognises the release last selected for this episode
   */
  function sortResults(results, sort, trustedFirst = true, wantRes = '', media = null, recent = null) {
    const empty = { results: [], usenetResults: [], deadResults: [], unmeasuredResults: [], foreignResults: [], possibleResults: [], unconfirmedResults: [], hiddenRevisions: 0, resolution: { relaxed: false, matched: 0, wanted: '' } }
    if (!results) return empty
    const engine = sortEngineFromSettings(settings.value?.seasonal)
    const rank = rankContext(media, trustedFirst, wantRes)
    const parsedRows = Array.from(dedupe(results)).map(result => {
      if (!result.parseObject) result.parseObject = {}
      // Re-infer from the torrent title — Anitomy often misses unbracketed groups like VARYG.
      applyInferredReleaseGroup(result.parseObject, result.title || result.parseObject.file_name || '')
      if (isWeakReleaseGroup(result.parseObject.release_group, result.title || result.parseObject.file_name)) {
        result.parseObject = { ...result.parseObject, release_group: 'No Group' }
      }
      enrichResultScores(result, {
        preferredResolution: wantRes,
        preferredCodecs: engine.preferredCodecs,
        seadex: !!result.seadex
      })
      return result
    })
    // Seeder counts the user checked by hand (owner: "save the new seeders"), for rows whose listing has none or zero.
    // With the counts other users shared through the release index: the most recent check of a release wins.
    const seederChecks = mergeSeederChecks(readSeederChecks(), releaseIndexClient()?.sharedSeederChecks() || {})
    for (const row of parsedRows) applySeederCheck(row, seederChecks)
    /**
     * Resolution: AutoGrab's rule, not a hard filter (owner B4 / C7).
     *
     * The rows at the chosen resolution, while they are a real choice; when fewer than
     * `MIN_ROWS_AT_RESOLUTION` live torrents are, every resolution is shown and the list says
     * so. A hard filter here left a blank list at 1080p for a show that only exists at 720p,
     * while AutoGrab's ladder would have taken the 720p.
     */
    const resolution = relaxResolution(parsedRows, wantRes, {
      count: (rows) => rows.filter((r) => r.kind !== 'nzb' && !r.usenetUnconfigured && !r.possibleMatch && !r.fallbackLanguage && aliveRank(r) > 0).length
    })
    /**
     * A release its own group replaced (the v1 beside its v2) is hidden, unless the newer copy
     * is dead and this is the only live one (owner B8). AutoGrab only scores it down.
     */
    const revisions = hideSupersededRevisions(resolution.rows, (r) => aliveRank(r) > 0)
    const deduped = revisions.visible
    // "Possibly inaccurate": releases nothing proves (AutoGrab's walk refused their files, title
    // near-misses). Their own section whenever there are any; never ranked, crowned or autoplayed.
    const possibleResults = deduped.filter((r) => r.possibleMatch)
    const possibleKeys = new Set(possibleResults.map((r) => r.hash || r.link || r.title))
    // Three buckets, each rendered in its own section. Usenet is split out whether or
    // not it is configured — the difference is only whether its section starts open.
    // Unseeded torrents are separated too: they are never playable right now, so they
    // would otherwise pad the main list with dead entries.
    // Non-English / RAW rows come only from the last-resort widened search, and are
    // never mixed into the main list: they are shown so a show with no English release
    // has *something*, which only helps if what they are is unmissable.
    const foreignResults = deduped.filter((r) => r.fallbackLanguage && !possibleKeys.has(r.hash || r.link || r.title))
    const foreignKeys = new Set(foreignResults.map((r) => r.hash || r.link || r.title))
    /**
     * Usenet is its own section, whether or not it is configured.
     *
     * NZBs used to rank in the main list beside torrents once Usenet was switched on, on the
     * argument that a collapsed section is unreachable in practice. The section ladder
     * settles it the other way: obtaining a release over Usenet is a different *kind* of
     * thing from a swarm — no seeders, no health, different failure modes, a separate
     * downloader — and mixing the two means every section below section 1 has to reason
     * about rows that may not be obtainable at all. What made the old fold unreachable was
     * that it stayed shut even when Usenet was ready; it now opens on exactly that.
     */
    // By kind (`splitUsenetRows`): a torrent sharing its info hash with its own NZB stays a torrent.
    const byKind = splitUsenetRows(deduped)
    const usenetResults = byKind.usenet
      .filter((r) => !possibleKeys.has(r.hash || r.link || r.nzbUrl || r.title))
    const torrents = byKind.torrents
      .filter((r) => !foreignKeys.has(r.hash || r.link || r.title))
      .filter((r) => !possibleKeys.has(r.hash || r.link || r.title))
    /**
     * "Seeders not confirmed — check manually" (owner, 2026-11-01: "output them but in a different section for user to check
     * manually maybe they have seeds"): releases AutoGrab's walk verified or a proof stands behind, with no seeder count
     * (`unmeasuredProven`, modalView.js). Shown whenever it has rows; a hand check above zero moves a row back into the list.
     */
    const unmeasured = splitUnmeasuredProven(torrents)
    // `aliveRank` already returns 1 for NZBs — they have no swarm to be dead.
    const deadResults = unmeasured.rows.filter((r) => aliveRank(r) === 0)
    const deadKeys = new Set(deadResults.map((r) => r.hash || r.link || r.title))
    const visible = unmeasured.rows.filter((r) => !deadKeys.has(r.hash || r.link || r.title))
    const ranked = [...visible].sort((a, b) => {
      if (sort === 'best' || sort === 'seeders' || !sort) return compareModal(a, b, rank)
      // Dead last, then the group the show is being watched in, then SeaDex — the same
      // gates the comparator applies above its score, called rather than restated. The
      // copy that used to live here had already drifted: it ranked SeaDex without the
      // alive gate and knew nothing about the group affinity, so two rows could order one
      // way under "Best" and the other way under "Newest".
      const prelude = compareSortPrelude(a, b, rank)
      if (prelude) return prelude
      // Trust stays here rather than moving into the prelude. The comparator scores it
      // (60 points, weighable in the Sort Engine) instead of gating on it, and the axis
      // sorts below never reach a score — so this is the only thing that reads
      // `trustedFirst` at all. Folding it in would silently retire the setting.
      if (trustedFirst) {
        const trusted = (b.trusted ? 1 : 0) - (a.trusted ? 1 : 0)
        if (trusted) return trusted
      }
      switch (sort) {
        case 'smallest': return a.size - b.size
        // Was `b.type === 'batch'`, which nothing assigned — the Batch sort did nothing at all.
        case 'batch': return (b.batch ? 1 : 0) - (a.batch ? 1 : 0)
        case 'new': return new Date(b.date) - new Date(a.date)
        case 'old': return new Date(a.date) - new Date(b.date)
        default: return compareModal(a, b, rank)
      }
    })

    /**
     * No release appears twice. Applied here, after ranking and before anything reads the
     * list, for two reasons: the survivor of a duplicate pair is then the better-ranked one,
     * and crowning has not run yet — crowning a row that dedup then removes would leave the
     * list with no "Best Release" badge at all.
     *
     * It runs over the whole list rather than the arranged head, because `diversifyTop` only
     * reorders: a duplicate removed from the head would reappear immediately behind it.
     */
    /**
     * Copies of a listed release whose seeders nobody measured fold into their own section
     * (owner C5). Unmeasured is not dead — a lone unmeasured release stays in the list and
     * counts normally (B5) — but a second, uncounted copy of something already listed only
     * pads the list.
     */
    const copies = splitUnconfirmedCopies(dedupeByIdentity(ranked))
    const sorted = copies.rows

    // "Best Release" badge on the top sorted playable non-curated hit (matches CTRL+ALT Sum).
    // Shared with the audit probe so the two cannot disagree about which row is crowned.
    // Crowned on merit: the group last used leads `sorted` and gets its own row in front of Best (`leadRecommended`).
    if (sort === 'best' || sort === 'seeders' || !sort) {
      const merit = meritRankContext(rank)
      crownBestRelease(rank.lastPlayedGroup ? [...sorted].sort((a, b) => compareModal(a, b, merit)) : sorted)
    }

    /**
     * Arrange the head of the list as the section ladder.
     *
     * Applied *after* crowning, so the "Best Release" badge stays on the release the
     * comparator actually rates highest even when the ladder shows something else first. The
     * two answer different questions: the badge says which is best, the order says what your
     * options are.
     *
     * The crowned row is not force-pinned into the head: that would insert an unnamed section
     * into a list whose whole point is that every position has a stated reason. AutoGrab ranks
     * the same pool with its own picker; the release it would take next for a show already
     * taken in a group heads section 1 ("Recently selected"), because both order that group by
     * the line the show was taken in (`releaseLine.js`).
     *
     * Only in the score-ordered modes. "Smallest", "Newest" and friends are explicit
     * requests for one axis, and reordering those would ignore what the user asked for.
     */
    const diversified = (sort === 'best' || !sort)
      ? arrangeLadder(sorted, {
        // Scale the fansub section's size-band profile by this title's runtime.
        episodeMinutes: episodeMinutesForSize(media),
        // Section 1: the release last selected, else the group last actually taken from.
        // Never the Fix-the-search pin: that is a standing wish, ranked by the comparator.
        recent: typeof recent === 'function' ? recent : undefined,
        lastGroup: rank.lastPlayedGroup,
        // Section 2. Alive is part of the predicate, not an afterthought — a curated pick
        // nobody is seeding is a recommendation the list cannot honour.
        curated: (r) => !!r.seadex && aliveRank(r) > 0
      })
      : sorted

    // The folded sections are deduped too — "no repeat" is about the modal, not the main
    // list. Deferred to here rather than done at the filter above, because the key sets that
    // keep the buckets disjoint are built from those arrays: dropping a row before they are
    // built would let its twin fall through into the main list instead of out of the modal.
    // The list opens with SeaDex's Curated Best, the release last used, then the Best release (owner 2026-11-02: "why best
    // release is like way down there", "Curated Best first"; 2026-11-03: Best "below last played"); the ladder's sections follow.
    return {
      results: withUncountedCopies(leadRecommended(diversified, { recent: diversified !== sorted }), copies.unconfirmed),
      usenetResults: dedupeByIdentity(usenetResults),
      deadResults: dedupeByIdentity(deadResults),
      unmeasuredResults: dedupeByIdentity(unmeasured.unmeasured),
      foreignResults: dedupeByIdentity(foreignResults),
      possibleResults: dedupeByIdentity(possibleResults),
      unconfirmedResults: [],
      hiddenRevisions: revisions.hidden.length,
      resolution: { relaxed: resolution.relaxed, matched: resolution.matched, wanted: resolution.wanted }
    }
  }

  /**
   * Put each uncounted copy back in the list, right under its release (owner 2026-11-02: "Unconfirmed seeders should be
   * merged to recommended ... just with the badge of seeders unknown"). `splitUnconfirmedCopies` set it aside only because no
   * index counted its seeders; its card says "Seeders unknown". A copy whose release is not listed goes last.
   * @template T @param {T[]} rows @param {T[]} copies
   */
  function withUncountedCopies (rows, copies) {
    if (!copies?.length) return rows
    const out = rows.slice()
    for (const copy of copies) {
      const key = releaseCopyKey(copy)
      let at = -1
      for (let i = out.length - 1; i >= 0; i--) if (releaseCopyKey(out[i]) === key) { at = i; break }
      if (at < 0) out.push(copy)
      else out.splice(at + 1, 0, copy)
    }
    return out
  }

  /**
   * Move a dialog layer to <body> while it is open, and close it on Esc.
   * @param {HTMLElement} node @param {() => void} onEscape
   */
  function onBody (node, onEscape) {
    document.body.appendChild(node)
    const onKey = (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Escape') { e.stopPropagation(); onEscape?.() } }
    window.addEventListener('keydown', onKey, true)
    return { destroy () { window.removeEventListener('keydown', onKey, true); node.remove() } }
  }

  function filterResults(results, searchText) {
    if (!searchText?.length) return results
    return results.filter(({ title }) => matchPhrase(searchText, title, 0.4, false, true)) || []
  }

  const languages = [
    { value: 'jpn', label: 'Japanese' },
    { value: 'eng', label: 'English' },
    { value: 'chi', label: 'Chinese' },
    { value: 'por', label: 'Portuguese' },
    { value: 'spa', label: 'Spanish' },
    { value: 'ger', label: 'German' },
    { value: 'pol', label: 'Polish' },
    { value: 'cze', label: 'Czech' },
    { value: 'dan', label: 'Danish' },
    { value: 'gre', label: 'Greek' },
    { value: 'fin', label: 'Finnish' },
    { value: 'fre', label: 'French' },
    { value: 'hun', label: 'Hungarian' },
    { value: 'ita', label: 'Italian' },
    { value: 'kor', label: 'Korean' },
    { value: 'dut', label: 'Dutch' },
    { value: 'nor', label: 'Norwegian' },
    { value: 'rum', label: 'Romanian' },
    { value: 'rus', label: 'Russian' },
    { value: 'slo', label: 'Slovak' },
    { value: 'swe', label: 'Swedish' },
    { value: 'ara', label: 'Arabic' },
    { value: 'idn', label: 'Indonesian' }
  ]

  /**
   * Clean error messages by removing extension path prefixes and getting the correct error line(s)
   * @param {string} errorMessage The error message to clean
   * @return {string} The clean error message
   */
  function cleanErrorMessage(errorMessage) {
    if (!errorMessage) return 'Unknown error occurred'
    let cleaned = errorMessage.replace(/^Source\s+[a-z]+(?::\/\/|:)\S*\s+/i, '')
    const failedMatch = cleaned.match(/failed to load results:\s*(.+)/i)
    if (failedMatch) cleaned = failedMatch[1]
    return cleaned.replace(/\\n/g, ' ').trim() || 'Unknown error occurred'
  }

  const SORT_OPTIONS = [
    { value: 'best', label: 'Best' },
    { value: 'seeders', label: 'Seeders' },
    { value: 'smallest', label: 'Smallest' },
    { value: 'new', label: 'Newest' },
    { value: 'old', label: 'Oldest' },
    { value: 'batch', label: 'Batch' }
  ]
  const QUALITY_OPTIONS = [
    { value: '1080', label: '1080p' },
    { value: '720', label: '720p' },
    { value: '540', label: '540p' },
    { value: '480', label: '480p' },
    { value: '', label: 'Any' }
  ]
</script>

<script>
  import TorrentCard from '@/modals/torrent/components/TorrentCard.svelte'
  import TorrentCardSk from '@/components/skeletons/TorrentCardSk.svelte'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import ErrorCard from '@/components/cards/ErrorCard.svelte'
  import { onDestroy, tick } from 'svelte'
  import { page, requestedSettingsTab } from '@/modules/navigation.js'
  import { writable } from 'simple-store-svelte'
  import { SEASONAL } from '@/modules/bridge.js'
  import { listingTrusted } from '@/modules/seasonal/grab/listedTrust.js'
  import { createNyaaExistenceChecker } from '@/modules/seasonal/grab/nyaaExistence.js'
  import {
    torrentSearchMeta,
    torrentSearchPhase,
    searchExtendedTorrentResults
  } from '@/modules/seasonal/grab/torrentSearch.js'
  import { LONG_HOST_TIMEOUT_MS, LADDER_HOST_TIMEOUT_MS } from '@/modules/seasonal/grab/cascadeSearch.js'
  import { hostLabel } from '@/modules/seasonal/grab/nsfwHosts.js'
  import { grabQueue } from '@/modules/seasonal/grab/client.js'
  import { privatelyAvailableFor, privatelyAvailableNote } from '@/modules/seasonal/grab/privateAvailability.js'
  import {
    rememberGroup,
    clearGroup,
    lastGroupFor,
    lastLineFor,
    effectivePreferredGroup,
    groupAffinityVersion
  } from '@/modules/seasonal/grab/groupAffinity.js'
  import { releaseLineOf } from '@/modules/seasonal/grab/releaseLine.js'

  /** @type {{ media: Media, episode?: number, autoplayBest?: boolean }} */
  export let search
  export let close

  /** Close the search and open Settings -> Seasonal, where Usenet is set up. */
  function openUsenetSettings () {
    requestedSettingsTab.set('Seasonal')
    close()
    page.navigateTo(page.SETTINGS)
  }


  let containerEl
  let countdown = 5
  let timeoutHandle
  const maxEpisode = 10_000
  const updateEpisode = debounce((value) => { if (search.episode !== value) search.episode = value }, 500)
  $: sortLabel = SORT_OPTIONS.find((o) => o.value === $settings.torrentSort)?.label || 'Best'
  /**
   * The Quality menu's choice for this modal only; `null` follows AutoGrab's resolution
   * (Seasonal settings), which is what the list applies by default so the two never drift.
   * @type {string | null}
   */
  let resolutionOverride = null
  $: wantRes = modalResolution($settings, resolutionOverride)
  $: qualityLabel = QUALITY_OPTIONS.find((o) => o.value === wantRes)?.label || 'Any'
  $: sortMenuItems = SORT_OPTIONS.map((o) => ({
    label: o.label,
    value: $settings.torrentSort === o.value ? '✓' : undefined,
    valueCSS: 'text-primary font-size-18 font-weight-very-bold',
    close: true,
    onSelect: () => { $settings.torrentSort = o.value }
  }))
  $: qualityMenuItems = QUALITY_OPTIONS.map((o) => ({
    label: o.label,
    value: wantRes === o.value ? '✓' : undefined,
    valueCSS: 'text-primary font-size-18 font-weight-very-bold',
    close: true,
    onSelect: () => chooseResolution(o.value)
  }))
  /** Back to following AutoGrab when the choice is AutoGrab's own value. @param {string} value */
  function chooseResolution (value) {
    resolutionOverride = value === modalResolution(settings.value) ? null : value
  }

  $: episodeSearch = search?.episode
  /** One-shot from middle-click, or persistent RSS autoplay setting. */
  $: autoplayEnabled = !!search?.autoplayBest || $settings.rssAutoplay

  /**
   * @param {ReturnType<typeof getBest>} promise
   * @param {boolean} ready
   * @param {boolean} enabled
   */
  async function autoPlay (promise, ready, enabled) {
    const best = await promise
    if (!search || !best || !ready) return
    if (enabled) {
      clearTimeout(timeoutHandle)
      const decrement = () => {
        countdown--
        if (countdown === 0) {
          play(best)
        } else {
          timeoutHandle = setTimeout(decrement, 1000)
        }
      }
      timeoutHandle = setTimeout(decrement, 1000)
    }
  }

  function dubFinished() {
    const airingMedia = animeSchedule.dubAiring.value?.find(entry => entry.media?.media?.id === search.media.id)
    return !airingMedia || (airingMedia.episodeNumber === search.media.episodes && (new Date().getTime() >= new Date(airingMedia.episodeDate).getTime())) || ((search.media.mediaListEntry?.progress ?? 0) > airingMedia.episodeNumber)
  }

  const movie = isMovie(search.media)
  let batch = search.media.status === 'FINISHED' && (!settings.value.preferDubs || dubFinished()) && (!movie || getMediaMaxEp(search.media) > 1)

  const results = writable({})
  function addResults(newItems, source) {
    if (!newItems?.length) return ''
    results.update(r => ({ ...r, torrents: [...(r?.torrents ?? []), ...newItems.map(item => ({ ...item, source }))] }))
    return ''
  }

  // Phase 1: the ID-addressed hosts answer in well under half a second while the Nyaa
  // ladder can take ten. Only the banner shows that phase (which hosts are still running and
  // for how long); the rows wait for the full, judged answer (owner 2026-11-01).
  let phaseHash = ''
  let phasePending = []
  let phaseStartedAt = 0
  let phaseElapsed = 0
  let phaseTimer = null
  // Ticks only while phase 2 is outstanding, and is cleared on resolve/destroy so a
  // closed modal cannot leave an interval running.
  $: if (phasePending.length && !$results?.resolved) {
    if (!phaseTimer) {
      phaseStartedAt = phaseStartedAt || Date.now()
      phaseTimer = setInterval(() => { phaseElapsed = Date.now() - phaseStartedAt }, 250)
    }
  } else if (phaseTimer) {
    clearInterval(phaseTimer); phaseTimer = null; phaseStartedAt = 0; phaseElapsed = 0
  }
  onDestroy(() => { if (phaseTimer) clearInterval(phaseTimer) })
  $: {
    const p = $torrentSearchPhase
    if (p && !p.done && p.results?.length) {
      const key = `${p.token}:${p.phase}`
      if (key !== phaseHash) {
        phaseHash = key
        phasePending = p.pending || []
        // The partial rows are not listed (owner 2026-11-01: "show only" the full answer): they arrived without the full
        // search's judging, rendered half-empty and were then replaced wholesale. The banner says what is still running.
      }
    } else if (!p) {
      phaseHash = ''
      phasePending = []
    }
  }
  // Cleared once the search resolves — the full list replaces the partial one.
  $: if ($results?.resolved) phasePending = []

  $: errorCardOnly = search && false
  function hideErrors() {
    errorCardOnly = true
    return ''
  }

  async function addCachedHashes(cachedHashes) {
    if (!cachedHashes?.length) return
    const cachedTorrents = []
    const torrents = [...completedTorrents.value, ...seedingTorrents.value, ...stagingTorrents.value, loadedTorrent.value].filter(Boolean)
    for (const cached of cachedHashes) {
      const torrent = torrents.find(torrent => torrent.infoHash === cached.hash)
      if (!torrent) continue
      const title = AnimeResolver.cleanFileName(torrent.name)
      let searchEpisode = search?.episode
      let isLocked = cached.locked ?? (cached.files?.length === 1 && (cached.files[0].locked || cached.files[0].parseObject?.locked)) ?? false
      if (!isLocked && Array.isArray(cached.files) && searchEpisode != null) {
        const normalizedEpisode = Number.isFinite(Number(searchEpisode)) ? Number(searchEpisode) : searchEpisode
        const matchingFile = cached.files.find(file => file.episode === normalizedEpisode)
        if (matchingFile) isLocked = matchingFile.locked ?? false
      }
      cachedTorrents.push({
        title,
        link: torrent.magnetURI,
        seeders: torrent.totalSeeders ?? 0,
        leechers: torrent.totalLeechers ?? 0,
        hash: torrent.infoHash,
        size: torrent.size,
        date: torrent.date,
        accuracy: isLocked ? 'high' : 'medium',
        parseObject: (await anitomyscript(title))?.[0],
        source: { managed: true, name: `Local (${torrent.staging ? 'Staging' : torrent.seeding ? 'Seeding' : torrent.current ? 'Now Playing' : 'Completed'})` }
      })
    }
    if (cachedTorrents.length) results.update(result => ({ ...result, torrents: [...(result?.torrents ?? []), ...cachedTorrents] }))
  }

  async function queryExtensions (request) {
    $results = {}
    const cachedHashes = []
    for (const resolvedHash of getHash(search?.media?.id, { episode: search?.episode, client: true, batchGuess: true }, false, true, true) ?? []) {
      if (resolvedHash) {
        const cachedFile = getId(resolvedHash, { fileHash: resolvedHash }, true)
        if (cachedFile) cachedHashes.push(cachedFile)
        else {
          const cachedTorrent = getId(resolvedHash, {}, true)
          if (cachedTorrent) cachedHashes.push(cachedTorrent)
        }
      }
    }
    await addCachedHashes(cachedHashes)
    debug(`Querying extensions for torrent sources for ${search?.media?.id}`)
    let promises
    try {
      // Fetch all resolutions; sortResults applies the modal's resolution (relaxing it when thin).
      promises = await getTorrentResults({ ...request, batch, movie, resolution: '' })
    } catch (error) {
      if (search != null && search.media?.id === request?.media?.id && search.episode === request?.episode) {
        errors = Promise.resolve({ errors: [error] })
        results.update(r => ({...r, resolved: true}))
      }
    }
    if (search == null || search.media?.id !== request?.media?.id) return null
    debug(`Query promises from extensions have been accepted for ${search?.media?.id}`)
    return promises
  }

  async function getErrors(request, promises) {
    const queries = await promises
    if (!queries) return null
    const uniqueErrors = new Set()
    await (async () => {
      (await Promise.all(Array.from(queries, ([_, extension]) => extension.promise))).forEach((result) => {
        if (result.errors && result.errors.length > 0) result.errors.forEach((error) => uniqueErrors.add(error.message))
      })
    })()
    if (search == null || search.media?.id !== request?.media?.id || search.episode !== request?.episode) return null
    results.update(r => ({ ...r, resolved: true }))
    debug(`All query promises have successfully been resolved for ${search?.media?.id}:E${search?.episode}`, JSON.stringify(Array.from(uniqueErrors)))
    const errorsArray = Array.from(uniqueErrors)
    if (errorsArray.some(msg => msg?.includes('sources configured') || msg?.includes('Sources are inactive'))) return { errors: errorsArray.map((message) => ({ message })), errorCardOnly: true }
    const emptyResult = (msg) => /found no results|no matching releases|none were usable/i.test(String(msg || ''))
    if ($status !== 'offline' && errorsArray.some(emptyResult) && (search?.media?.status !== 'FINISHED' || !search?.media?.episodes) && (getMediaMaxEp(search?.media, true) < search?.episode)) {
      return { errors: [ { message: `${anilistClient.title(search.media)} ${search.media?.format !== 'MOVIE' || (getMediaMaxEp(search?.media, false) > 1) ? `Episode ${search.media.nextAiringEpisode?.episode || search.episode}` : ``} hasn't released yet! ${search?.media?.nextAiringEpisode?.timeUntilAiring ? `\n${search.media?.format !== 'MOVIE' || (getMediaMaxEp(search?.media, false) > 1) ? `This episode` : `This movie`} will be released on ${new Date(Date.now() + search.media.nextAiringEpisode?.timeUntilAiring * 1000).toDateString()}` : ''}` }], errorCardOnly: true }
    }
    // Empty-source replies → readable ErrorCard, not striped extension error rows
    if (errorsArray.length && errorsArray.every(emptyResult)) {
      return { errors: [{ message: 'found no results' }], errorCardOnly: true }
    }
    return { errors: Array.from(uniqueErrors).map((message) => ({ message })) }
  }

  let extendedSearching = false
  /** The official-upload embed only mounts on click — an autoplaying iframe under an
      empty result list would start talking at someone who came here to download. */
  let playOfficialUpload = false

  // Resolution is a display filter — changing the dropdown must not wipe/refetch results.
  $: queries = queryExtensions({ ...search })
  $: errors = getErrors({...search}, queries)

  // `$groupAffinityVersion` is read for its dependency, not its value: the preference
  // lives in localStorage, so resetting it from the toolbar has to re-run this sort.
  /** The release last selected for this episode (or the batch), the ladder's section 1. */
  const isRecentRelease = (r) => !!lastMagnet && sameRelease(r, lastMagnet) && aliveRank(r) > 0

  /**
   * A row never jumps to another section at the moment of an action (owner, 2026-11-01: "there is a ux issue with immedietally
   * moving a show thats in a set section to another"). Once a search has resolved, a re-sort caused by an action keeps every row
   * where it is (`holdSections`, modalView.js) and marks the ones that now belong elsewhere; they move on the next fresh render
   * only: a new search, reopening the modal, or a sort or resolution the user picks (the view key below). The actions it holds:
   * Check seeders on a row (its button, its seeder badge) and for the whole list (`rowsTouched`), a queue, play or NZB download
   * that changes the learned group and "reset learned group" (`$groupAffinityVersion`), Find links on a row and the background
   * Anime Tosho enrichment (`$results` rows replaced in place).
   */
  let heldView = null
  let rowsTouched = 0
  /** @param {() => any} compute @param {string} key @param {boolean} resolved */
  function settleView (compute, key, resolved) {
    const prior = heldView
    const snapshot = prior && prior.resolved && resolved && prior.key === key ? snapshotView(prior.view) : null
    const fresh = compute()
    const view = snapshot ? holdSections(prior.view, fresh, snapshot) : fresh
    heldView = { key, resolved, view }
    return view
  }
  $: queryResults = ($groupAffinityVersion, rowsTouched, settleView(() => sortResults(
    $results?.torrents,
    $settings.torrentSort,
    $settings.seasonal?.trustedFirst !== false,
    wantRes,
    search?.media,
    isRecentRelease
  ), `${search?.media?.id}:${search?.episode}|${$settings.torrentSort}|${wantRes}|${$settings.seasonal?.trustedFirst !== false}`, !!$results?.resolved))
  $: lookup = queryResults?.results
  $: lookupUnconfirmed = queryResults?.unconfirmedResults
  // Private-tracker copies AutoGrab recorded for this episode (owner F5). Never offered for
  // download; the row only says they exist.
  $: privateCopies = privatelyAvailableFor($grabQueue, search?.media?.id, search?.episode)
  $: privateNote = privatelyAvailableNote(privateCopies)
  $: resolutionView = queryResults?.resolution

  $: best = null
  let current = 0
  let bestPromiseId = current
  $: {
    bestPromiseId = ++current
    resolveBest(search, lookup, $settings.audioLanguage, $settings.torrentProvider, wantRes)
  }
  async function resolveBest(search, lookup, audioLanguage, torrentProvider = [], wantRes = '') {
    const result = await getBest(search, lookup, audioLanguage, torrentProvider, wantRes)
    if (bestPromiseId === current) best = result
  }

  $: lookupUsenet = queryResults?.usenetResults
  $: lookupDead = queryResults?.deadResults
  $: lookupUnmeasured = queryResults?.unmeasuredResults
  $: lookupForeign = queryResults?.foreignResults
  $: lookupPossible = queryResults?.possibleResults
  /**
   * Enabled *and* configured — the same predicate AutoGrab uses to decide an NZB is
   * downloadable at all. `enabled` alone was letting the section present rows as available
   * when no SABnzbd/NZBGet client existed to fetch them, which is a promise the modal cannot
   * keep; it is also what the section's fold state keys on, so the setup steps stay visible
   * exactly while they are still needed.
   */
  $: usenetConfigured = usenetDownloadReady($settings.seasonal?.usenet)
  /**
   * The list's tabs (owner 2026-11-02: "4 stacked headers just dont look good"): the ladder, each section beside it, and every
   * release in one dense listing ("Raw list", like a Nyaa listing). Only tabs with rows show; a tab that empties falls back
   * to the ladder. Sections still re-bucket only on a fresh render (`settleView`), so a row acted on stays in its tab.
   */
  let tab = 'main'
  $: rawRows = uniqueRows([lookup, lookupUnmeasured, lookupUsenet, lookupForeign, lookupPossible, lookupUnconfirmed, lookupDead])
  $: sectionTabs = [
    { id: 'main', label: 'Recommended', rows: [...(lookup || []), ...(lookupUnmeasured || [])] },
    { id: 'usenet', label: 'Usenet', rows: lookupUsenet },
    { id: 'foreign', label: 'Other language', rows: lookupForeign },
    { id: 'possible', label: POSSIBLY_INACCURATE_TITLE, rows: lookupPossible },
    { id: 'dead', label: 'Unseeded', rows: lookupDead },
    { id: 'raw', label: 'Raw list', rows: rawRows }
  ].map((t) => ({ ...t, count: filterResults(t.rows || [], searchText)?.length || 0 }))
    .filter((t) => t.id === 'main' || t.count)
  $: if (!sectionTabs.some((t) => t.id === tab)) tab = 'main'

  /** @param {string} id @param {Event} e */
  function selectTab (id, e) {
    tab = id
    // A tab starts at its top, under the toolbar the tabs sit in.
    const scroller = /** @type {HTMLElement | null} */ ((e?.currentTarget || e?.target)?.closest?.('.overflow-y-scroll'))
    if (scroller) scroller.scrollTop = 0
  }

  /**
   * Fill the Raw list's Completed column once per episode (owner 2026-11-02: "get the data on downloads"): one ask of the Nyaa
   * tracker for every torrent row without a count. Its `downloaded` is the number Nyaa lists (29 of 30 hashes equal, measured
   * 2026-11-02); a hash it does not know stays a dash. Only `downloads` is written: seeders and sections never move from this.
   */
  let completedAskedFor = ''
  $: if ($results?.resolved && rawRows?.length) fillCompleted(`${search?.media?.id}:${search?.episode}`)
  /** @param {string} key */
  async function fillCompleted (key) {
    if (completedAskedFor === key) return
    completedAskedFor = key
    const rows = rawRows.filter((r) => r.kind !== 'nzb' && !Number.isSafeInteger(r.downloads))
    const hashes = [...new Set(rows.map(scrapeableHash).filter(Boolean))]
    if (!hashes.length) return
    try {
      const result = await TORRENT.scrape(`completed-${Date.now()}`, hashes)
      const count = (v) => (v != null && v !== '' && Number.isSafeInteger(Number(v)) && Number(v) >= 0 ? Number(v) : null)
      /** @type {Record<string, { downloads: number, seeders: number | null }>} */
      const byHash = {}
      for (const row of result || []) {
        const h = String(row.hash || row.infoHash || '').toLowerCase()
        const downloads = count(row.downloaded)
        if (h && downloads != null) byHash[h] = { downloads, seeders: count(row.complete) }
      }
      if (completedAskedFor !== key) return
      let filled = 0
      for (const r of rows) {
        const hit = byHash[String(scrapeableHash(r) || '').toLowerCase()]
        if (hit) { r.downloads = hit.downloads; filled++ }
      }
      for (const [h, hit] of Object.entries(byHash)) {
        if (hit.seeders != null) shareMeasuredSeeders(h, hit.seeders, { downloads: hit.downloads })
      }
      if (filled) rawRows = rawRows
    } catch (e) {
      console.warn('[completed] scrape failed', e)
    }
  }

  /** Every row of every section once (a release can sit in more than one list). @param {any[][]} lists */
  function uniqueRows (lists) {
    const seen = new Set()
    const out = []
    for (const list of lists) {
      for (const r of list || []) {
        const key = String(r.infoHash || r.hash || r.link || r.title || '').toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        out.push(r)
      }
    }
    return out
  }

  /** Widths in rem; the name takes what is left (owner 2026-11-02: "sortable and resizable and also provide much space for title"). */
  const RAW_COLUMNS = [
    { key: 'source', label: 'Source', width: 5.5 },
    { key: 'title', label: 'Name' },
    { key: 'size', label: 'Size', num: true, width: 8 },
    { key: 'date', label: 'Date', num: true, width: 12.5 },
    { key: 'seeders', label: 'Seeders', num: true, width: 8 },
    { key: 'downloads', label: 'Completed', num: true, width: 9 }
  ]
  const RAW_WIDTHS_KEY = 'shiru.rawListColumns'
  /** @type {Record<string, number>} column widths the viewer dragged, remembered on this device */
  let rawWidths = {}
  try { rawWidths = JSON.parse(localStorage.getItem(RAW_WIDTHS_KEY) || '{}') || {} } catch { rawWidths = {} }
  /** @param {{ key: string, width?: number }} col */
  const rawWidth = (col) => rawWidths[col.key] ?? col.width
  $: rawCols = RAW_COLUMNS.map((col) => col.width == null ? `minmax(${rawWidths.title ?? 20}rem, 1fr)` : `${rawWidth(col)}rem`).join(' ')

  /**
   * Drag a header's right edge to resize its column. The name column's drag sets its least width; the rest of the row is its.
   * @param {PointerEvent} e @param {{ key: string, width?: number }} col
   */
  function startRawResize (e, col) {
    e.preventDefault()
    e.stopPropagation()
    const cell = /** @type {HTMLElement} */ (e.currentTarget).parentElement
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 10
    const startX = e.clientX
    const startW = cell.getBoundingClientRect().width / rem
    const move = (/** @type {PointerEvent} */ ev) => {
      const w = Math.max(col.key === 'title' ? 12 : 4, Math.min(60, startW + (ev.clientX - startX) / rem))
      rawWidths = { ...rawWidths, [col.key]: Math.round(w * 10) / 10 }
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      try { localStorage.setItem(RAW_WIDTHS_KEY, JSON.stringify(rawWidths)) } catch {}
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  /** Newest first, like a Nyaa listing; a header click sorts by that column, again flips it. */
  let rawSort = { key: 'date', desc: true }
  /** @param {string} key */
  function sortRaw (key) {
    rawSort = rawSort.key === key ? { key, desc: !rawSort.desc } : { key, desc: key !== 'title' && key !== 'source' }
  }
  /** @param {any} r @param {string} key */
  function rawValue (r, key) {
    if (key === 'date') return new Date(r.date).getTime() || 0
    if (key === 'source') return String(r.source?.name || r.host || '').toLowerCase()
    if (key === 'title') return String(r.title || '').toLowerCase()
    const n = Number(r[key])
    return Number.isFinite(n) ? n : -1
  }
  $: sortedRaw = filterResults(rawRows, searchText).slice().sort((a, b) => {
    const x = rawValue(a, rawSort.key)
    const y = rawValue(b, rawSort.key)
    const order = x < y ? -1 : x > y ? 1 : 0
    return rawSort.desc ? -order : order
  })
  let scraping = false
  /** Hashes measured this session: hash -> seeders. */
  let scrapedSeeders = {}

  /**
   * Ask the trackers how many peers these torrents actually have.
   *
   * Some feeds ship no seeder count at all (SeaDex), so those rows arrive with
   * seeders === null — unknown, not zero. This measures them on demand rather than
   * guessing, and re-checks rows already reported as 0 so a stale dead marker can be
   * cleared. Only rows with an infoHash can be scraped; a magnet-less RSS row cannot.
   */
  async function scrapeSeeders () {
    const pool = scrapePool()
    const hashes = [...new Set(pool
      .filter((r) => r.seeders == null || Number(r.seeders) === 0)
      .map(scrapeableHash)
      .filter(Boolean))]
    await scrapeHashes(hashes, pool)
  }

  function scrapePool () {
    return [
      ...(queryResults?.results || []),
      ...(queryResults?.unconfirmedResults || []),
      ...(queryResults?.foreignResults || []),
      ...(queryResults?.possibleResults || []),
      ...(queryResults?.deadResults || []),
      ...(queryResults?.unmeasuredResults || [])
    ]
  }

  /**
   * One row's seeder badge, clicked (owner B5: "the user can click the badge to scrape").
   * Scrapes that torrent alone, measured or not — a stale count is as worth refreshing as a
   * missing one.
   * @param {Result} row
   */
  async function scrapeRow (row) {
    const hash = scrapeableHash(row)
    if (!hash) {
      toast.message('Cannot check seeders', { description: 'This release has no info hash to ask the trackers about.' })
      return
    }
    await scrapeHashes([hash], scrapePool())
  }

  /** @param {string[]} hashes @param {Result[]} pool */
  async function scrapeHashes (hashes, pool) {
    if (scraping || !hashes.length) return
    scraping = true
    try {
      const result = await TORRENT.scrape(`scrape-${Date.now()}`, hashes)
      const next = { ...scrapedSeeders }
      /** @type {Record<string, number | null>} */
      const leechers = {}
      /** @type {Record<string, number | null>} the swarm's completed count, as the tracker states it */
      const downloads = {}
      const count = (v) => (v != null && v !== '' && Number.isSafeInteger(Number(v)) && Number(v) >= 0 ? Number(v) : null)
      for (const row of result || []) {
        const h = String(row.hash || row.infoHash || '').toLowerCase()
        if (h) next[h] = Number(row.complete ?? row.seeders ?? 0) || 0
        if (h) leechers[h] = count(row.incomplete ?? row.leechers)
        if (h) downloads[h] = count(row.downloaded ?? row.downloads)
      }
      scrapedSeeders = next
      // Saved, stamped (owner: "save the new seeders"): the next search of this episode starts from the hand check.
      const checkedAt = Date.now()
      saveSeederChecks(Object.fromEntries(hashes.filter((h) => next[h] != null).map((h) => [h, next[h]])), checkedAt)
      // Shared with everyone through the release index (only for releases it listed; fire and forget).
      for (const h of hashes) if (next[h] != null) releaseIndexClient()?.postSeeders(h, { seeders: next[h], leechers: leechers[h] ?? null, downloads: downloads[h] ?? null, checkedAt: new Date(checkedAt).toISOString() })
      // Write the measurement onto the rows themselves: aliveRank, the seeder tier and
      // the dead/alive bucketing all read `seeders`, so storing it beside them would
      // leave a measured-dead torrent sitting in the healthy list.
      for (const row of pool) {
        const h = String(row.hash || row.infoHash || '').toLowerCase()
        if (h && next[h] != null) {
          row.seeders = next[h]
          if (downloads[h] != null) row.downloads = downloads[h]
          if (hashes.includes(h)) row.seedersCheckedAt = checkedAt
        }
      }
      // Re-run the buckets now that the counts are real, through the held view: every row stays where the user is looking,
      // marked with the section it moves to on the next fresh render (`settleView`).
      rowsTouched++
    } catch (e) {
      console.warn('[scrape] failed', e)
    } finally {
      scraping = false
    }
  }

  /** How many rows are still unmeasured — drives the button label. */
  $: unmeasured = [
    ...(queryResults?.results || []),
    ...(queryResults?.foreignResults || []),
    ...(queryResults?.deadResults || [])
  ].filter((r) => (r.seeders == null || Number(r.seeders) === 0) &&
    scrapedSeeders[String(r.hash || r.infoHash || '').toLowerCase()] == null &&
    String(r.hash || r.infoHash || '').length === 40).length
  $: if (!autoplayEnabled) clearTimeout(timeoutHandle)
  $: autoPlay(best, $results?.resolved, autoplayEnabled)

  const lastMagnet = cache.getEntry(caches.HISTORY, 'lastMagnet')?.[`${search?.media?.id}`]?.[`${search?.episode}`] || cache.getEntry(caches.HISTORY, 'lastMagnet')?.[`${search?.media?.id}`]?.batch
  let searchText = ''

  $: searchFoldKey = `${search?.media?.id ?? ''}:${search?.episode ?? ''}`
  // A new episode opens on the ladder.
  $: {
    searchFoldKey
    tab = 'main'
  }

  $: extendedAvailable = $torrentSearchMeta?.extendedAvailable !== false
  $: extendedDone = !!$torrentSearchMeta?.extendedDone
  $: showExtendedCta = $results?.resolved &&
    !$results?.torrents?.length &&
    extendedAvailable &&
    !extendedDone &&
    !extendedSearching
  // A one-minute commercial or a two-minute web short has no torrent because it was
  // never ripped — the studio's own upload is the distribution, and AniList files that
  // link under `trailer`. Offered only once the search has actually come up empty, so a
  // show with both a trailer and real releases never sees it. `lastResort` also covers
  // entries AniList left without a duration — still better than a dead end.
  // Confirm fetches YouTube title+duration so a 30-second 予告 of a short is not embedded.
  let officialUpload = null
  let officialUploadSeq = 0
  $: {
    const ready = $results?.resolved && !$results?.torrents?.length && !extendedSearching
    const media = search?.media
    const seq = ++officialUploadSeq
    if (!ready) {
      officialUpload = null
    } else {
      confirmOfficialUpload(media, { lastResort: true }).then((got) => {
        if (seq !== officialUploadSeq) return
        officialUpload = got
      }).catch(() => {
        if (seq !== officialUploadSeq) return
        officialUpload = null
      })
    }
  }
  $: officialUploadIsLinkOut = !!officialUpload?.url && !officialUpload?.id
  // Reset when the modal moves to another show, or the old video stays on screen.
  $: { search?.media?.id; playOfficialUpload = false }
  // Sources that ran out of time. Shown even when the list is *not* empty: a partial
  // result set is indistinguishable from a complete one, so without this the user cannot
  // tell whether the missing release does not exist or simply never arrived. A source
  // once spent a day answering in ~20s against a 5s budget and every search silently lost it.
  $: timedOutHosts = ($torrentSearchMeta?.timedOutHosts || []).filter(Boolean)
  $: showTimeoutNotice = $results?.resolved &&
    timedOutHosts.length > 0 &&
    !extendedSearching &&
    !showExtendedCta
  // Clear the in-flight flag once the refreshed cascade resolves.
  $: if ($results?.resolved && extendedSearching) extendedSearching = false

  function refreshSearch () {
    queries = queryExtensions({ ...search })
  }

  /**
   * "a 2-minute ona" when AniList filled duration, "this ona" when it did not.
   * @param {{ format?: string, duration?: number } | null | undefined} media
   */
  function officialPieceLabel (media) {
    const format = String(media?.format || '').toLowerCase().replace('_', ' ') || 'piece'
    const minutes = Number(media?.duration)
    if (Number.isFinite(minutes) && minutes > 0) return `a ${minutes}-minute ${format}`
    return `this ${format}`
  }

  // What the list is currently pinning to the top, and why. Recomputed on every write to
  // the affinity store so the button disappears the moment the preference is cleared.
  $: groupPref = ($groupAffinityVersion, effectivePreferredGroup(
    search?.media?.id,
    $settings.seasonal?.perShow?.[search?.media?.id]?.preferredGroup
  ))
  $: learnedGroup = ($groupAffinityVersion, lastGroupFor(search?.media?.id))

  /**
   * Drop the learned group so this list ranks on quality alone.
   *
   * Deliberately does not touch a group set in Fix the search: that one is configuration,
   * and this button exists to undo an accidental click, not to erase settings. When both
   * are present, clearing the learned one changes nothing visible — so say so instead of
   * leaving the user to wonder why the order did not move.
   */
  function resetGroupPreference () {
    const had = clearGroup(search?.media?.id)
    if (!had) return
    const pinned = $settings.seasonal?.perShow?.[search?.media?.id]?.preferredGroup
    if (pinned) {
      toast.message('Learned group cleared', {
        description: `Fix the search still pins ${pinned} for this show — remove it there to rank on quality alone.`
      })
    } else {
      toast.success('Group preference reset', { description: 'From the next search, ranking uses quality and seeders only.' })
    }
  }

  /** Which search the last enrichment pass ran for, so it runs once per result set. */
  let enrichedFor = ''
  /** Bounded: this is one HTTP request per release, so only the rows a user will look at. */
  const ENRICH_TOP_N = 8
  /** Hard ceiling once SeaDex rows are added on top of the ranked ones. */
  const ENRICH_MAX = 12

  /**
   * nyaa's answer per listing, asked once per modal session (as one AutoGrab sweep does). A row with no nyaa listing is
   * read through Anime Tosho's record of its hash, as AutoGrab reads it.
   */
  const confirmNyaaExists = createNyaaExistenceChecker({ request: (url) => SEASONAL.nyaaExists(url), lookupByHash: (url) => SEASONAL.toshoHashRecord(url) })
  /**
   * Whether an Anime Tosho row makes the release trusted: the AutoGrab rule (listedTrust.js).
   * Listed by Anime Tosho, its listing standing (still on nyaa, or never on nyaa by Anime Tosho's record; a deleted or
   * unanswered listing is not trusted), and no dangerous file in its file list (a list the lookup did not return is unknown:
   * not trusted).
   * @param {any} row
   */
  async function trustedByListing (row) {
    try {
      return listingTrusted(row, await confirmNyaaExists(row), row?.fileNames)
    } catch (e) {
      debug('nyaa existence check failed', e)
      return false
    }
  }

  /**
   * Ask AnimeTosho about the top-ranked rows it did not already tell us about.
   *
   * Merging by info hash only connects a Nyaa row to an AnimeTosho one when AnimeTosho
   * happened to return that release in its 75. Measured, the two indexes overlap on as
   * few as 28 of 75 — so a release can rank first from Nyaa while AnimeTosho has it and
   * simply did not hand it back. Asking directly is the only way to see that, and it is
   * worth doing for the rows near the top: it is what turns on the direct-download and
   * mirror-link controls, and confirms the release was archived.
   *
   * Runs after the list is on screen and never blocks it — the rows just gain controls.
   */
  async function enrichTopResults (key, rows) {
    if (!rows?.length || enrichedFor === key) return
    enrichedFor = key
    const eligible = (r) => !r.toshoUrl && /^[0-9a-f]{40}$/i.test(String(r.hash || ''))
    // SeaDex rows are asked about wherever they landed, not only if they reached the top
    // slice. They are the curated pick for the show — the release most worth having a
    // direct download and a mirror list for — and there are rarely more than two or three,
    // so covering all of them costs almost nothing. Ranking already floats them high, but
    // "high" is not "in the first eight" once a show has several curated entries.
    const seadexRows = rows.filter((r) => r.seadex && eligible(r))
    const topRows = rows.filter(eligible).slice(0, ENRICH_TOP_N)
    const seen = new Set()
    const need = [...seadexRows, ...topRows]
      .filter((r) => {
        const h = String(r.hash).toLowerCase()
        if (seen.has(h)) return false
        seen.add(h)
        return true
      })
      .slice(0, ENRICH_MAX)
    if (!need.length) return
    try {
      const res = await SEASONAL.toshoByHash(need.map((r) => String(r.hash).toLowerCase()))
      const byHash = new Map((res?.rows || []).map((r) => [String(r.infoHash || '').toLowerCase(), r]))
      if (!byHash.size) return
      const listed = new Map(await Promise.all([...byHash].map(async ([hash, row]) => [hash, await trustedByListing(row)])))
      results.update((state) => ({
        ...state,
        torrents: (state.torrents || []).map((r) => {
          const hit = byHash.get(String(r.hash || '').toLowerCase())
          if (!hit) return r
          return {
            ...r,
            toshoUrl: hit.toshoUrl || r.toshoUrl,
            nzbUrl: r.nzbUrl || hit.nzbUrl,
            trusted: r.trusted || listed.get(String(r.hash || '').toLowerCase()) === true,
            ...(!r.trusted && listed.get(String(r.hash || '').toLowerCase()) === true ? { trustedBy: 'listing' } : {})
          }
        })
      }))
    } catch (e) {
      debug('animetosho enrichment failed', e)
    }
  }

  // Unseeded rows are included on purpose: a curated SeaDex release with a dead swarm is
  // the single case where a direct download or a mirror link is worth most, and folding
  // it away is not a reason to stop asking about it.
  $: if ($results?.resolved) {
    enrichTopResults(
      `${searchFoldKey}:${$results.torrents?.length || 0}`,
      [...(lookup || []), ...(lookupDead || []), ...(lookupUnmeasured || [])]
    )
  }

  /**
   * The AniDB episode id for what is being searched.
   *
   * AnimeTosho indexes by it, and `?eid=` is filtered to exactly one episode — so it
   * finds releases the 75-row search never returns. Resolved lazily and cached per
   * search, because it costs an ani.zip lookup and most searches never need it.
   */
  let anidbEid = null
  let anidbEidFor = ''
  async function resolveAnidbEid () {
    const key = searchFoldKey
    if (anidbEidFor === key) return anidbEid
    anidbEidFor = key
    anidbEid = null
    try {
      const mappings = await getAniMappings(search?.media?.id)
      anidbEid = anidbEidFromMappings(mappings, search?.episode) ?? null
    } catch (e) {
      debug('anidb eid lookup failed', e)
    }
    return anidbEid
  }

  /**
   * Ask AnimeTosho about one specific release, on request.
   *
   * The automatic pass is bounded to a dozen rows and both indexes cap at 75, so a
   * release AnimeTosho holds can be missing from the merge *and* from the enrichment.
   * This is the manual escape hatch for a row the user cares about: exact by info hash
   * where possible, otherwise by episode id, which returns everything AnimeTosho has for
   * that episode including the mirrors the flat search omits.
   * @param {any} result
   */
  /**
   * Ask AnimeTosho about this one release: its listing and mirrors, written onto the row. The list's enrichment pass is
   * bounded and AnimeTosho's search caps at 75 rows, so a release it holds can be absent from both. Returns the row found,
   * or null. Quiet: the Mirrors dialog says what it found.
   * @param {any} result
   */
  async function findLinks (result) {
    const eid = await resolveAnidbEid()
    let res
    try {
      res = await SEASONAL.toshoFind({ hash: result.hash, eid, title: result.title })
    } catch (e) {
      debug('toshoFind failed', e)
      res = null
    }
    if (!res?.ok || !res.row) return null
    const row = res.row
    const listed = await trustedByListing(row)
    // The listing vouches for its own torrent only: a row sharing the title but not the hash is another upload.
    const listedHash = String(row.infoHash || '').toLowerCase()
    results.update((state) => ({
      ...state,
      torrents: (state.torrents || []).map((r) => (
        (r.hash && r.hash === result.hash) || r.title === result.title
          ? { ...r, toshoUrl: row.toshoUrl || r.toshoUrl, nzbUrl: r.nzbUrl || row.nzbUrl, mirrors: row.mirrors,
              trusted: r.trusted || (listed && !!listedHash && String(r.hash || '').toLowerCase() === listedHash),
              ...(!r.trusted && listed && !!listedHash && String(r.hash || '').toLowerCase() === listedHash ? { trustedBy: 'listing' } : {}) }
          : r
      ))
    }))
    return row
  }

  /**
   * Extended search = the sources that timed out, asked again with a longer wait.
   * Same behaviour for the toolbar button and empty-state CTA.
   */
  async function runExtendedSearch () {
    if (!$results?.resolved || extendedSearching || extendedDone) return
    extendedSearching = true
    const pending = [...timedOutHosts]
    toast.message('Extended search…', {
      description: `Retrying ${pending.map(hostLabel).join(', ')}`
    })
    try {
      // A *top-up*: the rows already on screen stay, and only what the first pass never
      // asked (or asked and got nothing from) is queried again. Re-running the whole
      // search would spend seconds re-fetching an index that has not changed.
      const extra = await searchExtendedTorrentResults({
        media: search.media,
        episode: search.episode,
        batch,
        movie,
        resolution: ''
      })
      // Flagged, not re-ranked: the whole point of extended search is that it adds
      // to a list the user is already reading, so moving rows around would lose their
      // place. The badge marks what is new; ordering stays purely quality-driven.
      if (extra?.length) addResults(extra.map((r) => ({ ...r, fromExtended: true })), { managed: true, name: 'Extended' })
      toast.success('Extended search complete', {
        description: extra?.length ? `Added ${extra.length} more release${extra.length === 1 ? '' : 's'}` : 'No additional releases found'
      })
    } catch (e) {
      debug('extended search failed', e)
      toast.error('Extended search failed', { description: String(e?.message || e) })
    } finally {
      extendedSearching = false
    }
  }
  /** @param {import('../../../../extensions').TorrentResult} result */
  function play (result) {
    if (result?.usenetUnconfigured || (result?.kind === 'nzb' && !$settings.seasonal?.usenet?.enabled)) {
      toast.warning('Usenet not configured', {
        description: 'Enable Seasonal → Usenet archives and set a download client to use NZB results.'
      })
      return
    }
    if (result?.kind === 'nzb') {
      queueNzb(result)
      return
    }
    $currentMedia = search
    $currentMedia.accuracy = result.accuracy
    rememberGroup(search?.media?.id, result?.parseObject?.release_group, search?.episode, releaseLineOf(result))
    const existingMagnets = cache.getEntry(caches.HISTORY, 'lastMagnet') || {}
    cache.setEntry(caches.HISTORY, 'lastMagnet', { ...existingMagnets, [search?.media?.id]: !result.parseObject?.episode_number || Array.isArray(result.parseObject.episode_number) ? { [`batch`]: result } : { ...(existingMagnets[search?.media?.id] || {}), [`${search.episode}`]: result } })
    add(result.link, { media: search?.media, episode: search?.episode }, result.hash)
    close()
  }

  /**
   * The route a click on a row downloads by: the delivery setting AutoGrab's tie-break reads (`modalDeliveryRoute`). Right-click
   * on a card picks either route explicitly (owner 2026-11-01).
   */
  $: routeOf = (/** @type {any} */ result) => modalDeliveryRoute(result, {
    usenetReady: usenetConfigured,
    prefer: $settings.seasonal?.usenet?.preferDelivery,
    alive: aliveRank(result) > 0
  })

  /**
   * @param {import('../../../../extensions').TorrentResult} result
   * @param {'torrent' | 'nzb'} [route] the card's right-click choice; a click takes the delivery setting's route
   */
  function queue (result, route = routeOf(result)) {
    if (route === 'nzb' && result?.kind !== 'nzb') {
      if (!usenetConfigured) {
        toast.warning('Usenet not set up', { description: 'Set up Usenet under Settings → Seasonal → Usenet to download over NZB.' })
        return
      }
      queueNzb(result)
      return
    }
    if (result?.usenetUnconfigured || (result?.kind === 'nzb' && !$settings.seasonal?.usenet?.enabled)) {
      toast.warning('Usenet not configured', {
        description: 'Enable Seasonal → Usenet archives and set a download client to use NZB results.'
      })
      return
    }
    if (result?.kind === 'nzb') {
      queueNzb(result)
      return
    }
    if (!result?.link) return
    rememberGroup(search?.media?.id, result?.parseObject?.release_group, search?.episode, releaseLineOf(result))
    const existingMagnets = cache.getEntry(caches.HISTORY, 'lastMagnet') || {}
    cache.setEntry(caches.HISTORY, 'lastMagnet', { ...existingMagnets, [search?.media?.id]: !result.parseObject?.episode_number || Array.isArray(result.parseObject.episode_number) ? { [`batch`]: result } : { ...(existingMagnets[search?.media?.id] || {}), [`${search.episode}`]: result } })
    stage(result.link, { media: search?.media, episode: search?.episode }, result.hash)
    toast.success('Queued for download')
    // A picked release ends the search (owner 2026-11-02: "after clicking an episode the modal should close").
    close()
  }

  /** Why a direct download could not finish, in words a user can act on. */
  const DIRECT_FAILURE = {
    no_provider: 'Shiru has no Usenet provider account to download from.',
    needs_extraction: 'This release is packed in an archive, which has to be extracted.',
    incomplete: 'Parts of this release are missing from the provider and need repairing.',
    corrupt: 'A part of this release failed its checksum and needs repairing.',
    bad_nzb: 'This NZB could not be read.',
    transport: 'The connection to the Usenet provider failed.'
  }

  /**
   * Take a Usenet result.
   *
   * Tries the built-in downloader first — it needs no extra software and no download
   * client — and only falls back to SABnzbd / NZBGet for the cases it deliberately does
   * not handle (missing parts, archives). If neither route is available the user is told
   * what to install rather than being left with a dead button, and the best remaining
   * torrent is offered so the episode is still reachable.
   * @param {import('../../../../extensions').TorrentResult} result
   */
  async function queueNzb (result) {
    const usenet = $settings.seasonal?.usenet || {}
    const nzbUrl = result.nzbUrl || result.link

    let direct = { ok: false, reason: 'no_provider' }
    if (usenet.provider?.host) {
      toast.message('Direct download started', { description: 'Fetching from your Usenet provider…' })
      try {
        direct = await SEASONAL.downloadNzbDirect({
          nzbUrl,
          ...nzbFetchAuth(nzbUrl, usenet),
          provider: usenet.provider,
          destDir: $settings.torrentPath || undefined
        })
      } catch (e) {
        direct = { ok: false, reason: 'transport', detail: e?.message || String(e) }
      }
      if (direct?.ok) {
        rememberGroup(search?.media?.id, result?.parseObject?.release_group, search?.episode, releaseLineOf(result))
        toast.success('Downloaded', { description: 'Direct from Usenet — no seeders needed.' })
        close()
        return
      }
    }

    // Second route: hand the NZB to a download client, which can repair and extract.
    if (usenet.clientUrl && usenet.enabled) {
      try {
        const res = await SEASONAL.enqueueNzb({
          client: usenet.client || 'sabnzbd',
          url: usenet.clientUrl,
          apiKey: usenet.clientApiKey,
          password: usenet.clientApiKey,
          category: usenet.category,
          nzbUrl,
          ...nzbFetchAuth(nzbUrl, usenet),
          name: result.title
        })
        if (res?.ok) {
          toast.success('NZB queued', { description: 'Sent to your Usenet download client' })
          close()
          return
        }
        toast.error('Usenet enqueue failed', { description: res?.error || 'Check SABnzbd / NZBGet settings' })
        return
      } catch (e) {
        toast.error('Usenet enqueue failed', { description: e?.message || String(e) })
        return
      }
    }

    // Neither route worked. Say which one would have, and offer the torrent instead —
    // a dead-end here would leave the user on a result they cannot act on at all.
    directFailure = {
      reason: direct?.reason || 'no_provider',
      detail: direct?.detail || '',
      title: result.title
    }
    const fallback = (lookup || []).find((r) => r.kind !== 'nzb' && aliveRank(r) > 0)
    if (fallback) {
      toast.warning('Direct download unavailable', {
        description: `${DIRECT_FAILURE[directFailure.reason] || 'It could not be downloaded.'} Falling back to a torrent.`
      })
      play(fallback)
    }
  }

  /** Set when a Usenet result could not be downloaded by any configured route. */
  let directFailure = null

  /** Release whose third-party mirrors are being shown, plus the fetched links. */
  let mirrorFor = null
  let mirrors = []
  let mirrorsLoading = false

  /**
   * Mirror links live on the AnimeTosho listing page, not in its API, so they cost one
   * page fetch per release — far too much to do while building the list. Fetched here,
   * when the user asks for them.
   * @param {any} result
   */
  async function openMirrors (result) {
    mirrorFor = result
    // Rows that came from the episode endpoint already carry their mirrors — no fetch.
    if (result.mirrors?.length) {
      mirrors = result.mirrors
      mirrorsLoading = false
      return
    }
    mirrors = []
    mirrorsLoading = true
    try {
      // Nothing known about this release yet: look it up first (what FIND LINKS used to do as a separate step).
      let toshoUrl = result.toshoUrl
      if (!toshoUrl) {
        const row = await findLinks(result)
        if (mirrorFor !== result) return
        if (row?.mirrors?.length) {
          mirrors = row.mirrors
          return
        }
        toshoUrl = row?.toshoUrl
        if (row?.toshoUrl) mirrorFor = { ...result, toshoUrl: row.toshoUrl }
      }
      if (!toshoUrl) return
      const res = await SEASONAL.toshoMirrors(toshoUrl)
      if (mirrorFor?.hash === result.hash || mirrorFor === result) mirrors = res?.mirrors || []
    } catch (e) {
      debug('mirror fetch failed', e)
      mirrors = []
    } finally {
      mirrorsLoading = false
    }
  }

  /**
   * Hand a third-party URL to the system browser.
   *
   * Never opened in-app. These are file hosts we do not control and cannot vouch for —
   * the user's browser has the ad-blocking, sandboxing and phishing protection that an
   * Electron window does not, and the warning above the list says so before they click.
   * @param {string} url
   */
  function openExternal (url) {
    if (!/^https?:\/\//i.test(String(url || ''))) return
    window.open(url, '_blank', 'noreferrer,noopener')
    mirrorFor = null
  }
  $: { searchFoldKey; directFailure = null }

  // Only worth raising when Usenet is on, no key is set, and the search actually came back
  // thin — a full list of healthy torrents does not need a second indexer.
  $: showAmenzbHint = $results?.resolved &&
    !!$settings.seasonal?.usenet?.enabled &&
    !$settings.seasonal?.usenet?.amenzbApiKey &&
    !extendedSearching &&
    (lookup?.length || 0) < 3
  $: amenzbSearchUrl = `https://amenzb.com/search?q=${encodeURIComponent(
    anilistClient.title(search?.media) || search?.media?.title?.romaji || ''
  )}`

  function episodeInput ({ target }) {
    const episode = Math.floor(Number(target.value))
    const episodeValue = episode > maxEpisode ? maxEpisode : episode
    if (episodeSearch === episodeValue) {
      target.value = episodeValue
      episodeSearch = episodeValue
      updateEpisode(episodeValue)
    } else if (episode || episode === 0) {
      target.value = episodeValue
      episodeSearch = episodeValue
      updateEpisode(episodeValue)
    }
  }

  function autoPlayToggle() {
    $settings.rssAutoplay = !$settings.rssAutoplay
    if ($settings.rssAutoplay) countdown = 5
  }

  onDestroy(() => {
    clearTimeout(timeoutHandle)
    $results = {}
    search = null
    best = null
    current = 0
    bestPromiseId = 0
    extendedSearching = false
    errorCardOnly = false
  })
</script>
<div bind:this={containerEl}>
  <div class='controls w-full bg-very-dark position-sticky top-0 z-10 pt-md-wh-20 pb-5 px-30 mb-10'>
    <div class='d-flex'>
      <h3 class='mb-0 font-weight-bold text-white title mr-5 font-scale-40'>{anilistClient.title(search?.media)}</h3>
      <button type='button' class='btn btn-square bg-dark-very-light mt-20 ml-auto d-flex align-items-center justify-content-center rounded-2 flex-shrink-0' use:click={close}><X size='1.7rem' strokeWidth='3'/></button>
      <div class='position-absolute top-0 left-0 w-full h-full z--1 pointer-events-none'>
        <div class='position-absolute w-full h-full overflow-hidden' >
          <!-- Widest artwork first (owner 2026-11-02: "the image in the background is low quality"). The header is ~1440 device px wide:
               AniList's banner is 1900 and TVDB fanart (via ani.zip) 1920, Kitsu's cover original 1400-3000 wide, while a trailer frame
               is 1280, an episode still 640 and the poster 460, each stretched across it. -->
          <SmartImage class='img-cover w-full h-full' images={[
            search.media.bannerImage,
            () => getAniMappings(search.media.id).then(mappings => mappings?.images?.find(image => image?.coverType === 'Fanart')?.url),
            () => getKitsuMappings(search.media.id).then(metadata =>
              [metadata?.included?.[0]?.attributes?.coverImage?.original,
              metadata?.included?.[0]?.attributes?.coverImage?.large]),
            ...(search.media.trailer?.id ? [
              `https://i.ytimg.com/vi/${search.media.trailer.id}/maxresdefault.jpg`,
              `https://i.ytimg.com/vi/${search.media.trailer.id}/hqdefault.jpg`] : []),
            () => getEpisodeMetadataForMedia(search.media).then(metadata => metadata?.[1]?.image),
            search.media.coverImage?.extraLarge]}
          />
        </div>
        <div class='position-absolute top-0 left-0 w-full h-full' style='background: var(--torrent-banner-gradient)' />
      </div>
    </div>
    <div class='input-group mt-20 h-40 long-input z-11'>
      <Search size='2.6rem' strokeWidth='2.5' class='position-absolute z-10 text-dark-light h-full pl-10 pointer-events-none' />
      <input
        type='search'
        class='form-control bg-dark-very-light pl-40 pr-30 rounded-3 h-40 text-truncate'
        autocomplete='off'
        spellcheck='false'
        data-option='search'
        placeholder='Filter torrents by text, or manually specify one by pasting a magnet link or torrent file' bind:value={searchText} />
      <div class='position-absolute right-0 h-full d-flex'>
        <NestedDropdown direction='left' panelHeightPadding={6.5} title='More Filters' alignStart={true} {containerEl} items={[
            {
              icon: Paintbrush,
              label: 'Auto-Scrape Results',
              value: $settings.torrentAutoScrape ? 'On' : 'Off',
              onSelect: () => $settings.torrentAutoScrape = !$settings.torrentAutoScrape
            },
            {
              icon: ListMusic,
              label: 'Preferred Audio',
              value: languages.find(language => language.value === $settings.audioLanguage)?.label,
              children: languages.map(language => ({
                label: language.label,
                value: language.value === $settings.audioLanguage ? '✓' : undefined,
                valueCSS: 'text-primary font-size-18 font-weight-very-bold',
                onSelect: () => $settings.audioLanguage = language.value
              })),
            }
          ]}>
          <button type='button' class='options h-full bg-transparent shadow-none border-0 pointer p-0 pr-10 muted d-flex align-items-center' title='More Options'>
            <EllipsisVertical size='2rem' />
          </button>
        </NestedDropdown>
      </div>
    </div>
    <div class='toolbar-row d-flex flex-wrap align-items-center mt-10'>
      <div class='d-flex align-items-center flex-shrink-0'>
        <div class='d-flex align-items-center mr-5' title='Toggle Autoplay'>
          <Timer size='2.75rem' class='position-absolute z-10 text-dark-light pl-10 pointer-events-none' />
          <button type='button' class='form-control w-full bg-dark-very-light pointer control text-nowrap {!$settings.rssAutoplay ? `pl-15` : `px-25`}' use:click={() => autoPlayToggle()}>
          <span class:ml-20={!$settings.rssAutoplay} class:ml-10={$settings.rssAutoplay}>
            {#if $settings.rssAutoplay}
              Autoplay [{countdown}]
            {:else}
              Autoplay [Off]
            {/if}
          </span>
          </button>
        </div>
        <div class='d-flex align-items-center mr-5' style='width: calc(5.2rem + {(String(episodeSearch).length <= 10 ? String(episodeSearch).length : 10) * 1}rem) !important' title='Episode'>
          <Clapperboard size='2.75rem' class='position-absolute z-10 text-dark-light pl-10 pointer-events-none' />
          <input type='number' inputmode='numeric' pattern='[0-9]*' max={maxEpisode} class='form-control bg-dark-very-light pl-40 control' placeholder='5' step='1' value={episodeSearch} on:input={episodeInput} disabled={(!search.episode && search.episode !== 0) || movie} />
        </div>
      </div>
      <!-- The section tabs share the controls' row (owner 2026-11-02: "the 3 levels of buttons 2 is fine but not 3"). -->
      {#if sectionTabs.length > 1}
        <div class='section-tabs d-flex flex-nowrap align-items-center mx-10' role='tablist'>
          {#each sectionTabs as t (t.id)}
            <button type='button' role='tab' aria-selected={tab === t.id} class='form-control control pointer text-nowrap section-tab' class:bg-dark-very-light={tab !== t.id} class:active={tab === t.id} on:click={(e) => selectTab(t.id, e)}>
              {t.label}<span class='tab-count'>{t.count}</span>
            </button>
          {/each}
        </div>
      {/if}
      <div class='d-flex align-items-center flex-shrink-0 ml-auto'>
        <!-- Only offered once something has actually been learned. A permanently visible
             reset for a preference that does not exist is noise, and the affordance is
             most legible at the moment it has an effect. -->
        {#if learnedGroup}
          <div
            class='d-flex align-items-center mr-5'
            use:hoverTip={`${groupPref?.group} is listed first. Click to reset.`}
          >
            <button
              type='button'
              class='btn btn-square bg-dark-very-light ml-auto d-flex align-items-center justify-content-center rounded-2 flex-shrink-0'
              use:click={resetGroupPreference}
              aria-label='Reset remembered release group'
            >
              <RotateCcw size='1.8rem' />
            </button>
          </div>
        {/if}
        <div class='d-flex align-items-center mr-5' data-toggle='tooltip' data-placement='top' data-title='Extended Search'>
          <button
            type='button'
            class='btn btn-square bg-dark-very-light ml-auto d-flex align-items-center justify-content-center rounded-2 flex-shrink-0'
            use:click={runExtendedSearch}
            disabled={!$results?.resolved || !extendedAvailable || extendedDone || extendedSearching}
          >
            <Telescope size='1.8rem' class={extendedSearching ? 'spinning' : ''} />
          </button>
        </div>
        {#if unmeasured}
          <div class='d-flex align-items-center mr-5' data-toggle='tooltip' data-placement='top' data-title='Check seeders'>
            <button type='button' class='btn btn-square bg-dark-very-light ml-auto d-flex align-items-center justify-content-center rounded-2 flex-shrink-0' use:click={scrapeSeeders} disabled={scraping}>
              <Radio size='1.8rem' class={scraping ? 'spinning' : ''} />
            </button>
          </div>
        {/if}
        <div class='d-flex align-items-center mr-5' data-toggle='tooltip' data-placement='top' data-title='Refresh Search Results'>
          <button type='button' class='btn btn-square bg-dark-very-light ml-auto d-flex align-items-center justify-content-center rounded-2 flex-shrink-0' use:click={refreshSearch} disabled={!$results?.resolved}><RefreshCw size='1.8rem' class={!$results?.resolved ? 'spinning' : ''} /></button>
        </div>
        <div class='d-flex align-items-center pr-5 position-relative' title='Sorting Preference'>
          <ArrowDownWideNarrow size='2.75rem' class='position-absolute z-10 text-dark-light pl-10 pointer-events-none' />
          <NestedDropdown direction='left' panelHeightPadding={6.5} title='Sort' alignStart={true} {containerEl} items={sortMenuItems}>
            <button type='button' class='form-control w-full bg-dark-very-light pl-40 pr-25 control text-nowrap text-start pointer'>
              {sortLabel}
            </button>
          </NestedDropdown>
        </div>
        <div class='d-flex align-items-center position-relative' title='Video Quality'>
          <MonitorCog size='2.75rem' class='position-absolute z-10 text-dark-light pl-10 pointer-events-none' />
          <NestedDropdown direction='left' panelHeightPadding={6.5} title='Quality' alignStart={true} {containerEl} items={qualityMenuItems}>
            <button type='button' class='form-control w-full bg-dark-very-light pl-40 pr-25 control text-nowrap text-start pointer'>
              {qualityLabel}
            </button>
          </NestedDropdown>
        </div>
      </div>
    </div>
  </div>
  <div class='mt-15 mb-sm-15 px-30'>
    <!-- Results are on screen but incomplete. Naming the sources is the point: "some
         sources timed out" is not actionable, "AnimeTosho, Nyaa timed out" tells the user
         which part of the catalogue is missing and whether retrying is worth it. -->
    {#if showTimeoutNotice}
      <div class='timeout-notice d-flex flex-column flex-sm-row align-items-sm-center mb-15 px-15 py-12 rounded-3'>
        <div class='flex-grow-1 font-size-14 mb-10 mb-sm-0 mr-sm-15'>
          <div class='font-weight-bold mb-5 d-flex align-items-center'>
            <AlertTriangle size='1.5rem' class='mr-5 flex-shrink-0' />
            {timedOutHosts.length === 1 ? 'A source timed out' : 'Some sources timed out'}
          </div>
          <div class='text-white-50'>
            <strong>{timedOutHosts.map(hostLabel).join(', ')}</strong>
            {timedOutHosts.length === 1 ? 'did not respond in time' : 'did not respond in time'} &mdash;
            this list may be missing releases. Extended search retries them with a longer wait.
          </div>
        </div>
        <button
          type='button'
          class='btn btn-sm bg-primary text-white flex-shrink-0 d-flex align-items-center'
          use:click={runExtendedSearch}
          disabled={extendedSearching || extendedDone}
        >
          <Telescope size='1.5rem' class='mr-5 {extendedSearching ? `spinning` : ``}' />
          {extendedDone ? 'Already retried' : 'Retry these'}
        </button>
      </div>
    {/if}
    <!-- A Usenet row could not be downloaded by any route the user has set up. Names the
         missing piece and links straight to it, rather than saying "failed". -->
    {#if directFailure}
      <div class='timeout-notice d-flex flex-column flex-sm-row align-items-sm-center mb-15 px-15 py-12 rounded-3'>
        <div class='flex-grow-1 font-size-14 mb-10 mb-sm-0 mr-sm-15'>
          <div class='font-weight-bold mb-5 d-flex align-items-center'>
            <AlertTriangle size='1.5rem' class='mr-5 flex-shrink-0' />
            Direct download unavailable
          </div>
          <div class='text-white-50'>
            {DIRECT_FAILURE[directFailure.reason] || 'This release could not be downloaded directly.'}
            A Usenet download client such as SABnzbd or NZBGet can repair and extract it &mdash;
            set one up under <strong>Seasonal &rarr; Usenet</strong>.
          </div>
        </div>
        <a
          class='btn btn-sm bg-primary text-white flex-shrink-0 d-flex align-items-center text-decoration-none'
          href='https://sabnzbd.org/downloads'
          target='_blank'
          rel='noreferrer noopener'
        >Get SABnzbd</a>
      </div>
    {/if}
    <!-- ameNZB indexes far more than the keyless one, but needs a free account. Only
         raised when the list is thin, so it never nags a search that already worked. -->
    {#if showAmenzbHint}
      <div class='extended-cta d-flex flex-column flex-sm-row align-items-sm-center mb-15 px-15 py-12 rounded-3'>
        <div class='flex-grow-1 text-white font-size-14 mb-10 mb-sm-0 mr-sm-15'>
          <div class='font-weight-bold mb-5'>Missing a Usenet index</div>
          <div class='text-white-50'>
            ameNZB carries far more anime than the keyless indexer, but needs a free API key.
            You can search it directly first to see whether this show is there at all.
          </div>
        </div>
        <a
          class='btn btn-sm bg-primary text-white flex-shrink-0 d-flex align-items-center text-decoration-none'
          href={amenzbSearchUrl}
          target='_blank'
          rel='noreferrer noopener'
        >Search ameNZB</a>
      </div>
    {/if}
    <!-- Nothing was indexed because nothing was ever ripped: the studio's own upload is
         how this one shipped. Placed above the extended-search prompt because it is an
         answer, not another thing to try. YouTube embeds; Bilibili / iQIYI / Tencent /
         Youku open in the system browser — those platforms cannot be played in-app. -->
    {#if officialUpload}
      <div class='extended-cta mb-15 px-15 py-12 rounded-3'>
        <div class='d-flex flex-column flex-sm-row align-items-sm-center'>
          <div class='flex-grow-1 text-white font-size-14 mb-10 mb-sm-0 mr-sm-15'>
            <div class='font-weight-bold mb-5'>Published officially, never released</div>
            <div class='text-white-50'>
              Nothing is indexed for this &mdash; {officialPieceLabel(search?.media)}
              is usually put out on the studio's own {officialUploadIsLinkOut ? 'platform' : 'channel'} rather than ripped.
              {#if officialUploadIsLinkOut}
                AniList links an official {officialUpload.label} page. It opens in your browser &mdash; Shiru can't play it here.
              {:else}
                AniList links an official YouTube video for it.
              {/if}
            </div>
          </div>
          {#if officialUploadIsLinkOut}
            <button
              type='button'
              class='btn btn-sm bg-primary text-white flex-shrink-0 d-flex align-items-center'
              use:click={() => openExternal(officialUpload.url)}
            >
              <ExternalLink size='1.5rem' class='mr-5' />
              Watch on {officialUpload.label}
            </button>
          {:else}
            <button
              type='button'
              class='btn btn-sm bg-primary text-white flex-shrink-0 d-flex align-items-center'
              use:click={() => { playOfficialUpload = !playOfficialUpload }}
            >
              <TvMinimalPlay size='1.5rem' class='mr-5' />
              {playOfficialUpload ? 'Hide video' : 'Watch on YouTube'}
            </button>
          {/if}
        </div>
        {#if playOfficialUpload && officialUpload.id}
          {#await youTubeEmbedOrigin() then youtubeServer}
            <div class='ratio-16-9 position-relative w-full mt-12 rounded-3 overflow-hidden bg-black'>
              <iframe
                class='position-absolute top-0 left-0 w-full h-full border-0'
                title={anilistClient.title(search?.media) || 'Official upload'}
                allow='autoplay; fullscreen'
                allowfullscreen
                referrerpolicy='strict-origin-when-cross-origin'
                use:youTubeFallback
                src={`${youtubeServer}/embed/${officialUpload.id}?autoplay=1&vq=medium`}
              />
            </div>
          {/await}
        {/if}
      </div>
    {/if}
    {#if showExtendedCta}
      <div class='extended-cta d-flex flex-column flex-sm-row align-items-sm-center mb-15 px-15 py-12 rounded-3'>
        <div class='flex-grow-1 text-white font-size-14 mb-10 mb-sm-0 mr-sm-15'>
          <div class='font-weight-bold mb-5'>No results yet</div>
          <div class='text-white-50'>{timedOutHosts.map(hostLabel).join(', ')} did not respond in time. Extended search retries them with a longer wait.</div>
        </div>
        <button
          type='button'
          class='btn btn-sm bg-primary text-white flex-shrink-0 d-flex align-items-center'
          use:click={runExtendedSearch}
          disabled={extendedSearching}
        >
          <Telescope size='1.5rem' class='mr-5 {extendedSearching ? `spinning` : ``}' />
          Extended Search
        </button>
      </div>
    {/if}
    {#await errors then errorResult}
      {#if errorResult?.errorCardOnly && $results?.resolved && !$results?.torrents?.length}
        <div class={showExtendedCta ? 'mt-15' : 'mt-80'}>
          {hideErrors()}
          <ErrorCard promise={Promise.resolve(errorResult)} />
        </div>
      {/if}
    {/await}
    <!-- Phase 1 is on screen and the remaining hosts are still running. Naming them is
         the point: a bare "still searching" reads as a stall, while naming the source
         reads as progress and tells the user whether what they are looking at is the
         whole story yet. Driven entirely by what the cascade reports as pending, so a
         host added or removed later needs no change here. -->
    {#if phasePending.length && !$results?.resolved}
      <div class='phase-banner px-15 py-10 mb-10'>
        <div class='d-flex align-items-center'>
          <div class='spinner-border spinner-border-sm mr-10' role='status' aria-hidden='true'></div>
          <span class='font-size-12 flex-grow-1'>
            Searching&hellip;
          </span>
          <span class='font-size-12 text-white-50 ml-10'>{(phaseElapsed / 1000).toFixed(0)}s</span>
        </div>
        <!-- Indeterminate would say "working"; this says how much of the budget is gone,
             which is what tells the user whether waiting is still worth it. The ladder can
             legitimately take 15s, and a bar that fills in 2s then sits full is a lie. -->
        <div class='phase-track mt-8'>
          <div class='phase-fill' style='width: {Math.min(100, phaseElapsed / LADDER_HOST_TIMEOUT_MS * 100)}%'></div>
        </div>
      </div>
    {/if}
    {#if $results?.torrents?.length && !$results?.resolved && (!best || !Object.values(best)?.length)}
      <TorrentCardSk />
    {/if}
    {#if tab === 'main'}
    <!-- Too few releases at the chosen resolution: every resolution is shown (owner C7),
         ranked with the chosen one first, and the list says so rather than going blank. -->
    {#if resolutionView?.relaxed && $results?.resolved && lookup?.length}
      <div class='relax-note d-flex align-items-center mb-10 px-15 py-10 rounded-3 font-size-13'>
        <MonitorCog size='1.6rem' class='mr-10 flex-shrink-0' />
        <span>
          {resolutionView.matched ? `Only ${resolutionView.matched}` : 'No'} release{resolutionView.matched === 1 ? '' : 's'} at {resolutionView.wanted}p &mdash;
          showing all resolutions, {resolutionView.wanted}p first.
        </span>
      </div>
    {/if}
    {#if privateNote && $results?.resolved}
      <div class='relax-note d-flex align-items-center mb-10 px-15 py-10 rounded-3 font-size-13' title={privateCopies.map((r) => r.name).filter(Boolean).join('\n')}>
        <Lock size='1.6rem' class='mr-10 flex-shrink-0' />
        <span class='text-truncate'>
          {privateNote}{privateCopies[0]?.name ? `: ${privateCopies[0].name}` : ''}{privateCopies.length > 1 ? ` and ${privateCopies.length - 1} more` : ''}. Shiru never downloads from private trackers.
        </span>
      </div>
    {/if}
    <!-- The ladder in its own order (owner C1): recently selected, SeaDex, fansubs, the disc
         pair, rippers, then the comparator's order. The "Best Release" badge sits on the row
         autoplay would take, in its place, never as a separate first card. -->
    {#each filterResults(lookup, searchText) as result}
      <TorrentCard {result} type={displayCardType(result)} countdown={isAutoplayRow(result, best) && autoplayEnabled && $results?.resolved ? countdown : -1} {play} {queue} {openMirrors} {scrapeRow} usenetReady={usenetConfigured} defaultRoute={routeOf(result)} media={search.media} episode={search.episode} />
    {/each}
    {/if}
    {#if queries}
      {#await queries then queries}
        {#each queries as [key, extension] (key)}
          {@const extensionName = `${(extension.name).slice(0, 25)}${extension?.name?.length > 25 ? '...' : ''}`}
          {#await extension.promise}
            {#if tab === 'main'}<TorrentCardSk name={extensionName} icon={extension.icon || 'none'} />{/if}
          {:then resolved}
            {#if !resolved?.errors?.length}
              {addResults(Array.isArray(resolved) ? resolved : (resolved?.results || []), { name: extensionName, icon: extension.icon })}
            {/if}
          {/await}
        {/each}
      {/await}
    {/if}
    {#if !$results?.resolved && tab === 'main'}
      {#each Array.from({ length: $results?.torrents?.length ? Math.max(15 - $results.torrents.length, 0) : 15 }) as _}
        <TorrentCardSk />
      {/each}
    {/if}
    {#if tab === 'main' && lookupUnmeasured?.length && filterResults(lookupUnmeasured, searchText)?.length}
      <div class='fold-bar fold-unmeasured mb-5 bd-highlight h-40 w-full p-5 rounded-3 d-flex align-items-center font-size-14 font-weight-semi-bold overflow-hidden bg-dark'>
        <span class='ml-20 text-left text-truncate'>{lookupUnmeasured.length} Seeders not confirmed &mdash; check manually</span>
      </div>
      <p class='section-note text-muted font-size-12 px-20 mb-10'>
        Releases whose files AutoGrab verified, or that a source proves, but whose seeders no tracker could count. They may still have seeds: check each one before downloading.
      </p>
      {#each filterResults(lookupUnmeasured, searchText) as result}
        <div class='unmeasured-row'>
          <TorrentCard {result} {play} {queue} {openMirrors} {scrapeRow} usenetReady={usenetConfigured} defaultRoute={routeOf(result)} media={search.media} episode={search.episode} />
          <div class='d-flex align-items-center px-20 mb-10 font-size-12 text-muted'>
            <button type='button' class='btn btn-sm mr-10' disabled={scraping || !scrapeableHash(result)} use:click={() => scrapeRow(result)}>Check seeders</button>
            {#if result.seedersCheckedAt}
              <span>Checked {new Date(result.seedersCheckedAt).toLocaleString()}: {result.seeders ?? 0} seeder{Number(result.seeders) === 1 ? '' : 's'}</span>
            {:else}
              <span>Not checked yet</span>
            {/if}
          </div>
        </div>
      {/each}
    {/if}
    {#if tab === 'usenet'}
      {#if !usenetConfigured}
        <!-- One line and the way to the settings (owner 2026-11-02: "route the user to settings"); the setup steps live there. -->
        <div class='section-note d-flex align-items-center text-muted font-size-12 px-20 mb-10'>
          <span class='mr-10'>Usenet isn't set up yet, so these can't be downloaded.</span>
          <button type='button' class='btn btn-sm' use:click={openUsenetSettings}>Set up Usenet</button>
        </div>
      {/if}
      {#each filterResults(lookupUsenet, searchText) as result}
        {#if usenetConfigured}
          <TorrentCard {result} {play} {queue} {openMirrors} {scrapeRow} usenetReady={usenetConfigured} defaultRoute={routeOf(result)} media={search.media} episode={search.episode} />
        {:else}
          <div class='unavailable'><TorrentCard {result} {play} {queue} {openMirrors} {scrapeRow} usenetReady={usenetConfigured} defaultRoute={routeOf(result)} media={search.media} episode={search.episode} /></div>
        {/if}
      {/each}
    {:else if tab === 'foreign'}
      <p class='section-note text-muted font-size-12 px-20 mb-10'>
        {#if queryResults?.results?.length}
          These look like they have no English subtitles. Check the language before downloading.
        {:else}
          No English release was found for this episode. These are in another language or raw.
        {/if}
      </p>
      {#each filterResults(lookupForeign, searchText) as result}
        <TorrentCard {result} reason={{ badge: result.languageLabel || 'Not English' }} {play} {queue} {openMirrors} {scrapeRow} usenetReady={usenetConfigured} defaultRoute={routeOf(result)} media={search.media} episode={search.episode} />
      {/each}
    {:else if tab === 'possible'}
      <p class='section-note text-muted font-size-12 px-20 mb-10'>
        These might not be this episode, and AutoGrab never downloads them. Check before downloading.
      </p>
      {#each filterResults(lookupPossible, searchText) as result}
        <TorrentCard {result} reason={{ badge: possiblyInaccurateBadge(result.rejectReason), why: possiblyInaccurateWhy(result.rejectReason, result.uncertainties) }} {play} {queue} {openMirrors} {scrapeRow} usenetReady={usenetConfigured} defaultRoute={routeOf(result)} media={search.media} episode={search.episode} />
      {/each}
    {:else if tab === 'dead'}
      {#each filterResults(lookupDead, searchText) as result}
        <div class='unavailable'><TorrentCard {result} {play} {queue} {openMirrors} {scrapeRow} usenetReady={usenetConfigured} defaultRoute={routeOf(result)} media={search.media} episode={search.episode} /></div>
      {/each}
    {:else if tab === 'raw'}
      <!-- Every release found for the episode, one line each (owner 2026-11-02: "sparse and fit as many releases on as small
           area as possible"). The row's click and right-click are the card's. -->
      <div class='raw-table' role='table' style='--raw-cols: {rawCols}'>
        <div class='raw-head' role='row'>
          {#each RAW_COLUMNS as col (col.key)}
            <div class='raw-head-cell-wrap' role='columnheader' aria-sort={rawSort.key === col.key ? (rawSort.desc ? 'descending' : 'ascending') : 'none'}>
              <button type='button' class='raw-head-cell' class:num={col.num} class:sorted={rawSort.key === col.key} on:click={() => sortRaw(col.key)}>
                {col.label}{#if rawSort.key === col.key}<svelte:component this={rawSort.desc ? ChevronDown : ChevronUp} size='1.3rem' class='ml-5 flex-shrink-0' />{/if}
              </button>
              <span class='raw-resize' role='separator' aria-orientation='vertical' aria-label='Resize {col.label}' on:pointerdown={(e) => startRawResize(e, col)} on:click|stopPropagation />
            </div>
          {/each}
        </div>
        {#each sortedRaw as result}
          <TorrentCard {result} type='raw' {play} {queue} {openMirrors} {scrapeRow} usenetReady={usenetConfigured} defaultRoute={routeOf(result)} media={search.media} episode={search.episode} />
        {/each}
      </div>
    {/if}
    {#if queries && !errorCardOnly}
      {#await queries then queries}
        {#each queries as [key, extension] (key)}
          {@const extensionName = `${(extension.name).slice(0, 25)}${extension?.name?.length > 25 ? '...' : ''}`}
          {#await extension.promise then resolved}
            {#if resolved?.errors?.length}
              <TorrentCard type='error' result={{ title: cleanErrorMessage(resolved.errors[0].message), source: { name: extensionName, icon: extension.icon } }} media={search.media} episode={search.episode} />
            {/if}
          {:catch error}
            <TorrentCard type='error' result={{ title: cleanErrorMessage(error?.message), source: { name: extensionName, icon: extension.icon } }} media={search.media} episode={search.episode} />
          {/await}
        {/each}
      {/await}
    {/if}
  </div>
</div>

<!-- Third-party mirrors. Deliberately a blocking dialog rather than a row of links: the
     user is about to leave the app for a file host we do not control, and that should be
     a decision, not a stray click. -->
{#if mirrorFor}
  <!-- On <body> (owner 2026-11-01: it scrolled with the list and its text broke at source line ends): the modal's scroller is
       transformed, which pins a fixed layer to it, and it inherits the app's pre-line. Esc closes it. -->
  <div class='mirror-layer' role='dialog' aria-modal='true' aria-label='Mirrors' use:onBody={() => { mirrorFor = null }}>
    <button type='button' class='mirror-scrim' aria-label='Close' on:click={() => { mirrorFor = null }}></button>
    <div class='mirror-box bg-very-dark rounded-3 p-20'>
      <h4 class='font-weight-bold mb-5'>Mirrors</h4>
      <p class='font-size-12 text-white-50 mb-10 text-truncate' title={mirrorFor.title}>{mirrorFor.title}</p>
      <div class='mirror-warn rounded-2 px-15 py-10 mb-15 font-size-13'>
        <div class='font-weight-bold mb-5 d-flex align-items-center'>
          <AlertTriangle size='1.4rem' class='mr-5 flex-shrink-0' />
          These open in your browser
        </div>
        <div class='text-white-50'>
          They are hosted by third parties, not by Shiru. Expect adverts, and be wary of fake download buttons and anything asking you to install software or sign in. Shiru does not check these files and is not responsible for what you download from them.
        </div>
      </div>
      {#if mirrorsLoading}
        <p class='text-white-50 font-size-13'>Looking for mirrors&hellip;</p>
      {:else if !mirrors.length}
        <p class='text-white-50 font-size-13'>No mirrors found for this release.</p>
      {:else}
        <div class='mirror-list'>
          {#each mirrors as m}
            <button type='button' class='mirror-item rounded-2 px-15 py-10' use:click={() => openExternal(m.url)}>
              <span class='font-weight-semi-bold'>{m.label}</span>
              <span class='font-size-11 text-white-50 text-truncate'>{m.url}</span>
            </button>
          {/each}
        </div>
      {/if}
      <div class='d-flex justify-content-end mt-15'>
        <!-- The manual route (owner C12): the release's own listing page, where the user can
             read the description, the file list and the comments, and take a link from there.
             Offered whether or not any mirror was published. -->
        {#if releasePageUrl(mirrorFor)}
          <button type='button' class='btn btn-primary d-flex align-items-center mr-10' use:click={() => openExternal(releasePageUrl(mirrorFor))}>
            <ExternalLink size='1.5rem' class='mr-5' />
            Open release page
          </button>
        {/if}
        <button type='button' class='btn btn-secondary' use:click={() => { mirrorFor = null }}>Close</button>
      </div>
    </div>
  </div>
{/if}

<style>

  .mirror-layer {
    position: fixed;
    inset: 0;
    z-index: 100010;
    white-space: normal;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .mirror-scrim {
    position: absolute;
    inset: 0;
    border: 0;
    padding: 0;
    background: hsla(var(--black-color-hsl), 0.7);
  }
  .mirror-box {
    position: relative;
    width: min(52rem, calc(100vw - 4rem));
    max-height: calc(100vh - 6rem);
    overflow-y: auto;
    border: 0.1rem solid hsla(0, 0%, 100%, 0.12);
    box-shadow: 0 1.2rem 3rem hsla(var(--black-color-hsl), 0.6);
  }
  /* Amber, not red: this is a caution about where the link goes, not an error. */
  .mirror-warn {
    background: hsla(38, 80%, 45%, 0.16);
    border: 0.1rem solid hsla(38, 80%, 55%, 0.42);
  }
  .mirror-list {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  .mirror-item {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.15rem;
    width: 100%;
    text-align: left;
    border: 0.1rem solid hsla(0, 0%, 100%, 0.12);
    background: hsla(0, 0%, 100%, 0.04);
    color: inherit;
    cursor: pointer;
    min-width: 0;
  }
  .mirror-item:hover {
    background: hsla(0, 0%, 100%, 0.1);
  }
  .mirror-item span:last-child {
    max-width: 100%;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .unavailable {
    opacity: 0.6;
  }

  .toolbar-row {
    row-gap: 0.5rem;
  }
  /* Between the left and right controls; a narrow window scrolls the tabs sideways rather than adding a row. */
  .section-tabs {
    gap: 0.4rem;
    flex: 1 1 0;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .section-tabs::-webkit-scrollbar {
    display: none;
  }
  .section-tab {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    width: auto;
    flex-shrink: 0;
    padding: 0 1.4rem;
  }
  /* A plain lighter fill (owner 2026-11-02: no accent underlines, "prefer just plain highlights"). */
  .section-tab.active {
    background: var(--gray-color-light);
    color: #fff;
  }
  .tab-count {
    font-size: 1.15rem;
    opacity: 0.75;
    font-variant-numeric: tabular-nums;
  }

  /* Shared by the header here and each row (TorrentCard type='raw'): source, name, size, date, seeders, completed. */
  .raw-table {
    border: 1px solid hsla(0, 0%, 100%, 0.08);
    border-radius: 0.4rem;
    overflow: hidden;
    font-size: 1.25rem;
  }
  .raw-head {
    display: grid;
    grid-template-columns: var(--raw-cols);
    background: hsla(0, 0%, 100%, 0.06);
    position: sticky;
    top: 0;
    z-index: 2;
  }
  .raw-head-cell-wrap {
    position: relative;
    min-width: 0;
  }
  /* The drag handle on each header's right edge. */
  .raw-resize {
    position: absolute;
    top: 0;
    right: -0.3rem;
    width: 0.6rem;
    height: 100%;
    cursor: col-resize;
    z-index: 1;
  }
  .raw-resize:hover {
    background: hsla(0, 0%, 100%, 0.2);
  }
  .raw-head-cell {
    width: 100%;
    overflow: hidden;
    display: flex;
    align-items: center;
    padding: 0.45rem 0.8rem;
    border: none;
    background: transparent;
    color: var(--dm-muted-color, #aaa);
    font-weight: 700;
    font-size: 1.2rem;
    text-align: left;
    cursor: pointer;
    white-space: nowrap;
  }
  .raw-head-cell.num {
    justify-content: flex-end;
  }
  .raw-head-cell.sorted,
  .raw-head-cell:hover {
    color: #fff;
  }

  .section-note {
    white-space: normal;
  }

  /* Sits on the card itself, not in the fold header: the header scrolls away, and a row
     that has left its section behind must still say what language it is. */
  /* Deliberately quiet: this is a progress note above a list the user is already
     reading, not an alert. It must not compete with the rows underneath it. */
  .phase-track {
    height: 0.3rem;
    border-radius: 0.15rem;
    background: hsla(0, 0%, 100%, 0.08);
    overflow: hidden;
  }
  .phase-fill {
    height: 100%;
    background: hsla(210, 80%, 60%, 0.8);
    transition: width 0.25s linear;
  }

    .phase-banner {
    border-radius: 0.6rem;
    background: hsla(0, 0%, 100%, 0.05);
    border: 1px solid hsla(0, 0%, 100%, 0.08);
    color: var(--dm-heavy-color, #cfcfcf);
  }


  /* Amber, not red: an incomplete list is a caveat, not a failure — the results shown
     are still valid. Red would read as "this search broke". */
  .timeout-notice {
    background: hsla(38, 80%, 45%, 0.16);
    border: 1px solid hsla(38, 80%, 55%, 0.42);
    color: #fff;
  }

  .extended-cta {
    background: hsla(210, 70%, 45%, 0.18);
    border: 1px solid hsla(210, 70%, 60%, 0.4);
  }

  /* Information, not a warning: the list is complete, just wider than asked. */
  .relax-note {
    background: hsla(0, 0%, 100%, 0.05);
    border: 1px solid hsla(0, 0%, 100%, 0.14);
    color: hsla(0, 0%, 100%, 0.8);
  }

  .controls {
    box-shadow: 0 1rem 1rem var(--dark-color-dim);
  }
  .title {
    display: inline-block;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 100%;
    text-shadow: 2px 2px 4px hsla(var(--black-color-hsl), 1);
  }
  .mt-80 {
    margin-top: 8rem;
  }
  .px-25 {
    padding-left: 2.5rem;
    padding-right: 2rem;
  }
  :global(.pulsing) {
    animation: pulse 1.2s ease-in-out infinite;
  }
  @keyframes pulse {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.4; }
  }
  :global(.spinning) {
    animation: spin 1s linear infinite;
  }
  @keyframes spin {
    from {
      transform: rotate(0deg);
    }
    to {
      transform: rotate(360deg);
    }
  }
</style>