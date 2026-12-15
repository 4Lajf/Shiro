<script>
  import { ChevronDown, SlidersHorizontal } from 'lucide-svelte'
  import Helper from '@/modules/providers/helper.js'
  import { settings } from '@/modules/settings.js'
  import { setStyle } from '@/modules/themes.js'

  /** Whether the controls sit behind a collapsible toggle row (Bottombar sheet/drawer) or always expanded (Sidebar panel). */
  export let foldable = false
  /** Expanded state when `foldable` is true. */
  export let open = false
  /** Reflects whether the enclosing drawer/panel is currently open so AniList auth state stays fresh. */
  export let active = true

  /** @param {boolean} dub */
  function setAudio (dub) {
    if (!!$settings.preferDubs === dub) return
    $settings.preferDubs = dub
  }
  /** @param {'romaji' | 'english'} lang */
  function setTitleLang (lang) {
    if ($settings.titleLang === lang) return
    $settings.titleLang = lang
  }
  /** @param {'default-dark' | 'default-amoled'} theme */
  function setTheme (theme) {
    if ($settings.presetTheme === theme) return
    $settings.presetTheme = theme
    setStyle()
  }

  // AniList's own title setting decides the titles for a viewer signed in there (Settings hides its title card then too).
  // Only refresh when opening so the Titles row does not jump away mid-fade on close.
  let showTitleLang = !Helper.isAniAuth()
  $: if (active) showTitleLang = !Helper.isAniAuth()
  $: amoled = $settings.presetTheme === 'default-amoled'
  $: quickSummary = [
    $settings.preferDubs ? 'Dub' : 'Sub',
    ...(showTitleLang ? [$settings.titleLang === 'english' ? 'English' : 'Romaji'] : []),
    amoled ? 'AMOLED' : 'Dark'
  ].join(' · ')
</script>

