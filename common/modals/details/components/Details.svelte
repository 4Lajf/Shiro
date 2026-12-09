<script>
  import { anilistClient, currentYear } from '@/modules/providers/anilist/anilist.js'
  import Helper from '@/modules/providers/helper.js'
  import { settings } from '@/modules/settings.js'
  import { formatMap, getMediaMaxEp } from '@/modules/anime/anime.js'
  import { splitSynonyms } from '@/modules/anime/shortRomajiSynonyms.js'
  import { click } from '@/modules/lib/click.js'
  import { COMMON } from '@/modules/bridge.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { smoothSlide as slide } from '@/modules/motion.js'
  import { EyeOff, ChevronDown, TrendingUp, Users } from 'lucide-svelte'

  /** The show's facts, genres and tags in one panel under the hero: the facts as equal cells across its whole width (a small
   * label over the value: season, status, studio, source, start date, short romaji synonym), then the genres and the tags in
   * one wrapping line (genres first and filled, tags after them and only outlined). No scrollbars; a long tag list folds behind
   * "N more". Under them, "More details" opens the remaining non-duplicate AniList facts: episode duration, end date, country,
   * distinct mean score, favourites, hashtag, producers, other synonyms, rankings and official links. */
  export let media = null
  export let alt = null
  export let hasSpoiler = false
  /** The show's extra details (anilistClient.detailsExtra), still loading or loaded. */
  export let extra = null

  const TAGS_SHOWN = 12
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
  /** How many tags fit on the single collapsed row beside the genres; null until measured. */
  let tagRowLimit = null
  /** On phone: how many genres + preview tags fit on the single collapsed row alongside "+N". */
  let phoneGenreFit = null
  let phoneTagFit = 0
  $: if (media?.id !== tagsFor) {
    tagsFor = media?.id
    allTags = false
    revealedSpoilers = new Set()
    tagRowLimit = null
    phoneGenreFit = null
    phoneTagFit = 0
  }
  $: effectiveTagLimit = tagRowLimit ?? TAGS_SHOWN
  $: shownTags = allTags ? tags : tags.slice(0, effectiveTagLimit)
  $: hiddenTagCount = Math.max(0, tags.length - effectiveTagLimit)
  $: phonePreviewableTags = tags.filter((t) => completed || !(t.isGeneralSpoiler || t.isMediaSpoiler))
  $: phoneShownGenres = allTags || phoneGenreFit == null ? genres : genres.slice(0, phoneGenreFit)
  $: phoneShownInlineTags = allTags ? [] : phonePreviewableTags.slice(0, phoneTagFit)
  $: phoneHiddenCount = Math.max(0, (genres.length - phoneShownGenres.length) + (tags.length - phoneShownInlineTags.length))

  /**
   * Measures the single collapsed Genres + Tags row on phone so genres, a few preview tags (in a distinct style),
   * and the "+N" expander always fit strictly on ONE line without wrapping.
   */
  function watchPhoneChips (row, params) {
    let current = params
    let stopped = false

    const measure = () => {
      if (stopped || !row?.isConnected) return
      const genreList = current?.genres || []
      const previewTags = current?.previewTags || []
      const allCount = (current?.totalTags || 0) + genreList.length
      const width = Math.floor(row.getBoundingClientRect().width || row.clientWidth)
      if (width <= 0) return

      const gap = 5
      const scope = [...row.classList].filter((c) => c !== 'phone-chip-row')
      const probe = document.createElement('div')
      probe.setAttribute('aria-hidden', 'true')
      probe.style.cssText = 'position:absolute;top:0;left:0;width:max-content;visibility:hidden;pointer-events:none;white-space:nowrap;display:flex;gap:5px'

      const makeChip = (cls, text) => {
        const el = document.createElement('span')
        el.className = [...cls, ...scope].join(' ')
        el.textContent = text
        probe.append(el)
        return el
      }

      const genreEls = genreList.map((g) => makeChip(['genre-chip'], g))
      const tagEls = previewTags.slice(0, 6).map((t) => makeChip(['inline-tag-chip'], t.name))
      const moreEl = makeChip(['phone-chip-more'], `+${Math.max(1, allCount)}`)

      let gFit = 0
      let tFit = 0
      try {
        row.append(probe)
        const moreW = Math.ceil(moreEl.getBoundingClientRect().width) + 16
        const gWidths = genreEls.map((el) => Math.ceil(el.getBoundingClientRect().width))
        const tWidths = tagEls.map((el) => Math.ceil(el.getBoundingClientRect().width))

        // First try fitting genres + tags without "+N" if everything fits on one line.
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
        // Only add inline tags if all genres fit on the row.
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
      if (gFit !== phoneGenreFit) phoneGenreFit = gFit
      if (tFit !== phoneTagFit) phoneTagFit = tFit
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

  /**
   * Watches the genres & tags row and computes how many tags fit on the first row alongside the genres,
   * reserving room for the "N more" button whenever tags remain hidden (ported from lycoris-cafe-v2).
   */
  function watchChips (list, params) {
    let current = params
    let stopped = false

    const measure = () => {
      if (stopped || !list?.isConnected) return
      const allOfThem = current?.tags || []
      const genreList = current?.genres || []
      const style = getComputedStyle(list)
      const rectWidth = list.getBoundingClientRect().width
      const width = Math.min(list.clientWidth, rectWidth || list.clientWidth)
      if (width <= 0) {
        tagRowLimit = null
        return
      }
      if (allOfThem.length === 0) {
        tagRowLimit = 0
        return
      }
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 10
      const available = width - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0)
      const gap = parseFloat(style.columnGap) || 0.6 * rem

      let used = 0
      let onRow = 0
      if (genreList.length > 0) {
        for (const item of list.querySelectorAll(':scope > .chip.genre')) {
          const itemWidth = item.getBoundingClientRect().width
          if (itemWidth <= 0) continue
          used += (onRow > 0 ? gap : 0) + itemWidth
          onRow += 1
        }
      }

      const scope = [...list.classList].filter((name) => name !== 'chips' && name !== 'split')
      const probe = document.createElement('div')
      probe.setAttribute('aria-hidden', 'true')
      probe.style.cssText = 'position:absolute;top:0;left:0;width:max-content;visibility:hidden;pointer-events:none;white-space:nowrap'
      const copies = []
      const isDone = !!current?.completed
      for (const tag of allOfThem) {
        const isSpoiler = !!(tag.isGeneralSpoiler || tag.isMediaSpoiler) && !isDone
        const chip = document.createElement(isSpoiler ? 'button' : 'span')
        chip.className = ['chip', 'tag', ...(isSpoiler ? ['spoiler'] : []), ...scope].join(' ')
        if (isSpoiler) {
          chip.tabIndex = -1
          const icon = document.createElement('span')
          icon.style.cssText = 'flex:none;width:1.3rem;height:1.3rem'
          chip.append(icon)
        }
        const inner = document.createElement('span')
        inner.className = ['tag-inner', ...scope].join(' ')
        inner.append(tag.name)
        if (tag.rank != null) {
          const rank = document.createElement('span')
          rank.className = ['tag-rank', ...scope].join(' ')
          rank.textContent = `${tag.rank}%`
          inner.append(rank)
        }
        chip.append(inner)
        probe.append(chip)
        copies.push(chip)
      }
      const moreCopy = document.createElement('button')
      moreCopy.tabIndex = -1
      moreCopy.className = ['chip', 'more', ...scope].join(' ')
      moreCopy.textContent = `${allOfThem.length} more`
      probe.append(moreCopy)

      let fit = 0
      try {
        list.append(probe)
        const moreWidth = Math.ceil(moreCopy.getBoundingClientRect().width)
        for (let i = 0; i < copies.length; i += 1) {
          const chipWidth = Math.ceil(copies[i].getBoundingClientRect().width)
          const next = used + (onRow > 0 ? gap : 0) + chipWidth
          const withMore = i < copies.length - 1 ? next + gap + moreWidth : next
          if (withMore > available) break
          used = next
          onRow += 1
          fit += 1
        }
      } finally {
        probe.remove()
      }
      if (fit !== tagRowLimit) tagRowLimit = fit
    }

    const resizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => measure())
    resizes?.observe(list)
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
    {#if SUPPORTS.isPhone && (genres.length || tags.length)}
      <!-- A phone: genres and top tags share ONE single row (genres filled, tags recessed), with "+N" expanding all tags below. -->
      <div class='phone-meta' class:split={stats.length || facts.length}>
        <div
          class='phone-chip-row position-relative'
          class:expanded={allTags}
          use:watchPhoneChips={{ id: media?.id, genres, previewTags: phonePreviewableTags, totalTags: tags.length }}
        >
          {#each phoneShownGenres as genre (genre)}
            <span class='genre-chip select-all'>{genre}</span>
          {/each}
          {#each phoneShownInlineTags as tag (tag.name)}
            <span class='inline-tag-chip select-all'>{tag.name}</span>
          {/each}
          {#if allTags || phoneHiddenCount > 0}
            <button
              type='button'
              class='phone-chip-more not-reactive'
              aria-expanded={allTags}
              on:click={() => { allTags = !allTags }}
            >
              <span>{allTags ? 'Less' : `+${phoneHiddenCount}`}</span>
              <ChevronDown size='12' class={allTags ? 'phone-chip-chev up' : 'phone-chip-chev'} />
            </button>
          {/if}
        </div>
        {#if allTags && tags.length}
          <div class='tag-grid' transition:slide={{ duration: 160 }}>
            {#each tags as tag (tag.name)}
              {@const spoiler = !!(tag.isGeneralSpoiler || tag.isMediaSpoiler)}
              {@const blurred = spoiler && !completed && !revealedSpoilers.has(tag.name)}
              {#if blurred}
                <button type='button' class='tag-row spoiler' aria-label='Reveal spoiler tag' on:click={() => revealSpoiler(tag.name)}>
                  <EyeOff size='12' class='spoiler-icon' />
                  <span class='tag-name text-spoiler'>{tag.name}</span>
                </button>
              {:else}
                <div class='tag-row select-all' style='--share: {tag.rank ?? 0}%'>
                  <span class='tag-name'>{tag.name}</span>
                  {#if tag.rank != null}<span class='tag-share'>{tag.rank}%</span>{/if}
                </div>
              {/if}
            {/each}
          </div>
        {/if}
      </div>
    {:else if genres.length || tags.length}
      <div class='chips position-relative' class:split={stats.length || facts.length} use:watchChips={{ id: media?.id, genres, tags, completed }}>
        {#each genres as genre (genre)}
          <span class='chip genre select-all'>{genre}</span>
        {/each}
        {#each shownTags as tag (tag.name)}
          {@const spoiler = !!(tag.isGeneralSpoiler || tag.isMediaSpoiler)}
          {@const blurred = spoiler && !completed && !revealedSpoilers.has(tag.name)}
          {#if blurred}
            <button type='button' class='chip tag spoiler pointer' title={'Spoiler tag\nClick to reveal'} aria-label='Reveal spoiler tag' on:click={() => revealSpoiler(tag.name)}>
              <EyeOff size='1.3rem' class='spoiler-icon' />
              <span class='text-spoiler'>{tag.name}{#if tag.rank != null} {tag.rank}%{/if}</span>
            </button>
          {:else}
            <span class='chip tag select-all' title={spoiler ? 'Spoiler tag' : undefined}><span class='tag-inner'>{tag.name}{#if tag.rank != null}<span class='tag-rank'>{tag.rank}%</span>{/if}</span></span>
          {/if}
        {/each}
        {#if hiddenTagCount > 0}
          <button type='button' class='chip more pointer' aria-expanded={allTags} on:click={() => { allTags = !allTags }}>
            {allTags ? 'Fewer' : `${hiddenTagCount} more`}
          </button>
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
  /* Genres and tags share one tight row (collapsed to 1 line via watchChips). */
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: .5rem;
    padding: 1rem 1.4rem;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: .45rem;
    height: 2.6rem;
    padding: 0 1rem;
    border: var(--base-border-width, 1px) solid transparent;
    border-radius: 99rem;
    font-size: 1.25rem;
    line-height: 1;
    white-space: nowrap;
    background: transparent;
  }
  .chip.genre {
    padding: 0 1.3rem;
    color: hsl(var(--white-color-hsl));
    font-weight: 600;
    background: hsla(var(--white-color-hsl), 0.1);
  }
  .chip.tag {
    color: hsla(var(--white-color-hsl), 0.7);
    border-color: hsla(var(--white-color-hsl), 0.1);
  }
  .tag-inner {
    display: inline-flex;
    align-items: baseline;
    gap: .5rem;
  }
  .tag-rank {
    font-size: 1.15rem;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.42);
  }
  /* A spoiler tag keeps its place and its length, unreadable until it is clicked. */
  .chip.spoiler {
    border-style: dashed;
    border-color: hsla(var(--white-color-hsl), 0.16);
  }
  .chip.spoiler :global(.spoiler-icon) {
    flex: none;
    opacity: .55;
  }
  .chip.spoiler:hover, .chip.spoiler:focus-visible {
    background: hsla(var(--white-color-hsl), 0.07);
  }
  .chip.more {
    padding: 0 .9rem;
    font-weight: 500;
    color: hsla(var(--white-color-hsl), 0.6);
  }
  .chip.more:hover, .chip.more:focus-visible {
    color: hsl(var(--white-color-hsl));
    background: hsla(var(--white-color-hsl), 0.07);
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
    .tag-rank { font-size: 1.3rem; }
    button.chip { min-height: 3.8rem; }
    /* The rankings, the site links and the "More details" switch readable on a phone, the links and the switch big enough for a thumb (review of 4 Dec). */
    .rank, .link, .more-toggle { font-size: 1.3rem; }
    .link, .more-toggle { height: auto; min-height: var(--button-height); }
  }
  :global(:root.tv) .fact { min-width: auto; }
  :global(:root.tv) .fact dt { white-space: nowrap; }
  :global(:root.tv) .more-grid { grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr)); }
  :global(:root.tv) .tag-rank { font-size: 1.3rem; }
  @media (hover: none) and (pointer: none) {
    .fact dt, .more-fact dt, .row-label { font-size: 1.3rem; }
    .fact { min-width: auto; }
    .fact dt { white-space: nowrap; }
    .more-grid { grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr)); }
    .tag-rank { font-size: 1.3rem; }
  }
  /* A TV: the labels over the facts, the genre and tag chips and a tag's share at the TV's text size (13 pixels at 960), each
     label still on one line ("Episode Duration" keeps a column wide enough; review of 4 Dec). The rankings, the site links and
     the "More details" switch too (review of 4 Dec). */
  :global(:root.tv) .fact dt, :global(:root.tv) .more-fact dt, :global(:root.tv) .row-label, :global(:root.tv) .chip, :global(:root.tv) .tag-rank, :global(:root.tv) .rank, :global(:root.tv) .link, :global(:root.tv) .more-toggle { font-size: 1.35rem; }
  :global(:root.tv) .more-fact dt { white-space: nowrap; }
  :global(:root.tv) .more-grid { grid-template-columns: repeat(auto-fill, minmax(17rem, 1fr)); }
  :global(:root.tv) .chip.more,
  :global(:root.tv) .chip.spoiler,
  :global(:root.tv) .link,
  :global(:root.tv) .more-toggle {
    transition: background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .chip.more:focus,
  :global(:root.tv) .chip.spoiler:focus,
  :global(:root.tv) .link:focus,
  :global(:root.tv) .more-toggle:focus {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .chip.more:focus :global(svg),
  :global(:root.tv) .chip.spoiler:focus :global(svg),
  :global(:root.tv) .link:focus :global(svg),
  :global(:root.tv) .more-toggle:focus :global(svg) {
    color: var(--tv-ink-focus, #0e1015) !important;
    opacity: 1;
  }
  @media (hover: none) and (pointer: none) {
    .fact dt, .more-fact dt, .row-label, .chip, .tag-rank, .rank, .link, .more-toggle { font-size: 1.35rem; }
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
  .phone-meta {
    padding: 9px 11px;
  }
  .phone-chip-row {
    display: flex;
    flex-wrap: nowrap;
    align-items: center;
    gap: 5px;
    overflow: hidden;
  }
  .phone-chip-row.expanded {
    flex-wrap: wrap;
    overflow: visible;
  }
  .genre-chip {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    height: 25px;
    padding: 0 9px;
    border-radius: 0.4rem;
    background: var(--gray-color-light);
    color: #ffffff;
    font-size: 11.5px;
    font-weight: 600;
    white-space: nowrap;
  }
  .inline-tag-chip {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    height: 25px;
    padding: 0 8px;
    border-radius: 0.4rem;
    background: var(--dark-color);
    color: hsla(var(--white-color-hsl), 0.72);
    font-size: 11.5px;
    font-weight: 500;
    white-space: nowrap;
  }
  .phone-chip-more {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    flex-shrink: 0;
    height: 25px;
    padding: 0 8px;
    border: 0;
    border-radius: 0.4rem;
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.84);
    font-size: 11.5px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    outline: none;
  }
  .phone-chip-more:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none;
  }
  .phone-chip-more :global(.phone-chip-chev) {
    opacity: 0.7;
    transition: rotate 0.16s ease;
  }
  .phone-chip-more :global(.phone-chip-chev.up) {
    rotate: 180deg;
  }
  .tag-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 5px;
    margin-top: 8px;
  }
  .tag-row {
    position: relative;
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    height: 28px;
    padding: 0 8px;
    border: 0;
    border-radius: 0.4rem;
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.82);
    font-size: 11.5px;
    text-align: left;
    overflow: hidden;
  }
  /* How much of the show the tag is, as a thin bar along the row's foot. */
  .tag-row::after {
    content: '';
    position: absolute;
    left: 0;
    bottom: 0;
    width: var(--share, 0%);
    height: 2px;
    background: hsla(var(--white-color-hsl), 0.22);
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
    font-size: 10.5px;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.45);
  }
  .tag-row.spoiler :global(.spoiler-icon) {
    flex: none;
    opacity: .55;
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
