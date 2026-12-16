<script>
  import { tick, onMount, onDestroy } from 'svelte'
  import Helper from '@/modules/providers/helper.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { STATUSES } from '@/modules/library/index.js'
  import { prefersReducedMotion } from '@/modules/motion.js'

  /** @type {Record<string, number>} */
  export let buckets = {}
  export let active = 'CURRENT'
  export let disabled = false
  export let onSelect = () => {}

  /** @type {HTMLElement | null} */
  let listEl = null
  let fadeLeft = false
  let fadeRight = false
  let ro = null

  function updateFade () {
    if (!listEl) { fadeLeft = false; fadeRight = false; return }
    fadeLeft = listEl.scrollLeft > 4
    fadeRight = (listEl.scrollWidth - listEl.scrollLeft - listEl.clientWidth) > 4
  }

  function scrollTabIntoView (btn) {
    if (!listEl || !(btn instanceof HTMLElement)) return
    const listRect = listEl.getBoundingClientRect()
    const btnRect = btn.getBoundingClientRect()
    const pad = 16
    if (btnRect.left < listRect.left + pad) {
      listEl.scrollTo({ left: Math.max(0, listEl.scrollLeft + (btnRect.left - listRect.left) - pad), behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
    } else if (btnRect.right > listRect.right - pad) {
      listEl.scrollTo({ left: listEl.scrollLeft + (btnRect.right - listRect.right) + pad, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
    }
  }

  function revealActive () {
    if (!listEl) return
    const btn = listEl.querySelector(`[data-status="${active}"]`)
    if (btn instanceof HTMLElement) scrollTabIntoView(btn)
    updateFade()
  }

  $: if (active && listEl) {
    tick().then(revealActive)
  }

  $: if (listEl && (disabled || !disabled) && buckets) {
    tick().then(updateFade)
  }

  onMount(() => {
    updateFade()
    if (typeof ResizeObserver !== 'undefined' && listEl) {
      ro = new ResizeObserver(updateFade)
      ro.observe(listEl)
    }
  })

  onDestroy(() => {
    ro?.disconnect()
  })
  async function onTabKeydown (e, index) {
    if (disabled || SUPPORTS.isTV) return
    const gamepadMode = typeof document !== 'undefined' && document.documentElement?.classList?.contains('gamepad-nav')
    if (gamepadMode && e.key === 'ArrowLeft' && index === 0) return
    let next = -1
    if (e.key === 'ArrowRight') next = (index + 1) % STATUSES.length
    else if (e.key === 'ArrowLeft') next = (index - 1 + STATUSES.length) % STATUSES.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = STATUSES.length - 1
    if (next < 0) return
    e.preventDefault()
    e.stopPropagation()
    const targetStatus = STATUSES[next]
    onSelect(targetStatus)
    await tick()
    const btn = listEl?.querySelector(`[data-status="${targetStatus}"]`)
    if (btn instanceof HTMLElement) btn.focus()
  }
</script>

<!-- The torrent modal's section tabs (ReleaseSearch .section-tab), so both toolbars read as one control family. -->
<!-- A remote's move into the row lands on the open tab, not the nearest one (data-dpad-tabs / data-dpad-active, review of 4 Dec). -->
<div class='status-tabs-wrap' class:fade-left={fadeLeft} class:fade-right={fadeRight}>
  <div
    class='status-tabs d-flex flex-nowrap align-items-center'
    role='tablist'
    aria-label='Library status'
    data-dpad-tabs
    bind:this={listEl}
    on:scroll={updateFade}
  >
    {#each STATUSES as statusKey, i (statusKey)}
      {@const count = buckets?.[statusKey] || 0}
      {@const name = Helper.statusName[statusKey] || statusKey}
      <button
        type='button'
        role='tab'
        data-status={statusKey}
        class='form-control control pointer text-nowrap status-tab tv-focus-pill'
        class:active={active === statusKey}
        class:empty={!disabled && !count}
        {disabled}
        aria-selected={active === statusKey}
        aria-label={disabled ? name : `${name}, ${count}`}
        tabindex={SUPPORTS.isTV || active === statusKey ? 0 : -1}
        data-dpad-active={active === statusKey ? '' : undefined}
        on:keydown={(e) => onTabKeydown(e, i)}
        on:click={(e) => { onSelect(statusKey); scrollTabIntoView(e.currentTarget) }}
      >
        {name}<span class='tab-count' class:is-loading={disabled} aria-hidden={disabled ? 'true' : undefined}>{disabled ? '0' : count}</span>
      </button>
    {/each}
  </div>
</div>

<style>
  .status-tabs-wrap {
    position: relative;
    min-width: 0;
  }
  /* A narrow window scrolls the tabs sideways rather than adding a toolbar row. */
  .status-tabs {
    gap: 0.4rem;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .status-tabs::-webkit-scrollbar {
    display: none;
  }
  .status-tab {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    width: auto;
    flex-shrink: 0;
    padding: 0 1.4rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-light);
    color: hsla(var(--white-color-hsl), 0.82);
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  @media (hover: hover) {
    .status-tab:not(.active):not(:disabled):hover {
      background: var(--dark-color-very-light);
      color: hsl(var(--white-color-hsl));
    }
  }
  /* A plain lighter fill, as the modal's active tab: no underline (owner 2026-11-02: plain highlights only). */
  .status-tab.active {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  :global(:root.tv) .status-tab:focus .tab-count,
  :global(:root.gamepad-nav) .status-tab:focus .tab-count {
    color: var(--tv-ink-focus) !important;
    opacity: 0.8;
  }
  .status-tab.empty:not(.active) {
    opacity: 0.55;
  }
  .tab-count {
    font-size: 1.15rem;
    opacity: 0.75;
    font-variant-numeric: tabular-nums;
  }
  .tab-count.is-loading {
    visibility: hidden;
  }
  /* A finger: each tab's count readable on a phone (it was 9.9 pixels; review of 4 Dec). */
  @media (pointer: coarse) {
    .tab-count {
      font-size: 1.3rem;
    }
  }
  .status-tabs-wrap.fade-left::before {
    content: '';
    position: absolute;
    top: 0;
    left: 0;
    bottom: 0;
    width: 24px;
    background: linear-gradient(to left, transparent, var(--phone-bg, var(--dark-color)));
    pointer-events: none;
    z-index: 2;
  }
  .status-tabs-wrap.fade-right::after {
    content: '';
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    width: 24px;
    background: linear-gradient(to right, transparent, var(--phone-bg, var(--dark-color)));
    pointer-events: none;
    z-index: 2;
  }
  :global(:root.phone) .status-tabs {
    gap: 8px;
    padding: 4px 0;
    margin: -4px 0;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior-x: contain;
  }
  :global(:root.phone) .status-tab {
    height: 36px !important;
    min-height: 36px !important;
    padding: 0 12px !important;
    gap: 6px;
    border-radius: 0.4rem !important;
    font-size: 13px !important;
    font-weight: 600;
    transform: scale(1);
    transition: background-color 0.16s ease, color 0.16s ease, transform 95ms ease;
  }
  :global(:root.phone) .status-tab:not(:disabled):active {
    transform: scale(0.95);
  }
  @media (hover: hover) and (max-width: 768px) {
    .status-tab:hover {
      scale: 1 !important;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    :global(:root.phone) .status-tab:not(:disabled):active {
      transform: none;
    }
  }
  :global(:root.phone) .status-tab::after {
    content: '';
    position: absolute;
    top: -4px;
    right: 0;
    bottom: -4px;
    left: 0;
  }
  :global(:root.phone:not(.gamepad-nav)) .status-tab:not(.active):not(:active),
  :global(:root.phone.gamepad-nav) .status-tab:not(.active):not(:focus):not(:active) {
    background: var(--phone-surface-1, var(--dark-color-light)) !important;
    color: hsla(var(--white-color-hsl), 0.78);
  }
  :global(:root.phone) .status-tab.empty:not(.active) {
    opacity: 0.74;
  }
  :global(:root.phone:not(.gamepad-nav)) .status-tab.active:not(:active),
  :global(:root.phone.gamepad-nav) .status-tab.active:not(:focus):not(:active) {
    background: var(--gray-color-light) !important;
    color: hsl(var(--white-color-hsl));
  }
  :global(:root.phone) .status-tab.active:not(:disabled):active {
    background: var(--phone-press-filled, var(--gray-color-light)) !important;
  }
  :global(:root.phone) .status-tab:not(.active):not(:disabled):active {
    background: var(--phone-surface-2, var(--dark-color-very-light)) !important;
    color: hsla(var(--white-color-hsl), 0.94);
  }
  :global(:root.phone) .tab-count {
    font-size: 12px;
    opacity: 0.74;
  }
  /* A TV: each tab's count readable from the sofa (it was 11 pixels; review of 4 Dec). */
  :global(:root.tv) .tab-count {
    font-size: 1.35rem;
  }
  @media (hover: none) and (pointer: none) {
    .tab-count {
      font-size: 1.35rem;
    }
  }
</style>
