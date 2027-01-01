<script>
  /**
   * Configuration modal for extensions that declare a `setup` block in their manifest
   * (e.g. Release Matcher). Local search index downloading is automatic in the background
   * (progress renders in LocalIndexDock), so this modal stays focused on search defaults
   * and optional network / custom-server overrides.
   */
  import { hasKeyInAddress } from '@/modules/urlSecrets.js'
  import { privateField } from '@/modules/privateField.js'
  import { onDestroy } from 'svelte'
  import { smoothSlide as slide } from '@/modules/motion.js'
  import DialogShell from '@/components/DialogShell.svelte'
  import SelectMenu from '@/components/SelectMenu.svelte'
  import ChoiceChips from '@/routes/settings/components/ChoiceChips.svelte'
  import { Shield, Copy, Check, RefreshCw, TriangleAlert, FileQuestion, ChevronDown, ChevronUp } from 'lucide-svelte'
  import { settings } from '@/modules/settings.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { registerBackOverlay } from '@/modules/navigation.js'
  import { LOCAL_INDEX } from '@/modules/bridge.js'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import {
    getExtensionSetupSpec,
    extensionSettingValue,
    normalizeLocalIndexPort
  } from '@/modules/extensions/extensionSetup.js'
  import { isShiroCompanionMode, remoteServerConfigured } from '@/modules/remoteServer/protocol.js'
  import { remoteServerLabel } from '@/modules/remoteServer/client.js'
  import {
    extensionSetupRequest,
    closeExtensionSetup,
    localIndexStatus,
    indexFormFor,
    applyExtensionSetup
  } from '@/modules/extensions/localIndex.js'

  let activeKey = ''
  let exposeMode = 'local'
  let port = 8787
  let useRemoteIndex = false
  let showAdvanced = false
  let fieldValues = {}
  /** What the index's own part was filled with, and whether from its settings themselves: until those can be read it has the defaults. */
  let filled = null
  let network = { tailscaleIp: null, tailscaleInterface: null, lanIp: null, lanInterface: null }
  let busy = false
  let errorMessage = ''
  let copiedUrl = ''
  let copiedTimer = null

  // Internal/overly technical legacy keys from older extension manifests that should stay automatic instead of cluttering user settings.
  const HIDDEN_TECH_KEYS = new Set(['useAnizip', 'sourcesUrl', 'feedUrls'])
  const isUsenetField = (field) => Boolean(field && (field.key === 'enableUsenet' || field.key === 'amenzbApiKey' || /usenet|nzb/i.test(String(field.key || ''))))
  const hideUsenetFields = Boolean(SUPPORTS.isAndroid || SUPPORTS.isWebOS)

  $: req = $extensionSetupRequest
  $: extension = req?.extension || null
  $: spec = getExtensionSetupSpec(extension)
  // Filled in before what is worked out from it below: what is set here is not looked at again in the same round.
  $: if (req && req.key !== activeKey && spec) {
    activeKey = req.key
    hydrateForm(req.key, req.extension, spec)
  } else if (!req && activeKey) {
    activeKey = ''
    busy = false
    errorMessage = ''
  }
  // The settings of the index can be read now: what the viewer did not change is theirs.
  $: if (activeKey && spec?.localIndex && filled?.isRead === false && $localIndexStatus?.isUnread === false) fillIndexPart($localIndexStatus)
  $: hasLocalIndex = !!spec?.localIndex && !!LOCAL_INDEX.supported
  $: pairedPcAvailable = Boolean(hasLocalIndex && remoteServerConfigured($settings.remoteServer) && isShiroCompanionMode($settings.remoteServer?.mode))
  $: pairedPcLabel = $remoteServerLabel || $settings.remoteServer?.serverName || 'Shiro PC'
  $: visiblePrimaryFields = (spec?.fields || []).filter((f) => {
    if (!f || HIDDEN_TECH_KEYS.has(f.key)) return false
    if (hideUsenetFields && isUsenetField(f)) return false
    if (f.key === 'amenzbApiKey' && fieldValues.enableUsenet === false) return false
    return true
  })
  $: visibleAdvancedFields = (spec?.advancedFields || []).filter((f) => {
    if (!f || HIDDEN_TECH_KEYS.has(f.key)) return false
    if (hideUsenetFields && isUsenetField(f)) return false
    return true
  })
  $: showLocalNetworkSection = hasLocalIndex && !(pairedPcAvailable && useRemoteIndex)
  $: hasAdvancedSection = showLocalNetworkSection || visibleAdvancedFields.length > 0
  $: modalSubtitle = (() => {
    const raw = String(spec?.subtitle || '').trim()
    if (!raw || /local index/i.test(raw)) return 'Choose your search defaults and optional network settings.'
    return raw
  })()
  $: status = $localIndexStatus
  $: safePort = normalizeLocalIndexPort(port, spec?.localIndex?.defaultPort || 8787)
  $: tailscaleIp = status?.tailscaleIp || network?.tailscaleIp || null
  $: lanIp = status?.lanIp || network?.lanIp || null
  $: previewTailscaleUrl = tailscaleIp ? `http://${tailscaleIp}:${safePort}` : ''
  $: previewLanUrl = lanIp ? `http://${lanIp}:${safePort}` : ''

  /** @param {any} st what the index says of itself @param {any} [before] */
  function fillIndexPart (st, before = filled) {
    const { indexSetting, defaultPort } = spec.localIndex
    const now = { address: String(fieldValues[indexSetting] || '').trim(), exposeMode, port }
    const next = indexFormFor(activeKey, spec.localIndex, st?.config, now, before || now)
    filled = { ...indexFormFor(activeKey, spec.localIndex, st?.config, before || now), isRead: st?.isUnread === false }
    if (next.address !== now.address) fieldValues = { ...fieldValues, [indexSetting]: next.address }
    exposeMode = next.exposeMode
    port = next.port
    if (req?.manual && (exposeMode !== 'local' || port !== defaultPort || next.address)) showAdvanced = true
  }

  async function hydrateForm (key, ext, setupSpec) {
    errorMessage = ''
    busy = false
    filled = null
    const stored = settings.value.extensionsNew?.[key]?.settings || {}
    const nextFields = {}
    for (const field of [...(setupSpec.fields || []), ...(setupSpec.advancedFields || [])]) {
      if (HIDDEN_TECH_KEYS.has(field.key)) continue
      if (hideUsenetFields && isUsenetField(field)) {
        if (field.key === 'enableUsenet') nextFields[field.key] = false
        continue
      }
      const fallback = 'default' in field ? field.default : field.type === 'toggle' ? false : field.type === 'multiselect' ? [] : ''
      nextFields[field.key] = extensionSettingValue(field, stored[field.key], fallback)
    }
    fieldValues = nextFields
    const rs = settings.value.remoteServer || {}
    useRemoteIndex = Boolean(setupSpec.localIndex && LOCAL_INDEX.supported && remoteServerConfigured(rs) && isShiroCompanionMode(rs.mode) && rs.useRemoteIndex === true)

    if (setupSpec.localIndex && LOCAL_INDEX.supported) {
      showAdvanced = false
      fillIndexPart(localIndexStatus.value)
      try {
        const [st, net] = await Promise.all([
          LOCAL_INDEX.getStatus().catch(() => null),
          LOCAL_INDEX.detectNetwork().catch(() => null)
        ])
        if (activeKey !== key) return
        if (st && typeof st === 'object') localIndexStatus.set(st)
        if (net && typeof net === 'object') network = net
        if (st && typeof st === 'object') fillIndexPart(st)
      } catch {}
    } else {
      showAdvanced = false
    }
  }

  function setField (key, value) {
    fieldValues = { ...fieldValues, [key]: value }
  }

  async function copyUrl (url) {
    if (!url) return
    if (!await copyToClipboard(url, 'server address')) return
    copiedUrl = url
    clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => { copiedUrl = '' }, 1600)
  }

  async function refreshNetwork () {
    if (!LOCAL_INDEX.supported) return
    try {
      const net = await LOCAL_INDEX.detectNetwork()
      if (net) network = net
    } catch {}
  }

  async function submit (action) {
    if (!req || !spec || busy) return
    errorMessage = ''

    if (action === 'skip') {
      await applyExtensionSetup({ key: req.key, extension: req.extension, action: 'skip' })
      closeExtensionSetup()
      return
    }

    busy = true
    try {
      const idxKey = spec.localIndex?.indexSetting
      const customRemoteUrl = idxKey ? String(fieldValues[idxKey] || '').trim() : ''
      const effectiveUseRemote = pairedPcAvailable && useRemoteIndex && !customRemoteUrl
      const useOwnLocalIndex = hasLocalIndex && !effectiveUseRemote
      const result = await applyExtensionSetup({
        key: req.key,
        extension: req.extension,
        action: 'save',
        fieldValues,
        enableLocalIndex: useOwnLocalIndex,
        useRemoteIndex: pairedPcAvailable ? useRemoteIndex : undefined,
        exposeMode,
        port: safePort,
        filled,
        waitForSeed: false
      })
      if (!result.ok) {
        errorMessage = result.error || 'Could not save extension settings.'
        return
      }
      closeExtensionSetup()
    } catch (err) {
      errorMessage = String(err?.message || err)
    } finally {
      busy = false
    }
  }

  function onKey (/** @type {KeyboardEvent} */ e) {
    if (req && e.key === 'Escape') {
      e.preventDefault()
      e.stopImmediatePropagation()
      if (!busy) req?.manual ? closeExtensionSetup() : submit('skip')
    }
  }

  let unregBack = null
  $: if (req && spec) {
    if (!unregBack) {
      unregBack = registerBackOverlay(() => {
        if (!busy) req?.manual ? closeExtensionSetup() : submit('skip')
        return true
      })
    }
  } else if (unregBack) {
    unregBack()
    unregBack = null
  }

  onDestroy(() => {
    clearTimeout(copiedTimer)
    unregBack?.()
    unregBack = null
  })
