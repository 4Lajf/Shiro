<div class='d-flex px-md-15 px-sm-10 px-5 py-10 position-relative content-visibility-auto justify-content-center full-card-ct'>
  <div class='card load-in m-0 p-0 overflow-hidden full-card'>
    <div class='skeloader poster-col' />
    <div class='card-body-col'>
      <div class='card-head'>
        <div class='skeloader sk-title' />
        <div class='skeloader sk-meta' />
      </div>
      <div class='sk-desc'>
        <div class='skeloader sk-line' />
        <div class='skeloader sk-line' />
        <div class='skeloader sk-line short' />
      </div>
      <div class='sk-genres'>
        <div class='skeloader sk-pill' />
        <div class='skeloader sk-pill narrow' />
      </div>
    </div>
  </div>
</div>

<style>
  .full-card {
    display: flex;
    flex-direction: row;
    width: min(52rem, 88vw) !important;
    height: 27rem !important;
    contain-intrinsic-height: 27rem;
    border-radius: 0.8rem;
    background: var(--dark-color-light);
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.07);
    box-shadow: none;
  }
  .poster-col {
    flex: none;
    height: 100%;
    aspect-ratio: 230 / 331;
    max-width: 38%;
    background: var(--dark-color-very-light);
  }
  .card-body-col {
    flex: 1 1 0;
    min-width: 0;
    height: 100%;
    display: flex;
    flex-direction: column;
    gap: 1.2rem;
    padding: 1.6rem 1.8rem 1.5rem;
  }
  .card-head {
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
  }
  .sk-title {
    width: 82%;
    height: 2.1rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
  }
  .sk-meta {
    width: 62%;
    height: 1.8rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
  }
  .sk-desc {
    display: flex;
    flex-direction: column;
    gap: 0.65rem;
  }
  .sk-line {
    width: 100%;
    height: 1.25rem;
    border-radius: 0.3rem;
    background: var(--dark-color-very-light);
  }
  .sk-line.short {
    width: 72%;
  }
  .sk-genres {
    margin-top: auto;
    display: flex;
    gap: 0.55rem;
  }
  .sk-pill {
    width: 7.4rem;
    height: 2.5rem;
    border-radius: 99rem;
    background: var(--dark-color-very-light);
  }
  .sk-pill.narrow {
    width: 6.2rem;
  }
  @media (max-width: 576px) {
    .card-body-col {
      padding: 1.3rem 1.4rem 1.2rem;
      gap: 0.9rem;
    }
  }
</style>
