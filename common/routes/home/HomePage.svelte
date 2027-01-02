<script>
  import HomeSection from '@/routes/home/components/HomeSection.svelte'
  import ReleasesHomeSection from '@/routes/home/components/ReleasesHomeSection.svelte'
  import Banner from '@/components/banner/Banner.svelte'
  import SeasonalSections from '@/routes/home/components/SeasonalSections.svelte'
  import { anilistClient, currentSeason, currentYear } from '@/modules/providers/anilist/anilist.js'
  import { settings } from '@/modules/settings.js'
  import { isHiddenByAdult } from '@/modules/anime/adultContent.js'
  import { manager as _manager, sections, hasListRows } from '@/modules/sections.js'
  import { page, homeHeroOverlay } from '@/modules/navigation.js'
  import { writable } from 'simple-store-svelte'
  import { onMount, onDestroy } from 'svelte'
  import { status } from '@/modules/networking.js'
  import { catchUpCards, todayCards, airingCards } from '@/modules/seasonal/stores.js'
  import { sortCatchUpCards } from '@/modules/seasonal/grab/sortCatchUp.js'
  import { remoteHandoffState } from '@/modules/remoteServer/client.js'
  import { dismissedHandoffAt } from '@/modules/remoteServer/tvCast.js'
  import { isHandoffActive } from '@/modules/remoteServer/handoffCard.js'
  import { mediaCache } from '@/modules/cache.js'
  import { SUPPORTS } from '@/modules/support.js'

  const manager = _manager
  let scroller = null

  function syncHeroOverlay () {
    homeHeroOverlay.set((scroller?.scrollTop || 0) < 48)
  }

  onMount(() => {
    syncHeroOverlay()
  })
  onDestroy(() => {
    if (page.value !== page.HOME) homeHeroOverlay.set(false)
  })

  let newestAsked = 0
  const bannerData = writable(getTitles())
  // Refresh the banner every 5 minutes while Home is shown; the page is re-created on every visit, so the timer stops with it.
  const bannerRefresh = setInterval(() => getTitles(true), 5 * 60 * 1_000)
  onDestroy(() => clearInterval(bannerRefresh))
  // Back online: the banner asked for while offline is asked for again (the rows reload in sections.js).
  let wasOffline = /offline/i.test(status.value)
  onDestroy(status.subscribe((value) => {
    const offline = /offline/i.test(value)
    if (wasOffline && !offline) getTitles(true).catch(() => {})
    wasOffline = offline
  }))

  // Refresh banner when the Chinese anime or adult-content filter changes.
  let lastChineseAnime = $settings.chineseAnime
  let lastAdult = $settings.adult
  $: if ($settings.chineseAnime !== lastChineseAnime || $settings.adult !== lastAdult) {
    lastChineseAnime = $settings.chineseAnime
    lastAdult = $settings.adult
    getTitles(true).catch(() => {})
  }

  async function getTitles(refresh) {
    const asked = ++newestAsked
    const res = anilistClient.search({ method: 'Search', filterChinese: true, ...(settings.value.adult === 'hentai' && settings.value.hentaiBanner ? { genre: ['Hentai'] } : {}), sort: 'TRENDING_DESC', perPage: 50, ...(settings.value.adult !== 'hentai' || !settings.value.hentaiBanner ? { season: currentSeason } : {}), year: currentYear, status_not: 'NOT_YET_RELEASED' })
    if (refresh) {
      const renderData = await res
      if (asked === newestAsked) bannerData.set(Promise.resolve(renderData)) // an older answer that comes late changes nothing
    }
    else return res
  }

  // Rows the Seasonal sections above already show: its Continue Watching (signed in), and signed out its Airing, which is the
  // season's popular shows that are airing (no two rows with the same list). All Time Popular is retired from Home.
  $: replaced = new Set(['All Time Popular', $hasListRows ? 'Continue Watching' : 'Popular This Season'])

  // Merge Subbed Releases + Dubbed Releases into one row behind a remembered Sub/Dub switch when both are present.
  // The rows are made anew when the viewer's own or their order change (sections.js): what is drawn from them follows. A number, as a
  // list counts as changed every time a row tells it something.
  let rowsMade = 0
  onDestroy(sections.subscribe(() => { rowsMade++ }))
  $: subReleases = (rowsMade, manager.sections.find((s) => s?.title === 'Subbed Releases' && !s.hide))
  $: dubReleases = (rowsMade, manager.sections.find((s) => s?.title === 'Dubbed Releases' && !s.hide))
  $: mergeReleases = !!(subReleases && dubReleases)
  $: singleRelease = !mergeReleases ? (subReleases || dubReleases || null) : null
  $: hasSlottedReleases = !!(mergeReleases || singleRelease)

  $: isSkipped = (section) => !section || section.hide || replaced.has(section.title) || (hasSlottedReleases && (section.title === 'Subbed Releases' || section.title === 'Dubbed Releases'))

  // Lead the hero banner with the active handoff or top Continue Watching show (rotates naturally with the other featured shows).
  $: activeHeroHandoff = isHandoffActive($remoteHandoffState, {
    dismissedAt: $dismissedHandoffAt
  }) && !isHiddenByAdult($mediaCache[Number($remoteHandoffState?.mediaId)], $settings.adult) ? $remoteHandoffState : null
  $: heroCatchUpLead = (() => {
    if (activeHeroHandoff?.mediaId) {
      const id = Number(activeHeroHandoff.mediaId)
      const fromCache = $mediaCache[id]
      if (fromCache) return fromCache
      const fromCard = ($catchUpCards || []).find((c) => Number(c?.media?.id) === id)
        || ($todayCards || []).find((c) => Number(c?.media?.id) === id)
        || ($airingCards || []).find((c) => Number(c?.media?.id) === id)
      if (fromCard?.media) return fromCard.media
    }
    const sorted = sortCatchUpCards($catchUpCards || [], {
      mode: $settings.seasonal?.catchUpSort || 'recent',
      pinDownloaded: !SUPPORTS.isTV
    })
    const top = sorted.map((card) => card?.media?.id ? ($mediaCache[card.media.id] || card.media) : card?.media).find((m) => m && !isHiddenByAdult(m, $settings.adult)) || null
    return top
  })()
