<script context='module'>
  import SoftModal from '@/components/modals/SoftModal.svelte'
  import TorrentResults from '@/modals/torrent/components/ReleaseSearch.svelte'
  import { findInCurrent, nowPlaying, files as currentFiles } from '@/components/MediaHandler.svelte'
  import { page, modal } from '@/modules/navigation.js'
  import { tryPlayRemoteEpisode } from '@/modules/remoteServer/client.js'
  import { tvCastBrowseMode, onlineTvDevices } from '@/modules/remoteServer/tvCast.js'
  import { SUPPORTS } from '@/modules/support.js'

  export function playAnime (media, episode = 1, force = false) {
    episode = Number(episode)
    episode = isNaN(episode) ? 1 : episode
    const castingToTv = !SUPPORTS.isTV && tvCastBrowseMode.value && (onlineTvDevices.value?.length > 0)
    if (!force && !castingToTv && nowPlaying.value?.media?.id === media?.id && Number(nowPlaying.value?.episode) === episode && currentFiles.value?.length > 0) {
      page.navigateTo(page.PLAYER)
      return
    }
    if (!force && !castingToTv && findInCurrent({ media, episode })) {
      page.navigateTo(page.PLAYER)
      return
    }
    if (!force && !castingToTv && tryPlayRemoteEpisode(media, episode)) {
      return
    }
    modal.open(modal.TORRENT_MENU, { media, episode })
  }
</script>

<script>
  function close () {
    modal.close(modal.TORRENT_MENU)
  }
  // Retain search data across SoftModal's 210ms close fade-out so TorrentResults never reads undefined.data.
  let activeSearch = null
  $: if ($modal[modal.TORRENT_MENU]?.data) activeSearch = $modal[modal.TORRENT_MENU].data
</script>

<SoftModal class='torrent-modal-sheet m-0 w-full wm-1150 h-full pt-0 mx-20' bind:showModal={$modal[modal.TORRENT_MENU]} {close} id={modal.TORRENT_MENU}>
  {#if activeSearch}
    <TorrentResults search={activeSearch} {close} />
  {/if}
</SoftModal>

<style>
  :global(.torrent-modal-sheet) {
    background: var(--surface-card) !important;
    border: 1px solid var(--hairline-control);
    border-radius: var(--radius-modal, 0.75rem) !important;
    box-shadow: var(--tip-shadow);
  }
  @media (max-width: 575px) {
    :global(.torrent-modal-sheet) {
      margin-left: 0 !important;
      margin-right: 0 !important;
      border: 0 !important;
      border-radius: 0 !important;
      box-shadow: none !important;
    }
  }
  :global(:root.phone) :global(.torrent-modal-sheet) {
    z-index: 90 !important;
    margin-left: 0 !important;
    margin-right: 0 !important;
    border: 0 !important;
    border-radius: 0 !important;
    box-shadow: none !important;
    padding: 0 !important;
    background: var(--phone-bg, var(--dark-color)) !important;
  }
</style>