<script>
  /**
   * One ranked release card: every label, chip, cleaned display name, size estimate, and seeder tier comes straight
   * from the shared `rankedModal.js` row mapping. Adds browser-native actions (Copy Magnet, Magnet, .torrent, Mirrors,
   * Release Page, Usenet post copy, and optional Score breakdown).
   */
  import { releasePageUrl } from '@/modules/seasonal/grab/modalView.js'
  import { packOnlyLine, PACK_WHOLE_SIZE } from '@/modules/seasonal/grab/packWords.js'
  import { formatBytes, timeAgo, formatDateTime, copyToClipboard } from './format.js'

  export let result
  /** @type {{ badge: string, why?: string, cls?: string } | null} */
  export let reason = null
  export let seedersUnknown = false
  export let episode = null
  export let isPrivate = false
  export let onMirrors = null

  const NYAA_TRACKER = 'http://nyaa.tracker.wf:7777/announce'

  let copiedWhat = ''
  let copyTimer = null
  let showScore = false

  function markCopied (what) {
    copiedWhat = what
    clearTimeout(copyTimer)
    copyTimer = setTimeout(() => { copiedWhat = '' }, 1800)
  }

  async function doCopy (text, what) {
    if (await copyToClipboard(text)) markCopied(what)
  }

  $: served = result?.served || {}
  $: type = served.cardType === 'best' ? 'best' : 'default'
  $: isNzb = result?.kind === 'nzb'
  $: hashValid = /^[0-9a-f]{40}$/i.test(String(result?.hash || ''))
  $: magnet = !isNzb && !isPrivate && hashValid
    ? `magnet:?xt=urn:btih:${result.hash}&dn=${encodeURIComponent(result.title || '')}&tr=${encodeURIComponent(NYAA_TRACKER)}`
    : ''
  $: torrentUrl = !isNzb && !isPrivate && /^https?:\/\//i.test(String(result?.link || '')) ? result.link : ''
  $: pageUrl = releasePageUrl(result)
  $: canMirrors = !isNzb && !isPrivate && !!onMirrors && (hashValid || result?.mirrors?.length > 0 || !!result?.toshoUrl)
  $: labels = [
    ...(reason?.badge ? [{ text: reason.badge, cls: reason.cls || 'chip-warn', title: reason.why || undefined }] : []),
    ...(served.labels || [])
  ]
  $: perEpisode = served.packSize?.perEpisode
  $: isPack = !!result?.batch
  $: packNote = isPack ? packOnlyLine({ episode, streamed: true }) : ''
  $: date = result?.date instanceof Date ? result.date : new Date(NaN)
  $: dateValid = result?.dateKnown !== false && Number.isFinite(date.getTime())
  $: scoreRows = served.scoreBreakdown?.rows || []
  $: nzbIndexer = result?.nzb?.indexer ? String(result.nzb.indexer) : ''
  $: nzbId = result?.nzb?.id ? String(result.nzb.id) : ''
  $: dangerous = Array.isArray(result?.dangerousFiles) && result.dangerousFiles.length ? result.dangerousFiles : null
</script>

<article
  class='card'
  class:best={type === 'best'}
  class:private-row={isPrivate}
  data-hash={result.hash || ''}
  data-type={type}
  data-section={result.ladderSection || ''}
