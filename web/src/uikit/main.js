import '@fontsource-variable/nunito'
import { SCENES } from './fixtures.js'
import { installUikitFetch } from './mockFetch.js'

const params = new URLSearchParams(location.search)
const frameSceneId = params.get('frame')

if (frameSceneId) {
  const scene = SCENES.find((s) => s.id === frameSceneId)
  if (frameSceneId === 'adult-gate') {
    try { sessionStorage.removeItem('ari-adult-confirmed') } catch {}
  }
  installUikitFetch(frameSceneId)
  if (scene?.kind === 'gallery') {
    const { default: GalleryScene } = await import('./GalleryScene.svelte')
    new GalleryScene({ target: document.body, props: { sceneId: frameSceneId } })
  } else {
    if (scene?.hash && location.hash !== scene.hash) {
      history.replaceState(null, '', `${location.pathname}${location.search}${scene.hash}`)
    }
    const { default: App } = await import('../App.svelte')
    new App({ target: document.body })
  }
} else {
  const { default: UIKitShell } = await import('./UIKitShell.svelte')
  new UIKitShell({ target: document.body })
}
