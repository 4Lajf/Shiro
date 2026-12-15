<script context='module'>
  import { click } from '@/modules/lib/click.js'
  import { Search, X } from 'lucide-svelte'
  import { modal } from '@/modules/navigation.js'
  import SoftModal from '@/components/modals/SoftModal.svelte'
  import EditorModal from '@/modals/manager/EditorModal.svelte'
  import FileCard from '@/modals/manager/components/FileCard.svelte'
</script>
<script>
  import { matchKeys, matchPhrase } from '@/modules/util.js'
  import { cache } from '@/modules/cache.js'

  export let playFile
  export let playing
  export let files

  let container
  let searchText = ''
  function filterResults(files, searchText) {
    if (!searchText?.length) return files
    return files.filter(({ name, media }) => matchPhrase(searchText, name, 0.4, false, true) || (media?.media?.id && matchKeys(cache.getMedia(media?.media?.id), searchText, ['title.userPreferred', 'title.english', 'title.romaji', 'title.native', 'synonyms'], 0.4))) || []
  }

  let fileEdit
  window.addEventListener('fileEdit', (event) => {
    if (!event.detail?.manager) return
    modal.open(modal.FILE_MANAGER)
  })

  function close() {
    modal.close(modal.FILE_MANAGER)
  }
</script>

<SoftModal class='file-manager-sheet mh-full d-flex flex-column rounded bg-very-dark pt-0 px-5 px-md-20 mt-safe-area scrollbar-none' bind:showModal={$modal[modal.FILE_MANAGER]} {close} id={modal.FILE_MANAGER}>
  <div class='d-flex align-items-start mt-10 mb-10 px-10 px-md-20 gap-10'>
    <div class='mb-0 flex-1 mw-0'>
      <h3 class='mb-0 font-weight-bold text-white title font-size-24'>File Manager</h3>
      <h5 class='mb-0 mt-0 text-muted info font-size-12'>Fix mismatched shows or episodes.</h5>
    </div>
    <button type='button' class='btn bg-dark-very-light border-0 text-white btn-square ml-auto d-flex align-items-center justify-content-center rounded flex-shrink-0 fm-close-btn' aria-label='Close' use:click={close}><X size='1.7rem' strokeWidth='3'/></button>
  </div>
  <FileCard {playFile} bind:file={playing} bind:files playing={true} bind:fileEdit/>
  <div class='input-group mt-10 long-input px-10 px-md-20' class:d-none={files?.length < 2}>
    <Search size='2.6rem' strokeWidth='2.5' class='position-absolute z-10 text-dark-light h-full pl-10 pointer-events-none' style='left: 1rem;' />
    <input
        type='search'
        class='form-control bg-dark-very-light pl-40 rounded-1 h-40 text-truncate'
        autocomplete='off'
        spellcheck='false'
        data-option='search'
        placeholder='Filter by file name or series title' bind:value={searchText} on:input={() => { container.scrollTo({top: 0}); }} />
  </div>
  <div bind:this={container} class='overflow-y-auto mt-10 pb-20 fm-list'>
    {#each filterResults(files?.filter((file) => file !== playing), searchText) as file, index}
      <FileCard {playFile} bind:file bind:files bind:fileEdit class='{index === 0 ? `mt-15` : ``}'/>
    {/each}
  </div>
</SoftModal>
<EditorModal bind:fileEdit />

<style>
  .long-input {
    position: relative;
  }
  :global(.file-manager-sheet) {
    width: min(76rem, calc(100vw - 2rem));
    max-width: 100%;
  }
  :global(:root.phone:not(.tv)) :global(.file-manager-sheet) {
    width: 100% !important;
    margin: 0 !important;
    border-radius: 0 !important;
    padding-top: max(8px, var(--safe-area-top, 0px)) !important;
    padding-left: max(6px, var(--safe-area-left, 0px)) !important;
    padding-right: max(6px, var(--safe-area-right, 0px)) !important;
  }
  :global(:root.phone:not(.tv)) .fm-close-btn {
    width: 36px;
    height: 36px;
    min-height: 36px;
  }
  :global(:root.phone:not(.tv)) .fm-list {
    padding-bottom: max(20px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px)) !important;
  }
</style>