<script>
  import SceneShell from '../SceneShell.svelte'
  import { NOTE_HUES } from '@/modules/animeNotesCore.js'
  import { Check, Plus, Trash2, X, Play, SlidersHorizontal, Sparkles } from 'lucide-svelte'

  export let state = 'all'

  const STATES = [
    { id: 'all', label: 'Full canvas' },
    { id: 'tokens', label: 'Surfaces & tokens' },
    { id: 'buttons', label: 'Buttons & tabs' },
    { id: 'chips', label: 'Badges & notes' },
    { id: 'patterns', label: 'Banners & cards' }
  ]

  const SURFACES = [
    { token: '--dark-color', name: 'Canvas', note: 'Page background, recessed inputs, wells' },
    { token: '--dark-color-dim', name: 'Rail / dim', note: 'Sidebar & subtle structural chrome' },
    { token: '--dark-color-light', name: 'Card / sheet', note: 'Cards, modals, sheets, setting rows, banners' },
    { token: '--dark-color-very-light', name: 'Control', note: 'Quiet buttons, elevated controls, inactive chips' },
    { token: '--gray-color-light', name: 'Active / hover', note: 'Selected tab, active toggle, quiet button hover' }
  ]

  const SEMANTIC = [
    { token: '--current-color', name: 'Current', note: 'Watching / remote / active stream' },
    { token: '--completed-color', name: 'Completed', note: 'Completed / ready / connected / offline copy' },
    { token: '--planning-color', name: 'Planning', note: 'Plan to watch' },
    { token: '--paused-color', name: 'Paused', note: 'Paused show' },
    { token: '--dropped-color', name: 'Dropped', note: 'Dropped show' },
    { token: '--warning-color', name: 'Warning', note: 'Delays, ratings, local disk' },
    { token: '--notify-color', name: 'Notify', note: 'Notification accent' },
    { token: '--tertiary-color', name: 'Control accent', note: 'Checkboxes, toggle switches' },
    { token: '--accent-color', name: 'Brand accent', note: 'Small active icon accents only' }
  ]

  let activeTab = 'airing'
  let activeSeg = 'weekly'
  let selectedNote = NOTE_HUES[0]?.name || 'violet'
  let checkedBox = true
  let switchOn = true
  let lastAction = 'Click any control to verify live feedback'

  function noteAction (label) {
    lastAction = label
  }
</script>

<SceneShell
  title='Design canvas'
  hint='Shared visual tokens and outline-less controls documented in docs/design-canvas.md.'
  states={STATES}
  {state}
  onState={(id) => { state = id }}
