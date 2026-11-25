<script>
  /**
   * Full-page portaled custom right-click context menu.
   * Covers release rows & Magnet links, Usenet rows, Private rows, show cards / recent arrivals / suggestions,
   * external links, text inputs, rect-checked selected text, and page background.
   *
   * - Shift + Right-click bypasses to the native browser menu.
   * - Touch (`pointer: coarse`) never hijacks inputs or text selection, and displays the menu as a bottom sheet on phones.
   * - Restores focus to the opener on close; closes on Esc (without closing underlying popovers), Tab, scroll, resize, blur.
   * - Safely re-targets right-clicks outside the open menu after tick() without recursion or bubbling.
   */
  import { tick } from 'svelte'

  /** @type {{ x: number, y: number, alignRight?: boolean, focusFirst?: boolean, header?: { title: string, sub?: string } | null, hint?: string | null, items: Array<{ sep?: boolean, label?: string, disabled?: boolean, action?: () => void }> } | null} */
  export let menu = null
  /** @type {() => void} */
  export let onClose = () => {}

  let menuEl = null
  let posX = 0
  let posY = 0
  let activeIdx = -1
  let openerEl = null

  function portal (node) {
    document.body.appendChild(node)
    return {
      destroy () {
        if (node.parentNode) node.parentNode.removeChild(node)
      }
    }
  }

  $: if (menu) positionAndFocus(menu)

  async function positionAndFocus (m) {
    const active = document.activeElement
    if (!openerEl || (active && !active.closest?.('.ctx-layer') && active !== document.body)) {
      openerEl = active
    }
    activeIdx = -1
    posX = m.x
    posY = m.y
    await tick()
    if (!menuEl) return
    const pad = 8
    const vw = document.documentElement.clientWidth || window.innerWidth
    const vh = window.innerHeight
    const w = menuEl.offsetWidth || 228
    const h = Math.min(menuEl.offsetHeight || 200, Math.max(120, vh - pad * 2))
    const rawX = m.alignRight ? m.x - w : m.x
    posX = Math.min(Math.max(pad, rawX), Math.max(pad, vw - w - pad))
    const rawY = (m.y + h > vh - pad && m.y - h - 8 >= pad) ? m.y - h - 8 : m.y
    posY = Math.min(Math.max(pad, rawY), Math.max(pad, vh - h - pad))
    if (m.focusFirst) {
      const list = enabledIndices()
      if (list.length) {
        activeIdx = list[0]
        focusItem(activeIdx)
        return
      }
    }
    menuEl.focus({ preventScroll: true })
  }

  function closeWithFocus () {
    const prev = openerEl
    openerEl = null
    onClose()
    if (prev && typeof prev.focus === 'function' && document.contains(prev)) {
      prev.focus({ preventScroll: true })
    }
  }

  function enabledIndices () {
    if (!menu) return []
    const out = []
    menu.items.forEach((it, i) => {
      if (!it.sep && !it.disabled) out.push(i)
    })
    return out
  }

  function onMenuKeydown (e) {
    if (!menu) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      e.stopImmediatePropagation?.()
      closeWithFocus()
      return
    }
    if (e.key === 'Tab') {
      closeWithFocus()
      return
    }
    if (e.key === 'Enter' && e.target === menuEl && activeIdx >= 0) {
      e.preventDefault()
      const it = menu.items[activeIdx]
      if (it && !it.sep && !it.disabled) runItem(it)
      return
    }
    const list = enabledIndices()
    if (!list.length) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      const pos = list.indexOf(activeIdx)
      activeIdx = list[(pos + 1) % list.length]
      focusItem(activeIdx)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      const pos = list.indexOf(activeIdx)
      activeIdx = list[pos <= 0 ? list.length - 1 : pos - 1]
      focusItem(activeIdx)
    } else if (e.key === 'Home') {
      e.preventDefault()
      activeIdx = list[0]
      focusItem(activeIdx)
    } else if (e.key === 'End') {
      e.preventDefault()
      activeIdx = list[list.length - 1]
      focusItem(activeIdx)
    }
  }

  function focusItem (idx) {
    const btn = menuEl?.querySelector(`[data-ctx-idx="${idx}"]`)
    if (btn) btn.focus()
  }

  function runItem (it) {
    if (it.disabled || !it.action) return
    const prev = openerEl
    openerEl = null
    onClose()
    if (prev && typeof prev.focus === 'function' && document.contains(prev)) {
      prev.focus({ preventScroll: true })
    }
    it.action()
  }

  function onWindowKey (e) {
    if (menu && e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      e.stopImmediatePropagation?.()
      closeWithFocus()
    }
  }

  function onWindowClose (e) {
    if (e?.type === 'scroll' && menuEl && e.target instanceof Node && menuEl.contains(e.target)) return
    if (menu) {
      openerEl = null
      onClose()
    }
  }

  /** @param {MouseEvent} e */
  function onMenuContext (e) {
    if (!e.shiftKey) e.preventDefault()
    e.stopPropagation()
  }

  /** @param {MouseEvent} e */
  async function onBackdropContext (e) {
    if (!e.shiftKey) e.preventDefault()
    e.stopPropagation()
    if (e.shiftKey) {
      openerEl = null
      onClose()
      return
    }
    openerEl = null
    onClose()
    await tick()
    const target = document.elementFromPoint(e.clientX, e.clientY)
    if (target && !target.closest('.ctx-layer')) {
      target.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: e.clientX,
        clientY: e.clientY,
        button: 2
      }))
    }
  }
