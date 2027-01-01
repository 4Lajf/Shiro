<script>
  import { page as _page, modal as _modal } from '@/modules/navigation.js'
  import { nowPlaying } from '@/components/MediaHandler.svelte'
  import { click as _click } from '@/modules/lib/click.js'
  import { settings } from '@/modules/settings.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { onMount } from 'svelte'

  /** @type {string} */
  export let css = ''
  /** @type {string} */
  export let text = ''
  /** What the link is called where it has no `text` to show. @type {string | undefined} */
  export let label = undefined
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
  $: drawerLabel = drawer && ($phoneLayout || $settings.showLabels)
  /** @type {boolean} */
  $: stackedLabel = !!text && !drawer && !expandableSidebar && $settings.showLabels
  /** The label is on screen, so a tooltip would only repeat it (owner 2026-11-02: no labels that restate). */
  $: labelShown = !!text && (expandableSidebar || drawerLabel || (!drawer && $settings.showLabels))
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
      class:p-10={drawer && !drawerLabel}
      class:w-full={drawer || (expandableSidebar && center)}
      title={labelShown ? undefined : text}
      aria-label={label}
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
    {#if text && (drawerLabel || expandableSidebar)}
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
    :global(:root:not(.tv):not(.gamepad-nav)) .nav-link:hover:not(.drawer) > span:not(.nav-link-text),
    :global(:root:not(.tv):not(.gamepad-nav)) .nav-link.drawer:hover {
      background: var(--gray-color-light);
      color: var(--highlight-color) !important;
    }
    :global(:root:not(.tv):not(.gamepad-nav)) .nav-link.drawer:hover > span {
      color: var(--highlight-color) !important;
    }
  }
  /* Keyboard focus is the app's focus ring (css.css), not a filled pill that looks like a second selected page (live check 2026-11-10). */
  :global(:root:not(.tv):not(.phone):not(.gamepad-nav)) .nav-link:focus-visible:not(.drawer) > span:not(.nav-link-text) {
    box-shadow: inset 0 0 0 .4rem var(--white-color);
  }
  :global(:root:not(.tv):not(.gamepad-nav)) .nav-link.drawer:focus-visible {
    background: var(--gray-color-light);
    color: var(--highlight-color) !important;
  }
  :global(:root:not(.tv):not(.gamepad-nav)) .nav-link.drawer:focus-visible > span {
    color: var(--highlight-color) !important;
  }
  /* Native TV & gamepad focus: solid-white surface + dark ink (WebView 80-85 safe `:focus`, never `:focus-visible`). */
  :global(:root.tv) .nav-link.drawer:focus,
  :global(:root.gamepad-nav) .nav-link.drawer:focus {
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .nav-link.drawer:focus > span,
  :global(:root.gamepad-nav) .nav-link.drawer:focus > span {
    color: var(--tv-ink-focus) !important;
  }
  :global(:root:not(.tv):not(.gamepad-nav)) .nav-link:focus-visible:not(.nav-link-text) {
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
  :global(:root.tv) .nav-link.drawer,
  :global(:root.tv) .nav-link > span,
  :global(:root.tv) .nav-link-text {
    transition: none !important;
  }
  @media (prefers-reduced-motion: reduce) {
    .nav-link.drawer,
    .nav-link > span,
    .nav-link-text {
      transition: none !important;
    }
  }

  .sidebar-center {
    margin-left: calc((var(--sidebar-width) - 2.4rem - var(--nav-button-size)) / 2);
  }
  /* A finger: the bottom bar's names under the icons are 11.7 px on a 360-px phone (10.4 before, review of 3 Dec). */
  @media (pointer: coarse) {
    .nav-link-text.font-size-12 { font-size: 1.35rem !important; }
  }
  :global(:root.tv) .nav-link-text {
    font-size: 1.4rem !important;
  }
  :global(:root.tv) .nav-link.stacked-label .nav-link-text {
    font-size: 1.15rem !important;
    max-width: calc(var(--sidebar-minimised, 7rem) - 0.6rem);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  @media (hover: none) and (pointer: none) {
    .nav-link-text { font-size: 1.4rem !important; }
    .nav-link.stacked-label .nav-link-text {
      font-size: 1.15rem !important;
      max-width: calc(var(--sidebar-minimised, 7rem) - 0.6rem);
      overflow: hidden;
      text-overflow: ellipsis;
    }
  }

  /* A phone's bottom bar: five equal slots, every icon the same size and line weight, centered vertically with its name under it. */
  :global(:root.phone .navbar.phone-bottombar) .navbar-button:not(.w-full) {
    flex: 1 1 0;
    min-width: 0;
    height: 100%;
    justify-content: center;
    margin-left: 0 !important;
    margin-right: 0 !important;
  }
  :global(:root.phone .navbar.phone-bottombar) .nav-link:not(.drawer) {
    --nav-inactive-color: hsla(var(--white-color-hsl), .52);
    display: flex !important;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100% !important;
    padding: 0 2px !important;
    min-width: 0 !important;
    gap: 3px;
    border-radius: 0.4rem !important;
    transition: background-color 0.12s ease !important;
  }
  :global(:root.phone:not(.gamepad-nav) .navbar.phone-bottombar) .nav-link:not(.drawer):not(:active),
  :global(:root.phone.gamepad-nav .navbar.phone-bottombar) .nav-link:not(.drawer):not(:focus):not(:active) {
    background: transparent !important;
  }
  :global(:root.phone .navbar.phone-bottombar) .nav-link:not(.drawer):active {
    background: var(--phone-surface-1, var(--dark-color-light)) !important;
  }
  :global(:root.phone .navbar.phone-bottombar) .nav-link:not(.drawer) > span:not(.nav-link-text) {
    align-items: center;
    justify-content: center;
    width: var(--nav-button-size);
    height: var(--nav-button-size);
    padding: 0 !important;
    margin: 0 !important;
    border-radius: 0.4rem !important;
    transition: color 0.16s ease !important;
  }
  :global(:root.phone:not(.gamepad-nav) .navbar.phone-bottombar) .nav-link:not(.drawer) > span:not(.nav-link-text),
  :global(:root.phone.gamepad-nav .navbar.phone-bottombar) .nav-link:not(.drawer):not(:focus) > span:not(.nav-link-text) {
    background: transparent !important;
  }
  :global(:root.phone .navbar.phone-bottombar) .nav-link:not(.drawer) > span:not(.nav-link-text) > :global(svg),
  :global(:root.phone .navbar.phone-bottombar) .nav-link:not(.drawer) > span:not(.nav-link-text) > :global(div) > :global(svg),
  :global(:root.phone .navbar.phone-bottombar) .nav-link:not(.drawer) > span:not(.nav-link-text) > :global(.phone-more-icon) > :global(svg),
  :global(:root.phone .navbar.phone-bottombar) .nav-link:not(.drawer) > span:not(.nav-link-text) > :global(img) {
    display: block;
    width: var(--nav-button-size) !important;
    height: var(--nav-button-size) !important;
    margin: 0 !important;
    padding: 0 !important;
    flex-shrink: 0;
  }
  :global(:root.phone .navbar.phone-bottombar) .nav-link:not(.drawer) .nav-link-text.font-size-12 {
    font-size: 11px !important;
    line-height: 13px;
    font-weight: 600;
    letter-spacing: 0.01em;
  }
  :global(:root.phone) .nav-link.drawer {
    flex-direction: row !important;
    justify-content: flex-start;
    align-items: center;
    min-height: 44px;
    height: auto;
    margin: 0 !important;
    padding: 10px 14px !important;
    gap: 12px;
    border-radius: 0 !important;
    transition: background-color 0.12s ease, color 0.12s ease !important;
  }
  :global(:root.phone) .nav-link.drawer .nav-link-text {
    text-align: left !important;
    font-size: 14px !important;
    font-weight: 600;
    color: hsla(var(--white-color-hsl), 0.9);
  }
  :global(:root.phone) .nav-link.drawer .nav-link-text.active {
    color: var(--highlight-color);
  }
</style>