<script>
  import SectionHead from '@/modals/details/components/SectionHead.svelte'
  import SectionEmpty from '@/modals/details/components/SectionEmpty.svelte'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import { Users } from 'lucide-svelte'
  import { click } from '@/modules/lib/click.js'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import { COMMON } from '@/modules/bridge.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { resizeObserver } from '@/modules/util.js'
  import { cutText } from '@/modules/lib/cutText.js'

  /** The show's characters with their Japanese voices, and its staff, as AniList lists them: two-part cards (the character on the
   * left, the voice on the right), the first two rows at first and the rest behind "Show all". Clicking opens the person's
   * AniList page in the browser; right-click copies the link. A TV opens no outside pages, so there the cards are no buttons. */
  export let extra = null
  export let mediaId = null
  /** Asks for the characters and staff again. @type {(() => void) | null} */
  export let onRetry = null

  const ROWS = 2
  const LINK_TITLE = 'Open on AniList (right-click copies the link)'

  // How many cards stand in one row at the width the grid has now, read from the grid itself each time its size changes, so the
  // folded list is always two whole rows with no card left over on a third.
  let columns = 2
  const countColumns = resizeObserver((grid) => {
    const tracks = getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/).filter((track) => /^[\d.]+px$/.test(track)).length
    const fits = tracks || fitsByWidth(grid)
    if (fits !== columns) columns = fits
  })
  /** The same count from the grid's width: up to 3 cards a row at least 38rem wide, 1.2rem apart. @param {HTMLElement} grid */
  function fitsByWidth (grid) {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 10
    return Math.min(3, Math.max(1, Math.floor((grid.clientWidth + 1.2 * rem) / (39.2 * rem))))
  }
  $: previewCount = Math.max(1, columns) * ROWS

  let characters = []
  let staff = []
  let tab = 'characters'
  let all = false
  let loading = false
  let failed = false
  let loadedFor = null
  $: load(extra, mediaId)
  async function load (promise, id) {
    if (loadedFor !== id) {
      characters = []
      staff = []
      tab = 'characters'
      all = false
    }
    loadedFor = id
    loading = Boolean(promise)
    failed = false
    let data = null
    try { data = (await promise)?.data?.extra } catch { data = null }
    if (loadedFor !== id) return
    characters = (data?.characters?.edges || []).filter((edge) => edge?.node?.name?.full)
    staff = (data?.staff?.edges || []).filter((edge) => edge?.node?.name?.full)
    if (!characters.length && staff.length) tab = 'staff'
    failed = Boolean(promise) && !data
    loading = false
  }

  $: list = tab === 'characters' ? characters : staff
  $: shown = all ? list : list.slice(0, previewCount)

  /** @param {string} value */
  function words (value) {
    const text = String(value || '').replace(/_/g, ' ').toLowerCase()
    return text.charAt(0).toUpperCase() + text.slice(1)
  }
  /** @param {any} person */
  const portrait = (person) => [person?.image?.large, person?.image?.medium, './no_image_cover.jpg']
  /** @param {any} person */
  function copy (person) {
    if (person?.siteUrl) copyToClipboard(person.siteUrl, 'the link')
  }
  /** @param {any} person */
  function open (person) {
    if (!person?.siteUrl) return
    try {
      const u = new URL(String(person.siteUrl).trim())
      if (u.protocol === 'http:' || u.protocol === 'https:') COMMON.openURI(u.href)
    } catch {}
  }
  /** @param {HTMLElement} node @param {() => void} onPress */
  function pressable (node, onPress) {
    if (!SUPPORTS.isTV) click(node, onPress)
  }
  /** @param {string} name */
  function pick (name) {
    tab = name
    all = false
  }
</script>

