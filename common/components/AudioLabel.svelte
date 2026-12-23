<script>
    import { settings } from '@/modules/settings.js'
    import { malDubs } from '@/modules/anime/animedubs.js'
    import { animeSchedule } from '@/modules/anime/animeschedule.js'
    import { getMediaMaxEp } from '@/modules/anime/anime.js'
    import { matchPhrase } from '@/modules/util.js'
    import { writable } from 'simple-store-svelte'
    import { Mic, MicOff, Captions, Adult, ClockFading } from 'lucide-svelte'

    /** @type {import('@/modules/providers/anilist/al.d.ts').Media} */
    export let media = null
    export let data = null

    export let style = ''
    export let banner = false
    export let viewAnime = false
    export let episode = false
    export let episodeList = false

    export let dubbed = false
    export let subbed = false

    const { dubLists } = malDubs
    const { dubAiredLists, dubAiring } = animeSchedule

    let isDubbed = writable(false)
    let isPartial = writable(false)

    $: dubEpisodes = null
    $: getDubEpisodes($dubAiredLists, media?.id)
    async function getDubEpisodes(dubAiredLists, _) {
      if (banner || !media) return
      // A feed that failed to load (the app offline) is no dub episode count, not an error on every card on screen.
      const aired = await Promise.resolve(dubAiredLists).catch(() => null)
      const current = media
      if (!current) return
      const airing = dubAiring.value?.find(entry => entry.unaired && entry.media?.media?.id === current.id)
      const airedEpisodes = aired?.filter(ep => ep.id === current.id)?.map(ep => ep.episode.aired) || []
      const episodes = String((($isDubbed || $isPartial) && airedEpisodes.length > 0 && airedEpisodes.length) || (aired?.find(entry => entry.media?.media?.id === current.id)?.episodeNumber && '0') || (!$isPartial && current.status !== 'RELEASING' && current.status !== 'NOT_YET_RELEASED' && Number(current.seasonYear || 0) < 2025 && !airing && getMediaMaxEp(current)) || '')
      if (dubEpisodes !== episodes) dubEpisodes = episodes
    }

    $: setLabel($dubLists, media?.id)
    async function setLabel(dubLists, _) {
        const _dubLists = await Promise.resolve(dubLists).catch(() => null)
        if (media?.idMal && _dubLists?.dubbed) {
            const episodeOrMedia = !episode || await malDubs.isDubMedia(data?.parseObject)
            const idMal = media?.idMal
            if (!idMal) return
            isDubbed.set(episodeOrMedia && _dubLists.dubbed.includes(idMal))
            isPartial.set(episodeOrMedia && _dubLists.incomplete.includes(idMal))
            getDubEpisodes(dubAiredLists.value)
        }
    }
