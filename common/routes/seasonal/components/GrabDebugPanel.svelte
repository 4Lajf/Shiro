<script>
  import { X, ChevronDown } from 'lucide-svelte'
  import { click } from '@/modules/lib/click.js'
  import { grabDebugLog, grabDebugOpen, grabDebugFocusId } from '@/modules/seasonal/grab/client.js'
  import { openOverridesPanel } from '@/modules/seasonal/overridesPanel.js'
  import {
    reasonLabel,
    outcomeInfo,
    enqueueCauseInfo,
    formatReasonTally,
    debugTargetGuide
  } from '@/modules/seasonal/grab/reasons.js'

  $: open = $grabDebugOpen
  $: log = $grabDebugLog
  $: focusId = $grabDebugFocusId
  $: allTargets = log?.targets || []
  $: focused = focusId != null
    ? allTargets.filter((t) => Number(t.anilistId) === Number(focusId))
    : allTargets
  $: targets = focused.length ? focused : allTargets
  $: showingFocused = !!(focusId != null && focused.length)
  $: noResult = targets.filter((t) => t.outcome === 'no_result' || t.outcome === 'filtered')
  $: other = targets.filter((t) => t.outcome !== 'no_result' && t.outcome !== 'filtered')

  /** @type {Record<string, boolean>} */
  let fold = {}

  function foldKey (t, section) {
    return `${t.anilistId}:${t.episode}:${t.outcome}:${section}`
  }

  function isOpen (t, section, fallback = false) {
    const k = foldKey(t, section)
    return fold[k] ?? fallback
  }

  function toggle (t, section) {
    const k = foldKey(t, section)
    fold = { ...fold, [k]: !isOpen(t, section) }
  }

  function close () {
    grabDebugOpen.value = false
    grabDebugFocusId.value = null
  }

  function showAll () {
    grabDebugFocusId.value = null
  }

  function rejectList (t) {
    return t.skips?.length ? t.skips : (t.skipSamples || [])
  }

  function titleList (t) {
    return t.allTitles?.length ? t.allTitles : (t.sampleTitles || [])
  }

  function matchList (t) {
    if (t.matches?.length) return t.matches
    if (t.pickedTitle) {
      return [{ title: t.pickedTitle, group: t.pickedGroup, hash: t.pickedHash }]
    }
    return []
  }

  function outcomeLabel (t) {
    return outcomeInfo(t.outcome).label
  }

  function problemHeadline (t) {
    if (t.outcome === 'enqueue_failed' && t.enqueue?.cause) {
      return enqueueCauseInfo(t.enqueue.cause).label
    }
    if (t.reason && typeof t.reason === 'string' && !t.reason.includes(' ')) {
      return reasonLabel(t.reason)
    }
    return outcomeLabel(t)
  }

  function openOverrides (anilistId) {
    if (anilistId == null) return
    openOverridesPanel({ anilistId: Number(anilistId) })
  }
</script>

