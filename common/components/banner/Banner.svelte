<script>
  import FullBanner from '@/components/banner/FullBanner.svelte'
  import BannerSk from '@/components/skeletons/BannerSk.svelte'
  import ErrorCard from '@/components/cards/ErrorCard.svelte'
  import { settings } from '@/modules/settings.js'
  export let data

  function shuffle (media) {
    const array = media.filter(media => media.bannerImage || media.trailer?.id || (settings.value.adult === 'hentai' && settings.value.hentaiBanner && media.coverImage?.extraLarge)) // filter entries that shouldn't be considered first.
    let currentIndex = (array.length >= 10 ? 10 : array.length) // We only need the first 10 entries, anything else wouldn't really be high in popularity.
    let randomIndex
    while (currentIndex > 0) {
      randomIndex = Math.floor(Math.random() * currentIndex--);
      [array[currentIndex], array[randomIndex]] = [array[randomIndex], array[currentIndex]]
    }
    return array
  }

  function shuffleAndFilter (media) {
    return shuffle(media).slice(0, 5)
  }
</script>

<div class='w-full banner-shell position-relative'>
  {#await data}
    <BannerSk />
  {:then res}
    <!-- No show with a banner (or nothing came back, as offline): the banner had nothing to show and threw reading its description. -->
    {@const mediaList = res?.errors ? [] : shuffleAndFilter(res?.data?.Page?.media?.filter(media => media) || [])}
    {#if mediaList.length}
      <FullBanner {mediaList} />
    {:else}
      <ErrorCard promise={res?.errors ? res : null} />
    {/if}
  {/await}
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
    height: 372px;
  }
  @media (max-height: 500px) and (orientation: landscape) {
    :global(:root.phone) .banner-shell {
      height: clamp(220px, 68vh, 270px);
    }
  }
</style>