</script>

<svelte:window on:keydown|capture={onKey} />

{#if req && spec}
  <DialogShell
    modalShow={true}
    zIndex={100002}
    maxWidth='calc(58 * var(--su))'
    sheetOnPhone={true}
    padless={true}
    layerClass='ext-setup-layer'
    dialogClass='ext-setup-dialog'
    ariaLabel={spec.title}
    scrimLabel='Close setup'
    onScrimClick={() => (!busy && (req?.manual ? closeExtensionSetup() : submit('skip')))}
  >
      <div class='setup-head'>
        {#if typeof extension?.icon === 'string' && extension.icon}
          <img
            class='setup-icon'
            src={(!extension.icon.startsWith('http') && !extension.icon.startsWith('data:image') ? 'data:image/png;base64,' : '') + extension.icon}
            alt=''
            draggable='false'
          />
        {:else}
          <span class='setup-icon-fallback' aria-hidden='true'><FileQuestion size='1.8rem' /></span>
        {/if}
        <div>
          <h2 class='setup-title'>{spec.title}</h2>
          <p class='setup-sub'>{modalSubtitle}</p>
        </div>
      </div>

      <div class='setup-rows'>
        {#each visiblePrimaryFields as field (field.key)}
          <div class='setup-row'>
            <div class='setup-row-text'>
              <div class='setup-row-title'>{field.label}</div>
              {#if field.description}
                <div class='setup-row-desc'>{field.description}</div>
              {/if}
            </div>
            {#if field.type === 'toggle'}
              <div class='ui-seg setup-seg' role='radiogroup' aria-label={field.label}>
                <button
                  type='button'
                  role='radio'
                  aria-checked={!fieldValues[field.key]}
                  class='ui-seg-btn seg-opt'
                  class:active={!fieldValues[field.key]}
                  disabled={busy}
                  on:click={() => setField(field.key, false)}
                >Off</button>
                <button
                  type='button'
                  role='radio'
                  aria-checked={!!fieldValues[field.key]}
                  class='ui-seg-btn seg-opt'
                  class:active={!!fieldValues[field.key]}
                  disabled={busy}
                  on:click={() => setField(field.key, true)}
                >On</button>
              </div>
            {:else if field.type === 'dropdown' || field.type === 'multiselect'}
              <div class='setup-choice'>
                {#if field.type === 'dropdown'}
                  <SelectMenu variant='control' class='w-full' label={field.label} options={field.options || []} value={fieldValues[field.key]} disabled={busy} on:change={(e) => setField(field.key, e.detail)} />
                {:else}
                  <ChoiceChips label={field.label} options={field.options || []} values={fieldValues[field.key]} on:change={(e) => setField(field.key, e.detail)} />
                {/if}
              </div>
            {:else if field.type === 'text'}
              <input
                use:privateField={!!field.secret || hasKeyInAddress(field.key, fieldValues[field.key])}
                class='ui-input setup-text-input'
                placeholder={field.placeholder || ''}
                disabled={busy}
                value={fieldValues[field.key] ?? ''}
                on:input={(e) => setField(field.key, e.target.value)}
              />
            {/if}
          </div>
        {/each}

        {#if pairedPcAvailable}
          <div class='setup-row'>
            <div class='setup-row-text'>
              <div class='setup-row-title'>Search index</div>
              <div class='setup-row-desc'>
                {#if useRemoteIndex}
                  Uses {pairedPcLabel}'s search index over your home network or Tailscale instead of storing a copy on this device.
                {:else}
                  Keeps a local copy of the search index on this device.
                {/if}
              </div>
            </div>
            <div class='ui-seg setup-seg' role='radiogroup' aria-label='Search index source'>
              <button
                type='button'
                role='radio'
                aria-checked={useRemoteIndex}
                class='ui-seg-btn seg-opt'
                class:active={useRemoteIndex}
                disabled={busy}
                on:click={() => { useRemoteIndex = true }}
              >{pairedPcLabel}</button>
              <button
                type='button'
                role='radio'
                aria-checked={!useRemoteIndex}
                class='ui-seg-btn seg-opt'
                class:active={!useRemoteIndex}
                disabled={busy}
                on:click={() => { useRemoteIndex = false }}
              >{SUPPORTS.isAndroid ? 'This phone' : 'This device'}</button>
            </div>
          </div>
        {/if}

        {#if hasAdvancedSection}
          <div class='setup-adv-wrap'>
            <button
              type='button'
              class='setup-adv-toggle'
              data-focus-tier='row'
              aria-expanded={showAdvanced}
              on:click={() => { showAdvanced = !showAdvanced }}
            >
              <span>Advanced options</span>
              {#if !showAdvanced && showLocalNetworkSection && (exposeMode !== 'local' || safePort !== spec.localIndex.defaultPort)}
                <span class='setup-adv-summary'>
                  {exposeMode === 'tailscale' ? 'Tailscale' : exposeMode === 'lan' ? 'LAN' : (SUPPORTS.isAndroid ? 'This device' : 'This PC')} · :{safePort}
                </span>
              {:else if !showAdvanced}
                <span class='setup-adv-hint'>{showLocalNetworkSection ? 'Tailscale, LAN, port, custom server' : 'Custom server URL'}</span>
              {/if}
              <span class='setup-adv-chevron'>
                {#if showAdvanced}
                  <ChevronUp size='1.5rem' />
                {:else}
                  <ChevronDown size='1.5rem' />
                {/if}
              </span>
            </button>

            {#if showAdvanced}
              <div class='setup-adv-body' transition:slide={{ duration: 180 }}>
                {#if showLocalNetworkSection}
                  <div class='setup-row setup-row-sub'>
                    <div class='setup-row-text'>
                      <div class='setup-row-title-line'>
                        <Shield size='1.45rem' class='setup-shield-icon' />
                        <span class='setup-row-title'>Network access &amp; Tailscale</span>
                      </div>
                      <div class='setup-row-desc'>
                        {#if exposeMode === 'local'}
                          Only {SUPPORTS.isAndroid ? 'this device' : 'this PC'} can reach the search index directly (<code class='setup-code'>http://127.0.0.1:{safePort}</code>). Devices paired through Share with TV &amp; devices still share this index automatically.
                        {:else if exposeMode === 'tailscale'}
                          {#if tailscaleIp}
                            Reachable on {SUPPORTS.isAndroid ? 'this device' : 'this PC'} and your Tailscale network at <code class='setup-code'>{previewTailscaleUrl}</code>, never exposed on public Wi-Fi.
                          {:else}
                            Tailscale wasn't detected yet. The server will bind locally and attach automatically once Tailscale connects.
                          {/if}
                        {:else}
                          Reachable on your local network and Tailscale ({#if previewTailscaleUrl}<code class='setup-code'>{previewTailscaleUrl}</code>{:else if previewLanUrl}<code class='setup-code'>{previewLanUrl}</code>{:else}<code class='setup-code'>0.0.0.0:{safePort}</code>{/if}).
                        {/if}
                      </div>
                      <div class='setup-inline-tools'>
                        <label class='setup-port-wrap'>
                          <span>Port</span>
                          <input
                            type='number'
                            min='1024'
                            max='65535'
                            class='ui-input setup-port-input'
                            disabled={busy}
                            bind:value={port}
                          />
                        </label>
                        {#if exposeMode === 'tailscale' && previewTailscaleUrl}
                          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm setup-mini-btn' on:click={() => copyUrl(previewTailscaleUrl)}>
                            {#if copiedUrl === previewTailscaleUrl}
                              <Check size='1.25rem' />
                              <span>Copied</span>
                            {:else}
                              <Copy size='1.25rem' />
                              <span>Copy Tailscale URL</span>
                            {/if}
                          </button>
                        {:else if exposeMode === 'tailscale' && !tailscaleIp}
                          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm setup-mini-btn' on:click={refreshNetwork}>
                            <RefreshCw size='1.25rem' />
                            <span>Re-check Tailscale</span>
                          </button>
                        {/if}
                      </div>
                    </div>
                    <div class='ui-seg setup-seg' role='radiogroup' aria-label='Network exposure'>
                      <button
                        type='button'
                        role='radio'
                        aria-checked={exposeMode === 'local'}
                        class='ui-seg-btn seg-opt'
                        class:active={exposeMode === 'local'}
                        disabled={busy}
                        on:click={() => { exposeMode = 'local' }}
                      >{SUPPORTS.isAndroid ? 'This device' : 'This PC'}</button>
                      <button
                        type='button'
                        role='radio'
                        aria-checked={exposeMode === 'tailscale'}
                        class='ui-seg-btn seg-opt'
                        class:active={exposeMode === 'tailscale'}
                        disabled={busy}
                        on:click={() => { exposeMode = 'tailscale' }}
                      >Tailscale</button>
                      <button
                        type='button'
                        role='radio'
                        aria-checked={exposeMode === 'lan'}
                        class='ui-seg-btn seg-opt'
                        class:active={exposeMode === 'lan'}
                        disabled={busy}
                        on:click={() => { exposeMode = 'lan' }}
                      >LAN</button>
                    </div>
                  </div>
                {/if}
                {#each visibleAdvancedFields as field (field.key)}
                  <div class='setup-row setup-row-sub'>
                    <div class='setup-row-text'>
                      <div class='setup-row-title'>{field.label}</div>
                      {#if field.description}
                        <div class='setup-row-desc'>{field.description}</div>
                      {/if}
                    </div>
                    {#if field.type === 'toggle'}
                      <div class='ui-seg setup-seg' role='radiogroup' aria-label={field.label}>
                        <button
                          type='button'
                          role='radio'
                          aria-checked={!fieldValues[field.key]}
                          class='ui-seg-btn seg-opt'
                          class:active={!fieldValues[field.key]}
                          disabled={busy}
                          on:click={() => setField(field.key, false)}
                        >Off</button>
                        <button
                          type='button'
                          role='radio'
                          aria-checked={!!fieldValues[field.key]}
                          class='ui-seg-btn seg-opt'
                          class:active={!!fieldValues[field.key]}
                          disabled={busy}
                          on:click={() => setField(field.key, true)}
                        >On</button>
                      </div>
                    {:else if field.type === 'dropdown' || field.type === 'multiselect'}
                      <div class='setup-choice'>
                        {#if field.type === 'dropdown'}
                          <SelectMenu variant='control' class='w-full' label={field.label} options={field.options || []} value={fieldValues[field.key]} disabled={busy} on:change={(e) => setField(field.key, e.detail)} />
                        {:else}
                          <ChoiceChips label={field.label} options={field.options || []} values={fieldValues[field.key]} on:change={(e) => setField(field.key, e.detail)} />
                        {/if}
                      </div>
                    {:else if field.type === 'text'}
                      <input
                        use:privateField={!!field.secret || hasKeyInAddress(field.key, fieldValues[field.key])}
                        class='ui-input setup-text-input'
                        placeholder={field.placeholder || ''}
                        disabled={busy}
                        value={fieldValues[field.key] ?? ''}
                        on:input={(e) => setField(field.key, e.target.value)}
                      />
                    {/if}
                  </div>
                {/each}
              </div>
            {/if}
          </div>
        {/if}

        {#if errorMessage}
          <div class='setup-error-box' role='alert'>
            <TriangleAlert size='1.5rem' class='flex-shrink-0' aria-hidden='true' />
            <span>{errorMessage}</span>
          </div>
        {/if}
      </div>

      <div class='setup-foot' class:setup-foot-end={Boolean(req?.manual)}>
        {#if !req?.manual}
          <span class='setup-hint'>You can change these anytime in Settings → Extensions.</span>
        {/if}
        <div class='setup-actions'>
          <button
            type='button'
            class='ui-btn setup-btn'
            class:ui-btn-quiet={Boolean(req?.manual)}
            class:ui-btn-ghost={!req?.manual}
            disabled={busy}
            on:click={() => req?.manual ? closeExtensionSetup() : submit('skip')}
          >{req?.manual ? 'Cancel' : 'Skip'}</button>
          <button
            type='button'
            class='ui-btn ui-btn-primary setup-btn'
            disabled={busy}
            on:click={() => submit('save')}
          >
            {#if busy}
              Saving…
            {:else}
              {req?.manual ? 'Save' : 'Save & continue'}
            {/if}
          </button>
        </div>
      </div>
  </DialogShell>
{/if}

<style>
  :global(.ext-setup-layer) {
    --su: 1rem;
  }
  /* Match FirstLaunchSetupModal desktop scale floor so non-fullscreen desktop windows keep full size. */
  @media (hover: hover), (pointer: fine) {
    :global(:root:not(.tv):not(.phone)) :global(.ext-setup-layer) {
      --su: max(1rem, calc(9.92px * var(--ui-scale, 1)));
    }
  }
  :global(.ext-setup-dialog) {
    width: min(calc(58 * var(--su)), calc(100vw - calc(3.6 * var(--su)))) !important;
    max-height: calc(100vh - calc(5 * var(--su))) !important;
  }

  .setup-head {
    display: flex;
    align-items: center;
    gap: calc(1.1 * var(--su));
    padding: calc(1.8 * var(--su)) calc(2.2 * var(--su)) calc(1.5 * var(--su));
    background: var(--surface-card);
    border-bottom: calc(0.1 * var(--su)) solid var(--hairline-subtle);
  }
  .setup-icon {
    width: calc(2.4 * var(--su));
    height: calc(2.4 * var(--su));
    flex: none;
    border-radius: var(--base-border-radius, 0.4rem);
  }
  .setup-icon-fallback {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--ink-control);
  }
  .setup-icon-fallback :global(svg) {
    width: calc(1.8 * var(--su));
    height: calc(1.8 * var(--su));
  }
  .setup-title {
    margin: 0;
    font-size: calc(1.85 * var(--su));
    font-weight: 700;
    line-height: 1.25;
    color: var(--ink-strong);
  }
  .setup-sub {
    margin: calc(0.35 * var(--su)) 0 0;
    font-size: calc(1.3 * var(--su));
    line-height: 1.35;
    color: var(--ink-muted);
  }

  .setup-rows {
    display: flex;
    flex-direction: column;
  }
  .setup-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: calc(1.6 * var(--su));
    padding: calc(1.7 * var(--su)) calc(2.2 * var(--su));
  }
  .setup-row + .setup-row {
    border-top: calc(0.1 * var(--su)) solid var(--hairline-subtle);
  }
  .setup-adv-body {
    display: flex;
    flex-direction: column;
    gap: calc(1 * var(--su));
    margin-top: calc(0.8 * var(--su));
  }
  .setup-row-sub {
    background: hsla(var(--white-color-hsl), 0.02);
    border-top: calc(0.1 * var(--su)) solid var(--hairline-subtle);
  }
  .setup-adv-wrap {
    border-top: calc(0.1 * var(--su)) solid var(--hairline-subtle);
  }
  .setup-adv-toggle {
    width: 100%;
    display: flex;
    align-items: center;
    gap: calc(0.75 * var(--su));
    padding: calc(1.05 * var(--su)) calc(2.2 * var(--su));
    border: 0;
    background: hsla(var(--white-color-hsl), 0.015);
    color: var(--ink-control);
    font-size: calc(1.25 * var(--su));
    font-weight: 700;
    text-align: left;
    cursor: pointer;
    transform: none !important;
    transition: background 0.15s ease, color 0.15s ease;
  }
  @media (hover: hover) {
    .setup-adv-toggle:hover {
      background: var(--surface-subtle);
      color: var(--ink-strong);
    }
  }
  :global(:root.tv) .setup-adv-toggle:focus,
  :global(:root.gamepad-nav) .setup-adv-toggle:focus {
    outline: none !important;
    background: var(--tv-fill-row) !important;
    color: var(--ink-strong) !important;
    box-shadow: none !important;
  }
  .setup-adv-hint {
    font-size: calc(1.18 * var(--su));
    font-weight: 500;
    color: var(--ink-muted);
  }
  .setup-adv-summary {
    padding: calc(0.15 * var(--su)) calc(0.6 * var(--su));
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--surface-subtle-hover);
    color: var(--ink-control);
    font-size: calc(1.12 * var(--su));
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .setup-adv-chevron {
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    color: var(--ink-muted);
  }
  .setup-adv-chevron :global(svg) {
    width: calc(1.5 * var(--su));
    height: calc(1.5 * var(--su));
  }
  .setup-row-text {
    flex: 1;
    min-width: 0;
  }
  .setup-row-title-line {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: calc(0.65 * var(--su));
  }
  .setup-row-title-line :global(svg) {
    width: calc(1.45 * var(--su));
    height: calc(1.45 * var(--su));
  }
  :global(.setup-shield-icon) {
    color: var(--ink-muted);
  }
  .setup-row-title {
    font-size: calc(1.45 * var(--su));
    font-weight: 700;
    line-height: 1.25;
    color: var(--ink-strong);
  }
  .setup-row-desc {
    margin-top: calc(0.45 * var(--su));
    font-size: calc(1.25 * var(--su));
    line-height: 1.45;
    color: var(--ink-muted);
  }
  .setup-code {
    padding: calc(0.1 * var(--su)) calc(0.45 * var(--su));
    border-radius: calc(0.35 * var(--su));
    background: var(--surface-subtle);
    color: var(--ink-control);
    font-size: calc(1.18 * var(--su));
    font-variant-numeric: tabular-nums;
  }

  .setup-inline-tools {
    margin-top: calc(0.85 * var(--su));
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: calc(0.8 * var(--su));
  }
  .setup-port-wrap {
    display: inline-flex;
    align-items: center;
    gap: calc(0.55 * var(--su));
    margin: 0;
    font-size: calc(1.2 * var(--su));
    font-weight: 600;
    color: var(--ink-muted);
  }
  .setup-port-input {
    width: calc(7.4 * var(--su));
    --ui-input-height: calc(2.8 * var(--su));
    padding: 0 calc(0.75 * var(--su));
    font-size: calc(1.25 * var(--su));
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .setup-text-input {
    width: calc(21 * var(--su));
    max-width: 100%;
    --ui-input-height: calc(3.3 * var(--su));
    padding: 0 calc(1 * var(--su));
    font-size: calc(1.25 * var(--su));
  }
  .setup-choice {
    width: calc(21 * var(--su));
    max-width: 100%;
  }
  .setup-mini-btn {
    --ui-btn-gap: calc(0.45 * var(--su));
    --ui-btn-height: calc(2.8 * var(--su));
    --ui-btn-px: calc(0.9 * var(--su));
    --ui-btn-font-size: calc(1.18 * var(--su));
    --ui-btn-font-weight: 700;
  }
  .setup-mini-btn :global(svg) {
    width: calc(1.25 * var(--su));
    height: calc(1.25 * var(--su));
  }

  .setup-seg {
    flex: none;
    padding: calc(0.25 * var(--su));
    gap: calc(0.25 * var(--su));
  }
  .seg-opt {
    min-width: calc(4.8 * var(--su));
    --ui-seg-height: calc(2.9 * var(--su));
    padding: 0 calc(0.95 * var(--su));
    font-size: calc(1.22 * var(--su));
    font-weight: 700;
  }

  .setup-error-box {
    margin: calc(1.2 * var(--su)) calc(2.2 * var(--su)) calc(1.6 * var(--su));
    padding: calc(1 * var(--su)) calc(1.3 * var(--su));
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--danger-surface, hsla(var(--danger-fill-hsl), 0.16));
    color: var(--danger-ink);
    display: flex;
    align-items: center;
    gap: calc(0.7 * var(--su));
    font-size: calc(1.25 * var(--su));
    font-weight: 600;
  }

  .setup-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: calc(1.2 * var(--su));
    padding: calc(1.4 * var(--su)) calc(2.2 * var(--su)) calc(1.8 * var(--su));
    border-top: calc(0.1 * var(--su)) solid var(--hairline-subtle);
  }
  .setup-foot-end {
    justify-content: flex-end;
  }
  .setup-hint {
    font-size: calc(1.2 * var(--su));
    color: var(--ink-muted);
  }
  .setup-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: calc(0.8 * var(--su));
  }
  :global(:root.phone:not(.tv)) :global(.ext-setup-dialog) {
    width: 100% !important;
    max-width: 560px !important;
    max-height: calc(100vh - max(16px, var(--safe-area-top, 0px))) !important;
  }
  @supports (height: 100dvh) {
    :global(:root.phone:not(.tv)) :global(.ext-setup-dialog) {
      max-height: calc(100dvh - max(16px, var(--safe-area-top, 0px))) !important;
    }
  }
  :global(:root.phone:not(.tv)) .setup-adv-toggle,
  :global(:root.phone:not(.tv)) .seg-opt,
  :global(:root.phone:not(.tv)) .setup-port-input,
  :global(:root.phone:not(.tv)) .setup-text-input {
    min-height: var(--phone-touch-min, 36px);
  }
  :global(:root.phone:not(.tv)) .setup-mini-btn,
  :global(:root.phone:not(.tv)) .setup-btn {
    --ui-btn-height: var(--phone-touch-min, 36px);
  }
  .setup-btn {
    --ui-btn-height: calc(3.6 * var(--su));
    --ui-btn-px: calc(1.6 * var(--su));
    --ui-btn-radius: calc(0.5 * var(--su));
    --ui-btn-font-size: calc(1.3 * var(--su));
    --ui-btn-font-weight: 600;
  }
  .seg-opt:disabled {
    opacity: 0.45;
    cursor: default;
  }

  @media (max-width: 580px) {
    .setup-row {
      flex-direction: column;
      align-items: flex-start;
    }
    .setup-text-input,
    .setup-choice {
      width: 100%;
    }
    .setup-foot {
      justify-content: flex-end;
    }
  }
</style>
