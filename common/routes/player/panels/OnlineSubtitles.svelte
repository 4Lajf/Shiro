<!-- The search for subtitles on the internet, over the player. -->
<script>
  import AnimeResolver from '@/modules/anime/animeresolver.js'
  import { onMount, tick } from 'svelte'
  import OnlineSubtitleSearch from '@/components/OnlineSubtitleSearch.svelte'
  import { scrimFade, modalPop } from '@/modules/motion.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { X, Captions, FilePlus2 } from 'lucide-svelte'

  export let media
  export let current
  /** How many were found, as the menu says it. */
  export let onlineSubsCount = 0
  /** @type {(opts?: { restoreFocus?: boolean }) => void} */
  export let closeOnlineSubtitlesModal
  /** @type {() => void} */
  export let openAddSubtitlesAction
  /** @type {(payload: any, targetFile: any) => Promise<boolean>} */
  export let applyDownloadedOnlineSubtitle

  /** @type {HTMLElement | null} */
  let onlineSubsCardEl = null

  onMount(() => tick().then(() => {
    // On a TV the focus goes to what the search marks as its start, else to the dialog itself, so that the first search moves on to Row 1's
    // Load button instead of a header button. Elsewhere to the dialog, so that no on-screen keyboard covers it.
    const tvTarget = SUPPORTS.isTV ? onlineSubsCardEl?.querySelector('[data-dpad-entry]:not([disabled])') : null
    const target = /** @type {HTMLElement | null} */ (tvTarget || onlineSubsCardEl)
    target?.focus?.({ preventScroll: true })
  }))
</script>

<!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
<div
  class='quick-actions-backdrop online-subs-backdrop position-absolute z-50 d-flex align-items-center justify-content-center'
  in:scrimFade|global={{ duration: 180 }}
  out:scrimFade|global={{ duration: 140 }}
  on:pointerdown|stopPropagation
  on:click|self={() => closeOnlineSubtitlesModal()}
>
  <div
    class='online-subs-card d-flex flex-column text-left'
    role='dialog'
    aria-modal='true'
    aria-labelledby='online-subs-dialog-title'
    tabindex='-1'
    bind:this={onlineSubsCardEl}
    in:modalPop|global={{ duration: 200, sheetOnPhone: true }}
    out:modalPop|global={{ duration: 150, sheetOnPhone: true, out: true }}
  >
    <div class='online-subs-head d-flex align-items-center justify-content-between'>
      <div class='online-subs-head-left d-flex align-items-center mw-0'>
        <Captions size='1.8rem' class='text-white flex-shrink-0' aria-hidden='true' />
        <div class='mw-0'>
          <strong id='online-subs-dialog-title' class='online-subs-title text-white d-block text-truncate'>Online Subtitles</strong>
        </div>
      </div>
      <div class='online-subs-head-actions d-flex align-items-center flex-shrink-0'>
        <button
          type='button'
          class='ui-btn ui-btn-quiet ui-btn-sm online-subs-head-btn'
          on:click={() => { closeOnlineSubtitlesModal({ restoreFocus: false }); openAddSubtitlesAction() }}
        >
          <FilePlus2 size='14' strokeWidth='2.1' />
          <span>{SUPPORTS.isTV ? 'Send from Phone / PC' : 'Local file'}</span>
        </button>
        <button type='button' class='ui-btn ui-btn-ghost ui-btn-icon online-subs-close-btn' aria-label='Close Online Subtitles' on:click={() => closeOnlineSubtitlesModal()}>
          <X size='1.7rem' strokeWidth='2.3' />
        </button>
      </div>
    </div>
    <OnlineSubtitleSearch
      mode='player'
      initialTitle={media?.media?.title?.romaji || media?.media?.title?.english || media?.title || (current?.name ? AnimeResolver.cleanFileName(current.name) : '')}
      initialEpisode={media?.episode ?? null}
      initialAnilistId={media?.media?.id || null}
      initialMediaFormat={media?.media?.format || ''}
      initialMediaObj={media?.media || null}
      onApply={((targetFile) => (payload) => applyDownloadedOnlineSubtitle(payload, targetFile))(current)}
      on:results={(e) => { onlineSubsCount = Number(e?.detail?.count) || 0 }}
    />
  </div>
</div>

