<script>
  import { persisted } from 'svelte-persisted-store'
  import { SUPPORTS } from '@/modules/support.js'
  import { ELECTRON, COMMON } from '@/modules/bridge.js'
  import { onMount } from 'svelte'
  export let primary = true

  const debug = persisted('debug', '', { serializer: { parse: e => e, stringify: e => e } })
  let fullScreen = false

  // Leaf / inline tags that cannot own a scroll container — skipping them avoids thousands of layout reads per DOM update.
  const NON_SCROLL_TAGS = new Set([
    'SVG', 'PATH', 'CIRCLE', 'RECT', 'LINE', 'POLYGON', 'POLYLINE', 'G', 'DEFS', 'USE', 'SYMBOL',
    'IMG', 'PICTURE', 'SOURCE', 'TRACK', 'VIDEO', 'AUDIO', 'CANVAS', 'BR', 'HR',
    'SPAN', 'B', 'I', 'STRONG', 'EM', 'SMALL', 'SUB', 'SUP', 'ABBR', 'TIME', 'LABEL',
    'INPUT', 'OPTION', 'LINK', 'STYLE', 'SCRIPT', 'META'
  ])

  const knownScrollables = new Set()

  function inspectScrollCandidates (candidates, barHeight, updates) {
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i]
      if (!(el instanceof HTMLElement) || !el.isConnected || NON_SCROLL_TAGS.has(el.tagName)) continue
      if (el.scrollHeight > el.clientHeight && getComputedStyle(el).overflowY !== 'visible') {
        knownScrollables.add(el)
        const offset = Math.max(0, barHeight - el.getBoundingClientRect().top)
        const nextVal = offset ? `${offset}px` : '0px'
        if (el.style.getPropertyValue('--scrollbar-title-offset') !== nextVal) {
          updates.push([el, nextVal])
        }
      }
    }
  }

  function tagScrollbarOffsets (roots = null, ancestors = null) {
    if (!document.body) return
    const barHeight = Math.max(32, Math.ceil(document.querySelector('.navbar')?.getBoundingClientRect().height || 32))
    const updates = []
    if (!roots && !ancestors) {
      knownScrollables.clear()
      inspectScrollCandidates(document.body.getElementsByTagName('*'), barHeight, updates)
    } else {
      // Re-measure already-known connected scrollables + mutation target ancestors + newly added subtrees.
      const toCheck = []
      for (const el of knownScrollables) {
        if (!el.isConnected) knownScrollables.delete(el)
        else toCheck.push(el)
      }
      const seen = new Set(toCheck)
      if (ancestors) {
        for (const el of ancestors) {
          if (el instanceof HTMLElement && el.isConnected && !seen.has(el)) {
            seen.add(el)
            toCheck.push(el)
          }
        }
      }
      if (roots) {
        for (const root of roots) {
          if (!(root instanceof HTMLElement) || !root.isConnected) continue
          if (!seen.has(root)) { seen.add(root); toCheck.push(root) }
          const descendants = root.getElementsByTagName('*')
          for (let i = 0; i < descendants.length; i++) {
            const el = descendants[i]
            if (!seen.has(el)) { seen.add(el); toCheck.push(el) }
          }
        }
      }
      inspectScrollCandidates(toCheck, barHeight, updates)
    }
    // Phase 2 (write-only): apply changed custom properties in one batch.
    for (let i = 0; i < updates.length; i++) {
      updates[i][0].style.setProperty('--scrollbar-title-offset', updates[i][1])
    }
  }

  onMount(() => {
    ELECTRON.isFullScreen().then(isFullScreen => {
      fullScreen = isFullScreen
      ELECTRON.onFullScreen((isFullScreen) => (fullScreen = isFullScreen))
    })
    if (!SUPPORTS.isAndroid && !SUPPORTS.isWebOS) {
      let pendingFrame = 0
      let needsFullScan = false
      let needsKnownRecheck = false
      const MAX_PENDING_NODES = 500
      const pendingRoots = new Set()
      const pendingAncestors = new Set()
      const flushTag = () => {
        pendingFrame = 0
        if (needsFullScan) {
          needsFullScan = false
          needsKnownRecheck = false
          pendingRoots.clear()
          pendingAncestors.clear()
          tagScrollbarOffsets(null, null)
        } else if (pendingRoots.size || pendingAncestors.size || needsKnownRecheck) {
          needsKnownRecheck = false
          const roots = [...pendingRoots]
          const ancestors = [...pendingAncestors]
          pendingRoots.clear()
          pendingAncestors.clear()
          tagScrollbarOffsets(roots, ancestors)
        }
      }
      const scheduleFull = () => {
        needsFullScan = true
        pendingRoots.clear()
        pendingAncestors.clear()
        if (!pendingFrame) pendingFrame = requestAnimationFrame(flushTag)
      }
      const onMutate = (records) => {
        if (!needsFullScan) {
          for (let i = 0; i < records.length; i++) {
            const rec = records[i]
            if (rec.removedNodes.length) needsKnownRecheck = true
            if (rec.addedNodes.length) {
              // Ancestors of inserted content may newly overflow and become scrollable without being re-inserted.
              for (let cur = rec.target; cur && cur !== document.documentElement; cur = cur.parentElement) {
                if (cur instanceof HTMLElement && !NON_SCROLL_TAGS.has(cur.tagName)) pendingAncestors.add(cur)
              }
            }
            const added = rec.addedNodes
            for (let j = 0; j < added.length; j++) {
              const node = added[j]
              // Queue any added HTMLElement so scrollable descendants inside inline wrappers (e.g. <span>) are still scanned.
              if (node instanceof HTMLElement) pendingRoots.add(node)
            }
            if (pendingRoots.size + pendingAncestors.size > MAX_PENDING_NODES) {
              // Cap retained DOM references when hidden to tray where rAF may pause.
              needsFullScan = true
              pendingRoots.clear()
              pendingAncestors.clear()
              break
            }
          }
        }
        if ((needsFullScan || needsKnownRecheck || pendingRoots.size || pendingAncestors.size) && !pendingFrame) {
          pendingFrame = requestAnimationFrame(flushTag)
        }
      }
      tagScrollbarOffsets(null, null)
      const observer = new MutationObserver(onMutate)
      observer.observe(document.body, { childList: true, subtree: true })
      window.addEventListener('resize', scheduleFull)
      return () => {
        if (pendingFrame) cancelAnimationFrame(pendingFrame)
        knownScrollables.clear()
        observer.disconnect()
        window.removeEventListener('resize', scheduleFull)
      }
    }
  })
