<script context='module'>
  import { createListener, generateRandomString, getAvatar } from '@/modules/util.js'
  import { writable } from 'simple-store-svelte'
  import { swapProfiles, alToken, malToken, profiles, sync, settings, getProfileKey } from '@/modules/settings.js'
  import { clientID } from '@/modules/providers/myanimelist/myanimelist.js'
  import { click } from '@/modules/lib/click.js'
  import { toast } from 'svelte-sonner'
  import SoftModal from '@/components/modals/SoftModal.svelte'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import { ClockAlert, Link2, LogOut, Plus, RefreshCw, X } from 'lucide-svelte'
  import { modal, page, requestedSettingsTab } from '@/modules/navigation.js'
  import { COMMON } from '@/modules/bridge.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { signInGate } from '@/modules/signInGate.js'
  import { askBeforeSignIn } from '@/modules/localList/index.js' // R344: the warning while a list is kept on this PC
  import { signInAsk } from '@/modules/localList/words.js'
  import LocalListSignInWarning from '@/components/localList/LocalListSignInWarning.svelte'
  import { normalizeRemoteServerConfig, remoteServerConfigured } from '@/modules/remoteServer/protocol.js'
  import { syncRemoteAccounts } from '@/modules/remoteServer/client.js'

  const { reactive, init } = createListener(['pa-button', 'p-button', 'custom-switch', 'profile-safe-area'])
  init(true)

  const currentProfile = writable(alToken || malToken)

  profiles.subscribe(() => {
      currentProfile.set(alToken || malToken)
  })

  function isAniProfile(profile) {
    return profile.viewer?.data?.Viewer?.avatar
  }

  function currentLogout() {
    swapProfiles(null)
  }

  function dropProfile(profile) {
    const key = getProfileKey(profile)
    profiles.update(profiles => {
      return profiles.filter(p => getProfileKey(p) !== key)
    })
    if (key && sync.value.includes(key)) {
      sync.value = sync.value.filter(id => id !== key)
    }
  }

  function switchProfile(profile) {
    swapProfiles(profile)
  }

  function toggleSync(profile) {
    const profileID = getProfileKey(profile)
    if (sync.value.includes(profileID)) sync.value = sync.value.filter(id => id !== profileID)
    else sync.value = sync.value.concat(profileID)
  }

  async function confirmAnilist() {
    if (SUPPORTS.isTV) return
    if (!await askBeforeSignIn('AniList')) return
    linkAccount(`https://anilist.co/api/v2/oauth/authorize?client_id=${atob('MjE3ODg=')}&response_type=token`) // Change redirect_url to shiru://alauth
  }

  async function confirmMAL() {
    if (SUPPORTS.isTV) return
    if (!await askBeforeSignIn('MyAnimeList')) return
    const state = generateRandomString(32)
    const challenge = generateRandomString(50)
    const payload = JSON.stringify({ v: challenge, exp: Date.now() + 10 * 60_000 })
    try { localStorage.setItem(`malOauth:${state}`, payload) } catch {}
    try { sessionStorage.setItem(state, challenge) } catch {}
    linkAccount(`https://myanimelist.net/v1/oauth2/authorize?response_type=code&client_id=${clientID}&state=${state}&code_challenge=${challenge}&code_challenge_method=plain`) // Change redirect_url to shiru://malauth
  }

  function reauth(profile) {
    if (SUPPORTS.isTV) return
    if (profile) {
      if (isAniProfile(profile)) confirmAnilist()
      else confirmMAL()
    }
  }

  let signInAttemptSeq = 0

  async function linkAccount(uri) {
    if (!uri || SUPPORTS.isTV) return
    const attempt = ++signInAttemptSeq
    // The answer to this sign-in is taken only because the viewer started it here (signInGate.js; security audit 2026-11-11).
    signInGate.started(uri)
    COMMON.linkAccount(uri).then(tokenUri => {
      if (attempt !== signInAttemptSeq) return
      if (tokenUri) COMMON.handleProtocol(tokenUri)
      else {
        toast.info('Continue in your browser', {
          description: 'Finish signing in there. Shiru will sign you in automatically when it redirects back.',
          duration: 8_000
        })
      }
    }).catch(error => {
      if (attempt !== signInAttemptSeq) return
      signInGate.ended()
      if (error.message?.match('common:failedAccount')) {
        toast.error('Sign-in cancelled', {
          description: 'The sign-in window was closed. Try again if you did not mean to.',
          duration: 10_000
        })
      } else {
        toast.error('Sign-in failed', { description: 'Try again.', raw: error, duration: 10_000 })
      }
    })
  }
