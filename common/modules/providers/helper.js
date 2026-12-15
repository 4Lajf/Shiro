import { alToken, malToken, settings, sync, isAuthorized, profiles } from '@/modules/settings.js'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { malClient } from '@/modules/providers/myanimelist/myanimelist.js'
import { malDubs } from '@/modules/anime/animedubs.js'
import { cache, mediaCache, mapStatus } from '@/modules/cache.js'
import { getMediaMaxEp, hasZeroEpisode } from '@/modules/anime/anime.js'
import { resetAnimeProgress } from '@/modules/anime/animeprogress.js'
import { readNotification } from '@/modules/notification/manager.js'
import { matchKeys, isValidNumber } from '@/modules/util.js'
import { getProfileKey } from '@/modules/profileKey.js'
import { plainStatusLine } from '@/modules/plainWords.js'
import { userListAnswer, LIST_NOT_LOADED } from '@/modules/providers/userListAnswer.js'
import { createListRecovery } from '@/modules/providers/listRecovery.js'
import { localClient, hasList, keepsList } from '@/modules/localList/index.js' // R344: signed out, the list on this device
import { toast } from 'svelte-sonner'
import Debug from 'debug'
const debug = Debug('ui:helper')

export default class Helper {

  static statusName = {
    CURRENT: 'Watching',
    PLANNING: 'Planning',
    COMPLETED: 'Completed',
    PAUSED: 'Paused',
    DROPPED: 'Dropped',
    REPEATING: 'Rewatching'
  }

  static sortMap(sort) {
    switch(sort) {
      case 'UPDATED_TIME_DESC':
        return 'list_updated_at'
      case 'STARTED_ON_DESC':
        return 'list_start_date_nan' // doesn't exist, therefore we use custom logic.
      case 'FINISHED_ON_DESC':
        return 'list_finish_date_nan' // doesn't exist, therefore we use custom logic.
      case 'PROGRESS_DESC':
        return 'list_progress_nan' // doesn't exist, therefore we use custom logic.
      case 'USER_SCORE_DESC':
        return 'list_score'
    }
  }

  static statusMap(status) {
    return mapStatus(status)
  }

  static airingMap(status) {
    switch(status) {
      case 'finished_airing':
        return 'FINISHED'
      case 'currently_airing':
        return 'RELEASING'
      case 'not_yet_aired':
        return 'NOT_YET_RELEASED'
    }
  }

  static getFuzzyDate(media, status) {
    const updatedDate = new Date()
    const fuzzyDate = { year: updatedDate.getFullYear(), month: updatedDate.getMonth() + 1, day: updatedDate.getDate() }
    let startedAt = media.mediaListEntry?.startedAt?.year && media.mediaListEntry?.startedAt?.month && media.mediaListEntry?.startedAt?.day ? media.mediaListEntry.startedAt : (['CURRENT', 'REPEATING'].includes(status) ? fuzzyDate : undefined)
    let completedAt = media.mediaListEntry?.completedAt?.year && media.mediaListEntry?.completedAt?.month && media.mediaListEntry?.completedAt?.day ? media.mediaListEntry.completedAt : (status === 'COMPLETED' ? fuzzyDate : undefined)
    if (startedAt && completedAt) {
      if (`${startedAt.year}-${String(startedAt.month).padStart(2, '0')}-${String(startedAt.day).padStart(2, '0')}` > `${completedAt.year}-${String(completedAt.month).padStart(2, '0')}-${String(completedAt.day).padStart(2, '0')}`) {
        const yesterday = new Date(updatedDate)
        yesterday.setDate(updatedDate.getDate() - 1)
        completedAt = fuzzyDate
        startedAt = { year: yesterday.getFullYear(), month: yesterday.getMonth() + 1, day: yesterday.getDate() }
      }
    }
    return { startedAt, completedAt }
  }

  static sanitiseObject (object = {}) {
    const safe = {}
    for (const [key, value] of Object.entries(object)) {
      if (value && key !== 'homeRow') safe[key] = value
    }
    return safe
  }

  static isAniAuth() {
    return alToken
  }

