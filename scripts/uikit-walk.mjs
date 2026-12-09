// The UI Kit walk (R7, his choice U8 of 14 Nov: "Do that walk as part of the UI Kit work and show me what fails"; R339): a
// DEVELOPMENT build of the app (the UI Kit exists only there) is started with a new temp profile and its own temp folder, the UI Kit
// is opened from the side bar, and every scene of its side list (made from common/routes/showcase/scenes.js) and every state
// button of each scene is visited. At each place:
//  - repeated labels: common/routes/showcase/walkChecks.mjs (repeatedLabels), on every card, row, dialog or menu of the scene;
//  - presses with no visible change: every enabled button of the scene's own area (not the kit's side list or its state buttons)
//    is pressed once; when the page's signature (walkChecks.mjs pageSignature) is the same 1 s later, it is listed with a picture.
//    Escape is pressed after each press and the scene and state are opened again. A window, menu or panel the press left open
//    (the show's details window, a right-click menu, the downloads panel over the kit) that Escape does not take away goes by
//    reloading the page and opening the kit, the scene and the state again, so the next press lands on the scene and not on what
//    the last one opened; a scene or state that cannot be opened is tried once more after a reload;
//  - page questions: a press that raises a page question (a confirm, alert or prompt, such as the Library's "Clear local downloads
//    for …?") gets Cancel at once (the page answers nothing while one is open; Cancel so nothing is cleared), and each is listed.
// Writes walk.json and walk.md (each failure by scene, state, element and words, with its picture) into --shots.
// Exit 0 when the walk ran (failures or not; they are its report), 3 when it could not start or reached no scene, 4 on its time
// limit (from cdp.mjs).
//
// usage: node scripts/uikit-walk.mjs --build <development build dir> --shots <dir> [--max-presses 40] [--commit <sha>]
//        [--scenes "<scene>,<scene>"]   only these scenes of the side list (a walk split into shorter runs)
// It drives the build with the PC's look helper (handbook 04, job f): SHIRU_CDP=<file URL of cdp.mjs>, by default the main
// checkout's file:///D:/Projekty/Shiru/.local/scripts/cdp.mjs. A look: run by the coordinator under the PC lock.
import { existsSync, mkdirSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { collectBoxes, pageSignature, repeatedIn, reportMarkdown } from '../common/routes/showcase/walkChecks.mjs'

const localCdpPath = new URL('../.local/scripts/cdp.mjs', import.meta.url)
const CDP = process.env.SHIRU_CDP || (existsSync(localCdpPath) ? pathToFileURL(localCdpPath).href : new URL('./cdp-helper.mjs', import.meta.url).href)
const { launch, sleep, maxRunTime } = await import(CDP)

// 45 minutes: with every scene reachable, the whole kit (15 scenes, up to 40 presses a state) took more than 20 (the look of 20 Nov
// 08:03 reached its 11th scene at 20 minutes).
maxRunTime(45 * 60_000, '(uikit-walk)')
const argv = process.argv.slice(2)
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d }
const BUILD = arg('--build')
const SHOTS = arg('--shots')
const MAX_PRESSES = Number(arg('--max-presses', '40'))
// --scenes "Library,Seasonal": walk only these scenes of the side list (by their words), so a walk can be split into PC runs of
// 30 minutes or less (the whole kit took 35: the look of 20 Nov 08:28). Left out: every scene.
const ONLY = arg('--scenes') ? arg('--scenes').split(',').map((s) => s.trim()).filter(Boolean) : null
if (!BUILD || !SHOTS) { console.error('usage: node scripts/uikit-walk.mjs --build <development build dir> --shots <dir>'); process.exit(3) }
mkdirSync(SHOTS, { recursive: true })

const out = { at: new Date().toString(), commit: arg('--commit', ''), scenes: [], repeated: [], silent: [], questions: [], notes: [] }
const note = (s) => { out.notes.push(s); console.error(`note ${s}`) }
// Its own temp folder: otherwise the download folder is D:\tmp\webtorrent, which holds real files on this PC (handbook 04 f, step 5).
const OWN_TMP = mkdtempSync(join(tmpdir(), 'shiru-uikit-walk-'))
// NODE_ENV development: launch() sets production unless told, and the side bar shows the UI Kit only in development.
const A = await launch(BUILD, { cwd: OWN_TMP, env: { TMP: OWN_TMP, TEMP: OWN_TMP, NODE_ENV: 'development' } })
// A page question blocks the page: every press, picture and read after it gets no answer. Cancel it at once and list it.
let pressing = null
A.on((m) => {
  if (m.method !== 'Page.javascriptDialogOpening') return
  out.questions.push({ where: pressing?.where || '(not during a press)', button: pressing?.button || '', type: m.params.type, words: String(m.params.message || '').replace(/\s+/g, ' ').slice(0, 200) })
  A.send('Page.handleJavaScriptDialog', { accept: false }).catch((e) => note(`a page question could not be cancelled: ${e.message}`))
})
await A.send('Page.enable')

