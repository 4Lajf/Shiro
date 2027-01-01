<script>
  /**
   * "Auto-download episodes" / "Stop auto-downloading" for one show (modules/seasonal/grab/whenAvailableCore.js has the rules and
   * wording). One component for its places: the release window of an episode with nothing to download, and the show's page.
   */
  import { createEventDispatcher } from 'svelte'
  import { settings } from '@/modules/settings.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { askedFrom, coveredByList, WHEN_AVAILABLE_WORDS } from '@/modules/seasonal/grab/whenAvailableCore.js'
  import { askWhenAvailable, stopWhenAvailable } from '@/modules/seasonal/grab/whenAvailable.js'
  import { episodeZeroVersion, fileEpisode, firstEpisode } from '@/modules/anime/nextEpisode.js'
  import { adultRefused } from '@/modules/seasonal/grab/waitingForRelease.js'
  import { click } from '@/modules/lib/click.js'
  import { KEEPS_DOWNLOAD_RECORDS } from '@/modules/bridgeShiro.js'

  /** The show (AniList media). */
  export let media
  /** The episode the place is about; none on the show's page (the next episode to air, else the first). */
  export let episode = null
  /** The episode has aired and has nothing to download now. */
  export let aired = false
  /** Whether the place offers the button when the show is not asked for yet. The show's page decides by itself (`offer` unset). */
  export let offer = undefined

  const dispatch = createEventDispatcher()

  $: seasonal = $settings.seasonal || {}
  $: asked = askedFrom(seasonal.perShow, media?.id) != null
  // Not offered for a show the adult-content setting refuses: nothing is waited for or downloaded for it (waitingForRelease.js),
  // so the button would do nothing. (`$settings` is read so the line follows the setting.)
  $: refused = ($settings.adult, adultRefused(media?.id, media))
  $: offered = !refused && (offer !== undefined
    ? !!offer
    : !coveredByList({ status: media?.mediaListEntry?.status || null, automatic: !!seasonal.autoGrab }))
  // The show's own number, a prologue's 0 included; the next one to air is AniList's count.
  $: nextToAir = Number(media?.nextAiringEpisode?.episode) || 0
  $: from = episode != null && episode !== '' && Number(episode) >= 0
    ? Number(episode)
    : ($episodeZeroVersion, nextToAir ? fileEpisode(nextToAir, media?.id) : firstEpisode(media?.id))

  function ask () {
    askWhenAvailable({ anilistId: media.id, episode: from, title: anilistClient.title(media) || null, aired })
    dispatch('change', { asked: true })
  }
  function stop () {
    stopWhenAvailable(media.id)
    dispatch('change', { asked: false })
  }
</script>

{#if media?.id && KEEPS_DOWNLOAD_RECORDS}
  {#if asked}
    <button type='button' class='ui-btn ui-btn-ghost ui-btn-sm' use:click={stop}><slot name='icon' {asked} /><span>{WHEN_AVAILABLE_WORDS.stop}</span></button>
  {:else if offered}
    <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' use:click={ask}><slot name='icon' {asked} /><span>{WHEN_AVAILABLE_WORDS.ask}</span></button>
  {/if}
{/if}
