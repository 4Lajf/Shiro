<script>
  import { page as _page, modal as _modal } from '@/modules/navigation.js'
  import { nowPlaying } from '@/components/MediaHandler.svelte'
  import { click as _click } from '@/modules/lib/click.js'
  import { settings } from '@/modules/settings.js'
  import { onMount } from 'svelte'

  /** @type {string} */
  export let css = ''
  /** @type {string} */
  export let text = ''
  /** @type {string | string[] | null} */
  export let page = null
  /** @type {string | null} */
  export let modal = null
  /** @type {boolean} */
  export let drawer = false
  /** @type {boolean} */
  export let sidebar = false
  /** @type {boolean} */
  export let center = sidebar
  /** @type {() => void} */
  export let click = () => {}
  /** @type {() => void} */
  export let altClick = () => {}

  /** @type {boolean} */
  let hovering = false
  /** @type {boolean} */
  let useHover = false

  /** @type {boolean} */
  $: expandableSidebar = sidebar && $settings.expandingSidebar
  /** @type {boolean} */
  $: stackedLabel = !!text && !drawer && !expandableSidebar && $settings.showLabels
  /** The label is on screen, so a tooltip would only repeat it (owner 2026-11-02: no labels that restate). */
  $: labelShown = !!text && (expandableSidebar || $settings.showLabels)
  /** @type {boolean} */
  $: pageMatch = Array.isArray(page) ? page.includes($_page) : $_page === page
  /** @type {boolean} */
  $: active = (!modal ? ((!$_modal || !_modal.length) && pageMatch) : modal === _modal.focused && (modal !== _modal.ANIME_DETAILS || ($_modal[_modal.ANIME_DETAILS]?.data?.id === $nowPlaying?.media?.id))) || $$restProps.class?.match('active')

  onMount(() => useHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches)
</script>

