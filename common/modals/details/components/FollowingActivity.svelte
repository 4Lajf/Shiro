<script>
  import { tick, createEventDispatcher } from 'svelte'
  import { ChevronLeft, ChevronRight, Maximize2, Minimize2, Star, Users } from 'lucide-svelte'
  import SectionHead from '@/modals/details/components/SectionHead.svelte'
  import SectionEmpty from '@/modals/details/components/SectionEmpty.svelte'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import User from '@/modals/details/components/User.svelte'
  import Helper from '@/modules/providers/helper.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { getMediaMaxEp, statusColorMap } from '@/modules/anime/anime.js'
  import { click } from '@/modules/lib/click.js'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import { since, getAvatar } from '@/modules/util.js'
  import { COMMON } from '@/modules/bridge.js'

  /**
   * Chronological feed of what the people the viewer follows on AniList did with this show lately,
   * newest first. Shown only when signed in to AniList. Clicking a name or timestamp copies its
   * AniList link; right-click opens it.
   */
  export let media = null
  /** Standing beside the trailer: compact head with pager, single column of compact rows. */
  export let paired = false
  /** Sharing the right column beside the trailer with Openings & Endings: compact preview with an Expand toggle. */
  export let shared = false
  /** Expanded to take the full right column (temporarily replacing Openings & Endings). */
  export let expanded = false
  /** Trailer shell height in px when paired; sizes the page to sit flush beside the player without nested scrolling. */
  export let maxHeightPx = null
  /** Measured height in px of the Openings & Endings block standing above Following Activity in shared mode. */
  export let reservedHeightPx = 0
  /** Whether there is any followed activity to display. */
  export let present = false

  const dispatch = createEventDispatcher()
  const STANDALONE_SHOWN = 5
  const LINK_TITLE = 'Copy link (right-click opens the site)'
  const SKELETON_WIDTHS = ['44%', '36%', '52%', '40%', '34%', '48%', '38%', '46%']

  let people = []
  let activity = []
  let all = false
  let page = 0
  let loading = false
  let loadedFor = null
  let lastExpanded = false
  $: load(media?.id)
  $: if (expanded !== lastExpanded) {
    lastExpanded = expanded
    page = 0
  }

  /** @param {number | undefined} id */
  async function load (id) {
    if (loadedFor === id) return
    loadedFor = id
    people = []
    activity = []
    all = false
    page = 0
    const viewer = anilistClient.userID?.viewer?.data?.Viewer
    if (!id || !viewer) {
      loading = false
      return
    }
    loading = true
    // Reuses the hero strip's cached following lookup so avatar hover cards still show full list details.
    Promise.resolve(anilistClient.following({ id })).catch(() => null).then((followed) => {
      if (loadedFor !== id) return
      people = (followed?.data?.Page?.mediaList || []).filter((item) => item?.user && item.user.id !== viewer.id)
    })
    Promise.resolve(anilistClient.followingActivity({ id })).catch(() => null).then((done) => {
      if (loadedFor !== id) return
      activity = (done?.data?.Page?.activities || []).filter((item) => item?.id && item.user && item.user.id !== viewer.id)
      loading = false
    })
  }

  let remPx = 10
  let measuredRowPx = 0
  let measuredGapPx = 0
  function watchScale (node) {
    const measure = () => {
      const next = parseFloat(getComputedStyle(document.documentElement).fontSize) || 10
      if (next !== remPx) remPx = next
      const rowsEl = node.querySelector('.rows')
      if (rowsEl) {
        const firstRow = rowsEl.querySelector('.friend-row')
        const h = firstRow ? firstRow.getBoundingClientRect().height : 0
        const g = parseFloat(getComputedStyle(rowsEl).rowGap)
        if (h > 0 && Math.abs(h - measuredRowPx) > 0.5) measuredRowPx = h
        if (Number.isFinite(g) && Math.abs(g - measuredGapPx) > 0.5) measuredGapPx = g
      }
    }
    measure()
    if (typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return {
      destroy () {
        observer.disconnect()
      }
    }
  }

  $: present = activity.length > 0
  $: total = getMediaMaxEp(media) || media?.episodes || null
  $: peopleById = new Map(people.map((item) => [item.user.id, item]))

  // Match the exact number of compact rows to the remaining trailer container height without stretching rows.
  $: rowPx = measuredRowPx > 0 ? measuredRowPx : (paired ? 4.0 : 4.4) * remPx
  $: gapPx = measuredGapPx > 0 ? measuredGapPx : (paired ? 0.5 : 0.7) * remPx
  $: effectiveReservePx = reservedHeightPx > 0 ? reservedHeightPx : 27 * remPx
  $: pairedPageSize = (() => {
    if (!paired) return STANDALONE_SHOWN
    if (!maxHeightPx || maxHeightPx <= 0) return (shared && !expanded) ? 3 : 8
    // Left column from SectionHead top to shell bottom is maxHeightPx + 4.6rem; shared right column overhead for
    // Following Activity's gap (1.2rem) + SectionHead (3.2rem) + top pad (1.0rem) is 5.4rem -> net 0.8rem delta.
    const avail = (shared && !expanded) ? Math.max(0, maxHeightPx - effectiveReservePx - 0.8 * remPx) : maxHeightPx
    const fit = Math.floor((avail + gapPx + 4) / (rowPx + gapPx))
    return (shared && !expanded) ? Math.max(2, fit) : Math.max(4, fit)
  })()
  $: totalPages = paired ? Math.ceil(activity.length / pairedPageSize) : 1
  $: safePage = Math.min(page, Math.max(0, totalPages - 1))
  $: shown = paired
    ? activity.slice(safePage * pairedPageSize, (safePage + 1) * pairedPageSize)
    : (all ? activity : activity.slice(0, STANDALONE_SHOWN))
  $: folds = !paired && activity.length > STANDALONE_SHOWN
  $: canExpand = Boolean(paired && shared && !expanded && activity.length > pairedPageSize)
  $: canCollapse = Boolean(paired && shared && expanded)
  $: hasPairedTrail = paired && (totalPages > 1 || canExpand || canCollapse)
  $: skeletonCount = paired ? pairedPageSize : STANDALONE_SHOWN

  /** Full relative timestamp for tooltips. @param {number | undefined} seconds */
  const agoFull = (seconds) => seconds ? since(new Date(seconds * 1_000)) : null
  /** Compact relative timestamp ("24h", "2d", "3mo", "1y") so activity rows never crush usernames. @param {number | undefined} seconds */
  function agoShort (seconds) {
    if (!seconds) return null
    const diff = Math.max(0, Math.floor(Date.now() / 1_000 - seconds))
    if (diff < 60) return 'now'
    if (diff < 3_600) return `${Math.floor(diff / 60)}m`
    if (diff < 86_400) return `${Math.floor(diff / 3_600)}h`
    if (diff < 2_592_000) return `${Math.floor(diff / 86_400)}d`
    if (diff < 31_536_000) return `${Math.floor(diff / 2_592_000)}mo`
    return `${Math.floor(diff / 31_536_000)}y`
  }
  /** Concise activity action: "Watched ep 11", "Completed", "Planning", "Paused", "Dropped". @param {any} item */
  function deed (item) {
    const raw = String(item.status || '').trim().toLowerCase()
    const prog = item.progress ? String(item.progress).trim() : ''
    if (raw === 'watched episode' && prog) return `Watched ep ${prog}`
    if (raw === 'rewatched episode' && prog) return `Rewatched ep ${prog}`
    if (raw === 'plans to watch') return 'Planning'
    if (raw === 'paused watching') return prog ? `Paused ep ${prog}` : 'Paused'
    if (raw === 'completed') return 'Completed'
    if (raw === 'dropped') return prog ? `Dropped ep ${prog}` : 'Dropped'
    const text = [item.status, prog].filter(Boolean).join(' ')
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : ''
  }
  /** Extra list detail (overall progress or rewatch count) to make activity rows richer than the hero circles. */
  function extraDetail (item, member, totalEps) {
    if (!member) return ''
    const parts = []
    const raw = String(item?.status || '').trim().toLowerCase()
    const prog = Number(member.progress) || 0
    if (totalEps > 0 && prog > 0 && member.status !== 'COMPLETED' && member.status !== 'PLANNING' && !raw.includes('complet')) {
      parts.push(`${prog}/${totalEps}`)
    }
    if (Number(member.repeat) > 0) {
      parts.push(`${member.repeat}× rewatch`)
    }
    return parts.join(' · ')
  }
  function memberScoreText (member) {
    if (!member || !(Number(member.score) > 0)) return ''
    return String(Helper.formatListScore(member.score) ?? member.score)
  }
  function memberNoteText (member) {
    return typeof member?.notes === 'string' ? member.notes.replace(/\s+/g, ' ').trim() : ''
  }
  /** Map AniList ListActivity status text to a semantic status dot color. @param {string | undefined} status */
  function activityColor (status) {
    const s = String(status || '').toLowerCase()
    if (s.includes('complet')) return statusColorMap.COMPLETED
    if (s.includes('rewatch') || s.includes('repeat')) return statusColorMap.REPEATING || statusColorMap.CURRENT
    if (s.includes('watch')) return statusColorMap.CURRENT
    if (s.includes('plan')) return statusColorMap.PLANNING
    if (s.includes('pause')) return statusColorMap.PAUSED
    if (s.includes('drop')) return statusColorMap.DROPPED
    return null
  }
  /** @param {string | undefined} url */
  function copy (url) {
    if (url) copyToClipboard(url, 'the link')
  }
  /** @param {string | undefined} url */
  function open (url) {
    if (url) COMMON.openURI(url)
  }
  async function turn (step, event) {
    const pressed = event?.currentTarget
    const focused = document.activeElement === pressed
    page = Math.min(Math.max(safePage + step, 0), Math.max(0, totalPages - 1))
    await tick()
    if (focused && pressed?.disabled) {
      pressed.parentElement?.querySelector('button:not(:disabled)')?.focus()
    }
  }
</script>

{#if media}
  {#if paired}
    {#if hasPairedTrail}
      <SectionHead compact={true}>
        Following Activity
        <svelte:fragment slot='trail'>
          <div class='pager'>
            {#if totalPages > 1}
              <button
                type='button'
                class='page-btn hover-fill tv-focus-pill not-reactive pointer'
                aria-label='Previous activity page'
                disabled={safePage === 0}
                on:click={(event) => turn(-1, event)}
              >
                <ChevronLeft size='1.6rem' strokeWidth={2.4} />
              </button>
              <button
                type='button'
                class='page-btn hover-fill tv-focus-pill not-reactive pointer'
                aria-label='Next activity page'
                disabled={safePage >= totalPages - 1}
                on:click={(event) => turn(1, event)}
              >
                <ChevronRight size='1.6rem' strokeWidth={2.4} />
              </button>
            {/if}
            {#if canExpand}
              <button
                type='button'
                class='expand-btn hover-fill tv-focus-pill not-reactive pointer'
                title={`Expand Following Activity (${activity.length})`}
                aria-label={`Expand Following Activity (${activity.length})`}
                on:click={() => dispatch('toggleExpand')}
              >
                <Maximize2 size='1.25rem' strokeWidth={2.2} />
                <span>{activity.length}</span>
              </button>
            {:else if canCollapse}
              <button
                type='button'
                class='expand-btn hover-fill tv-focus-pill not-reactive pointer'
                title='Restore split view'
                aria-label='Restore split view'
                on:click={() => dispatch('toggleExpand')}
              >
                <Minimize2 size='1.25rem' strokeWidth={2.2} />
                <span>Less</span>
              </button>
            {/if}
          </div>
        </svelte:fragment>
      </SectionHead>
    {:else}
      <SectionHead compact={true}>Following Activity</SectionHead>
    {/if}
  {:else}
    <SectionHead>Following Activity</SectionHead>
  {/if}

  <div class='social' class:paired class:shared-compact={paired && shared && !expanded} use:watchScale>
    {#if !paired && folds}
      <div class='bar d-flex align-items-center'>
        <button data-focus-tier='flat' type='button' class='fold pointer ml-auto text-nowrap' aria-expanded={all} use:click={() => { all = !all }}>{all ? 'Show less' : `Show all ${activity.length}`}</button>
      </div>
    {/if}

    {#if !loading && !shown.length}
      <SectionEmpty
        icon={Users}
        title='No following activity yet'
        compact={paired}
      />
    {:else}
      <div class='rows' aria-busy={loading || undefined}>
        {#if loading}
          {#each Array(skeletonCount) as _, idx (idx)}
            <div class='friend-row sk-row bg-dark-light' aria-hidden='true'>
              <span class='skeloader sk-fill sk-face rounded-circle flex-shrink-0'></span>
              <span class='skeloader sk-fill sk-name' style:width={SKELETON_WIDTHS[idx % SKELETON_WIDTHS.length]}></span>
              <span class='status-col'>
                <span class='skeloader sk-fill sk-dot rounded-circle'></span>
                <span class='skeloader sk-fill sk-state'></span>
              </span>
            </div>
          {/each}
        {:else}
          {#each shown as item (item.id)}
            {@const member = peopleById.get(item.user.id)}
            {@const actColor = activityColor(item.status)}
            {@const fullWhen = agoFull(item.createdAt)}
            {@const mScore = memberScoreText(member)}
            {@const mDetail = extraDetail(item, member, total)}
            {@const mNote = memberNoteText(member)}
            <div class='friend-row activity-row bg-dark-light' class:has-note={!!mNote} style:--status-color={actColor}>
              {#if member}
                <div class='face-slot flex-shrink-0'>
                  <User user={{ ...member.user, score: member.score, status: member.status, progress: member.progress, repeat: member.repeat, notes: member.notes, updatedAt: member.updatedAt, completedAt: member.completedAt }} totalEpisodes={total} />
                </div>
              {:else}
                <span class='small-face flex-shrink-0 rounded-circle overflow-hidden'>
                  <SmartImage class='w-full h-full cover-img' images={[item.user.avatar?.large || item.user.avatar?.medium, `./${getAvatar(item.user.id)}`]} />
                </span>
              {/if}
              <div class='row-main mw-0'>
                <div class='row-top'>
                  <button data-focus-tier='none'
                    type='button'
                    class='person text-truncate pointer'
                    title={`${item.user.name}\n${LINK_TITLE}`}
                    use:click={() => copy(item.user.siteUrl)}
                    on:contextmenu|preventDefault={() => open(item.user.siteUrl)}
                  >{item.user.name}</button>
                  <div class='row-trail flex-shrink-0'>
                    {#if mScore}
                      <span class='score-chip text-nowrap' title={`Rated ${mScore}`}>
                        <Star size='1.1rem' fill='currentColor' strokeWidth={0} />
                        <span>{mScore}</span>
                      </span>
                    {/if}
                    <button data-focus-tier='flat'
                      type='button'
                      class='when-link text-nowrap pointer'
                      title={fullWhen ? `${fullWhen}\n${LINK_TITLE}` : LINK_TITLE}
                      use:click={() => copy(item.siteUrl)}
                      on:contextmenu|preventDefault={() => open(item.siteUrl)}
                    >{agoShort(item.createdAt) || 'Open'}</button>
                  </div>
                </div>
                <span class='status-col deed-col' class:tinted={!!actColor}>
                  <span class='status-dot' aria-hidden='true'></span>
                  <span class='text-truncate'>{deed(item)}{#if mDetail}<span class='deed-extra'> · {mDetail}</span>{/if}</span>
                </span>
                {#if mNote}
                  <div class='row-note text-truncate' title={mNote}>{mNote}</div>
                {/if}
              </div>
            </div>
          {/each}
        {/if}
      </div>
    {/if}

    {#if !paired && all && activity.length > 12}
      <div class='foot-bar d-flex justify-content-end'>
        <button data-focus-tier='flat' type='button' class='fold pointer text-nowrap' aria-expanded='true' use:click={() => { all = false }}>Show less</button>
      </div>
    {/if}
  </div>
{/if}

<style>
  .social {
    padding-top: 2rem;
  }
  .social.paired {
    padding-top: 1.4rem;
  }
  .social.paired.shared-compact {
    padding-top: 1rem;
  }
  .bar {
    min-height: 3.2rem;
    margin-bottom: 1.2rem;
    gap: 1.2rem;
  }
  .foot-bar {
    margin-top: 1rem;
  }
  .fold {
    height: 28px;
    min-height: 28px;
    padding: 0 9px;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.6);
    font-size: 12px;
    font-weight: 500;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    scale: 1 !important;
    transition: background-color .15s ease, color .15s ease;
  }
  .fold:hover {
    color: hsl(var(--white-color-hsl));
    background: var(--dark-color-very-light);
  }
  .fold:focus-visible {
    color: hsl(var(--white-color-hsl));
    background: var(--dark-color-very-light);
  }
  .pager {
    display: inline-flex;
    align-items: center;
    gap: .4rem;
  }
  .page-btn,
  .expand-btn {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    height: 2.6rem;
    border: 0;
    border-radius: var(--base-border-radius, .4rem);
    background: var(--dark-color-light);
    color: hsla(var(--white-color-hsl), 0.72);
    scale: 1 !important;
    transition: background-color .15s ease, color .15s ease, opacity .15s ease;
  }
  .page-btn {
    width: 2.6rem;
    padding: 0;
  }
  .expand-btn {
    gap: .4rem;
    padding: 0 .75rem;
    font-size: 1.15rem;
    font-weight: 600;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .page-btn:disabled {
    opacity: .35;
    cursor: default;
  }
  /* Standalone: at most 2 generous columns so usernames are never squeezed; paired beside trailer: single clean column.
     No overflow: hidden on rows so the User hover popover opens freely past the edge. */
  .rows {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, max(38rem, (100% - 1rem) / 2)), 1fr));
    gap: .7rem;
  }
  .social.paired .rows {
    grid-template-columns: minmax(0, 1fr);
    gap: .5rem;
  }
  .friend-row {
    position: relative;
    display: grid;
    grid-template-columns: 4rem minmax(0, 1fr);
    align-items: center;
    column-gap: 1.15rem;
    min-width: 0;
    min-height: 5.2rem;
    padding: .6rem 1.2rem .6rem .75rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    transition: background-color .15s ease;
  }
  .friend-row.activity-row {
    grid-template-columns: 4rem minmax(0, 1fr);
  }
  .social.paired .friend-row,
  .social.paired .friend-row.activity-row {
    grid-template-columns: 3.4rem minmax(0, 1fr);
    column-gap: 1rem;
    min-height: 4.6rem;
    padding: .5rem 1.05rem .5rem .65rem;
  }
  .social.paired .face-slot {
    --face-size: 3.4rem;
    width: 3.4rem;
    height: 3.4rem;
  }
  .social.paired .small-face,
  .social.paired .sk-face {
    width: 3.4rem;
    height: 3.4rem;
  }
  .friend-row:hover, .friend-row:focus-within {
    z-index: 6;
  }
  @media (hover: hover) {
    :global(:root:not(.tv):not(.gamepad-nav)) .friend-row:not(.sk-row):hover {
      background: var(--dark-color-very-light) !important;
    }
  }
  .face-slot {
    --face-size: 4rem;
    position: relative;
    width: 4rem;
    height: 4rem;
  }
  .small-face {
    width: 4rem;
    height: 4rem;
    background: var(--dark-color-very-light);
  }
  .row-main {
    display: flex;
    flex-direction: column;
    gap: .25rem;
    min-width: 0;
  }
  .row-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: .75rem;
    min-width: 0;
  }
  .row-trail {
    display: inline-flex;
    align-items: center;
    gap: .55rem;
  }
  .score-chip {
    display: inline-flex;
    align-items: center;
    gap: .3rem;
    padding: .18rem .55rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    color: hsl(var(--white-color-hsl));
    font-size: 1.15rem;
    font-weight: 700;
    line-height: 1.25;
    font-variant-numeric: tabular-nums;
  }
  .score-chip :global(svg) {
    color: var(--warning-color);
    flex-shrink: 0;
  }
  .deed-extra {
    color: hsla(var(--white-color-hsl), 0.52);
    font-variant-numeric: tabular-nums;
  }
  .row-note {
    font-size: 1.15rem;
    line-height: 1.3;
    color: hsla(var(--white-color-hsl), 0.56);
  }
  .person {
    min-width: 0;
    justify-self: start;
    max-width: 100%;
    padding: 0;
    border: 0;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.92);
    font-size: 1.35rem;
    font-weight: 500;
    line-height: 1.3;
    text-align: left;
    scale: 1 !important;
    transition: color .15s ease;
  }
  .person:hover {
    color: hsl(var(--white-color-hsl));
  }
  .person:focus-visible {
    color: hsl(var(--white-color-hsl));
  }
  .status-col {
    display: inline-flex;
    align-items: center;
    gap: .55rem;
    min-width: 0;
    font-size: 1.25rem;
    font-weight: 400;
    line-height: 1.3;
    color: hsla(var(--white-color-hsl), 0.72);
  }
  .status-dot {
    width: .55rem;
    height: .55rem;
    border-radius: 50%;
    flex: none;
    background: hsla(var(--white-color-hsl), 0.42);
  }
  .status-col.tinted .status-dot {
    background: var(--status-color, var(--gray-color-light));
    background: color-mix(in srgb, var(--status-color) 85%, var(--gray-color-light));
  }
  .when-link {
    justify-self: end;
    padding: .2rem .45rem;
    margin-right: -.45rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.5);
    font-size: 1.15rem;
    line-height: 1.3;
    text-align: right;
    font-variant-numeric: tabular-nums;
    scale: 1 !important;
    transition: background-color .15s ease, color .15s ease;
  }
  .when-link:hover {
    color: hsl(var(--white-color-hsl));
    background: var(--gray-color-light);
  }
  .when-link:focus-visible {
    color: hsl(var(--white-color-hsl));
    background: var(--gray-color-light);
  }
  /* Skeleton rows matching the exact height and columns of loaded rows so nothing shifts when activity arrives. */
  .sk-fill {
    display: block;
    background: var(--dark-color-very-light);
  }
  .sk-face {
    width: 4rem;
    height: 4rem;
  }
  .sk-name {
    height: 1.2rem;
    border-radius: var(--base-border-radius, 0.4rem);
  }
  .sk-dot {
    width: .55rem;
    height: .55rem;
  }
  .sk-state {
    width: 6.4rem;
    height: 1.05rem;
    border-radius: .3rem;
  }
  /* Android TV focus states and sofa-readable text sizes. */
  :global(:root.tv) .fold {
    font-size: 1.35rem;
    height: 3.1rem;
    min-height: 3.1rem;
    padding: 0 1.1rem;
  }
  :global(:root.tv) .page-btn,
  :global(:root.tv) .expand-btn {
    height: 3.1rem;
    font-size: 1.3rem;
  }
  :global(:root.tv) .page-btn {
    width: 3.1rem;
  }
  :global(:root.tv) .status-col,
  :global(:root.tv) .when-link {
    font-size: 1.3rem;
  }
  :global(:root.tv) .friend-row:not(.sk-row):focus-within,
  :global(:root.gamepad-nav) .friend-row:not(.sk-row):focus-within {
    background: var(--tv-fill-row) !important;
  }
  :global(:root.tv) .fold:focus,
  :global(:root.tv) .when-link:focus,
  :global(:root.tv) .person:focus,
  :global(:root.gamepad-nav) .fold:focus,
  :global(:root.gamepad-nav) .when-link:focus,
  :global(:root.gamepad-nav) .person:focus {
    outline: none !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    box-shadow: none !important;
    text-decoration: none !important;
    opacity: 1 !important;
  }
  :global(:root.tv) .person:focus,
  :global(:root.gamepad-nav) .person:focus {
    border-radius: var(--base-border-radius, 0.4rem);
    padding: 0 .45rem;
    margin-left: -.45rem;
  }
  /* Android Phone compact pixel sizing and touch targets. */
  :global(:root.phone) .social {
    padding-top: 12px;
  }
  :global(:root.phone) .bar {
    margin-bottom: 10px;
    gap: 8px;
  }
  :global(:root.phone) .fold {
    min-height: 36px;
    height: 36px;
  }
  :global(:root.phone) .page-btn {
    width: 36px;
    height: 36px;
    min-height: 36px;
  }
  :global(:root.phone) .expand-btn {
    min-height: 36px;
    height: 36px;
  }
  :global(:root.phone) .rows {
    grid-template-columns: minmax(0, 1fr);
    gap: 6px;
  }
  :global(:root.phone) .friend-row,
  :global(:root.phone) .friend-row.activity-row,
  :global(:root.phone) .social.paired .friend-row,
  :global(:root.phone) .social.paired .friend-row.activity-row {
    grid-template-columns: 44px minmax(0, 1fr);
    column-gap: 11px;
    min-height: 56px;
    padding: 6px 11px 6px 8px;
    border-radius: 0.4rem;
  }
  :global(:root.phone) .face-slot {
    --face-size: 44px;
    width: 44px;
    height: 44px;
  }
  :global(:root.phone) .small-face,
  :global(:root.phone) .sk-face {
    width: 44px;
    height: 44px;
  }
  :global(:root.phone) .person {
    font-size: 13.5px;
    font-weight: 600;
    line-height: 18px;
  }
  :global(:root.phone) .status-col {
    font-size: 12px;
    line-height: 16px;
  }
  :global(:root.phone) .score-chip {
    padding: 2px 6px;
    font-size: 11.5px;
  }
  :global(:root.phone) .row-note {
    font-size: 11.5px;
    line-height: 15px;
  }
  :global(:root.phone) .when-link {
    font-size: 11.5px;
  }
  /* Narrow windows: single column stack with full-height avatar beside the two-line body. */
  @media (max-width: 576px) {
    .rows {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
