<script context='module'>
  import { writable } from 'simple-store-svelte'
  const activePopover = writable(null)
</script>
<script>
  import { Check, Pause, RotateCw, Star, X } from 'lucide-svelte'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import Helper from '@/modules/providers/helper.js'
  import { innerControl } from '@/modules/lib/tipPress.js'
  import { statusColorMap } from '@/modules/anime/anime.js'
  import { followingActivityDate, followingAvatarVisual, formatFollowingActivityMeta } from '@/modules/anime/following.js'
  import { onDestroy } from 'svelte'
  import { since, capitalize, fadeIn, fadeOut, clampToViewport } from '@/modules/util.js'
  import { click, hover, focus } from '@/modules/lib/click.js'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import { getAvatar } from '@/modules/util.js'
  import { COMMON } from '@/modules/bridge.js'
  import { cutText } from '@/modules/lib/cutText.js'

  export let user = {}
  export let style = ''
  /** Render status progress ring + compact episode/completion badge on the avatar (used in the hero strip). */
  export let showStatus = false
  /** Known total episode count for progress arc calculation and popover copy. */
  export let totalEpisodes = null

  $: avatar = user.avatar?.large || user.avatar?.medium
  // Key activePopover per component instance so the same user in the hero strip and Following rows never opens two cards at once.
  const instance = Symbol('user-popover')
  let rootEl = null
  let hideTimeout

  function canHoverPointer () {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(hover: hover) and (pointer: fine)').matches
  }

  function initials(name) {
    const parts = name.split(/\s+/).filter(Boolean)
    return ((parts[0] ? parts[0][0] : '') + (parts[1] ? parts[1][0] : '')).toUpperCase()
  }

  function handleHover(state) {
    if (!canHoverPointer()) return
    if (state) {
      if (hideTimeout) {
        clearTimeout(hideTimeout)
        hideTimeout = null
      }
      activePopover.set(instance)
    } else {
      hideTimeout = setTimeout(() => {
        if ($activePopover === instance) activePopover.set(null)
        hideTimeout = null
      }, 100)
      hideTimeout.unref?.()
    }
  }

  function togglePopover (event) {
    event?.stopPropagation?.()
    if (hideTimeout) {
      clearTimeout(hideTimeout)
      hideTimeout = null
    }
    if ($activePopover === instance) {
      activePopover.set(null)
      try {
        // Closed with a key, the keyboard stays on the face.
        if (event?.type !== 'keydown' && rootEl?.contains(document.activeElement)) {
          /** @type {HTMLElement} */ (document.activeElement).blur()
        }
      } catch {}
    } else {
      activePopover.set(instance)
    }
  }

  function onWindowClick (event) {
    if ($activePopover !== instance) return
    if (rootEl && event?.target instanceof Node && rootEl.contains(event.target)) return
    activePopover.set(null)
  }

  function onRootKeydown (event) {
    if (innerControl(event.currentTarget, event.target)) return // a button in the card takes its own press
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      event.stopImmediatePropagation() // the hover action below opens on Enter: the card opened and closed in one press
      if (!event.repeat) togglePopover(event)
    }
  }

  function onWindowKeydown (event) {
    if ($activePopover === instance && event.key === 'Escape') {
      event.preventDefault()
      event.stopImmediatePropagation()
      activePopover.set(null)
    }
  }

  /** The time spent watching, in the largest unit that reads well: "113.8 days", "7.5 hours". @param {number | null | undefined} minutes */
  function watchedTime (minutes) {
    if (minutes == null) return '–'
    const days = minutes / 1_440
    if (days >= 1) return `${days >= 100 ? Math.round(days).toLocaleString() : days.toFixed(1)} days`
    const hours = minutes / 60
    return hours >= 1 ? `${hours.toFixed(1)} hours` : `${minutes} min`
  }
  /** @param {number | null | undefined} value */
  const count = (value) => value != null ? Number(value).toLocaleString() : '–'

  $: statistics = user.statistics?.anime
  $: figures = [
    { label: 'Anime', value: count(statistics?.count) },
    { label: 'Episodes', value: count(statistics?.episodesWatched) },
    { label: 'Mean Score', value: Helper.formatScore(statistics?.meanScore) ?? '–' },
    { label: 'Time Watched', value: watchedTime(statistics?.minutesWatched) }
  ]
  $: activityDate = followingActivityDate(user)
  $: updatedAgo = activityDate ? since(activityDate) : null
  $: meta = [
    formatFollowingActivityMeta(user, updatedAgo),
    user.isFollower ? 'Follows you' : null
  ].filter(Boolean)
  $: statusBadge = {
    text: user.status ? Helper.statusName[user.status] : 'Not on List',
    color: user.status ? statusColorMap[user.status] : null
  }
  $: progressBadge = user.status !== 'COMPLETED' && user.status !== 'PLANNING' && user.progress > 0
    ? (totalEpisodes > 0 ? `${user.progress}/${totalEpisodes}` : (!updatedAgo ? `Episode ${user.progress}` : null))
    : null
  $: scoreText = user.score > 0 ? String(Helper.formatListScore(user.score) ?? user.score) : ''
  $: extraBadges = [
    progressBadge,
    user.status === 'COMPLETED' && user.repeat > 0 ? `${user.repeat}×` : null
  ].filter(Boolean)
  $: cleanNote = typeof user.notes === 'string' ? user.notes.replace(/\s+/g, ' ').trim() : ''
  $: visual = showStatus ? followingAvatarVisual(user, totalEpisodes) : null
  $: ringStyle = (() => {
    if (!visual) return ''
    if (visual.ringPercent >= 100) return 'background: var(--status-color, hsla(var(--white-color-hsl), 0.22));'
    if (visual.ringPercent > 0) {
      const deg = Math.round((visual.ringPercent / 100) * 360)
      return `background: conic-gradient(var(--status-color, hsla(var(--white-color-hsl), 0.5)) 0deg ${deg}deg, hsla(var(--white-color-hsl), 0.14) ${deg}deg 360deg);`
    }
    return 'background: hsla(var(--white-color-hsl), 0.14);'
  })()
  $: faceAriaLabel = showStatus
    ? [
        user.name,
        statusBadge.text,
        user.status !== 'COMPLETED' && user.status !== 'PLANNING' && user.progress > 0
          ? (totalEpisodes > 0 ? `Episode ${user.progress} of ${totalEpisodes}` : `Episode ${user.progress}`)
          : null,
        scoreText ? `Score ${scoreText}` : null
      ].filter(Boolean).join(', ')
    : undefined

  onDestroy(() => {
    clearTimeout(hideTimeout)
    if ($activePopover === instance) activePopover.set(null)
  })
