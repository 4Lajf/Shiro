<script context='module'>
    import { mediaCache } from '@/modules/cache.js'
    import { click, hoverExit, blurExit } from '@/modules/lib/click.js'
    import { hoverTip } from '@/modules/lib/hoverTip.js'
    import { SquarePen, Check, Play, Film } from 'lucide-svelte'
    import { SUPPORTS } from '@/modules/support.js'
    import { createListener, isValidNumber } from '@/modules/util.js'
    import { setHash } from '@/modules/anime/animehash.js'
    import { anilistClient } from '@/modules/providers/anilist/anilist.js'
    import SmartImage from '@/components/visual/SmartImage.svelte'
    import { modal } from '@/modules/navigation.js'
    import Helper from '@/modules/providers/helper.js'
    import Debug from 'debug'
    const debug = Debug('ui:file-editor')
    const { reactive, init } = createListener(['verify-btn', 'edit-btn', 'cnt-button', 'episode-input', 'f-safe-area'])
    init(true)
</script>
<script>
    import { cutText } from '@/modules/lib/cutText.js'
    export let file
    export let files
    export let playing = false
    export let fileEdit
    export let playFile

    $: repeating = $mediaCache[file?.media?.media?.id]?.mediaListEntry?.status === 'REPEATING'
    $: notWatching = ((!$mediaCache[file?.media?.media?.id]?.mediaListEntry?.progress) || ($mediaCache[file?.media?.media?.id]?.mediaListEntry?.progress === 0 && (($mediaCache[file?.media?.media?.id]?.mediaListEntry?.status !== 'CURRENT' || !repeating) && $mediaCache[file?.media?.media?.id]?.mediaListEntry?.status !== 'COMPLETED')))
    $: behind = Helper.hasList() && file?.media?.episode && !Array.isArray(file?.media?.episode) && (file?.media?.episode - 1) >= 1 && ($mediaCache[file?.media?.media?.id]?.mediaListEntry?.status !== 'COMPLETED' && (($mediaCache[file?.media?.media?.id]?.mediaListEntry?.progress || -1) < (file?.media?.episode - 1)))
    $: completed = !notWatching && !behind && file?.media?.episode && ($mediaCache[file?.media?.media?.id]?.mediaListEntry?.status === 'COMPLETED' || ($mediaCache[file?.media?.media?.id]?.mediaListEntry?.progress >= file?.media?.episode))
    $: failed = file?.failed || file?.media?.failed
    $: hasCover = Boolean(file?.media?.media?.coverImage?.medium || file?.media?.media?.coverImage?.extraLarge)
    $: showConfirm = !(file?.locked || file?.media?.locked || (!episode && file?.media?.media?.episodes > 1)) || (failed && (episode || file?.media?.media?.episodes <= 1))

    let prompt = false
    let editTimer = null
    let updateTimer = null
    $: episode = getEpisode()
    function getEpisode() {
        const currentEpisode = (file?.media?.episodeRange && `${file.media.episodeRange.first}~${file.media.episodeRange.last}`) || (file?.media?.episode && (Array.isArray(file.media.episode) ? `${file.media.episode?.[0]}~${file.media.episode?.[1]}` : (file?.media?.episode || file?.media?.episode === 0) ? `${file?.media?.episode}` : null))
        return /^\d+$/.test(currentEpisode) ? Number(currentEpisode) : currentEpisode
    }
    function updateEpisode(file, event) {
        clearTimeout(editTimer)
        clearTimeout(updateTimer)
        updateTimer = setTimeout(() => {
            const currentEpisode = file.media?.episode
            const currentEpisodeRange = file.media?.episodeRange
            let value = event.target.value.trim().replace(/\s+/g, '').replace(/-+/g, '~')
            if (value.includes('~')) {
                const parts = value.split('~').map(Number).filter(number => isValidNumber(number))
                if (parts[1]) file.media.episodeRange = { first: parts[0], last: parts[1] }
                episode = getEpisode()
            } else {
                const number = Number(value)
                if (file.media?.episodeRange) delete file.media.episodeRange
                file.media.episode = isValidNumber(number) ? number : null
                episode = getEpisode()
            }
            const before = currentEpisodeRange ? `${currentEpisodeRange.first}~${currentEpisodeRange.last}` : currentEpisode
            if (before !== episode) {
                file.locked = true
                setHash(file.infoHash, {
                    fileHash: file.fileHash,
                    mediaId: file.media.media?.id,
                    episodeRange: file.media.episodeRange,
                    episode: file.media.episode || file.media.parseObject.episode_number,
                    season: file.media.season || file.media.parseObject.anime_season,
                    parseObject: file.media.parseObject,
                    locked: true,
                    failed: false
                })
            }
            debug(`Updated ${file.media?.media?.id} with Episode ${file.media.episode || file.media.parseObject.episode_number} and file:`, JSON.stringify(file))
            editTimer = setTimeout(() => window.dispatchEvent(new CustomEvent('fileEdit')), 1500)
        }, 200)
    }
    function verifySeries() {
        file.locked = true
        file.media.failed = false
        setHash(file.infoHash, {
            fileHash: file.fileHash,
            mediaId: file.media.media?.id,
            episodeRange: file.media.episodeRange,
            episode: file.media.episode || file.media.parseObject.episode_number,
            season: file.media.season || file.media.parseObject.anime_season,
            parseObject: file.media.parseObject,
            locked: true,
            failed: false
        })
        debug(`Verified ${file.media?.media?.id} with Episode ${file.media.episode || file.media.parseObject.episode_number} and file:`, JSON.stringify(file))
        editTimer = setTimeout(() => window.dispatchEvent(new CustomEvent('fileEdit')), 1500)
    }
