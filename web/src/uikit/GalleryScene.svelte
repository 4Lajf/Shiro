<script>
  /**
   * Direct-mounted component galleries rendered inside the UI Kit's responsive viewport frame:
   * - `gallery-rows`: every ReleaseCard state, chip tone, seeder tier, Mirrors button, pack size, and warning.
   * - `gallery-overlays`: interactive triggers for every MirrorsModal state and every ContextMenu variant.
   */
  import { modalRowOf, privateModalRowOf } from '@/modules/seasonal/grab/rankedModal.js'
  import { possiblyInaccurateBadge, possiblyInaccurateTone, possiblyInaccurateWhy } from '@/modules/seasonal/grab/possiblyInaccurate.js'
  import { RICH_RANK_RESPONSE, makeServedRow } from './fixtures.js'
  import ReleaseCard from '../ReleaseCard.svelte'
  import MirrorsModal from '../MirrorsModal.svelte'
  import ContextMenu from '../ContextMenu.svelte'

  export let sceneId = 'gallery-rows'

  const mapRow = (raw) => modalRowOf(raw, { episode: 1 })
  const recRows = RICH_RANK_RESPONSE.sections.recommended.map(mapRow)
  const unmeasuredRow = mapRow(RICH_RANK_RESPONSE.sections.unmeasured[0])
  const usenetRows = RICH_RANK_RESPONSE.sections.usenet.map(mapRow)
  const privateRow = privateModalRowOf(RICH_RANK_RESPONSE.sections.private[0])
  const foreignRow = mapRow(RICH_RANK_RESPONSE.sections.foreign[0])
  const possibleRows = RICH_RANK_RESPONSE.sections.possible.map(mapRow)
  const deadRows = RICH_RANK_RESPONSE.sections.dead.map(mapRow)

  const longGroupRow = mapRow(makeServedRow({
    _n: 701,
    title: '[VeryLongCollaborativeFansubReleaseGroupName] Sousou no Frieren - 01 [BD 1080p HEVC 10-bit FLAC][Dual Audio].mkv',
    displayName: 'Sousou no Frieren - 01',
    groupName: 'VeryLongCollaborativeFansubReleaseGroupName',
    seadex: true,
    size: 1_550_000_000,
    seeders: 52,
    mirrorCount: 2,
    labels: [
      { text: 'Curated Alt', cls: 'seadex-badge' },
      { text: 'Blu-ray', cls: 'chip-neutral' }
    ],
    terms: [
      { text: '1080p', cls: '' },
      { text: 'HEVC', cls: '' },
      { text: '10-bit', cls: '' },
      { text: 'FLAC', cls: '' },
      { text: 'Dual Audio', cls: '' }
    ]
  }))

  function reasonFor (row) {
    const raw = row.rejectReason
    const badge = raw === 'stale' ? 'Not seen since Mar 12' : possiblyInaccurateBadge(raw)
    const why = raw === 'stale' ? '' : possiblyInaccurateWhy(raw, row.uncertainties, row)
    return { badge, rawBadge: possiblyInaccurateBadge(raw), why, cls: possiblyInaccurateTone(raw) }
  }

  let toast = ''
  let toastTimer = null
  function showToast (msg) {
    toast = msg
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => { toast = '' }, 2600)
  }

  let mirrorRow = null
  let ctxMenu = null

  function openDemoMirrors (mode) {
    const suffix = { ok: '00099', loading: '00001', empty: '00002', deleted: '00003', usedUp: '00004', tosho: '00005' }[mode] || '00099'
    mirrorRow = mapRow(makeServedRow({
      _n: 999,
      hash: `bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb${suffix}`,
      title: `[SubsPlease] Sousou no Frieren - 01 (1080p) [${mode.toUpperCase()}].mkv`,
      displayName: `Sousou no Frieren - 01 (${mode})`,
      mirrorCount: 3
    }))
  }

  function openDemoMenu (kind, e) {
    const r = e.currentTarget.getBoundingClientRect()
    const x = r.left
    const y = r.bottom + 6
    if (kind === 'torrent') {
      ctxMenu = {
        x, y,
        header: { title: 'SubsPlease', sub: 'Sousou no Frieren - 01' },
        items: [
          { label: 'Open magnet', action: () => showToast('Open magnet clicked') },
          { label: 'Copy magnet', action: () => showToast('Magnet copied') },
          { sep: true },
          { label: 'Download .torrent', action: () => showToast('Download .torrent clicked') },
          { label: 'Copy .torrent link', action: () => showToast('.torrent link copied') },
          { label: 'Website links…', action: () => openDemoMirrors('ok') },
          { label: 'Open listing page', action: () => showToast('Open listing clicked') },
          { sep: true },
          { label: 'Copy release title', action: () => showToast('Release title copied') },
          { label: 'Copy infohash', action: () => showToast('Infohash copied') }
        ]
      }
    } else if (kind === 'usenet') {
      ctxMenu = {
        x, y,
        header: { title: 'SubsPlease', sub: 'Sousou no Frieren - 01' },
        items: [
          { label: 'Open listing page', action: () => showToast('Open listing clicked') },
          { label: 'Copy Anime Tosho post ID', action: () => showToast('Anime Tosho post ID copied') },
          { sep: true },
          { label: 'Copy release title', action: () => showToast('Release title copied') }
        ]
      }
    } else if (kind === 'private') {
      ctxMenu = {
        x, y,
        header: { title: 'Kaleido-subs', sub: 'Sousou no Frieren (01-28)' },
        items: [
          { label: 'Open listing page', action: () => showToast('Open private listing clicked') },
          { label: 'Copy release title', action: () => showToast('Release title copied') }
        ]
      }
    } else if (kind === 'show') {
      ctxMenu = {
        x, y,
        header: { title: 'Sousou no Frieren', sub: 'Episode 28' },
        items: [
          { label: 'Open episode 28', action: () => showToast('Open episode 28') },
          { label: 'Open in new tab', action: () => showToast('Open in new tab') },
          { sep: true },
          { label: 'Copy link', action: () => showToast('Link copied') }
        ]
      }
    } else if (kind === 'input') {
      ctxMenu = {
        x, y,
        items: [
          { label: 'Cut', action: () => showToast('Cut to clipboard') },
          { label: 'Copy', action: () => showToast('Copied') },
          { label: 'Paste', action: () => showToast('Pasted') },
          { sep: true },
          { label: 'Select all', action: () => showToast('Selected all') }
        ]
      }
    } else {
      ctxMenu = {
        x, y,
        items: [
          { label: 'Refresh releases', action: () => showToast('Refreshed releases') },
          { label: 'Copy page link', action: () => showToast('Page link copied') },
          { label: 'Preferences', action: () => showToast('Toggled preferences') }
        ],
        hint: 'Shift + right-click for browser menu'
      }
    }
  }
