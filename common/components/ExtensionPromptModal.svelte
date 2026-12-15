<script>
  /**
   * Post-login prompt offering to install and enable the optional anime source extension.
   * - Never shown while logged out.
   * - Shown after the user logs in for the first time, and on later sessions too if they still
   *   have not installed that extension yet.
   * - Waits until FirstLaunchSetupModal is closed so startup dialogs never stack.
   */
  import { onMount, onDestroy } from 'svelte'
  import { Puzzle } from 'lucide-svelte'
  import DialogShell from '@/components/DialogShell.svelte'
  import { focusFirst } from '@/modules/lib/dialogActions.js'
  import { registerBackOverlay } from '@/modules/navigation.js'
  import { settings, isAuthorized } from '@/modules/settings.js'
  import { cache, caches } from '@/modules/cache.js'
  import { status } from '@/modules/networking.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { KEEPS_DOWNLOAD_RECORDS } from '@/modules/bridgeShiru.js'
  import { shouldShowFirstLaunchSetup } from '@/modules/firstLaunchSetup.js'
  import { firstLaunchSetupOpen } from '@/modules/firstLaunchSetupTrigger.js'
  import { shiruSourceEnabled } from '@/modules/extensions/shiruSource.js'
  import { shouldPromptDefaultExtension } from '@/modules/extensions/defaultSources.js'
  import { extensionPromptRequest, closeExtensionPrompt } from '@/modules/extensions/extensionPrompt.js'
  import { extensionManager } from '@/modules/extensions/manager.js'
  import { toast } from 'svelte-sonner'

  let open = false
  let ready = false
  let dismissedThisSession = false
  let busy = false
  let errorMessage = ''
  let unregBack = null
  let lastManualNonce = 0
  let seenFirstLaunchOpen = false

  function evaluateAutoPrompt () {
    if (!ready || open || busy) return
    const firstLaunchPending = $firstLaunchSetupOpen || (
      !seenFirstLaunchOpen && shouldShowFirstLaunchSetup(settings.value, {
        keepsDownloadRecords: KEEPS_DOWNLOAD_RECORDS,
        isAndroid: SUPPORTS.isAndroid
      })
    )
    const extensionSources = cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}
    const shouldShow = shouldPromptDefaultExtension({
      isLoggedIn: Boolean(isAuthorized()),
      extensionSources,
      shiruSourceActive: shiruSourceEnabled(settings.value),
      firstLaunchOpen: firstLaunchPending,
      dismissedThisSession,
      offline: $status === 'offline'
    })
    if (shouldShow) {
      errorMessage = ''
      open = true
    }
  }

  $: if ($firstLaunchSetupOpen) seenFirstLaunchOpen = true
  $: if (ready && !$firstLaunchSetupOpen && $status !== 'offline') {
    evaluateAutoPrompt()
  }

  $: if ($extensionPromptRequest && $extensionPromptRequest.nonce !== lastManualNonce) {
    lastManualNonce = $extensionPromptRequest.nonce
    if (isAuthorized()) {
      errorMessage = ''
      open = true
    } else {
      closeExtensionPrompt()
    }
  }

  function dismiss () {
    if (busy) return
    dismissedThisSession = true
    open = false
    errorMessage = ''
    closeExtensionPrompt()
  }

  async function enableExtension () {
    if (busy) return
    busy = true
    errorMessage = ''
    try {
      const result = await extensionManager.installDefaultExtension({ enable: true })
      if (!result?.ok) {
        errorMessage = result?.error || 'Could not install the extension right now. Try again later.'
        return
      }
      open = false
      closeExtensionPrompt()
      toast.success('Extension enabled', { description: 'You can manage or disable extensions anytime in Settings.' })
    } catch (error) {
      errorMessage = error?.message || 'Could not install the extension right now. Try again later.'
    } finally {
      busy = false
    }
  }

  function syncBackOverlay (isOpen) {
    if (isOpen) {
      if (!unregBack) {
        unregBack = registerBackOverlay(() => {
          dismiss()
          return true
        })
      }
    } else if (unregBack) {
      unregBack()
      unregBack = null
    }
  }
  $: syncBackOverlay(open)

  function onKey (/** @type {KeyboardEvent} */ e) {
    if (open && e.key === 'Escape') {
      e.stopImmediatePropagation()
      e.preventDefault()
      dismiss()
    }
  }

  onMount(async () => {
    try {
      await extensionManager.whenReady.promise
    } catch {}
    ready = true
    evaluateAutoPrompt()
  })

  onDestroy(() => {
    unregBack?.()
    unregBack = null
  })
</script>

<svelte:window on:keydown|capture={onKey} />
{#if open}
  <DialogShell
    modalShow={true}
    zIndex={99998}
    maxWidth='44rem'
    ariaLabel='Add a media source extension?'
    scrimLabel='Not now'
    onScrimClick={dismiss}
  >
    <div class='ext-prompt-header mb-10'>
      <Puzzle size='1.9rem' class='ext-prompt-icon flex-shrink-0' aria-hidden='true' />
      <div class='font-size-18 font-weight-semi-bold dialog-title'>Add a media source extension?</div>
    </div>
    <div class='text-muted font-size-14 dialog-body'>
      Shiru works with your local library, home media server, or optional plug-in anime sources. You do not have the optional anime source extension installed yet. Enable it now to search for episodes directly?
    </div>
    <div class='text-muted font-size-13 mt-10 dialog-body'>
      You can add your own sources, change settings, or disable extensions anytime in Settings.
    </div>
    {#if errorMessage}
      <div class='ext-prompt-error font-size-13 mt-10'>{errorMessage}</div>
    {/if}
    <div class='d-flex justify-content-end align-items-center flex-wrap mt-20 gap-10'>
      <button type='button' class='dialog-btn dialog-btn-cancel' disabled={busy} on:click={dismiss}>Not now</button>
      <button type='button' class='dialog-btn ext-prompt-cta' disabled={busy} on:click={enableExtension} use:focusFirst>
        {busy ? 'Enabling…' : 'Enable extension'}
      </button>
    </div>
  </DialogShell>
{/if}

<style>
  .ext-prompt-header {
    display: flex;
    align-items: center;
    gap: 0.9rem;
  }
  .ext-prompt-header :global(.ext-prompt-icon) {
    color: hsla(var(--white-color-hsl), 0.82);
  }
  .ext-prompt-error {
    color: var(--danger-ink);
    line-height: 1.4;
  }
  .ext-prompt-cta {
    background: hsl(var(--white-color-hsl));
    color: var(--dark-color);
    font-weight: 700;
  }
  .ext-prompt-cta:hover:not(:disabled) {
    background: hsla(var(--white-color-hsl), 0.9);
    color: var(--dark-color);
  }
</style>
