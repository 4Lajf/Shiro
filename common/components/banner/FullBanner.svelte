<script>
  import { playMedia, getAniMappings } from '@/modules/anime/anime.js'
  import { getHeroArtwork, buildHeroBackdropImages, prefersJapaneseLogo, resolveHeroLogoState, computeLogoHeightRem, buildLogoTooltipLines, prepareReadableLogo } from '@/modules/anime/heroArtwork.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { settings, alToken } from '@/modules/settings.js'
  import { mediaCache, fromCache } from '@/modules/cache.js'
  import { status as networkStatus } from '@/modules/networking.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { click, drag } from '@/modules/lib/click.js'
  import { hoverTip } from '@/modules/lib/hoverTip.js'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import AudioLabel from '@/components/AudioLabel.svelte'
  import { COMMON } from '@/modules/bridge.js'
  import Helper from '@/modules/providers/helper.js'
  import { Play, Star } from 'lucide-svelte'
  import { modal } from '@/modules/navigation.js'
  import { focusPageEntry } from '@/modules/lib/dpadNavigate.js'
  import { onDestroy, onMount, tick } from 'svelte'

  export let mediaList
  export let leadMediaId = null

  onMount(() => {
    if (SUPPORTS.isTV && !modal.length && (!document.activeElement || document.activeElement === document.body)) {
      tick().then(() => {
        if (!modal.length && (!document.activeElement || document.activeElement === document.body)) {
          focusPageEntry()
        }
      })
    }
  })

  let currentStatic = mediaList[0]
  $: current = fromCache($mediaCache, current) ?? mediaList[0]
  $: if (current !== currentStatic) currentStatic = current
  $: hasSpoiler = $settings.spoilerStatus.includes(currentStatic?.mediaListEntry?.status ?? 'NOTONLIST')
  $: preferJapanese = prefersJapaneseLogo(mediaList, {
    logoLang: $settings.logoLang,
    signedIn: Helper.isAniAuth(),
    titleLang: $settings.titleLang,
    viewerTitleLang: alToken?.viewer?.data?.Viewer?.options?.titleLanguage
  })

  /** @type {Record<number, { logo: string | null, altLogo: string | null, logoLang: 'ja' | 'en' | null, altLogoLang: 'ja' | 'en' | null, backdrop: string | null, tmdbBackdrop: string | null, tvdbBackdrop: string | null }>} */
  let artworkById = {}
  /** @type {Record<number, string>} */
  let artworkSettledById = {}
  /** @type {Record<number, boolean>} */
  let logoToggledById = {}
  /** @type {Map<number, string>} */
  const lastShownLogoById = new Map()
  let lastPreferJapanese = null
  $: if (lastPreferJapanese !== preferJapanese) {
    if (lastPreferJapanese !== null) logoToggledById = {}
    lastPreferJapanese = preferJapanese
  }
  /** @type {Record<string, number>} */
  let logoHeightRemByUrl = {}
  /** @type {Record<string, string>} */
  let logoSrcByUrl = {}
  /** @type {Set<string>} */
  let readyLogos = new Set()
  /** @type {Set<string>} */
  let failedLogos = new Set()
  /** @type {Map<string, HTMLImageElement>} */
  const preloadingLogos = new Map()
  /** @type {Map<string, ReturnType<typeof setTimeout>>} */
  const preloadTimers = new Map()
  const LOGO_LOAD_TIMEOUT_MS = 8000
  let destroyed = false
  let timerNonce = 0

  function clearPreloadTimer (url) {
    const t = preloadTimers.get(url)
    if (t != null) {
      clearTimeout(t)
      preloadTimers.delete(url)
    }
  }

  function preloadLogo (url, useCors = true) {
    if (!url || readyLogos.has(url) || failedLogos.has(url) || preloadingLogos.has(url)) return
    if (typeof Image === 'undefined') {
      failedLogos = new Set([...failedLogos, url])
      return
    }
    const img = new Image()
    if (useCors) img.crossOrigin = 'anonymous'
    img.referrerPolicy = 'no-referrer'
    preloadingLogos.set(url, img)
    const finish = () => {
      if (preloadingLogos.get(url) !== img) return
      clearPreloadTimer(url)
      preloadingLogos.delete(url)
      if (destroyed) return
      const fitRem = computeLogoHeightRem(img.naturalWidth, img.naturalHeight)
      if (!fitRem) {
        failedLogos = new Set([...failedLogos, url])
        return
      }
      const preparedSrc = useCors ? prepareReadableLogo(img, url) : url
      if (preparedSrc && logoSrcByUrl[url] !== preparedSrc) {
        logoSrcByUrl = { ...logoSrcByUrl, [url]: preparedSrc }
      }
      if (logoHeightRemByUrl[url] !== fitRem) {
        logoHeightRemByUrl = { ...logoHeightRemByUrl, [url]: fitRem }
      }
      if (!readyLogos.has(url)) {
        readyLogos = new Set([...readyLogos, url])
      }
    }
    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().then(finish, finish)
      } else {
        finish()
      }
    }
    img.onerror = () => {
      if (preloadingLogos.get(url) !== img) return
      clearPreloadTimer(url)
      preloadingLogos.delete(url)
      if (destroyed) return
      if (useCors) {
        preloadLogo(url, false)
        return
      }
      failedLogos = new Set([...failedLogos, url])
    }
    preloadTimers.set(url, setTimeout(() => {
      if (preloadingLogos.get(url) !== img) return
      preloadTimers.delete(url)
      preloadingLogos.delete(url)
      img.onload = null
      img.onerror = null
      img.src = ''
      if (destroyed) return
      failedLogos = new Set([...failedLogos, url])
    }, LOGO_LOAD_TIMEOUT_MS))
    img.src = url
  }

  const artworkLoadedKey = new Map()
  $: reactiveOffline = /offline/i.test($networkStatus || '')
  $: showLogos = !$phoneLayout
  $: expectedArtKey = `${preferJapanese}:${reactiveOffline}:${showLogos}`
  function loadArtworkFor (media, jp, offline, includeLogos = true) {
    const id = media?.id
    if (!id) return
    const key = `${jp}:${offline}:${includeLogos}`
    if (artworkLoadedKey.get(id) === key) return
    artworkLoadedKey.set(id, key)
    getHeroArtwork(media, { preferJapanese: jp, includeLogos, getMappings: getAniMappings, offline }).then((art) => {
      if (destroyed || artworkLoadedKey.get(id) !== key) return
      if (!art) {
        artworkLoadedKey.delete(id)
        artworkSettledById = { ...artworkSettledById, [id]: key }
        return
      }
      artworkById = { ...artworkById, [id]: art }
      artworkSettledById = { ...artworkSettledById, [id]: key }
      if (includeLogos && art.logo) preloadLogo(art.logo)
      if (!offline && !art.logo && !art.backdrop && !art.tmdbBackdrop && !art.tvdbBackdrop) {
        artworkLoadedKey.delete(id)
      }
    }).catch(() => {
      if (artworkLoadedKey.get(id) === key) artworkLoadedKey.delete(id)
      if (!destroyed) artworkSettledById = { ...artworkSettledById, [id]: key }
    })
  }

  // Load current show's TMDB/TVDB logo (desktop/TV only; phone uses plain text titles) + 16:9 backdrops and pre-warm all featured spines.
  $: if (Array.isArray(mediaList) && mediaList.length) {
    for (const item of mediaList) loadArtworkFor(item, preferJapanese, reactiveOffline, showLogos)
  }
  // Retry shows whose initial lookup came back empty once the short transient cooldown expires on slide revisit.
  $: if (currentStatic?.id) {
    loadArtworkFor(currentStatic, preferJapanese, reactiveOffline, showLogos)
  }

  function resolveDisplayedLogo (id, target, primary, alt, ready, failed) {
    if (target && ready.has(target) && !failed.has(target)) {
      if (id) lastShownLogoById.set(id, target)
      return target
    }
    const prev = id ? lastShownLogoById.get(id) : null
    if (prev && (prev === primary || prev === alt) && ready.has(prev) && !failed.has(prev)) {
      return prev
    }
    return null
  }

  $: currentId = currentStatic?.id ?? null
  $: currentArt = currentId ? artworkById[currentId] : null
  $: artworkSettled = Boolean(currentId && artworkSettledById[currentId] === expectedArtKey)
  $: primaryLogoUrl = showLogos && currentArt?.logo && !failedLogos.has(currentArt.logo) ? currentArt.logo : null
  $: altLogoUrl = showLogos && currentArt?.altLogo && !failedLogos.has(currentArt.altLogo) ? currentArt.altLogo : null
  $: if (primaryLogoUrl) preloadLogo(primaryLogoUrl)
  $: if (altLogoUrl) preloadLogo(altLogoUrl)
  $: canToggleLogo = Boolean(primaryLogoUrl && altLogoUrl && primaryLogoUrl !== altLogoUrl)
  $: isLogoToggled = Boolean(currentId && logoToggledById[currentId] && canToggleLogo)
  $: targetLogoUrl = isLogoToggled ? altLogoUrl : (primaryLogoUrl || altLogoUrl)
  // Hold the current ready logo in place until an uncached alternate logo finishes decoding & measuring,
  // so toggling never flashes a default-height box above the metadata before snapping down.
  $: logoUrl = resolveDisplayedLogo(currentId, targetLogoUrl, primaryLogoUrl, altLogoUrl, readyLogos, failedLogos)
  $: logoDisplayState = resolveHeroLogoState({
    showLogos,
    mediaId: currentId,
    artworkSettled,
    displayedLogoUrl: logoUrl,
    targetLogoUrl,
    failedLogos
  })
  $: displayLogoSrc = (logoUrl && logoSrcByUrl[logoUrl]) || logoUrl
  $: nextLogoLang = isLogoToggled ? currentArt?.logoLang : currentArt?.altLogoLang
  $: logoTooltipLines = buildLogoTooltipLines(currentStatic, anilistClient.title(currentStatic))
  $: tvFactTipLines = SUPPORTS.isTV
    ? [
      scoreNumber ? { text: `Average score: ${scoreNumber}` } : null,
      studioName ? { text: `Studio: ${studioName}` } : null
    ].filter(Boolean)
    : []
  $: logoTooltipAllLines = [...logoTooltipLines, ...tvFactTipLines]
  $: logoTooltip = logoTooltipAllLines.length ? { lines: logoTooltipAllLines, delay: 450 } : null
  $: logoHeightRem = (logoUrl && logoHeightRemByUrl[logoUrl]) || 16.4
  $: heroImages = buildHeroBackdropImages(currentStatic, currentArt)

  $: statusLabel = currentStatic?.status ? ({
    RELEASING: 'Releasing',
    FINISHED: 'Finished',
    NOT_YET_RELEASED: 'Upcoming',
    HIATUS: 'Hiatus',
    CANCELLED: 'Cancelled'
  }[currentStatic.status] || null) : null
  $: isReleasing = currentStatic?.status === 'RELEASING'
  $: scoreNumber = currentStatic?.averageScore && (!hasSpoiler || !['strict', 'hermit'].includes($settings.spoilers)) ? Helper.formatScore(currentStatic.averageScore) : null
  $: formatSub = (() => {
    if (!currentStatic) return null
    if (currentStatic.episodes && currentStatic.episodes !== 1) {
      return `${currentStatic.episodes} Episodes`
    }
    if ((currentStatic.episodes === 1 || currentStatic.format === 'MOVIE') && currentStatic.duration && (!hasSpoiler || !['hermit'].includes($settings.spoilers))) {
      return `${currentStatic.duration} Minutes`
    }
    if (!currentStatic.episodes && currentStatic.format !== 'MOVIE') {
      return '? Episodes'
    }
    return null
  })()
  $: studioName = currentStatic?.studios?.nodes?.[0]?.name
    || currentStatic?.studios?.edges?.find((e) => e?.isMain)?.node?.name
    || currentStatic?.studios?.edges?.[0]?.node?.name
    || null
  $: cleanDescription = currentStatic?.description?.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim() || ''
  $: heroGenres = (currentStatic?.genres || []).slice(0, 4)
  $: activeIndex = Math.max(0, mediaList.findIndex((m) => m?.id === currentStatic?.id))
  $: actionLabel = (current?.mediaListEntry?.progress || (leadMediaId && Number(current?.id) === Number(leadMediaId)))
    ? (current?.mediaListEntry?.status === 'COMPLETED' ? 'Rewatch Now' : 'Continue Now')
    : 'Watch Now'

  // The remaining featured shows stand on the right edge like spines on a shelf, in next-up circular order.
  $: spineItems = (() => {
    if (!Array.isArray(mediaList) || mediaList.length <= 1) return []
    const out = []
    for (let k = 1; k < mediaList.length; k++) {
      const idx = (activeIndex + k) % mediaList.length
      const media = mediaList[idx]
      if (!media) continue
      const art = media.id ? artworkById[media.id] : null
      out.push({
        media,
        index: idx,
        isNext: k === 1,
        num: pad2(idx + 1),
        title: anilistClient.title(media),
        images: buildHeroBackdropImages(media, art)
      })
    }
    return out
  })()

  function pad2 (n) {
    return String(n).padStart(2, '0')
  }

  function onLogoLoad (event, url) {
    const img = event?.currentTarget
    const fitRem = computeLogoHeightRem(img?.naturalWidth, img?.naturalHeight)
    if (!url || !fitRem) return
    if (logoHeightRemByUrl[url] !== fitRem) {
      logoHeightRemByUrl = { ...logoHeightRemByUrl, [url]: fitRem }
    }
    if (!readyLogos.has(url)) {
      readyLogos = new Set([...readyLogos, url])
    }
  }

  function onLogoError (url) {
    if (!url) return
    failedLogos = new Set([...failedLogos, url])
  }

  const SLIDE_MS = 15000
  const MOUSE_IDLE_MS = 500

  function toggleLogoLang () {
    const id = currentStatic?.id
    if (!id || !canToggleLogo) return
    logoToggledById = { ...logoToggledById, [id]: !logoToggledById[id] }
  }

  function currentIndex () {
    return mediaList.findIndex((media) => media?.id === currentStatic?.id)
  }

  // Keyboard or TV remote focus on the banner holds it on this show: moving on rebuilt the buttons under the focus and lost it (TV walk
  // of 3 Dec). It moves on again, from a fresh 15 seconds, when the focus leaves the banner.
  let heldByFocus = false
  // Moving the mouse across the hero pauses the countdown in place; it resumes once the mouse stops moving or leaves.
  let heldByMouse = false
  let remainingMs = SLIDE_MS
  let timerStartedAt = 0
  let timeout = null
  let mouseIdleTimer = null
  let lastPointerX = null
  let lastPointerY = null

  function isHeld () {
    return heldByFocus || heldByMouse
  }

  let userInteracted = false
  let hasAutoAdvanced = false
  let promotedLeadId = leadMediaId && Number(mediaList?.[0]?.id) === Number(leadMediaId) ? Number(leadMediaId) : null

  $: if (leadMediaId && Number(leadMediaId) !== promotedLeadId && !userInteracted && !hasAutoAdvanced && Array.isArray(mediaList)) {
    const lead = mediaList.find((m) => Number(m?.id) === Number(leadMediaId))
    if (lead) {
      promotedLeadId = Number(leadMediaId)
      if (Number(currentStatic?.id) !== Number(lead.id)) {
        current = mediaCache.value[lead.id] || lead
        currentStatic = current
        resetTimer()
      }
    }
  }

  function schedule (index, delay = SLIDE_MS) {
    clearTimeout(timeout)
    timeout = null
    if (destroyed || isHeld()) return null
    const ms = Math.max(0, Math.round(delay))
    remainingMs = ms
    timerStartedAt = Date.now()
    timeout = setTimeout(() => {
      timeout = null
      if (destroyed || isHeld()) return
      hasAutoAdvanced = true
      current = mediaCache.value[mediaList[index % mediaList.length]?.id] || mediaList[index % mediaList.length]
      currentStatic = current
      timerNonce += 1
      remainingMs = SLIDE_MS
      schedule(index + 1, SLIDE_MS)
    }, ms)
    return timeout
  }

  function pauseCountdown () {
    if (timeout == null) return
    clearTimeout(timeout)
    timeout = null
    if (timerStartedAt > 0) {
      remainingMs = Math.max(0, remainingMs - (Date.now() - timerStartedAt))
    }
    timerStartedAt = 0
  }

  function resumeCountdown () {
    if (destroyed || isHeld() || timeout != null) return
    schedule(currentIndex() + 1, remainingMs)
  }

  function resetTimer () {
    clearTimeout(timeout)
    timeout = null
    timerStartedAt = 0
    remainingMs = SLIDE_MS
    timerNonce += 1
    if (!isHeld()) schedule(currentIndex() + 1, SLIDE_MS)
  }

  /** @param {PointerEvent} e */
  function onPointerMove (e) {
    if (e.pointerType && e.pointerType !== 'mouse') return
    if (e.clientX === lastPointerX && e.clientY === lastPointerY) return
    lastPointerX = e.clientX
    lastPointerY = e.clientY
    if (!heldByMouse) {
      heldByMouse = true
      pauseCountdown()
    }
    clearTimeout(mouseIdleTimer)
    mouseIdleTimer = setTimeout(releaseMouseHold, MOUSE_IDLE_MS)
  }

  function releaseMouseHold () {
    clearTimeout(mouseIdleTimer)
    mouseIdleTimer = null
    if (!heldByMouse) return
    heldByMouse = false
    resumeCountdown()
  }

  /** @param {PointerEvent} e */
  function onPointerLeave (e) {
    if (e.pointerType && e.pointerType !== 'mouse') return
    lastPointerX = null
    lastPointerY = null
    releaseMouseHold()
  }

  schedule(currentIndex() + 1, SLIDE_MS)

  /** Keyboard or remote focus only: a mouse press or a tap focuses a button too, and must not stop the banner (review of 3 Dec).
   * @param {FocusEvent} e */
  function holdForFocus (e) {
    heldForWindow = false
    if (heldByFocus) return
    let keys = !!SUPPORTS.isTV
    if (!keys) {
      try { keys = /** @type {Element} */ (e.target).matches(':focus-visible') } catch {}
    }
    if (!keys) return
    heldByFocus = true
    pauseCountdown()
  }
  /** @param {FocusEvent} e */
  function releaseForFocus (e) {
    // Only a banner that was held: a mouse press that left elsewhere must not restart the countdown.
    if (!heldByFocus || /** @type {HTMLElement} */ (e.currentTarget).contains(/** @type {Node | null} */ (e.relatedTarget))) return
    // The focus going into a window opened from the banner (View Details) keeps it on this show while the window is open, so Back
    // returns to the same button instead of one the banner rebuilt behind the window (review of 4 Dec).
    let intoWindow = false
    try { intoWindow = !!/** @type {Element | null} */ (e.relatedTarget)?.closest?.('.modal, .modal-soft, [role=dialog]') } catch {}
    if (intoWindow) {
      heldForWindow = true
      return
    }
    heldByFocus = false
    resetTimer()
  }
  // Once every window is closed and the focus did not come back to the banner (a mouse closed it, or it went elsewhere), the banner
  // moves on again, so it never stays stuck on one show (review of 4 Dec).
  let heldForWindow = false
  /** @type {HTMLElement | null} */
  let heroEl = null
  $: if (heldForWindow && !Object.keys($modal || {}).length) {
    setTimeout(() => {
      if (!heldForWindow || destroyed || Object.keys(modal.value || {}).length) return
      heldForWindow = false
      if (heroEl?.contains(document.activeElement)) return
      heldByFocus = false
      resetTimer()
    })
  }

  let initialTvFocused = false
  $: if (SUPPORTS.isTV && !initialTvFocused && currentStatic && heroEl) {
    initialTvFocused = true
    tick().then(() => {
      if (destroyed || document.querySelector('.modal.show, .modal-soft.show')) return
      const active = document.activeElement
      const onIdleOrSignIn = !active || active === document.body || !!active.closest?.('.guest-notice, .signed-out-bar, .signin-banner, .phone-signin-row, .quiet-line')
      if (!onIdleOrSignIn) return
      /** @type {HTMLElement | null} */ const watch = heroEl?.querySelector('.hero-btn-primary')
      watch?.focus({ preventScroll: true })
    })
  }

  function setCurrent (media) {
    if (!media || current?.id === media?.id) return
    userInteracted = true
    current = mediaCache.value[media?.id] || media
    currentStatic = current
    resetTimer()
  }

  // OK on a side show with the remote or keyboard took that show's strip off the shelf and left nothing focused: the focus
  // goes to the new show's Watch Now. A mouse click keeps the banner as it was (review of 4 Dec).
  async function pickSpine (media, e) {
    // Enter on a PC runs this from keydown: its keypress would otherwise press the Watch Now focused below and start the show
    // the viewer only chose (review of 4 Dec). A mouse click or a tap is a click event and is left alone.
    if (e?.type === 'keydown') e.preventDefault()
    const active = document.activeElement
    let keys = false
    const gamepadMode = typeof document !== 'undefined' && document.documentElement?.classList?.contains('gamepad-nav')
    try { keys = !!heroEl?.contains(active) && (SUPPORTS.isTV || gamepadMode || active.matches(':focus-visible')) } catch {}
    setCurrent(media)
    if (!keys) return
    await tick()
    // Not when the focus already went to another control of the banner meanwhile.
    const now = document.activeElement
    if (destroyed || (now && now !== active && now !== document.body && heroEl?.contains(now))) return
    /** @type {HTMLElement | null | undefined} */ const watch = heroEl?.querySelector('.hero-btn-primary')
    watch?.focus({ preventScroll: true })
  }

  function stepSlide (delta) {
    if (!mediaList?.length) return
    const next = (currentIndex() + delta + mediaList.length) % mediaList.length
    setCurrent(mediaList[next])
  }

  function swipeMedia (deltaX) {
    if (deltaX < 0) stepSlide(1)
    else stepSlide(-1)
  }

  onDestroy(() => {
    destroyed = true
    clearTimeout(timeout)
    clearTimeout(mouseIdleTimer)
    for (const timer of preloadTimers.values()) clearTimeout(timer)
    preloadTimers.clear()
    for (const img of preloadingLogos.values()) {
      img.onload = null
      img.onerror = null
    }
    preloadingLogos.clear()
  })