<div
    class='{$$restProps.class} d-flex flex-column align-items-center flex-shrink-0 navbar-button'
    class:mx-auto={!drawer && !sidebar}
    class:w-full={drawer || expandableSidebar}
    class:sidebar-center={!drawer && sidebar && center}>
  <div
      role='button'
      tabindex='0'
      data-dpad-active={sidebar && !drawer && active ? '' : undefined}
      class='nav-link nav-link-with-icon pointer flex-shrink-0 h-auto align-items-center rounded {css}'
      class:d-flex={drawer || expandableSidebar || stackedLabel}
      class:flex-column={stackedLabel}
      class:stacked-label={stackedLabel}
      class:my-5={drawer}
      class:drawer={drawer}
      class:flex-row-reverse={drawer}
      class:p-10={drawer && !$settings.showLabels}
      class:w-full={drawer || (expandableSidebar && center)}
      title={labelShown ? undefined : text}
      on:mouseenter={() => { if (useHover) hovering = true }}
      on:mouseleave={() => { if (useHover) hovering = false }}
      on:focus={(e) => { if (useHover && e.relatedTarget != null) hovering = true }}
      on:blur={() => { hovering = false }}
      on:pointerdown={() => { if (!useHover) hovering = false }}
      use:_click={click}
      on:contextmenu|preventDefault={altClick}>
    <span class='rounded d-flex {css}' class:inactive={!active}>
      <slot {active} {hovering}/>
    </span>
    {#if text && ((drawer && $settings.showLabels) || expandableSidebar)}
      <span class='nav-link-text d-block font-size-14 text-nowrap text-right' class:ml-20={!drawer && expandableSidebar} class:active={active}>{text}</span>
    {:else if stackedLabel}
      <span class='nav-link-text d-block font-size-12 text-nowrap' class:active={active}>{text}</span>
    {/if}
  </div>
</div>

<style>
  .nav-link > span:not(.nav-link-text) {
    color: var(--highlight-color);
  }
  .nav-link:not(.drawer):active > span:not(.nav-link-text),
  .nav-link.drawer:active{
    background: var(--dark-color-very-light);
    color: var(--highlight-color) !important;
  }
  .nav-link-text {
    color: var(--nav-inactive-color, var(--gray-color-very-dim));
  }
  .nav-link-text.active {
    color: var(--highlight-color);
  }
  @media (hover: hover) and (pointer: fine) {
    .nav-link:hover:not(.drawer) > span:not(.nav-link-text),
    .nav-link.drawer:hover {
      background: var(--gray-color-light);
      color: var(--highlight-color) !important;
    }
    .nav-link.drawer:hover > span {
      color: var(--highlight-color) !important;
    }
  }
  /* Keyboard focus is the app's focus ring (css.css), not a filled pill that looks like a second selected page (live check 2026-11-10). */
  .nav-link:focus-visible:not(.drawer) > span:not(.nav-link-text) {
    box-shadow: inset 0 0 0 .4rem var(--tertiary-color);
  }
  .nav-link.drawer:focus-visible {
    background: var(--gray-color-light);
    color: var(--highlight-color) !important;
  }
  .nav-link.drawer:focus-visible > span {
    color: var(--highlight-color) !important;
  }
  /* Native Android TV Tier 4 rail & More-drawer focus: single cohesive solid-white pill (no double white+blue ring). */
  :global(:root.tv) .nav-link:focus:not(.drawer) > span:not(.nav-link-text) {
    box-shadow: none !important;
  }
  :global(:root.tv) .nav-link[data-dpad-active]:not(:focus) {
    background: var(--tv-fill-row-active, rgba(255, 255, 255, 0.09));
    border-radius: var(--base-border-radius, 0.4rem);
  }
  :global(:root.tv) .nav-link.drawer:focus {
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    border-radius: var(--base-border-radius, 0.4rem) !important;
  }
  :global(:root.tv) .nav-link.drawer:focus > span,
  :global(:root.tv) .nav-link.drawer:focus .nav-link-text,
  :global(:root.tv) .nav-link.drawer:focus :global(svg) {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
  :global(:root.tv) .nav-link.drawer,
  :global(:root.tv) .nav-link > span,
  :global(:root.tv) .nav-link-text {
    transition: background-color var(--tv-color-dur, 110ms) ease, color var(--tv-color-dur, 110ms) ease, opacity var(--tv-color-dur, 110ms) ease !important;
  }
  .nav-link:focus-visible:not(.nav-link-text) {
    outline: none !important;
    box-shadow: none !important;
  }
  .inactive {
    color: var(--nav-inactive-color, var(--gray-color-very-dim)) !important;
  }
  /* The More menu's items readable on a phone and a TV (the dim grey was 2.35:1 on its background, review of 4 Dec); the open
     page, a press and the focused item keep their own colour. A PC keeps the dim grey. */
  @media (pointer: coarse) {
    .nav-link.drawer { --nav-inactive-color: hsla(var(--white-color-hsl), .8); }
  }
  :global(:root.tv) .nav-link.drawer { --nav-inactive-color: hsla(var(--white-color-hsl), .8); }
  @media (hover: none) and (pointer: none) {
    .nav-link.drawer { --nav-inactive-color: hsla(var(--white-color-hsl), .8); }
  }

  .nav-link {
    font-size: 1.4rem;
    padding: .75rem;
    height: 5.5rem;
  }
  .nav-link.stacked-label {
    padding: .75rem 0 0;
    min-width: calc(var(--nav-button-size) + 2.5rem);
  }
  .nav-link.drawer {
    gap: 1.2rem;
    padding: 1rem;
  }
  .nav-link.drawer,
  .nav-link > span,
  .nav-link-text {
    transition: background .8s cubic-bezier(.25, .8, .25, 1), color .8s cubic-bezier(.25, .8, .25, 1), opacity .8s cubic-bezier(.25, .8, .25, 1) !important;
  }

  .sidebar-center {
    margin-left: calc((var(--sidebar-width) - 2.4rem - var(--nav-button-size)) / 2);
  }
  /* A finger: the bottom bar's names under the icons are 11.7 px on a 360-px phone (10.4 before, review of 3 Dec). */
  @media (pointer: coarse) {
    .nav-link-text.font-size-12 { font-size: 1.35rem !important; }
  }
  :global(:root.tv) .nav-link-text { font-size: 1.4rem !important; }
  @media (hover: none) and (pointer: none) {
    .nav-link-text { font-size: 1.4rem !important; }
  }

  /* Android phone bottom nav & More bottom sheet styling (R6 plain elevated highlights, left-aligned 52px drawer rows). */
  :global(:root.phone) .navbar-button:not(.w-full) {
    flex: 1 1 0;
    min-width: 0;
    margin-left: 0 !important;
    margin-right: 0 !important;
  }
  :global(:root.phone) .nav-link:not(.drawer) {
    width: 100%;
    height: 52px;
    padding: 4px 2px 2px !important;
    min-width: 0 !important;
    justify-content: center;
    gap: 3px;
    background: transparent !important;
  }
  :global(:root.phone) .nav-link:not(.drawer) > span:not(.nav-link-text) {
    padding: 5px 12px;
    border-radius: 8px !important;
    transition: background-color 0.16s ease, color 0.16s ease, transform var(--phone-tap, 95ms) ease !important;
  }
  :global(:root.phone) .nav-link:not(.drawer):active > span:not(.nav-link-text) {
    transform: scale(0.94);
    background: hsla(0, 0%, 100%, 0.12);
  }
  :global(:root.phone) .nav-link:not(.drawer) > span:not(.nav-link-text):not(.inactive) {
    background: var(--phone-surface-2, hsl(220, 10%, 16%));
  }
  :global(:root.phone) .nav-link:not(.drawer) > span:not(.nav-link-text) :global(svg) {
    margin: 0 !important;
    padding: 0 !important;
  }
  :global(:root.phone) .nav-link:not(.drawer) .nav-link-text.font-size-12 {
    font-size: 11px !important;
    line-height: 13px;
    font-weight: 600;
    letter-spacing: 0.01em;
    color: hsla(0, 0%, 100%, 0.58);
    transition: color 0.16s ease !important;
  }
  :global(:root.phone) .nav-link:not(.drawer) .nav-link-text.active {
    color: hsla(0, 0%, 100%, 0.96);
  }
  :global(:root.phone) .nav-link.drawer {
    flex-direction: row !important;
    justify-content: flex-start;
    align-items: center;
    min-height: 52px;
    height: auto;
    margin: 0 !important;
    padding: 12px 16px !important;
    gap: 14px;
    border-radius: 0 !important;
    border-bottom: 1px solid var(--phone-hairline, hsla(0, 0%, 100%, 0.06));
    transition: background-color 0.12s ease, color 0.12s ease !important;
  }
  :global(:root.phone) .nav-link.drawer:active {
    background: hsla(0, 0%, 100%, 0.09) !important;
    transform: none !important;
    opacity: 1 !important;
  }
  :global(:root.phone .phone-more-group) > .navbar-button:last-child .nav-link.drawer,
  :global(:root.phone .phone-more-footer) .nav-link.drawer {
    border-bottom: 0;
  }
  :global(:root.phone) .nav-link.drawer .nav-link-text {
    text-align: left !important;
    font-size: 15px !important;
    font-weight: 600;
    color: hsla(0, 0%, 100%, 0.9);
    transition: color 0.12s ease !important;
  }
</style>