  static isMalAuth() {
    return malToken
  }

  static isAuthorized() {
    return isAuthorized()
  }
  static hasList () { return hasList() } static keepsList () { return keepsList() } // R344: a list, the account's or this device's

  static getClient() {
    return this.isAniAuth() ? anilistClient : this.isMalAuth() ? malClient : localClient
  }

  static getUser() {
    return (alToken || malToken)?.viewer?.data?.Viewer
  }

  static getUserAvatar() {
    return this.getUser()?.avatar?.large || this.getUser()?.avatar?.medium || this.getUser()?.picture
  }

  /**
   * Formats an AniList 0–100 community/mean score (e.g. `82`, `74.38`) as a 0–10 decimal string (`8.2`, `7.4`).
   * @param {number | null | undefined} score
   * @returns {string | null}
   */
  static formatScore (score) {
    const n = Number(score)
    if (!Number.isFinite(n) || n <= 0) return null
    return (n / 10).toFixed(1)
  }

  /**
   * AniList media queries force `score(format: POINT_10)`. Convert that stored value into the
   * viewer's preferred ScoreFormat for display (see https://docs.anilist.co/reference/enum/scoreformat).
   * @param {number | null | undefined} scorePoint10
   * @param {string} [scoreFormat]
   * @returns {string | null}
   */
  static formatListScore (scorePoint10, scoreFormat) {
    if (scorePoint10 == null || !Number(scorePoint10)) return null
    const point10 = Number(scorePoint10)
    if (!Number.isFinite(point10) || point10 <= 0) return null

    // MAL / non-AniList: scores are already 0–10.
    if (!this.isAniAuth()) {
      return Number.isInteger(point10) ? String(point10) : point10.toFixed(1)
    }

    const format = scoreFormat || this.getUser()?.mediaListOptions?.scoreFormat || 'POINT_10'
    // Breakpoints are defined on scoreRaw (0–100); POINT_10 storage → raw ≈ ×10.
    const raw = Math.min(100, Math.max(0, Math.round(point10 * 10)))

    switch (format) {
      case 'POINT_100':
        return String(raw)
      case 'POINT_10_DECIMAL':
        return (raw / 10).toFixed(1)
      case 'POINT_5':
        if (raw >= 90) return '5★'
        if (raw >= 70) return '4★'
        if (raw >= 50) return '3★'
        if (raw >= 30) return '2★'
        return '1★'
      case 'POINT_3':
        if (raw >= 61) return ':)'
        if (raw >= 31) return ':|'
        return ':('
      case 'POINT_10':
      default:
        return String(Math.floor(raw / 10))
    }
  }

  static isUserSort(variables) {
    return ['UPDATED_TIME_DESC', 'STARTED_ON_DESC', 'FINISHED_ON_DESC', 'PROGRESS_DESC', 'USER_SCORE_DESC'].includes(variables?.sort)
  }

  static userLists(variables = {}) {
    const client = this.getClient()
    const defaultSort = this.isAniAuth() ? 'UPDATED_TIME_DESC' : this.sortMap('UPDATED_TIME_DESC')
    const useCached = !this.isUserSort(variables) || !variables.sort || variables.sort === 'UPDATED_TIME_DESC'
    if (useCached && variables?.force) {
      return this.listRecovery(client, defaultSort).recover({ force: true }).then((forced) => {
        if (this.hasUserListData(forced) && !forced?.fromStale) client.userLists.value = Promise.resolve(forced)
        return userListAnswer(forced)
      })
    }
    const pending = useCached
      ? (client.userLists.value ?? client.getUserLists({ sort: defaultSort }))
      : client.getUserLists({ sort: (this.isAniAuth() ? variables.sort : this.sortMap(variables.sort)) })
    return Promise.resolve(pending).then(async res => {
      if (this.hasUserListData(res)) {
        if (useCached) this.listRecovery(client, defaultSort).reset()
        return res
      }
      // An answer with neither data nor an error becomes one with the app's own line (userListAnswer.js): Home's rows show it.
      if (!useCached) return userListAnswer(res)
      // Live store can hold a failed/empty payload after a bad fetch: one recovery for every caller, with a growing pause after a
      // failed one (listRecovery.js). Each caller fetching for itself made 95 to 217 list requests in one to four minutes.
      const fresh = await this.listRecovery(client, defaultSort).recover()
      if (this.hasUserListData(fresh) && !fresh?.fromStale) client.userLists.value = Promise.resolve(fresh)
      return userListAnswer(fresh)
    })
  }

