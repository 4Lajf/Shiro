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
    gap: 1.2rem;
    padding: 0.45rem 0.9rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsla(var(--dark-color-hsl), 0.72);
    color: hsla(var(--white-color-hsl), 0.84);
    line-height: 1;
    white-space: nowrap;
  }

  .stat-item {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
  }

  .stats {
    font-size: 1.25rem;
    white-space: nowrap;
    font-weight: 600;
    font-family: Roboto, Arial, Helvetica, sans-serif;
    font-variant-numeric: tabular-nums;
  }

  .stat-item :global(.stat-icon) {
    width: 1.35rem;
    height: 1.35rem;
    flex-shrink: 0;
    color: hsla(var(--white-color-hsl), 0.65);
  }

  :global(:root.tv) .torrent-stats-row {
    background: var(--dark-color);
    padding: 0.55rem 1.05rem;
    gap: 1.35rem;
  }
  :global(:root.tv) .stats {
    font-size: 1.35rem;
  }
  :global(:root.tv) .stat-item :global(.stat-icon) {
    width: 1.45rem;
    height: 1.45rem;
  }

  @media (max-width: 575px) {
    .torrent-stats-row {
      gap: 10px;
      padding: 4px 8px;
      background: transparent;
    }
    .stat-item {
      gap: 4px;
    }
    .stats {
      font-size: 12px;
    }
    .stat-item :global(.stat-icon) {
      width: 13px;
      height: 13px;
    }
  }
  :global(:root.phone:not(.tv)) .torrent-stats-row {
    gap: 10px;
    padding: 4px 8px;
    background: transparent;
  }
  :global(:root.phone:not(.tv)) .stat-item {
    gap: 4px;
  }
  :global(:root.phone:not(.tv)) .stats {
    font-size: 12px;
  }
  :global(:root.phone:not(.tv)) .stat-item :global(.stat-icon) {
    width: 13px;
    height: 13px;
  }
</style>