</script>
<script>
  /**
   * Inline UI Kit seam (R339): renders the real Profiles / Sign-in modal full-stage with fixture accounts/warning and zero
   * OAuth launches or profile writes. The app leaves `kit` unset.
   * @type {null | {
   *   currentProfile?: any,
   *   profiles?: any[],
   *   sync?: string[],
   *   showSignInButtons?: boolean,
   *   localListWarning?: { service: string, onAnswer?: (go: boolean) => void } | null,
   *   onAction?: (action: string) => void
   * }}
   */
  export let kit = null

  $: if ($modal[modal.PROFILE]) {
    currentProfile.set(alToken || malToken)
  }

  $: viewCurrent = kit ? (kit.currentProfile ?? null) : $currentProfile
  $: viewProfiles = kit ? (kit.profiles ?? []) : $profiles
  $: viewSync = kit ? (kit.sync ?? []) : $sync
  $: isTvPairingAuth = !kit && SUPPORTS.isTV
  $: tvPairedPc = isTvPairingAuth && remoteServerConfigured(normalizeRemoteServerConfig($settings?.remoteServer))
  let syncingAccounts = false
  $: viewTvPicker = !kit && Boolean($modal[modal.PROFILE]?.data?.tvPicker) && Boolean(viewCurrent || viewProfiles.length)
  $: viewShowSignIn = kit
    ? (kit.showSignInButtons ?? (!viewCurrent && !viewProfiles.length))
    : ($modal[modal.PROFILE]?.data === true || (!viewCurrent && !viewProfiles.length))
  $: warningActive = Boolean(kit ? kit.localListWarning : $signInAsk)
  $: tvPickerProfiles = [
    ...(viewCurrent ? [{ profile: viewCurrent, active: true }] : []),
    ...viewProfiles.map((profile) => ({ profile, active: false }))
  ]

  function openTvPairingSettings () {
    modal.close(modal.PROFILE)
    requestedSettingsTab.set('Client')
    page.navigateTo(page.SETTINGS)
  }

  async function handleSyncFromPc () {
    if (syncingAccounts) return
    if (!tvPairedPc) {
      openTvPairingSettings()
      return
    }
    syncingAccounts = true
    try {
      const res = await syncRemoteAccounts({ autoReload: true })
      if (res?.ok) {
        if (res.changed) {
          toast.success('Accounts synced from Shiru PC', {
            description: `Loaded ${res.count} ${res.count === 1 ? 'profile' : 'profiles'} from your PC.`
          })
        } else {
          toast.info('Accounts already up to date', {
            description: 'Your TV already matches the AniList / MyAnimeList accounts signed in on Shiru PC.'
          })
        }
      } else {
        toast.error('Could not sync accounts', {
          description: res?.error || 'Sign in to AniList or MyAnimeList on Shiru PC first.'
        })
      }
    } finally {
      syncingAccounts = false
    }
  }

  function handleTvSelect (entry) {
    try { sessionStorage.setItem('tvProfilePicked', '1') } catch {}
    if (!entry?.active && entry?.profile) switchProfile(entry.profile)
    close()
  }

  function openManageFromTvPicker () {
    modal.open(modal.PROFILE, false)
  }

  function close() {
    if (viewTvPicker) {
      try { sessionStorage.setItem('tvProfilePicked', '1') } catch {}
    }
    if (kit) {
      kit.onAction?.('close')
      return
    }
    modal.close(modal.PROFILE)
  }

  function handleAnilist() {
    if (kit) {
      kit.onAction?.('anilist')
      return
    }
    confirmAnilist()
  }

  function handleMAL() {
    if (kit) {
      kit.onAction?.('myanimelist')
      return
    }
    confirmMAL()
  }

  function handleSwitch(profile) {
    if (kit) {
      kit.onAction?.(`switch:${profile?.viewer?.data?.Viewer?.name || 'profile'}`)
      return
    }
    switchProfile(profile)
  }

  function handleToggleSync(profile) {
    if (kit) {
      kit.onAction?.(`sync:${profile?.viewer?.data?.Viewer?.name || 'profile'}`)
      return
    }
    toggleSync(profile)
  }

  function handleReauth(profile) {
    if (kit) {
      kit.onAction?.(`reauth:${profile?.viewer?.data?.Viewer?.name || 'profile'}`)
      return
    }
    if (isTvPairingAuth) {
      handleSyncFromPc()
      return
    }
    reauth(profile)
  }

  function handleDrop(profile) {
    if (kit) {
      kit.onAction?.(`drop:${profile?.viewer?.data?.Viewer?.name || 'profile'}`)
      return
    }
    dropProfile(profile)
  }

  function handleAddProfile() {
    if (kit) {
      kit.onAction?.('add-profile')
      return
    }
    modal.open(modal.PROFILE, true)
  }

  function handleLogout() {
    if (kit) {
      kit.onAction?.('sign-out')
      return
    }
    currentLogout()
  }