  /** @type {Map<string, ReturnType<typeof createListRecovery>>} */
  static listRecoveries = new Map()

  /** The one recovery of the signed-in account's list on its site (listRecovery.js). @param {any} client @param {string} defaultSort */
  static listRecovery (client, defaultSort) {
    const key = `${this.isAniAuth() ? 'anilist' : 'myanimelist'}:${client?.userID?.viewer?.data?.Viewer?.id ?? ''}`
    let recovery = this.listRecoveries.get(key)
    if (!recovery) {
      recovery = createListRecovery({ fetchFresh: () => client.getUserLists({ sort: defaultSort }, true, true), hasData: (res) => this.hasUserListData(res) && !res?.fromStale })
      this.listRecoveries.set(key, recovery)
    }
    return recovery
  }

  /** @param {any} res */
  static hasUserListData (res) {
    return this.isAniAuth() ? !!res?.data?.MediaListCollection?.lists : Array.isArray(res?.data?.MediaList)
  }

  /**
   * Validates a user-lists response and returns the status-bucketed list array.
   * @param {any} res
   * @returns {any[]}
   */
  static requireUserListBuckets (res) {
    if (!this.hasUserListData(res)) {
      const apiMessage = res?.errors?.[0]?.message
      throw new Error(apiMessage || LIST_NOT_LOADED)
    }
    return this.isAniAuth() ? res.data.MediaListCollection.lists : res.data.MediaList
  }

  static async entry(media, variables) {
    let res
    const isRepeating = media?.mediaListEntry?.status === 'REPEATING'
    if (!variables.token) {
      res = await this.getClient().entry(variables)
      if (res?.data?.SaveMediaListEntry) {
        mediaCache.update((currentCache) => {
          const prevEntry = currentCache[media.id]?.mediaListEntry
          const saved = res.data.SaveMediaListEntry
          const nextEntry = saved.notes === undefined && prevEntry?.notes !== undefined
            ? { ...saved, notes: prevEntry.notes }
            : saved
          return { ...currentCache, [media.id]: { ...(currentCache[media.id] || media), mediaListEntry: nextEntry } }
        })
        readNotification({
          id: media.id,
          episode: res?.data?.SaveMediaListEntry?.progress,
          episodes: media.episodes
        })
      }
    } else {
      if (variables.anilist) {
        res = await anilistClient.entry(variables)
      } else {
        res = await malClient.entry(variables)
      }
    }
    // reset progress for series if we start a new rewatch.
    if (media && variables.status === 'REPEATING' && !isRepeating) resetAnimeProgress(media.id)
    return res
  }

  static async delete(media, variables) {
    let res
    if (!variables.token) {
      const delVars = !this.isAuthorized() && media?.id && !variables?.idAni && !variables?.id
        ? { ...variables, idAni: media.id }
        : variables
      res = await this.getClient().delete(delVars)
      const deletedOk = Boolean(res && !res.errors?.length && !res.error && (this.isAniAuth() ? res?.data?.DeleteMediaListEntry?.deleted : true))
      if (deletedOk) mediaCache.update((currentCache) => ({ ...currentCache, [media.id]: { ...currentCache[media.id], mediaListEntry: undefined } }))
    } else {
      if (variables.anilist) {
        res = await anilistClient.delete(variables)
      } else {
        res = await malClient.delete(variables)
      }
    }
    return res
  }