<style>
  .online-subs-card {
    width: min(max(680px, 84rem), calc(100% - 3.2rem));
    height: min(max(560px, 72rem), calc(100% - 4rem));
    max-height: calc(100% - max(var(--titlebar-clearance, 0px), 2.4rem) - 1.2rem);
    min-height: 0;
    gap: 1rem;
    font-family: 'Nunito Variable', Nunito, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    background: var(--dark-color-light);
    border: 1px solid var(--hairline-control);
    border-radius: 0.75rem;
    padding: 1.4rem;
    box-shadow: 0 16px 40px hsla(var(--black-color-hsl), 0.6);
    overflow: hidden;
    outline: none;
  }
  :global(:root.tv) .online-subs-card:focus,
  :global(:root.gamepad-nav) .online-subs-card:focus {
    background-color: var(--dark-color-light) !important;
    box-shadow: 0 16px 40px hsla(var(--black-color-hsl), 0.6) !important;
  }
  .online-subs-head {
    gap: 0.8rem;
    padding-bottom: 0.8rem;
    border-bottom: 1px solid var(--hairline-subtle);
    flex-shrink: 0;
  }
  .online-subs-head-left {
    gap: 0.7rem;
  }
  .online-subs-head-actions {
    gap: 0.5rem;
  }
  .online-subs-head-btn {
    --ui-btn-height: 36px;
    --ui-btn-px: 12px;
    --ui-btn-gap: 6px;
    --ui-btn-font-size: 12.5px;
  }
  .online-subs-title {
    font-size: 1.6rem;
    line-height: 1.25;
  }
  :global(:root.tv) .online-subs-card {
    width: min(112rem, calc(100% - var(--tv-safe-x, 4.5rem) * 2));
    height: min(76rem, calc(100% - var(--tv-safe-y, 3.2rem) * 2));
    max-height: calc(100% - var(--tv-safe-y, 3.2rem) * 2);
    padding: 1.8rem;
  }
  :global(:root.tv) .online-subs-head-left :global(svg) {
    width: 2.2rem;
    height: 2.2rem;
  }
  :global(:root.tv) .online-subs-title {
    font-size: 2.1rem;
  }
  :global(:root.tv) .online-subs-head-btn {
    --ui-btn-height: 4.2rem;
    --ui-btn-font-size: 1.55rem;
    --ui-btn-px: 1.35rem;
    --ui-btn-gap: 0.7rem;
  }
  :global(:root.tv) .online-subs-head-btn :global(svg) {
    width: 1.65rem;
    height: 1.65rem;
  }
  :global(:root.tv) .online-subs-close-btn {
    --ui-btn-height: 4.2rem;
  }
  :global(:root.tv) .online-subs-close-btn :global(svg) {
    width: 2.1rem;
    height: 2.1rem;
  }
  :global(:root.phone:not(.tv)) .online-subs-backdrop {
    align-items: flex-end !important;
  }
  :global(:root.phone:not(.tv)) .online-subs-card {
    width: min(100%, 680px);
    height: 90vh;
    max-height: calc(100vh - max(var(--safe-area-top, env(safe-area-inset-top, 0px)), var(--titlebar-clearance, 0px)) - 8px);
    border-radius: 14px 14px 0 0;
    border-bottom: 0;
    gap: 10px;
    padding-top: 12px;
    padding-left: max(12px, var(--safe-area-left, 0px));
    padding-right: max(12px, var(--safe-area-right, 0px));
    padding-bottom: calc(max(var(--safe-area-bottom, env(safe-area-inset-bottom, 0px)), var(--safe-area-navigation-bottom, 0px)) + 12px);
  }
  @supports (height: 100dvh) {
    :global(:root.phone:not(.tv)) .online-subs-card {
      height: 90dvh;
      max-height: calc(100dvh - max(var(--safe-area-top, env(safe-area-inset-top, 0px)), var(--titlebar-clearance, 0px)) - 8px);
    }
  }
  @media (max-width: 680px) {
    :global(:root.phone:not(.tv)) .online-subs-card {
      border-left: 0;
      border-right: 0;
    }
  }
  :global(:root.phone:not(.tv)) .online-subs-title {
    font-size: 16px;
  }
  :global(:root.phone:not(.tv)) .online-subs-head-left :global(svg),
  :global(:root.phone:not(.tv)) .online-subs-close-btn :global(svg) {
    width: 18px;
    height: 18px;
  }
  @media (max-height: 520px) {
    :global(:root.phone:not(.tv)) .online-subs-card {
      width: min(100%, 760px);
      height: calc(100vh - max(var(--safe-area-top, env(safe-area-inset-top, 0px)), var(--titlebar-clearance, 0px)) - 8px);
      max-height: calc(100vh - max(var(--safe-area-top, env(safe-area-inset-top, 0px)), var(--titlebar-clearance, 0px)) - 8px);
      border-radius: 12px 12px 0 0;
      padding-top: 8px;
      gap: 6px;
    }
  }
  @media (max-height: 520px) {
    :global(:root.phone:not(.tv)) .online-subs-head {
      padding-bottom: 4px;
      border-bottom: 0;
    }
  }
</style>
