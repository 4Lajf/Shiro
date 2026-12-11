<script>
  import { variables, setStyle, setScale } from '@/modules/themes.js'
  import { click } from '@/modules/lib/click.js'
  import HomeSections from '@/routes/settings/components/HomeSections.svelte'
  import { ELECTRON } from '@/modules/bridge.js'
  import SettingCard from '@/routes/settings/components/SettingCard.svelte'
  import ChoiceChips from '@/routes/settings/components/ChoiceChips.svelte'
  import { SUPPORTS } from '@/modules/support.js'
  import { Trash2, RotateCcw } from 'lucide-svelte'
  import { genreList, tagList } from '@/modules/anime/anime.js'
  import CustomDropdown from '@/components/CustomDropdown.svelte'
  import SelectMenu from '@/components/SelectMenu.svelte'
  import Helper from '@/modules/providers/helper.js'
  export let settings
  export let simple = false
  const listStatus = [['Watching', 'CURRENT'], ['Planning', 'PLANNING'], ['Paused', 'PAUSED'], ['Completed', 'COMPLETED'], ['Dropped', 'DROPPED'], ['Rewatching', 'REPEATING']]

  const THEME_OPTIONS = [
    { value: 'default-dark', label: 'Default (Dark)' },
    { value: 'default-amoled', label: 'Default (AMOLED)' }
  ]
  const CARD_OPTIONS = [
    { value: 'small', label: 'Small' },
    { value: 'full', label: 'Full' }
  ]
  const TITLE_LANG_OPTIONS = [
    { value: 'romaji', label: 'Japanese (romaji)' },
    { value: 'english', label: 'English' }
  ]
  const SPOILER_OPTIONS = [
    { value: 'off', label: 'Off' },
    { value: 'minimal', label: 'Minimal' },
    { value: 'moderate', label: 'Moderate' },
    { value: 'strict', label: 'Strict' },
    { value: 'hermit', label: 'Hermit' }
  ]
  const ADULT_OPTIONS = [
    { value: 'none', label: 'None' },
    { value: 'adult', label: 'Adult' },
    { value: 'hentai', label: 'Hentai' }
  ]
  const CHINESE_ANIME_OPTIONS = [
    { value: 'all', label: 'Show all' },
    { value: 'popular', label: 'Popular only' },
    { value: 'hide', label: 'Hide all' }
  ]
  const ANNOUNCE_OPTIONS = [
    { value: 'all', label: 'All' },
    { value: 'following', label: 'Only my list' },
    { value: 'none', label: 'None' }
  ]
  const RPC_OPTIONS = [
    { value: 'full', label: 'Full' },
    { value: 'limited', label: 'Limited' },
    { value: 'disabled', label: 'Off' }
  ]
  const ANGLE_OPTIONS = [
    { value: 'default', label: 'Default' },
    { value: 'd3d9', label: 'D3D9' },
    { value: 'd3d11', label: 'D3D11' },
    { value: 'warp', label: 'Warp [Software D3D11]' },
    { value: 'gl', label: 'GL' },
    { value: 'gles', label: 'GLES' },
    { value: 'swiftshader', label: 'SwiftShader' },
    { value: 'vulkan', label: 'Vulkan' },
    { value: 'metal', label: 'Metal' }
  ]