  static async updateEntry(filemedia) {
    // check if values exist
    if (filemedia.media && this.keepsList()) {
      const { media, failed } = filemedia
      const cachedMedia = await cache.requestMedia(media?.id)
      debug(`Checking entry for ${cachedMedia?.title?.userPreferred}`)

      debug(`Media viability: ${cachedMedia?.status}, is from failed resolve: ${failed}`)
      if (failed) {
        toast.error('Your progress was not saved', {
          description: 'Shiru could not tell which show and episode this is. You can fix this in the File Manager.',
          duration: 9000
        })
        return
      }
      if (cachedMedia.status === 'CANCELLED') return // allow for not yet released as sometimes anilist is slow at updating or a few episodes were potentially leaked.

      // check if media can even be watched, ex: it was resolved incorrectly
      // some anime/OVA's can have a single episode, or some movies can have multiple episodes
      const zeroEpisode = await hasZeroEpisode(cachedMedia)
      const singleEpisode = ((!cachedMedia.episodes && (!isValidNumber(filemedia.episode) || Number(filemedia.episode) === 1)) | (cachedMedia.format === 'MOVIE' && cachedMedia.episodes === 1)) && 1 // movie check
      const videoEpisode = (Number(filemedia.episode) || singleEpisode) + (zeroEpisode ? 1 : 0)
      const mediaEpisode = getMediaMaxEp(cachedMedia) || singleEpisode

      debug(`Episode viability: ${videoEpisode}, ${mediaEpisode}, ${singleEpisode}`)
      if (!videoEpisode || !mediaEpisode) return
      // check episode range, safety check if `failed` didn't catch this
      if (videoEpisode > mediaEpisode) return

      const lists = cachedMedia.mediaListEntry?.customLists?.filter(list => list.enabled).map(list => list.name) || []
      const status = cachedMedia.mediaListEntry?.status === 'REPEATING' ? 'REPEATING' : 'CURRENT'
      const progress = cachedMedia.mediaListEntry?.progress

      debug(`User's progress: ${progress}, Media's progress: ${videoEpisode}`)
      // check user's own watch progress
      if (progress > videoEpisode) return
      if (progress === videoEpisode && videoEpisode !== mediaEpisode && !singleEpisode) return

      debug(`Updating entry for ${cachedMedia.title.userPreferred}`)
      const rawAniScore = cachedMedia.mediaListEntry?.scoreRaw != null
        ? Math.round(Number(cachedMedia.mediaListEntry.scoreRaw))
        : (cachedMedia.mediaListEntry?.score ? Math.round(Number(cachedMedia.mediaListEntry.score) * 10) : 0)
      const variables = {
        repeat: cachedMedia.mediaListEntry?.repeat || 0,
        id: cachedMedia.id,
        status,
        score: this.isAniAuth() ? rawAniScore : (cachedMedia.mediaListEntry?.score || 0),
        episode: videoEpisode,
        lists
      }
      if (videoEpisode === mediaEpisode && cachedMedia.status !== 'NOT_YET_RELEASED') { // no chance you can watch all episodes while it's not yet released, maybe a few but not a whole season...
        variables.status = 'COMPLETED'
        if (cachedMedia.mediaListEntry?.status === 'REPEATING') variables.repeat = cachedMedia.mediaListEntry.repeat + 1
      }

      Object.assign(variables, this.getFuzzyDate(cachedMedia, status))
      if (cachedMedia.mediaListEntry?.status !== variables.status || cachedMedia.mediaListEntry?.progress !== variables.episode || cachedMedia.mediaListEntry?.score !== (this.isAniAuth() ? (variables.score / 10) : variables.score) || (cachedMedia.mediaListEntry?.repeat || 0) !== variables.repeat) {
        let res
        const description = `Title: ${anilistClient.title(cachedMedia)}\nStatus: ${this.statusName[variables.status]}\nEpisode: ${videoEpisode} / ${getMediaMaxEp(cachedMedia) ? getMediaMaxEp(cachedMedia) : '?'}${variables.score !== 0 ? `\nYour Score: ${this.isAniAuth() ? (variables.score / 10) : variables.score}` : ''}`
        if (this.isAniAuth()) {
          res = await anilistClient.entry(variables)
        } else if (this.isMalAuth()) {
          res = await malClient.malEntry(cachedMedia, variables)
        } else res = await localClient.entry(variables)
        if (res?.data?.mediaListEntry || res?.data?.SaveMediaListEntry) {
          readNotification({
            id: media.id,
            episode: res?.data?.mediaListEntry?.progress || res?.data?.SaveMediaListEntry?.progress,
            episodes: cachedMedia.episodes
          })
        }
        // reset progress for series if we start a new rewatch.
        if (variables.status === 'REPEATING' && status !== 'REPEATING') resetAnimeProgress(media.id)
        this.listToast(res, description, false)

        if (sync.value.length > 0) { // handle profile entry syncing
          for (const profile of profiles.value) {
            if (sync.value.includes(getProfileKey(profile))) {
              let res
              if (profile.viewer?.data?.Viewer?.avatar) {
                const profileScore = cachedMedia.mediaListEntry?.scoreRaw != null
                  ? Math.round(Number(cachedMedia.mediaListEntry.scoreRaw))
                  : (cachedMedia.mediaListEntry?.score ? Math.round(Number(cachedMedia.mediaListEntry.score) * 10) : 0)
                const lists = (await anilistClient.getUserLists({ userID: profile.viewer.data.Viewer.id, token: profile.token }))?.data?.MediaListCollection?.lists?.flatMap(list => list.entries).find(({ media: listMedia }) => listMedia.id === cachedMedia.id)?.media?.mediaListEntry?.customLists?.filter(list => list.enabled).map(list => list.name) || []
                res = await anilistClient.entry({ ...variables, score: profileScore, lists, token: profile.token })
              } else {
                const profileScore = cachedMedia.mediaListEntry?.score ? cachedMedia.mediaListEntry?.score : 0
                res = await malClient.malEntry(cachedMedia, { ...variables, score: profileScore, token: profile.token, refresh_in: profile.refresh_in })
              }
              this.listToast(res, description, profile)
            }
          }
        }
      } else {
        debug(`No entry changes detected for ${cachedMedia.title.userPreferred}`)
      }
    }
  }