</script>

<svelte:window
  on:keydown|capture={onWindowKey}
  on:scroll|capture={onWindowClose}
  on:resize={onWindowClose}
  on:blur={onWindowClose}
/>

{#if menu}
  <div class='ctx-layer' use:portal>
    <div
      class='ctx-backdrop'
      role='presentation'
      on:mousedown={(e) => { if (e.button === 0) { e.preventDefault(); closeWithFocus() } }}
      on:contextmenu={onBackdropContext}
    ></div>
    <div
      bind:this={menuEl}
      class='ctx-menu'
      role='menu'
      aria-label={menu.header?.title ? `${menu.header.title} actions` : 'Context menu'}
      tabindex='-1'
      style='--ctx-x: {posX}px; --ctx-y: {posY}px;'
      on:keydown={onMenuKeydown}
      on:contextmenu={onMenuContext}
    >
      {#if menu.header?.title}
        <div class='ctx-head'>
          <div class='ctx-head-title'>{menu.header.title}</div>
          {#if menu.header.sub}
            <div class='ctx-head-sub'>{menu.header.sub}</div>
          {/if}
        </div>
        <div class='ctx-sep' role='separator'></div>
      {/if}
      {#each menu.items as item, idx}
        {#if item.sep}
          <div class='ctx-sep' role='separator'></div>
        {:else}
          <button
            type='button'
            role='menuitem'
            class='ctx-item'
            class:active={activeIdx === idx}
            data-ctx-idx={idx}
            disabled={!!item.disabled}
            on:mouseenter={() => { if (!item.disabled) activeIdx = idx }}
            on:click|stopPropagation={() => runItem(item)}
          >
            {item.label}
          </button>
        {/if}
      {/each}
      {#if menu.hint}
        <div class='ctx-sep' role='separator'></div>
        <div class='ctx-hint'>{menu.hint}</div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .ctx-layer {
    position: fixed;
    inset: 0;
    z-index: 10000;
    pointer-events: none;
  }
  .ctx-backdrop {
    position: fixed;
    inset: 0;
    pointer-events: auto;
    background: transparent;
  }
  .ctx-menu {
    position: fixed;
    left: var(--ctx-x);
    top: var(--ctx-y);
    min-width: 224px;
    max-width: min(300px, calc(100vw - 16px));
    max-height: calc(100dvh - 16px);
    overflow-y: auto;
    padding: 6px;
    border-radius: 12px;
    background: #2b2c32;
    box-shadow: 0 12px 36px rgba(0, 0, 0, 0.55), inset 0 0 0 1px rgba(255, 255, 255, 0.09);
    color: var(--ink, #ecebe7);
    pointer-events: auto;
    outline: none;
    animation: ctxIn 90ms ease-out;
  }
  @keyframes ctxIn {
    from { opacity: 0; transform: scale(0.98); }
    to { opacity: 1; transform: scale(1); }
  }
  .ctx-head {
    padding: 6px 10px 7px;
  }
  .ctx-head-title {
    font-size: 13px;
    font-weight: 600;
    color: var(--ink, #ecebe7);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ctx-head-sub {
    font-size: 12px;
    color: var(--ink-3, #9d9ea1);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    margin-top: 1px;
  }
  .ctx-item {
    display: flex;
    align-items: center;
    width: 100%;
    padding: 7px 10px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--ink, #ecebe7);
    font: inherit;
    font-size: 13.5px;
    text-align: left;
    cursor: pointer;
    white-space: nowrap;
  }
  .ctx-item:hover:not(:disabled),
  .ctx-item.active:not(:disabled),
  .ctx-item:focus-visible:not(:disabled) {
    background: rgba(255, 255, 255, 0.1);
    outline: none;
  }
  .ctx-item:disabled {
    color: var(--ink-3, #9d9ea1);
    opacity: 0.45;
    cursor: default;
  }
  .ctx-sep {
    height: 1px;
    margin: 5px 6px;
    background: rgba(255, 255, 255, 0.08);
  }
  .ctx-hint {
    padding: 4px 10px 6px;
    font-size: 11.5px;
    color: var(--ink-3, #9d9ea1);
  }

  @media (max-width: 639px) {
    .ctx-backdrop {
      background: rgba(0, 0, 0, 0.45);
    }
    .ctx-menu {
      left: 0;
      right: 0;
      top: auto;
      bottom: 0;
      width: auto;
      max-width: none;
      border-radius: 16px 16px 0 0;
      padding: 10px 10px max(16px, env(safe-area-inset-bottom));
      animation: sheetIn 120ms ease-out;
    }
    @keyframes sheetIn {
      from { opacity: 0; transform: translateY(16px); }
      to { opacity: 1; transform: translateY(0); }
    }
    .ctx-item {
      min-height: 40px;
      padding: 9px 12px;
      font-size: 15px;
    }
    .ctx-hint { display: none; }
  }

  @media (prefers-reduced-motion: reduce) {
    .ctx-menu { animation: none; }
  }
</style>
