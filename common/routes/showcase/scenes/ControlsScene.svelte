<script>
  import SceneShell from '../SceneShell.svelte'
  import SelectMenu from '@/components/SelectMenu.svelte'
  import NumberStepper from '@/components/NumberStepper.svelte'
  import CalendarPicker from '@/components/CalendarPicker.svelte'
  import TimePicker from '@/components/TimePicker.svelte'

  export let state = 'all'

  const STATES = [
    { id: 'all', label: 'All controls' },
    { id: 'select', label: 'SelectMenu' },
    { id: 'stepper', label: 'NumberStepper' },
    { id: 'pickers', label: 'Date & time' }
  ]

  const STATUS_OPTIONS = [
    { value: 'CURRENT', label: 'Watching' },
    { value: 'PLANNING', label: 'Plan to watch' },
    { value: 'COMPLETED', label: 'Completed' },
    { value: 'PAUSED', label: 'Paused' },
    { value: 'DROPPED', label: 'Dropped' }
  ]

  const SORT_OPTIONS = [
    { value: '', label: 'All formats', empty: true },
    { value: 'TV', label: 'TV Series', group: 'Episodic' },
    { value: 'ONA', label: 'ONA', group: 'Episodic' },
    { value: 'OVA', label: 'OVA', group: 'Specials' },
    { value: 'MOVIE', label: 'Movie', group: 'Specials' }
  ]

  let statusVal = 'CURRENT'
  let formatVal = ''
  let disabledVal = 'COMPLETED'

  let episodeVal = 4
  let scoreVal = 8.5
  let repeatVal = 1

  let startDate = '2026-10-04'
  let endDate = ''
  let invalidDate = '2026-09-01'

  let quietStart = '23:00'
  let quietEnd = '07:30'
  let disabledTime = '12:00'
</script>

<SceneShell
  title='Controls'
  hint='Custom popover and stepper inputs used across Settings, Scoring, and Library filters.'
  states={STATES}
  {state}
  onState={(id) => { state = id }}
