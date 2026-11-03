<script>
  import { click } from '@/modules/lib/click.js'
  import { debounce, defaults } from '@/modules/util.js'
  import { COMMON } from '@/modules/bridge.js'
  import { toast } from 'svelte-sonner'
  import { Eraser } from 'lucide-svelte'
  import ConfirmButton from '@/components/inputs/ConfirmButton.svelte'
  import ClampedNumber from '@/components/inputs/ClampedNumber.svelte'
  import SettingCard from '@/routes/settings/components/SettingCard.svelte'
  import { loadedTorrent, completedTorrents, seedingTorrents, stagingTorrents } from '@/modules/torrent.js'
  import { SUPPORTS } from '@/modules/support.js'
  export let settings
  export let requestFileAccess = () => {}

  let trackers = settings.trackers.join('\n') || ''
  const updateTrackers = debounce((event) => {
    const newTrackers = [...new Set(event.target.value.split('\n').map(line => line.trim()).filter(Boolean))]
    if (JSON.stringify(settings.trackers) !== JSON.stringify(newTrackers)) {
      settings.trackers = newTrackers
    }
  }, 800)
  function configTrackers() {
    if (settings.configTrackers) return true
    else if (Object.entries(settings.extensionsNew).length || [...completedTorrents.value, ...seedingTorrents.value, ...stagingTorrents.value, loadedTorrent.value].some(Boolean)) {
      settings.configTrackers = true
      return true
    }
  }
  function setTorrentPath() {
    COMMON.pickFolder('Select torrent download location').then(({ path, cancelled = false }) => {
      if (cancelled) {
        toast.warning('No Path Selected', {
          description: 'The torrent download location was not changed as the action was cancelled',
          duration: 5_000
        })
      }
      else if (SUPPORTS.isAndroid) requestFileAccess(path, () => settings.torrentPathNew = path)
      else settings.torrentPathNew = path
    })
  }
</script>

