/**
 * @typedef {Object} GrabTarget
 * @property {number} anilistId
 * @property {number} [idMal]
 * @property {string[]} titles
 * @property {string[]} searchQueries
 * @property {number} progress
 * @property {number} nextEpisode
 * @property {number} latestAired
 * @property {number} behind
 * @property {string} [preferredGroup]
 * @property {boolean} enabled
 * @property {string} [resolution]
 * @property {string} [cover]
 * @property {string} [displayTitle]
 * @property {number} [mappedEpisode]
 * @property {number|string} [kitsuId] Kitsu id from ani.zip - addresses Torrentio.
 * @property {string} [imdbId] IMDb id from ani.zip - Torrentio fallback.
 * @property {number} [absoluteEpisode]
 * @property {number} [absoluteEpisodePrior]
 * @property {number} [chainEpisodes] AniList's serial chain count before the entry, where known whole
 * @property {number} [tvSlotEpisode] Parent-series episode a SPECIAL/OVA synonym names
 *   (`Episode 14`). Search/resolve only — never an installment index.
 * @property {number} [seasonHint]
 * @property {number} [extrasParentSeasonHint] Verified season of a one-entry OVA/ONA/SPECIAL's
 *   immediate AniList parent. Used only to reject an explicitly different-season extras pack;
 *   absent when parent metadata cannot establish the association.
 * @property {'seasonal' | 'absolute' | 'offset'} [episodeNumbering]
 * @property {number} [episodeOffset]
 * @property {number} [anidbAid]
 * @property {number} [anidbEid]
 * @property {number} [extrasParentAnidbAid] the AniDB id of an OVA/ONA/SPECIAL's one AniList parent, where ani.zip maps the
 *   extra to no AniDB work of its own (`extrasParentAnidbAid`): AnimeTosho files its releases under the parent
 * @property {number} [year] Release year (AniList `seasonYear`/`startDate.year`), the
 *   premiere year the target's identity is read against.
 * @property {number} [duration] AniList episode runtime in minutes. Scales download-size
 *   bands (calibrated for ~24 min TV) so movies/OVAs are not all judged as "huge".
 * @property {string} [format] AniList format (`TV`, `MOVIE`, …). Used with `duration` for
 *   size-band fallbacks when runtime is missing.
 * @property {'autograb' | 'modal'} [groupScope] Which stored group preference applies —
 *   `perShow.autoGrabGroup` for unattended runs, `perShow.preferredGroup` for the modal.
 *   Stated rather than inferred because `acceptCandidate` and `groupLadder` serve both.
 *   Unset reads as `modal`, the non-destructive default.
 * @property {boolean} [airing] AniList says the show is running, or finished inside the
 *   grace window. Gates the trusted-uploader requirement for *automatic* AutoGrab of a
 *   live show. Unset reads as "not classified" and keeps the strict rule.
 * @property {number} [airedAt] Local ms at which this episode aired in Japan, from AniList's
 *   schedule. The clock the group ladder escalates against. Absent whenever AniList has no
 *   schedule node for the episode, which the ladder must read as "no timing" — see
 *   `groupLadderAt`.
 * @property {string} [episodeAirDate] ISO instant this episode aired, from ani.zip (the earlier
 *   of its JST date and its UTC time), moved earlier by a stream's lead of up to a week over the
 *   broadcast (AniList's premiere before key 1's ani.zip date). A release published clearly
 *   before it cannot be it.
 * @property {string} [followingAirDate] ISO instant the episode after this one first aired (ani.zip).
 *   A bare number stated in the days right after it aired, following a long gap, may name it.
 * @property {string} [startAirDate] ISO instant the entry premiered (AniList `startDate`, JST
 *   midnight). A release published clearly before it cannot be this entry.
 * @property {{ season: number | null, episode: number | null, sameNumberKey: number | null, sameNumberSeason?: number | null, sameNumberAirDate: string | null, shift: 'special' | 'merge' | 'beyond' | 'counted' | 'drift' }} [sceneNumbering]
 *   TVDB's numbering of this episode when it runs behind AniList's (`sceneNumberingFromMappings`).
 * @property {{ version: string, slot: number, known: number[] }} [parentSpecialSlot] TVDB's season-0 place of the extra's key in its
 *   parent's specials, and the season-0 numbers TVDB gives the parent's specials (`parentSpecialSlot`)
 * @property {{ own: string[], other: string[] }} [episodeTitles] Folded ani.zip episode titles
 *   (`episodeTitleKeys`): this episode's, and the distinctive ones of the episodes around it and
 *   of the specials. A line spelling another one names that episode, whatever number it states.
 * @property {{ numbers: number[], until: string, later?: number[], earlier?: number[] }} [weeklyRelease] The numbers a weekly release of this episode may
 *   state (no other key carries them by any count; `later`: only keys airing after it do; `earlier`: its own number only keys aired a month before count to) and the instant its window closes
 *   (`weeklyReleaseFacts`): a release published by then proves itself by its airing (`weeklyAiringDoubt`).
 * @property {boolean} [userInitiated] True for context-menu / Grab next / library download
 *   actions the user asked for by hand. Those may take untrusted releases (finished
 *   catalogues rarely have trusted badges), but still honour `autoGrabSize`. Automatic
 *   polls leave this unset: they follow the Untrusted Downloads setting, finished shows included.
 * @property {string[]} [nativeTitles] The show's name in its original script. Match-only —
 *   queries stay latin, since Nyaa indexes the latin line, but rows that arrive named only
 *   in CJK are still this show and have nothing else to match on.
 * @property {Array<{ id?: number, relationType?: string, format?: string, episodes?: number, year?: number, titles: string[] }>} [relatedTitles]
 *   Direct AniList anime relations with literal titles. They are optional evidence used to
 *   refuse a release that names only a separately catalogued sibling; absent relation titles
 *   never become a guessed franchise veto.
 * @property {Array<{ id?: number, relationType?: string, format?: string, episodes?: number, year?: number, titles: string[] }>} [sequelChain]
 *   The serial sequels of a direct serial sequel (not direct relations themselves): only a weekly line posted in their
 *   weeks is read as theirs (`sequelWeekOwner`).
 * @property {string[]} [rawSearchTitles]
 *   The catalog's literal titles (AniList romaji, English, userPreferred, synonyms and ani.zip's
 *   latin titles), as the benchmark probe builds them. The verifier reads them where the expanded
 *   `titles` (which hold generated spellings such as `<head> Season N`) cannot decide.
 * @property {{ rawSearchTitles: string[], title?: string, english?: string }} [oversizeIdentity]
 *   The same literal titles with the primary romaji and English (`oversizeIdentityFromMedia`),
 *   for the oversized tier's identity gate.
 * @property {Array<{ key: string, id: number, episodes: number | null, year: number | null, format: string | null, spellings: string[], reach?: number | null, chain?: number[], main?: true, later?: true, native?: string | null }>} [aliasOwners]
 *   The other works of the list the queue was built from that answer to this entry's names
 *   (`aliasOwnersFor` over `listAliasOwnershipIndex`), for the verifier's ownership check. A
 *   serial owner also carries how far its numbering runs into its own sequels (`reach`, null
 *   when unknown) and those sequels' ids (`chain`).
 * @property {boolean} [mediaIsAdult]
 * @property {string[]} [mediaGenres]
 * @property {string} [listStatus]
 * @property {boolean} [allowPackFallback]
 */

