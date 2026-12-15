<script context='module'>
  import { writable } from 'simple-store-svelte'
  import { TORRENT } from '@/modules/bridge.js'

  const torrent = writable({ peers: null, up: null, down: null })
  let listening = false
  function ensureListening () {
    if (listening) return
    listening = true
    TORRENT.onCurrentStats(detail => {
      torrent.set({
        peers: detail?.numPeers || 0,
        up: detail?.uploadSpeed || 0,
        down: detail?.downloadSpeed || 0
      })
    })
  }
</script>

<script>
  import { Users, ArrowDown, ArrowUp } from 'lucide-svelte'
  import { fastPrettyBytes } from '@/modules/util.js'

  export let visible = true

  ensureListening()
</script>

{#if visible}
  <span class='icon'><Users class='pt-5 block-scale-30' strokeWidth={3} /> </span>
  <span class='stats font-scale-24'>{$torrent.peers ?? '–'}</span>
  <span class='icon'><ArrowDown class='block-scale-30' /></span>
  <span class='stats font-scale-24'>{$torrent.down == null ? '–' : fastPrettyBytes($torrent.down) + '/s'}</span>
  <span class='icon'><ArrowUp class='block-scale-30' /></span>
  <span class='stats font-scale-24'>{$torrent.up == null ? '–' : fastPrettyBytes($torrent.up) + '/s'}</span>
{/if}

<style>
  .stats {
    font-size: 2.3rem;
    padding-top: 1.5rem;
    white-space: nowrap;
    font-weight: 600;
    font-family: Roboto, Arial, Helvetica, sans-serif;
    font-variant-numeric: tabular-nums;
  }

  .icon {
    font-size: 2.8rem;
    padding: 1.5rem;
    display: flex;
  }

  @media (max-width: 480px) {
    .stats {
      font-size: 12.5px;
      padding-top: 4px;
    }
    .icon {
      font-size: 14px;
      padding: 4px;
    }
  }
  :global(:root.phone:not(.tv)) .stats {
    font-size: 12.5px;
    padding-top: 4px;
  }
  :global(:root.phone:not(.tv)) .icon {
    font-size: 14px;
    padding: 4px;
  }
</style>