{#if mediaId}
  <SectionHead>{characters.length && staff.length ? 'Characters & Staff' : characters.length ? 'Characters' : staff.length ? 'Staff' : 'Characters & Staff'}</SectionHead>
  <div class='cast pt-20'>
    {#if characters.length || staff.length}
      {#if (characters.length && staff.length) || list.length > previewCount}
      <div class='bar d-flex align-items-center'>
        {#if characters.length && staff.length}
          <div class='ui-seg tabs' role='tablist'>
            <button type='button' class='ui-seg-btn tab' class:active={tab === 'characters'} role='tab' aria-selected={tab === 'characters'} use:click={() => pick('characters')}>Characters</button>
            <button type='button' class='ui-seg-btn tab' class:active={tab === 'staff'} role='tab' aria-selected={tab === 'staff'} use:click={() => pick('staff')}>Staff</button>
          </div>
        {/if}
        {#if list.length > previewCount}
          <button data-focus-tier='flat' type='button' class='ui-btn ui-btn-ghost ui-btn-sm fold ml-auto' aria-expanded={all} use:click={() => { all = !all }}>{all ? 'Show less' : `Show all ${list.length}`}</button>
        {/if}
      </div>
      {/if}
      <div class='people' use:countColumns>
        {#each shown as edge, i (`${tab}-${edge.node.id}-${i}`)}
          {@const voice = tab === 'characters' ? edge.voiceActors?.[0] : null}
          <!-- With the whole list open each card is a stop for a TV's arrows, so the page scrolls along it (as Air dates does). -->
          <!-- svelte-ignore a11y-no-noninteractive-tabindex -->
          <div class='person-card d-flex bg-dark-light' tabindex={SUPPORTS.isTV && all ? 0 : undefined}>
            <svelte:element this={SUPPORTS.isTV ? 'div' : 'button'} data-focus-tier={SUPPORTS.isTV ? undefined : 'row'} type={SUPPORTS.isTV ? undefined : 'button'} class='half d-flex align-items-center text-left' class:pointer={!SUPPORTS.isTV} title={SUPPORTS.isTV ? undefined : LINK_TITLE} use:pressable={() => open(edge.node)} on:contextmenu|preventDefault={() => copy(edge.node)}>
              <span class='face flex-shrink-0'><SmartImage class='w-full h-full cover-img' images={portrait(edge.node)} /></span>
              <span class='text'>
                <span class='who' use:cutText>{edge.node.name.full}</span>
                <span class='role' title={tab === 'staff' ? edge.role : undefined} data-tip-overflow use:cutText>{tab === 'characters' ? words(edge.role) : edge.role}</span>
              </span>
            </svelte:element>
            {#if voice}
              <svelte:element this={SUPPORTS.isTV ? 'div' : 'button'} data-focus-tier={SUPPORTS.isTV ? undefined : 'row'} type={SUPPORTS.isTV ? undefined : 'button'} class='half voice d-flex align-items-center text-right' class:pointer={!SUPPORTS.isTV} title={SUPPORTS.isTV ? undefined : LINK_TITLE} use:pressable={() => open(voice)} on:contextmenu|preventDefault={() => copy(voice)}>
                <span class='text'>
                  <span class='who' use:cutText>{voice.name?.full}</span>
                  <span class='role' use:cutText>{voice.languageV2 || 'Japanese'}</span>
                </span>
                <span class='face flex-shrink-0'><SmartImage class='w-full h-full cover-img' images={portrait(voice)} /></span>
              </svelte:element>
            {/if}
          </div>
        {/each}
      </div>
    {:else if loading}
      <SectionEmpty
        icon={Users}
        title='Loading characters & staff'
        busy={true}
      />
    {:else}
      <SectionEmpty
        icon={Users}
        title={failed ? 'Characters and staff could not be loaded' : 'No characters or staff'}
        onRetry={failed ? onRetry : null}
      />
    {/if}
  </div>
{/if}

<style>
  .bar {
    min-height: 3.2rem;
    margin-bottom: 1.2rem;
    gap: 1.2rem;
  }
  /* Characters or staff: compact segmented control across all screens. */
  .tabs {
    padding: 2px;
    gap: 2px;
    background: var(--dark-color-light);
  }
  .tab {
    --ui-seg-height: 28px;
    padding: 0 11px;
    font-size: 12.5px;
    font-weight: 600;
  }
  .fold {
    --ui-btn-height: 28px;
    --ui-btn-px: 9px;
    --ui-btn-font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
  /* Up to three cards a row (at least 38rem wide); drops to two or one on narrower columns. The script reads this grid to count them. */
  .people {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, max(38rem, (100% - 2.4rem) / 3)), 1fr));
    gap: 1.2rem;
  }
  .person-card {
    min-width: 0;
    height: 10rem;
    overflow: hidden;
    border-radius: var(--media-radius, 0px);
  }
  :global(:root.phone) .person-card {
    border-radius: var(--media-radius, 0px);
    height: 76px;
  }
  :global(:root.phone) .tab {
    --ui-seg-height: 36px;
    min-height: 36px;
  }
  :global(:root.phone) .fold {
    --ui-btn-height: var(--phone-touch-min, 36px);
  }
  :global(:root.phone) .face {
    width: 50px;
  }
  :global(:root.phone) .half {
    gap: 8px;
  }
  :global(:root.phone) .who {
    font-size: 12.5px;
  }
  :global(:root.phone) .role {
    font-size: 11px;
  }
  .half {
    flex: 1 1 0;
    min-width: 0;
    gap: 1.3rem;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    transition: background-color .15s ease;
  }
  @media (hover: hover) {
    .half:hover {
      background: hsla(var(--white-color-hsl), 0.05);
    }
  }
  .half:focus-visible {
    background: hsla(var(--white-color-hsl), 0.05);
  }
  /* Native Android TV & gamepad Tier 2/5 focus inside Details Cast & Staff (inset row fill prevents clipping by .person-card overflow:hidden). */
  :global(:root.tv) .tab:focus,
  :global(:root.gamepad-nav) .tab:focus {
    outline: none !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .person-card:focus,
  :global(:root.gamepad-nav) .half:focus {
    outline: none !important;
    background: var(--tv-fill-row) !important;
    box-shadow: none !important;
  }
  .half.voice {
    justify-content: flex-end;
  }
  .face {
    width: 7.4rem;
    height: 100%;
    overflow: hidden;
    background: hsla(var(--white-color-hsl), 0.05);
  }
  .text {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: .45rem;
    min-width: 0;
    padding: 1rem 0;
  }
  .who {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
    overflow-wrap: anywhere;
    font-size: 1.45rem;
    font-weight: 600;
    line-height: 1.3;
    color: hsl(var(--white-color-hsl));
  }
  .role {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 1.2rem;
    line-height: 1.3;
    color: hsla(var(--white-color-hsl), 0.55);
  }
  /* A touch screen: a character's role and a voice's language readable on a phone (11.2 pixels instead of 10.4, review of 4 Dec). */
  @media (pointer: coarse) {
    .role { font-size: 1.3rem; }
  }
  /* A TV: the Characters / Staff switch and the show-all button at the TV's text size (13 pixels at 960, review of 4 Dec). */
  :global(:root.tv) .tab { font-size: 1.35rem; }
  :global(:root.tv) .fold { --ui-btn-font-size: 1.35rem; }
  @media (hover: none) and (pointer: none) {
    .tab { font-size: 1.35rem; }
    .fold { --ui-btn-font-size: 1.35rem; }
  }
  /* A TV: a character's role and a voice's language at the TV's text size (13 pixels at 960, review of 4 Dec). */
  :global(:root.tv) .role { font-size: 1.35rem; }
  @media (hover: none) and (pointer: none) {
    .role { font-size: 1.35rem; }
  }
</style>