>
  <div class='dc-wrap h-full overflow-y-auto'>
    <div class='dc-meta-bar'>
      <span class='dc-meta-spec'>Spec: <code>docs/design-canvas.md</code></span>
      <span class='dc-meta-status' aria-live='polite'>{lastAction}</span>
    </div>

    {#if state === 'all' || state === 'tokens'}
      <section class='dc-section'>
        <h3 class='dc-heading'>Surface hierarchy (Dark &amp; AMOLED token reactive)</h3>
        <div class='dc-swatch-grid'>
          {#each SURFACES as s (s.token)}
            <div class='dc-swatch-card'>
              <div class='dc-swatch-fill' style='background: var({s.token});'></div>
              <div class='dc-swatch-body'>
                <div class='dc-swatch-name'>{s.name}</div>
                <code class='dc-token'>{s.token}</code>
                <div class='dc-swatch-note'>{s.note}</div>
              </div>
            </div>
          {/each}
        </div>
      </section>

      <section class='dc-section'>
        <h3 class='dc-heading'>Semantic status &amp; control accents</h3>
        <div class='dc-sem-grid'>
          {#each SEMANTIC as item (item.token)}
            <div class='dc-sem-row'>
              <span class='dc-sem-dot' style='background: var({item.token});'></span>
              <div class='dc-sem-copy'>
                <div class='dc-sem-title'>{item.name} <code class='dc-token'>{item.token}</code></div>
                <div class='dc-swatch-note'>{item.note}</div>
              </div>
            </div>
          {/each}
        </div>
      </section>
    {/if}

    {#if state === 'all' || state === 'buttons'}
      <section class='dc-section'>
        <h3 class='dc-heading'>Buttons (outline-less, rounded-rectangle, zero default blue)</h3>
        <div class='dc-card'>
          <div class='dc-row'>
            <button type='button' class='dc-btn dc-btn-primary' on:click={() => noteAction('Primary CTA pressed')}>
              <Play size='1.5rem' fill='currentColor' />
              <span>Primary CTA</span>
            </button>
            <button type='button' class='dc-btn dc-btn-quiet' on:click={() => noteAction('Quiet secondary pressed')}>
              <SlidersHorizontal size='1.5rem' />
              <span>Secondary quiet</span>
            </button>
            <button type='button' class='dc-btn dc-btn-danger-quiet' on:click={() => noteAction('Quiet danger pressed')}>
              <Trash2 size='1.5rem' />
              <span>Remove</span>
            </button>
            <button type='button' class='dc-btn dc-btn-danger' on:click={() => noteAction('Confirm delete pressed')}>
              <span>Delete files</span>
            </button>
            <button type='button' class='dc-btn dc-btn-quiet dc-btn-icon' aria-label='Add item' on:click={() => noteAction('Square icon button pressed')}>
              <Plus size='1.6rem' />
            </button>
            <button type='button' class='dc-btn dc-btn-ghost dc-btn-icon' aria-label='Close overlay' on:click={() => noteAction('Ghost close button pressed')}>
              <X size='1.6rem' />
            </button>
          </div>
          <div class='dc-row'>
            <button type='button' class='dc-btn dc-btn-primary' disabled>Primary disabled</button>
            <button type='button' class='dc-btn dc-btn-quiet' disabled>Quiet disabled</button>
          </div>
        </div>
      </section>

      <section class='dc-section'>
        <h3 class='dc-heading'>Tabs, segmented controls &amp; form toggles (plain fills only, R6)</h3>
        <div class='dc-grid-2'>
          <div class='dc-card'>
            <div class='dc-sub'>Mode tabs</div>
            <div class='dc-row' role='tablist' aria-label='Schedule views'>
              <button type='button' role='tab' aria-selected={activeTab === 'airing'} class='dc-tab' class:active={activeTab === 'airing'} on:click={() => { activeTab = 'airing'; noteAction('Tab: Airing') }}>Airing</button>
              <button type='button' role='tab' aria-selected={activeTab === 'calendar'} class='dc-tab' class:active={activeTab === 'calendar'} on:click={() => { activeTab = 'calendar'; noteAction('Tab: My calendar') }}>My calendar</button>
              <button type='button' role='tab' aria-selected={activeTab === 'episodes'} class='dc-tab' class:active={activeTab === 'episodes'} on:click={() => { activeTab = 'episodes'; noteAction('Tab: Episodes') }}>Episodes</button>
            </div>
          </div>

          <div class='dc-card'>
            <div class='dc-sub'>Segmented control</div>
            <div class='dc-seg' role='radiogroup' aria-label='Repeat frequency'>
              <button type='button' role='radio' aria-checked={activeSeg === 'weekly'} class='dc-seg-btn' class:active={activeSeg === 'weekly'} on:click={() => { activeSeg = 'weekly'; noteAction('Segment: Weekly') }}>Weekly</button>
              <button type='button' role='radio' aria-checked={activeSeg === 'once'} class='dc-seg-btn' class:active={activeSeg === 'once'} on:click={() => { activeSeg = 'once'; noteAction('Segment: Once') }}>Once</button>
              <button type='button' role='radio' aria-checked={activeSeg === 'anytime'} class='dc-seg-btn' class:active={activeSeg === 'anytime'} on:click={() => { activeSeg = 'anytime'; noteAction('Segment: Anytime') }}>Anytime</button>
            </div>
          </div>

          <div class='dc-card'>
            <div class='dc-sub'>Checkbox &amp; switch (uses --tertiary-color)</div>
            <div class='dc-row'>
              <div class='custom-checkbox'>
                <input type='checkbox' id='dc-check-sample' bind:checked={checkedBox} on:change={() => noteAction(`Checkbox: ${checkedBox ? 'checked' : 'unchecked'}`)} />
                <label for='dc-check-sample'>Burn in subtitles</label>
              </div>
              <div class='custom-switch'>
                <input type='checkbox' id='dc-switch-sample' bind:checked={switchOn} on:change={() => noteAction(`Switch: ${switchOn ? 'on' : 'off'}`)} />
                <label for='dc-switch-sample'>{switchOn ? 'On' : 'Off'}</label>
              </div>
            </div>
          </div>

          <div class='dc-card'>
            <div class='dc-sub'>Text input (recessed --dark-color fill)</div>
            <input type='text' class='dc-input' placeholder='Filter shows or notes…' on:input={(e) => noteAction(`Typed: ${e.currentTarget.value || '(empty)'}`)} />
          </div>
        </div>
      </section>
    {/if}

    {#if state === 'all' || state === 'chips'}
      <section class='dc-section'>
        <h3 class='dc-heading'>Anime note palette (live NOTE_HUES, borderless tinted fills)</h3>
        <div class='dc-card'>
          <div class='dc-row'>
            {#each NOTE_HUES as hue (hue.name)}
              <button
                type='button'
                class='dc-note-chip'
                class:on={selectedNote === hue.name}
                style='--note-hue: {hue.hex};'
                on:click={() => { selectedNote = hue.name; noteAction(`Selected note hue: ${hue.name} (${hue.hex})`) }}
              >
                <span>{hue.name}</span>
                <code class='dc-note-hex'>{hue.hex}</code>
              </button>
            {/each}
          </div>
          <div class='dc-sub'>Static inline status chips (borderless, var(--base-border-radius))</div>
          <div class='dc-row'>
            <span class='dc-chip' style='--chip-hue: var(--current-color);'>Watched</span>
            <span class='dc-chip' style='--chip-hue: var(--completed-color);'><Check size='1.2rem' /> Offline copy</span>
            <span class='dc-chip' style='--chip-hue: var(--warning-color);'>Delayed · in 2h</span>
            <span class='dc-chip' style='--chip-hue: var(--notify-color);'><Sparkles size='1.2rem' /> New episode</span>
            <span class='dc-chip dc-chip-neutral'>Ep 12</span>
          </div>
        </div>
      </section>
    {/if}

    {#if state === 'all' || state === 'patterns'}
      <section class='dc-section'>
        <h3 class='dc-heading'>Canonical card, banner &amp; modal footer layout</h3>
        <div class='dc-grid-2'>
          <div class='dc-banner'>
            <div class='dc-banner-copy'>
              <div class='dc-banner-title'>Shiru PC companion banner</div>
              <div class='dc-swatch-note'>Uses --dark-color-light surface, white primary CTA, and dark quiet square icon button.</div>
            </div>
            <div class='dc-row'>
              <button type='button' class='dc-btn dc-btn-primary dc-btn-sm' on:click={() => noteAction('Banner primary pressed')}>Continue here</button>
              <button type='button' class='dc-btn dc-btn-quiet dc-btn-icon dc-btn-sm' aria-label='Dismiss banner' on:click={() => noteAction('Banner dismissed')}>
                <X size='1.4rem' />
              </button>
            </div>
          </div>

          <div class='dc-dialog'>
            <div class='dc-dialog-head'>
              <div class='dc-banner-title'>Modal footer hierarchy</div>
              <button type='button' class='dc-btn dc-btn-ghost dc-btn-icon dc-btn-sm' aria-label='Close preview modal' on:click={() => noteAction('Modal close pressed')}>
                <X size='1.5rem' />
              </button>
            </div>
            <div class='dc-swatch-note'>Quiet destructive left (optional), quiet cancel + solid white primary right. No borders on any button.</div>
            <div class='dc-dialog-foot'>
              <button type='button' class='dc-btn dc-btn-danger-quiet dc-btn-sm mr-auto' on:click={() => noteAction('Modal remove pressed')}>Remove</button>
              <button type='button' class='dc-btn dc-btn-quiet dc-btn-sm' on:click={() => noteAction('Modal cancel pressed')}>Cancel</button>
              <button type='button' class='dc-btn dc-btn-primary dc-btn-sm' on:click={() => noteAction('Modal save pressed')}>Save</button>
            </div>
          </div>
        </div>
      </section>
    {/if}
  </div>
</SceneShell>

<style>
  .dc-wrap {
    padding: 1.8rem 2.2rem 3.2rem;
    max-width: 108rem;
  }
  .dc-meta-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.85rem 1.2rem;
    margin-bottom: 2rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-light);
    font-size: 1.25rem;
    color: hsla(var(--white-color-hsl), 0.72);
  }
  .dc-meta-spec code {
    color: hsl(var(--white-color-hsl));
  }
  .dc-meta-status {
    color: hsla(var(--white-color-hsl), 0.88);
    font-weight: 600;
  }
  .dc-section + .dc-section {
    margin-top: 2.4rem;
  }
  .dc-heading {
    margin: 0 0 1.1rem;
    font-size: 1.55rem;
    font-weight: 700;
    color: hsl(var(--white-color-hsl));
  }
  .dc-sub {
    font-size: 1.2rem;
    font-weight: 600;
    color: hsla(var(--white-color-hsl), 0.62);
  }
  .dc-card {
    display: flex;
    flex-direction: column;
    gap: 1.1rem;
    padding: 1.4rem 1.6rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-light);
  }
  .dc-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.8rem;
  }
  .dc-grid-2 {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(30rem, 1fr));
    gap: 1.2rem;
  }

  .dc-swatch-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(18rem, 1fr));
    gap: 1rem;
  }
  .dc-swatch-card {
    display: flex;
    flex-direction: column;
    overflow: hidden;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-light);
  }
  .dc-swatch-fill {
    height: 5.2rem;
    border-bottom: 1px solid hsla(var(--white-color-hsl), 0.06);
  }
  .dc-swatch-body {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    padding: 0.9rem 1rem;
  }
  .dc-swatch-name {
    font-size: 1.3rem;
    font-weight: 700;
    color: hsl(var(--white-color-hsl));
  }
  .dc-token {
    font-size: 1.15rem;
    color: hsla(var(--white-color-hsl), 0.78);
  }
  .dc-swatch-note {
    font-size: 1.2rem;
    line-height: 1.4;
    color: hsla(var(--white-color-hsl), 0.58);
  }

  .dc-sem-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(26rem, 1fr));
    gap: 0.85rem;
  }
  .dc-sem-row {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 0.85rem 1.1rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-light);
  }
  .dc-sem-dot {
    width: 1.4rem;
    height: 1.4rem;
    border-radius: var(--base-border-radius, 0.4rem);
    flex-shrink: 0;
  }
  .dc-sem-copy {
    min-width: 0;
  }
  .dc-sem-title {
    font-size: 1.3rem;
    font-weight: 600;
    color: hsl(var(--white-color-hsl));
  }

  /* Outline-less buttons */
  .dc-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.55rem;
    height: 3.6rem;
    padding: 0 1.5rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    font: inherit;
    font-size: 1.35rem;
    font-weight: 600;
    line-height: 1;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background-color 0.14s ease, color 0.14s ease, opacity 0.14s ease;
  }
  .dc-btn-sm {
    height: 3.2rem;
    padding: 0 1.2rem;
    font-size: 1.28rem;
  }
  .dc-btn-icon {
    width: 3.6rem;
    padding: 0;
  }
  .dc-btn-icon.dc-btn-sm {
    width: 3.2rem;
  }
  .dc-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .dc-btn-primary {
    background: hsl(var(--white-color-hsl));
    color: hsl(var(--dark-color-hsl));
  }
  .dc-btn-primary:not(:disabled):hover,
  .dc-btn-primary:not(:disabled):focus-visible {
    background: hsla(var(--white-color-hsl), 0.86);
  }
  .dc-btn-quiet {
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.9);
  }
  .dc-btn-quiet:not(:disabled):hover,
  .dc-btn-quiet:not(:disabled):focus-visible {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .dc-btn-ghost {
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.72);
  }
  .dc-btn-ghost:not(:disabled):hover,
  .dc-btn-ghost:not(:disabled):focus-visible {
    background: hsla(var(--white-color-hsl), 0.08);
    color: hsl(var(--white-color-hsl));
  }
  .dc-btn-danger-quiet {
    background: hsla(var(--danger-fill-hsl), 0.16);
    color: var(--danger-ink);
  }
  .dc-btn-danger-quiet:not(:disabled):hover,
  .dc-btn-danger-quiet:not(:disabled):focus-visible {
    background: hsla(var(--danger-fill-hsl), 0.28);
  }
  .dc-btn-danger {
    background: var(--danger-fill);
    color: hsl(var(--white-color-hsl));
  }
  .dc-btn-danger:not(:disabled):hover,
  .dc-btn-danger:not(:disabled):focus-visible {
    background: var(--danger-fill-hover);
  }

  .dc-tab {
    height: 3.2rem;
    padding: 0 1.2rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.72);
    font: inherit;
    font-size: 1.3rem;
    font-weight: 600;
    cursor: pointer;
    scale: 1 !important;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .dc-tab:hover,
  .dc-tab.active {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }

  .dc-seg {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.3rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color);
    width: fit-content;
  }
  .dc-seg-btn {
    height: 3rem;
    padding: 0 1.2rem;
    border: 0;
    border-radius: calc(var(--base-border-radius, 0.4rem) - 0.05rem);
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.66);
    font: inherit;
    font-size: 1.28rem;
    font-weight: 600;
    cursor: pointer;
    scale: 1 !important;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .dc-seg-btn:hover {
    background: hsla(var(--white-color-hsl), 0.06);
    color: hsl(var(--white-color-hsl));
  }
  .dc-seg-btn.active {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }

  .dc-input {
    width: 100%;
    height: 3.8rem;
    padding: 0 1.2rem;
    border: 1px solid hsla(var(--white-color-hsl), 0.1);
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color);
    color: hsl(var(--white-color-hsl));
    font: inherit;
    font-size: 1.35rem;
    outline: none;
    transition: border-color 0.14s ease;
  }
  .dc-input:focus {
    border-color: hsla(var(--white-color-hsl), 0.28);
  }

  /* Borderless note chips (matching CalendarNoteFilters / LibraryPage / WatchPlanModal) */
  .dc-note-chip {
    display: inline-flex;
    align-items: center;
    gap: 0.55rem;
    height: 3.2rem;
    padding: 0 1.1rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsla(var(--white-color-hsl), 0.12);
    color: hsla(var(--white-color-hsl), 0.9);
    font: inherit;
    font-size: 1.28rem;
    font-weight: 600;
    cursor: pointer;
    scale: 1 !important;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .dc-note-hex {
    font-size: 1.1rem;
    opacity: 0.72;
  }
  @supports (color: color-mix(in srgb, red, blue)) {
    .dc-note-chip {
      background: color-mix(in srgb, var(--note-hue) 16%, transparent);
      color: color-mix(in srgb, var(--note-hue) 55%, hsl(var(--white-color-hsl)));
    }
    .dc-note-chip:hover {
      background: color-mix(in srgb, var(--note-hue) 26%, transparent);
    }
    .dc-note-chip.on {
      background: color-mix(in srgb, var(--note-hue) 38%, transparent);
      color: hsl(var(--white-color-hsl));
    }
  }

  .dc-chip {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    padding: 0.3rem 0.65rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsla(var(--white-color-hsl), 0.14);
    background: color-mix(in srgb, var(--chip-hue, hsl(var(--white-color-hsl))) 20%, transparent);
    color: var(--chip-hue, hsl(var(--white-color-hsl)));
    color: color-mix(in srgb, var(--chip-hue, hsl(var(--white-color-hsl))) 55%, hsl(var(--white-color-hsl)));
    font-size: 1.15rem;
    font-weight: 700;
    line-height: 1;
  }
  .dc-chip-neutral {
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.85);
  }

  .dc-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 1rem;
    padding: 1.2rem 1.4rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-light);
    border: 1px solid hsla(var(--white-color-hsl), 0.08);
  }
  .dc-banner-copy {
    flex: 1 1 18rem;
    min-width: 0;
  }
  .dc-banner-title {
    font-size: 1.4rem;
    font-weight: 700;
    color: hsl(var(--white-color-hsl));
    margin-bottom: 0.25rem;
  }

  .dc-dialog {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    padding: 1.4rem 1.6rem;
    border-radius: 0.75rem;
    background: var(--dark-color-light);
    border: 1px solid hsla(var(--white-color-hsl), 0.09);
  }
  .dc-dialog-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
  }
  .dc-dialog-foot {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    padding-top: 1rem;
    border-top: 1px solid hsla(var(--white-color-hsl), 0.07);
  }
  .mr-auto {
    margin-right: auto;
  }
</style>
