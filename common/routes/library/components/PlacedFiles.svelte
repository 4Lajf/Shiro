<script>
  // The files the viewer placed under a show themselves ("Wrong show…"): one line in the Library's storage line, opening a short
  // list with "Match automatically again" for each. The way back that needs no row: a file placed under a show that is not on
  // the viewer's lists has no card, so its episode menu cannot be reached (coordinator's ruling 2026-11-12).
  import { libraryDiskMap, filesMatchedByViewer } from '@/modules/library/diskMap.js'
  import { mediaCache } from '@/modules/cache.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { giveBackFiles } from '@/modules/library/wrongShowFlow.js'
  import { fileName, placedCountLabel, placedUnderLine, MATCH_AGAIN } from '@/modules/library/wrongShow.js'
  import { hoverTip } from '@/modules/lib/hoverTip.js'
  import { cutText } from '@/modules/lib/cutText.js'

  // Read again whenever the Library's store changes (an answer, an undo, a scan).
  $: files = ($libraryDiskMap, filesMatchedByViewer())
  let open = false
  $: if (!files.length) open = false
  const showName = (mediaId, cache) => { const media = cache?.[mediaId]; return media ? anilistClient.title(media) : '' }
</script>

{#if files.length}
  <button type='button' class='ui-btn ui-btn-ghost ui-btn-sm text-muted placed-link' aria-expanded={open} on:click={() => { open = !open }}>{placedCountLabel(files.length)}</button>
  {#if open}
    <div class='placed-list w-full'>
      {#each files as file (file.path)}
        <div class='placed-row d-flex align-items-center'>
          <div class='flex-1 mw-0'>
            <div class='text-white text-truncate' tabindex='0' use:hoverTip={file.path} use:cutText>{fileName(file.path)}</div>
            <div class='text-muted text-truncate' use:cutText>{placedUnderLine({ showName: showName(file.mediaId, $mediaCache), episode: file.episode })}</div>
          </div>
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm flex-shrink-0 ml-10' on:click={() => giveBackFiles([file.path])}>{MATCH_AGAIN}</button>
        </div>
      {/each}
    </div>
  {/if}
{/if}

<style>
  .placed-link {
    --ui-btn-height: auto;
    --ui-btn-px: 0.45rem;
    --ui-btn-font-size: inherit;
    line-height: inherit;
    font-variant-numeric: tabular-nums;
    text-decoration: none;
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
    font-variant-numeric: tabular-nums;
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
  :global(:root.phone:not(.tv)) .placed-row .ui-btn {
    --ui-btn-height: var(--phone-touch-min, 36px);
    min-height: var(--phone-touch-min, 36px);
  }
  @media (max-width: 420px) {
    :global(:root.phone:not(.tv)) .placed-row {
      flex-wrap: wrap;
      gap: 6px 10px;
    }
    :global(:root.phone:not(.tv)) .placed-row .ui-btn {
      margin-left: 0 !important;
    }
  }
</style>