  /** Sync a status/progress update to any linked secondary profiles enabled in `sync`. */
  static async syncLinkedProfiles (media, variables) {
    if (!media?.id || !sync.value?.length) return
    const rawAniScore = media.mediaListEntry?.scoreRaw != null
      ? Math.round(Number(media.mediaListEntry.scoreRaw))
      : (media.mediaListEntry?.score ? Math.round(Number(media.mediaListEntry.score) * 10) : 0)
    const malScore = media.mediaListEntry?.score ? Math.round(Number(media.mediaListEntry.score)) : 0
    for (const profile of profiles.value || []) {
      if (!sync.value.includes(getProfileKey(profile))) continue
      try {
        if (profile.viewer?.data?.Viewer?.avatar) {
          await anilistClient.entry({ ...variables, score: rawAniScore, token: profile.token })
        } else {
          await malClient.malEntry(media, { ...variables, score: malScore, token: profile.token, refresh_in: profile.refresh_in })
        }
      } catch (err) {
        debug('Linked profile sync failed in setStatus', err)
      }
    }
  }

  static listToast(res, description, profile)  {
    const who = (profile ? ' for ' + profile.viewer.data.Viewer.name + (profile.viewer?.data?.Viewer?.avatar ? ' (AniList)' : ' (MyAnimeList)')  : '')
    if (res?.data?.mediaListEntry || res?.data?.SaveMediaListEntry) {
      debug(`List Updated ${who}: ${description.replace(/\n/g, ', ')}`)
      if (!profile && (settings.value.toasts.includes('All') || settings.value.toasts.includes('Successes'))) {
        toast.success('List Updated', {
          description,
          duration: 6000
        })
      }
    } else {
      const error = '\n' + plainStatusLine({ status: 429 })
      debug(`Error: Failed to update user list${who} with: ${description.replace(/\n/g, ', ')} ${error}`)
      if (settings.value.toasts.includes('All') || settings.value.toasts.includes('Errors')) {
        toast.error('Your list was not updated' + who, {
          description: description + error,
          duration: 9000
        })
      }
    }
  }

