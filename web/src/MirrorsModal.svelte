<script>
  import { onMount } from 'svelte'
  import { releasePageUrl } from '@/modules/seasonal/grab/modalView.js'
  import { lookupMirrors } from './pipeline.js'

  export let result
  export let onClose

  let loading = true
  let mirrors = []
  let removed = false
  let viewPage = null
  let failed = null

  $: listingUrl = releasePageUrl(result)

  onMount(async () => {
    const found = await lookupMirrors(result)
    mirrors = found.mirrors
    removed = found.removed
    viewPage = found.viewPage
    failed = found.failed
    loading = false
  })

  function onKeydown (e) {
    if (e.key === 'Escape') onClose?.()
  }
</script>

<svelte:window on:keydown={onKeydown} />

<div class='backdrop' role='dialog' aria-modal='true' aria-label='Website download links'>
  <button type='button' class='scrim' aria-label='Close dialog' on:click={onClose}></button>
  <div class='dialog'>
    <div class='dialog-head'>
      <div>
        <h2>Website links</h2>
        <p class='sub' title={result?.title}>{result?.served?.displayName || result?.title || 'Release'}</p>
      </div>
      <button type='button' class='close-btn' aria-label='Close' on:click={onClose}>✕</button>
    </div>

    {#if removed}
      <div class='warn danger'>
        <strong>Removed from Nyaa</strong>
        <p>This upload was taken down, possibly because it was unsafe. No links are offered.</p>
      </div>
    {:else}
      <div class='warn'>
        <strong>Third-party file hosts</strong>
        <p>These links open external sites we do not control. Watch out for fake download buttons and installers.</p>
      </div>

      {#if loading}
        <p class='status'>Looking up website links…</p>
      {:else if mirrors.length}
        <ul class='mirror-list'>
          {#each mirrors as m}
            <li>
              <a href={m.url} target='_blank' rel='noopener noreferrer'>
                <span class='m-label'>{m.label || m.host || 'Mirror'}</span>
                <span class='m-host'>{m.host || ''} ↗</span>
              </a>
            </li>
          {/each}
        </ul>
      {:else}
        <p class='status'>{failed || 'No direct website mirrors were found for this release.'}</p>
      {/if}

      {#if viewPage || listingUrl}
        <div class='footer-links'>
          {#if listingUrl}
            <a href={listingUrl} target='_blank' rel='noopener noreferrer'>Open release listing ↗</a>
          {/if}
          {#if viewPage && viewPage !== listingUrl}
            <a href={viewPage} target='_blank' rel='noopener noreferrer'>Open Anime Tosho page ↗</a>
          {/if}
        </div>
      {/if}
    {/if}
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 1rem;
  }
  .scrim {
    position: fixed;
    inset: 0;
    background: rgba(5, 7, 11, 0.76);
    backdrop-filter: blur(4px);
    border: 0;
    padding: 0;
    cursor: default;
  }
  .dialog {
    position: relative;
    z-index: 1;
    width: 100%;
    max-width: 32rem;
    max-height: 85vh;
    overflow: auto;
    background: var(--ari-panel);
    border: 1px solid var(--ari-border);
    border-radius: 0.85rem;
    padding: 1.25rem;
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
  }
  .dialog-head {
    display: flex;
    align-items: flex-start;
    gap: 0.75rem;
    margin-bottom: 0.9rem;
  }
  .dialog-head > div { min-width: 0; flex: 1; }
  h2 { margin: 0; font-size: 1.15rem; }
  .sub {
    margin: 0.25rem 0 0;
    color: var(--ari-muted);
    font-size: 0.85rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .close-btn {
    flex: none;
    width: 2rem;
    height: 2rem;
    border-radius: 0.5rem;
    border: 1px solid var(--ari-border);
    background: var(--ari-card);
    color: var(--ari-muted);
    cursor: pointer;
    display: grid;
    place-items: center;
  }
  .close-btn:hover { color: var(--ari-text); background: var(--ari-card-hover); }
  .warn {
    background: rgba(251, 191, 36, 0.09);
    border: 1px solid rgba(251, 191, 36, 0.28);
    border-radius: 0.6rem;
    padding: 0.7rem 0.85rem;
    margin-bottom: 0.9rem;
    font-size: 0.85rem;
  }
  .warn.danger {
    background: rgba(248, 113, 113, 0.1);
    border-color: rgba(248, 113, 113, 0.35);
  }
  .warn strong { display: block; margin-bottom: 0.2rem; color: #fbbf24; }
  .warn.danger strong { color: #f87171; }
  .warn p { margin: 0; color: var(--ari-muted); line-height: 1.4; }
  .status { color: var(--ari-muted); font-size: 0.9rem; margin: 0.8rem 0; }
  .mirror-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }
  .mirror-list a {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.65rem 0.85rem;
    border-radius: 0.55rem;
    background: var(--ari-card);
    border: 1px solid var(--ari-border);
    color: var(--ari-text);
    text-decoration: none;
    font-weight: 600;
    font-size: 0.9rem;
  }
  .mirror-list a:hover { background: var(--ari-card-hover); border-color: var(--ari-accent-dim); }
  .m-host { color: var(--ari-link); font-weight: 500; font-size: 0.82rem; }
  .footer-links {
    display: flex;
    flex-wrap: wrap;
    gap: 0.9rem;
    margin-top: 1rem;
    padding-top: 0.85rem;
    border-top: 1px solid var(--ari-border);
    font-size: 0.86rem;
  }
  .footer-links a { color: var(--ari-link); text-decoration: none; }
  .footer-links a:hover { text-decoration: underline; }
</style>
