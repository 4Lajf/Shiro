<script>
  /** @type {number} */
  export let index = -1
</script>

<div class='notification-item shadow-lg position-relative d-flex align-items-center mx-20 my-5 p-5' class:mt-15={index === 0} aria-hidden='true'>
  <div class='rounded-5 d-flex justify-content-center align-items-center overflow-hidden mr-10 notification-icon-container'>
    <div class='skeloader sk-fill w-full h-full rounded-5' />
  </div>
  <div class='notification-content w-full mw-0 position-relative'>
    <div class='d-flex align-items-start'>
      <div class='skeloader sk-fill rounded sk-title' />
      <div class='ml-auto skeloader sk-fill rounded sk-btn flex-shrink-0' />
    </div>
    <div class='skeloader sk-fill rounded sk-msg' />
    <div class='d-flex justify-content-between align-items-center mt-8'>
      <div class='skeloader sk-fill rounded sk-time' />
      <div class='d-flex sk-badges'>
        <div class='skeloader sk-fill rounded sk-badge-lg' />
        <div class='skeloader sk-fill rounded sk-badge-sm' />
      </div>
    </div>
  </div>
</div>

<style>
  .notification-item {
    background-color: var(--dark-color-light);
    border-left: .4rem solid hsla(var(--white-color-hsl), 0.12);
    border-radius: .75rem;
  }
  .sk-fill {
    background: var(--dark-color-very-light);
  }
  .notification-icon-container {
    width: 6rem;
    height: 8rem;
    flex-shrink: 0;
  }
  .sk-title {
    width: min(30rem, 72%);
    height: 1.7rem;
    margin-top: 0.4rem;
  }
  .sk-btn {
    width: 3rem;
    height: 3rem;
  }
  .sk-msg {
    width: min(44rem, 86%);
    height: 1.2rem;
    margin-top: 0.7rem;
  }
  .mt-8 {
    margin-top: 0.8rem;
  }
  .sk-time {
    width: 6.5rem;
    height: 1.05rem;
  }
  .sk-badges {
    gap: 0.5rem;
  }
  .sk-badge-lg {
    width: 6.8rem;
    height: 1.9rem;
  }
  .sk-badge-sm {
    width: 3.6rem;
    height: 1.9rem;
  }
</style>
