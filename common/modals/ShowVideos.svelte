<script>
  import { tick, onDestroy } from 'svelte'
  import SoftModal from '@/components/modals/SoftModal.svelte'
  import BottomSheet from '@/components/BottomSheet.svelte'
  import { X, ChevronDown, EyeOff, Play, Check } from 'lucide-svelte'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { click } from '@/modules/lib/click.js'
  import { portal, openedByKeys, createMenuFocusKeeper } from '@/modules/lib/contextMenu.js'
  import { phoneLayout } from '@/modules/layout.js'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import { youTubeEmbedOrigin, youTubeFallback } from '@/modules/lib/youtube.js'
  import { modal, registerBackOverlay } from '@/modules/navigation.js'
  import { showVideoExtras, videoSourcesFor } from '@/modules/anime/showVideoExtras.js'
  import { cutText } from '@/modules/lib/cutText.js'

  // The info page's one video area: AniList's trailer, MyAnimeList's trailers, AnimeThemes openings & endings,
  // and the related music entries' videos, with a clean grouped 2-line switcher between them.
  export let staticMedia
  export let hasSpoiler = false

  // The show's videos are loaded once and shared with the player on the page itself (showVideoExtras.js).
  let mediaId = null
  /** The video on show, by its key: the list grows while the window is open, and a place in it became another video's. */
  let selectedKey = null
  /** The viewer picked it. Otherwise it is the first one there was when the window opened. */
  let isPicked = false
  let loading = true
  let lastOpenToken = null
  let revealedSpoilers = new Set()
  let menuOpen = false
  let menuByKeys = false
  let triggerEl = null
  let menuEl = null
  let menuStyle = ''
  let unregBack = null

  const focusKeeper = createMenuFocusKeeper({
    frame: () => menuEl,
    isOpen: () => menuOpen,
    isByKeys: () => menuByKeys
  })

  $: if (staticMedia?.id !== mediaId) reset(staticMedia)
  $: extras = showVideoExtras(staticMedia)
  $: sources = videoSourcesFor(staticMedia, $extras)
  $: trailerState = $modal[modal.TRAILER]
  $: keepPlaying(!!trailerState, sources)
  $: current = sources.find((source) => source.key === selectedKey) ?? sources[0]
  $: completed = staticMedia?.mediaListEntry?.status === 'COMPLETED'
  $: currentSpoiler = Boolean(current?.spoiler && !completed)
  $: currentNsfw = Boolean(current?.nsfw)
  $: currentLocked = Boolean((currentSpoiler || currentNsfw) && !revealedSpoilers.has(current.key))
  $: if (!trailerState && menuOpen) closeMenu()
  $: if (trailerState && trailerState.openedAt !== lastOpenToken) {
    lastOpenToken = trailerState.openedAt
    const wantKey = trailerState.data?.key
    if (wantKey) {
      if (trailerState.data?.revealed) revealedSpoilers = new Set([...revealedSpoilers, wantKey])
      const wanted = sources.find((source) => source.key === wantKey)
      if (wanted) {
        selectedKey = wantKey
        isPicked = true
        loading = Boolean(wanted.youtubeId)
      }
    }
  }
  $: groups = groupSources(sources, staticMedia)

  /** @param {boolean} isOpen @param {Array<{ key: string }>} list */
  function keepPlaying (isOpen, list) {
    if (!isOpen && !isPicked) selectedKey = null
    else if (isOpen && !selectedKey) selectedKey = list[0]?.key ?? null
  }

  /** Format AnimeThemes episode ranges ("1-2, 4-" -> "1–2, 4–12" or "4–?"). @param {string | undefined} raw @param {any} show */
  function formatEpisodes (raw, show) {
    const text = String(raw || '').trim()
    if (!text) return ''
    const knownEnd = show?.status === 'FINISHED' && Number(show?.episodes) > 0 ? Number(show.episodes) : null
    return text
      .split(/\s*,\s*/)
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        if (/^\d+\s*-\s*$/.test(part)) {
          const start = Number(part.replace(/\s*-\s*$/, ''))
          if (knownEnd && start <= knownEnd) return start === knownEnd ? `${start}` : `${start}–${knownEnd}`
          return `${start}–?`
        }
        return part.replace(/\s*-\s*/g, '–')
      })
      .join(', ')
  }

  /** Group sources into Trailers, Openings (sorted), Endings (sorted), and Music Videos. */
  function groupSources (list, show) {
    const trailers = []
    const ops = []
    const eds = []
    const music = []
    list.forEach((source) => {
      const epText = source.source === 'animethemes' ? formatEpisodes(source.episodes, show) : ''
      const entry = {
        source,
        isTheme: source.source === 'animethemes',
        title: source.source === 'animethemes' ? (source.songTitle || source.tag || source.label) : (source.label || 'Video'),
        artist: source.artistText || '',
        epText,
        meta: [source.artistText || null, epText ? `EP ${epText}` : null].filter(Boolean).join(' · ')
      }
      if (source.source === 'animethemes') {
        if (source.themeType === 'ED') eds.push(entry)
        else ops.push(entry)
      } else if (source.source === 'music') {
        music.push(entry)
      } else {
        trailers.push(entry)
      }
    })
    ops.sort((a, b) => (a.source.sequence || 0) - (b.source.sequence || 0))
    eds.sort((a, b) => (a.source.sequence || 0) - (b.source.sequence || 0))
    return [
      { id: 'trailers', label: 'Trailers & Videos', items: trailers },
      { id: 'ops', label: 'Openings', items: ops },
      { id: 'eds', label: 'Endings', items: eds },
      { id: 'music', label: 'Music Videos', items: music }
    ].filter((g) => g.items.length > 0)
  }

  function positionMenu () {
    if ($phoneLayout || !menuOpen || !triggerEl || !menuEl) return
    const rect = triggerEl.getBoundingClientRect()
    const pad = 12
    const w = Math.min(menuEl.offsetWidth || 420, window.innerWidth - pad * 2)
    const h = menuEl.offsetHeight || 300
    const left = Math.min(Math.max(pad, rect.right - w), Math.max(pad, window.innerWidth - w - pad))
    const belowTop = rect.bottom + 6
    const fitsBelow = belowTop + h <= window.innerHeight - pad
    const top = fitsBelow ? belowTop : Math.max(pad, rect.top - h - 6)
    menuStyle = `left: ${Math.round(left)}px; top: ${Math.round(top)}px;`
  }

  async function openMenu () {
    if (menuOpen) return
    menuByKeys = openedByKeys()
    menuOpen = true
    if ($phoneLayout) return
    unregBack?.()
    unregBack = registerBackOverlay(() => {
      if (!menuOpen) return false
      closeMenu()
      return true
    })
    await tick()
    positionMenu()
    menuEl?.querySelector('.vm-row.active')?.scrollIntoView({ block: 'nearest' })
    focusKeeper(menuOpen)
  }

  function closeMenu () {
    if (!menuOpen) return
    menuOpen = false
    unregBack?.()
    unregBack = null
    if (!$phoneLayout) focusKeeper(false)
  }

  function toggleMenu () {
    if (menuOpen) closeMenu()
    else openMenu()
  }

  function onMenuKeydown (event) {
    if (!$phoneLayout && event.key === 'Escape' && menuOpen) {
      event.preventDefault()
      event.stopPropagation()
      closeMenu()
    }
  }

  onDestroy(() => {
    unregBack?.()
    unregBack = null
  })

  /** @param {any} media */
  function reset (media) {
    mediaId = media?.id
    selectedKey = null
    isPicked = false
    loading = true
    revealedSpoilers = new Set()
    closeMenu()
  }

  function revealCurrent () {
    if (!current?.key) return
    revealedSpoilers = new Set([...revealedSpoilers, current.key])
  }

  function close () {
    closeMenu()
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
    modal.close(modal.TRAILER)
  }

  /** @param {{ key: string, youtubeId?: string }} source */
  function choose (source) {
    closeMenu()
    isPicked = true
    if (source.key === current?.key) return
    selectedKey = source.key
    loading = Boolean(source.youtubeId)
  }