{#if SUPPORTS.doh}
  <h4 class='mb-10 font-weight-bold'>DNS Settings</h4>
  <SettingCard title='Use DNS Over HTTPS' description='Enables DNS Over HTTPS, useful if your ISP blocks certain domains.'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='rss-dohtoggle' bind:checked={settings.enableDoH} />
      <label for='rss-dohtoggle'>{settings.enableDoH ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
  <SettingCard title='DNS Over HTTPS URL' description='What URL to use for querying DNS Over HTTPS.'>
    <input type='url' class='form-control bg-dark w-300 mw-full text-truncate' bind:value={settings.doHURL} placeholder={defaults.doHURL} />
  </SettingCard>
{/if}

<h4 class='mb-10 font-weight-bold'>Client Settings</h4>
<SettingCard title='Download Location' description='Folder for downloads. The default temporary folder can be cleared by your system.'>
  <div class='input-group mw-100 w-400 flex-nowrap'>
    <div class='input-group-prepend'>
      <button type='button' use:click={setTorrentPath} class='btn btn-primary input-group-append d-flex align-items-center justify-content-center'><span>Select Folder</span></button>
    </div>
    {#if !SUPPORTS.isAndroid}
      <input type='url' class='form-control bg-dark mw-100 text-truncate' readonly bind:value={settings.torrentPathNew} placeholder='Default temporary folder' />
    {:else}
      <input type='text' class='form-control bg-dark mw-100 text-truncate' bind:value={settings.torrentPathNew} disabled={true} placeholder='Default temporary folder' />
    {/if}
    <div class='input-group-prepend'>
      <button type='button' use:click={() => { settings.torrentPathNew = undefined; if (SUPPORTS.isAndroid) toast.dismiss() }} disabled={!settings.torrentPathNew} class='btn btn-danger btn-square input-group-append px-5 d-flex align-items-center' title='Reset Location'><Eraser size='1.8rem' /></button>
    </div>
  </div>
</SettingCard>
<SettingCard
  title='Block Dangerous Files'
  description='Torrents with programs, scripts or disk images are never downloaded.'
>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='torrent-block-dangerous' checked disabled />
    <label for='torrent-block-dangerous'>Always on</label>
  </div>
</SettingCard>
<SettingCard title='Library Folders' description='Extra folders scanned for downloaded episodes, besides the download location. Desktop only.'>
  <div class='d-flex flex-column gap-10 w-full'>
    {#each settings.libraryFolders || [] as folder, i}
      <div class='d-flex align-items-center'>
        <span class='text-truncate flex-1 mr-10'>{folder}</span>
        <button type='button' class='btn btn-square' use:click={() => {
          settings.libraryFolders = (settings.libraryFolders || []).filter((_, idx) => idx !== i)
        }}>Remove</button>
      </div>
    {/each}
    <button type='button' class='btn btn-primary' use:click={() => {
      COMMON.pickFolder('Select library folder').then(({ path, cancelled = false }) => {
        if (cancelled || !path) return
        const next = [...(settings.libraryFolders || [])]
        if (next.includes(path)) {
          toast('Folder already added')
          return
        }
        next.push(path)
        settings.libraryFolders = next
      })
    }}>Add Folder</button>
  </div>
</SettingCard>
<SettingCard title='Scan Library on Startup' description='Scan library folders when the app starts. Can be slow with large libraries.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='library-scan-startup' bind:checked={settings.libraryScanOnStartup} />
    <label for='library-scan-startup'>{settings.libraryScanOnStartup ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
<SettingCard title='Hoist On-Disk Shows' description='In the Library, list shows with downloaded episodes first in each status tab.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='library-hoist-ondisk' bind:checked={settings.libraryHoistOnDisk} />
    <label for='library-hoist-ondisk'>{settings.libraryHoistOnDisk ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
<h4 class='mb-10 font-weight-bold'>Library Episode Clicks</h4>
<p class='text-muted mb-15 font-size-13'>Mouse actions on episodes in the Library details panel.</p>
<SettingCard title='Single Click' description='Default: torrent search.'>
  <select class='form-control bg-dark mw-250 w-250 text-truncate' bind:value={settings.libraryEpClick}>
    <option value='torrentSearch'>Torrent search (play / download)</option>
    <option value='playOnline'>Play this episode</option>
    <option value='playLatest'>Play latest aired</option>
    <option value='download'>Download this episode (best)</option>
    <option value='downloadLatest'>Download latest aired (best)</option>
    <option value='animeInfo'>Open anime info</option>
  </select>
</SettingCard>
<SettingCard title='Double Click' description='Default: download the latest aired episode.'>
  <select class='form-control bg-dark mw-250 w-250 text-truncate' bind:value={settings.libraryEpDblClick}>
    <option value='downloadLatest'>Download latest aired (best)</option>
    <option value='download'>Download this episode (best)</option>
    <option value='torrentSearch'>Torrent search (play / download)</option>
    <option value='playOnline'>Play this episode</option>
    <option value='playLatest'>Play latest aired</option>
    <option value='animeInfo'>Open anime info</option>
  </select>
</SettingCard>
<SettingCard title='Middle Click' description='Default: play the latest aired episode, from disk when it is there, otherwise through torrent search.'>
  <select class='form-control bg-dark mw-250 w-250 text-truncate' bind:value={settings.libraryEpMiddleClick}>
    <option value='playLatest'>Play latest aired</option>
    <option value='playOnline'>Play this episode</option>
    <option value='torrentSearch'>Torrent search (play / download)</option>
    <option value='download'>Download this episode (best)</option>
    <option value='downloadLatest'>Download latest aired (best)</option>
    <option value='animeInfo'>Open anime info</option>
  </select>
</SettingCard>
<SettingCard title='Right Click' description='Default: open anime info. This replaces the right-click menu on episodes.'>
  <select class='form-control bg-dark mw-250 w-250 text-truncate' bind:value={settings.libraryEpRightClick}>
    <option value='animeInfo'>Open anime info</option>
    <option value='torrentSearch'>Torrent search (play / download)</option>
    <option value='playOnline'>Play this episode</option>
    <option value='playLatest'>Play latest aired</option>
    <option value='download'>Download this episode (best)</option>
    <option value='downloadLatest'>Download latest aired (best)</option>
  </select>
</SettingCard>
<SettingCard title='Persist Files' description='Keep files after you play something new. Fills storage quickly.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='torrent-persist' bind:checked={settings.torrentPersist} />
    <label for='torrent-persist'>{settings.torrentPersist ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
<SettingCard title='Auto-Expand Download Bar' description='Open the download bar at the bottom of the app when a download starts.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='download-drawer-auto-expand' bind:checked={settings.downloadDrawerAutoExpand} />
    <label for='download-drawer-auto-expand'>{settings.downloadDrawerAutoExpand ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
<SettingCard title='Streamed Download' description="Download only the episode you're watching, not the whole batch.">
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='torrent-streamed-download' bind:checked={settings.torrentStreamedDownload} />
    <label for='torrent-streamed-download'>{settings.torrentStreamedDownload ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
<SettingCard title='Transfer Speed Limit' description='Max download/upload speed. 0 is unlimited.'>
  <div class='input-group w-100 mw-full'>
    <ClampedNumber bind:bindTo={settings.torrentSpeed} min={0} max={500} step={1} class='form-control text-right bg-dark'/>
    <div class='input-group-append'>
      <span class='input-group-text bg-dark'>{settings.torrentSpeed ? 'MB/s' : 'Unlimited'}</span>
    </div>
  </div>
</SettingCard>
<SettingCard title='Max Number of Connections' description="Peers per torrent. More is faster but can hit your router's limit.">
  <ClampedNumber bind:bindTo={settings.maxConns} min={1} max={512} class='form-control text-right bg-dark mw-100 w-100 mw-full'/>
</SettingCard>
<SettingCard title='Seeding Limit' description='How many torrents seed at once. Higher uses more memory.'>
  <ClampedNumber bind:bindTo={settings.seedingLimit} min={1} max={SUPPORTS.maxSeeding} class='form-control text-right bg-dark mw-100 w-100 mw-full'/>
</SettingCard>
<SettingCard title='Torrent Port' description='Port used for Torrent connections. 0 is automatic.'>
  <ClampedNumber bind:bindTo={settings.torrentPort} min={0} max={65536} class='form-control text-right bg-dark mw-100 w-100 mw-full'/>
</SettingCard>
<SettingCard title='DHT Port' description='Port used for DHT connections. 0 is automatic.'>
  <ClampedNumber bind:bindTo={settings.dhtPort} min={0} max={65536} class='form-control text-right bg-dark mw-100 w-100 mw-full'/>
</SettingCard>
<SettingCard title='Disable DHT' description='Disables Distributed Hash Tables for use in private trackers to improve privacy. Might greatly reduce the amount of discovered peers.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='torrent-dht' bind:checked={settings.torrentDHT} />
    <label for='torrent-dht'>{settings.torrentDHT ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
<SettingCard title='Disable PeX' description='Disables Peer Exchange for use in private trackers to improve privacy. Might greatly reduce the amount of discovered peers.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='torrent-pex' bind:checked={settings.torrentPeX} />
    <label for='torrent-pex'>{settings.torrentPeX ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
<SettingCard title='Disable µTP' description='Disables the µTP (UDP-based) peer connection protocol. May improve stability on some networks but can reduce the number of available peers.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='torrent-utp' bind:checked={settings.torrentUTP} />
    <label for='torrent-utp'>{settings.torrentUTP ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
<SettingCard title='Disable Auto-Load' description="Don't reload the last torrent when the app starts.">
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='disable-torrent-autoload' bind:checked={settings.disableStartupTorrent} />
    <label for='disable-torrent-autoload'>{settings.disableStartupTorrent ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
{#if configTrackers()}
  <SettingCard title='Custom Trackers' description='Tracker URLs, one per line. Existing torrents pick up changes after a restart.'>
    <div class='d-flex flex-column'>
        <span class='text-muted font-weight-semi-bold align-self-center'>
          {settings.trackers.length} Tracker{settings.trackers.length === 1 ? '' : 's'}
        </span>
      <textarea class='form-control w-md-500 w-full bg-dark hm-20' placeholder={defaults.trackers.join('\n') || ''} bind:value={trackers} on:input={(event) => { trackers = event.target.value; updateTrackers(event) }} />
      <ConfirmButton click={() => { settings.trackers = defaults.trackers; trackers = defaults.trackers.join('\n') || '' }} class='btn btn-secondary d-flex align-items-center justify-content-center mt-10 long-button' confirmText='Confirm Reset' actionClass='d-inline-flex'>
        <span class='text-truncate'>Reset to Defaults</span>
      </ConfirmButton>
    </div>
  </SettingCard>
{/if}