let pics = 0
async function picture (name) {
  const file = `${String(++pics).padStart(3, '0')}-${name.replace(/[^\w-]+/g, '-').slice(0, 60)}.png`
  try { await A.shot(join(SHOTS, file)); return file } catch (e) { note(`no picture ${file}: ${e.message}`); return null }
}
const esc = async () => {
  for (const type of ['keyDown', 'keyUp']) await A.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await sleep(300)
}
// The element is in view and nothing is over its middle.
const ownAt = (find) => `(() => { const e = ${find}; if (!e) return false; e.scrollIntoView({ block: 'nearest', behavior: 'instant' }); const r = e.getBoundingClientRect(); const t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!t && e.contains(t) })()`
// The app's downloads panel, open, lies over the lower half of the kit's side list (the look of 20 Nov 09:41: "Hover texts" was
// under it, so its press opened nothing); its bar closes it.
const OPEN_DRAWER_BAR = `document.querySelector('.download-drawer.expanded .drawer-bar')`
const clickText = async (selector, text) => {
  const find = `[...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.trim() === ${JSON.stringify(text)} && e.getBoundingClientRect().width > 0)`
  if (!await A.ev(ownAt(find))) {
    const bar = await A.at(OPEN_DRAWER_BAR)
    if (bar) { await A.mouse(bar); await sleep(700) }
  }
  const p = await A.at(find)
  if (!p) return false
  await A.mouse(p)
  await sleep(700)
  return true
}
const signature = () => A.ev(`(${pageSignature.toString()})(document)`)
const SCENE_BUTTONS = `[...document.querySelectorAll('.showcase-main .scene-body button:not([disabled])')].filter((b) => b.getBoundingClientRect().width > 0)`
// Windows and menus open on the page (the show's details window, a right-click menu, a dialog): counted before and after a press.
const OPEN_OVERLAYS = `[...document.querySelectorAll('.modal.show, [role=dialog], dialog[open]')].filter((e) => e.getBoundingClientRect().width > 0).length`
// The kit can be pressed: the middle of its side list and of its scene area are the kit's own, not something over them (the
// downloads panel a press opened covered both: the look of 20 Nov 07:45 then opened no later scene). False when the kit is gone.
const KIT_CLEAR = `(() => {
  const own = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); if (r.width <= 0 || r.height <= 0) return false; const t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!t && el.contains(t) }
  return own(document.querySelector('.showcase-nav')) && own(document.querySelector('.showcase-main'))
})()`
const openKit = async () => {
  await A.waitFor?.(`!!document.querySelector('nav, .sidebar, [class*=nav]')`, 60_000)
  await sleep(4000)
  const ok = await clickText('a, button, [role=button], .nav-link, div', 'UI Kit')
  if (ok) await sleep(1500)
  return ok
}
// Back to the scene and state after a press. What the press left open or over the kit (a window, a menu, a panel) and Escape
// did not take away goes with a reload. `place` is how the scene and state were before any press: { overlays, clear }.
const backTo = async (scene, state, where, button, place) => {
  const back = async () => {
    const left = (await A.ev(OPEN_OVERLAYS)) > place.overlays
    const covered = place.clear && !(await A.ev(KIT_CLEAR))
    return !left && !covered
  }
  await esc()
  await clickText('.showcase-nav .nav-item', scene)
  if (state) await clickText('.scene-toolbar .state-chip', state)
  if (await back()) return
  await esc(); await esc()
  if (await back()) return
  note(`${where}: "${button}" left a window, menu or panel open over the kit that Escape did not close; the page was reloaded before the next press`)
  await A.send('Page.reload')
  await sleep(3000)
  if (!await openKit()) throw new Error('the UI Kit could not be opened again after a reload')
  await clickText('.showcase-nav .nav-item', scene)
  if (state) await clickText('.scene-toolbar .state-chip', state)
  await sleep(800)
  if (!await back()) note(`${where}: after the reload the kit is still covered; the next presses may not land on the scene`)
}

