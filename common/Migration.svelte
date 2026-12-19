<script>
  import { COMMON } from '@/modules/bridge.js'
  import { migrationStatus } from '@/modules/cache.js'
  import { plainMigrationStatus, WORDS } from '@/modules/plainWords.js'
  import { onMount } from 'svelte'
  import Menubar from '@/components/Menubar.svelte'
  import Spinner from '@/components/Spinner.svelte'

  export let done = false

  onMount(() => COMMON.windowReady())
</script>

<Menubar primary={false} />
<div class='migration-backdrop position-fixed d-flex align-items-center justify-content-center bg-dark' class:hidden={done} class:pointer-events-none={done}>
  <div class='migration-card z-100' role='status' aria-live='polite'>
    <div class='migration-head'>
      <Spinner size='1.8rem' />
      <h1 class='migration-title'>{WORDS.dataMoveTitle}</h1>
    </div>
    <p class='migration-sub'>{WORDS.dataMoveLine}</p>
    <div class='migration-bar' aria-hidden='true'>
      <div class='migration-bar-fill' />
    </div>
    <div class='migration-status'>{plainMigrationStatus($migrationStatus ?? 'Preparing your data for migration...')}</div>
  </div>
</div>

<style>
  .migration-backdrop {
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    padding: 2rem;
    transition: opacity 400ms ease 250ms, visibility 400ms ease 250ms;
  }
  .migration-card {
    width: 100%;
    max-width: 48rem;
    padding: 2.2rem 2.4rem;
    border-radius: var(--radius-modal, 0.75rem);
    background: var(--dark-color-light);
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.08);
    text-align: left;
  }
  .migration-head {
    display: flex;
    align-items: center;
    gap: 1rem;
  }
  .migration-title {
    margin: 0;
    font-size: 1.9rem;
    font-weight: 700;
    line-height: 1.25;
    color: hsl(var(--white-color-hsl));
  }
  .migration-sub {
    margin: 0.7rem 0 1.8rem;
    font-size: 1.35rem;
    line-height: 1.45;
    color: var(--dm-muted-text-color);
  }
  .migration-bar {
    width: 100%;
    height: 0.45rem;
    border-radius: 999px;
    background: hsla(var(--white-color-hsl), 0.12);
    overflow: hidden;
  }
  .migration-bar-fill {
    height: 100%;
    border-radius: 999px;
    background: hsl(var(--white-color-hsl));
    animation: bar-slide 1.8s ease-in-out infinite;
    transform-origin: left;
  }
  .migration-status {
    margin-top: 1rem;
    font-size: 1.25rem;
    line-height: 1.4;
    color: var(--dm-muted-text-color);
    font-variant-numeric: tabular-nums;
  }
  @keyframes bar-slide {
    0%   { transform: translateX(-100%) scaleX(0.4); }
    50%  { transform: translateX(60%) scaleX(0.6); }
    100% { transform: translateX(200%) scaleX(0.4); }
  }
  @media (prefers-reduced-motion: reduce) {
    .migration-bar-fill {
      animation: none;
      width: 45%;
    }
  }
</style>