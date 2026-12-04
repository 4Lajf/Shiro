<script context='module'>
    import { Download, CloudUpload, CloudDownload, FolderX, FolderCheck, TvMinimalPlay, Play } from 'lucide-svelte'
    import { settings } from '@/modules/settings.js'
    import { add, loadedTorrent, stagingTorrents, seedingTorrents, completedTorrents } from '@/modules/torrent.js'
    import { getHash } from '@/modules/anime/animehash.js'
    import { handlePlay, handleAnime } from '@/modules/anime/anime.js'
    import { equalsIgnoreCase } from '@/modules/util.js'
    import { click } from '@/modules/lib/click.js'
    import { playServed, queueServed } from '@/modules/servedStart.js'
    import { SUPPORTS } from '@/modules/support.js'

    export function playActive(hash, search, magnet, prompt = true) {
        const autoFile = settings.value.rssAutofile
        const resolvedHash = getHash(search?.media?.id, { episode: search?.episode, client: true, batchGuess: true }, false, true)
        const activeHash = autoFile && getActiveHash([...(hash && !equalsIgnoreCase(hash, resolvedHash) ? [hash] : []), ...(resolvedHash ? [resolvedHash] : [])], false)
        if (activeHash && !equalsIgnoreCase(loadedTorrent.value?.infoHash, activeHash) && !equalsIgnoreCase(loadedTorrent.value?.fileHash, activeHash)) { // We have a cached and active hash with the requested media and episode, its predicted we should use this.
            add(activeHash, search, activeHash)
        } else if ((autoFile || !prompt) && magnet && (!hash || (!equalsIgnoreCase(hash, loadedTorrent.value?.infoHash) && !equalsIgnoreCase(hash, loadedTorrent.value?.fileHash)))) { // Nothing found, request download from magnet.
            add(magnet, null, null, null)
        } else if (prompt) { // Nothing found and no magnet, prompt user to locate torrent.
            handlePlay(search?.media?.id, search?.episode, true)
        } else { // Nothing found, no magnet, and cannot prompt, show the anime details.
            handleAnime({ id: search?.media?.id })
        }
    }

    function getActiveHash(hash, ignoreCached = true) {
        for (const _hash of hash) {
            if (equalsIgnoreCase(loadedTorrent.value?.infoHash, _hash)) return _hash
        }
        for (const _hash of hash) {
            if (seedingTorrents.value.some(torrent => equalsIgnoreCase(torrent.infoHash, _hash))) return _hash
        }
        for (const _hash of hash) {
            if (completedTorrents.value.some(torrent => equalsIgnoreCase(torrent.infoHash, _hash))) return _hash
        }
        for (const _hash of hash) {
            if (stagingTorrents.value.some(torrent => equalsIgnoreCase(torrent.infoHash, _hash))) return _hash
        }
        return ignoreCached ? hash[0] : null
    }
</script>
<script>
    export let hash
    export let search
    export let torrentID = null
    export let size = '1.7rem'
    export let strokeWidth = '3'
    /** @type {'download' | 'watch'} download = queue; watch = stream / play online */
    export let action = 'download'
    // An Android TV streams and keeps nothing (owner rule R528, review of 4 Dec): every one of these buttons plays there.
    $: act = SUPPORTS.isTV ? 'watch' : action
    /** @type {(() => void) | null} */
    export let onWatch = null
    // No block at the Seeding Limit (owner 2026-11-11: "why the download block"): the engine starts a queued download whatever the
    // limit is, keeps its files, and at the limit stops sharing the finished download the most other people have (finishedShelf.js).
    const disabled = false
    $: activeHash = $loadedTorrent && $stagingTorrents && $seedingTorrents && $completedTorrents && (Array.isArray(hash) ? getActiveHash(hash) : hash)
    $: downloaded = ($completedTorrents.some(torrent => equalsIgnoreCase(torrent.infoHash, activeHash)) && !$completedTorrents.find(torrent => equalsIgnoreCase(torrent.infoHash, activeHash)).incomplete) || $seedingTorrents.some(torrent => equalsIgnoreCase(torrent.infoHash, activeHash)) || $stagingTorrents.some(torrent => equalsIgnoreCase(torrent.infoHash, activeHash)) || equalsIgnoreCase($loadedTorrent.infoHash, activeHash)
    $: idleIcon = act === 'watch' ? Play : Download
    $: idleTitle = act === 'watch'
      ? 'Watch Online'
      : 'Download'
    $: statusTitle = $completedTorrents.some(torrent => equalsIgnoreCase(torrent.infoHash, activeHash))
      ? ($completedTorrents.find(torrent => equalsIgnoreCase(torrent.infoHash, activeHash)).incomplete ? 'Download Incomplete' : 'Download Completed')
      : $seedingTorrents.some(torrent => equalsIgnoreCase(torrent.infoHash, activeHash))
        ? 'Sharing...'
        : $stagingTorrents.some(torrent => equalsIgnoreCase(torrent.infoHash, activeHash))
          ? 'Downloading...'
          : equalsIgnoreCase($loadedTorrent.infoHash, activeHash)
            ? 'Now Playing'
            : idleTitle

    function activate () {
      if (act === 'watch') {
        if (onWatch) onWatch()
        else if (downloaded) playActive(activeHash, search, torrentID, false)
        // With the server's file choice when the episode's list has this release (servedStart.js).
        else if (torrentID) playServed(torrentID, search, activeHash)
        return
      }
      if (!disabled && !downloaded && torrentID) queueServed(torrentID, search, activeHash)
    }
</script>
<button type='button' class='torrent-button d-flex align-items-center justify-content-center {$$restProps.class}' class:not-allowed={act === 'download' && (downloaded || disabled)} class:not-reactive={act === 'download' && (downloaded || disabled)} disabled={act === 'download' && disabled && !downloaded} title={statusTitle} use:click={activate}>
    <svelte:component this={$completedTorrents.some(torrent => equalsIgnoreCase(torrent.infoHash, activeHash)) ? ($completedTorrents.find(torrent => equalsIgnoreCase(torrent.infoHash, activeHash)).incomplete ? FolderX : FolderCheck) : $seedingTorrents.some(torrent => equalsIgnoreCase(torrent.infoHash, activeHash)) ? CloudUpload : $stagingTorrents.some(torrent => equalsIgnoreCase(torrent.infoHash, activeHash)) ? CloudDownload : equalsIgnoreCase($loadedTorrent.infoHash, activeHash) ? TvMinimalPlay : idleIcon} {size} {strokeWidth} style={downloaded ? (`color: ${$completedTorrents.some(torrent => equalsIgnoreCase(torrent.infoHash, activeHash)) ? 'var(--quaternary-color)' : $seedingTorrents.some(torrent => equalsIgnoreCase(torrent.infoHash, activeHash)) ? 'var(--tertiary-color)' : $stagingTorrents.some(torrent => equalsIgnoreCase(torrent.infoHash, activeHash)) ? 'var(--warning-color)' : 'var(--quaternary-color)'}`) : (($completedTorrents.find(torrent => equalsIgnoreCase(torrent.infoHash, activeHash))?.incomplete ? 'color: var(--error-color)' : ''))} />
</button>