// The report so far, written after every state too: a walk stopped by its time limit still leaves what it saw.
const save = () => {
  writeFileSync(join(SHOTS, 'walk.json'), JSON.stringify(out, null, 1))
  writeFileSync(join(SHOTS, 'walk.md'), reportMarkdown(out))
}
// Opens a scene (and a state) from its button; when that fails, the page is reloaded and it is tried once more.
const reach = async (scene, state) => {
  const once = async () => (await clickText('.showcase-nav .nav-item', scene)) && (!state || await clickText('.scene-toolbar .state-chip', state))
  if (await once()) return true
  await A.send('Page.reload')
  await sleep(3000)
  if (!await openKit()) return false
  return once()
}

try {
  if (!await openKit()) {
    note('no "UI Kit" item in the side bar: not a development build?')
    process.exitCode = 3
  } else {
    const all = (await A.ev(`[...document.querySelectorAll('.showcase-nav .nav-item')].map((b) => b.textContent.trim())`)) || []
    if (!all.length) { note('the UI Kit opened but its side list named no scene'); process.exitCode = 3 }
    for (const s of ONLY || []) if (!all.includes(s)) note(`scene "${s}" (asked by --scenes) is not in the side list`)
    const scenes = ONLY ? all.filter((s) => ONLY.includes(s)) : all
    if (ONLY) out.only = ONLY
    // The scene's own toolbar title: its state buttons are read only once the last scene's toolbar is gone (Hover texts was read
    // with Pop-up messages' six state buttons still on screen: the look of 20 Nov 08:28).
    const TITLE = `(document.querySelector('.scene-toolbar .font-weight-bold')?.textContent || '').trim()`
    let lastTitle = null
    for (const scene of scenes) {
      if (!await reach(scene, '')) { note(`scene "${scene}" could not be opened, also after a reload`); continue }
      if (lastTitle !== null && (await A.waitFor(`${TITLE} !== ${JSON.stringify(lastTitle)}`, 8000)) == null) note(`scene "${scene}": its toolbar still showed "${lastTitle}" after 8 s`)
      lastTitle = await A.ev(TITLE)
      const states = (await A.ev(`[...document.querySelectorAll('.scene-toolbar .state-chip')].map((b) => b.textContent.trim())`)) || []
      out.scenes.push({ scene, states })
      for (const state of states.length ? states : ['']) {
        if (state && !await reach(scene, state)) { note(`${scene}: state "${state}" could not be opened, also after a reload`); continue }
        await sleep(800)
        const where = `${scene}${state ? ` / ${state}` : ''}`
        const boxes = (await A.ev(`(${collectBoxes.toString()})(document.querySelector('.showcase-main .scene-body') || document.body)`)) || []
        const repeated = repeatedIn(where, boxes)
        if (repeated.length) {
          const file = await picture(`repeated-${where}`)
          for (const r of repeated) out.repeated.push({ ...r, picture: file })
        }
        const buttons = (await A.ev(`${SCENE_BUTTONS}.map((b, i) => ({ i, words: (b.innerText || b.getAttribute('aria-label') || b.title || '').trim().slice(0, 60) }))`)) || []
        if (buttons.length > MAX_PRESSES) note(`${where}: ${buttons.length} buttons, only the first ${MAX_PRESSES} pressed`)
        const place = { overlays: await A.ev(OPEN_OVERLAYS), clear: await A.ev(KIT_CLEAR) }
        for (const b of buttons.slice(0, MAX_PRESSES)) {
          const before = await signature()
          const p = await A.at(`${SCENE_BUTTONS}[${b.i}]`)
          if (!p) continue
          pressing = { where, button: b.words || '(no words)' }
          const asked = out.questions.length
          await A.mouse(p)
          await sleep(1000)
          pressing = null
          const after = await signature()
          // A press that raised a page question did something visible (the question), even when Cancel left the page as it was.
          if (before === after && out.questions.length === asked) {
            const file = await picture(`silent-${where}-${b.words}`)
            out.silent.push({ where, button: b.words || '(no words)', picture: file })
          }
          await backTo(scene, state, where, b.words || '(no words)', place)
        }
        save()
      }
    }
  }
} catch (e) {
  note(`walk stopped: ${e.message}`)
  process.exitCode = 3
} finally {
  save()
  console.log(`WALK scenes=${out.scenes.length} repeated=${out.repeated.length} silent=${out.silent.length} questions=${out.questions.length} report=${join(SHOTS, 'walk.md')}`)
  await A.stop()
}
