<script>
  /**
   * One release, as the app's release card shows a served row (TorrentCard.svelte, `result.served`): every word and chip is the
   * server's (`POST /rank` rows mapped by rankedModal.js: the cleaned name, the labels, the terms, the size per episode, the seeder
   * badge). Only the shell is the web's: no play or download actions, a link to the release page and the magnet instead.
   */
  import { fastPrettyBytes, since } from '@/modules/util.js'

  /** A modal row (`rankedModal.js` `modalRowOf`). */
  export let result
  /** `{ badge, why }` for a "Possibly inaccurate" or other-language row. @type {{ badge: string, why?: string } | null} */
  export let reason = null
  /** A proven release nobody could count (a listed 0 included): "Seeders unknown" (owner 2026-11-06). */
  export let seedersUnknown = false

  /** The nyaa tracker the index's releases are listed on. */
  const NYAA_TRACKER = 'http://nyaa.tracker.wf:7777/announce'

  $: served = result?.served || {}
  $: type = served.cardType === 'best' ? 'best' : 'default'
  $: magnet = /^[0-9a-f]{40}$/i.test(String(result?.hash || ''))
    ? `magnet:?xt=urn:btih:${result.hash}&dn=${encodeURIComponent(result.title || '')}&tr=${encodeURIComponent(NYAA_TRACKER)}`
    : ''
  $: pageUrl = result?.pageUrl || result?.toshoUrl || ''
  $: labels = [...(reason?.badge ? [{ text: reason.badge, cls: 'chip-warn', title: reason.why || undefined }] : []), ...(served.labels || [])]
  $: perEpisode = served.packSize?.perEpisode
  $: date = result?.date instanceof Date ? result.date : new Date(NaN)
</script>

<article class='card' class:best={type === 'best'} data-hash={result.hash || ''} data-type={type} data-section={result.ladderSection || ''}>
  <div class='head'>
    <span class='group'>{served.groupName || '–'}</span>
    <span class='links'>
      {#if pageUrl}<a href={pageUrl} target='_blank' rel='noopener noreferrer'>Release page</a>{/if}
      {#if magnet}<a href={magnet}>Magnet</a>{/if}
    </span>
  </div>
  <div class='name' title={result.title}>{served.displayName || result.title || '–'}</div>
  <div class='meta'>
    <span class='facts'>
      {#if perEpisode}
        <span title='{fastPrettyBytes(result.size)}'>{served.packSize.estimate ? '~' : ''}{fastPrettyBytes(perEpisode)}</span>
      {:else}
        <span>{result.size ? fastPrettyBytes(result.size) : '–'}</span>
      {/if}
      {#if served.showSeeders}
        <span class='sep'>•</span>
        <span class='seeds seed-{seedersUnknown ? '' : (served.seedTier || '')}'>{result.seeders == null || seedersUnknown ? 'Seeders unknown' : `${result.seeders} ${result.seeders === 1 ? 'seeder' : 'seeders'}`}</span>
      {/if}
      <span class='sep'>•</span>
      <span>{Number.isFinite(date.getTime()) ? since(date) : '–'}</span>
    </span>
    <span class='chips'>
      {#each labels as label}<span class='chip {label.cls}' title={label.title}>{label.text}</span>{/each}
      {#each served.terms || [] as term}<span class='chip' style='--chip: {term.chip}'>{term.text}</span>{/each}
    </span>
  </div>
</article>

<style>
  .card {
    background: var(--web-card);
    border-radius: 0.6rem;
    padding: 1rem 1.2rem;
    margin-bottom: 0.6rem;
    border: 1px solid transparent;
  }
  .card:hover { background: var(--web-card-hover); }
  .card.best { border-color: var(--web-good-dim); }
  .head { display: flex; align-items: baseline; gap: 1rem; }
  .group { font-weight: 700; font-size: 1.15rem; }
  .links { margin-left: auto; display: flex; gap: 1rem; font-size: 0.9rem; white-space: nowrap; }
  .links a { color: var(--web-link); text-decoration: none; }
  .links a:hover { color: var(--web-text); }
  .name { color: var(--web-muted); font-size: 0.95rem; margin: 0.25rem 0 0.5rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .meta { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 1rem; font-size: 0.9rem; }
  .facts { display: flex; gap: 0.4rem; white-space: nowrap; }
  .sep { color: var(--web-faint); }
  .seeds { font-weight: 600; }
  .seed-dead { color: #f87171; }
  .seed-low { color: #fbbf24; }
  .seed-ok, .seed-good { color: #4ade80; }
  .chips { display: flex; flex-wrap: wrap; gap: 0.35rem; margin-left: auto; justify-content: flex-end; }
  /* TorrentCard.svelte's palette for the label classes the server names. */
  .chip {
    --chip: #94a3b8;
    color: var(--chip);
    background: color-mix(in srgb, var(--chip) 14%, transparent);
    border-radius: 0.35rem;
    padding: 0.15rem 0.5rem;
    font-weight: 700;
    font-size: 0.8rem;
    white-space: nowrap;
  }
  .chip-good { --chip: #4ade80; }
  .chip-warn { --chip: #fbbf24; }
  .chip-bad { --chip: #f87171; }
  .seadex-badge { --chip: #60a5fa; }
  .chip.seadex-badge-best { background: color-mix(in srgb, var(--chip) 32%, transparent); }
  .kind-fansub { --chip: #f472b6; }
  .section-recent { --chip: #4ade80; }
  .section-seadex { --chip: #60a5fa; }
  .section-fansub { --chip: #f472b6; }
  .section-disc { --chip: #fb923c; }
  .section-ripper { --chip: #a78bfa; }
</style>
