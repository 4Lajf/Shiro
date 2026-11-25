<script>
  /**
   * Local-only UI Kit shell for the standalone Anime Release Index (`http://localhost:5180/uikit`).
   * Renders every real app state inside a resizable viewport frame so real CSS breakpoints,
   * sticky bars, bottom sheets, context menus, and modals behave identically to the live app.
   */
  import { onMount } from 'svelte'
  import { SCENES } from './fixtures.js'

  const VIEWPORTS = [
    { id: 'full', label: 'Full', width: null },
    { id: '1280', label: 'Desktop 1280', width: 1280 },
    { id: '728', label: 'Tablet 728', width: 728 },
    { id: '390', label: 'Phone 390', width: 390 }
  ]

  const groups = []
  for (const s of SCENES) {
    let g = groups.find((x) => x.name === s.group)
    if (!g) { g = { name: s.group, items: [] }; groups.push(g) }
    g.items.push(s)
  }

  function readHashState () {
    const params = new URLSearchParams(location.hash.replace(/^#/, ''))
    const sc = params.get('scene')
    const vp = params.get('vp')
    return {
      sceneId: SCENES.some((s) => s.id === sc) ? sc : 'rich-show',
      vpId: VIEWPORTS.some((v) => v.id === vp) ? vp : 'full'
    }
  }

  const init = readHashState()
  let activeId = init.sceneId
  let vpId = init.vpId
  let reloadKey = 0

  $: activeScene = SCENES.find((s) => s.id === activeId) || SCENES[0]
  $: activeVp = VIEWPORTS.find((v) => v.id === vpId) || VIEWPORTS[0]
  $: frameSrc = `/uikit.html?frame=${encodeURIComponent(activeScene.id)}&k=${reloadKey}${activeScene.hash || ''}`

  function syncHash () {
    const next = `#scene=${encodeURIComponent(activeId)}&vp=${encodeURIComponent(vpId)}`
    if (location.hash !== next) history.replaceState(null, '', next)
  }

  function selectScene (id) {
    activeId = id
    syncHash()
  }

  function selectVp (id) {
    vpId = id
    syncHash()
  }

  onMount(() => {
    const onHash = () => {
      const s = readHashState()
      activeId = s.sceneId
      vpId = s.vpId
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  })
</script>

<div class='kit'>
  <aside class='nav'>
    <div class='nav-head'>
      <div class='nav-title-row'>
        <h1>Release Index</h1>
        <span class='dev-pill'>Local UI Kit</span>
      </div>
      <p>Every UI state rendered with the real components &amp; fixture data.</p>
    </div>

    <div class='nav-scroll'>
      {#each groups as group (group.name)}
        <div class='nav-group'>
          <div class='nav-group-title'>{group.name}</div>
          {#each group.items as item (item.id)}
            <button
              type='button'
              class='nav-item'
              class:active={activeId === item.id}
              on:click={() => selectScene(item.id)}
            >
              {item.label}
            </button>
          {/each}
        </div>
      {/each}
    </div>

    <div class='nav-foot'>
      <a href='/' target='_blank' rel='noopener noreferrer'>Open live index ↗</a>
    </div>
  </aside>

  <div class='stage'>
    <header class='stage-bar'>
      <div class='stage-info'>
        <span class='stage-name'>{activeScene.label}</span>
        <span class='stage-desc'>{activeScene.desc}</span>
      </div>

      <div class='stage-controls'>
        <div class='vp-seg' role='group' aria-label='Viewport size'>
          {#each VIEWPORTS as vp (vp.id)}
            <button
              type='button'
              class:active={vpId === vp.id}
              on:click={() => selectVp(vp.id)}
            >
              {vp.label}
            </button>
          {/each}
        </div>
        <button type='button' class='reload-btn' title='Reload scene' on:click={() => { reloadKey += 1 }}>
          Reload
        </button>
      </div>
    </header>

    <div class='canvas' class:constrained={!!activeVp.width}>
      <div class='frame-shell' style={activeVp.width ? `width: ${activeVp.width}px;` : 'width: 100%;'}>
        {#key `${activeScene.id}:${reloadKey}`}
          <iframe
            title={`UI Kit Preview — ${activeScene.label}`}
            src={frameSrc}
          ></iframe>
        {/key}
      </div>
    </div>
  </div>
</div>

<style>
  :global(html), :global(body) {
    margin: 0;
    padding: 0;
    height: 100%;
    overflow: hidden;
    background: #141518;
    color: #ecebe7;
    font-family: 'Nunito Variable', 'Nunito', system-ui, -apple-system, sans-serif;
    -webkit-font-smoothing: antialiased;
  }

  .kit {
    display: flex;
    height: 100vh;
    width: 100vw;
    overflow: hidden;
  }

  .nav {
    width: 248px;
    flex: none;
    display: flex;
    flex-direction: column;
    background: #18191d;
    border-right: 1px solid rgba(255, 255, 255, 0.08);
  }
  .nav-head {
    padding: 16px 16px 12px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.06);
  }
  .nav-title-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .nav-head h1 {
    margin: 0;
    font-size: 15.5px;
    font-weight: 800;
    letter-spacing: -0.01em;
  }
  .dev-pill {
    padding: 2px 7px;
    border-radius: 6px;
    font-size: 10.5px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    background: rgba(96, 165, 250, 0.16);
    color: #93c5fd;
  }
  .nav-head p {
    margin: 6px 0 0;
    font-size: 12px;
    line-height: 1.4;
    color: #9d9ea1;
  }

  .nav-scroll {
    flex: 1 1 auto;
    overflow-y: auto;
    padding: 10px 10px 18px;
  }
  .nav-group {
    margin-bottom: 14px;
  }
  .nav-group-title {
    padding: 6px 8px 4px;
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: #7c7d82;
  }
  .nav-item {
    display: block;
    width: 100%;
    text-align: left;
    border: 0;
    border-radius: 8px;
    padding: 7px 10px;
    background: transparent;
    color: #c8c8c4;
    font: inherit;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    transition: background 90ms ease, color 90ms ease;
  }
  .nav-item:hover {
    background: rgba(255, 255, 255, 0.06);
    color: #ecebe7;
  }
  .nav-item.active {
    background: rgba(96, 165, 250, 0.18);
    color: #dbeafe;
  }

  .nav-foot {
    padding: 10px 14px;
    border-top: 1px solid rgba(255, 255, 255, 0.06);
  }
  .nav-foot a {
    font-size: 12.5px;
    font-weight: 600;
    color: #adada9;
    text-decoration: none;
  }
  .nav-foot a:hover { color: #ecebe7; }

  .stage {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .stage-bar {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 10px 18px;
    background: #18191d;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  }
  .stage-info {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .stage-name {
    font-size: 14px;
    font-weight: 700;
    color: #ecebe7;
  }
  .stage-desc {
    font-size: 12px;
    color: #9d9ea1;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .stage-controls {
    flex: none;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .vp-seg {
    display: inline-flex;
    padding: 3px;
    border-radius: 9px;
    background: #23242a;
    gap: 2px;
  }
  .vp-seg button {
    border: 0;
    border-radius: 6px;
    padding: 5px 10px;
    background: transparent;
    color: #adada9;
    font: inherit;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .vp-seg button:hover { color: #ecebe7; }
  .vp-seg button.active {
    background: rgba(255, 255, 255, 0.14);
    color: #ecebe7;
  }
  .reload-btn {
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 8px;
    padding: 6px 11px;
    background: #23242a;
    color: #ecebe7;
    font: inherit;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .reload-btn:hover { background: #2d2f36; }

  .canvas {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    display: flex;
    justify-content: center;
    background: #121316;
  }
  .canvas.constrained {
    padding: 18px;
  }
  .frame-shell {
    height: 100%;
    max-width: 100%;
    flex: none;
    background: #1c1d21;
  }
  .canvas.constrained .frame-shell {
    border-radius: 12px;
    overflow: hidden;
    border: 1px solid rgba(255, 255, 255, 0.1);
    box-shadow: 0 20px 50px rgba(0, 0, 0, 0.5);
  }
  iframe {
    display: block;
    width: 100%;
    height: 100%;
    border: 0;
    background: #1c1d21;
  }

  @media (max-width: 900px) {
    .kit { flex-direction: column; }
    .nav {
      width: 100%;
      max-height: 190px;
      border-right: 0;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }
    .nav-scroll {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      padding: 8px;
    }
    .nav-group { display: contents; }
    .nav-group-title { display: none; }
    .nav-item { width: auto; padding: 5px 9px; font-size: 12px; }
    .nav-foot { display: none; }
    .stage-bar { flex-wrap: wrap; gap: 8px; }
  }
</style>