</script>
{#if !simple}
  <h4 class='mb-10 font-weight-bold'>Interface</h4>
{/if}

<SettingCard title='Theme' description='How the app looks.'>
  <SelectMenu variant='control' class='bg-dark w-160 mw-full' label='Theme' options={THEME_OPTIONS} bind:value={settings.presetTheme} on:change={() => setStyle()} />
</SettingCard>

<SettingCard title='Scale' description='Size of text, buttons and everything else.'>
  <div class='form-group w-160 flex-shrink-0 my-auto'>
    <input class='scale-slider w-full' type='range' id='ui-scale' min='0.5' max='2' step='0.05' style='--range-pct: {Math.round(((settings.uiScale - 0.5) / 1.5) * 100)}%;' bind:value={settings.uiScale} on:change={() => setScale()}/>
    <div class='d-flex align-items-center justify-content-center gap-2 position-relative'>
      <strong>{Math.round(settings.uiScale * 100)}%</strong>
      <button type='button' use:click={() => { settings.uiScale = 1; setScale() }} class='btn btn-danger px-10 d-flex align-items-center text-nowrap' disabled={settings.uiScale === 1}><RotateCcw size='1.8rem' /><span class='ml-5'>Reset</span></button>
    </div>
  </div>
</SettingCard>

<SettingCard title='Card type' description='Size of the show cards across the app.'>
  <SelectMenu variant='control' class='bg-dark w-100 mw-full' label='Card type' options={CARD_OPTIONS} bind:value={settings.cards} />
</SettingCard>

{#if !simple}
<SettingCard title='Card icons' description='Show sub, dub and age-rating icons on cards.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='card-audio' bind:checked={settings.cardAudio} />
    <label for='card-audio'>{settings.cardAudio ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
{/if}

{#if !Helper.isAniAuth()}
  <SettingCard title='Preferred title language' description='Which title each show is listed under.'>
    <SelectMenu variant='control' class='bg-dark mw-150 w-150' label='Preferred title language' options={TITLE_LANG_OPTIONS} bind:value={settings.titleLang} />
  </SettingCard>
{/if}

<SettingCard title='Watch together' description='Show Lobby in the sidebar, to watch in sync with friends. Everyone needs the same episode.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='syncplay' bind:checked={settings.syncplay} />
    <label for='syncplay'>{settings.syncplay ? 'On' : 'Off'}</label>
  </div>
</SettingCard>

{#if !simple && !SUPPORTS.isTV}
  <SettingCard title='Donate button' description='Show the Donate button in the sidebar.'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='donate' bind:checked={settings.donate} />
      <label for='donate'>{settings.donate ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
{/if}

<h4 class='mb-10 font-weight-bold'>Content</h4>

<SettingCard title='Prefer dubs' description='Hide a show from Continue Watching until its next dub is out.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='prefer-dubs' bind:checked={settings.preferDubs} />
    <label for='prefer-dubs'>{settings.preferDubs ? 'On' : 'Off'}</label>
  </div>
</SettingCard>

<SettingCard title='Spoiler control' description='Minimal hides images, Moderate also descriptions, Strict also titles and ratings, Hermit also durations.'>
  <SelectMenu variant='control' class='bg-dark w-150 mw-full' label='Spoiler control' options={SPOILER_OPTIONS} bind:value={settings.spoilers} on:change={(event) => { if (event.detail === 'off') settings.spoilerStatus = [] }} />
</SettingCard>
{#if settings.spoilers !== 'off'}
  <SettingCard title='Spoiler status' description='List statuses where spoilers are hidden.'>
    <ChoiceChips label='Spoiler Status' options={listStatus.filter(option => option[1] !== 'COMPLETED').map(([label, value]) => ({ value, label }))} values={settings.spoilerStatus} on:change={(e) => { settings.spoilerStatus = e.detail }} />
  </SettingCard>
{/if}

<SettingCard title='Chinese anime' description='Popular only hides mass-produced 3D CGI and niche Chinese shows from the home screen while keeping hits like Link Click, To Be Hero X, and False Memory. Shows on your list, Schedule, and Search stay visible.'>
  <SelectMenu variant='control' class='bg-dark w-150 mw-full' label='Chinese anime' options={CHINESE_ANIME_OPTIONS} bind:value={settings.chineseAnime} />
</SettingCard>

<SettingCard title='Adult content' description='Adult adds 18+ anime, usually with nudity, to search. Hentai also adds hentai to search, genres, tags and the home page.'>
  <SelectMenu variant='control' class='bg-dark w-100 mw-full' label='Adult content' options={ADULT_OPTIONS} bind:value={settings.adult} />
</SettingCard>
{#if settings.adult === 'hentai'}
  <SettingCard title='Hentai banner' description='Show only hentai in the home page banner.'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='hentai-banner' bind:checked={settings.hentaiBanner} />
      <label for='hentai-banner'>{settings.hentaiBanner ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
{/if}

{#if !simple}
<h4 class='mb-10 font-weight-bold'>Accessibility</h4>

<SettingCard title='Show labels' description='Show text names under icons and buttons across the app.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='show-labels' bind:checked={settings.showLabels} on:change={() => setScale()} />
    <label for='show-labels'>{settings.showLabels ? 'On' : 'Off'}</label>
  </div>
</SettingCard>

{#if !SUPPORTS.isPhone}
  <SettingCard title='Expandable sidebar' description='Let the sidebar widen to show page names.'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='disable-sidebar' bind:checked={settings.expandingSidebar} />
      <label for='disable-sidebar'>{settings.expandingSidebar ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
{/if}
{#if SUPPORTS.isAndroid}
  <SettingCard title='Expandable lists' description='Lists on a show page, like recommendations, open as dropdowns instead of scrolling sideways. Scrolling suits small screens better.'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='toggle-list' bind:checked={settings.toggleList} />
      <label for='toggle-list'>{settings.toggleList ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
{/if}
{/if}

<h4 class='mb-10 font-weight-bold'>Notifications</h4>

<SettingCard title='System notifications' description='Also show notifications in your system, not only in the app.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='system-notify' bind:checked={settings.systemNotify} />
    <label for='system-notify'>{settings.systemNotify ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
{#if Helper.isAniAuth()}
  <!-- On/Off: with AniList's "is out in Japan" airing notices dropped (owner 2026-11-09: "Notify only when subs are out"), All and
       Limited show the same thing. Stored values stay: off is 'none', on keeps a saved 'limited' and otherwise is 'all'. -->
  <SettingCard title='AniList notifications' description='Notifications from your AniList account, such as newly announced shows.'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='ani-notify' checked={settings.aniNotify !== 'none'}
        on:change={(e) => { settings.aniNotify = e.currentTarget.checked ? (settings.aniNotify === 'limited' ? 'limited' : 'all') : 'none' }} />
      <label for='ani-notify'>{settings.aniNotify !== 'none' ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
{/if}

<SettingCard title='New episode notifications' description='Notify when a new episode comes out, for shows in these lists.'>
  <ChoiceChips label='New Episode Notifications' options={listStatus.map(([label, value]) => ({ value, label }))} values={settings.releasesNotify} on:change={(e) => { settings.releasesNotify = e.detail }} />
</SettingCard>

{#if !simple}
<SettingCard title='Feed notifications' description='Notify when one of your feeds lists a new episode of a show in these lists.'>
  <ChoiceChips label='Feed Notifications' options={listStatus.map(([label, value]) => ({ value, label }))} values={settings.rssNotify} on:change={(e) => { settings.rssNotify = e.detail }} />
</SettingCard>

{#each ['Sub', 'Dub', 'Hentai'] as type}
  {#if type !== 'Hentai' || settings.adult === 'hentai'}
    <SettingCard title='{type} announcements' description={`Notify when ${type === 'Dub' ? 'a dub' : type === 'Sub' ? 'a new show' : 'a new hentai'} gets an air date.`}>
      <SelectMenu variant='control' class='bg-dark w-120 mw-120' label='{type} announcements' options={ANNOUNCE_OPTIONS} bind:value={settings[`${type.toLowerCase()}Announce`]} />
    </SettingCard>
  {/if}
{/each}
{/if}

{#if !simple || SUPPORTS.isTV || Helper.hasList()}
<h4 class='mb-10 font-weight-bold'>Home screen</h4>
{/if}

{#if SUPPORTS.isTV}
  <SettingCard title="Ask who's watching on startup" description='Shows a TV profile picker when Shiru opens if two or more profiles are signed in.'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='tv-profile-picker' checked={settings.tvProfilePicker !== false} on:change={(e) => { settings.tvProfilePicker = e.currentTarget.checked }} />
      <label for='tv-profile-picker'>{settings.tvProfilePicker !== false ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
{/if}

{#if Helper.hasList()}
  <SettingCard title='Hide my anime' description='Hide shows already on your list from the default home sections.'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='hide-my-anime' bind:checked={settings.hideMyAnime} />
      <label for='hide-my-anime'>{settings.hideMyAnime ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
{/if}

{#if !simple}
<SettingCard title='Feeds' description='Lists of newly uploaded episodes from a site, shown as rows on the home screen. More than 5 can get blocked for asking too often.' stacked={true}>
  <div>
    {#each settings.rssFeedsNew as _, i}
      <div class='input-group rss-row mb-10 w-500 mw-full'>
        <input type='text' class='form-control w-150 mw-full bg-dark text-truncate' placeholder='New Releases' autocomplete='off' bind:value={settings.rssFeedsNew[i][0]} />
        <input id='rss-feed-{i}' type='text' class='w-400 form-control mw-full bg-dark text-truncate' placeholder='Feed address' autocomplete='off' bind:value={settings.rssFeedsNew[i][1]} />
        <div class='input-group-append'>
          <button type='button' aria-label='Remove feed' use:click={() => { settings.rssFeedsNew.splice(i, 1); settings.rssFeedsNew = settings.rssFeedsNew }} class='btn btn-danger input-group-append px-10 d-flex align-items-center text-nowrap'><Trash2 size='1.8rem' /><span class='ml-5'>Remove</span></button>
        </div>
      </div>
    {/each}
    <button type='button' use:click={() => { settings.rssFeedsNew[settings.rssFeedsNew.length] = ['New Releases', null] }} class='btn btn-primary d-flex align-items-center justify-content-center'><span>Add Feed</span></button>
  </div>
</SettingCard>

<SettingCard title='Custom sections' description='Your own home sections, built from genres and tags.' stacked={true}>
  <div>
    {#each settings.customSections as _, i}
      {#if i === 0}
        <div class='d-flex custom-section-head mb-5 w-480 mw-full'>
          <div class='flex-shrink-1 w-150 font-size-16 text-center font-weight-bold'>Name</div>
          <div class='flex-shrink-1 w-150 font-size-16 text-center font-weight-bold'>Genres</div>
          <div class='flex-shrink-1 w-150 mr-5 font-size-16 text-center font-weight-bold'>Tags</div>
          <div class='flex-shrink-1 w-30 font-size-16 text-center font-weight-bold hidden'>&nbsp;</div>
        </div>
      {/if}
      <div class='d-flex custom-section-row mb-10 w-480 mw-full'>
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
          <CustomDropdown id={`genre-is-${i}`} label='Genres' searchable options={genreList} placeholder='Any genre' bind:value={settings.customSections[i][1]} disabled={settings.customSections[i][1]?.includes('N/A')}/>
        </div>
        <div class='position-relative flex-shrink-1 w-150'>
          <CustomDropdown id={`tag-is-${i}`} label='Tags' searchable options={tagList} placeholder='Any tag' bind:value={settings.customSections[i][2]} disabled={settings.customSections[i][2]?.includes('N/A')}/>
        </div>
        <div class='input-group-append'>
          <button type='button' aria-label='Remove section' use:click={() => { settings.customSections.splice(i, 1); settings.customSections = settings.customSections }} class='btn btn-danger input-group-append px-10 d-flex align-items-center text-nowrap'><Trash2 size='1.8rem' /><span class='ml-5'>Remove</span></button>
        </div>
      </div>
    {/each}
    <button type='button' use:click={() => { settings.customSections[settings.customSections.length] = ['New Section', [], [], [], []] }} class='btn btn-primary d-flex align-items-center justify-content-center'><span>Add Section</span></button>
  </div>
</SettingCard>

<SettingCard title='Sections and order' description='Which sections the home screen shows, in this order.' stacked={true}>
  <div class='position-relative'>
    <HomeSections bind:homeSections={settings.homeSections} />
  </div>
</SettingCard>
{/if}

{#if SUPPORTS.discord}
  <h4 class='mb-10 font-weight-bold'>Discord</h4>
  <SettingCard title='Discord rich presence' description="Show what you're watching on Discord. Limited hides the show and episode.">
    <SelectMenu variant='control' class='bg-dark w-100 mw-full' label='Discord rich presence' options={RPC_OPTIONS} bind:value={settings.enableRPC} />
  </SettingCard>
{/if}

{#if !simple}
<h4 class='mb-10 font-weight-bold'>Advanced</h4>

{#if SUPPORTS.angle}
  <SettingCard title='Graphics backend' description='Leave on Default unless the app flickers. Takes effect after restarting the app. A wrong choice can stop the app from starting.'>
    <SelectMenu variant='control' class='bg-dark w-300 mw-full' label='Graphics backend' options={ANGLE_OPTIONS} bind:value={settings.angle} on:change={() => ELECTRON.setAngle(settings.angle)} />
  </SettingCard>
{/if}

<SettingCard title='CSS variables' description='Your own colours and sizes, written as CSS variables. For advanced users.'>
  <div class='d-flex flex-column'>
    <textarea class='form-control w-md-500 w-full bg-dark' placeholder='--accent-color: #e5204c;' bind:value={$variables} />
    <button type='button' use:click={() => ELECTRON.openDevTools()} class='btn btn-primary d-none align-items-center justify-content-center mt-10' class:d-flex={!SUPPORTS.isAndroid}><span class='text-truncate'>Open Devtools</span></button>
  </div>
</SettingCard>
{/if}

<style>
  .scale-slider {
    -webkit-appearance: none;
    appearance: none;
    height: 2.2rem;
    margin-bottom: 0.4rem;
    background: transparent;
    cursor: pointer;
  }
  .scale-slider::-webkit-slider-runnable-track {
    height: 0.45rem;
    border-radius: 999px;
    background: hsla(var(--white-color-hsl), 0.16);
  }
  .scale-slider::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: 1.5rem;
    height: 1.5rem;
    margin-top: -0.525rem;
    border: 0;
    border-radius: 50%;
    background: hsl(var(--white-color-hsl));
    box-shadow: 0 0.1rem 0.4rem hsla(var(--black-color-hsl), 0.5);
    transition: transform 0.12s ease;
  }
  .scale-slider:hover::-webkit-slider-thumb {
    transform: scale(1.12);
  }
  /* A touch screen: a taller strip a finger can grab, with the same thin line drawn in its middle (it was 19 pixels
     tall on a phone; review of 3 Dec). */
  @media (pointer: coarse) {
    .scale-slider {
      height: 4.2rem;
    }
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
  @container (max-width: 559px) {
    .rss-row {
      flex-wrap: wrap;
      row-gap: 0.5rem;
    }
    .rss-row > input {
      flex: 1 1 100%;
      width: 100% !important;
    }
    .custom-section-head {
      display: none !important;
    }
    .custom-section-row {
      flex-wrap: wrap;
      gap: 0.5rem;
    }
    .custom-section-row > div {
      flex: 1 1 100%;
      width: 100% !important;
    }
  }
</style>
