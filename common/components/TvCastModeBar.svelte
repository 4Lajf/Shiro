<script>
  import { fly } from 'svelte/transition'
  import { Cast, X } from 'lucide-svelte'
  import { SUPPORTS } from '@/modules/support.js'
  import { tvRemoteOpen, tvCastBrowseMode, tvCastTargetId, onlineTvDevices } from '@/modules/remoteServer/tvCast.js'

  $: tv = ($onlineTvDevices || []).find((d) => d.deviceId === $tvCastTargetId) || $onlineTvDevices?.[0]
  $: show = !SUPPORTS.isTV && $tvCastBrowseMode && !!tv && !$tvRemoteOpen
</script>

{#if show}
  <div class='cast-bar-dock'>
    <div class='cast-bar' role='status' aria-live='polite' transition:fly|global={{ y: 12, duration: 180 }}>
      <Cast size='16' strokeWidth='2.2' class='flex-shrink-0' />
      <span class='cast-bar-text'>Casting to <strong>{tv.deviceName}</strong></span>
      <button type='button' class='cast-bar-btn is-remote' title='Remote' on:click={() => tvRemoteOpen.set(true)}>Remote</button>
      <button type='button' class='cast-bar-btn is-icon' title='Stop casting mode' aria-label='Stop casting mode' on:click={() => tvCastBrowseMode.set(false)}>
        <X size='16' strokeWidth='2.4' />
      </button>
    </div>
  </div>
{/if}

<style>
  /* The dock does the positioning so the bar's own transform stays free for the transition. */
  .cast-bar-dock {
    position: fixed;
    left: 0;
    right: 0;
    bottom: calc(20px + var(--safe-area-bottom, 0px));
    z-index: 1040; /* above modals (100-110), below the remote (1050) */
    display: flex;
    justify-content: center;
    padding: 0 12px;
    pointer-events: none;
  }
  .cast-bar {
    pointer-events: auto;
    display: flex;
    align-items: center;
    gap: 10px;
    max-width: 460px;
    min-width: 0;
    height: 48px;
    padding: 0 6px 0 14px;
    border-radius: 0.6rem;
    background: hsl(var(--dark-color-very-light-hsl));
    border: 1px solid hsla(var(--white-color-hsl), 0.1);
    box-shadow: 0 10px 28px hsla(var(--black-color-hsl), 0.5);
    color: hsla(var(--white-color-hsl), 0.94);
  }
  .cast-bar-text {
    flex: 1 1 auto;
    min-width: 0;
    font-size: 13.5px;
    line-height: 18px;
    color: hsla(var(--white-color-hsl), 0.7);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .cast-bar-text strong { color: hsla(var(--white-color-hsl), 0.94); font-weight: 600; }
  .cast-bar-btn {
    height: 36px;
    flex-shrink: 0;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    font: inherit;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    color: inherit;
    -webkit-tap-highlight-color: transparent;
    transition: background-color 0.12s ease, transform var(--phone-tap, 95ms) ease;
  }
  .cast-bar-btn:active { transform: scale(0.94); }
  .cast-bar-btn.is-remote { padding: 0 14px; background: var(--gray-color-light); color: hsl(var(--white-color-hsl)); }
  .cast-bar-btn.is-remote:active { background: var(--phone-press-filled, var(--gray-color-light)); }
  .cast-bar-btn.is-icon {
    width: 36px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.62);
  }
  .cast-bar-btn.is-icon:hover { background: hsla(var(--white-color-hsl), 0.08); color: hsla(var(--white-color-hsl), 0.94); }
  :global(:root:not(.tv):not(.gamepad-nav)) .cast-bar-btn:focus-visible { outline: 2px solid var(--white-color); outline-offset: 2px; box-shadow: none !important; }

  :global(:root.phone) .cast-bar-dock {
    bottom: calc(var(--bottombar-height, 0px) + max(var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px)) + 10px);
  }
  :global(:root.phone) .cast-bar {
    width: 100%;
    max-width: none;
    background: var(--phone-surface-2);
    border-color: var(--phone-hairline);
  }
  @media (max-height: 500px) and (orientation: landscape) {
    :global(:root.phone:not(.tv):not(.phone-hide-bottombar):not(.ime-open)) .cast-bar-dock {
      left: calc(64px + var(--safe-area-left, 0px));
    }
    :global(:root.phone:not(.tv)) .cast-bar {
      max-width: 460px;
    }
  }
</style>
