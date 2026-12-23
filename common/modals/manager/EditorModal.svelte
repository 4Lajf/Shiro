<script context='module'>
  import { writable } from 'simple-store-svelte'
  import SoftModal from '@/components/modals/SoftModal.svelte'
  import SearchPage from '@/routes/search/SearchPage.svelte'
  import { click } from '@/modules/lib/click.js'
  import { setHash } from '@/modules/anime/animehash.js'
  import { modal } from '@/modules/navigation.js'
  import { X } from 'lucide-svelte'

  const key = writable({})
  const searchDefaults = { format: [], format_not: [], genre: [], genre_not: [], tag: [], tag_not: [], status: [], status_not: [] }
</script>

<script>
  function close() {
    modal.close(modal.FILE_EDITOR)
  }
  // The window's two heading lines, when the caller is not the player's file manager (the Library's "Wrong show…").
  // Retain the last non-null search store across SoftModal's 210ms close fade-out so SearchPage never sees search=undefined.
  let asked = null
  $: if ($modal[modal.FILE_EDITOR]?.data) asked = $modal[modal.FILE_EDITOR].data

  export function fileEdit(_file, files, title) {
    const search = {
      search: title,
      ...structuredClone(searchDefaults),
      fileEdit: (media) => {
        const mediaId = _file.media?.mediaId
        const targetEpisode = _file.media.episode || _file.media.parseObject.episode_number
        for (const file of files) {
          const episode = file.media?.episode || file.media?.parseObject?.episode_number
          if ((_file === file || (!file.locked && !file.media?.locked)) && ((!mediaId && !file.media?.mediaId) || (mediaId === file.media?.mediaId && (_file === file || ((!/^\d+$/.test(targetEpisode) || Number(targetEpisode) !== 0) && (!/^\d+$/.test(episode) || Number(episode) !== 0)))))) {
            if (_file === file) file.locked = true
            file.media.media = media
            if (file.media.parseObject.anime_season) file.media.parseObject.anime_season = '1'
            file.media.season = '1'
            file.media.parseObject.anime_title = media.title.userPreferred
            file.media.mediaId = media.id
            file.media.failed = false
            setHash(file.infoHash, {
              fileHash: file.fileHash,
              mediaId: file.media.mediaId,
              episodeRange: file.media.episodeRange,
              episode,
              season: file.media.season || file.media.parseObject.anime_season,
              parseObject: file.media.parseObject,
              ...(file.locked ? { locked: true } : {}),
              failed: false
            })
          }
        }
        window.dispatchEvent(new CustomEvent('fileEdit', { detail: { manager: true } }))
        close()
      }
    }
    modal.open(modal.FILE_EDITOR, writable(search))
  }
</script>
<SoftModal class='file-editor-sheet w-full mt-safe-area mx-20 h-full scrollbar-none' overflowY='auto' bind:showModal={$modal[modal.FILE_EDITOR]} {close} id={modal.FILE_EDITOR}>
  <div class='fe-head d-flex align-items-start gap-10'>
    <div class='details flex-1 mw-0'>
      <h3 class='mb-0 font-weight-bold text-white title font-size-20 line-height-1'>{$asked?.fileEditHeading || 'Select a Series'}</h3>
      {#if $asked?.fileEditNote}
        <h4 class='mb-0 mt-5 text-muted title font-size-14'>{$asked.fileEditNote}</h4>
      {/if}
    </div>
    <button type='button' class='ui-btn ui-btn-ghost ui-btn-icon ml-auto flex-shrink-0 fe-close-btn' aria-label='Close' use:click={close}><X size='1.7rem' strokeWidth='2.3'/></button>
  </div>
  {#if asked}
    <SearchPage {key} search={asked}/>
  {/if}
</SoftModal>

<style>
  :global(.file-editor-sheet) {
    background: var(--surface-card) !important;
    border: 1px solid var(--hairline-control);
    border-radius: var(--radius-modal, 0.75rem) !important;
    box-shadow: var(--tip-shadow);
  }
  .fe-head {
    padding: 1.6rem 2rem 1rem;
  }
  .fe-close-btn {
    --ui-btn-height: 3.2rem;
  }
  :global(:root.phone:not(.tv)) :global(.file-editor-sheet) {
    margin: 0 !important;
    border: 0 !important;
    border-radius: 0 !important;
    box-shadow: none !important;
    padding-top: max(8px, var(--safe-area-top, 0px)) !important;
    padding-left: var(--safe-area-left, 0px) !important;
    padding-right: var(--safe-area-right, 0px) !important;
    padding-bottom: max(0px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px)) !important;
  }
  :global(:root.phone:not(.tv)) .fe-head {
    padding: 10px 15px 8px;
  }
  :global(:root.phone:not(.tv)) .fe-close-btn {
    --ui-btn-height: 36px;
  }
</style>