/**
 * @typedef {'wrong_group'|'blacklisted_group'|'not_trusted'|'remake'|'wrong_resolution'|'wrong_episode'|'wrong_season'|'wrong_sibling'|'duplicate'|'disabled'|'quiet_hours'|'no_result'|'no_match'|'no_seeders'|'over_size_band'|'raw_disc'|'dead_swarm'|'parse_failed'|'already_local'|'enqueue_failed'|'delivery_unverified'|'delivery_unproven'|'size_band_held'|'size_band_held_unchecked'|'size_band_exhausted'|'adult_blocked'|'missing_anidb_eid'|'foreign_only'|'private_tracker_only'|'nyaa_unavailable'|'waiting_to_continue'|'waiting_for_server'|'no_disk_space'|'server_refused'|'server_pass_refused'} SkipReason
 */

/**
 * @typedef {Object} GrabEvent
 * @property {number} [anilistId]
 * @property {number} [episode]
 * @property {'matched'|'queued'|'downloading'|'ready'|'skipped'|'failed'|'candidate'|'queued_nzb'} status
 * @property {SkipReason} [reason]
 * @property {string} [group]
 * @property {string} [hash]
 * @property {string} [title]
 * @property {string} [link]
 * @property {string} [displayTitle]
 * @property {string} [cover]
 * @property {number} updatedAt
 * @property {number} [deadRetries] picks abandoned for this episode after the swarm moved no bytes
 * @property {{ client: string, id: string, post: string, ended?: 'done' } | null} [nzbJob] the Usenet download program's job for the
 *   post handed to it (nzbJobRetry.js)
 * @property {string | null} [usenetJob] the built-in Usenet download that runs for the episode (usenetJobs.js): no torrent, so no `hash`
 * @property {boolean} [byHand] with `nzbJob`: the viewer handed the post over themselves
 * @property {string[]} [nzbFailed] posts (`nzb:<site>:<id>`) the download program failed on for this episode: never handed over again
 * @property {Record<string, { at: number, times: number }>} [nzbAside] posts their Usenet site did not give for this episode: left out for some hours (nzbJobRetry.js)
 * @property {number} [airedAt] the episode's AniList airing time, as the sweep that wrote the row knew it
 * @property {number} [firstAttemptAt] when this episode's row was first written (the ledger keeps it)
 * @property {Array<import('./privateAvailability.js').PrivatelyAvailable>} [privatelyAvailable] releases refused as
 *   private-tracker-only (never downloaded): name, hash, size, episodes, tracker HOSTS only (never an announce URL).
 * @property {{ message?: string, cause?: string, hash?: string, error?: string, waitingFor?: string, heldUntil?: number }} [detail]
 *   `waitingFor` / `heldUntil` accompany a `wrong_group` hold: which groups may be taken now,
 *   and when the hold becomes a pending decision (24h after airing, or the next ladder step if later).
 */

