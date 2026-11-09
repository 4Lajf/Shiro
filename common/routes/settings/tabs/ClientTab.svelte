<script>
  import { click } from '@/modules/lib/click.js'
  import { debounce, defaults } from '@/modules/util.js'
  import { COMMON } from '@/modules/bridge.js'
  import { toast } from 'svelte-sonner'
  import { Eraser, Trash2 } from 'lucide-svelte'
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
<h4 class='mb-10 font-weight-bold'>Downloads</h4>
<SettingCard title='Download Location' description='Where episodes are saved. The default is a temporary folder your system may empty.'>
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
      <button type='button' use:click={() => { settings.torrentPathNew = undefined; if (SUPPORTS.isAndroid) toast.dismiss() }} disabled={!settings.torrentPathNew} class='btn btn-danger btn-square input-group-append px-5 d-flex align-items-center' title='Use the default folder'><Eraser size='1.8rem' /></button>
    </div>
  </div>
</SettingCard>
<SettingCard title='Persist Files' description='Keep episodes after you play something else. Fills your disk quickly.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='torrent-persist' bind:checked={settings.torrentPersist} />
    <label for='torrent-persist'>{settings.torrentPersist ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
<SettingCard title='Auto-Expand Download Bar' description='Open the download bar at the bottom when a download starts.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='download-drawer-auto-expand' bind:checked={settings.downloadDrawerAutoExpand} />
    <label for='download-drawer-auto-expand'>{settings.downloadDrawerAutoExpand ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
<SettingCard title='Streamed Download' description="From a batch, download only the episode you're watching.">
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='torrent-streamed-download' bind:checked={settings.torrentStreamedDownload} />
    <label for='torrent-streamed-download'>{settings.torrentStreamedDownload ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
<SettingCard title='Disable Auto-Load' description="Don't resume the last download when the app starts.">
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='disable-torrent-autoload' bind:checked={settings.disableStartupTorrent} />
    <label for='disable-torrent-autoload'>{settings.disableStartupTorrent ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
<SettingCard
  title='Block Dangerous Files'
  description='Downloads that contain programs, scripts or disk images are never started.'
>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='torrent-block-dangerous' checked disabled />
    <label for='torrent-block-dangerous'>Always on</label>
  </div>
</SettingCard>

<h4 class='mb-10 font-weight-bold'>Library</h4>
<SettingCard title='Library Folders' description='More folders to look in for episodes, besides the download location. Desktop only.'>
  <div class='d-flex flex-column gap-10 w-md-400 w-full'>
    {#each settings.libraryFolders || [] as folder, i}
      <div class='d-flex align-items-center'>
        <span class='text-truncate flex-1 mr-10'>{folder}</span>
        <button type='button' class='btn btn-danger btn-square px-5 d-flex align-items-center flex-shrink-0' title='Remove' use:click={() => {
          settings.libraryFolders = (settings.libraryFolders || []).filter((_, idx) => idx !== i)
        }}><Trash2 size='1.8rem' /></button>
      </div>
    {/each}
    <button type='button' class='btn btn-primary align-self-start add-folder' use:click={() => {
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
<SettingCard title='Scan Library on Startup' description='Look through the library folders each time the app starts. Slow with big libraries.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='library-scan-startup' bind:checked={settings.libraryScanOnStartup} />
    <label for='library-scan-startup'>{settings.libraryScanOnStartup ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
<SettingCard title='On-Disk Shows First' description='In the Library, list shows with downloaded episodes first in each tab.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='library-hoist-ondisk' bind:checked={settings.libraryHoistOnDisk} />
    <label for='library-hoist-ondisk'>{settings.libraryHoistOnDisk ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
<p class='text-muted mt-20 mb-10'>What clicking an episode in a show's Library panel does.</p>
<SettingCard title='Click' description='Default: search for releases.'>
  <select class='form-control bg-dark mw-250 w-250 text-truncate' bind:value={settings.libraryEpClick}>
    <option value='torrentSearch'>Search for releases</option>
    <option value='playOnline'>Play this episode</option>
    <option value='playLatest'>Play latest episode</option>
    <option value='download'>Download this episode</option>
    <option value='downloadLatest'>Download latest episode</option>
    <option value='animeInfo'>Open show page</option>
  </select>
</SettingCard>
<SettingCard title='Double Click' description='Default: download the latest episode.'>
  <select class='form-control bg-dark mw-250 w-250 text-truncate' bind:value={settings.libraryEpDblClick}>
    <option value='downloadLatest'>Download latest episode</option>
    <option value='download'>Download this episode</option>
    <option value='torrentSearch'>Search for releases</option>
    <option value='playOnline'>Play this episode</option>
    <option value='playLatest'>Play latest episode</option>
    <option value='animeInfo'>Open show page</option>
  </select>
</SettingCard>
<SettingCard title='Middle Click' description='Default: play the latest episode, from disk when it is there.'>
  <select class='form-control bg-dark mw-250 w-250 text-truncate' bind:value={settings.libraryEpMiddleClick}>
    <option value='playLatest'>Play latest episode</option>
    <option value='playOnline'>Play this episode</option>
    <option value='torrentSearch'>Search for releases</option>
    <option value='download'>Download this episode</option>
    <option value='downloadLatest'>Download latest episode</option>
    <option value='animeInfo'>Open show page</option>
  </select>
</SettingCard>
<SettingCard title='Right Click' description='Default: open the show page. Replaces the right-click menu on episodes.'>
  <select class='form-control bg-dark mw-250 w-250 text-truncate' bind:value={settings.libraryEpRightClick}>
    <option value='animeInfo'>Open show page</option>
    <option value='torrentSearch'>Search for releases</option>
    <option value='playOnline'>Play this episode</option>
    <option value='playLatest'>Play latest episode</option>
    <option value='download'>Download this episode</option>
    <option value='downloadLatest'>Download latest episode</option>
  </select>
</SettingCard>

<h4 class='mb-10 font-weight-bold'>Connection</h4>
<SettingCard title='Transfer Speed Limit' description='Highest download and upload speed. 0 is no limit.'>
  <div class='input-group w-150 mw-full'>
    <ClampedNumber bind:bindTo={settings.torrentSpeed} min={0} max={500} step={1} class='form-control text-right bg-dark'/>
    <div class='input-group-append'>
      <span class='input-group-text bg-dark'>{settings.torrentSpeed ? 'MB/s' : 'Unlimited'}</span>
    </div>
  </div>
</SettingCard>
<SettingCard title='Max Connections' description="Peers to connect to per download. More is faster but can overload your router.">
  <ClampedNumber bind:bindTo={settings.maxConns} min={1} max={512} class='form-control text-right bg-dark mw-100 w-100 mw-full'/>
</SettingCard>
<SettingCard title='Seeding Limit' description='How many finished downloads keep sharing at once. More uses more memory.'>
  <ClampedNumber bind:bindTo={settings.seedingLimit} min={1} max={SUPPORTS.maxSeeding} class='form-control text-right bg-dark mw-100 w-100 mw-full'/>
</SettingCard>
<SettingCard title='Torrent Port' description='Network port for downloads. 0 picks one by itself.'>
  <ClampedNumber bind:bindTo={settings.torrentPort} min={0} max={65536} class='form-control text-right bg-dark mw-100 w-100 mw-full'/>
</SettingCard>
<SettingCard title='DHT Port' description='Network port for finding peers without a tracker. 0 picks one by itself.'>
  <ClampedNumber bind:bindTo={settings.dhtPort} min={0} max={65536} class='form-control text-right bg-dark mw-100 w-100 mw-full'/>
</SettingCard>
<SettingCard title='Disable DHT' description='Stop finding peers without a tracker. For private trackers; finds far fewer peers.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='torrent-dht' bind:checked={settings.torrentDHT} />
    <label for='torrent-dht'>{settings.torrentDHT ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
<SettingCard title='Disable PeX' description='Stop peers from sharing other peers. For private trackers; finds far fewer peers.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='torrent-pex' bind:checked={settings.torrentPeX} />
    <label for='torrent-pex'>{settings.torrentPeX ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
<SettingCard title='Disable µTP' description='Stop using the µTP connection type. Can help on some networks, but finds fewer peers.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='torrent-utp' bind:checked={settings.torrentUTP} />
    <label for='torrent-utp'>{settings.torrentUTP ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
{#if configTrackers()}
  <SettingCard title='Custom Trackers' description={`Tracker addresses, one per line (${settings.trackers.length} now). Downloads already running pick up changes after a restart.`} stacked={true}>
    <div class='d-flex flex-column align-items-start'>
      <textarea class='form-control w-md-500 w-full bg-dark hm-20' placeholder={defaults.trackers.join('\n') || ''} bind:value={trackers} on:input={(event) => { trackers = event.target.value; updateTrackers(event) }} />
      <ConfirmButton click={() => { settings.trackers = defaults.trackers; trackers = defaults.trackers.join('\n') || '' }} class='btn btn-danger d-flex align-items-center justify-content-center mt-10' confirmText='Confirm Reset' confirmClass='btn-danger-dim long-button' cancelClass='btn-secondary long-button' actionClass='d-inline-flex'>
        <span class='text-truncate'>Reset to Defaults</span>
      </ConfirmButton>
    </div>
  </SettingCard>
{/if}

{#if SUPPORTS.doh}
  <h4 class='mb-10 font-weight-bold'>DNS</h4>
  <SettingCard title='Use DNS Over HTTPS' description='Look up sites through an encrypted service. Helps when your internet provider blocks sites.'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='rss-dohtoggle' bind:checked={settings.enableDoH} />
      <label for='rss-dohtoggle'>{settings.enableDoH ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
  {#if settings.enableDoH}
    <SettingCard title='DNS Over HTTPS Address' description='The lookup service to use.'>
      <input type='url' class='form-control bg-dark w-300 mw-full text-truncate' bind:value={settings.doHURL} placeholder={defaults.doHURL} />
    </SettingCard>
  {/if}
{/if}

<style>
  /* Beside the text on wide windows, Add Folder lines up with the other controls on the right. */
  @media (min-width: 769px) {
    .add-folder {
      margin-left: auto;
    }
  }
</style>