{#if foldable}
  <section class='quick-box' aria-label='Quick settings'>
    <button
      type='button'
      class='quick-toggle'
      aria-expanded={open}
      on:click={() => { open = !open }}
    >
      <span class='quick-toggle-left'>
        <SlidersHorizontal size='18' class='quick-icon' />
        <span class='quick-toggle-title'>Quick settings</span>
      </span>
      <span class='quick-toggle-right'>
        {#if !open}
          <span class='quick-summary'>{quickSummary}</span>
        {/if}
        <ChevronDown size='16' class={open ? 'quick-chev open' : 'quick-chev'} />
      </span>
    </button>
    {#if open}
      <div class='quick-body'>
        <div class='quick-row'>
          <span class='quick-label'>Audio</span>
          <div class='quick-seg' role='radiogroup' aria-label='Audio'>
            <button type='button' role='radio' class='quick-seg-opt' class:active={!$settings.preferDubs} aria-checked={!$settings.preferDubs} on:click={() => setAudio(false)}>Sub</button>
            <button type='button' role='radio' class='quick-seg-opt' class:active={!!$settings.preferDubs} aria-checked={!!$settings.preferDubs} on:click={() => setAudio(true)}>Dub</button>
          </div>
        </div>
        {#if showTitleLang}
          <div class='quick-row'>
            <span class='quick-label'>Titles</span>
            <div class='quick-seg' role='radiogroup' aria-label='Title language'>
              <button type='button' role='radio' class='quick-seg-opt' class:active={$settings.titleLang !== 'english'} aria-checked={$settings.titleLang !== 'english'} on:click={() => setTitleLang('romaji')}>Romaji</button>
              <button type='button' role='radio' class='quick-seg-opt' class:active={$settings.titleLang === 'english'} aria-checked={$settings.titleLang === 'english'} on:click={() => setTitleLang('english')}>English</button>
            </div>
          </div>
        {/if}
        <div class='quick-row'>
          <span class='quick-label'>Theme</span>
          <div class='quick-seg' role='radiogroup' aria-label='Theme'>
            <button type='button' role='radio' class='quick-seg-opt' class:active={!amoled} aria-checked={!amoled} on:click={() => setTheme('default-dark')}>Dark</button>
            <button type='button' role='radio' class='quick-seg-opt' class:active={amoled} aria-checked={amoled} on:click={() => setTheme('default-amoled')}>AMOLED</button>
          </div>
        </div>
      </div>
    {/if}
  </section>
{:else}
  <div class='quick-body quick-panel-body'>
    <div class='quick-row'>
      <span class='quick-label'>Audio</span>
      <div class='quick-seg' role='radiogroup' aria-label='Audio'>
        <button type='button' role='radio' class='quick-seg-opt' class:active={!$settings.preferDubs} aria-checked={!$settings.preferDubs} on:click={() => setAudio(false)}>Sub</button>
        <button type='button' role='radio' class='quick-seg-opt' class:active={!!$settings.preferDubs} aria-checked={!!$settings.preferDubs} on:click={() => setAudio(true)}>Dub</button>
      </div>
    </div>
    {#if showTitleLang}
      <div class='quick-row'>
        <span class='quick-label'>Titles</span>
        <div class='quick-seg' role='radiogroup' aria-label='Title language'>
          <button type='button' role='radio' class='quick-seg-opt' class:active={$settings.titleLang !== 'english'} aria-checked={$settings.titleLang !== 'english'} on:click={() => setTitleLang('romaji')}>Romaji</button>
          <button type='button' role='radio' class='quick-seg-opt' class:active={$settings.titleLang === 'english'} aria-checked={$settings.titleLang === 'english'} on:click={() => setTitleLang('english')}>English</button>
        </div>
      </div>
    {/if}
    <div class='quick-row'>
      <span class='quick-label'>Theme</span>
      <div class='quick-seg' role='radiogroup' aria-label='Theme'>
        <button type='button' role='radio' class='quick-seg-opt' class:active={!amoled} aria-checked={!amoled} on:click={() => setTheme('default-dark')}>Dark</button>
        <button type='button' role='radio' class='quick-seg-opt' class:active={amoled} aria-checked={amoled} on:click={() => setTheme('default-amoled')}>AMOLED</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .quick-box {
    background: var(--dark-color);
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    overflow: hidden;
  }
  .quick-toggle {
    width: 100%;
    min-height: 4.4rem;
    padding: 0 1.2rem 0 1.4rem;
    border: 0;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.92);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    text-align: left;
    cursor: pointer;
    scale: 1 !important;
    transition: background-color 0.12s ease;
  }
  .quick-toggle:hover,
  .quick-toggle:focus-visible {
    background: var(--dark-color-light);
  }
  .quick-toggle:active {
    background: var(--phone-surface-2, var(--dark-color-very-light));
  }
  .quick-toggle-left {
    display: inline-flex;
    align-items: center;
    gap: 1rem;
    min-width: 0;
  }
  :global(.quick-icon) {
    color: hsla(var(--white-color-hsl), 0.65);
    flex-shrink: 0;
  }
  .quick-toggle-title {
    font-size: 1.4rem;
    font-weight: 600;
    color: hsla(var(--white-color-hsl), 0.92);
    white-space: nowrap;
  }
  .quick-toggle-right {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    min-width: 0;
  }
  .quick-summary {
    font-size: 1.2rem;
    color: hsla(var(--white-color-hsl), 0.5);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  :global(.quick-chev) {
    color: hsla(var(--white-color-hsl), 0.48);
    flex-shrink: 0;
    transition: transform 0.16s ease;
  }
  :global(.quick-chev.open) {
    transform: rotate(180deg);
  }
  .quick-body {
    padding: 0.2rem 0 0.6rem;
  }
  .quick-panel-body {
    padding: 0.4rem 0 0;
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
  }
  .quick-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.4rem;
    min-height: 4rem;
    padding: 0.4rem 1rem 0.4rem 1.4rem;
  }
  .quick-panel-body .quick-row {
    min-height: 3.4rem;
    padding: 0;
  }
  .quick-label {
    font-size: 1.35rem;
    font-weight: 600;
    color: hsla(var(--white-color-hsl), 0.88);
    white-space: nowrap;
  }
  .quick-seg {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    width: 15.6rem;
    flex-shrink: 0;
    gap: 2px;
    padding: 2px;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-light);
  }
  .quick-seg-opt {
    position: relative;
    width: 100%;
    height: 3.2rem;
    padding: 0 0.8rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.64);
    font-size: 1.25rem;
    font-weight: 600;
    text-align: center;
    white-space: nowrap;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .quick-seg-opt:hover,
  .quick-seg-opt:focus-visible {
    color: hsl(var(--white-color-hsl));
  }
  .quick-seg-opt:active {
    background: var(--phone-surface-2, var(--dark-color-very-light));
  }
  .quick-seg-opt.active {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .quick-seg-opt.active:active {
    background: var(--phone-press-filled, var(--gray-color-light));
  }

  /* Native Android TV: crisp sofa-readable sizes and solid-white inverted focus pills. */
  :global(:root.tv) .quick-label {
    font-size: 1.45rem;
  }
  :global(:root.tv) .quick-seg {
    width: 17.6rem;
    padding: 3px;
    gap: 3px;
  }
  :global(:root.tv) .quick-seg-opt {
    height: 3.8rem;
    font-size: 1.38rem;
    transition: transform var(--tv-in, 170ms) var(--tv-ease, ease), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .quick-seg-opt:focus,
  :global(:root.gamepad-nav) .quick-seg-opt:focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(1.03) !important;
  }

  /* Phone: preserve exact compact pixel geometry inside Bottombar's More sheet. */
  :global(:root.phone) .quick-toggle {
    min-height: 44px;
    padding: 0 12px 0 14px;
    gap: 10px;
  }
  :global(:root.phone) .quick-toggle-left {
    gap: 10px;
  }
  :global(:root.phone) .quick-toggle-title,
  :global(:root.phone) .quick-label {
    font-size: 14px;
  }
  :global(:root.phone) .quick-toggle-right {
    gap: 6px;
  }
  :global(:root.phone) .quick-summary {
    font-size: 12px;
  }
  :global(:root.phone) .quick-body {
    padding: 2px 0 6px;
  }
  :global(:root.phone) .quick-row {
    gap: 12px;
    min-height: 44px;
    padding: 4px 10px 4px 14px;
  }
  :global(:root.phone) .quick-seg {
    width: 152px;
  }
  :global(:root.phone) .quick-seg-opt {
    height: 36px;
    padding: 0 6px;
    font-size: 12px;
  }
  :global(:root.phone) .quick-seg-opt::after {
    content: '';
    position: absolute;
    top: -4px;
    right: 0;
    bottom: -4px;
    left: 0;
  }
</style>