</script>

<div class='file-item position-relative d-flex align-items-center {$$restProps.class}' class:pointer={!playing} class:is-playing={playing} role='button' tabindex='0' data-focus-tier='row' use:blurExit={ () => { if (prompt) setTimeout(() => { prompt = false }) }} use:hoverExit={() => { if (prompt) setTimeout(() => { prompt = false }) }} use:click={() => { if (!behind || prompt || (!playing && !file?.media?.media)) { prompt = false; if (!playing) { modal.close(modal.FILE_MANAGER); playFile(file) } } else if (!playing) { prompt = true } } } class:not-reactive={!$reactive || playing} class:behind={(behind && !notWatching)} class:current={!behind && !notWatching && !repeating} class:repeating={!behind && !notWatching && repeating} class:not-watching={notWatching} class:completed={completed}>
    {#if file?.media?.media?.bannerImage}
      <div class='position-absolute top-0 left-0 w-full h-full file-bg-wrap overflow-hidden pointer-events-none'>
          <SmartImage class='img-cover w-full h-full file-bg-img' images={[file?.media?.media?.bannerImage]} />
          <div class='position-absolute top-0 left-0 w-full h-full file-bg-grad' />
      </div>
    {/if}
    <div class='file-cover d-flex justify-content-center align-items-center overflow-hidden flex-shrink-0 z-10'>
        {#if hasCover}
          <SmartImage class='w-full h-full' images={[file?.media?.media?.coverImage?.medium, file?.media?.media?.coverImage?.extraLarge]} color={file?.media?.media?.coverImage?.color || 'var(--dark-color-very-light)'} style='width: 100%; height: 100%; object-fit: cover; object-position: center;'/>
        {:else}
          <Film size='2.2rem' strokeWidth='1.8' class='file-cover-placeholder-icon' />
        {/if}
    </div>
    <div class='file-content z-10 flex-1 mw-0'>
        <div class='d-flex align-items-start gap-5'>
            <p class='file-title overflow-hidden font-weight-bold my-0 flex-1 mw-0 {SUPPORTS.isAndroid ? `line-clamp-1` : `line-clamp-2`}' use:cutText>{#if file?.media?.media}{anilistClient.title(file?.media.media)}{:else}{file?.media?.parseObject?.anime_title || file?.name || '-'}{/if}</p>
            <div class='file-actions d-flex align-items-center flex-shrink-0'>
                {#if showConfirm}
                  <button type='button' class='verify-btn ui-btn ui-btn-quiet ui-btn-sm ui-btn-icon flex-shrink-0' title='Confirm match' aria-label='Confirm show' use:click={() => { prompt = false; verifySeries() } }><Check size='1.6rem' strokeWidth='2.5'/></button>
                {/if}
                <button type='button' class='edit-btn ui-btn ui-btn-quiet ui-btn-sm ui-btn-icon flex-shrink-0' title='Change show' aria-label='Change show' use:click={() => { prompt = false; fileEdit(file, files, file?.media?.media ? anilistClient.title(file?.media.media) : file?.media?.parseObject?.anime_title || '') } }><SquarePen size='1.55rem' strokeWidth='2.2'/></button>
            </div>
        </div>
        <p class='file-name my-0 text-muted text-truncate' title={file?.name || undefined} data-tip-overflow use:cutText>{file?.name || '-'}</p>
        <div class='d-flex align-items-center flex-wrap file-badges'>
            {#if playing}<span class='ui-chip file-chip file-chip-playing'>Now Playing</span>{/if}
            {#if file?.locked || file?.media?.locked}<span class='ui-chip file-chip file-chip-verified'>Set by you</span>{/if}
            {#if failed}
                <!-- svelte-ignore a11y-no-noninteractive-tabindex -->
                <span class='ui-chip file-chip file-chip-danger' tabindex={SUPPORTS.isTV ? -1 : 0} use:hoverTip={'Show not recognised from the file name'}>Not recognised</span>
            {/if}
            {#if file?.media?.media?.format === 'MOVIE' && (file?.media?.media?.episodes ?? 0) <= 1}
                <span class='ui-chip file-chip file-chip-neutral ml-auto'>Movie</span>
            {:else if episode && (file?.media?.media?.episodes !== 1 || episode !== 1) || episode === 0 || file?.media?.media?.episodes > 1 || (!file?.media?.media && failed)}
                <span class='file-episode-control ml-auto'>
                    <span class='file-episode-label'>Ep</span>
                    <input
                        type='text'
                        inputmode='text'
                        pattern='[0-9 ~\-]*'
                        bind:value={episode}
                        use:click|stopPropagation
                        on:blur={(event) => {
                            const targetValue = event.target.value.replace(/[^0-9~\-]/g, '')
                            const value = targetValue?.length ? targetValue : getEpisode()
                            event.target.value = value || null
                            updateEpisode(file, event)
                        }}
                        on:keydown={(event) => {
                          if (event.key === 'Enter') {
                            const targetValue = event.target.value.replace(/[^0-9~\-]/g, '')
                            const value = targetValue?.length ? targetValue : getEpisode()
                            event.target.value = value || null
                            updateEpisode(file, event)
                          }
                        }}
                        class='ui-input episode-input text-center text-truncate font-weight-semi-bold'
                        class:is-missing={failed && !episode && episode !== 0 && file?.media?.media?.episodes > 1}
                        style='width: calc(2.4rem + {((episode || isValidNumber(episode)) && String(episode).length <= 10 ? String(episode).length : 2) * .75}rem)'
                        aria-label='Episode'/>
                </span>
            {/if}
        </div>
    </div>
    <div class='prompt position-absolute w-full h-full z-40 d-flex flex-column align-items-center justify-content-center' class:visible={prompt} class:invisible={!prompt}>
        <p class='mx-20 font-scale-18 text-white text-center mb-0'>
            {#if !$mediaCache[file?.media?.media?.id]?.mediaListEntry?.progress}
                You haven't watched any episodes yet
            {:else}
                You're at <b>Episode {$mediaCache[file?.media?.media?.id]?.mediaListEntry?.progress}</b>
            {/if}
        </p>
        <button type='button' class='cnt-button ui-btn ui-btn-primary ui-btn-sm mt-10' use:click={() => { prompt = false; modal.close(modal.FILE_MANAGER); playFile(file) } }>
            <Play fill='currentColor' size='1.4rem' />
            <span>Continue anyway</span>
        </button>
    </div>
</div>

<style>
    .file-item {
        gap: 1.2rem;
        padding: 1rem 1.2rem;
        background-color: var(--dark-color-very-light);
        border: 0;
        border-radius: var(--base-border-radius, 0.4rem);
        transition: background-color 0.14s ease;
    }
    .file-item.is-playing {
        background-color: hsla(var(--white-color-hsl), 0.11);
    }
    @media (hover: hover) and (pointer: fine) {
        .file-item:hover:not(.not-reactive) {
            background-color: var(--gray-color-light);
        }
    }
    :global(:root.tv) .file-item:focus,
    :global(:root.gamepad-nav) .file-item:focus {
        outline: none !important;
        background-color: var(--tv-fill-row) !important;
        box-shadow: none !important;
    }
    .file-bg-wrap {
        border-radius: var(--base-border-radius, 0.4rem);
        opacity: 0.22;
    }
    .file-bg-grad {
        background: linear-gradient(90deg, hsla(var(--dark-color-light-hsl), 0.96) 15%, hsla(var(--dark-color-light-hsl), 0.72) 100%);
    }
    .file-cover {
        width: 5.4rem;
        height: 7.4rem;
        border-radius: var(--media-radius, 0px);
        background-color: var(--dark-color-very-light);
        color: var(--ink-muted);
    }
    .file-item.is-playing .file-cover {
        background-color: var(--dark-color);
    }
    .file-content {
        display: flex;
        flex-direction: column;
        gap: 0.45rem;
    }
    .file-title {
        display: -webkit-box;
        -webkit-box-orient: vertical;
        text-overflow: ellipsis;
        word-wrap: break-word;
        font-size: 1.5rem;
        color: var(--ink-strong);
    }
    .file-name {
        font-size: 1.2rem;
        line-height: 1.3;
    }
    .file-actions {
        gap: 0.45rem;
    }
    .file-badges {
        gap: 0.5rem;
        margin-top: 0.25rem;
    }
    .file-chip {
        min-height: 2.4rem;
        padding: 0.2rem 0.75rem;
        font-size: 1.15rem;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        border: 0;
        border-radius: var(--base-border-radius, 0.4rem);
    }
    .file-chip-playing {
        background: hsla(var(--white-color-hsl), 0.12);
        color: hsl(var(--white-color-hsl));
    }
    .file-chip-verified {
        background: hsla(var(--completed-hsl), 0.16);
        color: var(--completed-color);
    }
    .file-chip-danger {
        background: var(--danger-fill-soft);
        color: var(--danger-ink);
    }
    .file-chip-neutral {
        background: hsla(var(--white-color-hsl), 0.08);
        color: var(--ink-body);
    }
    .file-episode-control {
        display: inline-flex;
        align-items: center;
        gap: 0.5rem;
        padding: 0.25rem 0.3rem 0.25rem 0.8rem;
        border-radius: var(--base-border-radius, 0.4rem);
        background: hsla(var(--white-color-hsl), 0.06);
        color: var(--ink-muted);
        font-size: 1.2rem;
        font-weight: 600;
    }
    .file-episode-label {
        line-height: 1;
    }
    .episode-input {
        --ui-input-height: 2.4rem;
        padding: 0 0.5rem;
        border-radius: var(--base-border-radius, 0.4rem);
        font-size: 1.25rem;
        font-variant-numeric: tabular-nums;
    }
    .episode-input:focus {
        border-color: var(--hairline-focus);
        background-color: var(--surface-canvas);
    }
    .episode-input.is-missing {
        background-color: var(--danger-fill-soft);
        border-color: hsla(var(--danger-fill-hsl), 0.45);
        color: var(--danger-ink);
    }
    :global(:root.phone:not(.tv)) .file-item {
        padding: 10px 12px;
        gap: 10px;
    }
    :global(:root.phone:not(.tv)) .file-cover {
        width: 48px;
        height: 66px;
    }
    :global(:root.phone:not(.tv)) .file-title {
        font-size: 14px;
    }
    :global(:root.phone:not(.tv)) .file-name {
        font-size: 12px;
    }
    :global(:root.phone:not(.tv)) .verify-btn,
    :global(:root.phone:not(.tv)) .edit-btn {
        --ui-btn-height: var(--phone-touch-min, 36px);
    }
    :global(:root.phone:not(.tv)) .episode-input {
        --ui-input-height: var(--phone-touch-min, 36px);
        font-size: 13px;
    }
    .line-clamp-1 {
        line-height: 1.35;
        -webkit-line-clamp: 1;
    }
    .line-clamp-2 {
        line-height: 1.25;
        -webkit-line-clamp: 2;
    }
    .prompt {
        top: 0;
        right: 0;
        bottom: 0;
        left: 0;
        border-radius: var(--base-border-radius, 0.4rem);
        background-color: hsla(var(--black-color-hsl), 0.84);
        font-variant-numeric: tabular-nums;
    }
</style>