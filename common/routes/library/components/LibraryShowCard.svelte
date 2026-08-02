<script>
  import { Play, Download, Trash2, Info, FolderOpen, Pencil, Wrench, RotateCcw } from 'lucide-svelte'
  import { toast } from 'svelte-sonner'
  import { openOverridesPanel } from '@/modules/seasonal/overridesPanel.js'
  import { seasonalSettings } from '@/modules/seasonal/settings.js'
  import { effectivePreferredGroup, clearGroup, groupAffinityVersion } from '@/modules/seasonal/grab/groupAffinity.js'
  import { describeAutoGrabGroup } from '@/modules/seasonal/grab/groupTip.js'
  import { hoverTip } from '@/modules/lib/hoverTip.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import Helper from '@/modules/providers/helper.js'
  import { formatMap } from '@/modules/anime/anime.js'
  import { formatMediaSeason, availableEpisodes } from '@/modules/library/index.js'
  import { status } from '@/modules/networking.js'
  import { modal } from '@/modules/navigation.js'
  import { COMMON } from '@/modules/bridge.js'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import EpisodeBar from './EpisodeBar.svelte'

  /** @type {import('@/modules/library/types.js').LibraryCard} */
  export let card
  export let selected = false

  export let onPlay = () => {}
  export let onDownload = () => {}
  export let onRemove = () => {}
  /** @type {(card: any) => void} */
  export let onSelect = () => {}
  /** @type {(card: any, nextEpisode: number) => void | Promise<void>} */
  export let onEpisodeChange = () => {}
  /** @type {(e: MouseEvent) => void} */
  export let onContextMenu = () => {}

  let menuOpen = false
  let menuX = 0
  let menuY = 0

  $: media = card?.media
  $: title = media ? anilistClient.title(media) : ''
  $: offline = !!$status.match(/offline/i)
  $: episodeLabel = `${card?.watched || 0} / ${card?.total || '?'}`
  $: scoreFormat = Helper.getUser()?.mediaListOptions?.scoreFormat
  $: userScoreLabel = Helper.formatListScore(media?.mediaListEntry?.score, scoreFormat)
  $: seasonLabel = formatMediaSeason(media)
  $: hasDownloads = (card?.onDisk || 0) > 0
  $: episodeAvailability = [...availableEpisodes(card)]

  function portal (node) {
    document.body.appendChild(node)
    return {
      destroy () {
        if (node.parentNode) node.parentNode.removeChild(node)
      }
    }
  }

  function openMenu (e) {
    e.preventDefault()
    e.stopPropagation()
    menuX = Math.min(e.clientX, window.innerWidth - 240)
    menuY = Math.min(e.clientY, window.innerHeight - 260)
    menuOpen = true
    onContextMenu(e)
  }

  function closeMenu () {
    menuOpen = false
  }

  function viewDetails () {
    closeMenu()
    if (media) modal.open(modal.ANIME_DETAILS, media)
  }

  function revealInFolder () {
    closeMenu()
    const path = card?.files?.[0]?.path
    if (path) COMMON.revealInFolder(path)
  }

  function runPlay () {
    closeMenu()
    onPlay(card)
  }

  function runDownload () {
    closeMenu()
    onDownload(card)
  }

  function runRemove () {
    closeMenu()
    if (!(card?.files || []).some(f => f?.path) && !(card?.torrentEpisodes || []).length && !(card?.torrentHashes || []).length) return
    onRemove(card)
  }

  function bumpEpisode (delta) {
    if (offline || !media) return
    const max = Math.max(card?.total || 0, card?.aired || 0, card?.watched || 0)
    const next = Math.max(0, Math.min(max, (card?.watched || 0) + delta))
    if (next === (card?.watched || 0)) return
    onEpisodeChange(card, next)
  }

  function onKeydown (e) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onSelect(card)
    }
  }

  // Same panel the seasonal poster opens — a library row is where a user notices that a
  // show has been downloading from the wrong group, so it needs the full fix, not a
  // reduced version of it.
  function openFixTheSearch () {
    closeMenu()
    if (media?.id) openOverridesPanel({ anilistId: media.id })
  }

  $: groupPref = ($groupAffinityVersion, effectivePreferredGroup(
    media?.id,
    $seasonalSettings.perShow?.[media?.id]?.preferredGroup
  ))
  // The unattended pin, not the browsing one — this tooltip claims what AutoGrab will take.
  $: groupTip = ($groupAffinityVersion, describeAutoGrabGroup(
    media?.id,
    $seasonalSettings.perShow?.[media?.id]?.autoGrabGroup
  ))
  $: hasLearnedGroup = ($groupAffinityVersion, !!groupPref && groupPref.source === 'learned')

  function resetGroupPreference () {
    closeMenu()
    if (!clearGroup(media?.id)) return
    toast.success('Group preference reset', {
      description: 'The next download picks on quality alone.'
    })
  }
