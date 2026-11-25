<script>
  /**
   * One ranked release row: exact labels, cleaned display name, pack sizing, and seeder tier
   * from the shared `rankedModal.js` row mapping.
   *
   * - Single merged Magnet link (left-click launches magnet URI; right-click opens custom context menu).
   * - `⋯` opens the full row menu (including Website links, .torrent download, infohash copy).
   * - No Score breakdown UI anywhere.
   * - Color reserved strictly for Best match, SeaDex/Curated, warnings, and low/no seeders.
   * - Technical terms render as one quiet comma-separated inline run (hiding redundant chosen resolution).
   */
  import { releaseHostLabel, releasePageUrl } from '@/modules/seasonal/grab/modalView.js'
  import { formatBytes, timeAgo, formatDateTime, magnetUriOf, copyToClipboard, mapLabelText, extractGroupFromName } from './format.js'
  import { standaloneText, knownMirrorCount, lookedUpMirrors } from './pipeline.js'

  export let result
  /** @type {{ badge?: string, rawBadge?: string, why?: string, cls?: string } | null} */
  export let reason = null
  export let seedersUnknown = false
  export let isPrivate = false
  export let showWhy = false
  export let wantRes = '1080'
  export let onOpenMenu = null
  export let onOpenMirrors = null
  export let onMagnetClick = null
  export let onToast = null

  function normChip (s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  }

  const COLORED_CHIP_CLASSES = new Set([
    'chip-good', 'chip-warn', 'chip-bad',
    'seadex-badge', 'seadex-badge-best', 'section-seadex'
  ])

  function mapLabelClass (cls) {
    // Only best, curated/SeaDex, warning, and bad carry color; ordinary classifications stay neutral.
    const kept = String(cls || '').split(/\s+/).filter((c) => COLORED_CHIP_CLASSES.has(c))
    return kept.length ? kept.join(' ') : 'chip-neutral'
  }

  function isChosenResolution (text, res) {
    if (!res) return false
    const t = String(text || '').trim().toLowerCase()
    if (t === `${res}p`) return true
    if (res === '1080' && t === '1920x1080') return true
    if (res === '720' && t === '1280x720') return true
    if (res === '2160' && (t === '3840x2160' || t === '4k')) return true
    if (res === '480' && (t === '854x480' || t === '640x480')) return true
    return false
  }

  function friendlyIndexer (raw, row) {
    const s = String(raw || '').trim()
    if (s) {
      const known = {
        animetosho: 'Anime Tosho',
        nzbgeek: 'NZBGeek',
        drunkenslug: 'DrunkenSlug',
        nzbplanet: 'NZBplanet',
        abnzb: 'abNZB'
      }
      return known[s.toLowerCase()] || s
    }
    const host = releaseHostLabel(row)
    return host && !/\bshiru\b/i.test(host) ? host : ''
  }

  function friendlyPrivateTracker (raw) {
    const host = String(raw || '').trim().toLowerCase().replace(/^www\./, '')
    if (!host || host === '–' || host === '-') return ''
    const known = {
      'animebytes.tv': 'AnimeBytes',
      'bakabt.me': 'BakaBT',
      'beyond-hd.me': 'BeyondHD',
      'blutopia.cc': 'Blutopia',
      'aither.cc': 'Aither',
      'privatehd.to': 'PrivateHD',
      'animetorrents.me': 'AnimeTorrents',
      'u2.dmhy.org': 'U2'
    }
    return known[host] || host
  }

  $: served = result?.served || {}
  $: type = served.cardType === 'best' ? 'best' : 'default'
  $: privateTrackerName = isPrivate ? friendlyPrivateTracker(result?.privateTracker) : ''
  $: groupLabel = served.groupName || (isPrivate ? (extractGroupFromName(result?.title) || privateTrackerName) : '')
  $: isNzb = result?.kind === 'nzb'
  $: magnet = magnetUriOf(result)
  $: listingUrl = releasePageUrl(result)
  $: nzbIndexer = isNzb ? friendlyIndexer(result?.nzb?.indexer, result) : ''
  $: nzbId = result?.nzb?.id ? String(result.nzb.id) : ''
  $: isPack = !!result?.batch
  $: perEpisode = served.packSize?.perEpisode
  $: date = result?.date instanceof Date ? result.date : new Date(NaN)
  $: dateValid = result?.dateKnown !== false && Number.isFinite(date.getTime())
  $: dangerous = Array.isArray(result?.dangerousFiles) && result.dangerousFiles.length ? result.dangerousFiles : null

  $: chipAndTech = (() => {
    const chips = []
    const neutralTerms = []
    const seen = new Set()
    const groupNorm = normChip(groupLabel)
    if (groupNorm) seen.add(groupNorm)
    const rawReasonNorm = reason?.rawBadge ? normChip(reason.rawBadge) : ''
    const pushChip = (text, cls, title = '') => {
      const k = normChip(text)
      if (!k || seen.has(k)) return
      seen.add(k)
      chips.push({ text, cls, title: title ? standaloneText(title) : '' })
    }
    if (reason?.badge) pushChip(reason.badge, mapLabelClass(reason.cls || 'chip-warn'))
    const rawLabels = served.labels || []
    // Ensure Best match always wins over a curated chip if both ever appear on a data-type="best" row
    const orderedLabels = type === 'best'
      ? [...rawLabels].sort((a, b) => (mapLabelText(b.text) === 'Best match' ? 1 : 0) - (mapLabelText(a.text) === 'Best match' ? 1 : 0))
      : rawLabels
    for (const l of orderedLabels) {
      const mapped = mapLabelText(l.text)
      const k = normChip(mapped)
      if (!k || seen.has(k)) continue
      if (reason?.badge && (k === 'stale' || (rawReasonNorm && k === rawReasonNorm))) continue
      if (k === 'best match' && chips.some((c) => normChip(c.text).includes('curated'))) continue
      if (k.includes('curated') && seen.has('best match')) continue
      const cls = mapLabelClass(l.cls)
      if (cls === 'chip-neutral') {
        // Keep ordinary source/classification labels (e.g. Blu-ray, Fansub) in the quiet tech run so the same fact is never rendered two ways
        seen.add(k)
        neutralTerms.push(mapped)
      } else {
        const chipTitle = String(l.text || '').trim() === 'Too big to auto-download'
          ? 'Curated, but larger than your preferred file size.'
          : (l.title || '')
        pushChip(mapped, cls, chipTitle)
      }
    }
    if (isPack) {
      pushChip(result.episodesCovered ? `Pack of ${result.episodesCovered}` : 'Pack', 'chip-neutral')
    }
    if (isPrivate && privateTrackerName && normChip(privateTrackerName) !== groupNorm) {
      pushChip(privateTrackerName, 'chip-neutral')
    }
    const techParts = [...neutralTerms]
    for (const t of served.terms || []) {
      const text = String(t?.text || '').trim()
      if (!text) continue
      if (isChosenResolution(text, wantRes)) continue
      const k = normChip(text)
      if (!k || seen.has(k)) continue
      seen.add(k)
      techParts.push(text)
    }
    return { chips, tech: techParts.join(', ') }
  })()

  $: meaningChips = chipAndTech.chips
  $: techSummary = chipAndTech.tech

  $: hasSeadexChip = meaningChips.some((c) => {
    const k = normChip(c.text)
    return k.includes('seadex') || k.includes('curated')
  })
  $: showTrustCheck = !isPrivate && !result?.seadex && !!result?.trusted
  $: showSeadexMark = !isPrivate && !!result?.seadex && !hasSeadexChip

  $: seedsNum = result?.seeders == null ? null : Number(result.seeders)
  $: seedState = (() => {
    if (isNzb) return 'nzb'
    if (isPrivate) return 'private'
    if (seedersUnknown) return 'unknown'
    if (!served.showSeeders && seedsNum == null) return 'none'
    if (seedsNum == null) return 'unknown'
    if (seedsNum === 0) return 'dead'
    if (seedsNum < 10) return 'low'
    return 'ok'
  })()

  $: mirrorCount = !isPrivate && !isNzb && onOpenMirrors ? (knownMirrorCount(result, $lookedUpMirrors) || 0) : 0
  $: hasPrimaryAction = !!(magnet || (isNzb && (listingUrl || nzbId)) || mirrorCount > 0)

  async function copyPostId () {
    if (!nzbId) return
    const ok = await copyToClipboard(nzbId)
    onToast?.(ok ? (nzbIndexer ? `${nzbIndexer} post ID copied` : 'Post ID copied') : 'Could not copy to clipboard')
  }

  function handleMoreClick (e) {
    e.stopPropagation()
    const rect = e.currentTarget.getBoundingClientRect()
    onOpenMenu?.(result, rect.right, rect.bottom + 4, { isPrivate, alignRight: true, focusFirst: e.detail === 0 })
  }

  function handleMagnetClick () {
    onMagnetClick?.(result)
  }
