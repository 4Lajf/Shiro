<script>
  import FullBanner from '@/components/banner/FullBanner.svelte'
  import BannerSk from '@/components/skeletons/BannerSk.svelte'
  import ErrorCard from '@/components/cards/ErrorCard.svelte'
  import { settings } from '@/modules/settings.js'
  import { buildBannerMediaList, selectBannerCandidates } from '@/components/banner/bannerList.js'
  export let data
  export let leadMedia = null

  let resolvedRes = null
  let loading = true
  let shuffledTrending = []
  let activePromise = null

  $: if (data !== activePromise) {
    activePromise = data
    loading = true
    Promise.resolve(data).then((res) => {
      if (activePromise !== data) return
      resolvedRes = res
      shuffledTrending = res?.errors
        ? []
        : selectBannerCandidates(res?.data?.Page?.media || [], {
            allowCoverFallback: settings.value.adult === 'hentai' && Boolean(settings.value.hentaiBanner),
            count: 6
          })
      loading = false
    }).catch((err) => {
      if (activePromise !== data) return
      resolvedRes = { errors: [err] }
      shuffledTrending = []
      loading = false
    })
  }

  $: mediaList = buildBannerMediaList(shuffledTrending, leadMedia, { maxItems: 5 })
  $: leadMediaId = leadMedia?.id ? Number(leadMedia.id) : null
</script>

<div class='w-full banner-shell position-relative'>
  {#if loading}
    <BannerSk />
  {:else if mediaList.length}
    <FullBanner {mediaList} {leadMediaId} />
  {:else}
    <ErrorCard promise={resolvedRes?.errors ? resolvedRes : null} />
  {/if}
</div>

<style>
  .banner-shell {
    height: 44rem;
  }
  @media (min-width: 769px) {
    .banner-shell {
      height: clamp(46rem, 56vh, 72rem);
    }
  }
  :global(:root.phone) .banner-shell {
    height: calc(404px + var(--safe-area-top, 0px));
  }
  @media (max-height: 500px) and (orientation: landscape) {
    :global(:root.phone) .banner-shell {
      height: clamp(196px, 54vh, 232px);
    }
  }
</style>