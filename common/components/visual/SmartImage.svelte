<script context='module'>
  // One shared window 'online' listener instead of hundreds of per-image Svelte window listeners.
  const failedRetryCallbacks = new Set()
  let onlineListening = false
  function handleGlobalOnline () {
    for (const cb of [...failedRetryCallbacks]) cb()
  }
  function registerFailedRetry (cb) {
    failedRetryCallbacks.add(cb)
    if (!onlineListening && typeof window !== 'undefined') {
      onlineListening = true
      window.addEventListener('online', handleGlobalOnline)
    }
  }
  function unregisterFailedRetry (cb) {
    failedRetryCallbacks.delete(cb)
    if (onlineListening && failedRetryCallbacks.size === 0 && typeof window !== 'undefined') {
      onlineListening = false
      window.removeEventListener('online', handleGlobalOnline)
    }
  }
</script>
<script>
  import { onDestroy } from 'svelte'
  import { resolveImageSlot } from './resolveImageSlot.js'

  export let images = []
  export let hidden = false
  export let style = null
  export let color = null
  export let title = ''

  let index = 0
  let resolvedImages = []
  let failed = false
  let loading = false
  // A caller that passes `color` gets the app's skeleton while the image loads: the pulsing gray of every other skeleton, never the
  // show's cover colour (owner 2026-11-04). Once the real image paints it is dropped: under a hover zoom the scaled image's edge
  // let it show through as a thin outline (owner 2026-11-04, Seasonal poster at a narrow window).
  let painted = false
  // Callers pass a fresh array literal on every render (`images={[a, b]}`): starting over only when the list itself changes keeps a
  // poster from dropping back to the skeleton each time its card re-renders. A list holding functions or
  // promises cannot be compared, so it starts over as before.
  let listKey = null
  let filteredImages = []
  $: refreshImages(images)
  function refreshImages (list) {
    const all = Array.isArray(list) ? list : []
    const key = all.every((image) => !image || typeof image === 'string') ? all.filter(Boolean).join('\n') : Symbol('uncomparable')
    if (key === listKey) return
    listKey = key
    index = 0
    resolvedImages = []
    failed = false
    painted = false
    filteredImages = all.filter(Boolean)
  }
  let loadRun = 0
  $: loadNextImage(index, filteredImages)
  async function loadNextImage(index, filteredImages) {
    const run = ++loadRun
    loading = true
    let image = await resolveImageSlot(filteredImages, index)
    // The list or the slot moved on while this one was being worked out: its answer no longer belongs here.
    if (run !== loadRun) return
    if (typeof image === 'string' && image.includes('/cover/') && image.endsWith('/default.jpg')) image = 'no_image_cover.jpg'
    resolvedImages[index] = image
    loading = false
    // Nothing to show in this slot: on to the next one, without asking for an address that cannot exist.
    if (!image) handleError()
  }
  function handleError() {
    if (loading) return
    if (index < filteredImages.filter(Boolean).length - 1) index += 1
    else failed = true
  }
  // Every address failed (the connection was away at that moment): tried again from the first one when the connection is
  // back. It stayed hidden until the card was drawn anew (owner 2026-11-11: nothing final in silence).
  function retryWhenBack () {
    if (!failed) return
    failed = false
    painted = false
    resolvedImages = []
    index = 0
    filteredImages = [...filteredImages]
  }
  function validate(event) {
    const image = event.target
    if (/ytimg\.com|youtube\.com|youtube-nocookie\.com|youtu\.be/i.test(image.currentSrc || image.src) && image.naturalWidth === 120 && image.naturalHeight === 90) return handleError()
    // The 1x1 loading placeholder fires load too; only a real image ends the skeleton.
    if (!String(image.currentSrc || image.src).startsWith('data:')) painted = true
  }
  $: if (failed) registerFailedRetry(retryWhenBack)
  else unregisterFailedRetry(retryWhenBack)
  onDestroy(() => unregisterFailedRetry(retryWhenBack))
</script>
<img
    class={($$restProps.class ? $$restProps.class.split(' ').filter(_class => (_class !== 'cover-rotated' && _class !== 'cr-380' && _class !== 'cr-400') || !resolvedImages[index]?.includes('404')).join(' ') : '') + (color && !painted ? ' skeleton-img' : '')}
    style={style || null}
    class:d-none={hidden || failed}
    on:error={handleError}
    on:load={validate}
    alt='preview'
    title={title}
    draggable='false'
    loading='lazy'
    decoding='async'
    referrerpolicy='no-referrer'
    src={(!hidden && !failed) ? (loading || !resolvedImages[index] ? 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' : resolvedImages[index]) : ''}
/>