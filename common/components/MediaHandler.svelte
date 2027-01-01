<script context='module'>
  import { writable } from 'simple-store-svelte'
  import { agedAnswers } from '@/modules/notFinal.js'
  import AnimeResolver from '@/modules/anime/animeresolver.js'
  import { setHash, getHash, getLastBatchHash, getId, dropRefutedPlayGuess, provenFileAtPath, forgetFile } from '@/modules/anime/animehash.js'
  import { videoRx, matchPhrase, isValidNumber } from '@/modules/util.js'
  import { tick } from 'svelte'
  import { toast } from 'svelte-sonner'
  import { plainFileError } from '@/modules/plainWords.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { files as _files } from '@/modules/navigation.js'
  import { mediaCache } from '@/modules/cache.js'
  import { settings } from '@/modules/settings.js'
  import { getAniMappings, hasZeroEpisode } from '@/modules/anime/anime.js'
  import { episodeTitle } from '@/modules/anime/episodeTitle.js'
  import { loadTvmazeEpisodeTitles } from '@/modules/anime/tvmazeTitles.js'
  import { withTvmazeTitles } from '@/modules/anime/tvmazeEpisodes.js'
  import { malEpisode } from '@/modules/episodes.js'
  import { servedPlaybackFile, applyServedPlaybackProof } from '@/modules/torrentDelivery.js'
  import { filmFiles, filmTitles, isFilm } from '@/modules/anime/filmFile.js'
  import { wantedEpisodeFileIndexes } from '@/modules/anime/episodeFromName.js'
  import { pickPlaybackFile, openFileOf, missingEpisodeNotice } from '@/modules/playbackPick.js'
  import { rangeWithinShow } from '@/modules/anime/guessedRange.js'
  import { applyAskedMediaFallback } from '@/modules/anime/askedMediaFallback.js'
  import { libraryMatch, playerMedia } from '@/modules/library/playerMatch.js'
  import { withFolderSeason, seasonFolderNumbers } from '@/modules/library/folderSeason.js'
  import { libraryDiskMap, givenBackAt } from '@/modules/library/diskMap.js'
  import { lobbyFileOf } from '@/modules/w2g/ephemeralDownloads.js'
  import { heldSpan, isUnplacedSpecial, ownEpisode, playedEpisode } from '@/modules/player/playedFile.js'
  import { TORRENT } from '@/modules/bridge.js'
  import Debug from 'debug'
  const debug = Debug('ui:mediahandler')

  const TYPE_EXCLUSIONS = ['ED', 'ENDING', 'NCED', 'NCOP', 'OP', 'OPENING', 'PREVIEW', 'PV', 'TRAILER']

  /**
   * This works pretty well now but isn't the most well designed, primarily this could be improved to decrease load times and the number of anilist queries by storing verified media mapped to their torrent.
   *
   * TODO: rewrite the MediaHandler, put less focus on "nowPlaying" and separately store verified (resolved) media.
   */
  export const nowPlaying = writable({})

  export const files = writable([])

  const processed = writable([])
  const processedFiles = writable([])

  const noop = () => {}

  let playFile

  function updateCurrent (current) {
    handleCurrent(current)
    processed.set(processed.value)
    processedFiles.set(processedFiles.value)
  }

  function handleCurrent ({ detail }) {
    const nextMedia = detail?.media
    if (detail && detail.fileHash !== filmOpen) filmOpen = ''
    debug('Handling current media:', JSON.stringify(nextMedia?.parseObject))
    // A file the server proved has no parse of its name, and is what it was proved to be.
    if (nextMedia?.parseObject || nextMedia?.seasonalRuntimeVerified) handleMedia(nextMedia)
  }

  export function findInCurrent (obj, { ignoreAutofile = false } = {}) {
    if (!ignoreAutofile && !settings.value.rssAutofile) return false
    const oldNowPlaying = nowPlaying.value
    if ((oldNowPlaying.media?.id === obj.media?.id && oldNowPlaying.episode === obj.episode)) return false
    const fileList = sortFiles(processedFiles?.value?.length >= 1 ? processedFiles.value : files.value, oldNowPlaying)
    const targetFile = openFileOf(fileList, obj.media, obj.episode, oldNowPlaying.episode)
    if (!targetFile) {
      const resolvedHash = getHash(obj.media?.id, { episode: obj.episode, client: true, batchGuess: true }, false, true) || getLastBatchHash(obj.media?.id, obj.episode)
      if (resolvedHash) { // We have a cached and active hash with the requested media and episode, its predicted we should use this.
          //add(resolvedHash, { media: obj.media, episode: obj.episode }, resolvedHash)
          window.dispatchEvent(new CustomEvent('add', { detail: { resolvedHash, search: { media: obj.media, episode: obj.episode } } })) // TODO: Circular Dependency (torrent.js)
          return true
      }
      return false
    }
    if (oldNowPlaying?.media?.id !== obj?.media?.id) {
      handleMedia(obj, { media: obj.media, episode: obj.episode })
      handleFiles(fileList, targetFile).catch(e => {
            toast.error('Could not open the file', {
                description: plainFileError(e?.message || String(e)),
                raw: e,
                duration: 30000
            })
          debug(e)
        }) // targetFile is defined to force the targetFile media to load instead of the lowestUnwatched, lowestPlanning, or lowestCurrent
    } else {
      playFile(targetFile)
    }
    return true
  }

  // Whether a show has an episode 0: kept half an hour when it has one, not kept when it has none or the lookup failed (the
  // two cannot be told apart, and both stood for the session: notFinal.js). The lookup reads the stored ani.zip answer, so
  // asking again costs no request while that is fresh.
  const zeroEpisodes = agedAnswers({ maxAgeMs: 30 * 60_000 })
  export async function checkForZero(media) {
    return zeroEpisodes.get(`${media?.id}`, () => hasZeroEpisode(media))
  }

  /**
   * Dynamically detects the number of episodes combined into a single video file.
   * This is useful for series like "I'm Living With a Otaku NEET Kunoichi?!", where two or more episodes are merged into one file.
   *
   * An episode range is displayed visually in the player, but for auto-completion, the highest episode number is used when the full video file is watched.
   * @param {Object} current - The currently playing video file.
   * @param {number} duration - The duration of the video in seconds.
   */
  async function handleRanged({ detail: { current, duration } }) {
      // Not for a file the server proved: what it holds is known (a joined file states its span, joinedFile.js). Guessed from its
      // length, episode 7 in a file five episodes long came out as "Episode 31 ~ 35".
      const startNowPlaying = nowPlaying.value
      // What is shown can still be the file before this one, while this one's title is looked up.
      const own = current?.media
      if ((own?.media?.id && own.media.id !== startNowPlaying?.media?.id) || (Number.isFinite(own?.episode) && own.episode !== startNowPlaying?.episode)) return
      if (duration && (duration > 120) && startNowPlaying?.episode && startNowPlaying?.media?.duration && !startNowPlaying?.episodeRange && !current?.media?.seasonalRuntimeVerified) {
          // We need check the mappings to verify that the episode isn't actually an ultra-long premiere episode like "Oshi No Ko", Anilist doesn't differentiate these so we need to manually check.
          const mappings = (!startNowPlaying.media.episodes || startNowPlaying.media.episodes <= 100) && (await getAniMappings(startNowPlaying.media.id) || {})?.episodes
          if (nowPlaying.value !== startNowPlaying) return
          const episode = mappings && (mappings[nowPlaying.value.episode] || Object.values(mappings)?.find(episode => ((episode.episode || episode.episodeNumber) && Number((episode.episode || episode.episodeNumber))) === Number(nowPlaying.value.episode) && episode.length > 1))
          debug(`Duration of the current media has changed, checking for multiple episodes in the video file for: ${JSON.stringify(nowPlaying.value.parseObject)}`)
          const mediaDuration = (episode?.length && episode.length * 60) || (nowPlaying.value.media.duration * 60)
          if (duration > (mediaDuration + 360)) { // Add 6 minutes (360 second) buffer
              const episodeMultiplier = Math.round(duration / mediaDuration) // Round to nearest whole number
              const startingEpisode = (nowPlaying.value.episode * episodeMultiplier) - (episodeMultiplier - 1)
              const finalEpisode = nowPlaying.value.episode * episodeMultiplier
              if (!rangeWithinShow(episodeMultiplier, finalEpisode, nowPlaying.value.media?.episodes)) {
                  debug(`Rejected episode range for: ${JSON.stringify(nowPlaying.value.parseObject)} - multiplier ${episodeMultiplier}, final episode ${finalEpisode} exceeds known bounds (total: ${nowPlaying.value.media?.episodes}). Likely a bogus duration reading.`)
                  return
              }
              if (startingEpisode !== finalEpisode) {
                  debug(`Multiple episodes have been detected in the video file for: ${JSON.stringify(nowPlaying.value.parseObject)}`)
                  current.media.episodeRange = {
                      first: startingEpisode,
                      last: finalEpisode
                  }
                  await handleMedia({
                      media: nowPlaying.value.media,
                      episode: nowPlaying.value.episode,
                      episodeRange: current.media.episodeRange,
                      parseObject: nowPlaying.value.parseObject,
                      failed: nowPlaying.value.failed,
                  })
                  setTimeout(() =>{
                      setHash(current.infoHash, {
                          fileHash: current.fileHash,
                          mediaId: current.media.media.id,
                          episodeRange: current.media.episodeRange,
                          episode: current.media.episode || current.media.parseObject.episode_number,
                          season: current.media.season || current.media.parseObject.anime_season,
                          parseObject: current.media.parseObject,
                          failed: current.media.failed || current.media.parseObject.failed
                      })
                  })
              }
          }
      }
  }

  /** What `handleMedia` last set as playing: any other value was set by a play on its way to the player. */
  let shownPlaying = null
  let handleMediaSeq = 0
  async function handleMedia (opts, newPlaying, seq = ++handleMediaSeq) {
    if (opts?.media || opts?.episode || opts?.parseObject) {
      const { media, episode, parseObject } = opts
      const span = heldSpan(opts)
      const episodeRange = opts.episodeRange ?? span ?? undefined
      const zeroEpisode = media && await checkForZero(media)
      if (seq !== handleMediaSeq) return
      const ep = playedEpisode({ episode, parseObject }, zeroEpisode)
      // The episode's title (`episodeTitle`, the one every surface shows): ani.zip's row, TVmaze's, AniList's
      // streaming episodes, then MyAnimeList's row (asked only when none has an English title; at most 3 s).
      let rows = null
      if (!newPlaying && media?.id && ep != null) {
        const mappings = await getAniMappings(media.id)
        if (seq !== handleMediaSeq) return
        const tvmaze = mappings ? await loadTvmazeEpisodeTitles(media.id, mappings) : null
        if (seq !== handleMediaSeq) return
        const episodes = withTvmazeTitles((mappings || {})?.episodes, tvmaze)
        // A first key titled `Episode 0` is the player's episode 0: its episode N is the key after N.
        // ani.zip sends `en`, `ja` and `x-jat`, never `jp` (owner 11-04: read the keys ani.zip sends), as hasZeroEpisode does.
        rows = episodes && /episode\s*0/i.test(episodes[1]?.title?.en || episodes[1]?.title?.['x-jat'])
          ? Object.fromEntries(Object.entries(episodes).filter(([key]) => key !== '1').map(([key, row]) => [/^\d+$/.test(key) ? String(Number(key) - 1) : key, row]))
          : episodes
      }
      const titleSources = { row: rows?.[ep], media, episode: ep }
      let foundEpisodeTitle = media && ep != null ? episodeTitle(titleSources, ['en']) : null
      if (!foundEpisodeTitle && media && ep != null) {
        const mal = !newPlaying && media.idMal && ep > 0 ? await malEpisode(media.idMal, ep) : null
        if (seq !== handleMediaSeq) return
        foundEpisodeTitle = episodeTitle({ ...titleSources, mal })
      }
      if (!foundEpisodeTitle) foundEpisodeTitle = (media?.format === 'MOVIE' && (media?.episodes ?? 0) <= 1) ? 'The Movie' : ''
      const details = {
        title: anilistClient.title(media) || parseObject?.anime_title || parseObject?.file_name,
        zeroEpisode,
        episode: ep,
        episodeRange,
        episodeTitle: foundEpisodeTitle && media?.episodes === 1 && (foundEpisodeTitle.match(/ web|web |movie/i) || foundEpisodeTitle.toLowerCase() === 'web') ? 'The Movie' : foundEpisodeTitle,
        thumbnail: media?.coverImage?.extraLarge
      }

      nowPlaying.set({
          ...(newPlaying ? newPlaying : {}),
          media,
          parseObject,
          failed: opts.failed || parseObject?.failed,
          ...details,
          // A file known to hold several catalogue episodes: "next" goes past all of them (joinedFile.js `lastEpisodePlaying`).
          ...(span ? { joinedFile: true } : {})
      })
      shownPlaying = nowPlaying.value
      if (!newPlaying) setMediaSession(nowPlaying.value)
      debug(`Now playing as been set to: ${JSON.stringify(details)}`)
    } else {
      nowPlaying.set({ failed: true }) // If the file exists, we should always play it.
      shownPlaying = nowPlaying.value
    }
  }

  /**
   * The answer that was given for this name. `file_name` can be shorter than the name (its ending is gone), so a name that only holds it
   * counts too, the longest first: "Show - 10" also holds "Show - 1".
   * @template T @param {T[]} answers @param {string} name @param {(answer: T) => string | undefined} nameOf @returns {T | undefined}
   */
  function answerForName (answers, name, nameOf) {
    let best
    for (const answer of answers || []) {
      const own = nameOf(answer)
      if (own && name.includes(own) && !(own.length <= (nameOf(best)?.length || 0))) best = answer
    }
    return best
  }

  // find the best media in batch to play
  // currently in progress or unwatched
  // tv, movie, ona, ova, special
  async function findPreferredPlaybackMedia (files, targetFile) {
    const videoFiles = targetFile ? (files.filter(file => file.media?.media?.id === targetFile?.media?.media?.id) || files) : files // force the requested target files to load.

    // force play the target file if we are specifically requesting it, but do need to validate it still exists.
    if (targetFile) {
        for (const { media } of videoFiles) {
            if ((media?.media?.id === targetFile?.media?.media?.id) && (media?.episode === targetFile?.media?.episode) && (!targetFile?.media?.season || (media?.season === targetFile?.media?.season))) return { media: (mediaCache.value[media?.media?.id] || media?.media), episode: media?.episode, season: media?.season }
        }
    }

    // watching
    for (const { media } of videoFiles) {
      const cachedMedia = mediaCache.value[media?.media?.id] || media?.media
      const zeroEpisode = await checkForZero(cachedMedia)
      if (cachedMedia?.mediaListEntry?.status === 'CURRENT') return { media: cachedMedia, episode: (cachedMedia.mediaListEntry.progress || 0) + (!zeroEpisode ? 1 : 0), season: media?.season }
    }

    // rewatching
    for (const { media } of videoFiles) {
      const cachedMedia = mediaCache.value[media?.media?.id] || media?.media
      const zeroEpisode = await checkForZero(cachedMedia)
      if (cachedMedia?.mediaListEntry?.status === 'REPEATING') return { media: cachedMedia, episode: (cachedMedia.mediaListEntry.progress || 0) + (!zeroEpisode ? 1 : 0), season: media?.season }
    }

    // paused
    for (const { media } of videoFiles) {
      const cachedMedia = mediaCache.value[media?.media?.id] || media?.media
      const zeroEpisode = await checkForZero(cachedMedia)
      if (cachedMedia?.mediaListEntry?.status === 'PAUSED') return { media: cachedMedia, episode: (cachedMedia.mediaListEntry.progress || 0) + (!zeroEpisode ? 1 : 0), season: media?.season }
    }

    // dropped
    for (const { media } of videoFiles) {
      const cachedMedia = mediaCache.value[media?.media?.id] || media?.media
      const zeroEpisode = await checkForZero(cachedMedia)
      if (cachedMedia?.mediaListEntry?.status === 'DROPPED') return { media: cachedMedia, episode: (cachedMedia.mediaListEntry.progress || 0) + (!zeroEpisode ? 1 : 0), season: media?.season }
    }

    // planning
    let lowestPlanning
    for (const { media } of videoFiles) {
      const cachedMedia = mediaCache.value[media?.media?.id] || media?.media
      if (cachedMedia?.mediaListEntry?.status === 'PLANNING' && (!lowestPlanning || (((Number(ownEpisode(lowestPlanning)) >= Number(ownEpisode(media))) || (media?.episode && !lowestPlanning.episode)) && Number(lowestPlanning.season) >= Number(media?.season)))) lowestPlanning = { media: cachedMedia, episode: media?.episode, season: media?.season }
    }
    if (lowestPlanning) return lowestPlanning

    // unwatched
    let lowestUnwatched
    for (const { media } of videoFiles) {
      const cachedMedia = mediaCache.value[media?.media?.id] || media?.media
      if (!cachedMedia || cachedMedia.mediaListEntry) continue
      const ep = media?.episode != null ? Number(ownEpisode(media)) : Infinity
      const season = media?.season != null ? Number(media.season) : Infinity
      if (!lowestUnwatched) lowestUnwatched = { media: cachedMedia, episode: ep, season }
      else if (cachedMedia.id < lowestUnwatched.media?.id || (cachedMedia.id === lowestUnwatched.media?.id && (season < (lowestUnwatched.season != null ? Number(lowestUnwatched.season) : Infinity) || (season === (lowestUnwatched.season != null ? Number(lowestUnwatched.season) : Infinity) && ep < (lowestUnwatched.episode != null ? Number(lowestUnwatched.episode) : Infinity))))) lowestUnwatched = { media: cachedMedia, episode: ep, season }
    }
    if (lowestUnwatched) return lowestUnwatched

    // highest occurrence if all else fails - unlikely
    const max = highestOccurrence(videoFiles, file => file.media?.media?.id)?.media
    if (max?.media) {
      const zeroEpisode = await checkForZero(max?.media)
      return { media: max.media, episode: ((mediaCache.value[max.media?.id] || max.media).mediaListEntry?.progress + (!zeroEpisode ? 1 : 0) || (!zeroEpisode ? 1 : 0)) }
    }
  }

  function fileListToDebug (files) {
    return files?.map(({ name, media }) => `\n${name} ${media?.parseObject?.anime_title} ${media?.parseObject?.anime_season}:${media?.parseObject?.episode_number} ${media?.media?.id}:${media?.media?.title?.userPreferred} ${media?.season}:${media?.episode}`).join('')
  }

  /**
   * Attempts to fix any weird edge-cases with bad release groups (Judas).
   * The fact that this is even needed is extremely disappointing.
   *
   * @param videoFiles - The video files to be corrected.
   * @return The corrected video files.
   */
  function cleanFiles(videoFiles) {
    // Kiss X Sis fix, release group specified OVA and TV without the TV tag, making this unresolvable unless we correct.
    if (videoFiles.some(file => matchPhrase(AnimeResolver.cleanFileName(file.name), ['Kiss X Sis OVA', 'KissXSis OVA', 'Kiss×Sis OVA'], 0.3, false))
        && videoFiles.some(file => !matchPhrase(AnimeResolver.cleanFileName(file.name), ['Kiss X Sis OVA', 'KissXSis OVA', 'Kiss×Sis OVA'], 0.3, false) && matchPhrase(AnimeResolver.cleanFileName(file.name), ['Kiss X Sis', 'KissXSis', 'Kiss×Sis'], 0.3, false))) {
        videoFiles.forEach(file => {
            if (matchPhrase(AnimeResolver.cleanFileName(file.name), ['Kiss X Sis OVA', 'KissXSis OVA', 'Kiss×Sis OVA'], 0.3, false)) {
                file.name = file.name.replace(/Kiss[ ×]?X[ ×]?Sis[ ]?OVA/i, 'Kiss×Sis')
            } else if (matchPhrase(AnimeResolver.cleanFileName(file.name), ['Kiss X Sis', 'KissXSis', 'Kiss×Sis'], 0.3, false)) {
                file.name = file.name.replace(/Kiss[ ×]?X[ ×]?Sis(?!.*OVA)/i, 'Kiss×Sis (TV)')
            }
        })
        debug(`Detected Kiss×Sis, found OVA defined but additional files are missing it! Files have been corrected to remove OVA and specify TV.`, fileListToDebug(videoFiles))
    }
    return videoFiles
  }

  /**
   * What the Library knows of these very files goes before their names: the viewer's own correction, then what a file was proved to
   * hold, then what it is listed as. Of a download's file only the viewer's word: the rest its own record knows. Where that record holds the
   * viewer's word too (the File Manager), the newer one stands, and "Match automatically again" takes an older one back. The Library's word is
   * kept in that record as well: the Downloads list and Home read it there.
   * @param {any[]} files @param {any} asked the show asked for @param {string} libraryPath the one file's path as the Library has it
   */
  async function useLibraryMatches (files, asked, libraryPath) {
    for (const file of files) {
      const isOnDisk = file.localFile && !file.remoteFile && !file.offlineCached
      if (isOnDisk ? file.media : !file.localPath) continue
      const setAt = file.media?.locked ? Number(file.media.updatedAt) || 0 : null
      if (setAt != null && givenBackAt(file.localPath) > setAt) {
        forgetFile(file.infoHash, file.fileHash)
        file.media = null
      }
      const match = libraryMatch(libraryDiskMap.value, {
        paths: isOnDisk ? [file.path, files.length === 1 && libraryPath] : [file.localPath],
        size: Number(file.size) || 0,
        provenAt: isOnDisk ? provenFileAtPath : null
      })
      if (!match || (!isOnDisk && !match.byViewer) || (file.media?.locked && !(match.at > setAt))) continue
      const show = mediaCache.value[match.mediaId] || (asked?.id === match.mediaId ? asked : await AnimeResolver.getAnimeById(match.mediaId).catch(() => null))
      if (!show?.id) continue
      const parsed = (await AnimeResolver.findAndCacheTitle(AnimeResolver.cleanFileName(file.name), false).catch(() => null))?.[0]
      file.media = { ...playerMedia(match, show, file.name, parsed), ...(file.fileHash ? { fileHash: file.fileHash } : {}) }
      if (isOnDisk) file.libraryPath = match.path
      if (!isOnDisk) setHash(file.infoHash, { ...file.media, fileHash: file.fileHash, at: match.at, torrentFileCount: files.filter(({ infoHash }) => infoHash === file.infoHash).length })
    }
  }

  /** The show the open release was played for, or null when none was asked for (a pasted link, a local file). */
  let askedShow = null
  /** The film's own file in the open release, chosen over an extra with a number in its name; '' once another file plays. */
  let filmOpen = ''

  /**
   * The file of the release that is the film asked for (anime/filmFile.js): the same one the engine downloads, whatever show its name was
   * taken for. Where that tells none, the one file whose name is this film's. Nothing where the viewer set a file to be this film.
   * @param {any[]} videoFiles named already @param {any} film @returns {any}
   */
  function filmAmong (videoFiles, film) {
    if (videoFiles.some(file => file.media?.locked && file.media.media?.id === film.id)) return null
    const named = videoFiles.map(file => ({ path: file.path || file.name, length: Number(file.size) || 0 }))
    const found = filmFiles(named, wantedEpisodeFileIndexes(named.map(({ path }) => path), [1]), filmTitles(film))
    if (found.length === 1) return videoFiles[found[0]]
    const own = videoFiles.filter(({ media }) => media?.media?.id === film.id && !media.failed)
    return own.length === 1 ? own[0] : null
  }

  let handleFilesSeq = 0
  async function handleFiles (files, targetFile) {
    const seq = ++handleFilesSeq
    debug(`Got ${files?.length} files`, fileListToDebug(files))
    if (!files?.length) {
        processed.set(files)
        processedFiles.set(files)
        return
    }
    let videoFiles = []
    const otherFiles = []
    const torrentNames = []
    for (const file of files) {
      if (videoRx.test(file.name)) {
        videoFiles.push(file)
      } else {
        otherFiles.push(file)
      }
      if (file.torrent_name) torrentNames.push(file.torrent_name)
    }
    videoFiles = cleanFiles(videoFiles)

    const wantHash = typeof nowPlaying.value?.fileHash === 'string' ? nowPlaying.value.fileHash : ''
    // The episode this play is for: the release list, a feed or AutoGrab set it (torrent.js `add`); after a file plays it is
    // that file's episode, so a later files update keeps the same file.
    const askedMedia = nowPlaying.value?.media?.id ? nowPlaying.value.media : null
    // What plays by its name is not what was asked for: the other shows of a pasted pack would all become the one that plays.
    const isNewPlay = nowPlaying.value !== shownPlaying && !nowPlaying.value?.display
    if (isNewPlay) askedShow = askedMedia
    const ownAskedShow = askedShow // another show can be started while these files are being named
    const askedEpisode = askedMedia && Number.isFinite(nowPlaying.value?.episode)
      ? { mediaId: askedMedia.id, episode: Number(nowPlaying.value.episode) }
      : null
    // One-shot pin: consume it before AnimeResolver / findPreferredPlaybackMedia so a later files republish
    // (metadata refresh, peer churn) does not keep forcing the same child forever.
    const servedPin = Array.isArray(nowPlaying.value?.servedFiles) ? nowPlaying.value.servedFiles : null
    const servedSpan = nowPlaying.value?.servedSpan || null
    const libraryPath = nowPlaying.value?.libraryPath || ''
    if ((wantHash && nowPlaying.value?.fileHash === wantHash) || servedPin) {
      const { fileHash: _pin, servedFiles: _served, servedSpan: _span, ...rest } = nowPlaying.value
      nowPlaying.set(rest)
    }

    // assign any resolved media to their video files that haven't failed to be resolved.
    let resolved = []
    for (const file of videoFiles) {
        const cached = getId(file.infoHash, { fileHash: file.fileHash })
        // The viewer's own choice stands also while the app holds no record of that show: it is asked for.
        const show = cached?.mediaId && (mediaCache.value[cached.mediaId] || (cached.locked && await AnimeResolver.getAnimeById(cached.mediaId).catch(() => null)))
        if (show?.id) file.media = { ...cached, failed: cached.failed || cached.parseObject?.failed, media: show }
    }

    await useLibraryMatches(videoFiles, askedMedia, libraryPath)

    // A file the server already proved for this show & episode (11.42): apply its identity before AnimeResolver so
    // it skips filename lookup and never triggers PlayerPage's resolvePrompt.
    const servedPinned = !wantHash ? servedPlaybackFile(videoFiles, servedPin) : null
    if (servedPinned && askedMedia?.id && !servedPinned.media?.locked) {
      applyServedPlaybackProof(servedPinned, { media: askedMedia, episode: askedEpisode?.episode ?? null, span: servedSpan })
    }

    let uncachedMedia = videoFiles.filter(file => !file.media && !file.directShare)
    // A file of no known show starts soon, whatever the look-up does.
    const isAdhocLocal = uncachedMedia.every(file => file.localFile) && !askedMedia
    const inTime = (lookup, otherwise) => isAdhocLocal ? Promise.race([lookup, new Promise((resolve) => setTimeout(() => resolve(otherwise), 1200))]) : lookup
    if (uncachedMedia?.length) {
        try {
            resolved = await inTime(AnimeResolver.resolveFileAnime(uncachedMedia.map(file => file.name)), [])
        } catch (e) {
            debug(e)
        }
    }

    if (resolved?.length) {
        const folderNumbers = seasonFolderNumbers(videoFiles.map(file => file.path))
        const resolveName = async (name) => (await AnimeResolver.resolveFileAnime(name))?.[0]
        for (const file of uncachedMedia) {
            const cleanedName = AnimeResolver.cleanFileName(file.name)
            let parseObject = answerForName(resolved, cleanedName, (answer) => answer?.parseObject?.file_name)
            // The folder it lies in says its season where its name does not (library/folderSeason.js). No answer: as the name reads.
            if (parseObject && file.path) {
              try {
                const judged = await inTime(withFolderSeason({ path: file.path, resolved: parseObject, resolve: resolveName, numbers: folderNumbers }), { resolved: parseObject })
                parseObject = judged.resolved
                // A special is none of the show's episodes: left for the viewer to place, unless it is the one file they picked for it.
                if (judged.isSpecial && !(askedMedia && videoFiles.length === 1)) {
                  file.media = { parseObject: { ...parseObject.parseObject, anime_type: parseObject.parseObject?.anime_type || 'SPECIAL' }, isSpecial: true, failed: true }
                  continue
                }
              } catch (e) { debug(e) }
            }
            if (parseObject && !parseObject.failed) {
                file.media = { ...parseObject } // two files of one name in two folders each have their own
                if (file.infoHash) {
                  setHash(file.infoHash, {
                      fileHash: file.fileHash,
                      mediaId: parseObject.media?.id,
                      episode: parseObject.episode,
                      season: parseObject.season,
                      parseObject: parseObject.parseObject,
                      failed: parseObject.failed
                  })
                }
            }
        }
    }

    // Identify files that still need to be resolved, attempting again using the torrent name instead.
    let failedToResolve = videoFiles.filter(file => !file.media)
    const torrentName = [...new Set(torrentNames)][0] // temporary, may need to handle multiple torrents in the future.
    if (failedToResolve.length && torrentName) {
      debug('Some media files failed to resolve using the file name, trying again using the torrent name...')
      let resolvedByName = []
      try {
        resolvedByName = await AnimeResolver.resolveFileAnime(failedToResolve.map(file => `${torrentName} ${file.name}`))
      } catch (e) { debug(e) }
      const resolvedByCleanedFile = new Map()
      for (const result of resolved || []) {
        const cleaned = AnimeResolver.cleanFileName(result?.parseObject?.file_name)
        if (cleaned && !resolvedByCleanedFile.has(cleaned)) resolvedByCleanedFile.set(cleaned, result)
      }
      failedToResolve.forEach((file) => {
        const cleanedCombined = AnimeResolver.cleanFileName(`${torrentName} ${file.name}`)
        const parseObject = answerForName(resolvedByName, cleanedCombined, (answer) => answer?.parseObject?.file_name)
        if (Object.keys(parseObject ?? {}).length) {
          const failedEntry = resolvedByCleanedFile.get(AnimeResolver.cleanFileName(file.name))
          const animeType = failedEntry?.parseObject?.anime_type
          if (animeType) parseObject.parseObject.anime_type = animeType
          const failedEpisode = failedEntry?.episode || failedEntry?.parseObject?.episode_number
          const failedSeason = failedEntry?.season || failedEntry?.parseObject?.season_number
          if (failedEpisode) {
            parseObject.episode = failedEpisode
            if (parseObject.parseObject) parseObject.parseObject.episode_number = failedEpisode
          }
          if (failedSeason) {
            parseObject.season = failedSeason
            if (parseObject.parseObject) parseObject.parseObject.season_number = failedSeason
          }
          if (parseObject?.failed) { // hacky fix to remove the episode number when it failed to resolved, when using the torrent name + file name the resolver has a bias toward detecting the video resolution as the episode number.
            if (parseObject?.parseObject?.episode_number && (String(parseObject?.parseObject?.episode_number || '') === String(failedEntry?.parseObject?.video_resolution || '').replace('p', ''))) delete parseObject.parseObject.episode_number
            if (parseObject?.episode && (String(parseObject?.episode || '') === String(failedEntry?.parseObject?.video_resolution || '').replace('p', ''))) delete parseObject.episode
          }
          file.media = parseObject
          if (file.infoHash) {
            setHash(file.infoHash, {
              fileHash: file.fileHash,
              mediaId: parseObject.media?.id,
              episode: parseObject.episode,
              season: parseObject.season,
              parseObject: parseObject.parseObject,
              failed: parseObject.failed
            })
          }
        }
      })
    }

    failedToResolve = videoFiles.filter(file => !file.media)
    if (failedToResolve.length) {
        resolved = await AnimeResolver.findAndCacheTitle(AnimeResolver.cleanFileName(videoFiles.map(file => file.name)), false)
        failedToResolve.forEach((file) => {
            const parseObject = answerForName(resolved, AnimeResolver.cleanFileName(file.name), (answer) => answer?.file_name)
            if (parseObject) file.media = { parseObject: { ...parseObject }, ...(parseObject?.episode_number ? { episode: parseObject?.episode_number ? Number(parseObject.episode_number) : 1 } : {}), ...(parseObject?.anime_season ? { season: parseObject?.anime_season ? Number(parseObject.anime_season) : 1 } : {}), failed: true }
        })
    }
    if (isNewPlay) filmOpen = (!wantHash && !servedPinned && !targetFile && videoFiles.length > 1 && isFilm(askedMedia) && filmAmong(videoFiles, askedMedia)?.fileHash) || ''
    const film = (!wantHash && !targetFile && filmOpen && videoFiles.find(file => file.fileHash === filmOpen)) || null
    if (ownAskedShow?.id) {
      // User explicitly opened playback for `ownAskedShow` (Release Chooser, Play button, Library, or Remote):
      // the picked media decides the watched show rather than the filename (respecting manual File Editor locks
      // and related-season pack matches), while ad-hoc local files / pasted magnets (`ownAskedShow == null`)
      // continue using filename-based AnimeResolver matching.
      applyAskedMediaFallback(videoFiles, ownAskedShow, askedEpisode?.mediaId === ownAskedShow.id ? askedEpisode : null, {
        getTitle: (m) => anilistClient.title(m),
        isLocked: (file) => Boolean(file?.infoHash && getId(file.infoHash, { fileHash: file.fileHash })?.locked),
        onPersist: (file) => {
          if (!file.infoHash) return
          setHash(file.infoHash, {
            fileHash: file.fileHash,
            mediaId: ownAskedShow.id,
            episode: file.media?.episode,
            season: file.media?.season,
            parseObject: file.media?.parseObject,
            failed: false
          })
        }
      })
    }
    // The files are identified: the episode this download was played for (a guess written at Play) is dropped when they refute it
    // (anime/playGuess.js: every video file an episode of that same show, none of them that episode).
    for (const hash of new Set(videoFiles.map(file => file.infoHash).filter(Boolean))) dropRefutedPlayGuess(hash, videoFiles.filter(file => file.infoHash === hash).length)
    videoFiles?.sort((a, b) => a.media?.media?.id - b.media?.media?.id) // group media ids together for easier readability.
    debug(`Resolved ${videoFiles?.length} video files`, fileListToDebug(videoFiles))

    const resolvedFiles = videoFiles?.length
    if (resolvedFiles > 1) { // Only filter if we are resolving a batch.
      videoFiles = videoFiles.filter(file => {
          if (file === servedPinned) return true
          if (file === film) return true
          if (typeof file.media?.parseObject?.anime_type === 'string') return !TYPE_EXCLUSIONS.includes(file.media?.parseObject?.anime_type.toUpperCase())
          else if (Array.isArray(file.media?.parseObject?.anime_type)) { // rare edge cases where the type is an array, only batches like a full season + movie + special.
              for (let animeType of file.media?.parseObject?.anime_type) {
                  if (TYPE_EXCLUSIONS.includes(animeType.toUpperCase())) return false
              }
          } else if (!file.media?.parseObject?.anime_type) { // Could be hit-miss but its really down to release groups using proper file names
              for (const exclusion of TYPE_EXCLUSIONS) {
                  if ((file.name.length - exclusion.length) <= 10 && file.name.toUpperCase().includes(exclusion)) return false
              }
          }
          return true
      })
      debug(`Removed matching type exclusions for ${resolvedFiles - videoFiles?.length} video files`, fileListToDebug(videoFiles))
    }

    // A release the lobby's host picked comes with no show and no episode: the file the host watches is the one.
    const pinned = wantHash ? videoFiles.find((file) => file.fileHash === wantHash) : (servedPinned || film || (!askedMedia && !targetFile && lobbyFileOf(videoFiles)) || null)
    const newPlaying = await findPreferredPlaybackMedia(videoFiles, pinned || targetFile)
    if (seq !== handleFilesSeq) return
    debug(`Found preferred playback media: ${newPlaying?.media?.id}:${newPlaying?.media?.title?.userPreferred} ${newPlaying?.episode}`)

    const filtered = newPlaying?.media && videoFiles.filter(file => (file.media?.media?.id && file.media?.media?.id === newPlaying?.media?.id) || !file.media?.media?.id)
    debug(`Filtered ${filtered?.length} files based on media`, fileListToDebug(filtered))

    let result
    if (filtered?.length) {
      result = filtered
    } else {
      const max = highestOccurrence(videoFiles, file => file.media?.parseObject?.anime_title)?.media?.parseObject?.anime_title
      if (max) {
          debug(`Highest occurrence anime title: ${max}`)
          result = videoFiles.filter(file => file.media?.parseObject?.anime_title === max)
      } else {
          result = remapByTitle(videoFiles)
          debug(`All occurrences were identical, guessing the episode and/or season and attaching to the files`, fileListToDebug(result))
      }
    }
    result = sortFiles(result, newPlaying)
    debug(`Sorted ${result.length} files`, fileListToDebug(result))

    processed.set([...result, ...otherFiles])
    processedFiles.set([...sortFiles(videoFiles, newPlaying)])
    await tick()
    if (seq !== handleFilesSeq) return
    // A pinned fileHash wins over episode matching — the download list's "wrong episode?"
    // path exists precisely because the parser's number can disagree with the row you clicked.
    // Then the episode the viewer asked for (playbackPick.js); a pack without it is said, not swapped for another episode.
    const { file, missing } = pickPlaybackFile({
      result,
      videoFiles,
      pinned,
      wantHash,
      asked: targetFile ? null : askedEpisode,
      guessEpisode: ownEpisode(newPlaying) || null
    })
    if (missing != null) {
      // Nothing plays, so nothing should download either: the client would otherwise fill the pack's first file (One Piece
      // 783, ~4.8 MB/s measured live). Pause keeps whatever is already on disk; the release waits, paused, in the download list.
      const infoHash = result.find((f) => f.infoHash)?.infoHash || videoFiles.find((f) => f.infoHash)?.infoHash
      if (infoHash) TORRENT.pause(infoHash)
      const notice = missingEpisodeNotice(missing)
      toast.warning(notice.title, { id: `episode-missing-${askedEpisode?.mediaId}-${missing}`, description: notice.description, duration: 30000 })
      debug(`Asked episode ${missing} is not in this release; nothing played, download paused`, fileListToDebug(result))
      return
    }
    if (!file) throw new Error('No playable files were detected in this torrent. Choose another release.')
    const seqBefore = handleMediaSeq
    playFile(file || 0)
    // An external player is told of the file at once: its episode's title is being looked up by now, and this does not cut that off.
    await handleMedia(file?.media, newPlaying, handleMediaSeq === seqBefore ? undefined : handleMediaSeq)
  }

  function sortFiles (result, newPlaying) {
      // A special nobody placed comes after the episodes: it has no number to sort by.
      const specials = result.filter(isUnplacedSpecial)
      result = remapByTitle(result).filter(file => !isUnplacedSpecial(file))
      if (newPlaying?.media?.id) {
          result.sort((a, b) => {
              const seasonA = a.media?.parseObject?.anime_season
              const seasonB = b.media?.parseObject?.anime_season
              if (!isValidNumber(seasonA) && !isValidNumber(seasonB)) return 0
              if (!isValidNumber(seasonA)) return 1
              if (!isValidNumber(seasonB)) return -1
              return seasonA - seasonB
          })
      } else result.sort((a, b) => Number(a.media?.parseObject?.episode_number ?? 1) - Number(b.media?.parseObject?.episode_number ?? 1)).sort((a, b) => Number(b.media?.parseObject?.anime_season ?? 1) - Number(a.media?.parseObject?.anime_season ?? 1))
      result.sort((a, b) => ownEpisode(a.media) - ownEpisode(b.media))
      result.sort((a, b) => a.media?.media?.id - b.media?.media?.id)
      return [...result, ...specials]
  }

  // find element with most occurrences in array according to map function, if occurrences are identical return null.
  const highestOccurrence = (arr = [], mapfn = a => a) => {
      const result = arr.reduce((acc, el) => {
          const mapped = mapfn(el)
          acc.sums[mapped] = (acc.sums[mapped] || 0) + 1
          acc.max = (acc.max != null ? acc.sums[mapfn(acc.max)] : -1) > acc.sums[mapped] ? acc.max : el
          return acc
      }, { sums: {} })
      const occurrences = Object.values(result.sums)
      return occurrences.every(count => count === occurrences[0]) ? null : result.max
  }

  // map the episode and season by attempting to fetch them from the title, should only occur in when there is a severe error in media resolving.
  const remapByTitle = (arr = []) => {
      return arr.map((el) => {
          if (!el.media?.episode && !isUnplacedSpecial(el)) {
              const matches = el.media?.parseObject?.anime_title?.match(/(\d{2})/g)
              if (matches && matches.length > 0) {
                  const seasonNumber = matches[0]
                  const episodeNumber = matches[matches.length - 1]
                  el.media.season = parseInt(seasonNumber)
                  el.media.episode = parseInt(episodeNumber)
                  el.media.parseObject.anime_title = el.media?.parseObject?.anime_title?.replace(seasonNumber, '').replace(episodeNumber, '').trim()
              }
          }
          return el
      })
  }

  files.subscribe(async (files = []) => {
      _files.set(files)
      handleFiles(files).catch(e => {
          toast.error('Could not open the file', {
              description: plainFileError(e?.message || String(e)),
                raw: e,
              duration: 30000
          })
        debug(e)
      })
    return noop
  })

  function setMediaSession (nowPlaying) {
    if (typeof MediaMetadata === 'undefined') return
    const name = [nowPlaying.title, nowPlaying.episode, nowPlaying.episodeTitle, 'Shiro'].filter(i => i).join(' - ')

    navigator.mediaSession.metadata = nowPlaying.thumbnail
        ? new MediaMetadata({
            title: name,
            artwork: [
                {
                    src: nowPlaying.thumbnail,
                    sizes: '256x256',
                    type: 'image/jpg'
                }
            ]
        })
        : new MediaMetadata({ title: name })
  }
</script>

<script>
  import PlayerPage from '@/routes/player/PlayerPage.svelte'

  export let miniplayer = false
  export let miniplayerShelved = false
  export let playbackPaused = true
</script>

<PlayerPage files={$processed} playableFiles={$processedFiles} {miniplayer} bind:paused={playbackPaused} bind:miniplayerShelved media={$nowPlaying} bind:playFile on:current={handleCurrent} {updateCurrent} on:duration={handleRanged} />
