<script>
  import { Play, Trash2, FolderOpen } from 'lucide-svelte'
  import { seasonalSettings } from '@/modules/seasonal/settings.js'
  import { groupAffinityVersion } from '@/modules/seasonal/grab/groupAffinity.js'
  import ShowContextMenu from '@/components/ShowContextMenu.svelte'
  import { showCardFromMedia } from '@/modules/seasonal/showCard.js'
  import { describeAutoGrabGroup } from '@/modules/seasonal/grab/groupTip.js'
  import { hoverTip } from '@/modules/lib/hoverTip.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import Helper from '@/modules/providers/helper.js'
  import { formatMap } from '@/modules/anime/anime.js'
  import { formatMediaSeason, availableEpisodes } from '@/modules/library/index.js'
  import { status } from '@/modules/networking.js'
  import { COMMON } from '@/modules/bridge.js'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import EpisodeBar from './EpisodeBar.svelte'

  /** @type {import('@/modules/library/types.js').LibraryCard} */
  export let card
  export let selected = false

  export let onPlay = () => {}
  export let onRemove = () => {}
  /** @type {(card: any) => void} */
  export let onSelect = () => {}
  /** @type {(card: any, nextEpisode: number) => void | Promise<void>} */
  export let onEpisodeChange = () => {}
  /** @type {(e: MouseEvent) => void} */
  export let onContextMenu = () => {}

  $: media = card?.media
  $: title = media ? anilistClient.title(media) : ''
  $: offline = !!$status.match(/offline/i)
  $: episodeLabel = `${card?.watched || 0} / ${card?.total || '?'}`
  $: scoreFormat = Helper.getUser()?.mediaListOptions?.scoreFormat
  $: userScoreLabel = Helper.formatListScore(media?.mediaListEntry?.score, scoreFormat)
  $: seasonLabel = formatMediaSeason(media)
  $: hasDownloads = (card?.onDisk || 0) > 0
  $: episodeAvailability = [...availableEpisodes(card)]

  // Right-click: the show's menu, the same as everywhere a show is shown (owner 2026-11-02), with the row's own file
  // actions below it.
  /** @type {ShowContextMenu} */
  let showMenu
  $: menuCard = media ? showCardFromMedia(media, { progress: card?.watched, aired: card?.aired || null }) : null
  $: hasFiles = (card?.files || []).some(f => f?.path) || !!(card?.torrentEpisodes || []).length || !!(card?.torrentHashes || []).length

  function openMenu (e) {
    if (!menuCard) return
    showMenu?.open(e)
    onContextMenu(e)
  }

  function closeMenu () {
    showMenu?.close()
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

  function runRemove () {
    closeMenu()
    if (!hasFiles) return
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

  // The unattended pin, not the browsing one — this tooltip claims what AutoGrab will take.
  $: groupTip = ($groupAffinityVersion, describeAutoGrabGroup(
    media?.id,
    $seasonalSettings.perShow?.[media?.id]?.autoGrabGroup
  ))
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
  {#if menuCard}
    <ShowContextMenu bind:this={showMenu} card={menuCard}>
      <svelte:fragment slot='extra'>
        {#if hasDownloads}
          <button type='button' class='card-menu-item' on:click={runPlay}>
            <Play size='1.4rem' class='menu-icon' /><span class='menu-item-text'>Play from disk</span>
          </button>
        {/if}
        {#if card?.files?.length}
          <button type='button' class='card-menu-item' on:click={revealInFolder}>
            <FolderOpen size='1.4rem' class='menu-icon' /><span class='menu-item-text'>Reveal in folder</span>
          </button>
        {/if}
        <button type='button' class='card-menu-item' disabled={!hasFiles} on:click={runRemove}>
          <Trash2 size='1.4rem' class='menu-icon' /><span class='menu-item-text'>Delete all files</span>
        </button>
      </svelte:fragment>
    </ShowContextMenu>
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
</style>