</script>
{#if settings.value.cardAudio}
    {#if !banner && !episodeList}
        {@const subEpisodes = String(media.status !== 'NOT_YET_RELEASED' && media.status !== 'CANCELLED' && getMediaMaxEp(media, (media.status !== 'FINISHED')) || dubEpisodes || '')}
        {@const subCount = (subEpisodes && (!dubEpisodes || (Number(subEpisodes) >= Number(dubEpisodes)))) ? Number(subEpisodes) : (dubEpisodes && Number(dubEpisodes) > 0 ? Number(dubEpisodes) : null)}
        <div class='audio-labels position-absolute d-flex flex-row-reverse flex-wrap align-items-end justify-content-start vertical-flip z-1' {style}>
            <span class='audio-label audio-sub vertical-flip'>
                <Captions size='1.4rem' strokeWidth='1.8' class='al-icon' aria-hidden='true' />
                {#if subCount != null}
                    <span class='al-count'>{subCount}</span>
                {/if}
            </span>
            {#if $isDubbed || ($isPartial && dubEpisodes && Number(dubEpisodes) > 0)}
                <span class='audio-label vertical-flip' class:audio-dub={$isDubbed} class:audio-partial={$isPartial && !$isDubbed}>
                    <svelte:component this={$isDubbed ? Mic : MicOff} size='1.3rem' strokeWidth='2.2' class='al-icon' aria-hidden='true' />
                    {#if Number(dubEpisodes) > 0}
                        <span class='al-count'>{Number(dubEpisodes)}</span>
                    {/if}
                </span>
            {/if}
            {#if media.mediaListEntry?.progress}
                <span class='audio-label audio-progress vertical-flip'>
                    <ClockFading size='1.3rem' strokeWidth='2.2' class='al-icon' aria-hidden='true' />
                    <span class='al-count'>{Number(media.mediaListEntry?.progress)}</span>
                </span>
            {/if}
            {#if $isPartial && (!dubEpisodes || Number(dubEpisodes) <= 0)}
                <span class='audio-label audio-partial vertical-flip'>
                    <MicOff size='1.3rem' strokeWidth='2.2' class='al-icon' aria-hidden='true' />
                </span>
            {/if}
            {#if media.isAdult}
                <span class='audio-label audio-adult vertical-flip'>
                    <Adult size='1.4rem' strokeWidth='2' class='al-icon' aria-hidden='true' />
                </span>
            {/if}
        </div>
    {:else if episodeList}
        <div class='audio-labels-episode position-absolute d-flex align-items-center z-1'>
            {#if dubbed}
                <span class='audio-label audio-dub'>
                    <Mic size='1.3rem' strokeWidth='2.2' class='al-icon' aria-hidden='true' />
                </span>
            {/if}
            {#if subbed}
                <span class='audio-label audio-sub'>
                    <Captions size='1.4rem' strokeWidth='1.8' class='al-icon' aria-hidden='true' />
                </span>
            {/if}
        </div>
    {:else if !viewAnime}
        {@const multiAudio = (matchPhrase(data?.parseObject?.file_name, ['Multi Audio', 'Dual Audio'], 3) || matchPhrase(data?.parseObject?.file_name, ['Dual'], 1)) || (banner && !episode && ($isDubbed || $isPartial)) }
        {$isDubbed ? `Dub${ multiAudio ? ' | Sub' : ''}` : $isPartial ? `Partial Dub${ multiAudio ? ' | Sub' : ''}` : 'Sub'}
    {/if}
{/if}

<style>
    .audio-labels,
    .audio-labels-episode {
        bottom: 0.45rem;
        right: 0.45rem;
        gap: 0.35rem;
        pointer-events: none;
    }
    .audio-labels {
        max-width: calc(100% - 0.9rem);
    }
    .audio-label {
        display: inline-flex;
        align-items: center;
        gap: 0.3rem;
        height: 2.2rem;
        padding: 0 0.55rem;
        border: 0;
        border-radius: var(--base-border-radius, 0.4rem);
        background: hsla(var(--dark-color-hsl), 0.84);
        color: hsla(var(--white-color-hsl), 0.94);
        backdrop-filter: blur(4px);
        -webkit-backdrop-filter: blur(4px);
        box-shadow: 0 1px 4px hsla(var(--black-color-hsl), 0.35);
        font-size: 1.1rem;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        line-height: 1;
        white-space: nowrap;
        user-select: none;
    }
    .audio-label :global(.al-icon) {
        flex-shrink: 0;
    }
    .al-count {
        line-height: 1;
    }
    .audio-dub :global(.al-icon) {
        color: var(--completed-color);
    }
    .audio-partial :global(.al-icon) {
        color: var(--warning-color);
    }
    .audio-progress :global(.al-icon) {
        color: var(--current-color);
    }
    .audio-adult :global(.al-icon) {
        color: var(--danger-ink);
    }
    :global(:root.phone) .audio-label {
        height: 22px;
        padding: 0 6px;
        font-size: 11px;
    }
    :global(:root.tv) .audio-label {
        background: var(--dark-color);
        backdrop-filter: none;
        -webkit-backdrop-filter: none;
    }
</style>