  static getPaginatedMediaList(page, perPage, variables, mediaList) {
    debug('Getting custom paged media list')
    return (variables.hideSubs ? malDubs.dubLists.value : Promise.resolve()).then(dubLists => {
      const ids = this.isAniAuth() ? mediaList.filter(({ media }) => {
          if ((!variables.hideSubs || dubLists.dubbed.includes(media.idMal)) &&
            matchKeys(media, variables.search, ['title.userPreferred', 'title.english', 'title.romaji', 'title.native']) &&
            (!variables.genre || variables.genre.map(genre => genre.trim().toLowerCase()).every(genre => media.genres.map(genre => genre.trim().toLowerCase()).includes(genre))) &&
            (!variables.tag || variables.tag.map(tag => tag.trim().toLowerCase()).every(tag => media.tags.map(tag => tag.name.trim().toLowerCase()).includes(tag))) &&
            (!variables.season || variables.season === media.season) &&
            (!variables.year || variables.year === media.seasonYear) &&
            (!variables.format || (Array.isArray(variables.format) && variables.format.includes(media.format)) || variables.format === media.format) &&
            (!variables.format_not || (Array.isArray(variables.format_not) && !variables.format_not.includes(media.format)) || variables.format_not !== media.format) &&
            (!variables.status || (typeof variables.status === 'string' && variables.status === media.status) || (Array.isArray(variables.status) && variables.status.includes(media.status))) &&
            (!variables.status_not || (typeof variables.status_not === 'string' && variables.status_not !== media.status) || (Array.isArray(variables.status_not) && !variables.status_not.includes(media.status))) &&
            (!variables.continueWatching || (media.status === 'FINISHED' || media.mediaListEntry?.progress < media.nextAiringEpisode?.episode - 1))) {
            return true
          }
        }).sort((a, b) => {
          if (this.isUserSort(variables)) {
            switch (variables.sort) {
              case 'STARTED_ON_DESC':
                return ((b.media?.mediaListEntry?.startedAt?.year || 0) * 10000 + (b.media?.mediaListEntry?.startedAt?.month || 0) * 100 + (b.media?.mediaListEntry?.startedAt?.day || 0))
                     - ((a.media?.mediaListEntry?.startedAt?.year || 0) * 10000 + (a.media?.mediaListEntry?.startedAt?.month || 0) * 100 + (a.media?.mediaListEntry?.startedAt?.day || 0))
              case 'FINISHED_ON_DESC':
                return ((b.media?.mediaListEntry?.completedAt?.year || 0) * 10000 + (b.media?.mediaListEntry?.completedAt?.month || 0) * 100 + (b.media?.mediaListEntry?.completedAt?.day || 0))
                     - ((a.media?.mediaListEntry?.completedAt?.year || 0) * 10000 + (a.media?.mediaListEntry?.completedAt?.month || 0) * 100 + (a.media?.mediaListEntry?.completedAt?.day || 0))
              case 'PROGRESS_DESC':
                const getSortValue = (media) => {
                  const progress = media?.mediaListEntry?.progress ?? 0
                  const totalEpisodes = media?.episodes ?? getMediaMaxEp(media) ?? 0
                  if (progress === 0) return Infinity
                  if (totalEpisodes === 0) return -progress
                  const distance = totalEpisodes - progress
                  return distance <= 0 ? -Infinity : distance
                }
                return getSortValue(a.media) - getSortValue(b.media)
              case 'USER_SCORE_DESC': // doesn't exist, AniList uses SCORE_DESC for both MediaSort and MediaListSort.
                return (b.media?.mediaListEntry?.score || 0) - (a.media?.mediaListEntry?.score || 0)
              case 'UPDATED_TIME_DESC':
                return (b.media?.mediaListEntry?.updatedAt || 0) - (a.media?.mediaListEntry?.updatedAt || 0)
            }
          }
          return 0
        }) // no need to handle sorting for this, we implemented sorting (above) for Anilist because Watching and Rewatching are separate lists. This is not the case for MyAnimeList, it uses "is_rewatching" boolean as an indicator instead.
          .map(({ media }) => (this.isUserSort(variables) ? media : media.id)) : mediaList.filter(({ node }) => {
          if ((!variables.hideSubs || dubLists.dubbed.includes(node.id)) &&
            matchKeys(node, variables.search, ['title', 'alternative_titles.en', 'alternative_titles.ja']) &&
            (!variables.season || variables.season.toLowerCase() === node.start_season?.season.toLowerCase()) &&
            (!variables.year || variables.year === node.start_season?.year) &&
            (!variables.format || (Array.isArray(variables.format) ? (variables.format.includes(node.media_type.toUpperCase()) || (variables.format.includes('TV_SHORT') && (node.media_type.toUpperCase() === 'TV') && (node.average_episode_duration < 1200))) && (!variables.format.includes('TV') || variables.format.includes('TV_SHORT') || (node.average_episode_duration >= 1200)) : ((variables.format === node.media_type.toUpperCase()) || ((variables.format === 'TV_SHORT') && (node.media_type.toUpperCase() === 'TV') && (node.average_episode_duration < 1200))) && ((variables.format !== 'TV') || (variables.format === 'TV_SHORT') || (node.average_episode_duration >= 1200)))) &&
            (!variables.format_not || (Array.isArray(variables.format_not) ? !((variables.format_not.includes(node.media_type.toUpperCase()) || (variables.format_not.includes('TV_SHORT') && (node.media_type.toUpperCase() === 'TV') && (node.average_episode_duration < 1200))) && (!variables.format_not.includes('TV') || variables.format_not.includes('TV_SHORT') || (node.average_episode_duration >= 1200))) : !(((variables.format_not === node.media_type.toUpperCase()) || ((variables.format_not === 'TV_SHORT') && (node.media_type.toUpperCase() === 'TV') && (node.average_episode_duration < 1200))) && ((variables.format_not !== 'TV') || (variables.format_not === 'TV_SHORT') || (node.average_episode_duration >= 1200))))) &&
            (!variables.status || (typeof variables.status === 'string' && variables.status === this.airingMap(node.status)) || (Array.isArray(variables.status) && variables.status.includes(this.airingMap(node.status)))) &&
            (!variables.status_not || (typeof variables.status_not === 'string' && variables.status_not !== this.airingMap(node.status)) || (Array.isArray(variables.status_not) && !variables.status_not.includes(this.airingMap(node.status))))) {
            // api does not provide airing episode or tags, additionally genres are inaccurate and tags do not exist.
            return true
          }
        }).map(({ node }) => node.id).filter(Boolean)
      if (!ids.length) return {}
      if (this.isUserSort(variables)) {
        debug(`Handling page media list with user specific sorting ${variables.sort}`)
        const updatedVariables = { ...variables }
        delete updatedVariables.sort // delete user sort as you can't sort by user specific sorting on AniList when logged into MyAnimeList.
        if (!this.isAniAuth()) delete updatedVariables.format // MyAnimeList series format can be different from Anilist, we don't need to include this since we just filtered what is needed above.
        const startIndex = (perPage * (page - 1))
        const endIndex = startIndex + perPage
        const paginatedIds = ids.slice(startIndex, endIndex)
        const hasNextPage = ids.length > endIndex
        const idIndexMap = paginatedIds.reduce((map, id, index) => { map[id] = index; return map }, {})
        return this.isAniAuth() ? {
          data: {
            Page: {
              pageInfo: {
                hasNextPage: hasNextPage
              },
              media: paginatedIds
            }
          }
        } : anilistClient.searchIDS({ page: 1, perPage, idMal: paginatedIds, ...this.sanitiseObject(updatedVariables) }).then(res => {
          res.data.Page.pageInfo.hasNextPage = hasNextPage
          res.data.Page.media = res.data.Page.media.sort((a, b) => { return idIndexMap[a.idMal] - idIndexMap[b.idMal] })
          return res
        })
      } else {
        debug(`Handling page media list with non-specific sorting ${variables.sort}`)
        return anilistClient.searchIDS({ page, perPage, ...({[this.isAniAuth() ? 'id' : 'idMal']: ids}), ...this.sanitiseObject(variables) }).then(res => {
          return res
        })
      }
    })
  }
}