</script>

<svelte:window on:resize={positionMenu} on:keydown={onMenuKeydown} />

<SoftModal class='pointer-events-none w-full scrollbar-none align-items-center mb-30' css={`top-0 left-0 position-fixed`} bind:showModal={$modal[modal.TRAILER]} shouldRender={true} {close} id={modal.TRAILER}>
  <div class='video-modal-frame pointer-events-auto w-full wm-calc overflow-hidden'>
  <div class='video-modal-head d-flex align-items-center w-full py-5'>
    <span class='title ml-20 font-weight-very-bold text-white mr-10 font-scale-18 flex-shrink-1' use:cutText>{anilistClient.title(staticMedia)}</span>
    {#if sources.length > 1}
      <div class='d-flex align-items-center ml-auto mr-5 mw-0 video-select-wrap'>
        <button
          type='button'
          class='video-select tv-focus-flat not-reactive d-flex align-items-center text-nowrap text-left pointer'
          aria-haspopup='listbox'
          aria-expanded={menuOpen}
          bind:this={triggerEl}
          use:click={toggleMenu}
        >
          {#if current?.source === 'animethemes'}
            <span class='trigger-tag flex-shrink-0'>{current.tag || current.label}</span>
            <span class='trigger-label text-truncate mw-0' use:cutText>{current.songTitle || current.tag || current.label}</span>
          {:else}
            <Play size='1.25rem' fill='currentColor' class='trigger-play flex-shrink-0' />
            <span class='trigger-label text-truncate mw-0' use:cutText>{current?.label || 'Video'}</span>
          {/if}
          <ChevronDown size='1.45rem' class='trigger-chev flex-shrink-0' />
        </button>
      </div>
    {/if}
    <button type='button' class='ui-btn ui-btn-ghost ui-btn-icon mr-5' class:ml-auto={sources.length <= 1} aria-label='Close' use:click={close}><X size='1.7rem' strokeWidth='2.3'/></button>
  </div>
  <div class='ratio-16-9 position-relative w-full overflow-hidden video-stage'>
    {#if current?.youtubeId}
      {#if $modal[modal.TRAILER]}
        {#key current.key}
          {#await youTubeEmbedOrigin() then youtubeServer}
            <div class='ratio-16-9 position-relative w-full'>
              <SmartImage class='ratio-16-9 img-cover w-full h-full video-thumb-media' images={[`https://i.ytimg.com/vi/${current.youtubeId}/maxresdefault.jpg`, `https://i.ytimg.com/vi/${current.youtubeId}/hqdefault.jpg`, staticMedia.bannerImage, staticMedia.coverImage?.extraLarge, './no_image_episode.jpg']} hidden={!loading}/>
              <iframe
                class='position-absolute w-full h-full top-0 left-0 border-0'
                class:d-none={loading}
                title={current.fullLabel || current.label}
                aria-label={current.fullLabel || current.label}
                allow='autoplay'
                allowfullscreen
                on:load={() => { loading = false }}
                use:youTubeFallback
                src={`${youtubeServer}/embed/${current.youtubeId}?autoplay=1&vq=medium&cc_lang_pref=ja`}/>
            </div>
          {/await}
        {/key}
      {/if}
    {:else if current?.videoUrl}
      {#if $modal[modal.TRAILER]}
        {#if currentLocked}
          <div class='stream-panel w-full h-full d-flex flex-column align-items-center justify-content-center bg-dark-light text-center p-20'>
            <SmartImage class='position-absolute w-full h-full img-cover stream-backdrop spoiler-backdrop' images={[staticMedia.bannerImage, staticMedia.coverImage?.extraLarge, './no_image_episode.jpg']} />
            <div class='position-relative d-flex flex-column align-items-center spoiler-warning'>
              <div class='d-inline-flex align-items-center font-weight-bold text-white spoiler-title'>
                <EyeOff size='2rem' class='mr-10' />{currentSpoiler && currentNsfw ? 'This theme contains spoilers & NSFW content' : currentSpoiler ? 'This theme contains spoilers' : 'This theme is marked NSFW'}
              </div>
              {#if current.notes}
                <div class='text-muted mt-5'>{current.notes}</div>
              {/if}
              {#if currentSpoiler && hasSpoiler && current.songTitle}
                <div class='text-muted mt-5 text-spoiler'>{current.songTitle}</div>
              {/if}
              <button type='button' class='ui-btn ui-btn-quiet ui-btn-lg mt-15' use:click={revealCurrent}>
                Watch anyway
              </button>
            </div>
          </div>
        {:else}
          {#key current.key}
            <!-- svelte-ignore a11y-media-has-caption -->
            <video
              class='theme-video position-absolute w-full h-full top-0 left-0'
              controls
              autoplay
              playsinline
              src={current.videoUrl} />
          {/key}
        {/if}
      {/if}
    {/if}
  </div>
  </div>
</SoftModal>

{#if $phoneLayout}
  <BottomSheet open={menuOpen} title='Videos & Themes' ariaLabel='Select video' onClose={closeMenu}>
    <div class='vm-list vm-list-sheet' role='listbox' aria-label='Select video'>
      {#each groups as group, gi (group.id)}
        {#if groups.length > 1}
          <div class='vm-group-head' class:split={gi > 0}>{group.label}</div>
        {/if}
        {#each group.items as item (item.source.key)}
          {@const active = item.source.key === current?.key}
          {@const rowSpoiler = Boolean(item.source.spoiler && !completed)}
          {@const rowNsfw = Boolean(item.source.nsfw)}
          {@const rowLocked = Boolean((rowSpoiler || rowNsfw) && !revealedSpoilers.has(item.source.key))}
          <button
            type='button'
            role='option'
            aria-selected={active}
            class='vm-row vm-row-sheet tv-focus-flat not-reactive pointer text-left'
            class:active
            on:click={() => choose(item.source)}
          >
            {#if item.isTheme}
              <span class='vm-tag text-nowrap'>{item.source.tag || item.source.label}</span>
            {:else}
              <span class='vm-play d-inline-flex align-items-center justify-content-center' aria-hidden='true'>
                <Play size='1.25rem' fill='currentColor' />
              </span>
            {/if}
            <span class='vm-copy mw-0'>
              <span class='vm-title text-truncate' class:text-spoiler={rowLocked && rowSpoiler && hasSpoiler} use:cutText>{item.title}</span>
              {#if item.meta}
                <span class='vm-sub text-truncate' class:text-spoiler={rowLocked && rowSpoiler && hasSpoiler} use:cutText>{item.meta}</span>
              {/if}
            </span>
            <span class='vm-right flex-shrink-0'>
              {#if rowSpoiler}
                <span class='ui-chip vm-badge spoiler'>Spoiler</span>
              {/if}
              {#if rowNsfw}
                <span class='ui-chip vm-badge nsfw'>NSFW</span>
              {/if}
              {#if active}
                <Check size='1.6rem' strokeWidth={2.4} class='vm-check' />
              {/if}
            </span>
          </button>
        {/each}
      {/each}
    </div>
  </BottomSheet>
{:else if menuOpen}
  <div class='vm-layer' use:portal>
    <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
    <div class='vm-backdrop' on:click={closeMenu}></div>
    <div class='vm-panel' role='listbox' aria-label='Select video' style={menuStyle} bind:this={menuEl}>
      {#each groups as group, gi (group.id)}
        {#if groups.length > 1}
          <div class='vm-group-head' class:split={gi > 0}>{group.label}</div>
        {/if}
        {#each group.items as item (item.source.key)}
          {@const active = item.source.key === current?.key}
          {@const rowSpoiler = Boolean(item.source.spoiler && !completed)}
          {@const rowNsfw = Boolean(item.source.nsfw)}
          {@const rowLocked = Boolean((rowSpoiler || rowNsfw) && !revealedSpoilers.has(item.source.key))}
          <button
            type='button'
            role='option'
            aria-selected={active}
            class='vm-row tv-focus-flat not-reactive pointer text-left'
            class:active
            on:click={() => choose(item.source)}
          >
            {#if item.isTheme}
              <span class='vm-tag text-nowrap'>{item.source.tag || item.source.label}</span>
            {:else}
              <span class='vm-play d-inline-flex align-items-center justify-content-center' aria-hidden='true'>
                <Play size='1.2rem' fill='currentColor' />
              </span>
            {/if}
            <span class='vm-copy mw-0'>
              <span class='vm-title text-truncate' class:text-spoiler={rowLocked && rowSpoiler && hasSpoiler} use:cutText>{item.title}</span>
              {#if item.meta}
                <span class='vm-sub text-truncate' class:text-spoiler={rowLocked && rowSpoiler && hasSpoiler} use:cutText>{item.meta}</span>
              {/if}
            </span>
            <span class='vm-right flex-shrink-0'>
              {#if rowSpoiler}
                <span class='ui-chip vm-badge spoiler'>Spoiler</span>
              {/if}
              {#if rowNsfw}
                <span class='ui-chip vm-badge nsfw'>NSFW</span>
              {/if}
              {#if active}
                <Check size='1.5rem' strokeWidth={2.4} class='vm-check' />
              {/if}
            </span>
          </button>
        {/each}
      {/each}
    </div>
  </div>
{/if}

<style>
  .video-modal-frame {
    background: var(--surface-card);
    border: 1px solid var(--hairline-control);
    border-radius: var(--radius-modal, 0.75rem);
    box-shadow: var(--tip-shadow);
  }
  .video-modal-head {
    background: var(--surface-card);
    border-bottom: 1px solid var(--hairline-subtle);
  }
  .video-stage {
    background: var(--black-color);
  }
  .video-stage :global(.video-thumb-media) {
    border-radius: var(--media-radius, 0px);
  }
  .wm-calc {
    max-width: min(max(70vw, 100rem), calc(75vh * (16 / 9)));
  }
  .title {
    display: inline-block;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 100%;
  }
  .video-select {
    gap: .65rem;
    max-width: 30rem;
    height: 3.4rem;
    padding: 0 1rem;
    border: 0;
    border-radius: var(--base-border-radius, .4rem);
    background: var(--dark-color-very-light);
    color: hsl(var(--white-color-hsl));
    font-size: 1.3rem;
    font-weight: 500;
    line-height: 1;
    outline: none;
    transition: background-color .14s ease;
  }
  .video-select:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none;
  }
  @media (hover: hover) {
    .video-select:hover {
      background: var(--gray-color-light);
    }
  }
  .video-select:focus-visible {
    background: var(--gray-color-light);
  }
  .trigger-tag {
    color: hsla(var(--white-color-hsl), 0.56);
    font-size: 1.1rem;
    font-weight: 700;
    letter-spacing: .03em;
    font-variant-numeric: tabular-nums;
  }
  .video-select :global(.trigger-play) {
    opacity: .68;
  }
  .trigger-label {
    flex: 1 1 auto;
  }
  .video-select :global(.trigger-chev) {
    opacity: .6;
  }
  .theme-video {
    background: var(--black-color);
    object-fit: contain;
  }
  .stream-panel {
    position: relative;
  }
  .stream-panel :global(.stream-backdrop) {
    opacity: 0.25;
    filter: blur(2px);
  }
  .stream-panel :global(.spoiler-backdrop) {
    opacity: 0.2;
    filter: blur(1.8rem);
  }
  .spoiler-title {
    font-size: 1.7rem;
  }

  /* Portaled grouped 2-line video switcher popover. */
  .vm-layer {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 100002;
  }
  .video-select-wrap {
    flex-shrink: 0;
  }
  @media (max-width: 576px) {
    .video-select-wrap {
      flex-shrink: 1;
      max-width: 56vw;
    }
    .video-select {
      max-width: 100%;
      min-height: 36px;
      height: 36px;
    }
    .stream-panel {
      overflow-y: auto;
      padding: 12px !important;
      justify-content: flex-start !important;
    }
    .spoiler-title {
      font-size: 14px;
    }
    .spoiler-warning :global(.ui-btn-lg) {
      margin-top: 10px !important;
      --ui-btn-height: 36px;
      --ui-btn-font-size: 13px;
    }
  }
  :global(:root.phone:not(.tv)) .video-select {
    min-height: 36px;
    height: 36px;
  }
  .vm-backdrop {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
  }
  .vm-panel {
    position: fixed;
    width: min(44rem, calc(100vw - 2.4rem));
    max-height: min(68vh, 48rem);
    overflow-y: auto;
    padding: .5rem;
    border: var(--tip-border, 1px solid var(--hairline-subtle));
    border-radius: .75rem;
    background: var(--tip-bg);
    box-shadow: var(--tip-shadow);
  }
  .vm-list-sheet {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding-bottom: 4px;
  }
  .vm-group-head {
    padding: .5rem .8rem .35rem;
    font-size: 1.05rem;
    font-weight: 700;
    letter-spacing: .06em;
    text-transform: uppercase;
    color: var(--ink-muted);
  }
  .vm-group-head.split {
    margin-top: .7rem;
    padding-top: .5rem;
  }
  .vm-list-sheet .vm-group-head {
    padding: 6px 10px 4px;
    font-size: 11px;
  }
  .vm-list-sheet .vm-group-head.split {
    margin-top: 10px;
  }
  .vm-row {
    display: grid;
    grid-template-columns: 3.8rem minmax(0, 1fr) auto;
    align-items: center;
    column-gap: .9rem;
    width: 100%;
    min-height: 4.2rem;
    padding: .6rem .85rem;
    border: 0;
    border-radius: var(--base-border-radius, .4rem);
    background: transparent;
    color: hsl(var(--white-color-hsl));
    outline: none;
    transition: background-color .12s ease;
  }
  .vm-row:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none;
  }
  .vm-row-sheet {
    grid-template-columns: 42px minmax(0, 1fr) auto;
    column-gap: 10px;
    min-height: 48px;
    padding: 8px 10px;
  }
  @media (hover: hover) {
    .vm-row:hover {
      background: hsla(var(--white-color-hsl), 0.06);
    }
  }
  .vm-row:active {
    background: hsla(var(--white-color-hsl), 0.08);
  }
  .vm-row:focus-visible {
    background: hsla(var(--white-color-hsl), 0.09);
  }
  .vm-row.active {
    background: var(--gray-color-light);
  }
  .vm-tag {
    display: inline-flex;
    align-items: center;
    justify-content: flex-start;
    color: hsla(var(--white-color-hsl), 0.56);
    font-size: 1.1rem;
    font-weight: 700;
    letter-spacing: .03em;
    font-variant-numeric: tabular-nums;
  }
  .vm-row-sheet .vm-tag {
    font-size: 12px;
  }
  .vm-row.active .vm-tag {
    color: hsl(var(--white-color-hsl));
  }
  .vm-play {
    width: 2.4rem;
    height: 2.4rem;
    color: hsla(var(--white-color-hsl), 0.58);
  }
  .vm-row.active .vm-play {
    color: hsl(var(--white-color-hsl));
  }
  .vm-copy {
    display: flex;
    flex-direction: column;
    gap: .2rem;
  }
  .vm-title {
    font-size: 1.3rem;
    font-weight: 600;
    line-height: 1.3;
    color: hsl(var(--white-color-hsl));
  }
  .vm-row-sheet .vm-title {
    font-size: 14px;
  }
  .vm-sub {
    font-size: 1.15rem;
    line-height: 1.3;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.54);
  }
  .vm-row-sheet .vm-sub {
    font-size: 12px;
  }
  .vm-row.active .vm-sub {
    color: hsla(var(--white-color-hsl), 0.76);
  }
  .vm-right {
    display: inline-flex;
    align-items: center;
    gap: .5rem;
  }
  .vm-badge {
    padding: .18rem .55rem;
    font-size: 1.05rem;
    line-height: 1.25;
  }
  .vm-badge.nsfw {
    background: var(--danger-fill-soft);
    color: var(--danger-ink);
  }
  .vm-right :global(.vm-check) {
    color: hsl(var(--white-color-hsl));
  }
  :global(:root.tv) .vm-row:focus .vm-title,
  :global(:root.tv) .vm-row:focus .vm-tag,
  :global(:root.tv) .vm-row:focus .vm-play,
  :global(:root.tv) .vm-row:focus .vm-badge,
  :global(:root.tv) .vm-row:focus :global(.vm-check),
  :global(:root.gamepad-nav) .vm-row:focus .vm-title,
  :global(:root.gamepad-nav) .vm-row:focus .vm-tag,
  :global(:root.gamepad-nav) .vm-row:focus .vm-play,
  :global(:root.gamepad-nav) .vm-row:focus .vm-badge,
  :global(:root.gamepad-nav) .vm-row:focus :global(.vm-check) {
    color: var(--tv-ink-focus) !important;
  }
  :global(:root.tv) .vm-row:focus .vm-sub,
  :global(:root.gamepad-nav) .vm-row:focus .vm-sub {
    color: var(--tv-ink-focus-muted) !important;
  }
  :global(:root.tv) .vm-row:focus .vm-badge,
  :global(:root.gamepad-nav) .vm-row:focus .vm-badge {
    background: var(--tv-chip-on-focus-bg) !important;
  }
</style>