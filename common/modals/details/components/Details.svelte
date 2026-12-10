<script>
  import { anilistClient, currentYear } from '@/modules/providers/anilist/anilist.js'
  import Helper from '@/modules/providers/helper.js'
  import { settings } from '@/modules/settings.js'
  import { formatMap, getMediaMaxEp } from '@/modules/anime/anime.js'
  import { splitSynonyms } from '@/modules/anime/shortRomajiSynonyms.js'
  import { click } from '@/modules/lib/click.js'
  import { COMMON } from '@/modules/bridge.js'
  import { smoothSlide as slide } from '@/modules/motion.js'
  import { EyeOff, ChevronDown, TrendingUp, Users } from 'lucide-svelte'

  /** The show's facts, genres and tags in one panel under the hero: the facts as equal cells across its whole width (a small
   * label over the value: season, studio, source, start date), then a single non-wrapping row of filled genre chips, recessed
   * preview tags and a "+N" expander that reveals the full ranked tag grid with share bars. Under them, "More details" opens
   * the remaining non-duplicate AniList facts: episode duration, end date, country, distinct mean score, favourites, hashtag,
   * producers, synonyms, rankings and official links. */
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
  /** How many genres + preview tags fit on the single collapsed row alongside "+N". */
  let genreFit = null
  let tagFit = 0
  $: if (media?.id !== tagsFor) {
    tagsFor = media?.id
    allTags = false
    revealedSpoilers = new Set()
    genreFit = null
    tagFit = 0
  }
  $: previewableTags = tags.filter((t) => completed || !(t.isGeneralSpoiler || t.isMediaSpoiler))
  $: shownGenres = allTags || genreFit == null ? genres : genres.slice(0, genreFit)
  $: shownInlineTags = allTags ? [] : previewableTags.slice(0, tagFit)
  $: hiddenChipCount = Math.max(0, (genres.length - shownGenres.length) + (tags.length - shownInlineTags.length))

  /**
   * Measures the single collapsed Genres + Tags row so genres, preview tags (in a recessed style),
   * and the "+N" expander always fit strictly on ONE line without wrapping across PC, TV, and phone.
   */
  function watchMetaChips (row, params) {
    let current = params
    let stopped = false

    const measure = () => {
      if (stopped || !row?.isConnected) return
      const genreList = current?.genres || []
      const previewTags = current?.previewTags || []
      const allCount = (current?.totalTags || 0) + genreList.length
      const width = Math.floor(row.getBoundingClientRect().width || row.clientWidth)
      if (width <= 0) return

      const style = getComputedStyle(row)
      const gap = parseFloat(style.columnGap) || 6
      const scope = [...row.classList].filter((c) => c !== 'meta-chip-row' && c !== 'expanded' && c !== 'position-relative')
      const probe = document.createElement('div')
      probe.setAttribute('aria-hidden', 'true')
      probe.style.cssText = `position:absolute;top:0;left:0;width:max-content;visibility:hidden;pointer-events:none;white-space:nowrap;display:flex;gap:${gap}px`

      const makeChip = (cls, text) => {
        const el = document.createElement('span')
        el.className = [...cls, ...scope].join(' ')
        el.textContent = text
        probe.append(el)
        return el
      }

      const genreEls = genreList.map((g) => makeChip(['genre-chip'], g))
      const tagEls = previewTags.slice(0, 12).map((t) => makeChip(['inline-tag-chip'], t.name))
      const moreEl = makeChip(['chip-more'], `+${Math.max(1, allCount)}`)
      const chevProbe = document.createElement('span')
      chevProbe.style.cssText = 'flex:none;width:1.3rem;height:1.3rem'
      moreEl.append(chevProbe)

      let gFit = 0
      let tFit = 0
      try {
        row.append(probe)
        const moreW = Math.ceil(moreEl.getBoundingClientRect().width) + 2
        const gWidths = genreEls.map((el) => Math.ceil(el.getBoundingClientRect().width))
        const tWidths = tagEls.map((el) => Math.ceil(el.getBoundingClientRect().width))

        const totalAllTags = current?.totalTags || 0
        let used = 0
        let count = 0
        for (let i = 0; i < gWidths.length; i += 1) {
          const next = used + (count > 0 ? gap : 0) + gWidths[i]
          const remainingAfter = (gWidths.length - 1 - i) + totalAllTags
          const reserve = remainingAfter > 0 ? gap + moreW : 0
          if (count > 0 && next + reserve > width) break
          used = next
          count += 1
          gFit += 1
        }
        // Only add inline preview tags if all genres fit on the row.
        if (gFit === gWidths.length) {
          for (let i = 0; i < tWidths.length; i += 1) {
            const next = used + (count > 0 ? gap : 0) + tWidths[i]
            const remainingAfter = totalAllTags - (i + 1)
            const reserve = remainingAfter > 0 ? gap + moreW : 0
            if (next + reserve > width) break
            used = next
            count += 1
            tFit += 1
          }
        }
      } finally {
        probe.remove()
      }
      if (gFit !== genreFit) genreFit = gFit
      if (tFit !== tagFit) tagFit = tFit
    }

    const resizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => measure())
    resizes?.observe(row)
    requestAnimationFrame(measure)
    if (typeof document !== 'undefined' && document.fonts) {
      document.fonts.ready.then(() => { if (!stopped) measure() })
    }
    return {
      update (nextParams) {
        current = nextParams
        requestAnimationFrame(measure)
      },
      destroy () {
        stopped = true
        resizes?.disconnect()
      }
    }
  }

  function revealSpoiler (name) {
    revealedSpoilers = new Set([...revealedSpoilers, name])
  }

  // The rest of AniList's facts, behind "More details". What the page's copy of the show has is shown at once; the rest (mean
  // score, favourites, producers, rankings, hashtag, links) joins it when the extra details arrive.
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

  // Score, format, episodes or length, and popularity on one headline bar at the top of the metadata panel; spoiler settings
  // hide the score (strict, hermit) and, on popularity hover, how many people scored the show (moderate, strict, hermit).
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

  // 4 core facts form a balanced single row on desktop and a clean symmetric 2x2 grid on mobile (zero orphan blank space).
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
  $: links = infoLinks(extraData?.externalLinks || media?.externalLinks)
  /** The show's external links (official, social, info, and official streams), one per URL. @param {any[] | undefined} list */
  function infoLinks (list) {
    const out = []
    for (const link of Array.isArray(list) ? list : []) {
      const url = String(link?.url || '')
      const site = String(link?.site || '').trim()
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
              <dd class='select-all'>{#if fact.airing}<span class='airing-dot' aria-hidden='true'></span>{/if}{fact.value}</dd>
            </div>
          {/each}
        </dl>
      </div>
    {/if}
    {#if genres.length || tags.length}
      <!-- Genres and preview tags share ONE single row (genres filled, tags recessed), with "+N" expanding the ranked tag grid below. -->
      <div class='meta-chips-wrap' class:split={stats.length || facts.length}>
        <div
          class='meta-chip-row position-relative'
          class:expanded={allTags}
          use:watchMetaChips={{ id: media?.id, genres, previewTags: previewableTags, totalTags: tags.length }}
        >
          {#each shownGenres as genre (genre)}
            <span class='genre-chip select-all'>{genre}</span>
          {/each}
          {#each shownInlineTags as tag (tag.name)}
            <span class='inline-tag-chip select-all'>{tag.name}</span>
          {/each}
          {#if allTags || hiddenChipCount > 0}
            <button
              type='button'
              class='chip-more not-reactive pointer'
              aria-expanded={allTags}
              on:click={() => { allTags = !allTags }}
            >
              <span>{allTags ? 'Less' : `+${hiddenChipCount}`}</span>
              <ChevronDown size='1.3rem' class={allTags ? 'chip-chev up' : 'chip-chev'} />
            </button>
          {/if}
        </div>
        {#if allTags && tags.length}
          <div class='tag-grid' transition:slide={{ duration: 160 }}>
            {#each tags as tag (tag.name)}
              {@const spoiler = !!(tag.isGeneralSpoiler || tag.isMediaSpoiler)}
              {@const blurred = spoiler && !completed && !revealedSpoilers.has(tag.name)}
              {#if blurred}
                <button type='button' class='tag-row spoiler pointer' title={'Spoiler tag\nClick to reveal'} aria-label='Reveal spoiler tag' on:click={() => revealSpoiler(tag.name)}>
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
                  <button type='button' class='link pointer' title={`Open ${link.label}`} use:click={() => COMMON.openURI(link.url)}>{link.label}</button>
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
    border-radius: .6rem;
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.06);
  }
  /* Compact headline stats bar: score badge + format, episodes, airing status, popularity on one tight line. */
  .stats {
    list-style: none;
    row-gap: .4rem;
    padding: .9rem 1.4rem;
    font-size: 1.35rem;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.78);
  }
  .stat {
    margin: 0;
    min-height: 2.4rem;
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
  /* Compact symmetric grid: 4 equal columns on desktop, symmetric 2x2 on narrow/phone (zero empty half-row bloat). */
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
    padding: .9rem 1.3rem 1rem;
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
  /* Single-row genres + recessed preview tags with "+N" expanding the ranked tag grid below. */
  .meta-chips-wrap {
    padding: 1rem 1.4rem;
  }
  .meta-chip-row {
    display: flex;
    flex-wrap: nowrap;
    align-items: center;
    gap: .6rem;
    overflow: hidden;
  }
  .meta-chip-row.expanded {
    flex-wrap: wrap;
    overflow: visible;
  }
  .genre-chip {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    height: 2.7rem;
    padding: 0 1.05rem;
    border-radius: var(--base-border-radius, .4rem);
    background: var(--gray-color-light);
    color: #ffffff;
    font-size: 1.25rem;
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
  }
  .inline-tag-chip {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    height: 2.7rem;
    padding: 0 .95rem;
    border-radius: var(--base-border-radius, .4rem);
    background: var(--dark-color);
    color: hsla(var(--white-color-hsl), 0.72);
    font-size: 1.25rem;
    font-weight: 500;
    line-height: 1;
    white-space: nowrap;
  }
  .chip-more {
    display: inline-flex;
    align-items: center;
    gap: .35rem;
    flex-shrink: 0;
    height: 2.7rem;
    padding: 0 .95rem;
    border: 0;
    border-radius: var(--base-border-radius, .4rem);
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.86);
    font-size: 1.25rem;
    font-weight: 600;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    outline: none;
    scale: 1 !important;
    transition: background-color .14s ease, color .14s ease;
  }
  .chip-more:hover,
  .chip-more:focus-visible {
    background: var(--gray-color-light);
    color: #ffffff;
  }
  .chip-more:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none;
  }
  .chip-more :global(.chip-chev) {
    opacity: 0.72;
    transition: rotate 0.16s ease;
  }
  .chip-more :global(.chip-chev.up) {
    rotate: 180deg;
  }
  .tag-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(17.5rem, 1fr));
    gap: .6rem;
    margin-top: 1rem;
  }
  @media (max-width: 576px) {
    .tag-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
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
    color: hsla(var(--white-color-hsl), 0.84);
    font-size: 1.25rem;
    text-align: left;
    overflow: hidden;
    scale: 1 !important;
    transition: background-color .14s ease, color .14s ease;
  }
  /* How much of the show the tag is, as a thin bar along the row's foot. */
  .tag-row::after {
    content: '';
    position: absolute;
    left: 0;
    bottom: 0;
    width: var(--share, 0%);
    height: 2px;
    background: hsla(var(--white-color-hsl), 0.24);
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
    color: hsla(var(--white-color-hsl), 0.48);
  }
  .tag-row.spoiler:hover,
  .tag-row.spoiler:focus-visible {
    background: var(--gray-color-light);
    color: #ffffff;
  }
  .tag-row.spoiler :global(.spoiler-icon) {
    flex: none;
    opacity: .6;
  }
  /* The rest of the show's facts: the same small label over its value as the top line, in as many columns as fit; the longer
     ones (studios, producers, other names, rankings, links) each on a line of their own. */
  .more-panel {
    display: grid;
    gap: 1.8rem;
    padding: 1.8rem;
  }
  .more-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
    gap: 1.6rem 1.8rem;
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
    background: hsla(var(--white-color-hsl), 0.06);
    color: hsla(var(--white-color-hsl), 0.8);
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
    background: hsla(var(--white-color-hsl), 0.12);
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
  /* A TV: the small capitals over each fact read from a sofa (10.6 pixels at 960). */
  :global(:root.tv) .fact dt, :global(:root.tv) .more-fact dt, :global(:root.tv) .row-label { font-size: 1.3rem; }
  /*
   * A touch screen and a TV: the small capitals over each fact and a tag's share read at arm's length, each label still on one
   * line (a cell is at least as wide as its label), and the spoiler and "more" chips are big enough for a thumb (review of 4 Dec).
   */
  @media (pointer: coarse) {
    .fact dt, .more-fact dt, .row-label { font-size: 1.3rem; }
    .fact { min-width: auto; }
    .fact dt { white-space: nowrap; }
    .more-grid { grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr)); }
    .tag-share { font-size: 1.25rem; }
    .chip-more { min-height: 3.4rem; }
    /* The rankings, the site links and the "More details" switch readable on a phone, the links and the switch big enough for a thumb (review of 4 Dec). */
    .rank, .link, .more-toggle { font-size: 1.3rem; }
    .link, .more-toggle { height: auto; min-height: var(--button-height); }
  }
  :global(:root.tv) .fact { min-width: auto; }
  :global(:root.tv) .fact dt { white-space: nowrap; }
  :global(:root.tv) .more-grid { grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr)); }
  :global(:root.tv) .tag-share { font-size: 1.25rem; }
  @media (hover: none) and (pointer: none) {
    .fact dt, .more-fact dt, .row-label { font-size: 1.3rem; }
    .fact { min-width: auto; }
    .fact dt { white-space: nowrap; }
    .more-grid { grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr)); }
    .tag-share { font-size: 1.25rem; }
  }
  /* A TV: the labels over the facts, the genre and tag chips and a tag's share at the TV's text size (13 pixels at 960), each
     label still on one line ("Episode Duration" keeps a column wide enough; review of 4 Dec). The rankings, the site links and
     the "More details" switch too (review of 4 Dec). */
  :global(:root.tv) .fact dt, :global(:root.tv) .more-fact dt, :global(:root.tv) .row-label, :global(:root.tv) .genre-chip, :global(:root.tv) .inline-tag-chip, :global(:root.tv) .chip-more, :global(:root.tv) .tag-row, :global(:root.tv) .tag-share, :global(:root.tv) .rank, :global(:root.tv) .link, :global(:root.tv) .more-toggle { font-size: 1.35rem; }
  :global(:root.tv) .more-fact dt { white-space: nowrap; }
  :global(:root.tv) .more-grid { grid-template-columns: repeat(auto-fill, minmax(17rem, 1fr)); }
  :global(:root.tv) .genre-chip,
  :global(:root.tv) .inline-tag-chip,
  :global(:root.tv) .chip-more {
    height: 3.1rem;
  }
  :global(:root.tv) .tag-row {
    height: 3.5rem;
  }
  :global(:root.tv) .chip-more,
  :global(:root.tv) .tag-row.spoiler,
  :global(:root.tv) .link,
  :global(:root.tv) .more-toggle {
    transition: background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .chip-more:focus,
  :global(:root.tv) .tag-row.spoiler:focus,
  :global(:root.tv) .link:focus,
  :global(:root.tv) .more-toggle:focus {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .chip-more:focus :global(svg),
  :global(:root.tv) .tag-row.spoiler:focus :global(svg),
  :global(:root.tv) .link:focus :global(svg),
  :global(:root.tv) .more-toggle:focus :global(svg) {
    color: var(--tv-ink-focus, #0e1015) !important;
    opacity: 1;
  }
  @media (hover: none) and (pointer: none) {
    .fact dt, .more-fact dt, .row-label, .genre-chip, .inline-tag-chip, .chip-more, .tag-row, .tag-share, .rank, .link, .more-toggle { font-size: 1.35rem; }
    .more-fact dt { white-space: nowrap; }
    .more-grid { grid-template-columns: repeat(auto-fill, minmax(17rem, 1fr)); }
  }
  /* A phone: the app's borderless card, its chips and rows a step lighter on it. */
  :global(:root.phone) .about {
    border: 0;
    border-radius: 0.4rem;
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
  :global(:root.phone) .meta-chips-wrap {
    padding: 9px 11px;
  }
  :global(:root.phone) .meta-chip-row {
    gap: 5px;
  }
  :global(:root.phone) .genre-chip {
    height: 25px;
    padding: 0 9px;
    border-radius: 0.4rem;
    font-size: 11.5px;
  }
  :global(:root.phone) .inline-tag-chip {
    height: 25px;
    padding: 0 8px;
    border-radius: 0.4rem;
    font-size: 11.5px;
  }
  :global(:root.phone) .chip-more {
    gap: 3px;
    height: 25px;
    min-height: 25px;
    padding: 0 8px;
    border-radius: 0.4rem;
    font-size: 11.5px;
  }
  :global(:root.phone) .tag-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 5px;
    margin-top: 8px;
  }
  :global(:root.phone) .tag-row {
    gap: 6px;
    height: 28px;
    padding: 0 8px;
    border-radius: 0.4rem;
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
    border-radius: 0.4rem;
    background: var(--dark-color-very-light);
    font-size: 11.5px;
  }
</style>