</script>

<div class='bg-dark h-full w-full overflow-y-scroll root overflow-x-hidden' bind:this={scroller} on:scroll={syncHeroOverlay}>
  <Banner data={$bannerData} leadMedia={heroCatchUpLead} />
  <div class='home-body'>
    <!-- One Home for everyone (owner 2026-11-10): the banner, adaptive top sections (Today / Continue Watching / New episodes), then discovery rows. -->
    <SeasonalSections hasReleases={hasSlottedReleases}>
      <svelte:fragment slot='releases'>
        {#key rowsMade}
          {#if mergeReleases}
            <ReleasesHomeSection subSection={subReleases} dubSection={dubReleases} index={0} />
          {:else if singleRelease}
            <svelte:component this={singleRelease.component || HomeSection} bind:opts={singleRelease} index={0} />
          {/if}
        {/key}
      </svelte:fragment>
    </SeasonalSections>
    <div class='d-flex flex-column h-full w-full mt-15'>
      <!-- A row reads its cards once, when it is drawn: with new rows it kept the old row's cards under the new one's title. -->
      {#key rowsMade}
        {#each manager.sections as section, i (i)}
          {#if !isSkipped(section)}
            <svelte:component this={section.component || HomeSection} bind:opts={section} index={i} />
          {/if}
        {/each}
      {/key}
    </div>
  </div>
</div>

<style>
  @media (min-width: 769px) {
    :global(:root:not(.phone)) .home-body {
      padding-left: var(--sidebar-minimised);
    }
  }
  /* Native Android TV: keep the lowest row comfortably clear of the bottom overscan & TvRemoteHint pill. */
  :global(:root.tv) .home-body {
    padding-bottom: 6.5rem;
  }
</style>