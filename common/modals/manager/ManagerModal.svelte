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

<SoftModal class='file-manager-sheet mh-full d-flex flex-column pt-0 mt-safe-area scrollbar-none' overflowY='auto' bind:showModal={$modal[modal.FILE_MANAGER]} {close} id={modal.FILE_MANAGER}>
  <div class='fm-head d-flex align-items-center gap-10'>
    <div class='flex-1 mw-0'>
      <h3 class='fm-title mb-0 font-weight-bold text-white'>File Manager</h3>
      <p class='fm-subtitle mb-0 text-muted'>Fix mismatched shows or episodes.</p>
    </div>
    <button type='button' class='ui-btn ui-btn-ghost ui-btn-icon ml-auto flex-shrink-0 fm-close-btn' aria-label='Close' use:click={close}><X size='1.7rem' strokeWidth='2.3'/></button>
  </div>
  <div class='fm-current'>
    <FileCard {playFile} bind:file={playing} bind:files playing={true} bind:fileEdit/>
  </div>
  <div class='fm-search-wrap' class:d-none={files?.length < 2}>
    <Search size='1.6rem' strokeWidth='2.2' class='fm-search-icon pointer-events-none' />
    <input
        type='search'
        class='ui-input fm-search-input text-truncate'
        autocomplete='off'
        spellcheck='false'
        data-option='search'
        placeholder='Filter by file name or series title' bind:value={searchText} on:input={() => { container.scrollTo({top: 0}); }} />
  </div>
  <div bind:this={container} class='overflow-y-auto fm-list'>
    {#each filterResults(files?.filter((file) => file !== playing), searchText) as file}
      <FileCard {playFile} bind:file bind:files bind:fileEdit />
    {/each}
  </div>
</SoftModal>
<EditorModal bind:fileEdit />

<style>
  :global(.file-manager-sheet) {
    width: min(74rem, calc(100vw - 2.4rem));
    max-width: 100%;
    background: var(--surface-card) !important;
    border: 1px solid var(--hairline-control);
    border-radius: var(--radius-modal, 0.75rem);
    box-shadow: var(--tip-shadow);
    padding: 0 1.8rem;
  }
  .fm-close-btn {
    --ui-btn-height: 3.2rem;
  }
  .fm-head {
    padding: 1.6rem 0 1.2rem;
    text-align: left;
  }
  .fm-title {
    font-size: 2rem;
    line-height: 1.2;
  }
  .fm-subtitle {
    margin-top: 0.25rem;
    font-size: 1.25rem;
    line-height: 1.35;
  }
  .fm-current {
    flex-shrink: 0;
  }
  .fm-search-wrap {
    position: relative;
    margin-top: 1.2rem;
    flex-shrink: 0;
  }
  .fm-search-wrap :global(.fm-search-icon) {
    position: absolute;
    left: 1.15rem;
    top: 50%;
    transform: translateY(-50%);
    color: var(--ink-muted);
    z-index: 2;
  }
  .fm-search-input {
    padding-left: 3.6rem;
    background-color: var(--surface-canvas);
    border-color: var(--hairline-control);
  }
  .fm-search-input:focus {
    border-color: var(--hairline-focus);
  }
  .fm-list {
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
    margin-top: 1rem;
    padding-bottom: 1.8rem;
  }
  :global(:root.phone:not(.tv)) :global(.file-manager-sheet) {
    width: 100% !important;
    margin: 0 !important;
    border: 0 !important;
    border-radius: 0 !important;
    box-shadow: none !important;
    padding-top: max(8px, var(--safe-area-top, 0px)) !important;
    padding-left: max(12px, var(--safe-area-left, 0px)) !important;
    padding-right: max(12px, var(--safe-area-right, 0px)) !important;
  }
  :global(:root.phone:not(.tv)) .fm-head {
    padding: 10px 0 10px;
  }
  :global(:root.phone:not(.tv)) .fm-title {
    font-size: 18px;
  }
  :global(:root.phone:not(.tv)) .fm-subtitle {
    font-size: 12px;
  }
  :global(:root.phone:not(.tv)) .fm-close-btn {
    --ui-btn-height: 36px;
  }
  :global(:root.phone:not(.tv)) .fm-list {
    padding-bottom: max(20px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px)) !important;
  }
</style>