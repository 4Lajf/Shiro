<script>
  /**
   * First-time setup modal for extensions that declare a `setup` block in their manifest
   * (e.g. Release Matcher). Matches FirstLaunchSetupModal's visual language:
   * - Highlights the optional local search index (~10s -> ~0.5s) with live download & indexing progress.
   * - Supports safe Tailscale exposure (127.0.0.1 + Tailscale 100.x.y.z) or LAN exposure.
   * - Renders the extension's basic setup questions dynamically from its manifest.
   */
  import { onDestroy } from 'svelte'
  import { smoothSlide as slide } from '@/modules/motion.js'
  import DialogShell from '@/components/DialogShell.svelte'
  import { Zap, Shield, Copy, Check, RefreshCw, TriangleAlert, CircleCheck, FileQuestion, ChevronDown, ChevronUp } from 'lucide-svelte'
  import { settings } from '@/modules/settings.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { registerBackOverlay } from '@/modules/navigation.js'
  import { LOCAL_INDEX } from '@/modules/bridge.js'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import {
    getExtensionSetupSpec,
    formatSpeedBallpark,
    normalizeLocalIndexPort
  } from '@/modules/extensions/extensionSetup.js'
  import {
    extensionSetupRequest,
    closeExtensionSetup,
    localIndexStatus,
    localIndexProgress,
    applyExtensionSetup
  } from '@/modules/extensions/localIndex.js'

  let activeKey = ''
  let enableLocalIndex = true
  let exposeMode = 'local'
  let port = 8787
  let showAdvanced = false
  let fieldValues = {}
  let network = { tailscaleIp: null, tailscaleInterface: null, lanIp: null, lanInterface: null }
  let busy = false
  let doneMessage = ''
  let errorMessage = ''
  let copiedUrl = ''
  let copiedTimer = null

  // Internal/overly technical legacy keys from older extension manifests that should stay automatic instead of cluttering user settings.
  const HIDDEN_TECH_KEYS = new Set(['useAnizip', 'sourcesUrl', 'feedUrls'])

  $: req = $extensionSetupRequest
  $: extension = req?.extension || null
  $: spec = getExtensionSetupSpec(extension)
  $: hasLocalIndex = !!spec?.localIndex && !!LOCAL_INDEX.supported
  $: visiblePrimaryFields = (spec?.fields || []).filter((f) => {
    if (!f || HIDDEN_TECH_KEYS.has(f.key)) return false
    if (f.key === 'amenzbApiKey' && fieldValues.enableUsenet === false) return false
    return true
  })
  $: visibleAdvancedFields = (spec?.advancedFields || []).filter((f) => {
    if (!f || HIDDEN_TECH_KEYS.has(f.key)) return false
    if (spec?.localIndex && f.key === spec.localIndex.indexSetting && hasLocalIndex && enableLocalIndex) return false
    return true
  })
  $: hasAdvancedSection = (hasLocalIndex && enableLocalIndex) || visibleAdvancedFields.length > 0
  $: speedBadge = spec?.localIndex ? formatSpeedBallpark(spec.localIndex) : ''
  $: status = $localIndexStatus
  $: progress = $localIndexProgress
  $: isImporting = !!status?.seedImporting || (progress && (progress.phase === 'meta' || progress.phase === 'downloading' || progress.phase === 'indexing'))
  $: safePort = normalizeLocalIndexPort(port, spec?.localIndex?.defaultPort || 8787)
  $: tailscaleIp = status?.tailscaleIp || network?.tailscaleIp || null
  $: lanIp = status?.lanIp || network?.lanIp || null
  $: previewTailscaleUrl = tailscaleIp ? `http://${tailscaleIp}:${safePort}` : ''
  $: previewLanUrl = lanIp ? `http://${lanIp}:${safePort}` : ''

  $: if (req && req.key !== activeKey && spec) {
    activeKey = req.key
    hydrateForm(req.key, req.extension, spec)
  } else if (!req && activeKey) {
    activeKey = ''
    busy = false
    doneMessage = ''
    errorMessage = ''
  }

  async function hydrateForm (key, ext, setupSpec) {
    doneMessage = ''
    errorMessage = ''
    busy = false
    const stored = settings.value.extensionsNew?.[key]?.settings || {}
    const nextFields = {}
    for (const field of [...(setupSpec.fields || []), ...(setupSpec.advancedFields || [])]) {
      if (HIDDEN_TECH_KEYS.has(field.key)) continue
      if (field.key in stored && stored[field.key] !== undefined && stored[field.key] !== null) {
        nextFields[field.key] = stored[field.key]
      } else if ('default' in field) {
        nextFields[field.key] = field.default
      } else {
        nextFields[field.key] = field.type === 'toggle' ? false : ''
      }
    }
    if (setupSpec.localIndex?.indexSetting) {
      const idxKey = setupSpec.localIndex.indexSetting
      const existingIdx = String(nextFields[idxKey] || '').trim()
      if (existingIdx && /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(existingIdx)) {
        nextFields[idxKey] = ''
      }
    }
    fieldValues = nextFields

    if (setupSpec.localIndex && LOCAL_INDEX.supported) {
      const cachedStatus = localIndexStatus.value || {}
      const cachedCfg = cachedStatus.config || {}
      // Default ON for automatic enable/first-time setup; preserve user's existing choice when re-opening manually.
      enableLocalIndex = req?.manual ? (cachedCfg.enabled === true || cachedStatus.running === true) : true
      exposeMode = cachedCfg.exposeMode || 'local'
      port = normalizeLocalIndexPort(cachedCfg.port, setupSpec.localIndex.defaultPort)
      showAdvanced = !!(req?.manual && (exposeMode !== 'local' || port !== setupSpec.localIndex.defaultPort))
      try {
        const [st, net] = await Promise.all([
          LOCAL_INDEX.getStatus().catch(() => null),
          LOCAL_INDEX.detectNetwork().catch(() => null)
        ])
        if (activeKey !== key) return
        if (st && typeof st === 'object') localIndexStatus.set(st)
        if (net && typeof net === 'object') network = net
        const cfg = st?.config || {}
        enableLocalIndex = req?.manual ? (cfg.enabled === true || st?.running === true) : true
        exposeMode = cfg.exposeMode || 'local'
        port = normalizeLocalIndexPort(cfg.port, setupSpec.localIndex.defaultPort)
        showAdvanced = !!(req?.manual && (exposeMode !== 'local' || port !== setupSpec.localIndex.defaultPort))
      } catch {
        if (activeKey !== key) return
        enableLocalIndex = true
        exposeMode = 'local'
        port = setupSpec.localIndex.defaultPort
        showAdvanced = false
      }
    } else {
      enableLocalIndex = false
      showAdvanced = false
    }
  }

  function setField (key, value) {
    fieldValues = { ...fieldValues, [key]: value }
  }

  function copyUrl (url) {
    if (!url) return
    copyToClipboard(url, 'server address')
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
    doneMessage = ''

    if (action === 'skip') {
      await applyExtensionSetup({ key: req.key, extension: req.extension, action: 'skip' })
      closeExtensionSetup()
      return
    }

    busy = true
    try {
      const needsSeed = hasLocalIndex && enableLocalIndex && !status?.seedReady
      const result = await applyExtensionSetup({
        key: req.key,
        extension: req.extension,
        action: 'save',
        fieldValues,
        enableLocalIndex: hasLocalIndex && enableLocalIndex,
        exposeMode,
        port: safePort,
        waitForSeed: needsSeed
      })
      if (!result.ok) {
        errorMessage = result.error || 'Could not start the local index server.'
        return
      }
      if (hasLocalIndex && enableLocalIndex) {
        const eps = result.status?.seedEpisodes || 0
        doneMessage = eps > 0
          ? `Local index running · ${eps.toLocaleString()} episodes ready`
          : 'Local index server is running'
        if (!needsSeed) closeExtensionSetup()
      } else {
        closeExtensionSetup()
      }
    } catch (err) {
      errorMessage = String(err?.message || err)
    } finally {
      busy = false
    }
  }

  function runInBackground () {
    closeExtensionSetup()
  }

  function onKey (/** @type {KeyboardEvent} */ e) {
    if (req && e.key === 'Escape') {
      e.preventDefault()
      e.stopImmediatePropagation()
      if (busy && isImporting) runInBackground()
      else if (!busy) submit('skip')
    }
  }

  let unregBack = null
  $: if (req && spec) {
    if (!unregBack) {
      unregBack = registerBackOverlay(() => {
        if (busy && isImporting) runInBackground()
        else if (!busy) submit('skip')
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
    sheetOnPhone={false}
    padless={true}
    layerClass='setup-layer'
    dialogClass='setup-dialog'
    ariaLabel={spec.title}
    scrimLabel='Close setup'
    onScrimClick={() => (busy && isImporting ? runInBackground() : !busy && submit('skip'))}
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
          <div class='setup-icon-fallback'><FileQuestion size='2.6rem' /></div>
        {/if}
        <div>
          <h2 class='setup-title'>{spec.title}</h2>
          <p class='setup-sub'>{spec.subtitle}</p>
        </div>
      </div>

      <div class='setup-rows'>
        {#if hasLocalIndex}
          <div class='setup-row setup-row-hero'>
            <div class='setup-row-text'>
              <div class='setup-row-title-line'>
                <span class='setup-row-title'>Download search index for faster searching</span>
                <span class='speed-pill'>
                  <Zap size='1.25rem' />
                  <span>{speedBadge}</span>
                </span>
              </div>
              <div class='setup-row-desc'>
                Downloads a one-time ~{spec.localIndex.sizeMb} MB index (~{spec.localIndex.episodeCount.toLocaleString()} episodes), saves it on this device, and runs a local server alongside Shiru. Without it, Shiru searches live each time (~{spec.localIndex.liveSeconds}s).
              </div>
              {#if status?.seedReady && status?.seedEpisodes > 0}
                <div class='setup-meta-ok'>
                  <CircleCheck size='1.35rem' />
                  <span>Already downloaded on {SUPPORTS.isAndroid ? 'this device' : 'this PC'} ({status.seedEpisodes.toLocaleString()} episodes indexed)</span>
                </div>
              {/if}
            </div>
            <div class='ui-seg setup-seg' role='radiogroup' aria-label='Download search index'>
              <button
                type='button'
                role='radio'
                aria-checked={!enableLocalIndex}
                class='ui-seg-btn seg-opt'
                class:active={!enableLocalIndex}
                disabled={busy}
                on:click={() => { enableLocalIndex = false }}
              >Off</button>
              <button
                type='button'
                role='radio'
                aria-checked={enableLocalIndex}
                class='ui-seg-btn seg-opt'
                class:active={enableLocalIndex}
                disabled={busy}
                on:click={() => { enableLocalIndex = true }}
              >On</button>
            </div>
          </div>
        {/if}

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
            {:else if field.type === 'text'}
              <input
                type={field.secret ? 'password' : 'text'}
                class='ui-input setup-text-input'
                placeholder={field.placeholder || ''}
                disabled={busy}
                value={fieldValues[field.key] ?? ''}
                on:input={(e) => setField(field.key, e.target.value)}
              />
            {/if}
          </div>
        {/each}

        {#if hasAdvancedSection}
          <div class='setup-adv-wrap'>
            <button
              type='button'
              class='setup-adv-toggle'
              aria-expanded={showAdvanced}
              on:click={() => { showAdvanced = !showAdvanced }}
            >
              <span>Advanced options</span>
              {#if !showAdvanced && hasLocalIndex && enableLocalIndex && (exposeMode !== 'local' || safePort !== spec.localIndex.defaultPort)}
                <span class='setup-adv-summary'>
                  {exposeMode === 'tailscale' ? 'Tailscale' : exposeMode === 'lan' ? 'LAN' : (SUPPORTS.isAndroid ? 'This device' : 'This PC')} · :{safePort}
                </span>
              {:else if !showAdvanced}
                <span class='setup-adv-hint'>{hasLocalIndex && enableLocalIndex ? 'Tailscale, LAN, port' : 'Custom server URL'}</span>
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
                {#if hasLocalIndex && enableLocalIndex}
                  <div class='setup-row setup-row-sub'>
                    <div class='setup-row-text'>
                      <div class='setup-row-title-line'>
                        <Shield size='1.45rem' class='text-teal' />
                        <span class='setup-row-title'>Network access &amp; Tailscale</span>
                      </div>
                      <div class='setup-row-desc'>
                        {#if exposeMode === 'local'}
                          Only {SUPPORTS.isAndroid ? 'this device' : 'this PC'} can reach the local index (<code class='setup-code'>http://127.0.0.1:{safePort}</code>).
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
                    {:else if field.type === 'text'}
                      <input
                        type={field.secret ? 'password' : 'text'}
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

        {#if isImporting || doneMessage || errorMessage}
          <div class='setup-status-box' class:is-error={!!errorMessage} class:is-done={!!doneMessage && !errorMessage}>
            {#if errorMessage}
              <div class='status-line'>
                <TriangleAlert size='1.55rem' />
                <span>{errorMessage}</span>
              </div>
            {:else if isImporting}
              <div class='status-line'>
                <span>{progress?.message || 'Downloading search index…'}</span>
                {#if progress?.percent > 0}
                  <span class='status-pct'>{progress.percent}%</span>
                {/if}
              </div>
              <div class='progress-track'>
                <div class='progress-fill' style='width: {Math.max(4, Math.min(100, Number(progress?.percent) || 0))}%'></div>
              </div>
            {:else if doneMessage}
              <div class='status-line'>
                <CircleCheck size='1.55rem' />
                <span>{doneMessage}</span>
              </div>
              {#if status?.tailscaleAttached && status?.tailscaleUrl}
                <div class='status-share'>
                  <span>Tailscale URL for other devices:</span>
                  <code class='setup-code'>{status.tailscaleUrl}</code>
                  <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm setup-mini-btn' on:click={() => copyUrl(status.tailscaleUrl)}>
                    {#if copiedUrl === status.tailscaleUrl}
                      <Check size='1.25rem' />
                      <span>Copied</span>
                    {:else}
                      <Copy size='1.25rem' />
                      <span>Copy</span>
                    {/if}
                  </button>
                </div>
              {/if}
            {/if}
          </div>
        {/if}
      </div>

      <div class='setup-foot'>
        <span class='setup-hint'>You can change these anytime in Settings → Extensions.</span>
        <div class='setup-actions'>
          {#if busy && isImporting}
            <button
              type='button'
              class='ui-btn ui-btn-primary setup-btn'
              on:click={runInBackground}
            >Run in background</button>
          {:else if doneMessage}
            <button
              type='button'
              class='ui-btn ui-btn-primary setup-btn'
              on:click={closeExtensionSetup}
            >Done</button>
          {:else}
            <button
              type='button'
              class='ui-btn ui-btn-ghost setup-btn'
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
                Starting…
              {:else if hasLocalIndex && enableLocalIndex && !status?.seedReady}
                Download index &amp; start
              {:else if hasLocalIndex && enableLocalIndex}
                Save &amp; start server
              {:else}
                {req?.manual ? 'Save' : 'Save & continue'}
              {/if}
            </button>
          {/if}
        </div>
      </div>
  </DialogShell>
{/if}

<style>
  :global(.setup-layer) {
    --su: 1rem;
  }
  /* Match FirstLaunchSetupModal desktop scale floor so non-fullscreen desktop windows keep full size. */
  @media (hover: hover), (pointer: fine) {
    :global(:root:not(.tv):not(.phone)) :global(.setup-layer) {
      --su: max(1rem, calc(9.92px * var(--ui-scale, 1)));
    }
  }
  :global(.setup-dialog) {
    width: min(calc(58 * var(--su)), calc(100vw - calc(3.6 * var(--su)))) !important;
    max-height: calc(100vh - calc(5 * var(--su))) !important;
    border-radius: calc(0.9 * var(--su)) !important;
  }

  .setup-head {
    display: flex;
    align-items: center;
    gap: calc(1.4 * var(--su));
    padding: calc(2 * var(--su)) calc(2.2 * var(--su)) calc(1.8 * var(--su));
    background: var(--dark-color);
    border-bottom: calc(0.1 * var(--su)) solid hsla(var(--white-color-hsl), 0.07);
  }
  .setup-icon {
    width: calc(3.8 * var(--su));
    height: calc(3.8 * var(--su));
    flex: none;
    border-radius: calc(0.6 * var(--su));
  }
  .setup-icon-fallback {
    width: calc(3.8 * var(--su));
    height: calc(3.8 * var(--su));
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: calc(0.6 * var(--su));
    background: hsla(var(--white-color-hsl), 0.06);
    color: var(--dm-muted-text-color);
  }
  .setup-icon-fallback :global(svg) {
    width: calc(2.6 * var(--su));
    height: calc(2.6 * var(--su));
  }
  .setup-title {
    margin: 0;
    font-size: calc(1.9 * var(--su));
    font-weight: 800;
    line-height: 1.2;
    color: hsl(var(--white-color-hsl));
  }
  .setup-sub {
    margin: calc(0.35 * var(--su)) 0 0;
    font-size: calc(1.3 * var(--su));
    line-height: 1.35;
    color: var(--dm-muted-text-color);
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
    border-top: calc(0.1 * var(--su)) solid hsla(var(--white-color-hsl), 0.07);
  }
  .setup-row-hero {
    background: hsla(var(--white-color-hsl), 0.025);
    background: color-mix(in srgb, var(--current-color) 6%, transparent);
  }
  .setup-adv-body {
    display: flex;
    flex-direction: column;
    gap: calc(1 * var(--su));
    margin-top: calc(0.8 * var(--su));
  }
  .setup-row-sub {
    background: hsla(var(--white-color-hsl), 0.02);
    border-top: calc(0.1 * var(--su)) solid hsla(var(--white-color-hsl), 0.06);
  }
  .setup-adv-wrap {
    border-top: calc(0.1 * var(--su)) solid hsla(var(--white-color-hsl), 0.07);
    border-bottom: calc(0.1 * var(--su)) solid hsla(var(--white-color-hsl), 0.07);
  }
  .setup-adv-wrap + .setup-row {
    border-top: 0;
  }
  .setup-adv-toggle {
    width: 100%;
    display: flex;
    align-items: center;
    gap: calc(0.75 * var(--su));
    padding: calc(1.05 * var(--su)) calc(2.2 * var(--su));
    border: 0;
    background: hsla(var(--white-color-hsl), 0.015);
    color: var(--dm-base-text-color);
    font-size: calc(1.25 * var(--su));
    font-weight: 700;
    text-align: left;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background 0.15s ease, color 0.15s ease;
  }
  .setup-adv-toggle:hover {
    background: hsla(var(--white-color-hsl), 0.05);
    color: hsl(var(--white-color-hsl));
  }
  .setup-adv-hint {
    font-size: calc(1.18 * var(--su));
    font-weight: 500;
    color: hsla(var(--white-color-hsl), 0.5);
  }
  .setup-adv-summary {
    padding: calc(0.15 * var(--su)) calc(0.6 * var(--su));
    border-radius: calc(0.4 * var(--su));
    background: hsla(var(--white-color-hsl), 0.12);
    background: color-mix(in srgb, var(--current-color) 16%, transparent);
    color: var(--current-color);
    font-size: calc(1.12 * var(--su));
    font-weight: 700;
  }
  .setup-adv-chevron {
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    color: hsla(var(--white-color-hsl), 0.56);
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
    gap: calc(0.75 * var(--su));
  }
  .setup-row-title-line :global(svg) {
    width: calc(1.45 * var(--su));
    height: calc(1.45 * var(--su));
  }
  .setup-row-title {
    font-size: calc(1.45 * var(--su));
    font-weight: 700;
    line-height: 1.25;
    color: hsl(var(--white-color-hsl));
  }
  :global(.text-teal) {
    color: var(--current-color);
  }
  .speed-pill {
    display: inline-flex;
    align-items: center;
    gap: calc(0.35 * var(--su));
    padding: calc(0.2 * var(--su)) calc(0.75 * var(--su));
    border-radius: calc(0.4 * var(--su));
    background: hsla(var(--white-color-hsl), 0.12);
    background: color-mix(in srgb, var(--current-color) 16%, transparent);
    border: 0;
    color: var(--current-color);
    font-size: calc(1.15 * var(--su));
    font-weight: 800;
    letter-spacing: 0.01em;
    white-space: nowrap;
  }
  .speed-pill :global(svg) {
    width: calc(1.25 * var(--su));
    height: calc(1.25 * var(--su));
  }
  .setup-row-desc {
    margin-top: calc(0.45 * var(--su));
    font-size: calc(1.25 * var(--su));
    line-height: 1.45;
    color: var(--dm-muted-text-color);
  }
  .setup-meta-ok {
    margin-top: calc(0.6 * var(--su));
    display: inline-flex;
    align-items: center;
    gap: calc(0.5 * var(--su));
    font-size: calc(1.2 * var(--su));
    font-weight: 600;
    color: var(--completed-color);
  }
  .setup-meta-ok :global(svg) {
    width: calc(1.35 * var(--su));
    height: calc(1.35 * var(--su));
  }
  .setup-code {
    padding: calc(0.1 * var(--su)) calc(0.45 * var(--su));
    border-radius: calc(0.35 * var(--su));
    background: hsla(var(--white-color-hsl), 0.08);
    color: hsla(var(--white-color-hsl), 0.9);
    font-size: calc(1.18 * var(--su));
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
    color: var(--dm-muted-text-color);
  }
  .setup-port-input {
    width: calc(7.4 * var(--su));
    --ui-input-height: calc(2.8 * var(--su));
    padding: 0 calc(0.75 * var(--su));
    font-size: calc(1.25 * var(--su));
    font-weight: 600;
  }
  .setup-text-input {
    width: calc(21 * var(--su));
    max-width: 100%;
    --ui-input-height: calc(3.3 * var(--su));
    padding: 0 calc(1 * var(--su));
    font-size: calc(1.25 * var(--su));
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

  .setup-status-box {
    margin: 0 calc(2.2 * var(--su)) calc(1.8 * var(--su));
    padding: calc(1.2 * var(--su)) calc(1.4 * var(--su));
    border-radius: calc(0.6 * var(--su));
    background: hsla(var(--white-color-hsl), 0.045);
    border: 0;
  }
  .setup-status-box.is-done {
    background: hsla(var(--completed-hsl), 0.12);
    color: var(--completed-color);
  }
  .setup-status-box.is-error {
    background: hsla(var(--danger-fill-hsl), 0.16);
    color: var(--danger-ink);
  }
  .status-line {
    display: flex;
    align-items: center;
    gap: calc(0.7 * var(--su));
    font-size: calc(1.28 * var(--su));
    font-weight: 700;
  }
  .status-line :global(svg) {
    width: calc(1.55 * var(--su));
    height: calc(1.55 * var(--su));
  }
  .status-pct {
    margin-left: auto;
    font-variant-numeric: tabular-nums;
    color: var(--current-color);
  }
  .progress-track {
    margin-top: calc(0.85 * var(--su));
    height: calc(0.6 * var(--su));
    border-radius: 999px;
    background: hsla(var(--white-color-hsl), 0.12);
    overflow: hidden;
  }
  .progress-fill {
    height: 100%;
    border-radius: 999px;
    background: var(--tertiary-color);
    transition: width 0.2s ease;
  }
  .status-share {
    margin-top: calc(0.85 * var(--su));
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: calc(0.7 * var(--su));
    font-size: calc(1.2 * var(--su));
    color: var(--dm-base-text-color);
  }

  .setup-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: calc(1.2 * var(--su));
    padding: calc(1.4 * var(--su)) calc(2.2 * var(--su)) calc(1.8 * var(--su));
    border-top: calc(0.1 * var(--su)) solid hsla(var(--white-color-hsl), 0.07);
  }
  .setup-hint {
    font-size: calc(1.2 * var(--su));
    color: var(--dm-muted-text-color);
  }
  .setup-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: calc(0.8 * var(--su));
  }
  :global(:root.phone:not(.tv)) :global(.setup-dialog) {
    max-height: calc(100vh - max(24px, var(--safe-area-top, 0px)) - max(16px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px))) !important;
    max-height: calc(100dvh - max(24px, var(--safe-area-top, 0px)) - max(16px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px))) !important;
    width: calc(100vw - 24px) !important;
  }
  :global(:root.phone:not(.tv)) .seg-opt,
  :global(:root.phone:not(.tv)) .setup-mini-btn,
  :global(:root.phone:not(.tv)) .setup-port-input,
  :global(:root.phone:not(.tv)) .setup-text-input,
  :global(:root.phone:not(.tv)) .setup-btn {
    min-height: var(--phone-touch-min, 36px);
  }
  .setup-btn {
    --ui-btn-height: calc(3.6 * var(--su));
    --ui-btn-px: calc(1.6 * var(--su));
    --ui-btn-radius: calc(0.5 * var(--su));
    --ui-btn-font-size: calc(1.3 * var(--su));
    --ui-btn-font-weight: 800;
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
    .setup-text-input {
      width: 100%;
    }
    .setup-foot {
      justify-content: flex-end;
    }
  }
</style>