{#if open}
  <div class="debug-backdrop" role="presentation" on:click={close} on:keydown={() => {}}></div>
  <div class="debug-panel" role="dialog" aria-label="AutoGrab debug" aria-modal="true">
    <div class="debug-head d-flex align-items-center justify-content-between">
      <div>
        <div class="debug-title font-weight-bold">AutoGrab debug</div>
        {#if log}
          <div class="text-muted font-size-12">
            {new Date(log.at).toLocaleTimeString()} · searched {log.stats?.searched || 0} · matched {log.stats?.matched || 0} · skipped {log.stats?.skipped || 0} · enqueued {log.stats?.enqueued || 0}
            {#if showingFocused}
              · focused show
              <button type="button" class="linkish" on:click={showAll}>Show all</button>
            {/if}
          </div>
        {:else}
          <div class="text-muted font-size-12">No debug sweep yet — use Grab next with Shift held to capture one.</div>
        {/if}
      </div>
      <button type="button" class="btn btn-square btn-link text-muted p-5" use:click={close} title="Close">
        <X size="1.6rem" />
      </button>
    </div>

    {#if !log}
      <div class="text-muted font-size-13 py-10">
        <ol class="howto-list">
          <li>Right-click a poster → <strong>Grab next</strong> while holding <strong>Shift</strong>.</li>
          <li>This panel opens with the queries, rejects, and fix steps for that show.</li>
          <li>You can also reopen it anytime from a fail badge → <strong>Why? Open debug</strong>.</li>
        </ol>
      </div>
    {:else}
      {#if log.error}
        <div class="text-danger font-size-13 mb-10">{log.error}</div>
      {/if}
      {#if log.note}
        <div class="text-muted font-size-13 mb-10">{log.note}</div>
      {/if}
      {#if focusId != null && !focused.length}
        <div class="text-muted font-size-13 mb-10">No debug rows for this show in the last sweep — showing full log. Run Shift+Grab on this poster for a fresh capture.</div>
      {/if}

      {#if !targets.length}
        <div class="text-muted font-size-13 py-10">No target debug captured.</div>
      {:else}
        {#if noResult.length}
          <div class="section-label">Problems ({noResult.length})</div>
          {#each noResult as t (`${t.anilistId}:${t.episode}:${t.outcome}`)}
            {@const guide = debugTargetGuide(t)}
            <div class="target-card">
              <div class="target-title font-weight-semi-bold">{t.displayTitle}</div>
              <div class="font-size-12 text-muted mb-5">
                Ep {t.episode} · <span class="text-danger">{problemHeadline(t)}</span>
              </div>

              <div class="guide-box">
                <div class="guide-heading">What happened</div>
                <ol class="guide-steps">
                  {#each guide.happened as step}
                    <li>{step}</li>
                  {/each}
                </ol>
                <div class="guide-heading">How to fix it</div>
                <ol class="guide-steps">
                  {#each guide.fix as step}
                    <li>{step}</li>
                  {/each}
                </ol>
                <button type="button" class="guide-btn" on:click={() => openOverrides(t.anilistId)}>
                  Open overrides for this show…
                </button>
              </div>

              <div class="sub-label">Nyaa queries</div>
              {#each t.queries || [] as q}
                <div class="query-row font-size-12">
                  <code class="query-q">{q.q}</code>
                  <span class:text-success={q.count > 0} class:text-danger={!q.count}>
                    {q.ok ? `${q.count} hit${q.count === 1 ? '' : 's'}` : (q.error || 'fail')}
                  </span>
                </div>
              {/each}

              <div class="font-size-12 text-muted mt-5">Merged items: {t.itemCount}</div>

              {#if t.skipReasons && Object.keys(t.skipReasons).length}
                <div class="sub-label mt-8">Filter rejects summary</div>
                <div class="font-size-12">{formatReasonTally(t.skipReasons)}</div>
              {/if}

              <button type="button" class="fold-btn" class:open={isOpen(t, 'rejects', true)} on:click={() => toggle(t, 'rejects')}>
                <ChevronDown size="1.2rem" class="fold-chevron" />
                All rejects ({rejectList(t).length})
              </button>
              {#if isOpen(t, 'rejects', true)}
                <div class="fold-body">
                  {#if !rejectList(t).length}
                    <div class="text-muted font-size-11">No reject rows captured.</div>
                  {:else}
                    {#each rejectList(t) as s, i (`rej:${i}:${s.reason}:${s.hash || s.title}`)}
                      <div class="sample font-size-11 text-muted" title={s.title}>
                        <span class="reason-tag">[{reasonLabel(s.reason)}]</span>
                        {#if s.group}<span class="group-tag">[{s.group}]</span>{/if}
                        {s.title || '—'}
                      </div>
                    {/each}
                  {/if}
                </div>
              {/if}

              <button type="button" class="fold-btn" class:open={isOpen(t, 'matches')} on:click={() => toggle(t, 'matches')}>
                <ChevronDown size="1.2rem" class="fold-chevron" />
                Matches ({matchList(t).length})
              </button>
              {#if isOpen(t, 'matches')}
                <div class="fold-body">
                  {#if !matchList(t).length}
                    <div class="text-muted font-size-11">No accepted match in this sweep.</div>
                  {:else}
                    {#each matchList(t) as m, i (`match:${i}:${m.hash || m.title}`)}
                      <div class="sample font-size-11 text-success" title={m.title}>
                        {#if m.group}<span class="group-tag">[{m.group}]</span>{/if}
                        {m.title || '—'}
                      </div>
                    {/each}
                  {/if}
                </div>
              {/if}

              <button type="button" class="fold-btn" class:open={isOpen(t, 'nyaa')} on:click={() => toggle(t, 'nyaa')}>
                <ChevronDown size="1.2rem" class="fold-chevron" />
                All Nyaa titles ({titleList(t).length})
              </button>
              {#if isOpen(t, 'nyaa')}
                <div class="fold-body">
                  {#each titleList(t) as title, i (`nyaa:${i}:${title}`)}
                    <div class="sample font-size-11 text-muted" title={title}>{title}</div>
                  {/each}
                </div>
              {/if}
            </div>
          {/each}
        {/if}

        {#if other.length}
          <div class="section-label mt-15">Other ({other.length})</div>
          {#each other as t (`ok:${t.anilistId}:${t.episode}:${t.outcome}`)}
            {@const guide = (t.outcome === 'enqueue_failed' || t.enqueue?.ok === false) ? debugTargetGuide(t) : null}
            <div class="target-card" class:compact={t.outcome !== 'enqueue_failed' && !matchList(t).length && !rejectList(t).length && !guide}>
              <div class="d-flex justify-content-between">
                <span class="font-weight-semi-bold text-truncate">{t.displayTitle}</span>
                <span class="font-size-12 text-muted ml-10 text-nowrap" class:text-danger={t.outcome === 'enqueue_failed'}>
                  Ep {t.episode} · {outcomeLabel(t)}
                </span>
              </div>

              {#if guide}
                <div class="guide-box mt-8">
                  <div class="guide-heading">What happened</div>
                  <ol class="guide-steps">
                    {#each guide.happened as step}
                      <li>{step}</li>
                    {/each}
                  </ol>
                  <div class="guide-heading">How to fix it</div>
                  <ol class="guide-steps">
                    {#each guide.fix as step}
                      <li>{step}</li>
                    {/each}
                  </ol>
                </div>
              {/if}

              {#if t.enqueue && !t.enqueue.ok}
                <div class="sub-label mt-8">Enqueue details</div>
                {#if t.enqueue.cause}
                  <div class="font-size-12">{enqueueCauseInfo(t.enqueue.cause).label}</div>
                {/if}
                {#if t.enqueue.message}
                  <div class="font-size-12 text-muted mt-3">{t.enqueue.message}</div>
                {/if}
                {#if t.enqueue.hash || t.pickedHash}
                  <div class="font-size-11 text-muted mt-3">Hash: <code>{t.enqueue.hash || t.pickedHash}</code></div>
                {/if}
                {#if t.enqueue.magnetPreview}
                  <div class="font-size-11 text-muted mt-3 text-truncate" title={t.enqueue.magnetPreview}>
                    Magnet: <code>{t.enqueue.magnetPreview}</code>
                  </div>
                {/if}
                {#if t.enqueue.waitedMs}
                  <div class="font-size-11 text-muted mt-3">Waited: {Math.round(t.enqueue.waitedMs / 1000)}s</div>
                {/if}
                {#if t.enqueue.error && t.enqueue.error !== t.enqueue.message && t.enqueue.error !== t.reason}
                  <pre class="error-pre font-size-11 mt-5">{t.enqueue.error}</pre>
                {/if}
              {/if}

              <button type="button" class="fold-btn" class:open={isOpen(t, 'matches', true)} on:click={() => toggle(t, 'matches')}>
                <ChevronDown size="1.2rem" class="fold-chevron" />
                Matches ({matchList(t).length})
              </button>
              {#if isOpen(t, 'matches', true)}
                <div class="fold-body">
                  {#if !matchList(t).length}
                    <div class="text-muted font-size-11">No match rows.</div>
                  {:else}
                    {#each matchList(t) as m, i (`om:${i}:${m.hash || m.title}`)}
                      <div class="sample font-size-11" title={m.title}>
                        {#if m.group}<span class="group-tag">[{m.group}]</span>{/if}
                        {m.title || '—'}
                      </div>
                    {/each}
                  {/if}
                </div>
              {/if}

              {#if rejectList(t).length}
                <button type="button" class="fold-btn" class:open={isOpen(t, 'rejects')} on:click={() => toggle(t, 'rejects')}>
                  <ChevronDown size="1.2rem" class="fold-chevron" />
                  All rejects ({rejectList(t).length})
                </button>
                {#if isOpen(t, 'rejects')}
                  <div class="fold-body">
                    {#each rejectList(t) as s, i (`orej:${i}:${s.reason}:${s.hash || s.title}`)}
                      <div class="sample font-size-11 text-muted" title={s.title}>
                        <span class="reason-tag">[{reasonLabel(s.reason)}]</span>
                        {#if s.group}<span class="group-tag">[{s.group}]</span>{/if}
                        {s.title || '—'}
                      </div>
                    {/each}
                  </div>
                {/if}
              {/if}

              {#if t.queries?.length}
                <div class="font-size-11 text-muted mt-3">
                  {t.queries.map((q) => `"${q.q}"→${q.count}`).join(' · ')}
                </div>
              {/if}
            </div>
          {/each}
        {/if}
      {/if}
    {/if}
  </div>
{/if}

<style>
  .debug-backdrop {
    position: fixed;
    inset: 0;
    z-index: 10040;
    background: rgba(0, 0, 0, 0.5);
  }
  .debug-panel {
    position: fixed;
    z-index: 10050;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    width: min(56rem, calc(100vw - 2rem));
    max-height: 80vh;
    overflow-y: auto;
    background: var(--dm-card-bg, #1a1c22);
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 0.55rem;
    box-shadow: 0 16px 48px rgba(0, 0, 0, 0.55);
    padding: 1.1rem 1.25rem 1.4rem;
  }
  .debug-title {
    font-size: 1.5rem;
  }
  .linkish {
    border: none;
    background: transparent;
    color: var(--current-color, #3db4f2);
    padding: 0;
    margin-left: 0.35rem;
    cursor: pointer;
    font-size: inherit;
    text-decoration: underline;
  }
  .howto-list {
    margin: 0;
    padding-left: 1.25rem;
    line-height: 1.45;
  }
  .howto-list li {
    margin-bottom: 0.35rem;
  }
  .section-label {
    font-size: 1.15rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: rgba(255, 255, 255, 0.55);
    margin: 0.75rem 0 0.5rem;
  }
  .target-card {
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 0.4rem;
    padding: 0.75rem 0.85rem;
    margin-bottom: 0.65rem;
  }
  .target-card.compact {
    padding: 0.55rem 0.75rem;
  }
  .target-title {
    font-size: 1.35rem;
  }
  .guide-box {
    margin: 0.55rem 0 0.75rem;
    padding: 0.65rem 0.75rem;
    border-radius: 0.35rem;
    background: rgba(61, 180, 242, 0.08);
    border: 1px solid rgba(61, 180, 242, 0.22);
  }
  .guide-heading {
    font-size: 1.1rem;
    font-weight: 700;
    margin-bottom: 0.25rem;
    color: rgba(255, 255, 255, 0.88);
  }
  .guide-heading + .guide-steps {
    margin-bottom: 0.55rem;
  }
  .guide-steps {
    margin: 0 0 0.35rem;
    padding-left: 1.2rem;
    font-size: 1.1rem;
    line-height: 1.4;
    color: rgba(255, 255, 255, 0.78);
  }
  .guide-steps li {
    margin-bottom: 0.2rem;
  }
  .guide-btn {
    margin-top: 0.35rem;
    border: 1px solid rgba(255, 255, 255, 0.16);
    background: rgba(255, 255, 255, 0.08);
    color: inherit;
    border-radius: 0.3rem;
    padding: 0.35rem 0.55rem;
    font-size: 1.1rem;
    font-weight: 600;
    cursor: pointer;
  }
  .guide-btn:hover {
    background: rgba(255, 255, 255, 0.14);
  }
  .sub-label {
    font-size: 1.1rem;
    font-weight: 600;
    margin-top: 0.55rem;
    margin-bottom: 0.25rem;
    color: rgba(255, 255, 255, 0.65);
  }
  .query-row {
    display: flex;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.2rem 0;
  }
  .query-q {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    background: rgba(0, 0, 0, 0.3);
    padding: 0.15rem 0.4rem;
    border-radius: 0.25rem;
    color: rgba(255, 255, 255, 0.85);
  }
  .fold-btn {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    width: 100%;
    margin-top: 0.65rem;
    padding: 0.35rem 0.2rem;
    border: none;
    background: transparent;
    color: rgba(255, 255, 255, 0.78);
    font-size: 1.15rem;
    font-weight: 600;
    cursor: pointer;
    text-align: left;
  }
  .fold-btn:hover {
    color: rgba(255, 255, 255, 0.95);
  }
  .fold-chevron {
    transition: transform 0.15s ease;
    flex-shrink: 0;
  }
  .fold-btn.open :global(.fold-chevron),
  .fold-btn.open .fold-chevron {
    transform: rotate(0deg);
  }
  .fold-btn:not(.open) :global(.fold-chevron) {
    transform: rotate(-90deg);
  }
  .fold-body {
    max-height: 16rem;
    overflow-y: auto;
    padding: 0.25rem 0.15rem 0.45rem 1.55rem;
    border-left: 1px solid rgba(255, 255, 255, 0.08);
    margin-left: 0.35rem;
  }
  .sample {
    padding: 0.15rem 0;
    line-height: 1.35;
    word-break: break-word;
  }
  .reason-tag {
    color: color-mix(in srgb, var(--danger-color, #e85d75) 85%, white);
    margin-right: 0.25rem;
  }
  .group-tag {
    color: rgba(255, 255, 255, 0.55);
    margin-right: 0.25rem;
  }
  .error-pre {
    white-space: pre-wrap;
    word-break: break-word;
    background: rgba(0, 0, 0, 0.35);
    border-radius: 0.3rem;
    padding: 0.45rem 0.55rem;
    max-height: 10rem;
    overflow: auto;
    color: rgba(255, 180, 180, 0.95);
  }
  .mb-5 { margin-bottom: 0.5rem; }
  .mb-10 { margin-bottom: 1rem; }
  .mt-3 { margin-top: 0.3rem; }
  .mt-5 { margin-top: 0.5rem; }
  .mt-8 { margin-top: 0.8rem; }
  .mt-15 { margin-top: 1.5rem; }
  .ml-10 { margin-left: 1rem; }
</style>
