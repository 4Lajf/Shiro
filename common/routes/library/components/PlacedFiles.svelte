<script>
  // The files the viewer placed under a show themselves ("Wrong show…"): one line in the Library's storage line, opening a short
  // list with "Match automatically again" for each. The way back that needs no row: a file placed under a show that is not on
  // the viewer's lists has no card, so its episode menu cannot be reached (coordinator's ruling 2026-11-12).
  import { libraryDiskMap, filesMatchedByViewer } from '@/modules/library/diskMap.js'
  import { mediaCache } from '@/modules/cache.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { giveBackFiles } from '@/modules/library/wrongShowFlow.js'
  import { fileName, placedCountLabel, placedUnderLine, MATCH_AGAIN } from '@/modules/library/wrongShow.js'

  // Read again whenever the Library's store changes (an answer, an undo, a scan).
  $: files = ($libraryDiskMap, filesMatchedByViewer())
  let open = false
  $: if (!files.length) open = false
  const showName = (mediaId, cache) => { const media = cache?.[mediaId]; return media ? anilistClient.title(media) : '' }
</script>

{#if files.length}
  <button type='button' class='btn btn-link btn-sm text-muted p-0 placed-link' aria-expanded={open} on:click={() => { open = !open }}>{placedCountLabel(files.length)}</button>
  {#if open}
    <div class='placed-list w-full'>
      {#each files as file (file.path)}
        <div class='placed-row d-flex align-items-center'>
          <div class='flex-1 mw-0'>
            <div class='text-white text-truncate' title={file.path}>{fileName(file.path)}</div>
            <div class='text-muted text-truncate'>{placedUnderLine({ showName: showName(file.mediaId, $mediaCache), episode: file.episode })}</div>
          </div>
          <button type='button' class='btn btn-sm bg-dark-light shadow-none border-0 flex-shrink-0 ml-10' on:click={() => giveBackFiles([file.path])}>{MATCH_AGAIN}</button>
        </div>
      {/each}
    </div>
  {/if}
{/if}

<style>
  .placed-link {
    display: inline-flex;
    align-items: center;
    height: auto;
    padding: 0 0.45rem;
    font-size: inherit;
    line-height: inherit;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    text-decoration: none;
  }
  .placed-link:hover {
    background: hsla(var(--white-color-hsl), 0.08);
    color: hsl(var(--white-color-hsl));
  }
  .placed-list {
    flex-basis: 100%;
    max-height: 22rem;
    overflow-y: auto;
    margin-top: 0.6rem;
    padding: 0.4rem 1rem;
    border-radius: 0.5rem;
    background: hsla(var(--white-color-hsl), 0.04);
  }
  .placed-row {
    padding: 0.5rem 0;
    gap: 1rem;
  }
  .placed-row + .placed-row {
    border-top: 1px solid hsla(var(--white-color-hsl), 0.06);
  }
  .flex-1 {
    flex: 1 1 0;
  }
  .mw-0 {
    min-width: 0;
  }
  :global(:root.phone:not(.tv)) .placed-link,
  :global(:root.phone:not(.tv)) .placed-row .btn {
    min-height: var(--phone-touch-min, 36px);
    height: auto;
  }
  @media (max-width: 420px) {
    :global(:root.phone:not(.tv)) .placed-row {
      flex-wrap: wrap;
      gap: 6px 10px;
    }
    :global(:root.phone:not(.tv)) .placed-row .btn {
      margin-left: 0 !important;
    }
  }
</style>
