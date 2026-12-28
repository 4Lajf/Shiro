<script>
  /**
   * A download's other files: the files of its release that are not its videos (modules/otherFilesWords.js has the owner's
   * words and how each row reads). One row per file: its name, what it is, where it stands, and the one action it has.
   */
  import { fastPrettyBytes } from '@/modules/util.js'
  import { otherFileWords, moreFilesLine, OTHER_FILES_WORDS } from '@/modules/otherFilesWords.js'
  import { click } from '@/modules/lib/click.js'
  import { cutText } from '@/modules/lib/cutText.js'

  /** The engine's rows (`otherFiles` on a download row). @type {any[]} */
  export let files = []
  /** How many more files the release has than the list holds. */
  export let more = 0
  /** Bring a file in / leave a brought-in file out again, by its index in the release. `confirmed`: the viewer said yes to the
   *  question an archive asks first. @type {(index: number, confirmed?: boolean) => void} */
  export let bring = () => {}
  /** @type {(index: number) => void} */
  export let leave = () => {}

  /** The file whose question is open (its index), or null: an archive is asked about before it is brought in. */
  let asking = null
  function press (file, words) {
    if (words.action === 'leave') return leave(file.index)
    if (words.ask) asking = asking === file.index ? null : file.index
    else bring(file.index)
  }
  function yes (file) {
    asking = null
    bring(file.index, true)
  }
</script>

{#if files?.length}
  <div class='other-files'>
    <div class='other-head'>{OTHER_FILES_WORDS.heading}</div>
    <ul class='other-list'>
      {#each files as file (file.index)}
        {@const words = otherFileWords(file)}
        <li class='other-row' class:left-out={words.muted}>
          <span class='other-name' title={file.path || words.name} data-tip-overflow={!file.path || file.path === words.name ? '' : undefined} use:cutText>{words.name}</span>
          <span class='other-kind'>{words.kind}</span>
          <span class='other-size'>{file.size ? fastPrettyBytes(file.size) : '-'}</span>
          <span class='other-status'>{words.status}</span>
          {#if words.action}
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm other-action' use:click={() => press(file, words)}>{words.actionLabel}</button>
          {/if}
        </li>
        {#if asking === file.index && words.ask}
          <li class='other-ask'>
            <span>{words.question}</span>
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm other-action' use:click={() => yes(file)}>{OTHER_FILES_WORDS.archiveYes}</button>
            <button type='button' class='ui-btn ui-btn-ghost ui-btn-sm other-action' use:click={() => { asking = null }}>{OTHER_FILES_WORDS.archiveNo}</button>
          </li>
        {/if}
      {/each}
    </ul>
    {#if moreFilesLine(more)}<div class='other-more'>{moreFilesLine(more)}</div>{/if}
  </div>
{/if}

<style>
  .other-files {
    padding-top: 0.6rem;
    font-size: 1.3rem;
  }
  .other-head,
  .other-more {
    color: hsla(var(--white-color-hsl), 0.55);
    padding: 0.2rem 0;
  }
  .other-list {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .other-row {
    display: flex;
    align-items: center;
    gap: 1rem;
    min-height: 2.8rem;
  }
  /* Not "muted": the app's own sheet has a rule of that name (css.css: a grey with !important, and the highlight colour on hover). */
  .other-row.left-out .other-name,
  .other-row.left-out .other-status {
    color: hsla(var(--white-color-hsl), 0.5);
  }
  .other-name {
    flex: 1;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .other-kind {
    width: 7rem;
    flex-shrink: 0;
    color: hsla(var(--white-color-hsl), 0.55);
  }
  .other-size {
    width: 7rem;
    flex-shrink: 0;
    text-align: right;
    color: hsla(var(--white-color-hsl), 0.55);
    font-variant-numeric: tabular-nums;
  }
  .other-status {
    flex-shrink: 0;
  }
  .other-ask {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 1rem;
    padding: 0.2rem 0 0.6rem;
  }
  /* A quiet button, as the app's other small ones (not a blue link). */
  .other-action {
    flex-shrink: 0;
    --ui-btn-height: 2.4rem;
    --ui-btn-px: 0.9rem;
    --ui-btn-font-size: 1.2rem;
  }
  @media (max-width: 720px) {
    .other-row {
      flex-wrap: wrap;
      row-gap: 0.35rem;
      column-gap: 0.7rem;
      padding: 0.45rem 0;
    }
    .other-name {
      flex: 1 0 100%;
    }
    .other-kind,
    .other-size {
      width: auto;
      text-align: left;
      font-size: 1.15rem;
    }
    .other-action {
      margin-left: auto;
    }
  }
  :global(:root.phone:not(.tv)) .other-action,
  :global(:root.phone:not(.tv)) .other-ask button {
    --ui-btn-height: var(--phone-touch-min, 36px);
    --ui-btn-px: 12px;
  }
</style>
