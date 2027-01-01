/* eslint-disable indent -- this file keeps upstream's 4-space indentation; a changed line in its class reads wrong at 2 */
import { toast } from 'svelte-sonner'
import { seenStamp, nextUntold } from '@/modules/notFinal.js'
import { humanDay, humanDayTime } from '@/modules/humanDate.js'
import { writable } from 'simple-store-svelte'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { malDubs } from '@/modules/anime/animedubs.js'
import { settings } from '@/modules/settings.js'
import { SUPPORTS } from '@/modules/support.js'
import { cache, caches } from '@/modules/cache.js'
import { handlePlay, getEpisodeMetadataForMedia, isSubbedProgress, dueDateOf } from '@/modules/anime/anime.js'
import { shouldHideChineseAnime } from '@/modules/anime/chineseFilter.js'
import { queueNotification } from '@/modules/notification/manager.js'
import { toldSoFar } from '@/modules/notification/told.js'
import { hasNextPage, updateSections } from '@/modules/sections.js'
import { printError } from '@/modules/networking.js'
import Helper from '@/modules/providers/helper.js'
import equal from 'fast-deep-equal/es6'
import Debug from 'debug'
const debug = Debug('ui:animeschedule')

/** A phone or TV app nobody looks at: it asks for nothing on its own. */
const isAway = () => !!globalThis.document?.hidden && (SUPPORTS.isAndroid || SUPPORTS.isWebOS)
/** After this the rows of Home have told what is new in theirs, and nothing is left to ask for. */
const RELEASE_CHECK_MS = 15_000
const DAY_SEC = 24 * 60 * 60
/** A feed not looked at for so long tells only its last day, not months at once. Who was away for less hears of all they missed. */
const LONG_AGO_SEC = 14 * DAY_SEC

/**
 * AnimeSchedule.net (Dub Schedule) and AniChart (Sub/Hentai Schedule)
 * Handles periodic fetching of the dub airing schedule which is based on timetables from animeschedule.net tokenized api access and the sub/hentai schedule from AniChart.
 */
class AnimeSchedule {
    jitter = 27_000 + Math.random() * (60_000 - 27_000)
    lastUpdated = writable()
    subAiring = writable([])
    dubAiring = writable([])
    subAiringLists = writable(Promise.resolve([]))
    dubAiringLists = writable(Promise.resolve([]))
    subAiredLists = writable()
    dubAiredLists = writable()
    hentaiAiredLists = writable()
    subAiredListsCache = writable({})
    dubAiredListsCache = writable({})
    hentaiAiredListsCache = writable({})
    #hentaiLoaded = false