>
  <div class='controls-wrap h-full overflow-y-auto'>
    {#if state === 'all' || state === 'select'}
      <section class='ctrl-section'>
        <h3 class='ctrl-heading'>SelectMenu</h3>
        <div class='ctrl-grid'>
          <div class='ctrl-card'>
            <label class='ctrl-label' for='kit-select-field'>Field variant (Scoring / Modals)</label>
            <SelectMenu id='kit-select-field' label='Status' variant='field' options={STATUS_OPTIONS} bind:value={statusVal} />
            <div class='ctrl-meta'>Value: <code>{statusVal}</code></div>
          </div>

          <div class='ctrl-card'>
            <label class='ctrl-label' for='kit-select-control'>Control variant (Grouped + placeholder)</label>
            <SelectMenu id='kit-select-control' label='Format' variant='control' class='bg-dark-very-light w-full' placeholder='All formats' options={SORT_OPTIONS} bind:value={formatVal} />
            <div class='ctrl-meta'>Value: <code>{formatVal || '(empty)'}</code></div>
          </div>

          <div class='ctrl-card'>
            <label class='ctrl-label' for='kit-select-disabled'>Disabled state</label>
            <SelectMenu id='kit-select-disabled' label='Locked choice' variant='control' class='bg-dark-very-light w-full' options={STATUS_OPTIONS} value={disabledVal} disabled={true} />
            <div class='ctrl-meta'>Read-only control</div>
          </div>
        </div>
      </section>
    {/if}

    {#if state === 'all' || state === 'stepper'}
      <section class='ctrl-section'>
        <h3 class='ctrl-heading'>NumberStepper</h3>
        <div class='ctrl-grid'>
          <div class='ctrl-card'>
            <label class='ctrl-label' for='kit-step-ep'>Bounded integer with suffix</label>
            <NumberStepper id='kit-step-ep' label='Episode' min={0} max={12} suffix='/ 12' bind:value={episodeVal} />
            <div class='ctrl-meta'>Progress: <code>{episodeVal}</code></div>
          </div>

          <div class='ctrl-card'>
            <label class='ctrl-label' for='kit-step-score'>Decimal step (0.5)</label>
            <NumberStepper id='kit-step-score' label='Score' min={0} max={10} step={0.5} decimals={1} suffix='/ 10' bind:value={scoreVal} />
            <div class='ctrl-meta'>Rating: <code>{scoreVal}</code></div>
          </div>

          <div class='ctrl-card'>
            <label class='ctrl-label' for='kit-step-repeat'>Unbounded counter</label>
            <NumberStepper id='kit-step-repeat' label='Rewatches' min={0} max={null} bind:value={repeatVal} />
            <div class='ctrl-meta'>Count: <code>{repeatVal}</code></div>
          </div>
        </div>
      </section>
    {/if}

    {#if state === 'all' || state === 'pickers'}
      <section class='ctrl-section'>
        <h3 class='ctrl-heading'>CalendarPicker &amp; TimePicker</h3>
        <div class='ctrl-grid'>
          <div class='ctrl-card'>
            <label class='ctrl-label' for='kit-cal-start'>Date selected</label>
            <CalendarPicker id='kit-cal-start' label='Start date' bind:value={startDate} />
            <div class='ctrl-meta'>ISO: <code>{startDate || '(none)'}</code></div>
          </div>

          <div class='ctrl-card'>
            <label class='ctrl-label' for='kit-cal-empty'>Empty date</label>
            <CalendarPicker id='kit-cal-empty' label='Finish date' placeholder='Not set' bind:value={endDate} />
            <div class='ctrl-meta'>ISO: <code>{endDate || '(none)'}</code></div>
          </div>

          <div class='ctrl-card'>
            <label class='ctrl-label' for='kit-cal-wrong'>Invalid range highlight</label>
            <CalendarPicker id='kit-cal-wrong' label='Invalid date' wrong={true} bind:value={invalidDate} />
            <div class='ctrl-meta'>Error border active</div>
          </div>

          <div class='ctrl-card'>
            <label class='ctrl-label' for='kit-time-start'>Quiet hours start (24h)</label>
            <TimePicker id='kit-time-start' label='Start time' bind:value={quietStart} />
            <div class='ctrl-meta'>Selected: <code>{quietStart}</code></div>
          </div>

          <div class='ctrl-card'>
            <label class='ctrl-label' for='kit-time-end'>Quiet hours end (24h)</label>
            <TimePicker id='kit-time-end' label='End time' bind:value={quietEnd} />
            <div class='ctrl-meta'>Selected: <code>{quietEnd}</code></div>
          </div>

          <div class='ctrl-card'>
            <label class='ctrl-label' for='kit-time-disabled'>Disabled time</label>
            <TimePicker id='kit-time-disabled' label='Locked time' value={disabledTime} disabled={true} />
            <div class='ctrl-meta'>Read-only picker</div>
          </div>
        </div>
      </section>
    {/if}
  </div>
</SceneShell>

<style>
  .controls-wrap {
    padding: 1.8rem 2.2rem 3rem;
    --field-bg: hsla(var(--white-color-hsl), 0.05);
    --field-border: hsla(var(--white-color-hsl), 0.12);
    --field-radius: 0.5rem;
    --field-height: 4rem;
  }
  .ctrl-section + .ctrl-section {
    margin-top: 2.4rem;
  }
  .ctrl-heading {
    margin: 0 0 1.2rem;
    font-size: 1.6rem;
    font-weight: 700;
    color: hsl(var(--white-color-hsl));
  }
  .ctrl-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(26rem, 1fr));
    gap: 1.2rem;
    max-width: 96rem;
  }
  .ctrl-card {
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
    padding: 1.3rem 1.4rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-light);
    border: 0;
  }
  :global(:root.phone:not(.tv)) .controls-wrap {
    padding: 12px 14px 24px;
  }
  :global(:root.phone:not(.tv)) .ctrl-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .ctrl-label {
    margin: 0;
    font-size: 1.25rem;
    font-weight: 600;
    color: hsla(var(--white-color-hsl), 0.78);
  }
  .ctrl-meta {
    font-size: 1.15rem;
    color: hsla(var(--white-color-hsl), 0.5);
  }
  .ctrl-meta code {
    color: hsla(var(--white-color-hsl), 0.85);
    font-size: 1.15rem;
  }
</style>