</script>

<SoftModal class='{viewTvPicker ? "w-auto profiles-modal-tv" : "w-full profiles-modal-default"} profiles-modal-sheet profile-safe-height d-flex flex-column scrollbar-none bg-very-dark pt-0 pb-10 px-20 pb-md-wh-30 mx-10 rounded' overflowY='auto' sheetOnPhone={!viewTvPicker} isKit={!!kit} showModal={kit ? true : $modal[modal.PROFILE]} {close} id={kit ? 'kit_profiles' : modal.PROFILE}>
  {#if viewTvPicker}
    <div class='d-flex flex-column align-items-center py-20'>
      <h3 class='font-weight-bold mb-20'>Who's watching?</h3>
      <div class='tv-profile-grid d-flex flex-wrap justify-content-center mb-20' style='gap: 2rem;'>
        {#each tvPickerProfiles as entry (getProfileKey(entry.profile))}
          {@const viewer = entry.profile?.viewer?.data?.Viewer}
          <button
            type='button'
            class='tv-profile-tile tv-focus-pill d-flex flex-column align-items-center p-15 rounded border-0 pointer'
            class:tv-profile-active={entry.active}
            data-dpad-entry={entry.active ? '' : undefined}
            use:click={() => handleTvSelect(entry)}
          >
            <div class='position-relative mb-10'>
              <SmartImage class='h-100 w-100 rounded-circle' images={[viewer?.avatar?.large, viewer?.avatar?.medium, viewer?.picture, `./${getAvatar(viewer?.id)}`]} />
              <img class='tv-auth-badge rounded-circle' src={isAniProfile(entry.profile) ? './anilist_icon.png' : './myanimelist_icon.png'} alt='' />
            </div>
            <div class='font-size-16 font-weight-bold text-truncate mw-150'>{viewer?.name || 'Profile'}</div>
            {#if entry.active}
              <span class='font-size-12 text-muted mt-2'>Current</span>
            {/if}
          </button>
        {/each}
      </div>
      <div class='d-flex gap-10'>
        <button type='button' class='btn bg-dark-very-light border-0 text-white' use:click={openManageFromTvPicker}>Manage profiles</button>
        <button type='button' class='btn btn-secondary text-dark font-weight-bold border-0' use:click={close}>Continue</button>
      </div>
    </div>
  {:else}
  <div class='profiles-sheet-handle' aria-hidden='true'><span class='profiles-sheet-handle-pill'></span></div>
  <div class='profiles-head d-flex flex-row align-items-center'>
    {#if !viewCurrent && !viewProfiles.length}
      <h5 class='modal-title profiles-title mr-auto'>{warningActive ? 'Before signing in' : 'Sign in'}</h5>
    {/if}
    <div class='d-flex justify-content-end align-items-center w-auto ml-auto'>
      <button type='button' class='btn border-0 text-white btn-square d-flex align-items-center justify-content-center profiles-close-btn' aria-label='Close' use:click={close}><X size='1.7rem' strokeWidth='2.5'/></button>
    </div>
  </div>
  {#if kit}
    {#if kit.localListWarning}
      <LocalListSignInWarning kit={kit.localListWarning} />
    {/if}
  {:else}
  <LocalListSignInWarning />
  {/if}
  {#if !warningActive}
  <div class='d-flex flex-column align-items-center'>
    {#if viewCurrent}
      <div class='position-relative current-avatar-wrap'>
        <SmartImage class='h-150 w-150 rounded-circle' images={[viewCurrent.viewer.data.Viewer['avatar']?.large, viewCurrent.viewer.data.Viewer['avatar']?.medium, viewCurrent.viewer.data.Viewer['picture'], `./${getAvatar(viewCurrent.viewer.data.Viewer.id)}`]}/>
        <img class='auth-icon current-auth-icon rounded-circle' src={isAniProfile(viewCurrent) ? './anilist_icon.png' : './myanimelist_icon.png'} alt={isAniProfile(viewCurrent) ? 'Logged in with AniList' : 'Logged in with MyAnimeList'} title={isAniProfile(viewCurrent) ? 'Logged in with AniList' : 'Logged in with MyAnimeList'}>
      </div>
      <p class='font-size-18 font-weight-bold'>{viewCurrent.viewer.data.Viewer.name}</p>
    {/if}
  </div>
  {#if viewProfiles.length}
    <div class='info box border-0 rounded-top-30 pt-10 pb-10 d-flex align-items-center justify-content-center text-center font-weight-bold'>
      Other Profiles
    </div>
  {/if}
  <div class='d-flex flex-column align-items-start' style={`min-height: ${viewProfiles.length > 1 ? `10rem` : `0`}`}>
    <div class='d-flex flex-column align-items-center overflow-y-auto scrollbar-none px-10 my-3' style={`min-height: ${viewProfiles.length > 1 ? `10rem` : `0`}; margin-left: -1rem; margin-right: -1rem; width: calc(100% + 2rem)`}>
      {#each viewProfiles as profile (getProfileKey(profile))}
        <div role='button' tabindex='0' class='profile-item {profile.reauth ? `authenticate` : ``} box text-left pointer border-0 d-flex align-items-center justify-content-between position-relative flex-wrap z-1' class:not-reactive={!$reactive} use:click={() => handleSwitch(profile)} on:keydown={(e) => { if (e.key === ' ' && e.target === e.currentTarget) { e.preventDefault(); handleSwitch(profile) } }}>
          <div class='d-flex align-items-center flex-wrap mw-0'>
            <div class='position-relative ml-10 mt-5 mb-5 mr-10 flex-shrink-0'>
              <SmartImage class='h-50 w-50 rounded-circle bg-transparent' images={[profile.viewer.data.Viewer.avatar?.large, profile.viewer.data.Viewer.avatar?.medium, profile.viewer.data.Viewer.picture, `./${getAvatar(profile.viewer.data.Viewer.id)}`]}/>
              <img class='auth-icon list-auth-icon rounded-circle' src={isAniProfile(profile) ? './anilist_icon.png' : './myanimelist_icon.png'} alt={isAniProfile(profile) ? 'Logged in with AniList' : 'Logged in with MyAnimeList'} title={isAniProfile(profile) ? 'Logged in with AniList' : 'Logged in with MyAnimeList'}>
            </div>
            <p class='text-wrap'>{profile.viewer.data.Viewer.name}</p>
          </div>
          <div class='controls d-flex align-items-center flex-wrap ml-10'>
            <button type='button' tabindex='-1' class='position-absolute profile-safe-area top-0 right-0 h-full w-100 bg-transparent border-0 shadow-none not-reactive' use:click={() => {}}/>
            {#if !profile.reauth}
              <div class='custom-switch fit-content bg-transparent border-0 z-1' role='presentation' title="Also update this profile's list" on:click|stopPropagation on:keydown|stopPropagation>
                <input type='checkbox' id='sync-{getProfileKey(profile)}' checked={viewSync.includes(getProfileKey(profile))} use:click={() => handleToggleSync(profile)} />
                <label for='sync-{getProfileKey(profile)}'><br/></label>
              </div>
            {:else}
              <button data-focus-tier='row' type='button' class='button {profile.reauth ? `pa-button` : `p-button`} pt-5 pb-5 pl-5 pr-5 mr-15 bg-transparent border-0 d-flex align-items-center justify-content-center z-1' title='Sign in again' use:click|stopPropagation={() => handleReauth(profile)}>
                <ClockAlert size='2.2rem' />
              </button>
            {/if}
            <button data-focus-tier='row' type='button' class='button {profile.reauth ? `pa-button` : `p-button`} pt-5 pb-5 pl-5 pr-5 bg-transparent border-0 rounded d-flex align-items-center justify-content-center z-1' title='Logout' use:click|stopPropagation={() => handleDrop(profile)}>
              <LogOut size='2.2rem' />
            </button>
          </div>
        </div>
      {/each}
    </div>
    {#if isTvPairingAuth}
      <div class='box border-0 info d-flex flex-column align-items-center text-center p-15' class:rounded-top-30={!viewProfiles.length} class:rounded-bottom-30={!viewCurrent}>
        <p class='font-size-13 text-muted mb-10'>
          {#if tvPairedPc}
            Accounts on TV sync from your paired Shiru PC (no TV browser sign-in needed).
          {:else}
            Sign in to AniList or MyAnimeList on Shiru PC, then pair this TV to bring your accounts over.
          {/if}
        </p>
        {#if tvPairedPc}
          <button type='button' class='ui-btn ui-btn-primary font-weight-bold w-full mb-10 tv-pair-cta' style='--ui-btn-gap: 1rem;' data-dpad-entry disabled={syncingAccounts} use:click={handleSyncFromPc}>
            <RefreshCw size='1.6rem' />
            <span>{syncingAccounts ? 'Syncing from PC...' : 'Sync accounts from Shiru PC'}</span>
          </button>
          <button type='button' class='ui-btn ui-btn-quiet w-full tv-pair-cta' style='--ui-btn-gap: 1rem;' use:click={openTvPairingSettings}>
            <Link2 size='1.6rem' />
            <span>Pairing settings</span>
          </button>
        {:else}
          <button type='button' class='ui-btn ui-btn-primary font-weight-bold w-full tv-pair-cta' style='--ui-btn-gap: 1rem;' data-dpad-entry use:click={openTvPairingSettings}>
            <Link2 size='1.6rem' />
            <span>Pair with Shiru PC</span>
          </button>
        {/if}
      </div>
    {:else if viewShowSignIn && viewProfiles.length < 5}
      <div class='box border-0 info d-flex flex-column signin-providers {viewCurrent || viewProfiles.length ? `align-items-center` : `bg-transparent pointer`}' class:rounded-top-30={!viewProfiles.length}>
        <button class='btn anilist signin-provider-btn d-flex align-items-center justify-content-center border-0' type='button' data-dpad-entry aria-label='Sign in with AniList' use:click={handleAnilist}>
          <img class='al-logo rounded pointer-events-none z-10' src='./anilist_logo.png' alt='logo' />
        </button>
        <button class='btn myanimelist signin-provider-btn d-flex align-items-center justify-content-center border-0' type='button' aria-label='Sign in with MyAnimeList' use:click={handleMAL}>
          <img class='mal-logo rounded pointer-events-none' src='./myanimelist_logo.png' alt='logo' />
        </button>
      </div>
    {:else if viewProfiles.length < 5}
      <button data-focus-tier='row' type='button' class='box pointer border-0 pt-10 pb-10 d-flex align-items-center justify-content-center text-center {viewProfiles.length && viewCurrent ? `` : !viewCurrent ? `rounded-bottom-30` : `rounded-top-30`}' use:click={handleAddProfile}>
        <Plus class='mr-10' size='2.2rem' />
        <div class='mt-4'>
          Add Profile
        </div>
      </button>
    {/if}
    {#if viewCurrent}
      {#if viewCurrent.reauth}
        <button data-focus-tier='row' type='button' class='box authenticate pointer border-0 pt-10 pb-10 d-flex align-items-center justify-content-center text-center' use:click={() => handleReauth(viewCurrent)}>
          <ClockAlert class='mr-10' size='2.2rem' />
          <div class='mt-4'>
            Sign in again
          </div>
        </button>
      {/if}
      <button data-focus-tier='row' type='button' class='box pointer border-0 rounded-bottom-30 pt-10 pb-10 d-flex align-items-center justify-content-center text-center' use:click={handleLogout}>
        <LogOut class='mr-10' size='2.2rem' />
        <div class='mt-4'>
          Sign Out
        </div>
      </button>
    {/if}
  </div>
  {/if}
  {/if}
</SoftModal>

<style>
  .tv-profile-tile {
    background: var(--dark-color-light);
    min-width: 14rem;
    transition: transform 0.15s ease, background 0.15s ease, box-shadow 0.15s ease;
  }
  .tv-profile-tile:hover {
    background: var(--dark-color-very-light);
    transform: scale(1.04);
  }
  :global(:root.tv) .tv-profile-tile {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), background-color 120ms ease;
  }
  :global(:root.tv) .tv-profile-tile:focus,
  :global(:root.gamepad-nav) .tv-profile-tile:focus {
    transform: scale(1.08);
    box-shadow: var(--tv-shadow-card) !important;
  }
  :global(:root.tv) .profile-item:focus,
  :global(:root.tv) .p-button:focus,
  :global(:root.tv) .pa-button:focus,
  :global(:root.tv) .box:focus,
  :global(:root.gamepad-nav) .profile-item:focus,
  :global(:root.gamepad-nav) .p-button:focus,
  :global(:root.gamepad-nav) .pa-button:focus,
  :global(:root.gamepad-nav) .box:focus {
    outline: none !important;
    background: var(--tv-fill-row) !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  .tv-profile-active {
    background: var(--gray-color-light);
  }
  .tv-auth-badge {
    position: absolute;
    right: 0;
    bottom: 0;
    height: 2.2rem;
    width: 2.2rem;
    border: 2px solid var(--dark-color);
  }
  @media (hover: hover) and (pointer: fine) {
    .p-button:hover {
      background: var(--dark-color-light) !important;
    }
    .pa-button:hover {
      background: hsla(var(--danger-fill-hsl), 0.38) !important;
    }
    .authenticate:hover {
      background: hsla(var(--danger-fill-hsl), 0.3) !important;
    }
  }
  .authenticate {
    background: hsla(var(--danger-fill-hsl), 0.22) !important;
  }
  .rounded-top-30 {
    border-radius: var(--base-border-radius, 0.4rem) var(--base-border-radius, 0.4rem) 0 0;
  }
  .rounded-bottom-30 {
    border-radius: 0 0 var(--base-border-radius, 0.4rem) var(--base-border-radius, 0.4rem);
  }
  :global(:root.tv) .rounded-top-30,
  :global(:root.tv) .rounded-bottom-30,
  :global(:root.tv) .box {
    border-radius: var(--base-border-radius, 0.4rem) !important;
  }
  .auth-icon {
    position: absolute;
    height: 2.2rem;
    width: 2.2rem;
    right: 0;
    bottom: 0;
  }
  .current-auth-icon {
    height: 3rem;
    width: 3rem;
    right: 0.4rem;
    bottom: 0.4rem;
  }
  .profiles-sheet-handle {
    display: none;
    justify-content: center;
    padding: 0 0 10px;
  }
  .profiles-sheet-handle-pill {
    width: 36px;
    height: 4px;
    border-radius: 999px;
    background: hsla(var(--white-color-hsl), 0.22);
  }
  .profiles-head {
    padding: 1.6rem 0 1.2rem;
    gap: 1rem;
  }
  .profiles-title {
    margin: 0;
    font-size: 1.9rem;
    font-weight: 700;
    line-height: 1.25;
    color: hsl(var(--white-color-hsl));
  }
  .profiles-close-btn {
    width: 3.2rem;
    height: 3.2rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.72);
  }
  .profiles-close-btn:hover {
    background: var(--dark-color-very-light);
    color: hsl(var(--white-color-hsl));
  }
  .profiles-close-btn:focus:not(:focus-visible) {
    outline: none !important;
    box-shadow: none !important;
  }
  .signin-providers {
    gap: 1rem;
    padding: 0.4rem 0 0.8rem;
    align-items: center;
  }
  .signin-provider-btn {
    width: 100%;
    max-width: 24rem;
    height: 4.2rem;
    border-radius: var(--base-border-radius, 0.4rem);
  }
  :global(.profiles-modal-sheet.profiles-modal-tv) {
    max-width: 70rem;
  }
  :global(.profiles-modal-sheet.profiles-modal-default) {
    max-width: 45rem;
  }
  :global(:root.phone:not(.tv)) :global(.profiles-modal-sheet) {
    width: 100% !important;
    max-width: 560px !important;
    margin: 0 !important;
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.1);
    border-radius: 14px 14px 0 0 !important;
    border-bottom: 0 !important;
    background: var(--dark-color-light) !important;
    padding: 10px 16px max(18px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px)) !important;
  }
  :global(:root.phone:not(.tv)) .box:not(.bg-transparent) {
    background: var(--dark-color-very-light);
  }
  :global(:root.phone:not(.tv)) .profiles-sheet-handle {
    display: flex;
  }
  :global(:root.phone:not(.tv)) .profiles-head {
    padding: 0 0 12px;
  }
  :global(:root.phone:not(.tv)) .profiles-title {
    font-size: 18px;
  }
  :global(:root.phone:not(.tv)) .signin-providers {
    align-items: stretch;
    gap: 10px;
    padding: 2px 0 4px;
  }
  :global(:root.phone:not(.tv)) .signin-provider-btn {
    max-width: none;
    height: 46px;
  }
  :global(:root.phone:not(.tv):not(.gamepad-nav)) .signin-provider-btn:focus,
  :global(:root.phone:not(.tv):not(.gamepad-nav)) .profiles-close-btn:focus {
    outline: none !important;
    box-shadow: none !important;
  }
  :global(:root.phone:not(.tv)) .profiles-close-btn,
  :global(:root.phone:not(.tv)) .p-button,
  :global(:root.phone:not(.tv)) .pa-button {
    min-width: 36px;
    min-height: 36px;
  }
  @media (hover: hover) and (pointer: fine) {
    .box:hover:not(.info) {
      background: var(--dark-color-very-light);
    }
  }
  .box {
    background: var(--dark-color-light);
    width: 100%;
    margin-bottom: .3rem;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .p-button, .pa-button, .authenticate, .anilist, .myanimelist {
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  :global(:root.tv) .tv-pair-cta:focus,
  :global(:root.gamepad-nav) .tv-pair-cta:focus {
    transform: none !important;
  }

  .mal-logo {
    height: 2rem;
    margin-top: 0.2rem;
  }
  .al-logo {
    height: 1.6rem;
  }
  .anilist {
    background-color: var(--anilist-color) !important;
  }
  .myanimelist {
    background-color: var(--myanimelist-color) !important;
  }
  @media (hover: hover) and (pointer: fine) {
    .anilist:hover {
      background-color: var(--anilist-color-light) !important;
    }
    .myanimelist:hover {
      background-color: var(--myanimelist-color-light) !important;
    }
  }
</style>
