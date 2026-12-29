<script>
  import SceneShell from '../SceneShell.svelte'
  import Spinner from '@/components/Spinner.svelte'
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
    { token: '--surface-canvas', alias: '--dark-color', name: 'Canvas', note: 'Page background, recessed inputs, wells' },
    { token: '--surface-rail', alias: '--dark-color-dim', name: 'Rail / dim', note: 'Sidebar & subtle structural chrome' },
    { token: '--surface-card', alias: '--dark-color-light', name: 'Card / sheet', note: 'Cards, modals, sheets, setting rows, banners' },
    { token: '--surface-control', alias: '--dark-color-very-light', name: 'Control', note: 'Quiet buttons, elevated controls, inactive chips' },
    { token: '--surface-hover', alias: '--gray-color-light', name: 'Active / hover', note: 'Selected tab, active toggle, quiet button hover' }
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

  let previewTheme = 'default-dark'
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
  hint='Live shared .ui-* primitives and tokens from common/styles/ documented in docs/03 - Design System/Design Canvas.md.'
  states={STATES}
  {state}
  onState={(id) => { state = id }}
>
  <div class='dc-wrap h-full overflow-y-auto' data-theme-preview={previewTheme}>
    <div class='dc-meta-bar'>
      <div class='dc-meta-left'>
        <span class='dc-meta-spec'>Spec: <code>docs/03 - Design System/Design Canvas.md</code></span>
        <div class='ui-seg' role='radiogroup' aria-label='Preview theme'>
          <button type='button' role='radio' aria-checked={previewTheme === 'default-dark'} class='ui-seg-btn' class:active={previewTheme === 'default-dark'} on:click={() => { previewTheme = 'default-dark'; noteAction('Preview theme: Dark') }}>Dark</button>
          <button type='button' role='radio' aria-checked={previewTheme === 'default-amoled'} class='ui-seg-btn' class:active={previewTheme === 'default-amoled'} on:click={() => { previewTheme = 'default-amoled'; noteAction('Preview theme: AMOLED') }}>AMOLED</button>
        </div>
      </div>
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
        <h3 class='dc-heading'>Buttons (real .ui-btn primitives, outline-less, zero default blue)</h3>
        <div class='dc-card'>
          <div class='dc-row'>
            <button type='button' class='ui-btn ui-btn-primary' on:click={() => noteAction('Primary CTA pressed')}>
              <Play size='1.5rem' fill='currentColor' />
              <span>Primary CTA</span>
            </button>
            <button type='button' class='ui-btn ui-btn-quiet' on:click={() => noteAction('Quiet secondary pressed')}>
              <SlidersHorizontal size='1.5rem' />
              <span>Secondary quiet</span>
            </button>
            <button type='button' class='ui-btn ui-btn-danger-quiet' on:click={() => noteAction('Quiet danger pressed')}>
              <Trash2 size='1.5rem' />
              <span>Remove</span>
            </button>
            <button type='button' class='ui-btn ui-btn-danger' on:click={() => noteAction('Confirm delete pressed')}>
              <span>Delete files</span>
            </button>
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-icon' aria-label='Add item' on:click={() => noteAction('Square icon button pressed')}>
              <Plus size='1.6rem' />
            </button>
            <button type='button' class='ui-btn ui-btn-ghost ui-btn-icon' aria-label='Close overlay' on:click={() => noteAction('Ghost close button pressed')}>
              <X size='1.6rem' />
            </button>
          </div>
          <div class='dc-row'>
            <button type='button' class='ui-btn ui-btn-primary' disabled>Primary disabled</button>
            <button type='button' class='ui-btn ui-btn-quiet' aria-disabled='true' title='Sign in to sync your list'>Soft disabled</button>
            <button type='button' class='ui-btn ui-btn-primary ui-btn-loading' aria-busy='true' aria-disabled='true'>
              <span>Saving changes</span>
              <span class='ui-btn-busy' aria-hidden='true'><Spinner size='1.4rem' /></span>
            </button>
            <button type='button' class='ui-btn ui-btn-primary ui-btn-sm' on:click={() => noteAction('Small primary pressed')}>Small CTA</button>
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-lg' on:click={() => noteAction('Large quiet pressed')}>Large quiet</button>
          </div>
        </div>
      </section>

      <section class='dc-section'>
        <h3 class='dc-heading'>Tabs, segmented controls &amp; form toggles (plain fills only, R12)</h3>
        <div class='dc-grid-2'>
          <div class='dc-card'>
            <div class='dc-sub'>Mode tabs (.ui-tab)</div>
            <div class='dc-row' role='tablist' aria-label='Schedule views'>
              <button type='button' role='tab' aria-selected={activeTab === 'airing'} class='ui-tab' class:active={activeTab === 'airing'} on:click={() => { activeTab = 'airing'; noteAction('Tab: Airing') }}>Airing</button>
              <button type='button' role='tab' aria-selected={activeTab === 'calendar'} class='ui-tab' class:active={activeTab === 'calendar'} on:click={() => { activeTab = 'calendar'; noteAction('Tab: My calendar') }}>My calendar</button>
              <button type='button' role='tab' aria-selected={activeTab === 'episodes'} class='ui-tab' class:active={activeTab === 'episodes'} on:click={() => { activeTab = 'episodes'; noteAction('Tab: Episodes') }}>Episodes</button>
            </div>
          </div>

          <div class='dc-card'>
            <div class='dc-sub'>Segmented control (.ui-seg / .ui-seg-btn)</div>
            <div class='ui-seg' role='radiogroup' aria-label='Repeat frequency'>
              <button type='button' role='radio' aria-checked={activeSeg === 'weekly'} class='ui-seg-btn' class:active={activeSeg === 'weekly'} on:click={() => { activeSeg = 'weekly'; noteAction('Segment: Weekly') }}>Weekly</button>
              <button type='button' role='radio' aria-checked={activeSeg === 'once'} class='ui-seg-btn' class:active={activeSeg === 'once'} on:click={() => { activeSeg = 'once'; noteAction('Segment: Once') }}>Once</button>
              <button type='button' role='radio' aria-checked={activeSeg === 'anytime'} class='ui-seg-btn' class:active={activeSeg === 'anytime'} on:click={() => { activeSeg = 'anytime'; noteAction('Segment: Anytime') }}>Anytime</button>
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
            <div class='dc-sub'>Text input (.ui-input recessed --surface-canvas fill)</div>
            <input type='text' class='ui-input' placeholder='Filter shows or notes…' on:input={(e) => noteAction(`Typed: ${e.currentTarget.value || '(empty)'}`)} />
          </div>
        </div>
      </section>
    {/if}

    {#if state === 'all' || state === 'chips'}
      <section class='dc-section'>
        <h3 class='dc-heading'>Anime note palette (live NOTE_HUES via .ui-note-chip)</h3>
        <div class='dc-card'>
          <div class='dc-row'>
            {#each NOTE_HUES as hue (hue.name)}
              <button
                type='button'
                class='ui-note-chip'
                class:on={selectedNote === hue.name}
                style='--note-hue: {hue.hex};'
                on:click={() => { selectedNote = hue.name; noteAction(`Selected note hue: ${hue.name} (${hue.hex})`) }}
              >
                <span>{hue.name}</span>
                <code class='dc-note-hex'>{hue.hex}</code>
              </button>
            {/each}
          </div>
          <div class='dc-sub'>Static inline status chips (.ui-chip / .ui-chip.ui-chip-tinted)</div>
          <div class='dc-row'>
            <span class='ui-chip ui-chip-tinted' style='--chip-hue: var(--current-color);'>Watched</span>
            <span class='ui-chip ui-chip-tinted' style='--chip-hue: var(--completed-color);'><Check size='1.2rem' /> Offline copy</span>
            <span class='ui-chip ui-chip-tinted' style='--chip-hue: var(--warning-color);'>Delayed · in 2h</span>
            <span class='ui-chip ui-chip-tinted' style='--chip-hue: var(--notify-color);'><Sparkles size='1.2rem' /> New episode</span>
            <span class='ui-chip'>Ep 12</span>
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
              <div class='dc-swatch-note'>Uses --surface-card, .ui-btn-primary, and .ui-btn-quiet.ui-btn-icon.</div>
            </div>
            <div class='dc-row'>
              <button type='button' class='ui-btn ui-btn-primary ui-btn-sm' on:click={() => noteAction('Banner primary pressed')}>Continue here</button>
              <button type='button' class='ui-btn ui-btn-quiet ui-btn-icon ui-btn-sm' aria-label='Dismiss banner' on:click={() => noteAction('Banner dismissed')}>
                <X size='1.4rem' />
              </button>
            </div>
          </div>

          <div class='ui-dialog dc-preview-dialog'>
            <div class='ui-dialog-head'>
              <div class='dc-banner-title'>Modal footer hierarchy</div>
              <button type='button' class='ui-btn ui-btn-ghost ui-btn-icon ui-btn-sm' aria-label='Close preview modal' on:click={() => noteAction('Modal close pressed')}>
                <X size='1.5rem' />
              </button>
            </div>
            <div class='dc-preview-body dc-swatch-note'>Quiet destructive left (optional), quiet cancel + solid white primary right. No borders on any button.</div>
            <div class='ui-dialog-foot'>
              <button type='button' class='ui-btn ui-btn-danger-quiet ui-btn-sm mr-auto' on:click={() => noteAction('Modal remove pressed')}>Remove</button>
              <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' on:click={() => noteAction('Modal cancel pressed')}>Cancel</button>
              <button type='button' class='ui-btn ui-btn-primary ui-btn-sm' on:click={() => noteAction('Modal save pressed')}>Save</button>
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
    background: var(--surface-canvas);
    color: var(--ink-body);
  }
  :global(:root.phone:not(.tv)) .dc-wrap {
    padding: 12px 14px 24px;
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
    background: var(--surface-card);
    font-size: 1.25rem;
    color: var(--ink-muted);
  }
  .dc-meta-left {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 1rem;
  }
  .dc-meta-spec code {
    color: var(--ink-strong);
  }
  .dc-meta-status {
    color: var(--ink-control);
    font-weight: 600;
  }
  .dc-section + .dc-section {
    margin-top: 2.4rem;
  }
  .dc-heading {
    margin: 0 0 1.1rem;
    font-size: 1.55rem;
    font-weight: 700;
    color: var(--ink-strong);
  }
  .dc-sub {
    font-size: 1.2rem;
    font-weight: 600;
    color: var(--ink-muted);
  }
  .dc-card {
    display: flex;
    flex-direction: column;
    gap: 1.1rem;
    padding: 1.4rem 1.6rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--surface-card);
  }
  .dc-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.8rem;
  }
  .dc-grid-2 {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(30rem, 100%), 1fr));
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
    border-radius: var(--base-border-radius, 0.4rem);
    overflow: hidden;
    background: var(--surface-card);
    border: 1px solid var(--hairline-subtle);
  }
  .dc-swatch-fill {
    height: 5.2rem;
    border-bottom: 1px solid var(--hairline-subtle);
  }
  .dc-swatch-body {
    padding: 0.9rem 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }
  .dc-swatch-name {
    font-size: 1.35rem;
    font-weight: 700;
    color: var(--ink-strong);
  }
  .dc-token {
    font-size: 1.15rem;
    color: var(--ink-control);
  }
  .dc-swatch-note {
    font-size: 1.2rem;
    line-height: 1.4;
    color: var(--ink-muted);
  }
  .dc-sem-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(26rem, 1fr));
    gap: 0.8rem;
  }
  .dc-sem-row {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 0.9rem 1.1rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--surface-card);
  }
  .dc-sem-dot {
    width: 1.4rem;
    height: 1.4rem;
    border-radius: 50%;
    flex-shrink: 0;
  }
  .dc-sem-copy {
    min-width: 0;
  }
  .dc-sem-title {
    font-size: 1.3rem;
    font-weight: 600;
    color: var(--ink-strong);
  }
  .dc-note-hex {
    font-size: 1.1rem;
    opacity: 0.78;
  }
  .dc-banner {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 1.2rem;
    padding: 1.4rem 1.6rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--surface-card);
  }
  .dc-banner-copy {
    flex: 1 1 18rem;
    min-width: 0;
  }
  .dc-banner-title {
    font-size: 1.45rem;
    font-weight: 700;
    color: var(--ink-strong);
  }
  .dc-preview-dialog {
    max-width: none;
  }
  .dc-preview-body {
    padding: 0 1.8rem 0.6rem;
  }
</style>
