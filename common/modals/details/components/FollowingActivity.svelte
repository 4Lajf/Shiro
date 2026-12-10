<script>
  import SectionHead from '@/modals/details/components/SectionHead.svelte'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import User from '@/modals/details/components/User.svelte'
  import Helper from '@/modules/providers/helper.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { getMediaMaxEp, statusColorMap } from '@/modules/anime/anime.js'
  import { click } from '@/modules/lib/click.js'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import { since, getAvatar } from '@/modules/util.js'
  import { COMMON } from '@/modules/bridge.js'

  /** The people the viewer follows on AniList and this show: where each of them is with it (status, episode, score, when they
   * last touched it), and what they did with it lately, newest first. Shown only signed in to AniList, and only when there is
   * someone or something to show. A name copies the person's AniList link; a right-click opens it. */
  export let media = null
  /** Standing beside the show's videos: the compact head with the switch and the fold on its one line, and one row a line. */
  export let paired = false
  /** Whether there is anyone or anything to show; the page reads it to place this section. */
  export let present = false

  // Six rows fill one, two or three columns evenly, so the folded list never ends on a short line.
  const SHOWN = 6
  const SKELETON_ROWS = [
    { name: '8.4rem', state: '6.2rem' },
    { name: '6.8rem', state: '6.6rem' },
    { name: '9.2rem', state: '6.0rem' },
    { name: '7.4rem', state: '6.4rem' },
    { name: '6.2rem', state: '6.2rem' },
    { name: '7.8rem', state: '6.6rem' }
  ]
  const LINK_TITLE = 'Copy link (right-click opens the site)'

  let people = []
  let activity = []
  let tab = 'following'
  let all = false
  let loading = false
  let loadedFor = null
  $: load(media?.id)
  /** @param {number | undefined} id */
  async function load (id) {
    if (loadedFor === id) return
    loadedFor = id
    people = []
    activity = []
    tab = 'following'
    all = false
    const viewer = anilistClient.userID?.viewer?.data?.Viewer
    if (!id || !viewer) {
      loading = false
      return
    }
    loading = true
    let followedDone = false
    let activityDone = false
    const settle = () => {
      if (loadedFor !== id) return
      if (people.length > 0 || (followedDone && activityDone)) loading = false
    }
    Promise.resolve(anilistClient.following({ id })).catch(() => null).then((followed) => {
      if (loadedFor !== id) return
      followedDone = true
      // One row a person, the viewer left out, as the row of faces under the title counts them.
      people = [...new Map((followed?.data?.Page?.mediaList || []).filter((item) => item?.user && item.user.id !== viewer.id).map((item) => [item.user.name, item])).values()]
      if (!people.length && activity.length) tab = 'activity'
      settle()
    })
    Promise.resolve(anilistClient.followingActivity({ id })).catch(() => null).then((done) => {
      if (loadedFor !== id) return
      activityDone = true
      activity = (done?.data?.Page?.activities || []).filter((item) => item?.id && item.user && item.user.id !== viewer.id)
      if (!people.length && activity.length) tab = 'activity'
      settle()
    })
  }

  $: present = loading || people.length > 0 || activity.length > 0
  $: total = getMediaMaxEp(media) || media?.episodes || null
  $: list = tab === 'following' ? people : activity
  $: shown = all ? list : list.slice(0, SHOWN)
  $: both = people.length > 0 && activity.length > 0
  $: folds = list.length > SHOWN
  // A score or a time gets its own column only when a row on show has one, so every figure lines up and no column stands empty.
  $: scored = tab === 'following' && shown.some((item) => scoreWords(item.score))
  $: timed = tab === 'following' && shown.some((item) => item.updatedAt)

  /** A score kept on 10, worded in the viewer's own scoring: "8/10", "80/100", "4★". @param {number} score */
  function scoreWords (score) {
    const text = Helper.formatListScore(score)
    if (!text) return null
    const format = Helper.getUser()?.mediaListOptions?.scoreFormat || 'POINT_10'
    if (format === 'POINT_100') return `${text}/100`
    if (format === 'POINT_5' || format === 'POINT_3') return text
    return `${text}/10`
  }
  /** "9 / 13", "9", or nothing for a show only planned. @param {any} item */
  function progressWords (item) {
    if (item.status === 'PLANNING' || !(item.progress > 0)) return null
    return total ? `${item.progress} / ${total}` : `Episode ${item.progress}`
  }
  /** How far through the show the person is, 0 to 1; nothing when the show's length is not known or they have not started.
   * @param {any} item @param {number | null} episodes */
  function share (item, episodes) {
    if (item.status === 'COMPLETED') return 1
    if (item.status === 'PLANNING' || !(item.progress > 0) || !(episodes > 0)) return null
    return Math.min(1, item.progress / episodes)
  }
  /** @param {number | undefined} seconds */
  const ago = (seconds) => seconds ? since(new Date(seconds * 1_000)) : null
  /** "watched episode 9", "completed", "plans to watch". @param {any} item */
  const deed = (item) => [item.status, item.progress].filter(Boolean).join(' ')
  /** @param {string | undefined} url */
  function copy (url) {
    if (url) copyToClipboard(url, 'the link')
  }
  /** @param {string | undefined} url */
  function open (url) {
    if (url) COMMON.openURI(url)
  }
  /** @param {string} name */
  function pick (name) {
    tab = name
    all = false
  }
