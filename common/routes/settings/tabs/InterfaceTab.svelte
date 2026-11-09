<script>
  import { variables, setStyle, setScale } from '@/modules/themes.js'
  import { click } from '@/modules/lib/click.js'
  import HomeSections from '@/routes/settings/components/HomeSections.svelte'
  import { ELECTRON } from '@/modules/bridge.js'
  import SettingCard from '@/routes/settings/components/SettingCard.svelte'
  import { SUPPORTS } from '@/modules/support.js'
  import { Trash2, RotateCcw } from 'lucide-svelte'
  import { genreList, tagList } from '@/modules/anime/anime.js'
  import CustomDropdown from '@/components/CustomDropdown.svelte'
  import Helper from '@/modules/providers/helper.js'
  export let settings
  const listStatus = [['Watching', 'CURRENT'], ['Planning', 'PLANNING'], ['Paused', 'PAUSED'], ['Completed', 'COMPLETED'], ['Dropped', 'DROPPED'], ['Rewatching', 'REPEATING'], ['Not on List', 'NOTONLIST']]
</script>
<h4 class='mb-10 font-weight-bold'>Interface</h4>

<SettingCard title='Theme' description='How the app looks.'>
  <select class='form-control bg-dark w-160 mw-full text-truncate' bind:value={settings.presetTheme} on:change={() => setStyle()}>
    <option value='default-dark' selected>Default (Dark)</option>
    <option value='default-amoled'>Default (AMOLED)</option>
  </select>
</SettingCard>

<SettingCard title='Scale' description='Size of text, buttons and everything else.'>
  <div class='form-group w-160 flex-shrink-0 my-auto'>
    <input class='w-full p-2 bg-dark-light' type='range' id='ui-scale' min='0.5' max='2' step='0.05' bind:value={settings.uiScale} on:change={() => setScale()}/>
    <div class='d-flex align-items-center justify-content-center gap-2 position-relative'>
      <strong>{Math.round(settings.uiScale * 100)}%</strong>
      <button type='button' use:click={() => { settings.uiScale = 1; setScale() }} class='btn btn-danger btn-square px-5 d-flex align-items-center position-absolute right-0' title='Reset' disabled={settings.uiScale === 1}><RotateCcw size='1.8rem' /></button>
    </div>
  </div>
</SettingCard>

<SettingCard title='Card Type' description='Size of the show cards across the app.'>
  <select class='form-control bg-dark w-100 mw-full text-truncate' bind:value={settings.cards}>
    <option value='small' selected>Small</option>
    <option value='full'>Full</option>
  </select>
</SettingCard>

<SettingCard title='Card Icons' description='Show sub, dub and age-rating icons on cards.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='card-audio' bind:checked={settings.cardAudio} />
    <label for='card-audio'>{settings.cardAudio ? 'On' : 'Off'}</label>
  </div>
</SettingCard>

