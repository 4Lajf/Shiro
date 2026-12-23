<script>
  import { onMount, onDestroy } from 'svelte'
  import { SUPPORTS } from '@/modules/support.js'
  import { page, modal } from '@/modules/navigation.js'
  import { MENU_OWNER } from '@/modules/lib/heldMenu.js'

  let visible = false
  let primaryAction = 'Open'
  let checkTimer = null
  let fadeTimer = null
  let menuLearnedCount = 0

  function isTextControl (el) {
    if (!el) return false
    const tag = el.tagName
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!el.isContentEditable
  }

  function updateHint () {
    clearTimeout(fadeTimer)
    if (!SUPPORTS.isTV || page.value === page.PLAYER || menuLearnedCount >= 2 || document.querySelector('.card-menu')) {
      visible = false
      return
    }
    const active = document.activeElement
    if (!active || active === document.body || !active.isConnected || isTextControl(active)) {
      visible = false
      return
    }
    const owner = active.closest?.(MENU_OWNER)
    if (!owner) {
      visible = false
      return
    }
    primaryAction = owner.closest?.('.episode-card') ? 'Play' : 'Open'
    visible = true
    fadeTimer = setTimeout(() => { visible = false }, 3500)
  }

  function handleFocusOrClick () {
    clearTimeout(checkTimer)
    const active = document.activeElement
    if (document.querySelector('.card-menu') || isTextControl(active)) {
      clearTimeout(fadeTimer)
      visible = false
      return
    }
    // Debounce briefly so focusout -> focusin between cards does not flicker the hint pill off/on.
    checkTimer = setTimeout(updateHint, 45)
  }

  function handleContextMenu (e) {
    clearTimeout(checkTimer)
    clearTimeout(fadeTimer)
    visible = false
    if (e.target?.closest?.(MENU_OWNER)) {
      menuLearnedCount++
    }
  }

  onMount(() => {
    if (!SUPPORTS.isTV) return
    document.addEventListener('focusin', handleFocusOrClick, true)
    document.addEventListener('focusout', handleFocusOrClick, true)
    document.addEventListener('click', handleFocusOrClick, true)
    document.addEventListener('contextmenu', handleContextMenu, true)
    handleFocusOrClick()
  })

  onDestroy(() => {
    clearTimeout(checkTimer)
    clearTimeout(fadeTimer)
    if (typeof document !== 'undefined') {
      document.removeEventListener('focusin', handleFocusOrClick, true)
      document.removeEventListener('focusout', handleFocusOrClick, true)
      document.removeEventListener('click', handleFocusOrClick, true)
      document.removeEventListener('contextmenu', handleContextMenu, true)
    }
  })

  $: {
    void $page
    void $modal
    clearTimeout(checkTimer)
    clearTimeout(fadeTimer)
    visible = false
  }
</script>

{#if SUPPORTS.isTV && visible}
  <div class='tv-remote-hint' aria-hidden='true'>
    <span class='hint-item'><kbd>OK</kbd> {primaryAction}</span>
    <span class='hint-sep'>·</span>
    <span class='hint-item'><kbd>Hold OK</kbd> Options</span>
  </div>
{/if}

<style>
  .tv-remote-hint {
    position: fixed;
    right: var(--tv-safe-x, 4.5rem);
    bottom: var(--tv-safe-y, 3.2rem);
    z-index: 45;
    display: inline-flex;
    align-items: center;
    gap: 0.9rem;
    padding: 0.65rem 1.25rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-light);
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.16);
    box-shadow: 0 0.8rem 2.4rem hsla(var(--black-color-hsl), 0.55);
    color: hsla(var(--white-color-hsl), 0.9);
    font-size: 1.3rem;
    font-weight: 500;
    pointer-events: none;
    user-select: none;
  }
  .hint-item {
    display: inline-flex;
    align-items: center;
    gap: 0.55rem;
  }
  .hint-sep {
    color: hsla(var(--white-color-hsl), 0.35);
  }
  kbd {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0.15rem 0.6rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsla(var(--white-color-hsl), 0.14);
    color: hsl(var(--white-color-hsl));
    font-family: inherit;
    font-size: 1.3rem;
    font-weight: 700;
    line-height: 1.25;
  }
</style>