</script>

{#if present}
  <SectionHead compact={paired}>
    Following
    <svelte:fragment slot='lead'>
      {#if both}
        <div class='tabs quiet d-inline-flex align-items-center' role='tablist'>
          <button type='button' class='tab pointer' class:active={tab === 'following'} role='tab' aria-selected={tab === 'following'} use:click={() => pick('following')}>Status</button>
          <button type='button' class='tab pointer' class:active={tab === 'activity'} role='tab' aria-selected={tab === 'activity'} use:click={() => pick('activity')}>Recent Activity</button>
        </div>
      {/if}
    </svelte:fragment>
    <svelte:fragment slot='trail'>
      {#if folds}
        <button type='button' class='fold quiet pointer text-nowrap' aria-expanded={all} use:click={() => { all = !all }}>{all ? 'Show less' : `Show all ${list.length}`}</button>
      {/if}
    </svelte:fragment>
  </SectionHead>
  <div class='social' class:paired>
    {#if !paired && (both || folds)}
      <div class='bar d-flex align-items-center'>
        {#if both}
          <div class='tabs d-inline-flex' role='tablist'>
            <button type='button' class='tab pointer' class:active={tab === 'following'} role='tab' aria-selected={tab === 'following'} use:click={() => pick('following')}>Status</button>
            <button type='button' class='tab pointer' class:active={tab === 'activity'} role='tab' aria-selected={tab === 'activity'} use:click={() => pick('activity')}>Recent Activity</button>
          </div>
        {/if}
        {#if folds}
          <button type='button' class='fold pointer ml-auto' aria-expanded={all} use:click={() => { all = !all }}>{all ? 'Show less' : `Show all ${list.length}`}</button>
        {/if}
      </div>
    {/if}
    <div class='rows' class:status-rows={loading || tab === 'following'} class:bg-dark-light={paired} aria-busy={loading || undefined}>
      {#if loading}
        {#each SKELETON_ROWS as sk, idx (idx)}
          <div class='line status-line sk-line' class:bg-dark-light={!paired} aria-hidden='true'>
            <span class='skeloader sk-fill sk-face rounded-circle flex-shrink-0'></span>
            <span class='skeloader sk-fill sk-bar' style:width={sk.name}></span>
            <span class='sk-state-wrap d-inline-flex align-items-center'>
              <span class='skeloader sk-fill sk-dot rounded-circle flex-shrink-0'></span>
              <span class='skeloader sk-fill sk-bar sk-state' style:width={sk.state}></span>
            </span>
            <span class='meter'><span class='track sk-track'></span></span>
            <span class='numbers d-flex align-items-center justify-content-end flex-shrink-0'>
              <span class='skeloader sk-fill sk-bar sk-fig'></span>
              <span class='skeloader sk-fill sk-bar sk-when'></span>
            </span>
          </div>
        {/each}
      {:else if tab === 'following'}
        {#each shown as item (item.user.id)}
          {@const progress = progressWords(item)}
          {@const done = share(item, total)}
          <div class='line status-line' class:bg-dark-light={!paired} style:--status-color={statusColorMap[item.status] || null}>
            <div class='face-slot flex-shrink-0'>
              <User user={{ ...item.user, score: item.score, status: item.status, progress: item.progress, updatedAt: item.updatedAt }} />
            </div>
            <button type='button' class='person text-truncate pointer' title={LINK_TITLE} use:click={() => copy(item.user.siteUrl)} on:contextmenu|preventDefault={() => open(item.user.siteUrl)}>{item.user.name}</button>
            <span class='state flex-shrink-0 text-nowrap' class:tinted={!!statusColorMap[item.status]}>
              <span class='status-dot' aria-hidden='true'></span>
              <span>{Helper.statusName[item.status] || 'On List'}</span>
              {#if item.repeat > 0 && item.status !== 'REPEATING'}<span class='repeat'>· {item.repeat}×</span>{/if}
            </span>
            <!-- The stretch between the person and their numbers is how far through the show they are. -->
            <span class='meter' aria-hidden='true'>
              {#if done != null}
                <span class='track'><span class='fill' class:tinted={!!statusColorMap[item.status]} style:width='{Math.round(done * 100)}%'></span></span>
              {/if}
            </span>
            <span class='numbers d-flex align-items-center justify-content-end flex-shrink-0 text-nowrap'>
              <span class='figure'>{progress || ''}</span>
              {#if scored}<span class='figure score'>{scoreWords(item.score) || ''}</span>{/if}
              {#if timed}<span class='when'>{ago(item.updatedAt) || ''}</span>{/if}
            </span>
          </div>
        {/each}
      {:else}
        {#each shown as item (item.id)}
          <div class='line d-flex align-items-center' class:bg-dark-light={!paired}>
            <span class='small-face flex-shrink-0 rounded-circle overflow-hidden'>
              <SmartImage class='w-full h-full cover-img' images={[item.user.avatar?.large || item.user.avatar?.medium, `./${getAvatar(item.user.id)}`]} />
            </span>
            <span class='deed mw-0'>
              <button type='button' class='person inline pointer' title={LINK_TITLE} use:click={() => copy(item.user.siteUrl)} on:contextmenu|preventDefault={() => open(item.user.siteUrl)}>{item.user.name}</button>
              <span class='did'>{deed(item)}</span>
            </span>
            <button type='button' class='when link ml-auto flex-shrink-0 text-nowrap pointer' title={LINK_TITLE} use:click={() => copy(item.siteUrl)} on:contextmenu|preventDefault={() => open(item.siteUrl)}>{ago(item.createdAt) || 'Open'}</button>
          </div>
        {/each}
      {/if}
    </div>
  </div>
{/if}

<style>
  .social {
    padding-top: 2rem;
  }
  .social.paired {
    padding-top: 1.4rem;
  }
  .bar {
    min-height: 3.2rem;
    margin-bottom: 1.2rem;
    gap: 1.2rem;
  }
  .tabs {
    padding: .3rem;
    gap: .2rem;
    border-radius: .6rem;
    background: hsla(var(--white-color-hsl), 0.06);
  }
  .tab {
    height: 2.8rem;
    padding: 0 1.4rem;
    border: 0;
    border-radius: var(--base-border-radius, .4rem);
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.65);
    font-size: 1.3rem;
    font-weight: 500;
    line-height: 1;
    white-space: nowrap;
    transition: background-color .15s ease, color .15s ease;
  }
  .tab:hover, .tab:focus-visible {
    color: hsl(var(--white-color-hsl));
  }
  .tab.active {
    color: hsl(var(--white-color-hsl));
    font-weight: 600;
    background: hsla(var(--white-color-hsl), 0.13);
  }
  /* On the compact head the switch is two plain words, the chosen one underlined: no plate, so the head stays one light line. */
  .tabs.quiet {
    flex: none;
    gap: 1.4rem;
    padding: 0;
    border-radius: 0;
    background: transparent;
  }
  .tabs.quiet .tab {
    height: 3.2rem;
    padding: 0;
    border-radius: 0;
    font-size: 1.25rem;
    box-shadow: inset 0 -.2rem 0 transparent;
    transition: color .15s ease, box-shadow .15s ease;
  }
  .tabs.quiet .tab.active {
    background: transparent;
    box-shadow: inset 0 -.2rem 0 hsla(var(--white-color-hsl), 0.85);
  }
  .fold {
    height: 2.8rem;
    padding: 0 1rem;
    border: 0;
    border-radius: var(--base-border-radius, .4rem);
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.6);
    font-size: 1.25rem;
    font-weight: 500;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    transition: background-color .15s ease, color .15s ease;
  }
  .fold:hover, .fold:focus-visible {
    color: hsl(var(--white-color-hsl));
    background: hsla(var(--white-color-hsl), 0.07);
  }
  .fold.quiet {
    flex: none;
    padding: 0 .6rem;
    border-radius: var(--base-border-radius, 0.4rem);
  }
  .fold.quiet:hover, .fold.quiet:focus-visible {
    background: hsla(var(--white-color-hsl), 0.08);
    color: hsl(var(--white-color-hsl));
  }
  /* A row a person. Alone in a wide column the rows stand two or three abreast (never more, so six rows always end on a full
     line); beside the videos they form one unified hairline-divided panel matching the video shell beside it.
     Nothing here clips: a person's card opens past the row's edge. */
  .rows {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, max(36rem, (100% - 1.2rem) / 3)), 1fr));
    gap: .6rem;
  }
  .social.paired .rows {
    grid-template-columns: minmax(0, 1fr);
    gap: 0;
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.06);
    border-radius: .8rem;
  }
  /* Status rows align every column (avatar, name, borderless status indicator, equal-span progress bar, right-aligned numbers)
     using CSS subgrid when stacked vertically, and matched column tracks in solo multi-column cards. */
  .social.paired .rows.status-rows {
    grid-template-columns: auto minmax(0, max-content) max-content minmax(5rem, 1fr) max-content;
    row-gap: 0;
    column-gap: 1.4rem;
  }
  .line {
    gap: 1rem;
    min-width: 0;
    min-height: 4.6rem;
    padding: .6rem 1.4rem .6rem 1rem;
    border-radius: .6rem;
    transition: background-color .15s ease;
  }
  .social.paired .line {
    min-height: 5rem;
    padding: .75rem 1.5rem .75rem 1.2rem;
    border-radius: 0;
  }
  .social.paired .line + .line {
    border-top: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.055);
  }
  .social.paired .line:first-child {
    border-top-left-radius: .75rem;
    border-top-right-radius: .75rem;
  }
  .social.paired .line:last-child {
    border-bottom-left-radius: .75rem;
    border-bottom-right-radius: .75rem;
  }
  .social.paired .line:hover {
    background: hsla(var(--white-color-hsl), 0.025);
  }
  .line.status-line {
    display: grid;
    grid-template-columns: 3.2rem minmax(0, 10.5rem) max-content minmax(4rem, 1fr) auto;
    align-items: center;
    column-gap: 1.2rem;
  }
  .social.paired .rows.status-rows .line.status-line {
    grid-template-columns: subgrid;
    grid-column: 1 / -1;
  }
  .social.paired .rows.status-rows .person {
    max-width: 13rem;
  }
  /* The person's card opens under their own face. */
  .face-slot {
    position: relative;
    width: 3.2rem;
    height: 3.2rem;
  }
  .small-face {
    width: 3.2rem;
    height: 3.2rem;
    background: hsla(var(--white-color-hsl), 0.06);
  }
  .person {
    min-width: 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: hsl(var(--white-color-hsl));
    font-size: 1.35rem;
    font-weight: 600;
    line-height: 1.3;
    text-align: left;
  }
  .person:hover, .person:focus-visible {
    color: hsl(var(--white-color-hsl));
    opacity: 0.82;
  }
  .person.inline {
    display: inline;
    overflow-wrap: anywhere;
  }
  /* Borderless typographic status with a balanced semantic dot (no box-in-a-box clutter inside the row). */
  .state {
    display: inline-flex;
    align-items: center;
    gap: .6rem;
    justify-self: start;
    color: hsla(var(--white-color-hsl), 0.78);
    font-size: 1.2rem;
    font-weight: 500;
    line-height: 1.3;
  }
  .status-dot {
    width: .6rem;
    height: .6rem;
    border-radius: 50%;
    flex: none;
    background: hsla(var(--white-color-hsl), 0.42);
  }
  .state.tinted .status-dot {
    background: var(--status-color, var(--gray-color-light));
    background: color-mix(in srgb, var(--status-color) 85%, var(--gray-color-light));
  }
  .state .repeat {
    color: hsla(var(--white-color-hsl), 0.48);
    font-variant-numeric: tabular-nums;
  }
  /* Skeleton rows matching the exact height and tracks of loaded status rows so nothing shifts when friends arrive. */
  .social.paired .sk-line:hover {
    background: transparent !important;
  }
  .sk-fill {
    display: block;
    background: var(--dark-color-very-light);
  }
  .sk-state-wrap {
    gap: .6rem;
  }
  .sk-dot {
    width: .6rem;
    height: .6rem;
  }
  .sk-face {
    width: 3.2rem;
    height: 3.2rem;
  }
  .sk-bar {
    height: 1.15rem;
    border-radius: .35rem;
  }
  .sk-state {
    height: 1.05rem;
  }
  .sk-fig {
    width: 4.4rem;
    height: 1.05rem;
  }
  .sk-when {
    width: 7.4rem;
    height: 1.05rem;
  }
  .sk-track {
    background: hsla(var(--white-color-hsl), 0.055);
  }
  /* A thin line that takes whatever width the row has left and fills as far as the person has watched. */
  .meter {
    display: flex;
    align-items: center;
    flex: 1 1 0;
    min-width: 0;
  }
  .track {
    display: block;
    width: 100%;
    height: .3rem;
    overflow: hidden;
    border-radius: 99rem;
    background: hsla(var(--white-color-hsl), 0.07);
  }
  .fill {
    display: block;
    height: 100%;
    border-radius: 99rem;
    background: hsla(var(--white-color-hsl), 0.4);
  }
  .fill.tinted {
    background: var(--status-color, var(--gray-color-light));
    background: color-mix(in srgb, var(--status-color) 70%, var(--gray-color-light));
  }
  .numbers {
    gap: 1.2rem;
    font-size: 1.25rem;
    line-height: 1.3;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.75);
  }
  .figure {
    min-width: 4.4rem;
    text-align: right;
  }
  .figure.score {
    min-width: 3.8rem;
    font-weight: 600;
    color: hsl(var(--white-color-hsl));
  }
  .when {
    font-size: 1.15rem;
    line-height: 1.3;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.5);
  }
  .numbers .when {
    min-width: 7.4rem;
    text-align: right;
  }
  .when.link {
    padding: .4rem .6rem;
    border: 0;
    border-radius: var(--base-border-radius, .4rem);
    background: transparent;
    transition: background-color .15s ease, color .15s ease;
  }
  .when.link:hover, .when.link:focus-visible {
    color: hsl(var(--white-color-hsl));
    background: hsla(var(--white-color-hsl), 0.07);
  }
  /* Native Android TV Tier 2/4 focus for FollowingActivity tabs, fold buttons, and timestamps. */
  :global(:root.tv) .tabs.quiet .tab {
    transition: background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .tabs.quiet .tab,
  :global(:root.tv) .fold.quiet {
    padding: 0 0.85rem;
    border-radius: 0.45rem;
  }
  :global(:root.tv) .tab:focus,
  :global(:root.tv) .fold:focus,
  :global(:root.tv) .when.link:focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: none !important;
    text-decoration: none !important;
  }
  .deed {
    font-size: 1.35rem;
    line-height: 1.4;
  }
  .did {
    color: hsla(var(--white-color-hsl), 0.72);
  }
  /* A narrow window: the numbers go under the name, so no row runs off its edge. */
  @media (max-width: 576px) {
    .social.paired .rows.status-rows {
      grid-template-columns: minmax(0, 1fr);
    }
    .line, .line.status-line, .social.paired .rows.status-rows .line.status-line {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      row-gap: .2rem;
    }
    .numbers {
      flex: 1 1 100%;
      padding-left: 4.2rem;
    }
    .numbers .figure, .numbers .when {
      min-width: 0;
    }
    .numbers .when,
    .numbers .sk-when {
      margin-left: auto;
    }
  }
</style>