>
  <div class='head'>
    <div class='identity'>
      {#if result.seadex}
        <span class='mark seadex' title='Curated on SeaDex'>★</span>
      {:else if result.trusted}
        <span class='mark trusted' title={result.trustedBy === 'group' ? 'Trusted group' : 'Trusted uploader'}>✓</span>
      {/if}
      <span class='group'>{served.groupName || (isPrivate ? result.privateTracker : '–')}</span>
      {#if isPack}
        <span class='pack-pill' title={result.episodesCovered ? `Pack covering ${result.episodesCovered} episodes` : 'Multi-episode pack'}>
          Pack{#if result.episodesCovered}&nbsp;({result.episodesCovered} ep){/if}
        </span>
      {/if}
      {#if isNzb}
        <span class='nzb-pill'>Usenet{#if nzbIndexer} · {nzbIndexer}{/if}</span>
      {/if}
    </div>

    <div class='actions'>
      {#if magnet}
        <button type='button' class='act primary' class:copied={copiedWhat === 'magnet'} on:click={() => doCopy(magnet, 'magnet')} title='Copy magnet URI'>
          {copiedWhat === 'magnet' ? 'Copied!' : 'Copy magnet'}
        </button>
        <a class='act' href={magnet} title='Open in torrent client'>Magnet</a>
      {/if}
      {#if torrentUrl}
        <a class='act' href={torrentUrl} target='_blank' rel='noopener noreferrer' title='Download .torrent file'>.torrent</a>
      {/if}
      {#if isNzb && nzbId}
        <button type='button' class='act' class:copied={copiedWhat === 'nzb'} on:click={() => doCopy(nzbId, 'nzb')} title='Copy Usenet post ID'>
          {copiedWhat === 'nzb' ? 'Copied ID!' : 'Copy post ID'}
        </button>
      {/if}
      {#if canMirrors}
        <button type='button' class='act' on:click={() => onMirrors(result)} title='Look up direct download mirrors'>Mirrors</button>
      {/if}
      {#if pageUrl}
        <a class='act subtle' href={pageUrl} target='_blank' rel='noopener noreferrer' title='Open original listing page'>Listing ↗</a>
      {/if}
      {#if scoreRows.length}
        <button type='button' class='act icon-btn' class:active={showScore} on:click={() => { showScore = !showScore }} aria-expanded={showScore} title='Show ranking breakdown'>
          Score
        </button>
      {/if}
    </div>
  </div>

  <div class='name' title={result.title}>{served.displayName || result.title || '–'}</div>

  {#if dangerous}
    <div class='danger-note' role='alert'>
      Contains unexpected executable/script files: {dangerous.slice(0, 3).join(', ')}{dangerous.length > 3 ? ` (+${dangerous.length - 3} more)` : ''}
    </div>
  {/if}

  <div class='meta'>
    <div class='facts'>
      {#if perEpisode}
        <span class='size' title='Whole pack: {formatBytes(result.size)}'>
          {served.packSize.estimate ? '~' : ''}{formatBytes(perEpisode)}/ep
          {#if result.size}<span class='pack-total'>({formatBytes(result.size)} pack)</span>{/if}
        </span>
      {:else if isPack && result.size}
        <span class='size' title={packNote}>{PACK_WHOLE_SIZE} {formatBytes(result.size)}</span>
      {:else}
        <span class='size'>{formatBytes(result.size)}</span>
      {/if}

      {#if served.showSeeders}
        <span class='sep'>•</span>
        <span class='seeds seed-{seedersUnknown ? '' : (served.seedTier || '')}'>
          {result.seeders == null || seedersUnknown
            ? 'Seeders unknown'
            : `${result.seeders} ${result.seeders === 1 ? 'seeder' : 'seeders'}`}
        </span>
      {/if}

      {#if result.downloads != null && result.downloads > 0}
        <span class='sep'>•</span>
        <span class='dl-count' title='Recorded downloads'>{result.downloads.toLocaleString()} dl</span>
      {/if}

      {#if dateValid}
        <span class='sep'>•</span>
        <span title={formatDateTime(date)}>{timeAgo(date)}</span>
      {/if}
    </div>

    <div class='chips'>
      {#each labels as label}
        <span class='chip {label.cls}' title={label.title}>{label.text}</span>
      {/each}
      {#each served.terms || [] as term}
        <span class='chip' style='--chip: {term.chip}'>{term.text}</span>
      {/each}
    </div>
  </div>

  {#if reason?.why}
    <div class='why-line'>{reason.why}</div>
  {/if}

  {#if showScore && scoreRows.length}
    <div class='score-panel'>
      <table>
        <tbody>
          {#each scoreRows as row}
            <tr>
              <td>{row.label}</td>
              <td class='pts' class:pos={row.points > 0} class:neg={row.points < 0}>
                {row.points > 0 ? `+${row.points}` : row.points}
              </td>
            </tr>
          {/each}
          <tr class='total'>
            <td>Total</td>
            <td class='pts'>{served.scoreBreakdown.total}</td>
          </tr>
        </tbody>
      </table>
      {#if result.title && result.title !== served.displayName}
        <div class='raw-title'>Raw title: <code>{result.title}</code></div>
      {/if}
    </div>
  {/if}
</article>

<style>
  .card {
    background: var(--ari-card);
    border: 1px solid var(--ari-border);
    border-radius: 0.7rem;
    padding: 0.9rem 1.05rem;
    margin-bottom: 0.6rem;
    transition: border-color 120ms ease, background 120ms ease;
  }
  .card:hover {
    background: var(--ari-card-hover);
    border-color: var(--ari-border-strong);
  }
  .card.best {
    border-color: rgba(74, 222, 128, 0.48);
    box-shadow: inset 3px 0 0 #4ade80;
  }
  .card.private-row { opacity: 0.78; }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.75rem;
  }
  .identity {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    min-width: 0;
  }
  .mark {
    display: inline-grid;
    place-items: center;
    width: 1.35rem;
    height: 1.35rem;
    border-radius: 0.35rem;
    font-size: 0.8rem;
    font-weight: 800;
    flex: none;
  }
  .mark.seadex { color: #60a5fa; background: rgba(96, 165, 250, 0.16); }
  .mark.trusted { color: #4ade80; background: rgba(74, 222, 128, 0.14); }
  .group {
    font-weight: 700;
    font-size: 1.05rem;
    color: var(--ari-text);
  }
  .pack-pill, .nzb-pill {
    font-size: 0.72rem;
    font-weight: 700;
    padding: 0.12rem 0.45rem;
    border-radius: 0.35rem;
    background: rgba(148, 163, 184, 0.14);
    color: var(--ari-muted);
    white-space: nowrap;
  }
  .nzb-pill { color: #c084fc; background: rgba(192, 132, 252, 0.15); }
  .actions {
    margin-left: auto;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem;
  }
  .act {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.28rem 0.62rem;
    border-radius: 0.42rem;
    font: inherit;
    font-size: 0.8rem;
    font-weight: 600;
    text-decoration: none;
    color: var(--ari-text);
    background: var(--ari-surface);
    border: 1px solid var(--ari-border);
    cursor: pointer;
    white-space: nowrap;
    line-height: 1.25;
  }
  .act:hover { background: var(--ari-surface-hover); border-color: var(--ari-border-strong); }
  .act.primary {
    background: rgba(96, 165, 250, 0.16);
    border-color: rgba(96, 165, 250, 0.38);
    color: #93c5fd;
  }
  .act.primary:hover { background: rgba(96, 165, 250, 0.24); color: #dbeafe; }
  .act.copied {
    background: rgba(74, 222, 128, 0.2);
    border-color: rgba(74, 222, 128, 0.5);
    color: #86efac;
  }
  .act.subtle { color: var(--ari-muted); }
  .act.subtle:hover { color: var(--ari-text); }
  .act.icon-btn { color: var(--ari-muted); }
  .act.icon-btn.active { color: var(--ari-text); border-color: var(--ari-accent-dim); }
  .name {
    color: var(--ari-muted);
    font-size: 0.9rem;
    margin: 0.35rem 0 0.55rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .danger-note {
    font-size: 0.82rem;
    color: #fca5a5;
    background: rgba(248, 113, 113, 0.12);
    border: 1px solid rgba(248, 113, 113, 0.3);
    border-radius: 0.45rem;
    padding: 0.35rem 0.6rem;
    margin-bottom: 0.5rem;
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
    font-size: 0.86rem;
  }
  .facts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.38rem;
    color: var(--ari-muted);
  }
  .size { color: var(--ari-text); font-weight: 600; font-variant-numeric: tabular-nums; }
  .pack-total { color: var(--ari-muted); font-weight: 400; font-size: 0.8rem; margin-left: 0.25rem; }
  .sep { color: var(--ari-faint); }
  .seeds { font-weight: 700; font-variant-numeric: tabular-nums; }
  .seed-dead { color: #f87171; }
  .seed-low { color: #fbbf24; }
  .seed-ok, .seed-good { color: #4ade80; }
  .dl-count { font-variant-numeric: tabular-nums; }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.32rem;
    margin-left: auto;
    justify-content: flex-end;
  }
  .chip {
    --chip: #94a3b8;
    color: var(--chip);
    background: color-mix(in srgb, var(--chip) 14%, transparent);
    border-radius: 0.35rem;
    padding: 0.15rem 0.48rem;
    font-weight: 700;
    font-size: 0.76rem;
    white-space: nowrap;
  }
  .chip-good { --chip: #4ade80; }
  .chip-warn { --chip: #fbbf24; }
  .chip-bad { --chip: #f87171; }
  .chip-neutral { --chip: #94a3b8; }
  .seadex-badge { --chip: #60a5fa; }
  .chip.seadex-badge-best { background: color-mix(in srgb, var(--chip) 30%, transparent); }
  .kind-fansub { --chip: #f472b6; }
  .section-recent { --chip: #4ade80; }
  .section-seadex { --chip: #60a5fa; }
  .section-fansub { --chip: #f472b6; }
  .section-disc { --chip: #fb923c; }
  .section-ripper { --chip: #a78bfa; }
  .why-line {
    margin-top: 0.45rem;
    font-size: 0.8rem;
    color: var(--ari-muted);
  }
  .score-panel {
    margin-top: 0.65rem;
    padding-top: 0.65rem;
    border-top: 1px solid var(--ari-border);
    font-size: 0.82rem;
  }
  .score-panel table {
    width: 100%;
    max-width: 24rem;
    border-collapse: collapse;
  }
  .score-panel td { padding: 0.15rem 0; color: var(--ari-muted); }
  .score-panel td.pts { text-align: right; font-variant-numeric: tabular-nums; font-weight: 700; color: var(--ari-text); }
  .score-panel td.pts.pos { color: #4ade80; }
  .score-panel td.pts.neg { color: #f87171; }
  .score-panel tr.total td { border-top: 1px solid var(--ari-border); padding-top: 0.3rem; font-weight: 700; color: var(--ari-text); }
  .raw-title {
    margin-top: 0.5rem;
    color: var(--ari-muted);
    word-break: break-all;
    font-size: 0.78rem;
  }
  .raw-title code { color: var(--ari-text); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  @media (max-width: 640px) {
    .card { padding: 0.8rem 0.85rem; }
    .actions { margin-left: 0; width: 100%; }
    .chips { margin-left: 0; justify-content: flex-start; }
  }
</style>
