<script>
  /**
   * First-time setup modal for extensions that declare a `setup` block in their manifest
   * (e.g. Release Matcher). Matches FirstLaunchSetupModal's visual language:
   * - Highlights the optional local search index (~10s -> ~0.5s) with live download & indexing progress.
   * - Supports safe Tailscale exposure (127.0.0.1 + Tailscale 100.x.y.z) or LAN exposure.
   * - Renders the extension's basic setup questions dynamically from its manifest.
   */
  import { onDestroy } from 'svelte'
  import { scrimFade, modalPop, smoothSlide as slide } from '@/modules/motion.js'
  import { Zap, Shield, Copy, Check, RefreshCw, TriangleAlert, CircleCheck, FileQuestion, ChevronDown, ChevronUp } from 'lucide-svelte'
  import { settings } from '@/modules/settings.js'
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

  $: req = $extensionSetupRequest
  $: extension = req?.extension || null
  $: spec = getExtensionSetupSpec(extension)
  $: hasLocalIndex = !!spec?.localIndex && !!LOCAL_INDEX.supported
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
    for (const field of setupSpec.fields) {
      if (field.key in stored && stored[field.key] !== undefined && stored[field.key] !== null) {
        nextFields[field.key] = stored[field.key]
      } else if ('default' in field) {
        nextFields[field.key] = field.default
      } else {
        nextFields[field.key] = field.type === 'toggle' ? false : ''
      }
    }
    fieldValues = nextFields

    if (setupSpec.localIndex && LOCAL_INDEX.supported) {
      try {
        const [st, net] = await Promise.all([
          LOCAL_INDEX.getStatus().catch(() => null),
          LOCAL_INDEX.detectNetwork().catch(() => null)
        ])
        if (st && typeof st === 'object') localIndexStatus.set(st)
        if (net && typeof net === 'object') network = net
        const cfg = st?.config || {}
        // Default ON for first-time setup; preserve user's existing choice when re-opening manually.
        enableLocalIndex = req?.manual ? (cfg.enabled === true || st?.running === true) : true
        exposeMode = cfg.exposeMode || 'local'
        port = normalizeLocalIndexPort(cfg.port, setupSpec.localIndex.defaultPort)
        showAdvanced = !!(req?.manual && (exposeMode !== 'local' || port !== setupSpec.localIndex.defaultPort))
      } catch {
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

  function portal (node) {
    document.body.appendChild(node)
    return { destroy () { node.parentNode?.removeChild(node) } }
  }

  function onKey (/** @type {KeyboardEvent} */ e) {
    if (req && e.key === 'Escape') {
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
  <div class='setup-layer' use:portal>
    <button
      type='button'
      class='setup-scrim'
      tabindex='-1'
      aria-label='Close setup'
      in:scrimFade|global={{ duration: 180 }}
      out:scrimFade|global={{ duration: 140 }}
      on:click={() => (busy && isImporting ? runInBackground() : !busy && submit('skip'))}
    ></button>

    <div
      class='setup-dialog'
      role='dialog'
      aria-modal='true'
      aria-label={spec.title}
      in:modalPop|global={{ duration: 200 }}
      out:modalPop|global={{ duration: 150, out: true }}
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
                  <span>Already downloaded on this PC ({status.seedEpisodes.toLocaleString()} episodes indexed)</span>
                </div>
              {/if}
            </div>
            <div class='setup-seg' role='radiogroup' aria-label='Download search index'>
              <button
                type='button'
                role='radio'
                aria-checked={!enableLocalIndex}
                class='seg-opt'
                class:active={!enableLocalIndex}
                disabled={busy}
                on:click={() => { enableLocalIndex = false }}
              >Off</button>
              <button
                type='button'
                role='radio'
                aria-checked={enableLocalIndex}
                class='seg-opt'
                class:active={enableLocalIndex}
                disabled={busy}
                on:click={() => { enableLocalIndex = true }}
              >On</button>
            </div>
          </div>

          {#if enableLocalIndex}
            <div class='setup-adv-wrap'>
              <button
                type='button'
                class='setup-adv-toggle'
                aria-expanded={showAdvanced}
                on:click={() => { showAdvanced = !showAdvanced }}
              >
                <span>Advanced options</span>
                {#if !showAdvanced && (exposeMode !== 'local' || safePort !== spec.localIndex.defaultPort)}
                  <span class='setup-adv-summary'>
                    {exposeMode === 'tailscale' ? 'Tailscale' : exposeMode === 'lan' ? 'LAN' : 'This PC'} · :{safePort}
                  </span>
                {:else if !showAdvanced}
                  <span class='setup-adv-hint'>Tailscale, LAN, port</span>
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
                <div class='setup-row setup-row-sub' transition:slide={{ duration: 180 }}>
                  <div class='setup-row-text'>
                    <div class='setup-row-title-line'>
                      <Shield size='1.45rem' class='text-teal' />
                      <span class='setup-row-title'>Network access &amp; Tailscale</span>
                    </div>
                    <div class='setup-row-desc'>
                      {#if exposeMode === 'local'}
                        Only this PC can reach the local index (<code class='setup-code'>http://127.0.0.1:{safePort}</code>).
                      {:else if exposeMode === 'tailscale'}
                        {#if tailscaleIp}
                          Reachable on this PC and your Tailscale network at <code class='setup-code'>{previewTailscaleUrl}</code>, never exposed on public Wi-Fi.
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
                          class='setup-port-input'
                          disabled={busy}
                          bind:value={port}
                        />
                      </label>
                      {#if exposeMode === 'tailscale' && previewTailscaleUrl}
                        <button type='button' class='setup-mini-btn' on:click={() => copyUrl(previewTailscaleUrl)}>
                          {#if copiedUrl === previewTailscaleUrl}
                            <Check size='1.25rem' />
                            <span>Copied</span>
                          {:else}
                            <Copy size='1.25rem' />
                            <span>Copy Tailscale URL</span>
                          {/if}
                        </button>
                      {:else if exposeMode === 'tailscale' && !tailscaleIp}
                        <button type='button' class='setup-mini-btn' on:click={refreshNetwork}>
                          <RefreshCw size='1.25rem' />
                          <span>Re-check Tailscale</span>
                        </button>
                      {/if}
                    </div>
                  </div>
                  <div class='setup-seg' role='radiogroup' aria-label='Network exposure'>
                    <button
                      type='button'
                      role='radio'
                      aria-checked={exposeMode === 'local'}
                      class='seg-opt'
                      class:active={exposeMode === 'local'}
                      disabled={busy}
                      on:click={() => { exposeMode = 'local' }}
                    >This PC</button>
                    <button
                      type='button'
                      role='radio'
                      aria-checked={exposeMode === 'tailscale'}
                      class='seg-opt'
                      class:active={exposeMode === 'tailscale'}
                      disabled={busy}
                      on:click={() => { exposeMode = 'tailscale' }}
                    >Tailscale</button>
                    <button
                      type='button'
                      role='radio'
                      aria-checked={exposeMode === 'lan'}
                      class='seg-opt'
                      class:active={exposeMode === 'lan'}
                      disabled={busy}
                      on:click={() => { exposeMode = 'lan' }}
                    >LAN</button>
                  </div>
                </div>
              {/if}
            </div>
          {/if}
        {/if}

        {#each spec.fields as field (field.key)}
          <div class='setup-row'>
            <div class='setup-row-text'>
              <div class='setup-row-title'>{field.label}</div>
              {#if field.description}
                <div class='setup-row-desc'>{field.description}</div>
              {/if}
            </div>
            {#if field.type === 'toggle'}
              <div class='setup-seg' role='radiogroup' aria-label={field.label}>
                <button
                  type='button'
                  role='radio'
                  aria-checked={!fieldValues[field.key]}
                  class='seg-opt'
                  class:active={!fieldValues[field.key]}
                  disabled={busy}
                  on:click={() => setField(field.key, false)}
                >Off</button>
                <button
                  type='button'
                  role='radio'
                  aria-checked={!!fieldValues[field.key]}
                  class='seg-opt'
                  class:active={!!fieldValues[field.key]}
                  disabled={busy}
                  on:click={() => setField(field.key, true)}
                >On</button>
              </div>
            {:else if field.type === 'text'}
              <input
                type={field.secret ? 'password' : 'text'}
                class='setup-text-input'
                placeholder={field.placeholder || ''}
                disabled={busy}
                value={fieldValues[field.key] ?? ''}
                on:input={(e) => setField(field.key, e.target.value)}
              />
            {/if}
          </div>
        {/each}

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
                  <button type='button' class='setup-mini-btn' on:click={() => copyUrl(status.tailscaleUrl)}>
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
              class='setup-btn setup-btn-primary'
              on:click={runInBackground}
            >Run in background</button>
          {:else if doneMessage}
            <button
              type='button'
              class='setup-btn setup-btn-primary'
              on:click={closeExtensionSetup}
            >Done</button>
          {:else}
            <button
              type='button'
              class='setup-btn setup-btn-ghost'
              disabled={busy}
              on:click={() => submit('skip')}
            >Skip</button>
            <button
              type='button'
              class='setup-btn setup-btn-primary'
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
                Save &amp; continue
              {/if}
            </button>
          {/if}
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .setup-layer {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 100002;
    display: flex;
    align-items: center;
    justify-content: center;
    --su: 1rem;
  }
  /* Match FirstLaunchSetupModal desktop scale floor so non-fullscreen desktop windows keep full size. */
  @media (hover: hover), (pointer: fine) {
    :global(:root:not(.tv):not(.phone)) .setup-layer {
      --su: max(1rem, calc(9.92px * var(--ui-scale, 1)));
    }
  }
  .setup-scrim {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    border: 0;
    padding: 0;
    background: rgba(0, 0, 0, 0.68);
  }
  .setup-dialog {
    position: relative;
    width: min(calc(58 * var(--su)), calc(100vw - calc(3.6 * var(--su))));
    max-height: calc(100vh - calc(5 * var(--su)));
    overflow-y: auto;
    background: var(--dark-color-light, #202327);
    border: calc(0.1 * var(--su)) solid rgba(255, 255, 255, 0.1);
    border-radius: calc(0.9 * var(--su));
    box-shadow: 0 calc(1.6 * var(--su)) calc(4.4 * var(--su)) rgba(0, 0, 0, 0.65);
  }

  .setup-head {
    display: flex;
    align-items: center;
    gap: calc(1.4 * var(--su));
    padding: calc(2 * var(--su)) calc(2.2 * var(--su)) calc(1.8 * var(--su));
    background: var(--dark-color, #17191c);
    border-bottom: calc(0.1 * var(--su)) solid rgba(255, 255, 255, 0.07);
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
    background: rgba(255, 255, 255, 0.06);
    color: #a7a8ac;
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
    color: #fff;
  }
  .setup-sub {
    margin: calc(0.35 * var(--su)) 0 0;
    font-size: calc(1.3 * var(--su));
    line-height: 1.35;
    color: #a7a8ac;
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
    border-top: calc(0.1 * var(--su)) solid rgba(255, 255, 255, 0.07);
  }
  .setup-row-hero {
    background: rgba(27, 208, 214, 0.045);
  }
  .setup-row-sub {
    background: rgba(255, 255, 255, 0.02);
    border-top: calc(0.1 * var(--su)) solid rgba(255, 255, 255, 0.06);
  }
  .setup-adv-wrap {
    border-top: calc(0.1 * var(--su)) solid rgba(255, 255, 255, 0.07);
    border-bottom: calc(0.1 * var(--su)) solid rgba(255, 255, 255, 0.07);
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
    background: rgba(255, 255, 255, 0.015);
    color: #c8c9ce;
    font-size: calc(1.25 * var(--su));
    font-weight: 700;
    text-align: left;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background 0.15s ease, color 0.15s ease;
  }
  .setup-adv-toggle:hover {
    background: rgba(255, 255, 255, 0.05);
    color: #fff;
  }
  .setup-adv-hint {
    font-size: calc(1.18 * var(--su));
    font-weight: 500;
    color: #7d7f86;
  }
  .setup-adv-summary {
    padding: calc(0.15 * var(--su)) calc(0.6 * var(--su));
    border-radius: calc(0.4 * var(--su));
    background: rgba(27, 208, 214, 0.14);
    color: #5eead4;
    font-size: calc(1.12 * var(--su));
    font-weight: 700;
  }
  .setup-adv-chevron {
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    color: #8f9198;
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
    color: #fff;
  }
  :global(.text-teal) {
    color: #5eead4;
  }
  .speed-pill {
    display: inline-flex;
    align-items: center;
    gap: calc(0.35 * var(--su));
    padding: calc(0.2 * var(--su)) calc(0.75 * var(--su));
    border-radius: calc(0.4 * var(--su));
    background: rgba(27, 208, 214, 0.16);
    border: 0;
    color: #5eead4;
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
    color: #a7a8ac;
  }
  .setup-meta-ok {
    margin-top: calc(0.6 * var(--su));
    display: inline-flex;
    align-items: center;
    gap: calc(0.5 * var(--su));
    font-size: calc(1.2 * var(--su));
    font-weight: 600;
    color: #5eead4;
  }
  .setup-meta-ok :global(svg) {
    width: calc(1.35 * var(--su));
    height: calc(1.35 * var(--su));
  }
  .setup-code {
    padding: calc(0.1 * var(--su)) calc(0.45 * var(--su));
    border-radius: calc(0.35 * var(--su));
    background: rgba(255, 255, 255, 0.08);
    color: #e5e7eb;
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
    color: #a7a8ac;
  }
  .setup-port-input {
    width: calc(7.4 * var(--su));
    height: calc(2.8 * var(--su));
    padding: 0 calc(0.75 * var(--su));
    border: calc(0.1 * var(--su)) solid rgba(255, 255, 255, 0.12);
    border-radius: calc(0.45 * var(--su));
    background: var(--dark-color, #17191c);
    color: #fff;
    font-size: calc(1.25 * var(--su));
    font-weight: 600;
  }
  .setup-text-input {
    width: calc(21 * var(--su));
    max-width: 100%;
    height: calc(3.3 * var(--su));
    padding: 0 calc(1 * var(--su));
    border: calc(0.1 * var(--su)) solid rgba(255, 255, 255, 0.12);
    border-radius: calc(0.5 * var(--su));
    background: var(--dark-color, #17191c);
    color: #fff;
    font-size: calc(1.25 * var(--su));
  }
  .setup-mini-btn {
    display: inline-flex;
    align-items: center;
    gap: calc(0.45 * var(--su));
    height: calc(2.8 * var(--su));
    padding: 0 calc(0.9 * var(--su));
    border: 0;
    border-radius: calc(0.4 * var(--su));
    background: rgba(255, 255, 255, 0.07);
    color: #e5e7eb;
    font-size: calc(1.18 * var(--su));
    font-weight: 700;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
  }
  .setup-mini-btn :global(svg) {
    width: calc(1.25 * var(--su));
    height: calc(1.25 * var(--su));
  }
  .setup-mini-btn:hover {
    background: rgba(255, 255, 255, 0.13);
    color: #fff;
  }

  .setup-seg {
    flex: none;
    display: inline-flex;
    align-items: center;
    padding: calc(0.25 * var(--su));
    gap: calc(0.25 * var(--su));
    border-radius: calc(0.5 * var(--su));
    background: var(--dark-color, #17191c);
    border: 0;
  }
  .seg-opt {
    min-width: calc(4.8 * var(--su));
    height: calc(2.9 * var(--su));
    padding: 0 calc(0.95 * var(--su));
    border: 0;
    border-radius: calc(0.4 * var(--su));
    background: transparent;
    color: #a7a8ac;
    font-size: calc(1.22 * var(--su));
    font-weight: 700;
    line-height: 1;
    cursor: pointer;
    white-space: nowrap;
    scale: 1 !important;
    transform: none !important;
    transition: background 0.15s ease, color 0.15s ease;
  }
  .seg-opt:hover:not(:disabled) {
    color: #fff;
  }
  .seg-opt.active {
    background: rgba(255, 255, 255, 0.16);
    color: #fff;
  }

  .setup-status-box {
    margin: 0 calc(2.2 * var(--su)) calc(1.8 * var(--su));
    padding: calc(1.2 * var(--su)) calc(1.4 * var(--su));
    border-radius: calc(0.6 * var(--su));
    background: rgba(255, 255, 255, 0.045);
    border: calc(0.1 * var(--su)) solid rgba(255, 255, 255, 0.09);
  }
  .setup-status-box.is-done {
    background: rgba(27, 208, 214, 0.09);
    border-color: rgba(27, 208, 214, 0.28);
    color: #5eead4;
  }
  .setup-status-box.is-error {
    background: rgba(239, 68, 68, 0.1);
    border-color: rgba(239, 68, 68, 0.35);
    color: #fca5a5;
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
    color: #5eead4;
  }
  .progress-track {
    margin-top: calc(0.85 * var(--su));
    height: calc(0.6 * var(--su));
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.1);
    overflow: hidden;
  }
  .progress-fill {
    height: 100%;
    border-radius: 999px;
    background: #1bd0d6;
    transition: width 0.2s ease;
  }
  .status-share {
    margin-top: calc(0.85 * var(--su));
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: calc(0.7 * var(--su));
    font-size: calc(1.2 * var(--su));
    color: #d5d6da;
  }

  .setup-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: calc(1.2 * var(--su));
    padding: calc(1.4 * var(--su)) calc(2.2 * var(--su)) calc(1.8 * var(--su));
    border-top: calc(0.1 * var(--su)) solid rgba(255, 255, 255, 0.07);
  }
  .setup-hint {
    font-size: calc(1.2 * var(--su));
    color: #a7a8ac;
  }
  .setup-actions {
    display: flex;
    align-items: center;
    gap: calc(0.8 * var(--su));
  }
  .setup-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: calc(3.6 * var(--su));
    padding: 0 calc(1.6 * var(--su));
    border: 0;
    border-radius: calc(0.5 * var(--su));
    font-size: calc(1.3 * var(--su));
    font-weight: 800;
    line-height: 1;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background 0.15s ease, color 0.15s ease;
  }
  .setup-btn:disabled,
  .seg-opt:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .setup-btn-ghost {
    background: transparent;
    color: #a7a8ac;
  }
  .setup-btn-ghost:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.07);
    color: #fff;
  }
  .setup-btn-primary {
    background: #fff;
    color: #17191c;
  }
  .setup-btn-primary:hover:not(:disabled) {
    background: #e6e7ea;
  }
  /* Native Android TV Tier 2 focus treatments for ExtensionSetupModal controls (overrides transform: none !important). */
  :global(:root.tv) .setup-btn,
  :global(:root.tv) .setup-mini-btn,
  :global(:root.tv) .seg-opt {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), opacity 140ms ease, background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .setup-btn-primary {
    background: var(--tv-primary-rest-bg, rgba(255, 255, 255, 0.22)) !important;
    color: #ffffff !important;
    border: 1px solid var(--tv-primary-rest-border, rgba(255, 255, 255, 0.14)) !important;
    opacity: 1 !important;
  }
  :global(:root.tv) .setup-btn-primary:not(:disabled):focus {
    outline: none !important;
    opacity: 1 !important;
    background: #ffffff !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-cta, 1.07)) !important;
  }
  :global(:root.tv) .setup-btn-ghost:not(:disabled):focus {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.05)) !important;
  }
  :global(:root.tv) .setup-mini-btn:not(:disabled):focus,
  :global(:root.tv) .seg-opt:not(:disabled):focus {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.04)) !important;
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
