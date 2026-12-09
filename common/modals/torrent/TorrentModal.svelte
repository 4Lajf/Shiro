<script context='module'>
  import SoftModal from '@/components/modals/SoftModal.svelte'
  import TorrentResults from '@/modals/torrent/components/ReleaseSearch.svelte'
  import { findInCurrent } from '@/components/MediaHandler.svelte'
  import { page, modal } from '@/modules/navigation.js'
  import { tryPlayRemoteEpisode } from '@/modules/remoteServer/client.js'

  export function playAnime (media, episode = 1, force = false) {
    episode = Number(episode)
    episode = isNaN(episode) ? 1 : episode
    if (!force && findInCurrent({ media, episode })) {
      page.navigateTo(page.PLAYER)
      return
    }
    if (!force && tryPlayRemoteEpisode(media, episode)) {
      return
    }
    modal.open(modal.TORRENT_MENU, { media, episode })
  }
</script>

<script>
  function close () {
    modal.close(modal.TORRENT_MENU)
  }
</script>

<SoftModal class='torrent-modal-sheet m-0 w-full wm-1150 h-full rounded bg-very-dark pt-0 mx-20' bind:showModal={$modal[modal.TORRENT_MENU]} {close} id={modal.TORRENT_MENU}>
  <TorrentResults search={modal.value[modal.TORRENT_MENU].data} {close} />
</SoftModal>

<style>
  @media (max-width: 575px) {
    :global(.torrent-modal-sheet) {
      margin-left: 0 !important;
      margin-right: 0 !important;
      border-radius: 0 !important;
    }
  }
  :global(:root.phone) :global(.torrent-modal-sheet) {
    z-index: 90 !important;
    padding-top: max(12px, var(--safe-area-top, 0px)) !important;
    padding-bottom: max(12px, var(--safe-area-bottom, 0px)) !important;
    background: var(--phone-bg, hsl(220, 12%, 7%)) !important;
  }
</style>