</script>

<!-- svelte-ignore a11y-no-static-element-interactions -->
<div class='hero-split position-relative h-full w-full overflow-hidden grab' bind:this={heroEl} class:held={heldByFocus || heldByMouse} style='--spine-count: {spineItems.length};' use:drag={swipeMedia} on:focusin={holdForFocus} on:focusout={releaseForFocus} on:pointermove={onPointerMove} on:pointerleave={onPointerLeave}>
  <!-- Subtle ambient colour wash from the active artwork so each show sets the stage mood -->
  {#key currentStatic?.id}
    <div class='hero-amb position-absolute z--1' aria-hidden='true'>
      <SmartImage class='hero-amb-img' images={heroImages} />
    </div>
  {/key}

  <!-- Right side: undimmed 16:9 key visual (dissolving only at left & bottom edges) + clickable right-edge show spines -->
  <div class='hero-picture position-absolute'>
    {#key currentStatic?.id}
      <div class='hero-art position-absolute'>
        <SmartImage
          class={`img-cover hero-backdrop position-absolute h-full w-full ${(!(currentArt?.tmdbBackdrop || currentArt?.tvdbBackdrop || currentStatic?.bannerImage || currentStatic?.trailer?.id) && settings.value.adult === 'hentai' && settings.value.hentaiBanner) ? 'banner-rotated' : ''}`}
          images={heroImages}
        />
      </div>
    {/key}

    {#if spineItems.length}
      <div class='hero-spines' role='tablist' aria-label='Other featured shows'>
        {#each spineItems as item (item.media.id)}
          <button data-focus-tier='none'
            type='button'
            class='hero-spine'
            title={item.title}
            aria-label={`Show ${item.num}: ${item.title}`}
            use:click={(e) => pickSpine(item.media, e)}
          >
            <SmartImage class='hero-spine-img' images={item.images} />
            <span class='hero-spine-shade' aria-hidden='true' />
            <span class='hero-spine-num'>{item.num}</span>
            {#if item.isNext}
              {#key `${currentStatic?.id}-${timerNonce}`}
                <span class='hero-spine-dash' aria-hidden='true'><i /></span>
              {/key}
            {/if}
            <span class='hero-spine-name'><b>{item.title}</b></span>
          </button>
        {/each}
      </div>
    {/if}
  </div>

  <!-- Mobile bottom scrim for readability when the split collapses vertically -->
  <div class='hero-mobile-scrim' aria-hidden='true' />

  {#if !$phoneLayout}
    <img src='./icon_filled.png' class='position-absolute z-1 m-10 p-0 {SUPPORTS.isAndroid || COMMON.getPlatformInfo().platform === `darwin` ? `right-0 mr-20 d-md-none ${!SUPPORTS.isAndroid ? `d-sm-h-block` : ``}` : `left-0 ml-20 d-md-none d-sm-h-block`}' style='width: 4rem; height: 4rem' alt='ico' />
  {/if}

  <!-- Left side: calm var(--dark-color) editorial stage with logo, facts plate, genre-prefixed synopsis, and 2 plain buttons -->
  <div class='hero-stagecol cursor-default'>
    {#key currentStatic?.id}
      <div class='hero-stage-anim'>
      {#if logoDisplayState === 'logo'}
        <div class='hero-logo-slot'>
          {#if canToggleLogo}
            <button data-focus-tier='none'
              type='button'
              class='hero-logo-hit not-reactive'
              data-shiru-tip-place='top'
              aria-label={`Switch ${anilistClient.title(currentStatic)} logo to ${nextLogoLang === 'ja' ? 'Japanese' : 'English'}`}
              use:hoverTip={logoTooltip}
              use:click={toggleLogoLang}
            >
              {#key logoUrl}
                <img
                  class='hero-logo hero-logo-switchable'
                  style='height: {logoHeightRem}rem;'
                  src={displayLogoSrc}
                  alt={anilistClient.title(currentStatic)}
                  decoding='sync'
                  draggable='false'
                  referrerpolicy='no-referrer'
                  on:load={(e) => onLogoLoad(e, logoUrl)}
                  on:error={() => onLogoError(logoUrl)}
                />
              {/key}
            </button>
          {:else}
            {#key logoUrl}
              <img
                class='hero-logo cursor-default'
                data-shiru-tip-place='top'
                style='height: {logoHeightRem}rem;'
                src={displayLogoSrc}
                alt={anilistClient.title(currentStatic)}
                decoding='sync'
                draggable='false'
                referrerpolicy='no-referrer'
                use:hoverTip={!SUPPORTS.isTV ? logoTooltip : null}
                on:load={(e) => onLogoLoad(e, logoUrl)}
                on:error={() => onLogoError(logoUrl)}
              />
            {/key}
          {/if}
        </div>
      {:else if logoDisplayState === 'loading'}
        <div class='hero-logo-slot' aria-busy='true' aria-hidden='true' />
      {:else}
        <h1
          class='hero-title-fallback text-white'
          title={anilistClient.title(currentStatic)}
          data-tip-overflow
          data-shiru-tip-place='top'
        >
          {anilistClient.title(currentStatic)}
        </h1>
      {/if}

      {#if scoreNumber || heroGenres.length || currentStatic?.isAdult || $settings.cardAudio}
        <div class='hero-meta'>
          <div class='hero-facts'>
            {#if scoreNumber}
              <span class='fact fact-strong fact-score' title='Average score'>
                <Star size='1.3rem' fill='currentColor' strokeWidth='0' />{scoreNumber}
              </span>
            {/if}
            {#if currentStatic?.isAdult || heroGenres.length || $settings.cardAudio}
              <span class='hero-facts-rest'>
                {#if currentStatic?.isAdult}
                  <span class='fact'><b class='fact-tag'>18+</b></span>
                {/if}
                {#each heroGenres as genre (genre)}
                  <span class='fact'>{genre}</span>
                {/each}
                {#if $settings.cardAudio}
                  <span class='fact'><AudioLabel bind:media={currentStatic} banner={true} /></span>
                {/if}
              </span>
            {/if}
          </div>
        </div>
      {/if}

      {#if cleanDescription}
        <p class='hero-desc' class:text-spoiler={hasSpoiler && ['strict', 'hermit'].includes($settings.spoilers)}>
          {cleanDescription}
        </p>
      {/if}

      <div class='hero-actions'>
        <button data-focus-tier='cta'
          type='button'
          class='ui-btn ui-btn-primary hero-btn hero-btn-primary'
          data-dpad-entry
          use:click={() => playMedia(currentStatic)}
        >
          <Play size='1.75rem' fill='currentColor' />
          <span>{actionLabel}</span>
        </button>
        <button data-focus-tier='pill'
          type='button'
          class='ui-btn ui-btn-quiet hero-btn hero-btn-secondary'
          use:click={() => modal.open(modal.ANIME_DETAILS, current)}
        >
          <span>View Details</span>
        </button>
      </div>
      </div>
    {/key}

    {#if mediaList.length > 1}
      <div class='hero-mobile-dashes'>
        {#each mediaList as media, i}
          {@const active = i === activeIndex}
          <button data-focus-tier='none'
            type='button'
            class='mobile-dash'
            class:on={active}
            aria-label={`Show ${i + 1}`}
            use:click={() => setCurrent(media)}
          >
            {#if active}
              {#key `${currentStatic?.id}-${timerNonce}`}
                <i />
              {/key}
            {/if}
          </button>
        {/each}
      </div>
    {/if}
  </div>
</div>

<style>
  .hero-split {
    background: var(--dark-color);
    --spine-w: 4.8rem;
    --spine-gap: 0.4rem;
    --spines-total: calc(var(--spine-count, 0) * var(--spine-w) + max(0, var(--spine-count, 0) - 1) * var(--spine-gap));
  }

  /* Faint ambient wash from the active artwork */
  .hero-amb {
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    overflow: hidden;
    pointer-events: none;
    -webkit-mask-image: linear-gradient(180deg, #000 0%, #000 34%, rgba(0, 0, 0, 0.45) 68%, transparent 100%);
    mask-image: linear-gradient(180deg, #000 0%, #000 34%, rgba(0, 0, 0, 0.45) 68%, transparent 100%);
    animation: heroFadeIn 0.65s ease;
  }
  .hero-amb :global(.hero-amb-img) {
    position: absolute;
    left: -12%;
    top: -22%;
    width: 124%;
    height: 144%;
    object-fit: cover;
    filter: blur(72px) saturate(1.15);
    opacity: 0.2;
  }
  /* Android TV & Phone WebView: skip expensive full-bleed 72px Gaussian blur filter over hero artwork. */
  :global(:root.tv) .hero-amb :global(.hero-amb-img),
  :global(:root.phone) .hero-amb :global(.hero-amb-img) {
    filter: none;
    opacity: 0.08;
  }

  /* Right side: undimmed 16:9 key visual + right-edge spines */
  .hero-picture {
    top: 0;
    right: 0;
    bottom: 0;
    left: clamp(44rem, 36.5vw, 60rem);
    -webkit-mask-image: linear-gradient(0deg, transparent 0, rgba(0, 0, 0, 0.2) 2.2rem, rgba(0, 0, 0, 0.62) 5.8rem, rgba(0, 0, 0, 0.9) 9.6rem, #000 13.2rem);
    mask-image: linear-gradient(0deg, transparent 0, rgba(0, 0, 0, 0.2) 2.2rem, rgba(0, 0, 0, 0.62) 5.8rem, rgba(0, 0, 0, 0.9) 9.6rem, #000 13.2rem);
  }
  .hero-art {
    top: 0;
    bottom: 0;
    left: 0;
    right: calc(var(--spines-total) + 0.4rem);
    -webkit-mask-image: linear-gradient(90deg, transparent 0, rgba(0, 0, 0, 0.1) 3rem, rgba(0, 0, 0, 0.42) 7.4rem, rgba(0, 0, 0, 0.8) 12.2rem, #000 17.2rem);
    mask-image: linear-gradient(90deg, transparent 0, rgba(0, 0, 0, 0.1) 3rem, rgba(0, 0, 0, 0.42) 7.4rem, rgba(0, 0, 0, 0.8) 12.2rem, #000 17.2rem);
    animation: heroFadeIn 0.55s ease;
  }
  .hero-art :global(.hero-backdrop) {
    object-position: center 24%;
  }
  @media (min-width: 1441px) {
    .hero-art :global(.hero-backdrop) {
      object-position: center 20%;
    }
  }

  /* Right-edge featured show spines */
  .hero-spines {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    width: var(--spines-total);
    display: flex;
    gap: var(--spine-gap);
    z-index: 4;
  }
  .hero-spine {
    position: relative;
    flex: 1 1 0;
    min-width: 0;
    height: 100%;
    padding: 0;
    border: 0;
    background: var(--dark-color-light);
    overflow: hidden;
    cursor: pointer;
    color: hsl(var(--white-color-hsl));
    scale: 1 !important;
    transform: none !important;
    animation: heroFadeIn 0.45s ease both;
  }
  .hero-spine :global(.hero-spine-img) {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: center 22%;
    transition: transform 0.4s ease;
  }
  .hero-spine-shade {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    background: var(--dark-color);
    opacity: 0.56;
    transition: opacity 0.2s ease;
  }
  /* A side show reached with the remote or the keyboard lightens like one under the mouse (review of 4 Dec). */
  @media (hover: hover) {
    .hero-spine:hover .hero-spine-shade {
      opacity: 0.14;
    }
  }
  .hero-spine:focus-visible .hero-spine-shade {
    opacity: 0.14;
  }
  /* Its picture covers the button's own focus ring, so the ring is drawn again above the picture (review of 4 Dec). */
  :global(:root:not(.tv):not(.gamepad-nav)) .hero-spine:focus-visible::after {
    content: '';
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 3;
    border-radius: inherit;
    pointer-events: none;
    box-shadow: inset 0 0 0 0.4rem var(--white-color);
  }
  .hero-spine:hover :global(.hero-spine-img) {
    transform: scale(1.04);
  }
  /* Native Android TV & desktop gamepad hero side-spine focus: vivid artwork lift + solid white top number pill (zero boxy frame, zero text inversion). */
  :global(:root.tv) .hero-spine :global(.hero-spine-img),
  :global(:root.gamepad-nav) .hero-spine :global(.hero-spine-img) {
    transition: transform var(--tv-out, 120ms) var(--tv-ease-out, cubic-bezier(0.4, 0, 1, 1));
  }
  :global(:root.tv) .hero-spine .hero-spine-num,
  :global(:root.gamepad-nav) .hero-spine .hero-spine-num {
    left: 0.55rem;
    right: 0.55rem;
    padding: 0.3rem 0;
    border-radius: var(--base-border-radius, 0.4rem);
    transition: background-color 120ms ease, color 120ms ease;
  }
  :global(:root.tv) .hero-spine .hero-spine-name,
  :global(:root.gamepad-nav) .hero-spine .hero-spine-name {
    color: var(--tv-dim-text, hsla(var(--white-color-hsl), 0.68));
    transition: color 120ms ease;
  }
  :global(:root.tv) .hero-spine::after,
  :global(:root.gamepad-nav) .hero-spine::after {
    display: none !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .hero-spine:focus,
  :global(:root.gamepad-nav) .hero-spine:focus {
    outline: none !important;
    background-color: transparent !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .hero-spine:focus .hero-spine-shade,
  :global(:root.gamepad-nav) .hero-spine:focus .hero-spine-shade {
    opacity: 0.42 !important;
  }
  :global(:root.tv) .hero-spine:focus :global(.hero-spine-img),
  :global(:root.gamepad-nav) .hero-spine:focus :global(.hero-spine-img) {
    transition: transform var(--tv-in, 180ms) var(--tv-ease, cubic-bezier(0.22, 1, 0.36, 1));
    transform: scale(1.07);
  }
  :global(:root.tv) .hero-spine:focus .hero-spine-num,
  :global(:root.gamepad-nav) .hero-spine:focus .hero-spine-num {
    background: var(--tv-surface-focus);
    color: var(--tv-ink-focus);
    text-shadow: none;
  }
  :global(:root.tv) .hero-spine:focus .hero-spine-name,
  :global(:root.gamepad-nav) .hero-spine:focus .hero-spine-name {
    color: var(--ink-strong);
    text-shadow: 0 2px 10px hsla(var(--black-color-hsl), 0.95), 0 0 4px hsla(var(--black-color-hsl), 0.85);
  }
  .hero-spine-num {
    position: absolute;
    top: 4.2rem;
    left: 0;
    right: 0;
    text-align: center;
    font-size: 1.45rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    font-variant-numeric: tabular-nums;
    text-shadow: 0 0.1rem 0.6rem hsla(var(--black-color-hsl), 0.8);
  }
  .hero-spine-dash {
    position: absolute;
    top: 6.8rem;
    left: 1rem;
    right: 1rem;
    height: 0.3rem;
    border-radius: 0.3rem;
    background: hsla(var(--white-color-hsl), 0.28);
    overflow: hidden;
  }
  .hero-spine-dash i {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    background: hsl(var(--white-color-hsl));
    transform-origin: left;
    animation: spineFill 15s linear both;
  }
  .hero-spine-name {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 10.6rem;
    top: 8.8rem;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    overflow: hidden;
    font-size: 1.15rem;
    font-weight: 700;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    color: hsla(var(--white-color-hsl), 0.9);
    text-shadow: 0 0.1rem 0.6rem hsla(var(--black-color-hsl), 0.85);
  }
  .hero-spine-name b {
    font-weight: inherit;
    writing-mode: vertical-rl;
    transform: rotate(180deg);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-height: 100%;
  }

  /* Left stage column */
  .hero-stagecol {
    position: absolute;
    top: calc(var(--titlebar-clearance, 4.2rem) + 0.8rem);
    left: calc(var(--sidebar-minimised) + 2rem);
    bottom: 3.6rem;
    width: min(50rem, 42vw);
    z-index: 5;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    align-items: flex-start;
  }
  .hero-stage-anim {
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    align-items: flex-start;
    flex: 1 1 0;
    min-height: 0;
    width: 100%;
    animation: heroRise 0.42s cubic-bezier(0.22, 1, 0.36, 1) both;
  }

  .hero-logo-slot {
    flex: 1 1 0;
    min-height: 0;
    width: 100%;
    max-width: 47.6rem;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-end;
    margin-bottom: 2.4rem;
  }
  .hero-logo-hit {
    flex: 0 1 auto;
    min-height: 0;
    max-width: 100%;
    max-height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-end;
    padding: 0;
    border: 0;
    background: transparent;
    overflow: visible;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
  }
  .hero-logo {
    display: block;
    flex: 0 1 auto;
    min-height: 0;
    max-height: min(20.4rem, 100%);
    max-width: 100%;
    width: auto;
    object-fit: contain;
    object-position: center bottom;
    filter: drop-shadow(0 0.4rem 1.4rem hsla(var(--black-color-hsl), 0.55));
    animation: heroFadeIn 0.25s ease both;
  }
  .hero-logo-switchable {
    transform: translateZ(0) scale(1);
    transform-origin: center center;
    backface-visibility: hidden;
    will-change: transform;
    transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1);
  }
  @media (hover: hover) and (pointer: fine) {
    .hero-logo-hit:hover .hero-logo-switchable {
      transform: translateZ(0) scale(1.025);
    }
  }
  .hero-logo-hit:active .hero-logo-switchable {
    transform: translateZ(0) scale(0.99);
    transition-duration: 0.1s;
  }
  .hero-title-fallback {
    flex-shrink: 0;
    margin: 0 0 2.2rem;
    font-size: clamp(3rem, 3.2vw, 4.6rem);
    font-weight: 700;
    line-height: 1.06;
    max-width: 100%;
    overflow: hidden;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
  }

  /* Byline metadata: single-baseline fact row + quiet uppercase kicker (genres) */
  .hero-meta {
    flex-shrink: 0;
    width: 100%;
    max-width: 47.6rem;
    margin-bottom: 1.4rem;
  }
  /* Every item carries its separator in its own left padding; the row is pulled
     left by that padding and clipped, so the first item of each wrapped line
     never shows a separator. */
  .hero-facts,
  .hero-kicker {
    --sep: 2.2rem;
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    margin-left: calc(-1 * var(--sep));
    clip-path: inset(0 0 0 var(--sep));
  }
  .hero-facts-rest {
    display: contents;
  }
  .fact {
    position: relative;
    padding-left: var(--sep);
    white-space: nowrap;
  }
  .fact::before {
    content: '';
    position: absolute;
    left: calc(var(--sep) / 2 - 0.15rem);
    top: 50%;
    width: 0.3rem;
    height: 0.3rem;
    margin-top: -0.15rem;
    border-radius: 50%;
    background: hsla(var(--white-color-hsl), 0.28);
  }
  .hero-facts {
    font-size: 1.55rem;
    line-height: 2.6rem;
    font-weight: 600;
    color: hsla(var(--white-color-hsl), 0.66);
  }
  .fact-strong {
    color: hsl(var(--white-color-hsl));
    font-weight: 700;
  }
  .fact-score {
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .fact-score :global(svg) {
    margin-right: 0.5rem;
    vertical-align: -0.08em;
    color: hsla(var(--white-color-hsl), 0.5);
  }
  .fact-tag {
    display: inline-block;
    padding: 0.25rem 0.5rem;
    border-radius: var(--base-border-radius, 0.4rem);
    font-size: 1.05rem;
    font-weight: 700;
    line-height: 1;
    vertical-align: 0.15em;
    background: hsla(var(--white-color-hsl), 0.12);
    color: hsla(var(--white-color-hsl), 0.9);
  }
  .fact-live {
    position: relative;
    padding-left: 1.3rem;
  }
  .fact-live::before {
    content: '';
    position: absolute;
    left: 0;
    top: 50%;
    width: 0.7rem;
    height: 0.7rem;
    margin-top: -0.35rem;
    border-radius: 50%;
    background: var(--completed-color);
  }
  .hero-kicker {
    font-size: 1.15rem;
    line-height: 1.8rem;
    font-weight: 600;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: hsla(var(--white-color-hsl), 0.5);
  }

  /* Synopsis */
  .hero-desc {
    flex-shrink: 0;
    margin: 0 0 2.4rem;
    max-width: 47.6rem;
    font-size: 1.5rem;
    line-height: 1.58;
    font-weight: 500;
    color: hsla(var(--white-color-hsl), 0.68);
    display: -webkit-box;
    -webkit-line-clamp: 4;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  /* Two plain actions, nothing else */
  .hero-actions {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 1.3rem;
  }
  .hero-btn {
    --ui-btn-height: 6rem;
    --ui-btn-px: 3rem;
    --ui-btn-gap: 1.2rem;
    --ui-btn-font-size: 1.85rem;
    letter-spacing: 0.005em;
  }
  .hero-btn-primary {
    --ui-btn-min-width: 22.8rem;
  }
  .hero-btn-secondary {
    --ui-btn-min-width: 19.2rem;
  }

  .hero-btn:focus:not(:focus-visible),
  .hero-spine:focus:not(:focus-visible),
  .hero-logo-hit:focus:not(:focus-visible),
  .mobile-dash:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none;
  }
  :global(:root.tv) .hero-logo-hit,
  :global(:root.gamepad-nav) .hero-logo-hit {
    border-radius: var(--base-border-radius, 0.4rem);
    padding: 0.4rem 0.9rem;
    margin: -0.4rem -0.9rem;
    transition: transform var(--tv-out, 120ms) var(--tv-ease-out, ease), background-color 120ms ease;
  }
  :global(:root.tv) .hero-logo-hit:focus,
  :global(:root.gamepad-nav) .hero-logo-hit:focus {
    outline: none !important;
    background: hsla(var(--white-color-hsl), 0.16) !important;
    box-shadow: none !important;
    transition: transform var(--tv-in, 180ms) var(--tv-ease, cubic-bezier(0.22, 1, 0.36, 1)), background-color 120ms ease;
    transform: scale(1.04) !important;
  }

  .hero-mobile-scrim,
  .hero-mobile-dashes {
    display: none;
  }

  /* Medium desktop widths: tighten spine width and fact typography slightly */
  @media (max-width: 1360px) {
    .hero-split {
      --spine-w: 4.2rem;
    }
    .hero-facts {
      font-size: 1.45rem;
      line-height: 2.4rem;
    }
    .hero-btn {
      --ui-btn-height: 5.4rem;
      --ui-btn-px: 2.4rem;
      --ui-btn-font-size: 1.7rem;
    }
    .hero-btn-primary {
      --ui-btn-min-width: 20rem;
    }
    .hero-btn-secondary {
      --ui-btn-min-width: 17rem;
    }
  }
  @media (max-width: 1080px) {
    .hero-split {
      --spine-w: 3.6rem;
    }
    .hero-picture {
      left: 38vw;
    }
    .hero-stagecol {
      left: calc(var(--sidebar-minimised) + 2.4rem);
      width: min(44rem, 48vw);
    }
    .hero-spine-name {
      font-size: 1rem;
      letter-spacing: 0.12em;
    }
  }
  /* At 0.64vw (156rem wide), 1080p Android TVs (960px CSS width) use the full desktop hero proportions. */
  :global(:root.tv) .hero-split {
    --spine-w: 4.8rem;
  }
  :global(:root.tv) .hero-picture {
    left: clamp(44rem, 36.5vw, 60rem);
  }
  :global(:root.tv) .hero-stagecol {
    left: calc(var(--sidebar-minimised) + 4.4rem);
    width: min(50rem, 44vw);
  }
  :global(:root.tv) .hero-spine-name {
    font-size: 1.15rem;
    letter-spacing: 0.16em;
  }

  /* Mobile / narrow viewports: full-bleed background + stacked bottom editorial block + dashes */
  @media (max-width: 768px) {
    .hero-picture {
      left: 0;
      -webkit-mask-image: none;
      mask-image: none;
    }
    .hero-art {
      right: 0;
      -webkit-mask-image: none;
      mask-image: none;
    }
    .hero-spines {
      display: none;
    }
    .hero-mobile-scrim {
      display: block;
      position: absolute;
      top: 0;
      right: 0;
      bottom: 0;
      left: 0;
      z-index: 2;
      pointer-events: none;
      background: linear-gradient(
        0deg,
        var(--dark-color) 0%,
        hsla(var(--dark-color-hsl), 0.92) 34%,
        hsla(var(--dark-color-hsl), 0.56) 62%,
        hsla(var(--dark-color-hsl), 0.2) 100%
      );
    }
    .hero-stagecol {
      top: 6rem;
      left: 1.8rem;
      right: 1.8rem;
      bottom: 1.8rem;
      width: auto;
    }
    .hero-logo-slot {
      max-width: 100%;
      margin-bottom: 1.4rem;
    }
    .hero-logo {
      max-height: min(11.6rem, 100%);
    }
    .hero-meta {
      max-width: 100%;
      margin-bottom: 1rem;
    }
    .hero-facts {
      --sep: 1.8rem;
      font-size: 1.35rem;
      line-height: 2.2rem;
      max-height: 4.4rem;
      overflow: hidden;
    }
    .hero-kicker {
      --sep: 1.8rem;
      font-size: 1.05rem;
      max-height: 1.8rem;
      overflow: hidden;
    }
    .hero-desc {
      margin-bottom: 1.4rem;
      font-size: 1.35rem;
      -webkit-line-clamp: 3;
    }
    .hero-actions {
      width: 100%;
      gap: 1rem;
    }
    .hero-btn {
      flex: 1 1 0;
      --ui-btn-min-width: 0;
      --ui-btn-height: 4.8rem;
      --ui-btn-px: 1.4rem;
      --ui-btn-font-size: 1.5rem;
    }
    .hero-mobile-dashes {
      flex-shrink: 0;
      display: flex;
      gap: 0.6rem;
      width: 100%;
      margin-top: 1.2rem;
    }
    /* The thin bar is drawn inside a taller button: a finger can hit it (a bare 0.3rem bar was 3 pixels tall on a phone). */
    .mobile-dash {
      position: relative;
      flex: 1;
      height: 2.4rem;
      margin: -1.05rem 0;
      padding: 0;
      border: 0;
      background: transparent;
      cursor: pointer;
    }
    .mobile-dash::before,
    .mobile-dash.on i {
      position: absolute;
      left: 0;
      right: 0;
      top: 1.05rem;
      height: 0.3rem;
      border-radius: 0.2rem;
    }
    .mobile-dash::before {
      content: '';
      background: hsla(var(--white-color-hsl), 0.22);
    }
    .mobile-dash.on i {
      background: hsl(var(--white-color-hsl));
      transform-origin: left;
      animation: spineFill 15s linear both;
    }
  }
  /* On a touch screen the slide bars take a finger-sized press (a touch button's 4.2rem) while the bar drawn stays the same: the
     press area starts right under the buttons and reaches down. On a phone the bars sit 0.9rem higher, so that press area is
     not cut off at the bottom of the banner (review of 4 Dec). */
  @media (max-width: 768px) and (pointer: coarse) {
    .mobile-dash {
      height: var(--button-height, 4.2rem);
      margin: -1.2rem 0 calc(1.5rem - var(--button-height, 4.2rem));
    }
    .mobile-dash::before,
    .mobile-dash.on i {
      top: 1.2rem;
    }
    .hero-mobile-dashes {
      margin-bottom: calc(var(--button-height, 4.2rem) - 3.3rem);
    }
    /* On a phone the genre line may take a second line, breaking only between genres: each genre carries its "/" in its own
       left padding, and the first genre of each line has it clipped off like the facts row above (review of 4 Dec). */
    .hero-kicker {
      max-height: 4rem;
    }
    .hero-genre {
      position: relative;
      padding-left: var(--sep);
    }
  }

  /* The genre line and the side show names read on a phone and from the sofa: they were 9-10 pixels (review of 4 Dec). */
  @media (pointer: coarse) {
    .hero-kicker {
      font-size: 1.3rem;
      line-height: 2rem;
    }
    /* The side show names on a touch tablet or a sideways phone: 1.2rem was 10 pixels (review of 4 Dec). */
    .hero-spine-name {
      font-size: 1.3rem;
    }
    /* The side shows take a finger-sized press on a sideways phone or a tablet: they were 31 pixels wide (review of 4 Dec). */
    .hero-split {
      --spine-w: 5.6rem;
    }
  }
  :global(:root.tv) .hero-kicker {
    font-size: 1.35rem;
    line-height: 2rem;
  }
  :global(:root.tv) .hero-spine-name {
    font-size: 1.35rem;
  }
  @media (hover: none) and (pointer: none) {
    .hero-kicker {
      font-size: 1.35rem;
      line-height: 2rem;
    }
    .hero-spine-name {
      font-size: 1.35rem;
    }
  }

  /* Held for the focus: the bars that count down to the next show stop too. */
  .held .hero-spine-dash i,
  .held .mobile-dash.on i {
    animation-play-state: paused;
  }
  @keyframes spineFill {
    from {
      transform: scaleX(0);
    }
    to {
      transform: scaleX(1);
    }
  }
  @keyframes heroRise {
    from {
      opacity: 0;
      transform: translateY(0.8rem);
    }
    to {
      opacity: 1;
      transform: none;
    }
  }
  @keyframes heroFadeIn {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  /* A phone's portrait hero (aligned with lycoris-cafe-v2): dedicated top meta bar above unobstructed 16:9 artwork,
     smooth fade behind the title, readable 2-line description, 44px CTA buttons, and generous dash hit areas. */
  :global(:root.phone) .hero-picture {
    top: calc(var(--safe-area-top, 0px) + 34px) !important;
    left: 0 !important;
    right: 0 !important;
    bottom: auto !important;
    height: 216px !important;
    -webkit-mask-image: none;
    mask-image: none;
  }
  :global(:root.phone) .hero-art {
    right: 0;
    -webkit-mask-image: none;
    mask-image: none;
  }
  :global(:root.phone) .hero-spines {
    display: none !important;
  }
  :global(:root.phone) .hero-mobile-scrim {
    display: block !important;
    position: absolute;
    top: var(--safe-area-top, 0px);
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 2;
    pointer-events: none;
    background: linear-gradient(
      180deg,
      hsla(var(--dark-color-hsl), 0) 0,
      hsla(var(--dark-color-hsl), 0) 142px,
      hsla(var(--dark-color-hsl), 0.56) 194px,
      var(--dark-color) 242px,
      var(--dark-color) 100%
    ) !important;
  }
  :global(:root.phone) .hero-art :global(.hero-backdrop) {
    object-position: center 20%;
  }
  :global(:root.phone) .hero-stagecol {
    top: 0 !important;
    left: var(--phone-gutter, 14px) !important;
    right: var(--phone-gutter, 14px) !important;
    bottom: 8px !important;
    width: auto !important;
    padding-top: var(--safe-area-top, 0px);
    align-items: stretch !important;
    justify-content: flex-end;
  }
  :global(:root.phone) .hero-stage-anim {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: 34px 1fr auto auto auto;
    align-items: end;
    justify-items: start;
    animation: heroFadeIn 0.3s ease both;
  }
  :global(:root.phone) .hero-logo-slot {
    display: none;
  }
  :global(:root.phone) .hero-title-fallback {
    grid-row: 3;
    grid-column: 1;
    width: 100%;
    font-size: 19px !important;
    font-weight: 800 !important;
    line-height: 1.2 !important;
    text-align: left;
    margin: 0 0 6px !important;
    color: var(--ink-strong);
    text-shadow: 0 2px 10px hsla(var(--black-color-hsl), 0.72);
  }
  :global(:root.phone) .hero-meta {
    grid-row: 1;
    grid-column: 1;
    align-self: center;
    width: 100%;
    max-width: 100%;
    margin: 0 !important;
    display: block;
  }
  :global(:root.phone) .hero-facts {
    --sep: 14px;
    display: flex;
    flex-wrap: nowrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    width: 100%;
    margin-left: 0 !important;
    clip-path: none !important;
    font-size: 12.5px !important;
    line-height: 20px !important;
    max-height: 20px;
    overflow: hidden;
    color: hsla(var(--white-color-hsl), 0.72);
  }
  :global(:root.phone) .fact-score {
    flex: none;
    padding-left: 0 !important;
  }
  :global(:root.phone) .fact-score::before {
    display: none !important;
  }
  :global(:root.phone) .fact-score :global(svg) {
    width: 12px;
    height: 12px;
    margin-right: 4px;
    color: hsla(var(--white-color-hsl), 0.62);
  }
  :global(:root.phone) .hero-facts-rest {
    display: flex;
    flex: 1 1 auto;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    min-width: 0;
    max-height: 20px;
    overflow: hidden;
  }
  :global(:root.phone) .hero-facts-rest:first-child {
    justify-content: flex-start;
  }
  :global(:root.phone) .hero-facts-rest > .fact:first-child {
    padding-left: 0 !important;
  }
  :global(:root.phone) .hero-facts-rest > .fact:first-child::before {
    display: none !important;
  }
  :global(:root.phone) .hero-desc {
    grid-row: 4;
    grid-column: 1;
    width: 100%;
    max-width: 100%;
    display: -webkit-box !important;
    -webkit-line-clamp: 2 !important;
    line-clamp: 2 !important;
    text-align: left;
    margin: 0 0 12px !important;
    font-size: 12.5px !important;
    line-height: 1.42 !important;
    color: hsla(var(--white-color-hsl), 0.72);
  }
  :global(:root.phone) .hero-actions {
    grid-row: 5;
    grid-column: 1;
    position: relative;
    z-index: 1;
    width: 100%;
    flex-wrap: nowrap;
    gap: 8px !important;
  }
  :global(:root.phone) .hero-btn {
    flex: 1 1 0 !important;
    min-width: 0;
    --ui-btn-min-width: 0;
    --ui-btn-height: 44px;
    --ui-btn-px: 14px;
    --ui-btn-gap: 8px;
    --ui-btn-font-size: 14px;
    --ui-btn-font-weight: 700;
  }
  :global(:root.phone) .hero-btn-primary {
    flex: 1.35 1 0 !important;
  }
  :global(:root.phone) .hero-btn-secondary {
    flex: 1 1 0 !important;
  }
  :global(:root.phone) .hero-btn :global(svg) {
    width: 15px !important;
    height: 15px !important;
  }
  :global(:root.phone) .hero-mobile-dashes {
    flex-shrink: 0;
    display: flex !important;
    width: 100%;
    margin-top: 8px !important;
    margin-bottom: 0 !important;
    gap: 5px !important;
  }
  :global(:root.phone) .mobile-dash {
    position: relative;
    flex: 1;
    height: 14px !important;
    margin: 0 !important;
    padding: 0;
    border: 0;
    background: transparent;
    cursor: pointer;
  }
  :global(:root.phone) .mobile-dash::after {
    content: '';
    position: absolute;
    top: -22px;
    right: 0;
    bottom: -8px;
    left: 0;
  }
  :global(:root.phone) .mobile-dash::before,
  :global(:root.phone) .mobile-dash.on i {
    position: absolute;
    left: 0;
    right: 0;
    top: 5px !important;
    height: 2.5px !important;
    border-radius: 0.2rem;
  }
  :global(:root.phone) .mobile-dash::before {
    content: '';
    background: hsla(var(--white-color-hsl), 0.22);
  }
  :global(:root.phone) .mobile-dash.on i {
    background: hsl(var(--white-color-hsl));
    transform-origin: left;
    animation: spineFill 15s linear both;
  }
  @media (max-width: 359px) {
    :global(:root.phone) .hero-btn {
      --ui-btn-px: 10px;
      --ui-btn-gap: 6px;
      --ui-btn-font-size: 13px;
    }
  }
  @media (max-height: 500px) and (orientation: landscape) {
    :global(:root.phone) .hero-picture {
      top: 0 !important;
      bottom: 0 !important;
      left: 26% !important;
      right: 0 !important;
      height: 100% !important;
    }
    :global(:root.phone) .hero-art :global(.hero-backdrop) {
      object-position: center 22%;
    }
    :global(:root.phone) .hero-mobile-scrim {
      top: 0;
      background:
        linear-gradient(
          90deg,
          var(--dark-color) 0%,
          var(--dark-color) 28%,
          hsla(var(--dark-color-hsl), 0.78) 46%,
          hsla(var(--dark-color-hsl), 0.24) 68%,
          hsla(var(--dark-color-hsl), 0) 86%
        ),
        linear-gradient(
          0deg,
          var(--dark-color) 0%,
          hsla(var(--dark-color-hsl), 0.65) 18%,
          hsla(var(--dark-color-hsl), 0) 44%
        ) !important;
    }
    :global(:root.phone) .hero-stagecol {
      top: max(10px, var(--safe-area-top, 0px)) !important;
      left: max(18px, var(--safe-area-left, 0px)) !important;
      right: max(18px, var(--safe-area-right, 0px)) !important;
      bottom: 12px !important;
      padding-top: 0;
      align-items: flex-start !important;
      justify-content: flex-end !important;
    }
    :global(:root.phone) .hero-stage-anim {
      display: flex;
      flex-direction: column;
      justify-content: flex-end;
      align-items: flex-start;
      animation: heroRise 0.42s cubic-bezier(0.22, 1, 0.36, 1) both;
    }
    :global(:root.phone) .hero-title-fallback {
      width: auto;
      max-width: min(460px, 58%) !important;
      font-size: 20px !important;
      line-height: 1.18 !important;
      margin: 0 0 4px !important;
    }
    :global(:root.phone) .hero-meta {
      grid-row: auto;
      grid-column: auto;
      align-self: flex-start;
      width: auto;
      max-width: min(460px, 58%) !important;
      margin: 0 0 5px !important;
    }
    :global(:root.phone) .hero-facts {
      flex-wrap: wrap;
      justify-content: flex-start;
      gap: 0;
      width: auto;
      max-height: 36px;
      line-height: 18px !important;
      color: hsla(var(--white-color-hsl), 0.82);
    }
    :global(:root.phone) .hero-facts-rest {
      display: contents;
    }
    :global(:root.phone) .hero-facts-rest > .fact:first-child {
      padding-left: var(--sep) !important;
    }
    :global(:root.phone) .hero-facts-rest > .fact:first-child::before {
      display: block !important;
    }
    :global(:root.phone) .hero-facts-rest:first-child > .fact:first-child {
      padding-left: 0 !important;
    }
    :global(:root.phone) .hero-facts-rest:first-child > .fact:first-child::before {
      display: none !important;
    }
    :global(:root.phone) .hero-desc {
      display: -webkit-box !important;
      max-width: min(440px, 56%) !important;
      -webkit-line-clamp: 2 !important;
      line-clamp: 2 !important;
      margin-bottom: 10px !important;
      font-size: 12px !important;
      line-height: 1.4 !important;
    }
    :global(:root.phone) .hero-actions {
      width: auto !important;
      max-width: none !important;
      gap: 8px !important;
    }
    :global(:root.phone) .hero-btn,
    :global(:root.phone) .hero-btn-primary,
    :global(:root.phone) .hero-btn-secondary {
      flex: 0 0 auto !important;
      --ui-btn-px: 18px;
      --ui-btn-height: var(--phone-touch-min, 36px);
    }
    :global(:root.phone) .hero-mobile-dashes {
      position: absolute;
      right: 0;
      bottom: 4px;
      width: 148px !important;
      margin-top: 0 !important;
      gap: 5px !important;
    }
  }
  :global(:root.tv) .hero-amb,
  :global(:root.tv) .hero-art,
  :global(:root.tv) .hero-spine,
  :global(:root.tv) .hero-stage-anim,
  :global(:root.tv) .hero-logo {
    animation: none !important;
  }
  /* Android TV WebView / Mali GPU compositor bug: CSS mask-image on sibling artwork layers
     and clip-path: inset() on .hero-facts corrupt the paint matrix of .hero-stagecol text
     and buttons (squishing facts horizontally and description/CTAs to ~50% height).
     Use plain linear-gradient overlays and first-child separator removal on TV instead. */
  :global(:root.tv) .hero-amb {
    display: none;
  }
  :global(:root.tv) .hero-picture,
  :global(:root.tv) .hero-art {
    -webkit-mask-image: none;
    mask-image: none;
  }
  :global(:root.tv) .hero-art::after {
    content: '';
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    pointer-events: none;
    z-index: 1;
    background:
      linear-gradient(
        90deg,
        var(--dark-color) 0,
        hsla(var(--dark-color-hsl), 0.9) 3rem,
        hsla(var(--dark-color-hsl), 0.58) 7.4rem,
        hsla(var(--dark-color-hsl), 0.2) 12.2rem,
        transparent 17.2rem
      ),
      linear-gradient(
        0deg,
        var(--dark-color) 0,
        hsla(var(--dark-color-hsl), 0.8) 2.2rem,
        hsla(var(--dark-color-hsl), 0.38) 5.8rem,
        hsla(var(--dark-color-hsl), 0.1) 9.6rem,
        transparent 13.2rem
      );
  }
  :global(:root.tv) .hero-spines::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 13.2rem;
    pointer-events: none;
    z-index: 5;
    background: linear-gradient(
      0deg,
      var(--dark-color) 0,
      hsla(var(--dark-color-hsl), 0.8) 2.2rem,
      hsla(var(--dark-color-hsl), 0.38) 5.8rem,
      hsla(var(--dark-color-hsl), 0.1) 9.6rem,
      transparent 13.2rem
    );
  }
  :global(:root.tv) .hero-facts,
  :global(:root.tv) .hero-kicker {
    margin-left: 0;
    clip-path: none;
  }
  :global(:root.tv) .hero-facts > .fact:first-child,
  :global(:root.tv) .hero-facts > .hero-facts-rest:first-child > .fact:first-child {
    padding-left: 0;
  }
  :global(:root.tv) .hero-facts > .fact:first-child::before,
  :global(:root.tv) .hero-facts > .hero-facts-rest:first-child > .fact:first-child::before {
    display: none;
  }
  @media (prefers-reduced-motion: reduce) {
    .hero-amb,
    .hero-art,
    .hero-spine,
    .hero-stage-anim,
    .hero-logo {
      animation: none !important;
    }
  }
</style>
