<script>
  import { anilistClient, currentYear } from '@/modules/providers/anilist/anilist.js'
  import Helper from '@/modules/providers/helper.js'
  import { settings } from '@/modules/settings.js'
  import { formatMap, getMediaMaxEp } from '@/modules/anime/anime.js'
  import { splitSynonyms } from '@/modules/anime/shortRomajiSynonyms.js'
  import { click } from '@/modules/lib/click.js'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import { COMMON } from '@/modules/bridge.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { smoothSlide as slide } from '@/modules/motion.js'
  import { EyeOff, ChevronDown, TrendingUp, Users } from 'lucide-svelte'

  /** Unified metadata panel across PC, TV, and Phone (ported from the mobile app's clean solution):
   *  headline stats bar (score plate, format, episodes/duration, airing status with live dot, popularity),
   *  4 balanced core facts (Season, Studio, Source, Start Date), rectangular genre chips, and a collapsible
   *  Tags bar opening a clean multi-column tag grid with subtle rank share bars. "More details" reveals
   *  episode duration, end date, country, rating, mean score, favourites, hashtag, producers, synonyms,
   *  rankings, and non-streaming links. */
  export let media = null
  export let alt = null
  export let hasSpoiler = false
  /** The show's extra details (anilistClient.detailsExtra), still loading or loaded. */
  export let extra = null

  const countryMap = {
    JP: 'Japan',
    KR: 'South Korea',
    US: 'United States',
    CN: 'China',
    HK: 'Hong Kong',
    TW: 'Taiwan'
  }

  /** @param {string} value */
  function words (value) {
    const text = String(value).replace(/_/g, ' ').toLowerCase()
    return text.charAt(0).toUpperCase() + text.slice(1)
  }

  function seasonOf (media) {
    const seasonYear = media?.seasonYear || media?.startDate?.year || (media?.status === 'RELEASING' && currentYear)
    const season = media?.season ? words(media.season) : null
    if (season || seasonYear) return [season, seasonYear].filter(Boolean).join(' ')
    return media?.status === 'NOT_YET_RELEASED' ? 'In production' : null
  }

  // Studios returned by user lists are broken, so the studio comes from the separately loaded whole show; the first one listed
  // is taken as the main studio.
  let studio = null
  let studioFor = null
  $: loadStudio(media, alt)
  async function loadStudio (show, altPromise) {
    const id = show?.id
    if (studioFor !== id) studio = null
    studioFor = id
    let full = null
    try { full = (await altPromise)?.data?.Media } catch { full = null }
    if (studioFor !== id) return
    studio = full?.studios?.nodes?.map(node => node.name)?.[0] || show?.studios?.nodes?.map(node => node.name)?.[0] || null
  }

  $: genres = media?.genres || []
  $: spoilers = $settings.spoilers
  $: completed = media?.mediaListEntry?.status === 'COMPLETED'
  $: tags = (media?.tags || []).filter(tag => !(hasSpoiler && ((tag.isGeneralSpoiler && ['strict', 'hermit'].includes(spoilers)) || (tag.isMediaSpoiler && ['moderate', 'strict', 'hermit'].includes(spoilers)))))

  let allTags = false
  let revealedSpoilers = new Set()
  let tagsFor = null
  $: if (media?.id !== tagsFor) {
    tagsFor = media?.id
    allTags = false
    revealedSpoilers = new Set()
  }

  function revealSpoiler (name) {
    revealedSpoilers = new Set([...revealedSpoilers, name])
  }

  // The rest of AniList's facts, behind "More details".
  let more = false
  let extraData = null
  let extraFor = null
  $: loadExtra(extra, media?.id)
  async function loadExtra (promise, id) {
    if (extraFor !== id) {
      extraData = null
      more = false
    }
    extraFor = id
    let data = null
    try { data = (await promise)?.data?.extra } catch { data = null }
    if (extraFor === id) extraData = data || null
  }

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  /** A date AniList may know only in part: "Oct 4, 2026", "Oct 2026" or "2026". @param {{ year?: number, month?: number, day?: number } | null | undefined} date */
  function dateWords (date) {
    if (!date?.year) return null
    if (!date.month) return String(date.year)
    return date.day ? `${MONTHS[date.month - 1]} ${date.day}, ${date.year}` : `${MONTHS[date.month - 1]} ${date.year}`
  }
  /** @param {string} value */
  const titleWords = (value) => String(value || '').replace(/_/g, ' ').toLowerCase().replace(/(^|\s)\S/g, (letter) => letter.toUpperCase())
  /** "#42 Highest Rated Fall 2026". @param {any} ranking */
  function rankingWords (ranking) {
    const when = ranking.allTime ? [] : [ranking.season && titleWords(ranking.season), ranking.year].filter(Boolean)
    return [`#${ranking.rank}`, titleWords(ranking.context), ...when].join(' ')
  }

  // Score, format, episodes/length, airing status, and popularity on one compact headline bar.
  $: stats = statsFor(media, hasSpoiler, spoilers)
  function statsFor (show, spoiler, level) {
    if (!show) return []
    const list = []
    if (show.averageScore && (!spoiler || !['strict', 'hermit'].includes(level))) {
      list.push({ key: 'score', icon: TrendingUp, text: Helper.formatScore(show.averageScore), title: 'Average score', strong: true })
    }
    if (show.format) list.push({ key: 'format', text: formatMap[show.format] })
    if (show.episodes !== 1) {
      const maxEp = getMediaMaxEp(show)
      list.push({ key: 'episodes', text: maxEp ? `${maxEp} ep` : 'Ep. unknown' })
    } else if (show.duration) {
      list.push({ key: 'length', text: `${show.duration} min` })
    }
    if (show.status) {
      list.push({ key: 'status', text: words(show.status), airing: show.status === 'RELEASING' })
    }
    if (show.popularity != null) {
      const scorers = show.averageScore && show.stats?.scoreDistribution && (!spoiler || !['moderate', 'strict', 'hermit'].includes(level))
      list.push({ key: 'popularity', icon: Users, text: Number(show.popularity).toLocaleString(), title: scorers ? `Popularity\n${anilistClient.reviews(show)} people scored it` : 'Popularity' })
    }
    return list
  }

  // The scores, and the rankings made from them, are hidden exactly where the page hides the show's score.
  $: scoreHidden = hasSpoiler && ['strict', 'hermit'].includes(spoilers)
  $: season = seasonOf(media)
  $: startDate = dateWords(media?.startDate)
  $: endDate = dateWords(media?.endDate)
  $: studioEdges = extraData?.studios?.edges || []
  $: mainStudios = [...new Set(studioEdges.filter(edge => edge?.isMain && edge.node?.name).map(edge => edge.node.name))]
  $: topStudios = mainStudios.length ? mainStudios : (studio ? [studio] : [])
  $: producers = [...new Set(studioEdges.filter(edge => !edge?.isMain && edge?.node?.name && !topStudios.includes(edge.node.name)).map(edge => edge.node.name))]
  $: ({ shortRomaji: shortSynonyms, other: otherSynonyms } = splitSynonyms(media))

  // 4 core facts form a balanced single row on desktop/TV and a clean symmetric 2x2 grid on mobile.
  $: facts = [
    { label: 'Season', value: season },
    { label: topStudios.length > 1 ? 'Studios' : 'Studio', value: topStudios.join(', ') },
    { label: 'Source', value: media?.source && words(media.source) },
    { label: 'Start Date', value: startDate && startDate !== season ? startDate : null }
  ].filter(fact => fact.value)

  $: moreFacts = [
    { label: 'Episode Duration', value: media?.episodes !== 1 && media?.duration ? `${media.duration} min` : null },
    { label: 'End Date', value: endDate && endDate !== startDate ? endDate : null },
    { label: 'Country', value: countryMap[media?.countryOfOrigin] },
    { label: 'Rated', value: media?.isAdult === true ? '18+' : null },
    { label: 'Mean Score', value: !scoreHidden && extraData?.meanScore && extraData.meanScore !== media?.averageScore ? Helper.formatScore(extraData.meanScore) : null },
    { label: 'Favourites', value: extraData?.favourites != null ? Number(extraData.favourites).toLocaleString() : null },
    { label: 'Hashtag', value: extraData?.hashtag }
  ].filter(fact => fact.value)
  $: rankings = (extraData?.rankings || []).filter(ranking => ranking?.rank && ranking.context && !(scoreHidden && ranking.type === 'RATED'))
  const STREAMING_SITE_RE = /^(?:crunchyroll|netflix|hulu|hidive|amazon|prime video|disney\+?|funimation|bilibili|hbo max|max|apple tv\+?|tubi|peacock|adn|wakanim|viki|iqiyi|wetv|bahamut|muse|ani-one|abema|nicovideo|niconico|d anime|danime|unext|u-next|lemino|fod|tver|bandai channel|rakuten|vrv|retrocrush|asian crush|midnight pulp|plex|pluto|roku|youtube|vimeo|dailymotion|b-ch|telasa|hulu japan|wowow|dmm tv)$/i

  $: links = SUPPORTS.isTV ? [] : infoLinks(extraData?.externalLinks || media?.externalLinks)
  /** The show's non-streaming external links (official site, social, info), one per URL. @param {any[] | undefined} list */
  function infoLinks (list) {
    const out = []
    for (const link of Array.isArray(list) ? list : []) {
      const url = String(link?.url || '')
      const site = String(link?.site || '').trim()
      if (String(link?.type || '').toUpperCase() === 'STREAMING') continue
      if (STREAMING_SITE_RE.test(site)) continue
      if (!/^https?:\/\//i.test(url) || !site || out.some(kept => kept.url === url)) continue
      out.push({ url, site, language: link.language || null })
    }
    // Two links to the same site are told apart by their language.
    return out.map(link => ({ ...link, label: link.language && out.filter(other => other.site === link.site).length > 1 ? `${link.site} (${link.language})` : link.site }))
  }
  $: allSynonyms = [...shortSynonyms, ...otherSynonyms]
  $: wideFacts = [
    { label: producers.length > 1 ? 'Producers' : 'Producer', text: producers.join(', ') },
    { label: allSynonyms.length > 1 ? 'Synonyms' : 'Synonym', text: allSynonyms.join(' · ') }
  ].filter(fact => fact.text)
  $: hasMore = !!(moreFacts.length || wideFacts.length || rankings.length || links.length)
  $: hasTop = !!(stats.length || facts.length || genres.length || tags.length)
</script>

{#if hasTop || hasMore}
  <div class='about bg-dark-light'>
    {#if stats.length}
      <ul class='stats d-flex flex-row flex-wrap align-items-center m-0'>
        {#each stats as stat (stat.key)}
          <li class='stat d-flex align-items-center' class:score={stat.key === 'score'} title={stat.title}>
            {#if stat.airing}<span class='airing-dot' aria-hidden='true'></span>{/if}
            {#if stat.icon}<svelte:component this={stat.icon} size='1.4rem' class='mr-5 stat-icon' />{/if}
            <span class:text-white={stat.strong || stat.airing} class:font-weight-bold={stat.strong} class:font-weight-semi-bold={stat.airing}>{stat.text}</span>
          </li>
        {/each}
      </ul>
    {/if}
    {#if facts.length}
      <div class='facts-clip' class:split={stats.length}>
        <dl class='facts'>
          {#each facts as fact (fact.label)}
            <div class='fact'>
              <dt>{fact.label}</dt>
              <dd class='select-all'>{fact.value}</dd>
            </div>
          {/each}
        </dl>
      </div>
    {/if}
    {#if genres.length || tags.length}
      <div class='meta-tags' class:split={stats.length || facts.length}>
        {#if genres.length}
          <div class='genre-strip'>
            {#each genres as genre (genre)}
              <span class='genre-chip select-all'>{genre}</span>
            {/each}
          </div>
        {/if}
        {#if tags.length}
          <button type='button' class='tags-toggle not-reactive pointer' aria-expanded={allTags} use:click={() => { allTags = !allTags }}>
            <span>Tags</span>
            <span class='tags-count'>({tags.length})</span>
            <span class='chevron d-inline-flex ml-auto' class:up={allTags} aria-hidden='true'><ChevronDown size='1.5rem' /></span>
          </button>
          {#if allTags}
            <div class='tag-grid' transition:slide={{ duration: 160 }}>
              {#each tags as tag (tag.name)}
                {@const spoiler = !!(tag.isGeneralSpoiler || tag.isMediaSpoiler)}
                {@const blurred = spoiler && !completed && !revealedSpoilers.has(tag.name)}
                {#if blurred}
                  <button type='button' class='tag-row spoiler pointer' title={'Spoiler tag\nClick to reveal'} aria-label='Reveal spoiler tag' use:click={() => revealSpoiler(tag.name)}>
                    <EyeOff size='1.25rem' class='spoiler-icon' />
                    <span class='tag-name text-spoiler'>{tag.name}</span>
                  </button>
                {:else}
                  <div class='tag-row select-all' style='--share: {tag.rank ?? 0}%' title={spoiler ? 'Spoiler tag' : undefined}>
                    <span class='tag-name'>{tag.name}</span>
                    {#if tag.rank != null}<span class='tag-share'>{tag.rank}%</span>{/if}
                  </div>
                {/if}
              {/each}
            </div>
          {/if}
        {/if}
      </div>
    {/if}
    {#if hasMore}
      {#if more}
        <div id='about-more' class='more-panel' class:split={hasTop} transition:slide={{ duration: 180 }}>
          {#if moreFacts.length}
            <dl class='more-grid'>
              {#each moreFacts as fact (fact.label)}
                <div class='more-fact'>
                  <dt>{fact.label}</dt>
                  <dd class='select-all'>{fact.value}</dd>
                </div>
              {/each}
            </dl>
          {/if}
          {#each wideFacts as fact (fact.label)}
            <div class='more-row'>
              <div class='row-label'>{fact.label}</div>
              <div class='row-text select-all'>{fact.text}</div>
            </div>
          {/each}
          {#if rankings.length}
            <div class='more-row'>
              <div class='row-label'>Rankings</div>
              <div class='row-chips'>
                {#each rankings as ranking (ranking.id)}
                  <span class='rank select-all'>{rankingWords(ranking)}</span>
                {/each}
              </div>
            </div>
          {/if}
          {#if links.length}
            <div class='more-row'>
              <div class='row-label'>Links</div>
              <div class='row-chips'>
                {#each links as link (link.url)}
                  <button type='button' class='link pointer' title={SUPPORTS.isPhone ? `Open ${link.label}` : 'Copy link (right-click opens the site)'} use:click={() => SUPPORTS.isPhone ? COMMON.openURI(link.url) : copyToClipboard(link.url, 'the link')} on:contextmenu|preventDefault={() => COMMON.openURI(link.url)}>{link.label}</button>
                {/each}
              </div>
            </div>
          {/if}
        </div>
      {/if}
      <button type='button' class='more-toggle not-reactive pointer d-flex align-items-center justify-content-center w-full' class:split={more || hasTop} aria-expanded={more} aria-controls='about-more' use:click={() => { more = !more }}>
        <span>{more ? 'Less details' : 'More details'}</span>
        <span class='chevron d-inline-flex' class:up={more} aria-hidden='true'><ChevronDown size='1.5rem' /></span>
      </button>
    {/if}
  </div>
{/if}

<style>
  .about {
    overflow: hidden;
    border-radius: var(--base-border-radius, .4rem);
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.06);
  }
  /* Compact headline stats bar: score badge + format, episodes, airing status, popularity on one tight line. */
  .stats {
    list-style: none;
    row-gap: .4rem;
    padding: .95rem 1.4rem;
    font-size: 1.35rem;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.78);
  }
  .stat {
    margin: 0;
    min-height: 2.5rem;
  }
  .stat + .stat::before {
    content: '';
    width: .35rem;
    height: .35rem;
    margin: 0 .9rem;
    border-radius: 50%;
    background: hsla(var(--white-color-hsl), 0.28);
  }
  .stat.score {
    padding: 0 .85rem;
    border-radius: var(--base-border-radius, .4rem);
    background: hsla(var(--white-color-hsl), 0.1);
  }
  .stat.score + .stat {
    margin-left: 1rem;
  }
  .stat.score + .stat::before {
    display: none;
  }
  .stats :global(.stat-icon) {
    opacity: .72;
  }
  /* Compact symmetric grid: 4 equal columns on desktop/TV, symmetric 2x2 on narrow/phone. */
  .facts-clip {
    overflow: hidden;
  }
  .facts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
    margin: 0 0 calc(var(--base-border-width, 1px) * -1) calc(var(--base-border-width, 1px) * -1);
  }
  @media (max-width: 576px) {
    .facts {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  .fact {
    min-width: 0;
    padding: .95rem 1.35rem 1.05rem;
    border-left: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.06);
    border-bottom: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.06);
  }
  .fact dt, .more-fact dt, .row-label {
    font-size: 1.05rem;
    font-weight: 600;
    letter-spacing: .07em;
    line-height: 1.3;
    text-transform: uppercase;
    color: hsla(var(--white-color-hsl), 0.45);
  }
  .fact dd {
    display: flex;
    align-items: center;
    margin: .2rem 0 0;
    font-size: 1.4rem;
    font-weight: 600;
    line-height: 1.3;
    color: hsl(var(--white-color-hsl));
    overflow-wrap: anywhere;
  }
  /* A show that is airing now. */
  .airing-dot {
    flex: none;
    width: .65rem;
    height: .65rem;
    margin-right: .55rem;
    border-radius: 50%;
    background: var(--success-color);
  }
  /* A hairline over a part of the panel that has another part above it. */
  .split {
    border-top: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.06);
  }

  /* Unified mobile-style genres + collapsible tags grid across PC, TV, and Phone (rectangular design tokens). */
  .meta-tags {
    padding: 1.15rem 1.4rem;
  }
  .genre-strip {
    display: flex;
    flex-wrap: wrap;
    gap: .6rem;
  }
  .genre-chip {
    display: inline-flex;
    align-items: center;
    height: 2.8rem;
    padding: 0 1.1rem;
    border-radius: var(--base-border-radius, .4rem);
    background: var(--dark-color-very-light);
    color: hsl(var(--white-color-hsl));
    font-size: 1.25rem;
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
  }
  .tags-toggle {
    display: flex;
    align-items: center;
    gap: .65rem;
    width: 100%;
    height: 3.4rem;
    margin-top: .9rem;
    padding: 0 1rem 0 1.2rem;
    border: 0;
    border-radius: var(--base-border-radius, .4rem);
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.9);
    font-size: 1.3rem;
    font-weight: 600;
    text-align: left;
    transition: background-color .15s ease, color .15s ease;
  }
  .tags-toggle:hover, .tags-toggle:focus-visible {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .genre-strip:empty + .tags-toggle,
  .meta-tags > .tags-toggle:first-child {
    margin-top: 0;
  }
  .tags-count {
    color: hsla(var(--white-color-hsl), 0.5);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
  }
  .tag-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(17rem, 1fr));
    gap: .6rem;
    margin-top: .75rem;
  }
  .tag-row {
    position: relative;
    display: flex;
    align-items: center;
    gap: .65rem;
    min-width: 0;
    height: 3.1rem;
    padding: 0 1rem;
    border: 0;
    border-radius: var(--base-border-radius, .4rem);
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.85);
    font-size: 1.25rem;
    text-align: left;
    overflow: hidden;
    transition: background-color .15s ease, color .15s ease;
  }
  /* How much of the show the tag is, as a thin bar along the row's foot. */
  .tag-row::after {
    content: '';
    position: absolute;
    left: 0;
    bottom: 0;
    width: var(--share, 0%);
    height: .2rem;
    background: hsla(var(--white-color-hsl), 0.22);
  }
  .tag-row.spoiler {
    border: var(--base-border-width, 1px) dashed hsla(var(--white-color-hsl), 0.16);
  }
  .tag-row.spoiler:hover, .tag-row.spoiler:focus-visible {
    background: var(--gray-color-light);
  }
  .tag-name {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tag-share {
    flex-shrink: 0;
    font-size: 1.15rem;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.45);
  }
  .tag-row.spoiler :global(.spoiler-icon) {
    flex: none;
    opacity: .55;
  }

  /* The rest of the show's facts behind "More details". */
  .more-panel {
    display: grid;
    gap: 1.6rem;
    padding: 1.5rem 1.4rem;
  }
  .more-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
    gap: 1.4rem 1.6rem;
    margin: 0;
  }
  .more-fact, .more-row {
    min-width: 0;
  }
  .more-fact dd {
    margin: .3rem 0 0;
    font-size: 1.4rem;
    font-weight: 600;
    line-height: 1.35;
    font-variant-numeric: tabular-nums;
    color: hsl(var(--white-color-hsl));
    overflow-wrap: anywhere;
  }
  .row-text {
    margin-top: .3rem;
    font-size: 1.4rem;
    line-height: 1.5;
    color: hsla(var(--white-color-hsl), 0.85);
    overflow-wrap: anywhere;
  }
  .row-chips {
    display: flex;
    flex-wrap: wrap;
    gap: .6rem;
    margin-top: .7rem;
  }
  .rank, .link {
    display: inline-flex;
    align-items: center;
    min-height: 2.8rem;
    padding: .4rem 1rem;
    border: 0;
    border-radius: var(--base-border-radius, .4rem);
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.82);
    font-size: 1.25rem;
    line-height: 1.3;
    font-variant-numeric: tabular-nums;
  }
  .link {
    font-weight: 500;
    transition: background-color .15s ease, color .15s ease;
  }
  .link:hover, .link:focus-visible {
    color: hsl(var(--white-color-hsl));
    background: var(--gray-color-light);
  }
  /* The fold's own line at the foot of the panel. */
  .more-toggle {
    gap: .6rem;
    height: 3.8rem;
    padding: 0;
    border-width: 0;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.55);
    font-size: 1.25rem;
    font-weight: 500;
    line-height: 1;
    transition: background-color .15s ease, color .15s ease;
  }
  .more-toggle.split {
    border-top: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.06);
  }
  .more-toggle:hover, .more-toggle:focus-visible {
    color: hsl(var(--white-color-hsl));
    background: hsla(var(--white-color-hsl), 0.04);
  }
  .chevron {
    transition: rotate .2s ease;
  }
  .chevron.up {
    rotate: 180deg;
  }

  /* Native Android TV: readable sofa sizing + crisp rectangular solid-white focus surfaces. */
  :global(:root.tv) .fact { min-width: auto; }
  :global(:root.tv) .fact dt,
  :global(:root.tv) .more-fact dt { white-space: nowrap; }
  :global(:root.tv) .fact dt,
  :global(:root.tv) .more-fact dt,
  :global(:root.tv) .row-label,
  :global(:root.tv) .genre-chip,
  :global(:root.tv) .tags-toggle,
  :global(:root.tv) .tag-row,
  :global(:root.tv) .tag-share,
  :global(:root.tv) .rank,
  :global(:root.tv) .link,
  :global(:root.tv) .more-toggle { font-size: 1.35rem; }
  :global(:root.tv) .more-grid { grid-template-columns: repeat(auto-fill, minmax(17rem, 1fr)); }
  :global(:root.tv) .tags-toggle,
  :global(:root.tv) .tag-row.spoiler,
  :global(:root.tv) .link,
  :global(:root.tv) .more-toggle {
    transition: background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .tags-toggle:focus,
  :global(:root.tv) .tag-row.spoiler:focus,
  :global(:root.tv) .link:focus,
  :global(:root.tv) .more-toggle:focus {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: none !important;
    transform: none !important;
  }
  :global(:root.tv) .tags-toggle:focus .tags-count {
    color: rgba(14, 16, 21, 0.65) !important;
  }
  :global(:root.tv) .tags-toggle:focus :global(svg),
  :global(:root.tv) .tag-row.spoiler:focus :global(svg),
  :global(:root.tv) .link:focus :global(svg),
  :global(:root.tv) .more-toggle:focus :global(svg) {
    color: var(--tv-ink-focus, #0e1015) !important;
    opacity: 1;
  }

  @media (pointer: coarse) {
    .fact dt, .more-fact dt, .row-label { font-size: 1.3rem; }
    .fact { min-width: auto; }
    .fact dt { white-space: nowrap; }
    .more-grid { grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr)); }
    .rank, .link, .more-toggle { font-size: 1.3rem; }
    .link, .more-toggle { height: auto; min-height: var(--button-height); }
  }

  /* Android Phone (:root.phone): compact borderless card matching mobile app proportions. */
  :global(:root.phone) .about {
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
  }
  :global(:root.phone) .stats {
    padding: 8px 11px;
    font-size: 12.5px;
    row-gap: 4px;
  }
  :global(:root.phone) .stat {
    min-height: 22px;
  }
  :global(:root.phone) .stat + .stat::before {
    margin: 0 7px;
  }
  :global(:root.phone) .facts {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  :global(:root.phone) .fact {
    padding: 7px 11px;
  }
  :global(:root.phone) .fact dt,
  :global(:root.phone) .more-fact dt,
  :global(:root.phone) .row-label {
    font-size: 9.5px;
  }
  :global(:root.phone) .fact dd,
  :global(:root.phone) .more-fact dd {
    font-size: 12.5px;
    margin-top: 1px;
  }
  :global(:root.phone) .meta-tags {
    padding: 10px 11px;
  }
  :global(:root.phone) .genre-strip {
    gap: 6px;
  }
  :global(:root.phone) .genre-chip {
    height: 26px;
    padding: 0 10px;
    font-size: 12px;
  }
  :global(:root.phone) .tags-toggle {
    height: 32px;
    margin-top: 8px;
    padding: 0 8px 0 10px;
    font-size: 12.5px;
  }
  :global(:root.phone) .tag-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 5px;
    margin-top: 6px;
  }
  :global(:root.phone) .tag-row {
    height: 28px;
    padding: 0 8px;
    font-size: 11.5px;
  }
  :global(:root.phone) .tag-share {
    font-size: 10.5px;
  }
  :global(:root.phone) .more-panel {
    padding: 10px 11px;
    gap: 10px;
  }
  :global(:root.phone) .more-toggle {
    height: 32px;
    min-height: 32px;
    font-size: 12px;
  }
  :global(:root.phone) .rank,
  :global(:root.phone) .link {
    min-height: 26px;
    padding: 3px 8px;
    font-size: 11.5px;
  }
</style>
