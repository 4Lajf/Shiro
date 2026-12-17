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
  <div class='torrent-stats-row d-inline-flex align-items-center justify-content-center'>
    <span class='stat-item'>
      <Users class='stat-icon' strokeWidth={2.5} />
      <span class='stats'>{$torrent.peers ?? '–'}</span>
    </span>
    <span class='stat-item'>
      <ArrowDown class='stat-icon' strokeWidth={2.5} />
      <span class='stats'>{$torrent.down == null ? '–' : fastPrettyBytes($torrent.down) + '/s'}</span>
    </span>
    <span class='stat-item'>
      <ArrowUp class='stat-icon' strokeWidth={2.5} />
      <span class='stats'>{$torrent.up == null ? '–' : fastPrettyBytes($torrent.up) + '/s'}</span>
    </span>
  </div>
{/if}

<style>
  .torrent-stats-row {
    gap: 1.6rem;
    padding: 0.9rem 0.6rem;
    line-height: 1;
    white-space: nowrap;
  }

  .stat-item {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
  }

  .stats {
    font-size: 1.8rem;
    white-space: nowrap;
    font-weight: 600;
    font-family: Roboto, Arial, Helvetica, sans-serif;
    font-variant-numeric: tabular-nums;
  }

  .stat-item :global(.stat-icon) {
    width: 1.8rem;
    height: 1.8rem;
    flex-shrink: 0;
  }

  @media (max-width: 575px) {
    .torrent-stats-row {
      gap: 12px;
      padding: 4px 6px;
    }
    .stat-item {
      gap: 4px;
    }
    .stats {
      font-size: 12.5px;
    }
    .stat-item :global(.stat-icon) {
      width: 14px;
      height: 14px;
    }
  }
  :global(:root.phone:not(.tv)) .torrent-stats-row {
    gap: 12px;
    padding: 4px 6px;
  }
  :global(:root.phone:not(.tv)) .stat-item {
    gap: 4px;
  }
  :global(:root.phone:not(.tv)) .stats {
    font-size: 12.5px;
  }
  :global(:root.phone:not(.tv)) .stat-item :global(.stat-icon) {
    width: 14px;
    height: 14px;
  }
</style>