</script>

<div class='gal-page'>
  <div class='gal-wrap'>
    {#if sceneId === 'gallery-rows'}
      <section class='gal-sec'>
        <h2>Recommended rows — badges, packs, Mirrors button, warnings</h2>
        <p class='gal-sub'>Click <strong>Mirrors</strong> or <strong>⋯</strong> on any row to test real modals and menus.</p>
        <div class='row-group'>
          {#each recRows as result (result.key)}
            <ReleaseCard
              {result}
              wantRes='1080'
              onOpenMenu={(r, x, y) => { ctxMenu = { x, y, header: { title: r.served?.groupName || 'Release', sub: r.served?.displayName || r.title }, items: [{ label: 'Copy magnet', action: () => showToast('Magnet copied') }, { label: 'Website links…', action: () => openDemoMirrors('ok') }, { label: 'Copy release title', action: () => showToast('Title copied') }] } }}
              onOpenMirrors={() => openDemoMirrors('ok')}
              onMagnetClick={() => showToast('Opening in your torrent app…')}
              onToast={showToast}
            />
          {/each}
          <ReleaseCard
            result={longGroupRow}
            wantRes='1080'
            onOpenMenu={(r, x, y) => { ctxMenu = { x, y, header: { title: r.served?.groupName, sub: r.served?.displayName }, items: [{ label: 'Copy magnet', action: () => showToast('Magnet copied') }] } }}
            onOpenMirrors={() => openDemoMirrors('ok')}
            onMagnetClick={() => showToast('Opening in your torrent app…')}
            onToast={showToast}
          />
        </div>
      </section>

      <section class='gal-sec'>
        <h2>Seeders not confirmed, Usenet & Private</h2>
        <div class='row-group'>
          <ReleaseCard result={unmeasuredRow} seedersUnknown wantRes='1080' onOpenMirrors={() => openDemoMirrors('ok')} onMagnetClick={() => showToast('Magnet clicked')} onToast={showToast} />
          {#each usenetRows as result (result.key)}
            <ReleaseCard {result} wantRes='1080' onToast={showToast} />
          {/each}
          <ReleaseCard result={privateRow} isPrivate onToast={showToast} />
        </div>
      </section>

      <section class='gal-sec'>
        <h2>Other language, Possibly inaccurate & Unseeded</h2>
        <div class='row-group'>
          <ReleaseCard result={foreignRow} wantRes='1080' reason={{ badge: 'Spanish', cls: 'chip-warn' }} onOpenMirrors={() => openDemoMirrors('ok')} onMagnetClick={() => showToast('Magnet clicked')} onToast={showToast} />
          {#each possibleRows as result (result.key)}
            <ReleaseCard {result} wantRes='1080' showWhy reason={reasonFor(result)} onOpenMirrors={() => openDemoMirrors('ok')} onMagnetClick={() => showToast('Magnet clicked')} onToast={showToast} />
          {/each}
          {#each deadRows as result (result.key)}
            <ReleaseCard {result} wantRes='1080' onOpenMirrors={() => openDemoMirrors('ok')} onMagnetClick={() => showToast('Magnet clicked')} onToast={showToast} />
          {/each}
        </div>
      </section>
    {:else}
      <section class='gal-sec'>
        <h2>Mirrors Modal states</h2>
        <p class='gal-sub'>Click any button to open the real <code>MirrorsModal.svelte</code> in that exact outcome state.</p>
        <div class='btn-row'>
          <button type='button' class='demo-btn primary' on:click={() => openDemoMirrors('ok')}>Found mirrors (3 links)</button>
          <button type='button' class='demo-btn' on:click={() => openDemoMirrors('loading')}>Loading lookup…</button>
          <button type='button' class='demo-btn' on:click={() => openDemoMirrors('empty')}>No mirrors found</button>
          <button type='button' class='demo-btn warn' on:click={() => openDemoMirrors('deleted')}>Removed on Nyaa (410)</button>
          <button type='button' class='demo-btn warn' on:click={() => openDemoMirrors('usedUp')}>Daily limit reached (429)</button>
          <button type='button' class='demo-btn warn' on:click={() => openDemoMirrors('tosho')}>Anime Tosho error (502)</button>
        </div>
      </section>

      <section class='gal-sec'>
        <h2>Custom Context Menu variants</h2>
        <p class='gal-sub'>Click any trigger to open the real portaled <code>ContextMenu.svelte</code> (desktop menu or mobile bottom sheet at 390px).</p>
        <div class='btn-row'>
          <button type='button' class='demo-btn' on:click={(e) => openDemoMenu('torrent', e)}>Torrent row menu</button>
          <button type='button' class='demo-btn' on:click={(e) => openDemoMenu('usenet', e)}>Usenet row menu</button>
          <button type='button' class='demo-btn' on:click={(e) => openDemoMenu('private', e)}>Private row menu</button>
          <button type='button' class='demo-btn' on:click={(e) => openDemoMenu('show', e)}>Show / Recent card menu</button>
          <button type='button' class='demo-btn' on:click={(e) => openDemoMenu('input', e)}>Text input menu</button>
          <button type='button' class='demo-btn' on:click={(e) => openDemoMenu('bg', e)}>Page background menu</button>
        </div>
      </section>
    {/if}
  </div>
</div>

{#if mirrorRow}
  <MirrorsModal result={mirrorRow} onClose={() => { mirrorRow = null }} />
{/if}

{#if ctxMenu}
  <ContextMenu
    x={ctxMenu.x}
    y={ctxMenu.y}
    header={ctxMenu.header}
    items={ctxMenu.items}
    hint={ctxMenu.hint || ''}
    onClose={() => { ctxMenu = null }}
  />
{/if}

{#if toast}
  <div class='toast' role='status' aria-live='polite'>{toast}</div>
{/if}

<style>
  :global(html), :global(body) {
    margin: 0;
    padding: 0;
    background: #1c1d21;
    color: #ecebe7;
    font-family: 'Nunito Variable', 'Nunito', system-ui, -apple-system, sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  :global(:root) {
    --canvas: #1c1d21;
    --raise: #26272c;
    --raise-2: #2e3037;
    --ink: #ecebe7;
    --ink-2: #adada9;
    --ink-3: #9d9ea1;
    --line: rgba(255, 255, 255, 0.08);
  }
  .gal-page {
    min-height: 100vh;
    padding: 24px 0 64px;
  }
  .gal-wrap {
    max-width: 1120px;
    margin: 0 auto;
    padding: 0 24px;
  }
  .gal-sec {
    margin-bottom: 34px;
  }
  .gal-sec h2 {
    margin: 0 0 6px;
    font-size: 16px;
    font-weight: 700;
    color: var(--ink);
  }
  .gal-sub {
    margin: 0 0 14px;
    font-size: 13.5px;
    color: var(--ink-2);
  }
  .gal-sub code {
    font-size: 12.5px;
    padding: 1px 5px;
    border-radius: 5px;
    background: rgba(255, 255, 255, 0.07);
    color: var(--ink);
  }
  .row-group {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 98px 116px 98px auto;
    column-gap: 14px;
    row-gap: 8px;
  }
  .btn-row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .demo-btn {
    height: 36px;
    padding: 0 14px;
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 9px;
    background: var(--raise);
    color: var(--ink);
    font: inherit;
    font-size: 13.5px;
    font-weight: 600;
    cursor: pointer;
    transition: background 100ms ease;
  }
  .demo-btn:hover { background: var(--raise-2); }
  .demo-btn.primary { background: rgba(255, 255, 255, 0.16); }
  .demo-btn.warn { border-color: rgba(251, 191, 36, 0.35); color: #fde68a; }
  .toast {
    position: fixed;
    left: 50%;
    bottom: 24px;
    transform: translateX(-50%);
    z-index: 300;
    padding: 10px 16px;
    border-radius: 10px;
    background: #2f3138;
    border: 1px solid rgba(255, 255, 255, 0.12);
    color: var(--ink);
    font-size: 13.5px;
    font-weight: 600;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5);
  }
  @media (max-width: 1099px) {
    .row-group {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
  }
  @media (max-width: 639px) {
    .gal-wrap { padding: 0 14px; }
  }
</style>
