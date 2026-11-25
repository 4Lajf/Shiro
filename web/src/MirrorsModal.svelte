<script>
  import { onMount, tick } from 'svelte'
  import { releasePageUrl } from '@/modules/seasonal/grab/modalView.js'
  import { lookupMirrors } from './pipeline.js'

  export let result
  export let onClose = () => {}

  let loading = true
  let mirrors = []
  let removed = false
  let viewPage = null
  let failed = null
  let dialogEl = null
  let openerEl = null

  $: listingUrl = releasePageUrl(result)

  async function load () {
    loading = true
    failed = null
    removed = false
    const got = await lookupMirrors(result)
    mirrors = got.mirrors || []
    removed = !!got.removed
    viewPage = got.viewPage || null
    failed = got.failed || null
    loading = false
  }

  onMount(() => {
    openerEl = document.activeElement
    load()
    tick().then(() => dialogEl?.focus({ preventScroll: true }))
    return () => {
      if (openerEl && typeof openerEl.focus === 'function' && document.contains(openerEl)) {
        openerEl.focus({ preventScroll: true })
      }
    }
  })

  function onKeydown (e) {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onClose()
      return
    }
    if (e.key === 'Tab' && dialogEl) {
      const focusables = [...dialogEl.querySelectorAll('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])')]
      if (!focusables.length) return
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (e.shiftKey && (document.activeElement === first || document.activeElement === dialogEl)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
  }
</script>

<svelte:window on:keydown={onKeydown} />

<div class='backdrop' role='presentation' on:click|self={onClose}>
  <div
    bind:this={dialogEl}
    class='dialog'
    role='dialog'
    aria-modal='true'
    aria-labelledby='mirrors-title'
    tabindex='-1'
  >
    <div class='dlg-head'>
      <div>
        <h2 id='mirrors-title'>Website links</h2>
        <p class='dlg-sub' title={result.title}>{result.served?.displayName || result.title}</p>
      </div>
      <button type='button' class='close-btn' on:click={onClose} aria-label='Close'>
        <svg viewBox='0 0 16 16' width='16' height='16' fill='none' stroke='currentColor' stroke-width='1.7' stroke-linecap='round' aria-hidden='true'>
          <path d='m4 4 8 8M12 4l-8 8' />
        </svg>
      </button>
    </div>

    {#if mirrors.length}
      <p class='caution'>
        These links open third-party file hosts. Watch out for fake download buttons and pop-ups.
      </p>
    {/if}

    <div class='dlg-body'>
      {#if loading}
        <p class='state-text'>Looking up website links…</p>
      {:else if removed}
        <p class='state-text warn'>This release was removed from its listing site, so no website links are offered.</p>
      {:else if failed}
        <p class='state-text warn'>{failed}</p>
        <button type='button' class='retry-btn' on:click={load}>Try again</button>
      {:else if mirrors.length}
        <ul class='mirror-list'>
          {#each mirrors as m}
            <li>
              <a href={m.url} target='_blank' rel='noopener noreferrer'>
                <span class='host'>{m.host || m.label || 'Direct mirror'}</span>
                <span class='open-tag'>
                  Open
                  <svg viewBox='0 0 16 16' width='12' height='12' fill='none' stroke='currentColor' stroke-width='1.6' aria-hidden='true'>
                    <path d='M6 4h6v6M12 4 5 11' stroke-linecap='round' stroke-linejoin='round' />
                  </svg>
                </span>
              </a>
            </li>
          {/each}
        </ul>
      {:else}
        <p class='state-text'>No direct website links were found for this release.</p>
      {/if}
    </div>

    {#if !removed && (listingUrl || viewPage)}
      <div class='dlg-foot'>
        {#if listingUrl}
          <a href={listingUrl} target='_blank' rel='noopener noreferrer'>
            Release listing
            <svg viewBox='0 0 16 16' width='12' height='12' fill='none' stroke='currentColor' stroke-width='1.6' aria-hidden='true'>
              <path d='M6 4h6v6M12 4 5 11' stroke-linecap='round' stroke-linejoin='round' />
            </svg>
          </a>
        {/if}
        {#if viewPage && viewPage !== listingUrl}
          <a href={viewPage} target='_blank' rel='noopener noreferrer'>
            Anime Tosho page
            <svg viewBox='0 0 16 16' width='12' height='12' fill='none' stroke='currentColor' stroke-width='1.6' aria-hidden='true'>
              <path d='M6 4h6v6M12 4 5 11' stroke-linecap='round' stroke-linejoin='round' />
            </svg>
          </a>
        {/if}
      </div>
    {/if}
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 9000;
    display: grid;
    place-items: center;
    padding: 16px;
    background: rgba(12, 13, 16, 0.72);
    backdrop-filter: blur(4px);
  }
  .dialog {
    width: 100%;
    max-width: 460px;
    max-height: 86vh;
    overflow: auto;
    padding: 20px;
    border-radius: 16px;
    background: #26272c;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.6), inset 0 0 0 1px rgba(255, 255, 255, 0.09);
    color: var(--ink);
    outline: none;
  }
  .dlg-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
  }
  h2 {
    margin: 0;
    font-size: 18px;
    font-weight: 700;
  }
  .dlg-sub {
    margin: 4px 0 0;
    font-size: 13.5px;
    color: var(--ink-2);
    word-break: break-word;
  }
  .close-btn {
    flex: none;
    display: inline-grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--ink-3);
    cursor: pointer;
  }
  .close-btn:hover {
    background: rgba(255, 255, 255, 0.08);
    color: var(--ink);
  }
  .close-btn:focus-visible,
  .retry-btn:focus-visible,
  .mirror-list a:focus-visible,
  .dlg-foot a:focus-visible {
    outline: 2px solid rgba(255, 255, 255, 0.5);
    outline-offset: 1px;
  }
  .caution {
    margin: 14px 0 0;
    padding: 10px 12px;
    border-radius: 8px;
    background: rgba(251, 191, 36, 0.12);
    color: #fde68a;
    font-size: 13px;
    line-height: 1.45;
  }
  .dlg-body {
    margin-top: 16px;
  }
  .state-text {
    margin: 0;
    font-size: 14px;
    color: var(--ink-2);
    line-height: 1.45;
  }
  .state-text.warn {
    color: #fca5a5;
  }
  .retry-btn {
    margin-top: 12px;
    height: 34px;
    padding: 0 14px;
    border: 0;
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.14);
    color: var(--ink);
    font: inherit;
    font-size: 13.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .retry-btn:hover { background: rgba(255, 255, 255, 0.22); }

  .mirror-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 6px;
  }
  .mirror-list a {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 12px;
    border-radius: 8px;
    background: #303138;
    color: var(--ink);
    text-decoration: none;
    font-size: 14px;
    font-weight: 600;
  }
  .mirror-list a:hover { background: #383942; }
  .open-tag {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--ink-2);
  }

  .dlg-foot {
    display: flex;
    flex-wrap: wrap;
    gap: 16px;
    margin-top: 18px;
    padding-top: 14px;
    border-top: 1px solid var(--line);
  }
  .dlg-foot a {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 13.5px;
    color: var(--ink-2);
    text-decoration: none;
  }
  .dlg-foot a:hover { color: var(--ink); }
</style>