/**
 * @typedef {Object} NyaaItem
 * @property {string} title
 * @property {string} link
 * @property {string} guid
 * @property {string} pubDate
 * @property {number} seeders
 * @property {number | null} [downloads] the listing's completed count (Nyaa RSS); null when unknown
 * @property {boolean} trusted
 * @property {boolean} remake
 * @property {string} infoHash
 * @property {string} [size]
 * @property {boolean} [sizeIsPerFile] `size` measures the one episode file inside the
 *   torrent rather than the whole torrent. Torrentio resolves a specific episode and reports
 *   that file's bytes, so dividing it by the pack's episode span counts the division twice.
 * @property {number} [fileIdx] Zero-based provider file index selected by an ID-addressed
 *   provider. It is delivery guidance only; it is never treated as a raw torrent-manifest
 *   index without the matching literal `fileIdxPath`.
 * @property {string} [fileIdxPath] Literal inner torrent path emitted alongside `fileIdx`.
 *   The client may use a hint only when this identifies exactly one manifest video file.
 * @property {'torrentio'} [fileIdxSource] Provider contract that supplied `fileIdx`.
 * @property {Array<{ index: number, path: string }>} [fileIdxConflict] Distinct provider
 *   file claims observed for the same hash. A conflicted row intentionally has no usable
 *   `fileIdx`.
 * @property {'torrent' | 'nzb'} [kind]
 * @property {string} [nzbUrl]
 * @property {string} [toshoUrl] AnimeTosho listing page — carries third-party mirror links
 * @property {string} [nyaaUrl] Nyaa / sukebei listing page of the same swarm, from an index
 *   that mirrors it (SeaDex, TsukiHime). Names a direct `.torrent` endpoint for metadata.
 * @property {string} [sourceNyaaUrl] NZB only: the nyaa / sukebei listing whose files the NZB
 *   posts (Anime Tosho, TsukiHime). Read only by AutoGrab's deletion check, never as identity.
 * @property {boolean} [seadex]
 * @property {boolean} [seadexBest]
 * @property {number} [sourceAnilistId] AniList ID used by an ID-addressed source such as SeaDex.
 * @property {string} [host]
 * @property {string} [category] Nyaa's own category id for the row (`1_2` English-translated,
 *   `1_3` non-English, `1_4` raw), where the feed states it — independent of the search scope
 *   that found the row.
 * @property {boolean} [fallbackLanguage] non-English / RAW row, picked only after English fails
 * @property {string} [languageLabel] badge text for a `fallbackLanguage` row
 * @property {boolean} [languageStated] the `fallbackLanguage` tag rests on the row's own
 *   classification (a non-`1_2` Nyaa category, a language named in the title), not on the search scope that found it
 * @property {string} [releaseGroup]
 * @property {string} [videoResolution] stated by the indexer, where it knows
 * @property {boolean} [isBatch] indexer's own batch flag; says *that* it spans episodes, never which
 * @property {number} [anidbEid]
 * @property {number} [anidbAid]
 * @property {number} [anidbEpisodeNumber] AniDB absolute numbering; null on batches
 * @property {boolean} [episodeAddressed] the index tied this row to the wanted episode, so
 *   the resolver may tolerate numbering drift on it. Set per row, never per host — the same
 *   host serves episode-filtered, series-wide and free-text results.
 * @property {Array<{ label: string, url: string }>} [mirrors]
 */

/**
 * @typedef {Object} ParsedRelease
 * @property {string} animeTitle
 * @property {string|number} episodeNumber
 * @property {string} releaseGroup
 * @property {string} videoResolution
 * @property {string} releaseVersion
 * @property {string|number} animeSeason
 * @property {string} animeYear
 * @property {any} raw
 */

export {}