    constructor() {
        this.lastUpdated.value = cache.cachedEntry(caches.QUERY_RSS, 'anischedule-manifest', true)?.then(value => value || {}) || {}
        this.lastUpdated.subscribe(lastUpdated => cache.cacheEntry(caches.QUERY_RSS, 'anischedule-manifest', { mappings: true }, lastUpdated, Date.now() + 315_000))

        // A failed fetch (offline at launch, the host down) is logged here: the stored promise still rejects for its readers, which show
        // their own error, but it is no longer an uncaught error (7 of them on a launch with the network off, 2026-11-10).
        const logged = (promise, what) => { promise.catch((error) => debug(`Failed to load the ${what}, this is likely a temporary connection issue.`, error)); return promise }
        this.subAiringLists.value = logged(this.feedFromManifest('sub', true), 'sub schedule')
        this.dubAiringLists.value = logged(this.feedFromManifest('dub', true), 'dub schedule')
        this.subAiredLists.value = logged(this.feedFromManifest('sub'), 'sub episode feed')
        this.dubAiredLists.value = logged(this.feedFromManifest('dub'), 'dub episode feed')
        this.#hentaiLoaded = settings.value.adult === 'hentai'
        this.hentaiAiredLists.value = this.#hentaiLoaded ? logged(this.feedFromManifest('hentai'), 'hentai episode feed') : Promise.resolve([])
        settings.subscribe?.((val) => {
            if (val?.adult === 'hentai' && !this.#hentaiLoaded) {
                this.#hentaiLoaded = true
                this.hentaiAiredLists.value = logged(this.feedFromManifest('hentai'), 'hentai episode feed')
            }
        })

        setTimeout(() => {
            this.findNewNotifications().catch((error) => debug('Failed to check for new schedule notifications.', error))
            this.findNewDelayedEpisodes().catch((error) => debug('Failed to check for delayed dub episodes.', error))
            this.checkReleasesSoon()
        }, 3_000).unref?.()
        globalThis.document?.addEventListener?.('visibilitychange', () => { if (this.#missedCheck && !isAway()) this.checkReleasesSoon() })

        /**
         * Schedule the next manifest and feed update check.
         *
         * Calculates the next 5-minute mark and sets a timeout to run {@link checkManifestAndFeeds}
         * shortly after, using a small jitter. This ensures checks run regularly without all requests hitting at the exact same time across all users of the app.
         */
        const scheduleNextCheck = () => {
            const now = new Date()
            const nextFiveMinute = new Date(now.getTime())
            nextFiveMinute.setSeconds(0, 0)
            nextFiveMinute.setMinutes(Math.floor(now.getMinutes() / 5) * 5 + 5)
            setTimeout(checkManifestAndFeeds, (nextFiveMinute.getTime() - now.getTime()) + this.jitter).unref?.()
        }

        /**
         * Check update manifest for schedule/feed changes.
         * TTL for GitHub raw cache is usually 300s (5 minutes), so have to set a threshold above it with some jitter.
         */
        const checkManifestAndFeeds = async () => {
            try {
                debug(`Checking for changes to manifest`)
                const manifest = await this.manifestChanged()
                // A list that failed to load is asked for again at every check, also when its version is not new.
                const missing = new Set()
                for (const name of ['subAiringLists', 'dubAiringLists', 'subAiredLists', 'dubAiredLists', 'hentaiAiredLists']) {
                    if (!await feedOrNull(this[name])) missing.add(name)
                }
                if (!manifest.changed && !missing.size) return
                debug(`Manifest changes or missing feeds detected, updating those feeds.`)
                const feedTypes = [
                    { key: 'subbed', route: 'sub', title: 'Subbed Releases' },
                    { key: 'dubbed', route: 'dub', title: 'Dubbed Releases' },
                    { key: 'hentai', route: 'hentai', title: 'Hentai Releases' }
                ]
                for (const feed of feedTypes.filter(feed => feed.key !== 'hentai')) {
                    if (manifest.force || missing.has(`${feed.route}AiringLists`) || manifest.previousManifest?.[feed.key]?.schedule !== manifest.currentManifest?.[feed.key]?.schedule) {
                        try {
                            const newFeed = await this.feedChanged(feed.route, true, true, manifest)
                            const airingLists = this[`${feed.route}AiringLists`]
                            if (newFeed && !equal(await feedOrNull(airingLists), newFeed)) airingLists.value = Promise.resolve(newFeed)
                        } catch (error) {
                            debug(`Failed to update ${feed.key} schedule at the scheduled interval, this is likely a temporary connection issue.`, error)
                        }
                    }
                }
                if (manifest.force || missing.has('subAiringLists') || missing.has('dubAiringLists') || feedTypes.filter(feed => feed.key !== 'hentai').some(feed => manifest.previousManifest?.[feed.key]?.schedule !== manifest.currentManifest?.[feed.key]?.schedule)) {
                    this.findNewNotifications().catch((error) => debug('Failed to check for new schedule notifications.', error))
                    this.findNewDelayedEpisodes().catch((error) => debug('Failed to check for delayed dub episodes.', error))
                }
                const updateFeeds = feedTypes.filter(feed => manifest.force || missing.has(`${feed.route}AiredLists`) || manifest.previousManifest?.[feed.key]?.episodes !== manifest.currentManifest?.[feed.key]?.episodes).map(feed => feed.title)
                if (updateFeeds.length) updateSections(updateFeeds, manifest)
                // A feed whose row the viewer took off Home is read for its notices alone.
                const onHome = (settings.value.homeSections || []).map(([title]) => title)
                for (const { route, title } of feedTypes) {
                    const type = route[0].toUpperCase() + route.slice(1)
                    if (!updateFeeds.includes(title) || onHome.includes(title) || isAway() || !this.#wantsReleases(type) || (type === 'Hentai' && settings.value.adult !== 'hentai')) continue
                    await this.feedChanged(type, false, true, manifest).catch((error) => debug(`Failed to update the ${route} feed, this is likely a temporary connection issue.`, error))
                }
            } catch (error) {
                debug(`Failed to check update manifest for changes, will try again later...`, error)
            } finally {
                this.checkReleasesSoon()
                scheduleNextCheck()
            }
        }

        scheduleNextCheck()
        // A list that failed to load keeps the last one shown (its failure is logged where it was stored).
        this.dubAiringLists.subscribe(async value => { try { this.dubAiring.value = await value } catch {} })
        this.subAiringLists.subscribe(async value => { try { this.subAiring.value = await value } catch {} })
    }

    async findNewDelayedEpisodes() { // currently only dubs are handled as they typically get delayed...
        debug('Checking for delayed dub episodes...')
        const delayedEpisodes = (await this.dubAiringLists.value)?.filter(entry => new Date(entry.delayedFrom) <= new Date() && new Date(entry.delayedUntil) > new Date()).flatMap(entry => Array.from({ length: entry.episodeNumber - (entry.subtractedEpisodeNumber || entry.episodeNumber) + 1 }, (_, i) => (entry.subtractedEpisodeNumber || entry.episodeNumber) + i)?.filter(episode => !cache.getEntry(caches.NOTIFICATIONS, 'delayedDubs').includes(`${entry?.media?.media?.id}:${episode}:${entry.delayedUntil}`))?.map(episode => ({ ...entry, episodeNumber: episode, subtractedEpisodeNumber: undefined })))
        debug(`Found ${delayedEpisodes?.length} new delayed episodes${delayedEpisodes?.length ? '.. notifying!' : ''}`)
        if (!delayedEpisodes?.length) return
        const canNotifyDub = (cache.getEntry(caches.NOTIFICATIONS, 'lastDub') > 0) && (settings.value.releasesNotify?.length > 0)
        if (canNotifyDub) {
            const missingIds = [...new Set(delayedEpisodes.map(entry => entry?.media?.media?.id).filter(id => id && !cache.getMedia(id)?.id))]
            if (missingIds.length) await anilistClient.searchAllIDS({ id: missingIds })
        }
        for (const entry of delayedEpisodes) {
            const media = entry?.media?.media
            const cachedMedia = canNotifyDub ? await cache.requestMedia(media?.id) : null
            const notify = canNotifyDub && ((!cachedMedia?.mediaListEntry && settings.value.releasesNotify?.includes('NOTONLIST')) || (cachedMedia?.mediaListEntry && settings.value.releasesNotify?.includes(cachedMedia?.mediaListEntry?.status)))
            if (notify && media.format !== 'MUSIC') {
                queueNotification({
                    id: media?.id,
                    title: anilistClient.title(media),
          // "Delayed", the episode and its new date; with none, the date it was due (owner: a delay always carries a date).
          message: `Delayed · Episode ${entry.episodeNumber} dub · ` + (entry?.delayedIndefinitely ? `was due ${humanDay(dueDateOf(entry) || new Date(entry?.delayedFrom))}` : humanDayTime(entry?.delayedUntil)),
                    icon: media?.coverImage?.medium,
                    iconXL: media?.coverImage?.extraLarge,
                    heroImg: media?.bannerImage || (media?.trailer?.id && `https://i.ytimg.com/vi/${media?.trailer?.id}/hqdefault.jpg`),
                    episode: entry?.episodeNumber,
                    timestamp: Math.floor(new Date().getTime() / 1000) - 5,
                    format: media?.format,
                    delayed: true,
                    dub: true,
                    click_action: 'VIEW',
                    button: [{ text: 'View Anime', activation: `shiro://anime/${media?.id}` }],
                    activation: {
                        type: 'protocol',
                        launch: `shiro://anime/${media?.id}`
                    }
                })
            }
            cache.setEntry(caches.NOTIFICATIONS, 'delayedDubs', (current) => [...current, `${media?.id}:${entry.episodeNumber}:${entry.delayedUntil}`])
        }
    }

    async findNewNotifications() {
        for (const type of ['Dub', 'Sub', 'Hentai']) {
            if (type === 'Hentai' && settings.value.adult !== 'hentai') return []
            const key = `${type.toLowerCase()}Announce`
            const notifyKey = `announced${type}s`
            const airingListKey = `${type === 'Hentai' ? 'sub' : type.toLowerCase()}AiringLists`

            debug(`Checking for new ${type} Schedule notifications`)
            const newNotifications = (await feedOrNull(this[airingListKey]))?.filter(entry => (entry?.unaired && ((type !== 'Hentai' && !(entry?.media?.media?.genres || entry?.genres)?.includes('Hentai')) || (type === 'Hentai' && (entry?.media?.media?.genres || entry?.genres)?.includes('Hentai'))) && !cache.getEntry(caches.NOTIFICATIONS, notifyKey).includes(entry?.media?.media?.id || entry?.id))).map(entry => entry?.media?.media || entry)
            debug(`Found ${newNotifications?.length} new ${type} notifications`)
            // Shows seen at an earlier check without a notice (the viewer did not follow them then) are looked at again while
            // they have not started: once the viewer follows one, the notice goes out. The "announced" mark alone kept them
            // from ever being told (notFinal.js `nextUntold`). No request is made for these: only what the app already holds.
            const untoldKey = `untold${type}s`
            const unaired = ((await feedOrNull(this[airingListKey])) || []).filter(entry => entry?.unaired).map(entry => entry?.media?.media || entry).filter(media => media?.id)
            const untold = nextUntold(cache.getEntry(caches.NOTIFICATIONS, untoldKey), { unairedIds: unaired.map(media => media.id) })
            const late = unaired.filter(media => untold.includes(media.id)).map(media => ({ ...media, seenBefore: true }))
            const toldNow = []
            const leftUntold = []
            if (!newNotifications?.length && !late.length) continue
            if (settings.value[key] === 'none') continue
            if (newNotifications?.length) {
                const missingIds = [...new Set(newNotifications.map(media => media.id).filter(id => id && !cache.getMedia(id)?.id))]
                if (missingIds.length) await anilistClient.searchAllIDS({ id: missingIds })
            }
            for (const media of [...(newNotifications || []), ...late]) {
                const cachedMedia = media.seenBefore ? cache.getMedia(media.id) : (cache.getMedia(media?.id)?.id ? cache.getMedia(media.id) : await cache.requestMedia(media?.id))
                if (settings.value[key] !== 'none' && media?.id) {
                    const res = await Helper.getClient().userLists.value
                    const isFollowing = () => {
                        if (!Helper.hasList()) return false
                        const mediaList = Helper.isAniAuth()
                            ? Helper.requireUserListBuckets(res).filter(({ status }) => status === 'CURRENT' || status === 'REPEATING' || status === 'COMPLETED' || status === 'PAUSED' || status === 'PLANNING').flatMap((list) => list.entries || [])
                            : Helper.requireUserListBuckets(res).filter(({ node }) => node.my_list_status.status === Helper.statusMap('CURRENT') || node.my_list_status.is_rewatching || node.my_list_status.status === Helper.statusMap('COMPLETED') || node.my_list_status.status === Helper.statusMap('PAUSED') || node.my_list_status.status === Helper.statusMap('PLANNING'))
                        if (!mediaList) return false
                        // A list that is not AniList's names its shows by their MyAnimeList ids.
                        return (cachedMedia?.relations?.edges?.map(({ node }) => Helper.isAniAuth() ? node.id : (node.idMal ?? cache.getMedia(node.id)?.idMal)).filter(Boolean) || []).some(id => (Helper.isAniAuth() ? mediaList.map(({ media }) => media?.id) : mediaList.map(({ node }) => node.id)).includes(id))
                    }
                    const notify = (cache.getEntry(caches.NOTIFICATIONS, `last${type}`) > 0) && (settings.value[key] === 'all' || isFollowing())
                    if (notify && media.format !== 'MUSIC') {
                        queueNotification({
                            id: media?.id,
                            title: anilistClient.title(media),
                            message: `${type === 'Dub' ? 'A dub was announced' : 'Announced'}: starts ` + humanDayTime(new Date(type === 'Dub' ? media?.airingSchedule?.nodes?.[0]?.airingAt : media?.airingSchedule?.nodes?.[0]?.airingAt * 1000)) + '.',
                            icon: media?.coverImage?.medium,
                            iconXL: media?.coverImage?.extraLarge,
                            heroImg: media?.bannerImage || (media?.trailer?.id && `https://i.ytimg.com/vi/${media?.trailer?.id}/hqdefault.jpg`),
                            timestamp: Math.floor(new Date().getTime() / 1000) - 5,
                            format: media?.format,
                            dub: type === 'Dub',
                            click_action: 'VIEW',
                            button: [{ text: 'View Anime', activation: `shiro://anime/${media?.id}` }],
                            activation: {
                                type: 'protocol',
                                launch: `shiro://anime/${media?.id}`
                            }
                        })
                        toldNow.push(media.id)
                    } else if (media.format !== 'MUSIC' && !media.seenBefore) leftUntold.push(media.id)
                    if (!media.seenBefore) cache.setEntry(caches.NOTIFICATIONS, notifyKey, (current) => [...current, media?.id])
                }
            }
            const stillUntold = nextUntold(untold, { unairedIds: unaired.map(media => media.id), add: leftUntold, told: toldNow })
            if (JSON.stringify(stillUntold) !== JSON.stringify(cache.getEntry(caches.NOTIFICATIONS, untoldKey) || [])) cache.setEntry(caches.NOTIFICATIONS, untoldKey, stillUntold)
        }
    }

    /** Whether Home draws this feed's row: of the subs and the dubs, when both are there, only the one of its Audio choice. */
    #isOnHome(type) {
        const onHome = (settings.value.homeSections || []).map(([title]) => title)
        if (type === 'Hentai') return onHome.includes('Hentai Releases')
        const other = type === 'Dub' ? 'Sub' : 'Dub'
        return onHome.includes(`${type}bed Releases`) && (!onHome.includes(`${other}bed Releases`) || (type === 'Dub') === !!settings.value.preferDubs)
    }

    /** Whether new episodes of this kind are told at all, by a row or without one: dubs to a viewer who prefers them, or who has only their row on Home. */
    #wantsReleases(type) {
        return settings.value.releasesNotify?.length > 0 && (type !== 'Dub' || !!settings.value.preferDubs || this.#isOnHome('Dub'))
    }

    /**
     * Which of a feed's new episodes are still worth a notice: all since the last look, or only the last day's when that look is long
     * ago, or is the last one of a row that Home stopped showing. Asked before the new look is noted.
     * @returns {(entry: any) => boolean}
     */
    #isWorthTelling(type, now) {
        const isUnwatched = cache.getEntry(caches.NOTIFICATIONS, `checked${type}`) !== true && !this.#isOnHome(type)
        if (!isUnwatched && now - cache.getEntry(caches.NOTIFICATIONS, `last${type}`) <= LONG_AGO_SEC) return () => true
        const dayAgo = (now - DAY_SEC) * 1000
        return ({ episode }) => Math.max(new Date(episode?.airedAt).getTime() || 0, new Date(episode?.addedAt).getTime() || 0) >= dayAgo
    }

    #releaseTimer = null
    #missedCheck = false
    /** The notices of new episodes do not wait for their row on Home to be drawn. */
    checkReleasesSoon() {
        clearTimeout(this.#releaseTimer)
        this.#releaseTimer = setTimeout(() => this.checkReleases(), RELEASE_CHECK_MS)
        this.#releaseTimer.unref?.()
    }

    /** Tells what is new in the feeds already held and was not told by a row. Only a show the app does not hold yet is asked for. */
    async checkReleases() {
        this.#missedCheck = isAway()
        if (this.#missedCheck) return
        for (const type of ['Dub', 'Sub', ...(settings.value.adult === 'hentai' ? ['Hentai'] : [])]) {
            await this.#checkReleasesOf(type).catch((error) => debug(`Failed to check for new ${type} releases.`, error))
        }
    }

    async #checkReleasesOf(type) {
        const feed = await feedOrNull(this[`${type.toLowerCase()}AiredLists`])
        if (!Array.isArray(feed) || !feed.length) return
        const now = Math.floor(Date.now() / 1000)
        const told = () => toldSoFar(cache.getEntry(caches.NOTIFICATIONS, `told${type}`), cache.getEntry(caches.NOTIFICATIONS, `last${type}`), now)
        const keep = (entries) => {
            cache.setEntry(caches.NOTIFICATIONS, `told${type}`, told().with(entries))
            cache.setEntry(caches.NOTIFICATIONS, `last${type}`, now)
            cache.setEntry(caches.NOTIFICATIONS, `checked${type}`, true)
        }
        if (!(cache.getEntry(caches.NOTIFICATIONS, `last${type}`) > 0)) { // the first look tells nothing
            // Nor are the announcements of before it told, all at once.
            if (settings.value[`${type.toLowerCase()}Announce`] === 'all') cache.setEntry(caches.NOTIFICATIONS, `untold${type}s`, [])
            return keep(feed)
        }
        const fresh = feed.filter(told().isNew)
        if (!this.#wantsReleases(type)) return fresh.length ? keep(feed) : undefined
        // Noted once a day also with nothing new: the mark says when the feed was last looked at.
        if (!fresh.length) return cache.getEntry(caches.NOTIFICATIONS, `checked${type}`) !== true || now - cache.getEntry(caches.NOTIFICATIONS, `last${type}`) > DAY_SEC ? keep(feed) : undefined
        if (settings.value.preferDubs && !Array.isArray((await Promise.resolve(malDubs.dubLists?.value).catch(() => null))?.dubbed)) return // not known yet which shows have a dub
        const wanted = this.#ofRowFormats(type, fresh).filter(({ id }) => id).filter(this.#isWorthTelling(type, now))
        const ids = [...new Set(wanted.map(({ id }) => id))]
        const mediaById = new Map(ids.map((id) => [id, cache.getMedia(id)]).filter(([, media]) => media?.id))
        const missing = ids.filter((id) => !mediaById.has(id))
        const res = missing.length ? await anilistClient.searchAllIDS({ id: missing }) : null
        for (const media of (res?.data?.Page?.media || [])) if (media?.id) mediaById.set(media.id, media)
        // One AniList did not answer for stays new; one it has no answer to (hidden by the adult setting) is done with.
        const isUnanswered = missing.length > 0 && (!Array.isArray(res?.data?.Page?.media) || !!res.errors?.length || !!res.fromFallback)
        const unread = new Set(isUnanswered ? wanted.filter(({ id }) => !mediaById.has(id)) : [])
        const releases = []
        for (const { id, episode } of wanted) {
            const media = mediaById.get(id)
            if (!media || (settings.value.adult === 'none' && media.isAdult) || (settings.value.adult !== 'hentai' && media.genres?.includes('Hentai'))) continue
            if (!settings.value.preferDubs || !(await malDubs.isDubMedia(media)) || await this.#isForDubViewer(type, media)) releases.push({ ...media, episode })
        }
        const notices = await this.#releaseNotices(type, releases)
        const toldNow = told() // a row can have told some meanwhile
        for (const notice of notices) if (toldNow.isNew(wanted.find(({ id, episode }) => id === notice.id && episode.aired === notice.episode))) queueNotification(notice)
        keep(feed.filter((entry) => !unread.has(entry)))
    }

    /** The notices of new episodes, for the lists the viewer chose. @param {string} type @param {any[]} newReleases the shows, each with its feed's `episode` */
    async #releaseNotices(type, newReleases) {
        const toTell = []
        for (const media of newReleases) {
            const addedAt = Math.floor(new Date(media.episode.addedAt).getTime() / 1000)
            const notify = (!media?.mediaListEntry && settings.value.releasesNotify?.includes('NOTONLIST')) || (media?.mediaListEntry && settings.value.releasesNotify?.includes(media?.mediaListEntry?.status))
            debug(`Attempting to notify for ${media?.id}:${media?.title?.userPreferred}...`)
            if (notify && (type === 'Dub' || !settings.value.preferDubs || (media?.status === 'FINISHED' && !['CURRENT', 'REPEATING']?.includes(media?.mediaListEntry?.status)) || !(await malDubs.isDubMedia(media)) || await isSubbedProgress(media)) && media.format !== 'MUSIC') {
                toTell.push({
                    id: media?.id,
                    title: anilistClient.title(media),
                    message: media.format !== 'MOVIE' ? `Episode ${media?.episode?.aired} (${type}) aired in ${type === 'Dub' ? 'the United States' : 'Japan'}.${media?.episodes === media?.episode?.aired ? ' It is the last one of the season.' : ''}` : `The Movie (${type}) is out in cinemas in ${type === 'Dub' ? 'the United States' : 'Japan'}. Cinema releases usually take a few months to reach streaming.`,
                    icon: media?.coverImage?.medium,
                    iconXL: media?.coverImage?.extraLarge,
                    heroImg: media?.bannerImage || (media?.trailer?.id && `https://i.ytimg.com/vi/${media?.trailer?.id}/hqdefault.jpg`),
                    episode: media?.episode?.aired,
                    timestamp: addedAt,
                    format: media?.format,
                    dub: type === 'Dub',
                    click_action: 'PLAY',
                    button: [{ text: 'View Anime', activation: `shiro://anime/${media?.id}` }],
                    activation: {
                        type: 'protocol',
                        launch: `shiro://anime/${media?.id}`
                    }
                })
                debug(`Notifying for ${media?.id}:${media?.title?.userPreferred}!`)
            } else {
                debug(`Failed to notify for ${media?.id}:${media?.title?.userPreferred}:${notify}:${(type === 'Dub' || !settings.value.preferDubs || (media?.status === 'FINISHED' && !['CURRENT', 'REPEATING']?.includes(media?.mediaListEntry?.status)) || !(await malDubs.isDubMedia(media)) || await isSubbedProgress(media))}:${(media.format !== 'MUSIC')}`)
            }
        }
        return toTell
    }

    /** The feed's rows of the formats the viewer chose for it on Home. */
    #ofRowFormats(type, rows) {
        const formats = settings.value.homeSections?.find(([title]) => title === (type === 'Hentai' ? 'Hentai Releases' : `${type}bed Releases`))?.[2] || []
        return formats.length ? rows.filter((episode) => formats.includes(episode.format) && (formats.includes('TV_SHORT') || !episode.duration || (episode.duration >= 12))) : rows
    }

    /** Whether a viewer who prefers dubs hears of a dubbed show in this feed: in the dub's until they are past it, then in the sub's. */
    async #isForDubViewer(type, media) {
        if (media.status === 'FINISHED' && !['CURRENT', 'REPEATING'].includes(media.mediaListEntry?.status)) return true
        const subbed = await isSubbedProgress(media)
        return type === 'Dub' ? !subbed : subbed
    }

    async getFeed(feed) {
        let res = {}
        try {
            res = await fetch(`${atob('aHR0cHM6Ly9yYXcuZ2l0aHVidXNlcmNvbnRlbnQuY29tL1JvY2tpbkNoYW9zL0FuaVNjaGVkdWxlL21hc3Rlci9yYXc=')}/${feed}.json`, { method: 'GET', cache: 'no-cache', signal: AbortSignal.timeout(10_000) })
        } catch (e) {
            if (!res || res.status !== 404) throw e
        }
        if (!res.ok && (res.status === 429 || (res.status >= 500 && res.status <= 504))) throw res
        let json = null
        try {
            json = await res.json()
        } catch (error) {
            if (res.ok) printError('Search Failed', 'Failed to fetch the anime schedule(s)!', error)
        }
        if (!res.ok) {
            if (json) {
                for (const error of json?.errors || []) printError('Search Failed', 'Failed to fetch the anime schedule(s)!', error)
            } else printError('Search Failed', 'Failed to fetch the anime schedule(s)!', res)
        }
        // An error answer's JSON body (e.g. {"error":"..."} on a 404) is not a feed: stored as one, the lists' .map/.filter throw.
        if (!json || !res.ok) throw res
        return json
    }

    async feedFromManifest(type, schedule = false) {
      const manifest = await this.manifestChanged()
      const feed = `${type.toLowerCase()}${!schedule ? '-episode-feed' : '-schedule'}`
      const cachedSchedule = await cache.cachedEntry(caches.QUERY_RSS, `${feed}`, true)
      if (!cachedSchedule || manifest.force || (manifest.changed && (manifest.previousManifest?.[type === 'sub' ? 'subbed' : type === 'dub' ? 'dubbed' : 'hentai']?.[schedule ? 'schedule' : 'episodes'] !== manifest.currentManifest?.[type === 'sub' ? 'subbed' : type === 'dub' ? 'dubbed' : 'hentai']?.[schedule ? 'schedule' : 'episodes']))) {
        return this.feedChanged(type, schedule, false, manifest)
      }
      return cachedSchedule
    }

    manifestCache = null
    manifestChanged() {
        const now = Date.now()
        if (this.manifestCache && this.manifestCache.expiry > now) return this.manifestCache.promise
        const promise = (async () => {
          const previousManifest = structuredClone(await this.lastUpdated.value)
          let lastUpdated
            try {
                lastUpdated = await this.getFeed('last-updated')
            } catch (error) {
                if (previousManifest) {
                    debug(`Failed to request last updated manifest, this is likely due to an outage... falling back to cached data.`)
                    return { changed: false }
                } else {
                    debug(`Failed to request last updated manifest, this is likely due to an outage and no cached data was found... allowing attempts to fetch direct from source.`)
                    return { changed: true, force: true }
                }
            }
            const normalizeManifest = (m) => {
                if (!m || settings.value.adult === 'hentai') return m
                const { hentai, ...rest } = m
                return rest
            }
            if (!equal(normalizeManifest(previousManifest), normalizeManifest(lastUpdated))) {
                return { changed: true, previousManifest, currentManifest: lastUpdated  }
            }
            return { changed: false }
        })().catch((error) => {
            const fallback = { changed: true, force: true }
            if (this.manifestCache) this.manifestCache.promise = Promise.resolve(fallback)
            debug(`Failed to request last updated manifest, this is likely due to an outage and no cached data was found... allowing attempts to fetch direct from source.`, error)
            return fallback
        })
        this.manifestCache = { promise, expiry: now + 60_000 }
        return promise
    }

    _lastUpdatedLock = Promise.resolve()
    async feedChanged(type, schedule = false, updateStore = true, manifest = null) {
        const feed = `${type.toLowerCase()}${!schedule ? '-episode-feed' : '-schedule'}`
        let content
        // The download failed and the older copy stands in: the new version is then not recorded as seen (notFinal.js `seenStamp`).
        let fromOldCopy = false
        try {
            content = await this.getFeed(`${feed}`)
        } catch (error) {
            const cachedEntry = await cache.cachedEntry(caches.QUERY_RSS, `${feed}`, true)
            if (cachedEntry) {
                debug(`Failed to request RSS schedule for ${feed}, this is likely due to an outage... falling back to cached data.`)
                content = cachedEntry
                fromOldCopy = true
            }
            else throw error
        }
        // The list held now, null when it failed to load: a good answer then takes its place.
        const res = !schedule && updateStore ? await feedOrNull(this[`${type.toLowerCase()}AiredLists`]) : null
        const isNew = !res || JSON.stringify(content) !== JSON.stringify(res)
        if (isNew) {
            if (!schedule && updateStore) this[`${type.toLowerCase()}AiredLists`].value = content
            cache.cacheEntry(caches.QUERY_RSS, `${feed}`, { mappings: true }, content, Date.now() + 315_000)
        }
        // A new version with the same content was read too: unrecorded, it was downloaded again at every check.
        if (manifest?.currentManifest) {
            const feedKey = type.toLowerCase() === 'sub' ? 'subbed' : type.toLowerCase() === 'dub' ? 'dubbed' : 'hentai'
            const dataKey = schedule ? 'schedule' : 'episodes'
            this._lastUpdatedLock = this._lastUpdatedLock.then(async () => {
                const previousManifest = (await this.lastUpdated.value) || {}
                if (!previousManifest[feedKey]) previousManifest[feedKey] = {}
                previousManifest[feedKey][dataKey] = seenStamp(previousManifest[feedKey][dataKey], manifest.currentManifest[feedKey]?.[dataKey], { fromOldCopy })
                this.lastUpdated.value = Promise.resolve(previousManifest)
            })
            await this._lastUpdatedLock
        }
        return isNew ? content : null
    }

    getMediaForRSS(page, perPage, type, { homeRow = false } = {}) {
        const res = this._getMediaForRSS(page, perPage, type, homeRow)
        res.catch(error => {
            toast.error('Schedule not loaded', {
                raw: error,
                description: 'The schedule could not be loaded. Try again in a minute.'
            })
            debug(`Failed to load media for home feed for ${type}`, error.stack)
        })
        return Array.from({ length: perPage }, (_, i) => ({ type: 'episode', data: this.fromPending(res, i) }))
    }

    async _getMediaForRSS(page, perPage, type, homeRow = false) {
        debug(`Getting media for schedule feed (${type}) page ${page} perPage ${perPage}`)
        if (type === 'Hentai' && !this.#hentaiLoaded) {
            this.#hentaiLoaded = true
            const p = this.feedFromManifest('hentai')
            p.catch((error) => debug('Failed to load the hentai episode feed, this is likely a temporary connection issue.', error))
            this.hentaiAiredLists.value = p
        }
        const currentTime = Math.floor(Date.now() / 1000)
        const feed = (await this[`${type.toLowerCase()}AiredLists`].value) || []
        let res = this.#ofRowFormats(type, feed)
        if (settings.value.preferDubs) {
            const filteredRes = await Promise.all(res.map(async episode => {
                if (!(await malDubs.isDubMedia(episode))) return true
                const cached = await cache.requestMedia(episode.id)
                if (!cached) return true
                return this.#isForDubViewer(type, cached)
            }))
            res = res.filter((_, index) => filteredRes[index])
        }
        const chineseMode = homeRow ? settings.value.chineseAnime : 'all'
        const cacheKey = `${page}-${perPage}-${homeRow ? 'home' : 'full'}`
        const cachedAiredLists = this[`${type.toLowerCase()}AiredListsCache`].value[cacheKey]
        const paginatedLists = res.slice((page - 1) * perPage, page * perPage) || []
        const ids = paginatedLists.map(({ id }) => id).filter(Boolean)

        hasNextPage.value = ids?.length === perPage
        if (!ids.length) return {}

        if (cachedAiredLists && cachedAiredLists.chineseAnime === chineseMode && JSON.stringify(cachedAiredLists.airedLists) === JSON.stringify(res)) return cachedAiredLists.results
        debug(`Episode Feed (${type}) has changed, updating`)

        const lastNotifiedForMissed = cache.getEntry(caches.NOTIFICATIONS, `last${type}`)
        const wantMissed = this.#wantsReleases(type) && lastNotifiedForMissed > 0
        const isWorthTelling = this.#isWorthTelling(type, currentTime)
        const told = () => toldSoFar(cache.getEntry(caches.NOTIFICATIONS, `told${type}`), cache.getEntry(caches.NOTIFICATIONS, `last${type}`), currentTime)
        const toldBefore = told()
        const missedIDS = wantMissed
            ? res.filter(toldBefore.isNew).filter(isWorthTelling).filter(media => !ids.includes(media.id)).sort((a, b) => new Date(b.episode.addedAt) - new Date(a.episode.addedAt)).slice(0, 300).map(media => media.id).filter(Boolean)
            : []
        const cachedMissedById = new Map()
        const uncachedMissedIDS = []
        for (const id of new Set(missedIDS)) {
            const cached = cache.getMedia(id)
            if (cached?.id) {
                const blockedAdult = settings.value.adult === 'none' && cached.isAdult
                const blockedHentai = settings.value.adult !== 'hentai' && cached.genres?.includes('Hentai')
                if (!blockedAdult && !blockedHentai) cachedMissedById.set(id, cached)
            } else {
                uncachedMissedIDS.push(id)
            }
        }
        const medias = await anilistClient.searchAllIDS({ id: Array.from(new Set([...ids, ...uncachedMissedIDS])) })
        if (!medias?.data && medias?.errors) throw medias.errors[0]

        const mediaById = new Map(cachedMissedById)
        for (const media of (medias?.data?.Page?.media || [])) {
            if (media?.id) mediaById.set(media.id, media)
        }
        const missedIdSet = new Set(missedIDS)
        const items = {
            ...medias,
            data: {
                ...medias.data,
                Page: {
                    ...medias.data.Page,
                    media: paginatedLists.map(({ id, episode }) => ({
                        ...mediaById.get(id),
                        episode
                    }))
                }
            }
        }
        const combinedItems = {
            ...medias,
            data: {
                ...medias.data,
                Page: {
                    ...medias.data.Page,
                    media: [
                        ...items.data.Page.media,
                        ...res.filter(({ id }) => missedIdSet.has(id)).filter(({ id, episode }) => !paginatedLists.some(item => item.id === id && item.episode === episode)).map(({ id, episode }) => ({
                            ...mediaById.get(id),
                            episode
                        }))
                    ]
                }
            }
        }

        // Filter out undefined media (adult/hentai disabled) and hidden Chinese anime on the home screen.
        items.data.Page.media = items.data.Page.media.filter(entry => entry && entry.id && (!homeRow || !shouldHideChineseAnime(entry, chineseMode)))
        combinedItems.data.Page.media = combinedItems.data.Page.media.filter(entry => entry && entry.id)

        const results = this.structureResolveResults(items, type)
        if (type === 'Dub' || type === 'Sub' || type === 'Hentai') {
            if (type === 'Hentai' && settings.value.adult !== 'hentai') return []
            const lastNotified = cache.getEntry(caches.NOTIFICATIONS, `last${type}`)
            const newReleases = combinedItems?.data?.Page?.media?.filter(toldBefore.isNew)
            debug(`Found ${newReleases?.length} new ${type} releases, notifying...`)
            const toTell = newReleases && wantMissed ? await this.#releaseNotices(type, newReleases.filter(isWorthTelling)) : []
            // Home and the full page can read the same feed at once: what the other one told meanwhile is not told again.
            const toldNow = told()
            for (const notification of toTell) if (toldNow.isNew(newReleases.find(({ id, episode }) => id === notification.id && episode.aired === notification.episode))) queueNotification(notification)
            if ((newReleases?.length > 0) || (lastNotified <= 1)) {
                // A new one whose show AniList did not answer for was not looked at: it stays new.
                const unread = new Set(wantMissed ? res.filter(entry => toldBefore.isNew(entry) && isWorthTelling(entry) && !newReleases.some(({ id, episode }) => id === entry.id && episode === entry.episode)) : [])
                cache.setEntry(caches.NOTIFICATIONS, `told${type}`, toldNow.with(feed.filter(entry => !unread.has(entry))))
                cache.setEntry(caches.NOTIFICATIONS, `last${type}`, currentTime)
            }
        }

        this[`${type.toLowerCase()}AiredListsCache`].value[cacheKey] = {
            airedLists: res,
            chineseAnime: chineseMode,
            results
        }

        return results
    }

    async structureResolveResults (items, type) {
        const results = items?.data?.Page?.media?.map((media) => ({ media, episode: media.episode.aired, date: new Date(media.episode.airedAt) }))
        return results.filter(result => result.media && result.media.id).map(async (result) => {
            const res = {
                ...result,
                parseObject: {
                    language: (type === 'Dub' ? 'English' : 'Japanese')
                },
                episodeData: undefined,
                onclick: undefined
            }
            try {
                res.episodeData = (await getEpisodeMetadataForMedia(res.media))?.[res.episode]
            } catch (error) {
                debug(`Warn: failed fetching episode metadata for ${res.media.title?.userPreferred} episode ${res.episode}: ${error.stack} on feed (${type})`, error)
            }
            res.onclick = () => {
                handlePlay(res.media?.id, res.episode, true)
                return true
            }
            if (res.media?.format === 'MOVIE' && (res.media?.episodes ?? 0) <= 1) delete res.episode
            return res
        })
    }

    async fromPending (result, i) {
        const array = await result
        return array?.[i]
    }
}

export const animeSchedule = new AnimeSchedule()

/**
 * A feed's list, or null when the feed failed to load (the app offline at start): for readers that then show no dub or airing
 * information. The stores keep the rejection for the Home rows, which show their own error; a reader that only awaits the store
 * threw once per card or per episode row.
 * @param {{ value: any }} store one of animeSchedule's list stores
 */
export const feedOrNull = (store) => Promise.resolve(store.value).catch(() => null)
