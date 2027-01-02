<script>
  import FullBanner from '@/components/banner/FullBanner.svelte'
  import BannerSk from '@/components/skeletons/BannerSk.svelte'
  import ErrorCard from '@/components/cards/ErrorCard.svelte'
  import { settings } from '@/modules/settings.js'
  import { modal } from '@/modules/navigation.js'
  import { buildBannerMediaList, selectBannerCandidates } from '@/components/banner/bannerList.js'
  export let data
  export let leadMedia = null

  let resolvedRes = null
  let loading = true
  let shuffledTrending = []
  let activePromise = null
  /** An answer whose shows are not in the banner yet. */
  let waiting = null
  /** The viewer's focus or moving mouse is on the banner. */
  let held = false
  let onScreen = true
  let visibilityState

  $: if (data !== activePromise) {
    const asked = data // `data` is the newest one by the time an answer comes
    activePromise = asked
    Promise.resolve(asked).catch((err) => ({ errors: [err] })).then((res) => {
      if (activePromise === asked) waiting = res
    })
  }

  // Home asks again every few minutes. Other shows come only while nobody is on the banner and it can be seen: they took the button
  // under a remote's focus away, and the next press started another show. They wait until then.
  $: takeWaiting(waiting, held, !onScreen || visibilityState === 'hidden' || Object.keys($modal || {}).length > 0)

  function takeWaiting (res, held, isCovered) {
    if (!res || (shuffledTrending.length && (held || isCovered))) return
    waiting = null
    loading = false
    if (res.errors && shuffledTrending.length) return // the shows there are stay
    resolvedRes = res
    shuffledTrending = res.errors
      ? []
      : selectBannerCandidates(res.data?.Page?.media || [], {
          allowCoverFallback: settings.value.adult === 'hentai' && Boolean(settings.value.hentaiBanner),
          count: 6
        })
  }

  function watchOnScreen (node) {
    const observer = new IntersectionObserver((entries) => { onScreen = entries[entries.length - 1].isIntersecting })
    observer.observe(node)
    return { destroy: () => observer.disconnect() }
  }

  $: mediaList = buildBannerMediaList(shuffledTrending, leadMedia, { maxItems: 5 })
  $: leadMediaId = leadMedia?.id ? Number(leadMedia.id) : null
</script>

<svelte:document bind:visibilityState />

<div class='w-full banner-shell position-relative' use:watchOnScreen>
  {#if loading}
    <BannerSk />
  {:else if mediaList.length}
    <FullBanner {mediaList} {leadMediaId} bind:held />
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
    height: calc(392px + var(--safe-area-top, 0px));
  }
  @media (max-height: 500px) and (orientation: landscape) {
    :global(:root.phone) .banner-shell {
      height: clamp(196px, 54vh, 232px);
    }
  }
</style>