</script>

<article
  class='rel'
  class:is-best={type === 'best'}
  class:is-private={isPrivate}
  class:no-primary={!hasPrimaryAction}
  data-hash={result.hash || ''}
  data-type={type}
  data-section={result.ladderSection || ''}
  data-row-key={result.key || result.hash || result.title || ''}
>
  <div class='rel-main'>
    <div class='rel-head'>
      <span class='group' class:group-muted={!groupLabel}>{groupLabel || 'Unknown group'}</span>

      {#if showSeadexMark}
        <span class='mark seadex' role='img' aria-label='Curated on SeaDex' title='Curated on SeaDex'>
          <svg viewBox='0 0 16 16' width='14' height='14' fill='none' stroke='currentColor' stroke-width='1.6' aria-hidden='true'>
            <circle cx='8' cy='6' r='3.6' /><path d='M5.5 9.2 4.6 14 8 12.2 11.4 14l-.9-4.8' />
          </svg>
        </span>
      {:else if showTrustCheck}
        <span class='mark trusted' role='img' aria-label={result.trustedBy === 'group' ? 'Trusted group' : 'Trusted uploader'} title={result.trustedBy === 'group' ? 'Trusted group' : 'Trusted uploader'}>
          <svg viewBox='0 0 16 16' width='14' height='14' fill='none' stroke='currentColor' stroke-width='1.6' aria-hidden='true'>
            <circle cx='8' cy='8' r='6' /><path d='m5.5 8.1 1.7 1.7 3.4-3.6' stroke-linecap='round' stroke-linejoin='round' />
          </svg>
        </span>
      {/if}

      {#each meaningChips as chip}
        <span class='chip {chip.cls}' title={chip.title || undefined}>{chip.text}</span>
      {/each}

      {#if techSummary}
        <span class='tech-run' title={techSummary}>{techSummary}</span>
      {/if}
    </div>

    <div class='rel-name' title={result.title}>{served.displayName || result.title || '–'}</div>

    {#if showWhy && reason?.why}
      <div class='rel-why'>{reason.why}</div>
    {/if}

    {#if dangerous}
      <div class='danger-note'>
        Contains unexpected executable files: {dangerous.slice(0, 3).join(', ')}{dangerous.length > 3 ? ` (+${dangerous.length - 3} more)` : ''}
      </div>
    {/if}
  </div>

  <div class='rel-facts'>
    <div class='fact-size'>
      {#if isPack && result.size}
        <span class='size-main'>{formatBytes(result.size)}</span>
        {#if perEpisode}
          <span class='size-sub'>{served.packSize.estimate ? '~' : ''}{formatBytes(perEpisode)} per ep</span>
        {/if}
      {:else if perEpisode}
        <span class='size-main'>{served.packSize.estimate ? '~' : ''}{formatBytes(perEpisode)} per ep</span>
      {:else}
        <span class='size-main'>{formatBytes(result.size)}</span>
      {/if}
    </div>

    <div class='fact-seeds'>
      {#if seedState === 'nzb'}
        <span class='seeds-muted'>{nzbIndexer || 'Usenet'}</span>
      {:else if seedState === 'private'}
        <span class='seeds-muted'>{privateTrackerName ? `${privateTrackerName} (private)` : 'Private tracker'}</span>
      {:else if seedState === 'ok'}
        <span class='seeds-plain'>{seedsNum} {seedsNum === 1 ? 'seeder' : 'seeders'}</span>
      {:else if seedState === 'low'}
        <span class='seed-chip low'>{seedsNum} {seedsNum === 1 ? 'seeder' : 'seeders'}</span>
      {:else if seedState === 'dead'}
        <span class='seed-chip dead'>No seeders</span>
      {:else if seedState === 'unknown'}
        <span class='seeds-muted'>Seeders unknown</span>
      {/if}
    </div>

    <div class='fact-age' class:age-empty={!dateValid} title={dateValid ? formatDateTime(date) : ''}>
      {dateValid ? timeAgo(date) : '–'}
    </div>
  </div>

  <div class='rel-acts'>
    {#if mirrorCount > 0}
      <button
        type='button'
        class='btn mirrors'
        on:click|stopPropagation={() => onOpenMirrors(result)}
        title={mirrorCount === 1 ? '1 website mirror' : `${mirrorCount} website mirrors`}
        aria-label={mirrorCount === 1 ? 'Mirrors (1 website link)' : `Mirrors (${mirrorCount} website links)`}
      >
        <svg class='mir-ic' viewBox='0 0 16 16' width='13' height='13' fill='none' stroke='currentColor' stroke-width='1.55' stroke-linecap='round' stroke-linejoin='round' aria-hidden='true'>
          <circle cx='8' cy='8' r='5.8' />
          <path d='M2.4 8h11.2M8 2.2c1.6 1.6 2.4 3.6 2.4 5.8S9.6 12.2 8 13.8C6.4 12.2 5.6 10.2 5.6 8S6.4 3.8 8 2.2Z' />
        </svg>
        Mirrors
      </button>
    {/if}
    {#if magnet}
      <a
        class='btn go'
        href={magnet}
        data-magnet-link='true'
        on:click={handleMagnetClick}
        title='Open in your torrent app (right-click to copy)'
      >
        <svg viewBox='0 0 16 16' width='14' height='14' fill='none' stroke='currentColor' stroke-width='1.7' stroke-linecap='round' aria-hidden='true'>
          <path d='M4 3v5a4 4 0 0 0 8 0V3' /><path d='M3 5.5h2M11 5.5h2' />
        </svg>
        Magnet
      </a>
    {:else if isNzb && listingUrl}
      <a class='btn go nzb-act' href={listingUrl} target='_blank' rel='noopener noreferrer'>
        Open listing
      </a>
    {:else if isNzb && nzbId}
      <button type='button' class='btn go nzb-act' on:click={copyPostId} title={nzbIndexer ? `Copy ${nzbIndexer} post ID` : 'Copy post ID'}>
        Copy post ID
      </button>
    {/if}
    <button type='button' class='btn more' aria-haspopup='menu' aria-label='More actions' title='More actions' on:click={handleMoreClick}>
      <svg viewBox='0 0 16 16' width='15' height='15' fill='currentColor' aria-hidden='true'>
        <circle cx='3.5' cy='8' r='1.2' /><circle cx='8' cy='8' r='1.2' /><circle cx='12.5' cy='8' r='1.2' />
      </svg>
    </button>
  </div>
</article>

<style>
  .rel {
    display: grid;
    grid-column: 1 / -1;
    grid-template-columns: subgrid;
    align-items: center;
    padding: 13px 16px;
    border-radius: 12px;
    background: var(--raise);
    transition: background 100ms ease;
  }
  .rel:hover {
    background: #2b2c32;
  }
  .rel.is-best {
    box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.28);
  }
  .rel.is-best:hover {
    background: #2e2f36;
  }
  .rel.is-private {
    background: rgba(38, 39, 44, 0.65);
  }

  .rel-main {
    min-width: 0;
    padding-right: 12px;
  }
  .rel-head {
    display: flex;
    flex-wrap: nowrap;
    align-items: center;
    gap: 7px;
    min-width: 0;
    line-height: 1.25;
  }
  .group {
    flex: 0 1 auto;
    min-width: 0;
    font-size: 15px;
    font-weight: 700;
    color: var(--ink);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .group.group-muted {
    font-weight: 600;
    color: var(--ink-2);
  }
  .mark {
    display: inline-flex;
    align-items: center;
    flex: none;
  }
  .mark.seadex { color: #60a5fa; }
  .mark.trusted { color: var(--ink-3); }

  .chip {
    flex: none;
    display: inline-flex;
    align-items: center;
    padding: 2px 7px;
    border-radius: 6px;
    font-size: 12px;
    font-weight: 600;
    line-height: 1.3;
    white-space: nowrap;
    --chip: #adada9;
    background: color-mix(in srgb, var(--chip) 18%, transparent);
    color: color-mix(in srgb, var(--chip) 62%, #ffffff);
  }
  .chip-good { --chip: #4ade80; }
  .chip-warn { --chip: #fbbf24; }
  .chip-bad { --chip: #f87171; }
  .chip-neutral {
    font-weight: 500;
    background: rgba(255, 255, 255, 0.07);
    color: var(--ink-2);
  }
  .seadex-badge,
  .section-seadex { --chip: #60a5fa; }
  .chip.seadex-badge-best {
    background: color-mix(in srgb, #60a5fa 24%, transparent);
    color: #bfdbfe;
  }

  .tech-run {
    font-size: 12.5px;
    color: var(--ink-3);
    line-height: 1.3;
    flex: 1 1 0;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .rel-name {
    margin-top: 5px;
    font-size: 13.5px;
    color: var(--ink-2);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .rel-why {
    margin-top: 4px;
    font-size: 12.5px;
    color: var(--ink-3);
    line-height: 1.35;
  }
  .danger-note {
    margin-top: 6px;
    padding: 5px 9px;
    border-radius: 6px;
    font-size: 12.5px;
    color: #fca5a5;
    background: rgba(248, 113, 113, 0.14);
  }

  .rel-facts {
    display: contents;
  }
  .fact-size {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    text-align: right;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .size-main {
    font-size: 13.5px;
    font-weight: 600;
    color: var(--ink);
  }
  .size-sub {
    font-size: 12px;
    color: var(--ink-3);
    margin-top: 1px;
  }

  .fact-seeds {
    display: flex;
    justify-content: flex-end;
    text-align: right;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .seeds-plain {
    font-size: 13.5px;
    color: var(--ink-2);
  }
  .seeds-muted {
    font-size: 13px;
    color: var(--ink-3);
  }
  .seed-chip {
    display: inline-flex;
    align-items: center;
    padding: 2px 7px;
    border-radius: 6px;
    font-size: 12.5px;
    font-weight: 600;
  }
  .seed-chip.low {
    background: rgba(251, 191, 36, 0.18);
    color: #fde68a;
  }
  .seed-chip.dead {
    background: rgba(248, 113, 113, 0.18);
    color: #fecaca;
  }

  .fact-age {
    font-size: 13px;
    color: var(--ink-3);
    text-align: right;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  .rel-acts {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
    white-space: nowrap;
  }

  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 32px;
    padding: 0 11px;
    border: 0;
    border-radius: 8px;
    font: inherit;
    font-size: 13px;
    font-weight: 600;
    text-decoration: none;
    cursor: pointer;
    color: var(--ink);
    background: rgba(255, 255, 255, 0.08);
    transition: background 100ms ease, color 100ms ease;
  }
  .btn:hover { background: rgba(255, 255, 255, 0.14); }
  .btn:focus-visible { outline: 2px solid rgba(255, 255, 255, 0.5); outline-offset: 1px; }

  .btn.go {
    min-width: 98px;
    background: rgba(255, 255, 255, 0.15);
    color: var(--ink);
  }
  .btn.go.nzb-act {
    min-width: 114px;
  }
  .btn.go:hover { background: rgba(255, 255, 255, 0.22); }
  .rel.is-best .btn.go {
    background: rgba(255, 255, 255, 0.22);
  }
  .rel.is-best .btn.go:hover {
    background: rgba(255, 255, 255, 0.3);
  }

  .btn.mirrors {
    gap: 5px;
    padding: 0 9px;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--ink-2);
    background: rgba(255, 255, 255, 0.06);
  }
  .btn.mirrors:hover {
    background: rgba(255, 255, 255, 0.13);
    color: var(--ink);
  }

  .btn.more {
    width: 32px;
    padding: 0;
    background: transparent;
    color: var(--ink-3);
  }
  .btn.more:hover {
    background: rgba(255, 255, 255, 0.09);
    color: var(--ink);
  }

  /* Tablet: stacked facts in 3 aligned tracks below name so seeders still scan vertically */
  @media (max-width: 1099px) {
    .rel {
      grid-template-columns: minmax(0, 1fr) auto;
      grid-template-rows: auto auto;
      gap: 8px 14px;
      align-items: start;
    }
    .rel-main {
      grid-column: 1;
      grid-row: 1;
      padding-right: 0;
    }
    .rel-acts {
      grid-column: 2;
      grid-row: 1 / span 2;
      align-self: center;
    }
    .rel-facts {
      grid-column: 1;
      grid-row: 2;
      display: grid;
      grid-template-columns: minmax(86px, 148px) minmax(84px, 118px) auto;
      align-items: baseline;
      gap: 4px 10px;
    }
    .fact-size {
      flex-direction: row;
      align-items: baseline;
      justify-content: flex-start;
      text-align: left;
      gap: 6px;
    }
    .fact-seeds {
      justify-content: flex-start;
      text-align: left;
    }
    .fact-age {
      text-align: left;
    }
  }

  /* Phone: roomy 3-row stack (title, single-line facts, full-width actions) so Mirrors + Magnet never crowd */
  @media (max-width: 639px) {
    .rel {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto auto auto;
      padding: 12px 13px;
      gap: 8px;
      align-items: start;
    }
    .rel-main {
      grid-column: 1 / -1;
      grid-row: 1;
      padding-right: 0;
    }
    .rel-head {
      gap: 6px;
    }
    .chip {
      padding: 2px 6px;
      font-size: 11.5px;
    }
    .rel-name {
      margin-top: 4px;
      white-space: normal;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
    }
    .rel-facts {
      grid-column: 1 / -1;
      grid-row: 2;
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 4px 12px;
      min-width: 0;
    }
    .fact-size {
      flex-basis: auto;
      flex-direction: row;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 2px 5px;
      white-space: normal;
    }
    .fact-age {
      font-size: 12.5px;
    }
    .fact-age.age-empty {
      display: none;
    }
    .rel.no-primary {
      grid-template-columns: minmax(0, 1fr) auto;
      grid-template-rows: auto auto;
      gap: 6px 8px;
    }
    .rel.no-primary .rel-main {
      grid-column: 1;
      grid-row: 1;
    }
    .rel.no-primary .rel-acts {
      grid-column: 2;
      grid-row: 1;
      align-self: start;
      padding-top: 0;
      margin: -4px -4px 0 0;
    }
    .rel.no-primary .rel-facts {
      grid-column: 1 / -1;
      grid-row: 2;
    }
    .rel-acts {
      grid-column: 1 / -1;
      grid-row: 3;
      justify-content: flex-start;
      align-self: stretch;
      flex-wrap: nowrap;
      gap: 8px;
      padding-top: 2px;
    }
    .btn {
      height: 38px;
      padding: 0 12px;
    }
    .btn.go {
      flex: 1 1 auto;
      min-width: 0;
    }
    .btn.mirrors {
      flex: 0 1 auto;
      min-width: 96px;
      padding: 0 11px;
      font-size: 13px;
    }
    .btn.more {
      flex: none;
      width: 38px;
      margin-left: 0;
    }
  }
</style>
