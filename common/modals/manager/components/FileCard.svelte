<script context='module'>
    import { mediaCache } from '@/modules/cache.js'
    import { click, hoverExit, blurExit } from '@/modules/lib/click.js'
    import { SquarePen, SquareCheckBig, Play } from 'lucide-svelte'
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

<div class='file-item shadow-lg position-relative d-flex align-items-center mx-20 my-5 p-5 scale {$$restProps.class}' class:pointer={!playing} role='button' tabindex='0' use:blurExit={ () => { if (prompt) setTimeout(() => { prompt = false }) }} use:hoverExit={() => { if (prompt) setTimeout(() => { prompt = false }) }} use:click={() => { if (!behind || prompt || (!playing && !file?.media?.media)) { prompt = false; if (!playing) { modal.close(modal.FILE_MANAGER); playFile(file) } } else if (!playing) { prompt = true } } } class:not-reactive={!$reactive || playing} class:behind={(behind && !notWatching)} class:current={!behind && !notWatching && !repeating} class:repeating={!behind && !notWatching && repeating} class:not-watching={notWatching} class:completed={completed}>
    <div class='position-absolute top-0 left-0 w-full h-full'>
        <SmartImage class='img-cover w-full h-full' images={[file?.media?.media?.bannerImage]} style='border-radius: .75rem;'/>
        <div class='position-absolute rounded-5 opacity-transition-hack' style='background: var(--notification-card-gradient)' />
    </div>
    <div class='rounded-5 d-flex justify-content-center align-items-center overflow-hidden mr-10 z-10 file-icon-container'>
        <SmartImage class='rounded-5 w-auto' images={[file?.media?.media?.coverImage?.medium, file?.media?.media?.coverImage?.extraLarge, (!file?.media?.media ? './404_cover.jpg' : './no_image_cover.jpg')]} color={file?.media?.media?.coverImage?.color || 'var(--tertiary-color)'} style='height: 100%; object-fit: cover; object-position: center;'/>
    </div>
    <div class='file-content z-10 w-full mw-0'>
        <div class='d-flex align-items-start gap-5'>
            <p class='file-title overflow-hidden font-weight-bold my-0 mt-5 mr-5 font-scale-18 flex-1 mw-0 {SUPPORTS.isAndroid ? `line-clamp-1` : `line-clamp-2`}'>{#if file?.media?.media}{anilistClient.title(file?.media.media)}{:else}{file?.media?.parseObject?.anime_title || file?.name || '-'}{/if}</p>
            <button type='button' tabindex='-1' class='position-absolute f-safe-area top-0 right-0 h-50 bg-transparent border-0 shadow-none not-reactive z-1 {file?.locked || file?.media?.locked || !episode?.length ? `w-50` : `w-90`}' use:click={() => {}}/>
            <button type='button' class='ml-auto verify-btn btn btn-square border-0 d-none align-items-center justify-content-center mr-5 px-5 z-1 flex-shrink-0' class:d-flex={!(file?.locked || file?.media?.locked || (!episode && file?.media?.media?.episodes > 1)) || (failed && (episode || file?.media?.media?.episodes <= 1))} title='Confirm' aria-label='Confirm show' use:click={() => { prompt = false; verifySeries() } }><SquareCheckBig color='var(--tertiary-color)' size='1.7rem' strokeWidth='3'/></button>
            <button type='button' class='ml-auto edit-btn btn btn-square border-0 d-flex align-items-center justify-content-center px-5 z-1 flex-shrink-0' class:ml-auto={!(!(file?.locked || file?.media?.locked || (!episode && file?.media?.media?.episodes > 1)) || (failed && (episode || file?.media?.media?.episodes <= 1)))} title='Change' aria-label='Change show' use:click={() => { prompt = false; fileEdit(file, files, file?.media?.media ? anilistClient.title(file?.media.media) : file?.media?.parseObject?.anime_title || '') } }><SquarePen size='1.7rem' strokeWidth='3'/></button>
        </div>
        <p class='font-scale-12 my-5 text-muted text-break-word overflow-hidden line-2' title={file?.name || undefined} data-tip-overflow>{file?.name || '-'}</p>
        <div class='d-flex align-items-center flex-wrap mt-5 file-badges'>
            {#if playing}<span class='badge border-0 text-dark bg-duodenary'>Now Playing</span>{/if}
            {#if file?.locked || file?.media?.locked}<span class='badge border-0 text-white bg-success' class:ml-5={playing}>Set by you</span>{/if}
            {#if failed}<span class='badge border-0 text-white bg-danger-dim ml-auto h-27 mr-5 d-flex align-items-center justify-content-center' title='Show not recognised from the file name'>Not recognised</span>{/if}
            {#if file?.media?.media?.format === 'MOVIE' && (file?.media?.media?.episodes ?? 0) <= 1}
                <span class='badge border-0 text-dark bg-undenary h-27 mr-5 d-flex align-items-center justify-content-center' class:ml-auto={!failed}>Movie</span>
            {:else if episode && (file?.media?.media?.episodes !== 1 || episode !== 1) || episode === 0 || file?.media?.media?.episodes > 1 || (!file?.media?.media && failed)}
                <span class='badge border-0 text-dark bg-undenary mr-5 d-flex align-items-center justify-content-center' class:ml-auto={!failed}>
                    <span class='mr-5'>Episode</span>
                    <button type='button' tabindex='-1' class='position-absolute f-safe-area bottom-0 right-0 h-40 bg-transparent border-0 shadow-none not-reactive z-1' style='margin-bottom: -.5rem; margin-right: -1rem; width: calc(5.5rem + {((episode || isValidNumber(episode)) && String(episode).length <= 10 ? String(episode).length : 2) * .7}rem) !important' use:click={() => {}}/>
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
                        class='episode-input input form-control h-20 text-left text-truncate font-weight-semi-bold font-size-12 justify-content-center z-1'
                        class:text-white={failed && !episode && episode !== 0 && file?.media?.media?.episodes > 1}
                        class:text-dark={!(failed && !episode && episode !== 0 && file?.media?.media?.episodes > 1)}
                        style='background-color: {failed && !episode && episode !== 0 && file?.media?.media?.episodes > 1 ? `var(--danger-fill)` : `var(--undenary-color-dim)`}; width: calc(1.8rem + {((episode || isValidNumber(episode)) && String(episode).length <= 10 ? String(episode).length : 2) * .7}rem) !important'
                        aria-label='Episode'/>
                </span>
            {/if}
        </div>
      <div class='position-absolute bd-highlight rounded-5 opacity-transition-hack' class:playing={playing} style='left: -.6rem;' />
    </div>
    <div class='prompt position-absolute w-full h-full z-40 d-flex flex-column align-items-center' class:visible={prompt} class:invisible={!prompt}>
        <p class='mx-20 font-scale-20 text-white text-center mt-auto mb-0'>
            {#if !$mediaCache[file?.media?.media?.id]?.mediaListEntry?.progress}
                You haven't watched any episodes yet
            {:else}
                You're at <b>Episode {$mediaCache[file?.media?.media?.id]?.mediaListEntry?.progress}</b>
            {/if}
        </p>
        <button type='button' class='cnt-button btn btn-lg btn-secondary w-230 h-33 text-dark font-scale-16 font-weight-bold shadow-none border-0 d-flex align-items-center mt-10 mb-auto' use:click={() => { prompt = false; modal.close(modal.FILE_MANAGER); playFile(file) } }>
            <Play class='mr-10' fill='currentColor' size='1.4rem' />
            Continue anyway
        </button>
    </div>
</div>

<style>
    .h-27 {
        height: 2.7rem !important
    }
    .h-33 {
        height: 3.3rem !important;
    }
    .scale {
        transition: transform 0.2s ease;
    }
    .scale:hover{
        transform: scale(1.025);
    }
    .playing {
        border: 0;
        background-color: hsla(var(--white-color-hsl), 0.08);
    }
    .file-badges {
        gap: 0.4rem;
    }
    .file-item {
        background-color: var(--dark-color-light);
        border-radius: var(--base-border-radius, 0.4rem);
    }
    :global(:root.phone:not(.tv)) .file-item {
        margin-left: 10px !important;
        margin-right: 10px !important;
    }
    :global(:root.phone:not(.tv)) .verify-btn,
    :global(:root.phone:not(.tv)) .edit-btn {
        width: 36px;
        height: 36px;
        min-height: 36px;
    }
    :global(:root.phone:not(.tv)) .episode-input {
        height: var(--phone-touch-min, 36px) !important;
        min-height: var(--phone-touch-min, 36px) !important;
        font-size: 13px !important;
    }
    :global(:root.phone:not(.tv)) .cnt-button {
        min-height: 36px !important;
        height: auto !important;
        max-width: calc(100% - 20px);
    }
    .file-title {
        display: -webkit-box;
        -webkit-box-orient: vertical;
        text-overflow: ellipsis;
        word-wrap: break-word;
    }
    .line-clamp-1 {
        line-height: 1.4;
        -webkit-line-clamp: 1;
    }
    .line-clamp-2 {
        line-height: 1.2;
        -webkit-line-clamp: 2;
    }
    .file-icon-container {
        width: 6rem !important;
        height: 8rem !important;
    }
    .prompt {
        margin-left: -.9rem !important;
        width: 100.6% !important;
        border-radius: .62rem;
        background-color: hsla(var(--black-color-hsl), 0.8) !important;
    }
</style>