</script>

<div class='w-full z-101 navbar bg-transparent border-0 p-0 d-none draggable' class:d-flex={!SUPPORTS.isAndroid && !SUPPORTS.isWebOS && !fullScreen} class:position-absolute={!primary} class:ml-sb={!SUPPORTS.isAndroid && !SUPPORTS.isWebOS && primary && (COMMON.getPlatformInfo().platform !== 'darwin' || fullScreen)}>
  <div class='controls-container d-none position-absolute top-0 {COMMON.getPlatformInfo().platform !== `darwin` ? `right-0 ${COMMON.getPlatformInfo().platform === `win32` ? `right-width-win` : `right-width-linux`}` : `left-0 left-width`} h-full' class:mr-sb={!SUPPORTS.isAndroid && !SUPPORTS.isWebOS && primary && COMMON.getPlatformInfo().platform !== 'darwin'} class:d-flex={!SUPPORTS.isAndroid && !SUPPORTS.isWebOS && !fullScreen}/>
</div>
<div class='z-100 position-absolute pointer-events-none' style="top: 0; right: var(--safe-area-navigation-right); overflow: hidden; width: 18rem; height: 18rem;">
  <div class='ribbon text-center font-size-16 font-weight-bold' class:d-none={!$debug}>DEBUG</div>
</div>

<style>
  .ribbon {
    transform: translate(29.3%) rotate(45deg);
    background: var(--accent-color);
    box-shadow: 0 0 0 10rem var(--accent-color);
    clip-path: inset(0 -100%);
    opacity: 0.7;
    transform-origin: 0 0;
  }
  .draggable {
    -webkit-app-region: drag;
    color: var(--dm-muted-text-color);
    font-size: 11.2px;
    width: calc(env(titlebar-area-width, 100%) - 1px);
  }
  .navbar {
    left: unset !important;
    --navbar-height: var(--titlebar-height, max(env(titlebar-area-height, 28px), 32px));
  }
  @media (pointer: none), (pointer: coarse) {
    .navbar {
      display: none !important;
      height: 0;
    }
  }
  .controls-container {
    -webkit-app-region: no-drag;
    backdrop-filter: blur(8px);
    background: hsla(var(--dark-color-hsl), 0.28);
  }
  :global(:root.tv) .controls-container {
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }
  .ml-sb {
    margin-left: var(--sidebar-width);
  }
  .mr-sb {
    margin-right: var(--sidebar-width);
  }
  .right-width-win {
    width: 137px;
  }
  .right-width-linux {
    width: 97px;
  }
  .left-width {
    width: 67px;
    border-bottom-right-radius: var(--rounded-2-border-radius);
  }
</style>