<script>
  import HomeSection from '@/routes/home/components/HomeSection.svelte'
  import Banner from '@/components/banner/Banner.svelte'
  import SeasonalSections from '@/routes/home/components/SeasonalSections.svelte'
  import Helper from '@/modules/providers/helper.js'
  import { anilistClient, currentSeason, currentYear } from '@/modules/providers/anilist/anilist.js'
  import { settings } from '@/modules/settings.js'
  import { manager as _manager } from '@/modules/sections.js'
  import { writable } from 'simple-store-svelte'
  import { onDestroy } from 'svelte'
  import { status } from '@/modules/networking.js'

  const manager = _manager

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

  async function getTitles(refresh) {
    const res = anilistClient.search({ method: 'Search', ...(settings.value.adult === 'hentai' && settings.value.hentaiBanner ? { genre: ['Hentai'] } : {}), sort: 'TRENDING_DESC', perPage: 50, onList: false, ...(settings.value.adult !== 'hentai' || !settings.value.hentaiBanner ? { season: currentSeason } : {}), year: currentYear, status_not: 'NOT_YET_RELEASED' })
    if (refresh) {
      const renderData = await res
      bannerData.set(Promise.resolve(renderData))
    }
    else return res
  }

  // Rows the Seasonal sections above already show: its Continue Watching (signed in), and signed out its Airing, which is the
  // season's popular shows that are airing (no two rows with the same list).
  const replaced = new Set(Helper.isAuthorized() ? ['Continue Watching'] : ['Popular This Season'])

  const isPreviousRSS = (i) => {
    let index = i - 1
    while (index >= 0) {
      if (!manager.sections[index]?.hide) return manager.sections[index]?.isRSS ?? false
      else if ((index - 1 >= 0) && manager.sections[index - 1]?.isRSS) return true
      index--
    }
    return false
  }
</script>

<div class='h-full w-full overflow-y-scroll root overflow-x-hidden'>
  <Banner data={$bannerData} />
  <!-- One Home for everyone (owner 2026-11-10): the banner, the Seasonal sections, then the original's rows. -->
  <SeasonalSections />
  <div class='d-flex flex-column h-full w-full mt-15'>
    {#each manager.sections as section, i (i)}
      {#if !section.hide && !replaced.has(section.title)}
        <svelte:component this={section.component || HomeSection} bind:opts={section} index={i} lastEpisode={isPreviousRSS(i)}/>
      {/if}
    {/each}
  </div>
</div>