</script>
<svelte:window on:click={onWindowClick} on:keydown|capture={onWindowKeydown} />
<div
  bind:this={rootEl}
  class='popover not-reactive {$$restProps.class || ''}'
  class:d-inline-block={!showStatus}
  class:d-inline-flex={showStatus}
  class:face={!showStatus}
  class:rounded-circle={!showStatus}
  class:with-status={showStatus}
  class:is-dropped={showStatus && visual?.dimmed}
  class:is-open={$activePopover === instance}
  style={style}
  style:--status-color={showStatus ? statusBadge.color : null}
  aria-label={faceAriaLabel}
  on:keydown={onRootKeydown}
  use:hover={handleHover}
  use:focus={(state) => {
    if (canHoverPointer()) activePopover.set(state ? instance : null)
    else if (!state && $activePopover === instance) activePopover.set(null)
  }}
>
  <button
    type='button'
    class='avatar face d-flex align-items-center justify-content-center p-0 rounded-circle pointer not-reactive flex-shrink-0'
    class:ringed={showStatus}
    class:bg-dark-light={!showStatus}
    class:overflow-hidden={!showStatus}
    tabindex='-1'
    aria-expanded={$activePopover === instance}
    on:click={togglePopover}
  >
    {#if showStatus}
      <span
        class='ring-track rounded-circle'
        class:muted={visual?.ringMuted}
        style={ringStyle}
        aria-hidden='true'
      ></span>
    {/if}
    <span class='avatar-crop rounded-circle overflow-hidden d-flex align-items-center justify-content-center' class:ring-inner={showStatus}>
      {#if avatar}
        <SmartImage class='w-full h-full cover-img' images={[avatar, `./${getAvatar(user.id)}`]}/>
      {:else}
        <span class='d-flex align-items-center justify-content-center font-weight-bold text-white font-size-12'>{initials(user.name)}</span>
      {/if}
      {#if user.isBlocked}
        <span class='position-absolute text-white font-weight-bold blocked-banner' style='top: 40%; left: -34%; font-size: 0.8rem;'>BLOCKED</span>
      {/if}
    </span>
  </button>
  {#if showStatus && (visual?.badge || scoreText)}
    {#if visual?.badge?.kind === 'check' && scoreText}
      <span class='face-caption face-score-primary' aria-hidden='true'>
        <Star size='1rem' fill='currentColor' strokeWidth={0} />
        <span>{scoreText}</span>
      </span>
    {:else}
      {#if visual?.badge}
        <span class='face-caption' class:done={visual.badge.kind === 'check'} aria-hidden='true'>
          {#if visual.badge.kind === 'check'}
            <Check size='1.15rem' strokeWidth={2.8} />
          {:else if visual.badge.kind === 'repeat'}
            <RotateCw size='0.95rem' strokeWidth={2.4} />
          {:else if visual.badge.kind === 'pause'}
            <Pause size='0.95rem' strokeWidth={2.4} />
          {:else if visual.badge.kind === 'drop'}
            <X size='1rem' strokeWidth={2.6} />
          {/if}
          {#if visual.badge.text}
            <span>{visual.badge.text}</span>
          {/if}
        </span>
      {/if}
      {#if scoreText}
        <span class='face-score' aria-hidden='true'>
          <Star size='0.95rem' fill='currentColor' strokeWidth={0} />
          <span>{scoreText}</span>
        </span>
      {/if}
    {/if}
  {/if}
  {#if $activePopover === instance}
    <!-- A long rectangle under the face: the banner with the person on it, then one line of four figures. It is moved sideways
         just enough to stay inside the window. -->
    <div class='popover-container position-absolute z-5' style:--theme-base-color={user.options?.profileColor ?? `var(--dark-color)`} use:clampToViewport={16} in:fadeIn={{ duration: 180 }} out:fadeOut={{ duration: 120 }}>
      <div class='popover-card overflow-hidden cursor-default'>
        <div class='head position-relative d-flex align-items-center'>
          {#if user.bannerImage}
            <SmartImage class='user-banner position-absolute w-full h-full cover-img' images={[user.bannerImage]}/>
          {/if}
          <span class='scrim position-absolute' aria-hidden='true'></span>
          {#if user.siteUrl}
            <button type='button' class='portrait portrait-btn position-relative rounded-circle overflow-hidden flex-shrink-0 pointer' title='Copy link (right-click opens the site)' aria-label={`Copy ${user.name} profile link`} use:click={() => copyToClipboard(user.siteUrl, 'the link')} on:contextmenu|preventDefault={() => COMMON.openURI(user.siteUrl)}>
              {#if avatar}
                <SmartImage class='w-full h-full cover-img' images={[avatar, `./${getAvatar(user.id)}`]}/>
              {:else}
                <div class='w-full h-full d-flex align-items-center justify-content-center font-weight-bold text-white bg-dark-light font-size-22'>{initials(user.name)}</div>
              {/if}
              {#if user.isBlocked}
                <div class='position-absolute text-white font-size-12 font-weight-bold blocked-banner' style='top: 58%; left: 2%'>BLOCKED</div>
              {/if}
            </button>
          {:else}
            <div class='portrait position-relative rounded-circle overflow-hidden flex-shrink-0'>
              {#if avatar}
                <SmartImage class='w-full h-full cover-img' images={[avatar, `./${getAvatar(user.id)}`]}/>
              {:else}
                <div class='w-full h-full d-flex align-items-center justify-content-center font-weight-bold text-white bg-dark-light font-size-22'>{initials(user.name)}</div>
              {/if}
              {#if user.isBlocked}
                <div class='position-absolute text-white font-size-12 font-weight-bold blocked-banner' style='top: 58%; left: 2%'>BLOCKED</div>
              {/if}
            </div>
          {/if}
          <div class='who position-relative d-flex flex-column mw-0'>
            <div class='name text-white text-truncate' use:cutText>{user.name}</div>
            {#if meta.length}
              <div class='meta text-truncate' use:cutText>{meta.join(' · ')}</div>
            {/if}
            <div class='badges d-flex flex-wrap align-items-center'>
              <span class='status-inline text-nowrap' class:tinted={!!statusBadge.color} style:--status-color={statusBadge.color}>{#if statusBadge.color}<span class='status-dot' aria-hidden='true'></span>{/if}<span>{statusBadge.text}</span></span>
              {#each extraBadges as badge}
                <span class='sep' aria-hidden='true'>·</span>
                <span class='extra text-nowrap'>{badge}</span>
              {/each}
              {#if scoreText}
                <span class='sep' aria-hidden='true'>·</span>
                <span class='score-inline text-nowrap'>
                  <Star size='1.15rem' fill='currentColor' strokeWidth={0} />
                  <span>{scoreText}</span>
                </span>
              {/if}
              {#each user.moderatorRoles || [] as moderatorRole}
                <span class='tag role text-nowrap'><span>{capitalize(moderatorRole.replace(/_/g, ' ').toLowerCase())}</span></span>
              {/each}
            </div>
            {#if cleanNote}
              <div class='friend-note text-truncate' title={cleanNote} use:cutText>{cleanNote}</div>
            {/if}
          </div>
          {#if user.donatorBadge && user.donatorBadge !== 'Donator'}
            <div class='bubble position-relative ml-auto flex-shrink-0 text-white font-weight-semi-bold text-truncate'>
              {capitalize(user.donatorBadge)}
            </div>
          {/if}
        </div>
        <dl class='figures'>
          {#each figures as figure (figure.label)}
            <div class='figure'>
              <dd class='text-white text-nowrap'>{figure.value}</dd>
              <dt class='text-nowrap'>{figure.label}</dt>
            </div>
          {/each}
        </dl>
      </div>
    </div>
  {/if}
</div>

<style>
  /* A friend's face: defaults to 3.2rem for compact rows, or scaled via --face-size in the hero strip. */
  .face {
    width: var(--face-size, 3.2rem);
    height: var(--face-size, 3.2rem);
  }
  .popover.with-status {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    width: var(--face-size, 4.4rem);
  }
  .avatar {
    position: relative;
    border: .2rem solid hsl(var(--dark-color-hsl));
    transition: transform 0.2s ease;
  }
  .avatar.ringed {
    border: 0;
    background: transparent;
    overflow: hidden;
  }
  .ring-track {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    pointer-events: none;
    transition: opacity 0.15s ease;
  }
  .ring-track.muted {
    opacity: 0.48;
  }
  .avatar-crop {
    position: relative;
    width: 100%;
    height: 100%;
    transition: opacity 0.15s ease;
  }
  .avatar-crop.ring-inner {
    width: calc(100% - 0.44rem);
    height: calc(100% - 0.44rem);
    border: 0.18rem solid hsl(var(--dark-color-hsl));
    background: var(--dark-color-light);
  }
  .popover.is-dropped .avatar-crop {
    opacity: 0.66;
  }
  .popover.is-dropped:hover .avatar-crop,
  .popover.is-dropped:focus-within .avatar-crop {
    opacity: 1;
  }
  .face-caption {
    margin-top: 0.35rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.22rem;
    max-width: calc(var(--face-size, 4.4rem) + 0.6rem);
    color: hsla(var(--white-color-hsl), 0.68);
    font-size: 1.08rem;
    font-weight: 500;
    line-height: 1.15;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    pointer-events: none;
    transition: color 0.15s ease;
  }
  .face-caption.done {
    color: hsla(var(--white-color-hsl), 0.72);
  }
  .popover.is-dropped .face-caption {
    color: hsla(var(--white-color-hsl), 0.45);
  }
  .popover:hover .face-caption,
  .popover:focus-within .face-caption,
  .popover.is-open .face-caption {
    color: hsl(var(--white-color-hsl));
  }
  .face-score,
  .face-score-primary {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.22rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    pointer-events: none;
    color: hsla(var(--white-color-hsl), 0.88);
  }
  .face-score {
    margin-top: 0.12rem;
    font-size: 1rem;
    line-height: 1.15;
  }
  .face-score :global(svg),
  .face-score-primary :global(svg) {
    color: var(--warning-color);
    flex-shrink: 0;
  }
  .score-inline {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    color: hsl(var(--white-color-hsl));
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .score-inline :global(svg) {
    color: var(--warning-color);
    flex-shrink: 0;
  }
  .friend-note {
    margin-top: 0.2rem;
    font-size: 1.15rem;
    line-height: 1.3;
    color: hsla(var(--white-color-hsl), 0.72);
  }
  :global(:root.phone) .avatar-crop.ring-inner {
    width: calc(100% - 4px);
    height: calc(100% - 4px);
    border-width: 1.5px;
  }
  :global(:root.phone) .face-caption {
    margin-top: 3px;
    font-size: 10px;
  }
  :global(:root.phone) .face-score {
    margin-top: 1px;
    font-size: 9.5px;
  }
  .avatar:hover {
    transform: translateY(-0.25rem);
  }
  :global(:root:not(.tv):not(.gamepad-nav)) .popover:not(.with-status):focus-visible {
    box-shadow: 0 0 0 .4rem var(--white-color) !important;
  }
  :global(:root:not(.tv):not(.gamepad-nav)) .popover.with-status:focus-visible {
    outline: none !important;
    box-shadow: none !important;
  }
  :global(:root:not(.tv):not(.gamepad-nav)) .popover.with-status:focus-visible .avatar {
    box-shadow: 0 0 0 .35rem var(--white-color) !important;
  }
  :global(:root.tv) .popover:focus,
  :global(:root.gamepad-nav) .popover:focus {
    outline: none !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .avatar,
  :global(:root.gamepad-nav) .avatar {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1));
  }
  :global(:root.tv) .popover:focus .avatar,
  :global(:root.gamepad-nav) .popover:focus .avatar {
    box-shadow: var(--tv-shadow-disc) !important;
    transform: scale(1.1);
  }
  /* The card hangs under the face with no gap the pointer could fall through on its way down. */
  .popover-container {
    top: 100%;
    left: 0;
    width: min(48rem, calc(100vw - 4rem));
    padding-top: .8rem;
    text-align: left;
  }
  .popover-card {
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.1);
    border-radius: var(--radius-modal, 0.75rem);
    background: var(--dark-color-light);
    box-shadow: 0 1.6rem 4rem -1rem hsla(var(--black-color-hsl), 0.75);
  }
  /* The banner, darkened from the left where the name is written so the words read over any picture. */
  .head {
    gap: 1.6rem;
    min-height: 11.6rem;
    padding: 1.6rem 1.8rem;
    background: var(--theme-base-color, var(--dark-color));
  }
  .head :global(.user-banner) {
    top: 0;
    left: 0;
  }
  .scrim {
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    background:
      linear-gradient(90deg, hsla(var(--dark-color-hsl), 0.92) 0%, hsla(var(--dark-color-hsl), 0.78) 45%, hsla(var(--dark-color-hsl), 0.45) 100%),
      linear-gradient(to top, hsla(var(--dark-color-hsl), 0.55) 0%, transparent 60%);
  }
  .portrait {
    width: 7.6rem;
    height: 7.6rem;
    box-shadow: 0 0 0 .3rem hsla(var(--white-color-hsl), 0.14);
  }
  .portrait-btn {
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
  }
  .who {
    flex: 1 1 0;
    gap: .5rem;
  }
  .name {
    font-size: 2.2rem;
    font-weight: 700;
    line-height: 1.15;
  }
  .meta {
    font-size: 1.25rem;
    line-height: 1.3;
    color: hsla(var(--white-color-hsl), 0.7);
  }
  .badges {
    gap: .55rem;
    margin-top: .35rem;
    font-size: 1.25rem;
    line-height: 1.3;
    font-variant-numeric: tabular-nums;
  }
  .status-inline {
    display: inline-flex;
    align-items: center;
    gap: .6rem;
    color: hsla(var(--white-color-hsl), 0.92);
    font-weight: 500;
  }
  .sep {
    color: hsla(var(--white-color-hsl), 0.35);
  }
  .extra {
    color: hsla(var(--white-color-hsl), 0.72);
    font-weight: 500;
  }
  .status-dot {
    width: .6rem;
    height: .6rem;
    border-radius: 50%;
    flex: none;
    background: hsla(var(--white-color-hsl), 0.42);
  }
  .status-inline.tinted .status-dot {
    background: var(--status-color, var(--gray-color-light));
  }
  @supports (color: color-mix(in srgb, red, blue)) {
    .status-inline.tinted .status-dot {
      background: color-mix(in srgb, var(--status-color) 85%, var(--gray-color-light));
    }
  }
  .tag.role {
    display: inline-flex;
    align-items: center;
    gap: .5rem;
    margin-left: .2rem;
    padding: .2rem .7rem .2rem .55rem;
    border-radius: var(--base-border-radius, .4rem);
    background: hsla(var(--dark-color-hsl), 0.6);
    color: hsla(var(--white-color-hsl), 0.85);
    font-size: 1.1rem;
    font-weight: 500;
    line-height: 1.25;
  }
  /* Four figures on one line, each a number over its name; they share the width equally and never wrap. */
  .figures {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    margin: 0;
    border-top: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.07);
  }
  .figure {
    min-width: 0;
    padding: 1.2rem 1.4rem 1.3rem;
    text-align: center;
  }
  .figure + .figure {
    border-left: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.07);
  }
  .figure dd {
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: 1.6rem;
    font-weight: 700;
    line-height: 1.25;
    font-variant-numeric: tabular-nums;
  }
  .figure dt {
    margin-top: .3rem;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: 1.05rem;
    font-weight: 600;
    letter-spacing: .08em;
    line-height: 1.3;
    text-transform: uppercase;
    color: var(--ink-muted);
  }
  @media (max-width: 576px) {
    .head {
      flex-wrap: wrap;
      gap: 10px;
      padding: 12px 14px;
      min-height: 0;
    }
    .portrait {
      width: 48px;
      height: 48px;
    }
    .name {
      font-size: 17px;
    }
    .figures {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .figure {
      padding: 8px 10px;
    }
    .figure:nth-child(odd) {
      border-left: 0;
    }
    .figure:nth-child(n + 3) {
      border-top: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.07);
    }
    .figure dd {
      font-size: 14px;
    }
    .figure dt {
      font-size: 10px;
    }
  }
  .blocked-banner {
    transform: rotate(-45deg);
    background: var(--accent-color);
    opacity: .75;
    padding: 0.2rem 2rem;
  }
  .bubble {
    max-width: 14rem;
    padding: .35rem .85rem;
    border-radius: var(--base-border-radius, .4rem);
    font-size: 1.15rem;
    line-height: 1.25;
    background: hsla(var(--dark-color-hsl), 0.72);
    color: hsla(var(--white-color-hsl), 0.92);
  }
  @supports (color: color-mix(in srgb, red, blue)) {
    .bubble {
      background: color-mix(in srgb, var(--notify-color) 24%, hsla(var(--dark-color-hsl), 0.78));
    }
  }
</style>
