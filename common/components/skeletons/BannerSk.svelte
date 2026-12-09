<div class='hero-split position-relative h-full w-full overflow-hidden' aria-hidden='true'>
  <div class='hero-picture position-absolute'>
    <div class='hero-art position-absolute'>
      <div class='skeloader bg-ske w-full h-full' />
    </div>
    <div class='hero-spines'>
      {#each [0, 1, 2, 3] as idx (idx)}
        <div class='hero-spine'>
          <div class='skeloader bg-ske w-full h-full' />
          <span class='sk-spine-num skeloader' />
          <span class='sk-spine-name skeloader' />
        </div>
      {/each}
    </div>
  </div>

  <div class='hero-mobile-scrim' />

  <div class='hero-stagecol'>
    <div class='hero-logo-slot'>
      <div class='skeloader bg-ske sk-logo' />
    </div>

    <div class='hero-meta'>
      <div class='hero-facts'>
        <span class='skeloader bg-ske sk-fact sk-fact-score' />
        <span class='skeloader bg-ske sk-fact sk-fact-studio' />
        <span class='skeloader bg-ske sk-fact sk-fact-format' />
        <span class='skeloader bg-ske sk-fact sk-fact-status' />
      </div>
      <div class='hero-kicker'>
        <span class='skeloader bg-ske sk-kicker' />
      </div>
    </div>

    <div class='hero-desc'>
      <div class='skeloader bg-ske sk-desc-line' />
      <div class='skeloader bg-ske sk-desc-line sk-desc-mid' />
      <div class='skeloader bg-ske sk-desc-line sk-desc-short' />
    </div>

    <div class='hero-actions'>
      <div class='skeloader bg-ske hero-btn hero-btn-primary' />
      <div class='skeloader bg-ske hero-btn hero-btn-secondary' />
    </div>

    <div class='hero-mobile-dashes'>
      {#each [0, 1, 2, 3, 4] as idx (idx)}
        <span class='mobile-dash skeloader bg-ske' />
      {/each}
    </div>
  </div>
</div>

<style>
  .hero-split {
    background: var(--dark-color, #17191c);
    --spine-w: 4.8rem;
    --spine-gap: 0.4rem;
    --spines-total: calc(4 * var(--spine-w) + 3 * var(--spine-gap));
  }

  /* Right side: key visual area + 4 right-edge show spines matching FullBanner.svelte */
  .hero-picture {
    top: 0;
    right: 0;
    bottom: 0;
    left: clamp(44rem, 36.5vw, 60rem);
    -webkit-mask-image: linear-gradient(0deg, transparent 0, rgba(0, 0, 0, 0.2) 2.2rem, rgba(0, 0, 0, 0.62) 5.8rem, rgba(0, 0, 0, 0.9) 9.6rem, #000 13.2rem);
    mask-image: linear-gradient(0deg, transparent 0, rgba(0, 0, 0, 0.2) 2.2rem, rgba(0, 0, 0, 0.62) 5.8rem, rgba(0, 0, 0, 0.9) 9.6rem, #000 13.2rem);
  }
  .hero-art {
    top: 0;
    bottom: 0;
    left: 0;
    right: calc(var(--spines-total) + 0.4rem);
    opacity: 0.55;
    -webkit-mask-image: linear-gradient(90deg, transparent 0, rgba(0, 0, 0, 0.1) 3rem, rgba(0, 0, 0, 0.42) 7.4rem, rgba(0, 0, 0, 0.8) 12.2rem, #000 17.2rem);
    mask-image: linear-gradient(90deg, transparent 0, rgba(0, 0, 0, 0.1) 3rem, rgba(0, 0, 0, 0.42) 7.4rem, rgba(0, 0, 0, 0.8) 12.2rem, #000 17.2rem);
  }
  .hero-spines {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    width: var(--spines-total);
    display: flex;
    gap: var(--spine-gap);
    z-index: 4;
  }
  .hero-spine {
    position: relative;
    flex: 1 1 0;
    min-width: 0;
    height: 100%;
    overflow: hidden;
    background: var(--dark-color-light, #202327);
    opacity: 0.65;
  }
  .sk-spine-num {
    position: absolute;
    top: 4.4rem;
    left: 50%;
    transform: translateX(-50%);
    width: 1.8rem;
    height: 1.4rem;
    border-radius: 0.3rem;
    background: var(--dark-color-very-light);
  }
  .sk-spine-name {
    position: absolute;
    bottom: 10.6rem;
    left: 50%;
    transform: translateX(-50%);
    width: 1.1rem;
    height: 11rem;
    border-radius: 0.3rem;
    background: var(--dark-color-very-light);
  }

  /* Left stage column matching FullBanner.svelte */
  .hero-stagecol {
    position: absolute;
    top: calc(var(--titlebar-clearance, 4.2rem) + 0.8rem);
    left: calc(var(--sidebar-minimised) + 3.4rem);
    bottom: 3.6rem;
    width: min(50rem, 42vw);
    z-index: 5;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    align-items: flex-start;
  }
  .hero-logo-slot {
    flex: 1 1 0;
    min-height: 0;
    width: 100%;
    max-width: 47.6rem;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-end;
    margin-bottom: 2.4rem;
  }
  .sk-logo {
    width: min(34rem, 84%);
    height: 7.4rem;
    border-radius: 0.6rem;
  }

  .hero-meta {
    flex-shrink: 0;
    width: 100%;
    max-width: 47.6rem;
    margin-bottom: 1.4rem;
  }
  .hero-facts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 1.2rem;
    min-height: 2.6rem;
  }
  .sk-fact {
    display: inline-block;
    height: 1.5rem;
    border-radius: 0.35rem;
  }
  .sk-fact-score { width: 4.6rem; }
  .sk-fact-studio { width: 9.8rem; }
  .sk-fact-format { width: 6.8rem; }
  .sk-fact-status { width: 6.2rem; }
  .hero-kicker {
    margin-top: 0.8rem;
  }
  .sk-kicker {
    display: block;
    width: min(24rem, 66%);
    height: 1.2rem;
    border-radius: 0.3rem;
  }

  .hero-desc {
    flex-shrink: 0;
    width: 100%;
    max-width: 47.6rem;
    margin-bottom: 2.4rem;
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
  }
  .sk-desc-line {
    width: 100%;
    height: 1.4rem;
    border-radius: 0.35rem;
  }
  .sk-desc-mid { width: 92%; }
  .sk-desc-short { width: 66%; }

  .hero-actions {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 1.3rem;
  }
  .hero-btn {
    height: 6rem;
    border-radius: 1rem;
  }
  .hero-btn-primary {
    min-width: 22.8rem;
  }
  .hero-btn-secondary {
    min-width: 19.2rem;
  }

  .hero-mobile-scrim,
  .hero-mobile-dashes {
    display: none;
  }

  @media (max-width: 1360px) {
    .hero-split {
      --spine-w: 4.2rem;
    }
    .hero-btn {
      height: 5.4rem;
    }
    .hero-btn-primary {
      min-width: 20rem;
    }
    .hero-btn-secondary {
      min-width: 17rem;
    }
  }
  @media (max-width: 1080px) {
    .hero-split {
      --spine-w: 3.6rem;
    }
    .hero-picture {
      left: 38vw;
    }
    .hero-stagecol {
      left: calc(var(--sidebar-minimised) + 2.4rem);
      width: min(44rem, 48vw);
    }
  }

  :global(:root.tv) .hero-split {
    --spine-w: 4.8rem;
  }
  :global(:root.tv) .hero-picture {
    left: clamp(44rem, 36.5vw, 60rem);
  }
  :global(:root.tv) .hero-stagecol {
    left: calc(var(--sidebar-minimised) + 4.4rem);
    width: min(50rem, 44vw);
  }
  :global(:root.tv) .hero-btn {
    border-radius: var(--base-border-radius, 0.4rem);
  }

  @media (pointer: coarse) {
    .hero-split {
      --spine-w: 5.6rem;
    }
  }

  @media (max-width: 768px) {
    .hero-picture {
      left: 0;
      -webkit-mask-image: none;
      mask-image: none;
    }
    .hero-art {
      right: 0;
      -webkit-mask-image: none;
      mask-image: none;
    }
    .hero-spines {
      display: none;
    }
    .hero-mobile-scrim {
      display: block;
      position: absolute;
      top: 0;
      right: 0;
      bottom: 0;
      left: 0;
      z-index: 2;
      pointer-events: none;
      background: linear-gradient(
        0deg,
        var(--dark-color, #17191c) 0%,
        rgba(23, 25, 28, 0.92) 34%,
        rgba(23, 25, 28, 0.56) 62%,
        rgba(23, 25, 28, 0.2) 100%
      );
    }
    .hero-stagecol {
      top: 6rem;
      left: 1.8rem;
      right: 1.8rem;
      bottom: 1.8rem;
      width: auto;
    }
    .hero-logo-slot {
      max-width: 100%;
      margin-bottom: 1.4rem;
    }
    .sk-logo {
      width: min(26rem, 78%);
      height: 5.2rem;
    }
    .hero-meta {
      max-width: 100%;
      margin-bottom: 1rem;
    }
    .hero-desc {
      margin-bottom: 1.4rem;
      gap: 0.7rem;
    }
    .sk-desc-short {
      display: none;
    }
    .hero-actions {
      width: 100%;
      gap: 1rem;
    }
    .hero-btn {
      flex: 1 1 0;
      min-width: 0;
      height: 4.8rem;
    }
    .hero-mobile-dashes {
      flex-shrink: 0;
      display: flex;
      gap: 0.6rem;
      width: 100%;
      margin-top: 1.2rem;
    }
    .mobile-dash {
      flex: 1;
      height: 0.3rem;
      border-radius: 0.2rem;
    }
  }

  :global(:root.phone) .hero-mobile-scrim {
    background: linear-gradient(
      0deg,
      var(--phone-bg, hsl(220, 12%, 7%)) 0%,
      hsla(220, 12%, 7%, 0.94) 36%,
      hsla(220, 12%, 7%, 0.45) 64%,
      hsla(220, 12%, 7%, 0.12) 100%
    ) !important;
  }
  :global(:root.phone) .hero-stagecol {
    top: max(18px, var(--safe-area-top, 0px)) !important;
    left: 16px !important;
    right: 16px !important;
    bottom: 14px !important;
  }
  :global(:root.phone) .hero-logo-slot {
    margin-bottom: 10px !important;
  }
  :global(:root.phone) .hero-meta {
    margin-bottom: 14px !important;
  }
  :global(:root.phone) .hero-desc {
    display: none !important;
  }
  :global(:root.phone) .hero-actions {
    gap: 10px !important;
  }
  :global(:root.phone) .hero-btn {
    height: 42px !important;
    border-radius: 8px !important;
  }
  :global(:root.phone) .hero-btn-primary {
    flex: 1.65 1 0 !important;
  }
  :global(:root.phone) .hero-btn-secondary {
    flex: 1 1 0 !important;
  }
</style>