</script>

<!-- Div grid row (not <table>): table+component boundaries broke whole-row hitboxes. -->
<div
  class='library-row'
  class:selected
  role='button'
  tabindex='0'
  on:click={() => onSelect(card)}
  on:contextmenu={openMenu}
  on:keydown={onKeydown}
  use:hoverTip={groupTip}
>
  {#if menuOpen}
    <div class='menu-layer' use:portal>
      <button type='button' class='menu-backdrop' aria-label='Close menu' on:click={closeMenu} on:contextmenu|preventDefault={closeMenu}></button>
      <div class='card-menu' style='left: {menuX}px; top: {menuY}px;' role='menu'>
        <button type='button' class='card-menu-item' on:click={runPlay}>
          <Play size='1.4rem' class='mr-5' /> Play
        </button>
        <button type='button' class='card-menu-item' on:click={runDownload}>
          <Download size='1.4rem' class='mr-5' /> Download
        </button>
        <button type='button' class='card-menu-item' disabled={!(card?.files || []).some(f => f?.path) && !(card?.torrentEpisodes || []).length && !(card?.torrentHashes || []).length} on:click={runRemove}>
          <Trash2 size='1.4rem' class='mr-5' /> Delete all files
        </button>
        <div class='menu-sep'></div>
        <button type='button' class='card-menu-item' on:click={viewDetails}>
          <Info size='1.4rem' class='mr-5' /> View details
        </button>
        <button type='button' class='card-menu-item' on:click={viewDetails}>
          <Pencil size='1.4rem' class='mr-5' /> Edit list entry
        </button>
        {#if card?.files?.length}
          <button type='button' class='card-menu-item' on:click={revealInFolder}>
            <FolderOpen size='1.4rem' class='mr-5' /> Reveal in folder
          </button>
        {/if}
        <div class='menu-sep'></div>
        {#if hasLearnedGroup}
          <button type='button' class='card-menu-item' on:click={resetGroupPreference}>
            <RotateCcw size='1.4rem' class='mr-5' /> Reset remembered group ({groupPref.group})
          </button>
        {/if}
        <button type='button' class='card-menu-item' on:click={openFixTheSearch}>
          <Wrench size='1.4rem' class='mr-5' /> Fix the search…
        </button>
      </div>
    </div>
  {/if}

  <div class='col col-title'>
    <div class='title-cell d-flex align-items-center mw-0'>
      <div class='poster-ct flex-shrink-0 mr-12'>
        <SmartImage
          class='cover-img cover-ratio d-inline-block rounded w-full h-full'
          color={media?.coverImage?.color || 'var(--tertiary-color)'}
          images={[media?.coverImage?.extraLarge, media?.coverImage?.medium, './no_image_cover.jpg']}
        />
      </div>
      <div class='title-meta mw-0 flex-1'>
        <div class='title font-weight-very-bold text-truncate' class:has-disk={hasDownloads} {title}>{title}</div>
        <div class='meta text-muted text-truncate'>
          <span>{formatMap[media?.format] || 'N/A'}</span>
          {#if seasonLabel}
            <span class='mx-5'>·</span>
            <span>{seasonLabel}</span>
          {/if}
          {#if media?.status}
            <span class='mx-5'>·</span>
            <span class='text-capitalize'>{media.status.replace(/_/g, ' ').toLowerCase()}</span>
          {/if}
        </div>
      </div>
    </div>
  </div>
  <div class='col col-progress'>
    <EpisodeBar
      watched={card?.watched || 0}
      availableEpisodes={episodeAvailability}
      aired={card?.aired || 0}
      total={card?.total || 0}
      disabled={offline}
      onEpisodeDelta={bumpEpisode}
    />
  </div>
  <div class='col col-episodes text-muted font-weight-semi-bold'>
    {episodeLabel}
  </div>
  <div class='col col-score text-muted font-weight-semi-bold'>
    {userScoreLabel != null ? userScoreLabel : '—'}
  </div>
</div>

<style>
  .library-row {
    display: grid;
    grid-template-columns: minmax(0, 32%) minmax(0, 46%) minmax(0, 10%) minmax(0, 12%);
    align-items: center;
    width: 100%;
    cursor: pointer;
    border-bottom: 0.1rem solid rgba(255, 255, 255, 0.06);
    background: transparent;
    outline: none;
  }
  .library-row:hover {
    background: rgba(255, 255, 255, 0.04);
  }
  .library-row.selected,
  .library-row.selected:hover {
    background: rgba(59, 130, 246, 0.12);
    box-shadow: inset 0.3rem 0 0 var(--primary-color, #3b82f6);
  }
  .col {
    min-width: 0;
    padding: 0.7rem 1rem;
  }
  .col-episodes {
    white-space: nowrap;
    font-size: 1.3rem;
    text-align: center;
  }
  .col-score {
    white-space: nowrap;
    font-size: 1.3rem;
    text-align: right;
  }
  .poster-ct {
    width: 4.2rem;
  }
  .poster-ct :global(img) {
    aspect-ratio: 152 / 220;
    object-fit: cover;
    display: block;
    pointer-events: none;
  }
  .title {
    font-size: 1.45rem;
    line-height: 1.25;
    color: rgba(255, 255, 255, 0.88);
  }
  .title.has-disk {
    color: #6cb6ff;
  }
  .library-row.selected .title.has-disk {
    color: #9accff;
  }
  .meta {
    font-size: 1.15rem;
    margin-top: 0.2rem;
  }
  .mr-12 {
    margin-right: 1.2rem;
  }
  .menu-layer {
    position: fixed;
    inset: 0;
    z-index: 100000;
  }
  .menu-backdrop {
    position: absolute;
    inset: 0;
    border: 0;
    background: transparent;
    padding: 0;
  }
  .card-menu {
    position: fixed;
    z-index: 100001;
    min-width: 20rem;
    padding: 0.4rem 0;
    border-radius: 0.5rem;
    background: #222327;
    border: 0.1rem solid rgba(255, 255, 255, 0.12);
    box-shadow: 0 0.8rem 2.4rem rgba(0, 0, 0, 0.45);
  }
  .card-menu-item {
    display: flex;
    align-items: center;
    width: 100%;
    border: 0;
    background: transparent;
    color: #e8e8ea;
    padding: 0.75rem 1.2rem;
    font-size: 1.3rem;
    text-align: left;
    cursor: pointer;
    scale: 1 !important;
  }
  .card-menu-item:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.08);
    scale: 1 !important;
  }
  .card-menu-item:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .menu-sep {
    height: 0.1rem;
    margin: 0.35rem 0;
    background: rgba(255, 255, 255, 0.1);
  }
  :global(.card-menu-item .mr-5) {
    margin-right: 0.5rem;
  }
</style>