{#if !Helper.isAniAuth()}
  <SettingCard title='Preferred Title Language' description='Which title each show is listed under.'>
    <select class='form-control bg-dark mw-150 w-150' bind:value={settings.titleLang}>
      <option value='romaji' selected>Japanese (romaji)</option>
      <option value='english'>English</option>
    </select>
  </SettingCard>
{/if}

<SettingCard title='Watch Together' description='Show Lobby in the sidebar, to watch in sync with friends. Everyone needs the same episode.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='syncplay' bind:checked={settings.syncplay} on:change={() => { settings.w2g = settings.syncplay }} />
    <label for='syncplay'>{settings.syncplay ? 'On' : 'Off'}</label>
  </div>
</SettingCard>

<SettingCard title='Donate Button' description='Show the Donate button in the sidebar.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='donate' bind:checked={settings.donate} />
    <label for='donate'>{settings.donate ? 'On' : 'Off'}</label>
  </div>
</SettingCard>

<h4 class='mb-10 font-weight-bold'>Content</h4>

<SettingCard title='Prefer Dubs' description='Hide a show from Continue Watching until its next dub is out.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='prefer-dubs' bind:checked={settings.preferDubs} />
    <label for='prefer-dubs'>{settings.preferDubs ? 'On' : 'Off'}</label>
  </div>
</SettingCard>

<SettingCard title='Spoiler Control' description='Minimal hides images, Moderate also descriptions, Strict also titles and ratings, Hermit also durations.'>
  <select class='form-control bg-dark w-150 mw-full text-truncate' bind:value={settings.spoilers} on:change={(event) => { if (event.target.value === 'off') settings.spoilerStatus = [] }}>
    <option value='off' selected>Off</option>
    <option value='minimal'>Minimal</option>
    <option value='moderate'>Moderate</option>
    <option value='strict'>Strict</option>
    <option value='hermit'>Hermit</option>
  </select>
</SettingCard>

{#if settings.spoilers !== 'off'}
  <SettingCard title='Spoiler Status' description='List statuses where spoilers are hidden.'>
    <div>
      {#each settings.spoilerStatus as status, i}
        <div class='input-group mb-10 w-210 mw-full'>
          <select id='spoiler-status-{i}' class='w-100 form-control mw-full bg-dark text-truncate' bind:value={settings.spoilerStatus[i]}>
            <option disabled value=''>Select a status</option>
            {#each listStatus.filter(option => option[1] !== 'COMPLETED').filter(option => !settings.spoilerStatus.includes(option[1]) || status === option[1]) as option}
              <option value='{option[1]}'>{option[0]}</option>
            {/each}
          </select>
          <div class='input-group-append'>
            <button type='button' use:click={() => { settings.spoilerStatus.splice(i, 1); settings.spoilerStatus = settings.spoilerStatus }} class='btn btn-danger btn-square input-group-append px-5 d-flex align-items-center'><Trash2 size='1.8rem' /></button>
          </div>
        </div>
      {/each}
      <button type='button' disabled={listStatus.filter(option => option[1] !== 'COMPLETED').every(option => settings.spoilerStatus.includes(option[1]))} use:click={() => { settings.spoilerStatus = [...settings.spoilerStatus, ''] }} class='btn btn-primary mb-10 d-flex align-items-center justify-content-center'><span>Add Status</span></button>
    </div>
  </SettingCard>
{/if}

<SettingCard title='Adult Content' description='Adult adds 18+ anime, usually with nudity, to search. Hentai also adds hentai to search, genres, tags and the home page.'>
  <select class='form-control bg-dark w-100 mw-full text-truncate' bind:value={settings.adult}>
    <option value='none' selected>None</option>
    <option value='adult'>Adult</option>
    <option value='hentai'>Hentai</option>
  </select>
</SettingCard>

{#if settings.adult === 'hentai'}
  <SettingCard title='Hentai Banner' description='Show only hentai in the home page banner.'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='hentai-banner' bind:checked={settings.hentaiBanner} />
      <label for='hentai-banner'>{settings.hentaiBanner ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
{/if}

<h4 class='mb-10 font-weight-bold'>Accessibility</h4>

<SettingCard title='Show Labels' description='Show text names under icons and buttons across the app.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='show-labels' bind:checked={settings.showLabels} on:change={() => setScale()} />
    <label for='show-labels'>{settings.showLabels ? 'On' : 'Off'}</label>
  </div>
</SettingCard>

<SettingCard title='Expandable Sidebar' description='Let the sidebar widen to show page names.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='disable-sidebar' bind:checked={settings.expandingSidebar} />
    <label for='disable-sidebar'>{settings.expandingSidebar ? 'On' : 'Off'}</label>
  </div>
</SettingCard>

{#if SUPPORTS.isAndroid}
  <SettingCard title='Expandable Lists' description='Lists on a show page, like recommendations, open as dropdowns instead of scrolling sideways. Scrolling suits small screens better.'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='toggle-list' bind:checked={settings.toggleList} />
      <label for='toggle-list'>{settings.toggleList ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
{/if}

<h4 class='mb-10 font-weight-bold'>Notifications</h4>

<SettingCard title='System Notifications' description='Also show notifications in your system, not only in the app.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='system-notify' bind:checked={settings.systemNotify} />
    <label for='system-notify'>{settings.systemNotify ? 'On' : 'Off'}</label>
  </div>
</SettingCard>

{#if Helper.isAniAuth()}
  <!-- On/Off: with AniList's "is out in Japan" airing notices dropped (owner 2026-11-09: "Notify only when subs are out"), All and
       Limited show the same thing. Stored values stay: off is 'none', on keeps a saved 'limited' and otherwise is 'all'. -->
  <SettingCard title='AniList Notifications' description='Notifications from your AniList account, such as newly announced shows.'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='ani-notify' checked={settings.aniNotify !== 'none'}
        on:change={(e) => { settings.aniNotify = e.currentTarget.checked ? (settings.aniNotify === 'limited' ? 'limited' : 'all') : 'none' }} />
      <label for='ani-notify'>{settings.aniNotify !== 'none' ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
{/if}

<SettingCard title='New Episode Notifications' description='Notify when a new episode comes out, for shows in these lists.'>
  <div>
    {#each settings.releasesNotify as status, i}
      <div class='input-group mb-10 w-210 mw-full'>
        <select id='dubs-notify-{i}' class='w-100 form-control mw-full bg-dark text-truncate' bind:value={settings.releasesNotify[i]} >
          <option disabled value=''>Select a status</option>
          {#each listStatus.filter(option => !settings.releasesNotify.includes(option[1]) || status === option[1]) as option}
            <option value='{option[1]}'>{option[0]}</option>
          {/each}
        </select>
        <div class='input-group-append'>
          <button type='button' use:click={() => { settings.releasesNotify.splice(i, 1); settings.releasesNotify = settings.releasesNotify }} class='btn btn-danger btn-square input-group-append px-5 d-flex align-items-center'><Trash2 size='1.8rem' /></button>
        </div>
      </div>
    {/each}
    <button type='button' disabled={listStatus.every(option => settings.releasesNotify.includes(option[1]))} use:click={() => { settings.releasesNotify = [...settings.releasesNotify, ''] }} class='btn btn-primary mb-10 mr-10 d-flex align-items-center justify-content-center'><span>Add Status</span></button>
  </div>
</SettingCard>

<SettingCard title='RSS Feed' description='Notify about new RSS entries for shows in these lists.'>
  <div>
    {#each settings.rssNotify as status, i}
      <div class='input-group mb-10 w-210 mw-full'>
        <select id='rss-notify-{i}' class='w-100 form-control mw-full bg-dark text-truncate' bind:value={settings.rssNotify[i]} >
          <option disabled value=''>Select a status</option>
          {#each listStatus.filter(option => !settings.rssNotify.includes(option[1]) || status === option[1]) as option}
            <option value='{option[1]}'>{option[0]}</option>
          {/each}
        </select>
        <div class='input-group-append'>
          <button type='button' use:click={() => { settings.rssNotify.splice(i, 1); settings.rssNotify = settings.rssNotify }} class='btn btn-danger btn-square input-group-append px-5 d-flex align-items-center'><Trash2 size='1.8rem' /></button>
        </div>
      </div>
    {/each}
    <button type='button' disabled={listStatus.every(option => settings.rssNotify.includes(option[1]))} use:click={() => { settings.rssNotify = [...settings.rssNotify, ''] }} class='btn btn-primary mb-10 d-flex align-items-center justify-content-center'><span>Add Status</span></button>
  </div>
</SettingCard>

{#each ['Sub', 'Dub', 'Hentai'] as type}
  {#if type !== 'Hentai' || settings.adult === 'hentai'}
    <SettingCard title='{type} Announcements' description={`Notify when ${type === 'Dub' ? 'a dub' : type === 'Sub' ? 'a new show' : 'a new hentai'} gets an air date. Following means only shows on your list.`}>
      <select class='form-control bg-dark w-120 mw-120 text-truncate' bind:value={settings[`${type.toLowerCase()}Announce`]}>
        <option value='all' selected>All</option>
        <option value='following'>Following</option>
        <option value='none'>None</option>
      </select>
    </SettingCard>
  {/if}
{/each}

<h4 class='mb-10 font-weight-bold'>Home Screen</h4>

{#if Helper.isAuthorized()}
  <SettingCard title='Hide My Anime' description='Hide shows already on your list from the default home sections.'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='hide-my-anime' bind:checked={settings.hideMyAnime} />
      <label for='hide-my-anime'>{settings.hideMyAnime ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
{/if}

<SettingCard title='Airing Time On One Line' description='Keep countdowns like “Episode 3 in 2h 5m” on one line on narrow cards.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='airing-time-one-line' bind:checked={settings.airingTimeOneLine} />
    <label for='airing-time-one-line'>{settings.airingTimeOneLine ? 'On' : 'Off'}</label>
  </div>
</SettingCard>

<SettingCard title='RSS Feeds' description='Release feeds shown as rows on the home screen. More than 5 can get blocked for asking too often.' stacked={true}>
  <div>
    {#each settings.rssFeedsNew as _, i}
      <div class='input-group mb-10 w-500 mw-full'>
        <input type='text' class='form-control w-150 mw-full bg-dark text-truncate' placeholder='New Releases' autocomplete='off' bind:value={settings.rssFeedsNew[i][0]} />
        <input id='rss-feed-{i}' type='text' list='rss-feed-list-{i}' class='w-400 form-control mw-full bg-dark text-truncate' placeholder='Feed URL' autocomplete='off' bind:value={settings.rssFeedsNew[i][1]} />
        <div class='input-group-append'>
          <button type='button' use:click={() => { settings.rssFeedsNew.splice(i, 1); settings.rssFeedsNew = settings.rssFeedsNew }} class='btn btn-danger btn-square input-group-append px-5 d-flex align-items-center'><Trash2 size='1.8rem' /></button>
        </div>
      </div>
    {/each}
    <button type='button' use:click={() => { settings.rssFeedsNew[settings.rssFeedsNew.length] = ['New Releases', null] }} class='btn btn-primary mb-10 d-flex align-items-center justify-content-center'><span>Add Feed</span></button>
  </div>
</SettingCard>

<SettingCard title='Custom Sections' description='Your own home sections, built from genres and tags.' stacked={true}>
  <div>
    {#each settings.customSections as _, i}
      {#if i === 0}
        <div class='d-flex mb-5 w-480 mw-full'>
          <div class='flex-shrink-1 w-150 font-size-16 text-center font-weight-bold'>Name</div>
          <div class='flex-shrink-1 w-150 font-size-16 text-center font-weight-bold'>Genres</div>
          <div class='flex-shrink-1 w-150 mr-5 font-size-16 text-center font-weight-bold'>Tags</div>
          <div class='flex-shrink-1 w-30 font-size-16 text-center font-weight-bold hidden'>&nbsp;</div>
        </div>
      {/if}
      <div class='d-flex mb-10 w-480 mw-full'>
        <div class='position-relative flex-shrink-1 w-150'>
          <input
            type='text'
            class='form-control bg-dark fix-border-right text-capitalize text-truncate'
            placeholder='Name'
            autocomplete='off'
            bind:value={settings.customSections[i][0]}
          />
        </div>
        <div class='position-relative flex-shrink-1 w-150'>
          <CustomDropdown id={`genre-is-${i}`} options={genreList} bind:value={settings.customSections[i][1]} disabled={settings.customSections[i][1]?.includes('N/A')}/>
        </div>
        <div class='position-relative flex-shrink-1 w-150'>
          <CustomDropdown id={`tag-is-${i}`} options={tagList} bind:value={settings.customSections[i][2]} disabled={settings.customSections[i][2]?.includes('N/A')}/>
        </div>
        <div class='input-group-append'>
          <button type='button' use:click={() => { settings.customSections.splice(i, 1); settings.customSections = settings.customSections }} class='btn btn-danger btn-square input-group-append px-5 d-flex align-items-center'><Trash2 size='1.8rem' /></button>
        </div>
      </div>
    {/each}
    <button type='button' use:click={() => { settings.customSections[settings.customSections.length] = ['New Section', [], [], [], []] }} class='btn btn-primary mb-10 d-flex align-items-center justify-content-center'><span>Add Section</span></button>
  </div>
</SettingCard>

<SettingCard title='Sections And Order' description='Which sections the home screen shows, in this order.' stacked={true}>
  <div class='position-relative'>
    <HomeSections bind:homeSections={settings.homeSections} />
  </div>
</SettingCard>

{#if SUPPORTS.discord}
  <h4 class='mb-10 font-weight-bold'>Discord</h4>
  <SettingCard title='Discord Rich Presence' description="Show what you're watching on Discord. Limited hides the show and episode.">
    <select class='form-control bg-dark w-100 mw-full text-truncate' bind:value={settings.enableRPC}>
      <option value='full' selected>Full</option>
      <option value='limited'>Limited</option>
      <option value='disabled'>Off</option>
    </select>
  </SettingCard>
{/if}

<h4 class='mb-10 font-weight-bold'>Advanced</h4>

{#if SUPPORTS.angle}
  <SettingCard title='Graphics Backend' description='Leave on Default unless the app flickers. A wrong choice can stop the app from starting.'>
    <select class='form-control bg-dark w-300 mw-full text-truncate' bind:value={settings.angle} on:change={() => ELECTRON.setAngle(settings.angle)}>
      <option value='default' selected>Default</option>
      <option value='d3d9'>D3D9</option>
      <option value='d3d11'>D3D11</option>
      <option value='warp'>Warp [Software D3D11]</option>
      <option value='gl'>GL</option>
      <option value='gles'>GLES</option>
      <option value='swiftshader'>SwiftShader</option>
      <option value='vulkan'>Vulkan</option>
      <option value='metal'>Metal</option>
    </select>
  </SettingCard>
{/if}

<SettingCard title='CSS Variables' description='Your own colours and sizes, written as CSS variables. For advanced users.'>
  <div class='d-flex flex-column'>
    <textarea class='form-control w-md-500 w-full bg-dark' placeholder='--accent-color: #e5204c;' bind:value={$variables} />
    <button type='button' use:click={() => ELECTRON.openDevTools()} class='btn btn-primary d-none align-items-center justify-content-center mt-10' class:d-flex={!SUPPORTS.isAndroid}><span class='text-truncate'>Open Devtools</span></button>
  </div>
</SettingCard>

<style>
  .w-210 {
    width: 21rem;
  }
  .w-480 {
    width: 48rem;
  }
  textarea {
    min-height: 6.6rem;
  }
  .fix-border-right {
    border-top-right-radius: 0 !important;
    border-bottom-right-radius: 0 !important;
  }
</style>
