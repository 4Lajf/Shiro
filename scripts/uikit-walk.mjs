// The UI Kit walk (R7, his choice U8 of 14 Nov: "Do that walk as part of the UI Kit work and show me what fails"; R339): a
// DEVELOPMENT build of the app (the UI Kit exists only there) is started with a new temp profile and its own temp folder, the UI Kit
// is opened from the side bar, and every scene of its side list (made from common/routes/showcase/scenes.js) and every state
// button of each scene is visited. At each place:
//  - repeated labels: common/routes/showcase/walkChecks.mjs (repeatedLabels), on every card, row, dialog or menu of the scene;
//  - presses with no visible change: every enabled button of the scene's own area (not the kit's side list or its state buttons)
//    is pressed once; when the page's signature (walkChecks.mjs pageSignature) is the same 1 s later, it is listed with a picture.
//    Escape is pressed after each press and the scene and state are opened again.
// Writes walk.json and walk.md (each failure by scene, state, element and words, with its picture) into --shots.
// Exit 0 when the walk ran (failures or not; they are its report), 3 when it could not start or reached no scene, 4 on its time
// limit (from cdp.mjs).
//
// usage: node scripts/uikit-walk.mjs --build <development build dir> --shots <dir> [--max-presses 40] [--commit <sha>]
// It drives the build with the PC's look helper (handbook 04, job f): SHIRU_CDP=<file URL of cdp.mjs>, by default the main
// checkout's file:///D:/Projekty/Shiru/.local/scripts/cdp.mjs. A look: run by the coordinator under the PC lock.
import { mkdirSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { collectBoxes, pageSignature, repeatedIn, reportMarkdown } from '../common/routes/showcase/walkChecks.mjs'

const CDP = process.env.SHIRU_CDP || 'file:///D:/Projekty/Shiru/.local/scripts/cdp.mjs'
const { launch, sleep, maxRunTime } = await import(CDP)

maxRunTime(20 * 60_000, '(uikit-walk)')
const argv = process.argv.slice(2)
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d }
const BUILD = arg('--build')
const SHOTS = arg('--shots')
const MAX_PRESSES = Number(arg('--max-presses', '40'))
if (!BUILD || !SHOTS) { console.error('usage: node scripts/uikit-walk.mjs --build <development build dir> --shots <dir>'); process.exit(3) }
mkdirSync(SHOTS, { recursive: true })

const out = { at: new Date().toString(), commit: arg('--commit', ''), scenes: [], repeated: [], silent: [], notes: [] }
const note = (s) => { out.notes.push(s); console.error(`note ${s}`) }
// Its own temp folder: otherwise the download folder is D:\tmp\webtorrent, which holds real files on this PC (handbook 04 f, step 5).
const OWN_TMP = mkdtempSync(join(tmpdir(), 'shiru-uikit-walk-'))
// NODE_ENV development: launch() sets production unless told, and the side bar shows the UI Kit only in development.
const A = await launch(BUILD, { cwd: OWN_TMP, env: { TMP: OWN_TMP, TEMP: OWN_TMP, NODE_ENV: 'development' } })

let pics = 0
async function picture (name) {
  const file = `${String(++pics).padStart(3, '0')}-${name.replace(/[^\w-]+/g, '-').slice(0, 60)}.png`
  try { await A.shot(join(SHOTS, file)); return file } catch (e) { note(`no picture ${file}: ${e.message}`); return null }
}
const esc = async () => {
  for (const type of ['keyDown', 'keyUp']) await A.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await sleep(300)
}
const clickText = async (selector, text) => {
  const p = await A.at(`[...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.trim() === ${JSON.stringify(text)} && e.getBoundingClientRect().width > 0)`)
  if (!p) return false
  await A.mouse(p)
  await sleep(700)
  return true
}
const signature = () => A.ev(`(${pageSignature.toString()})(document)`)
const SCENE_BUTTONS = `[...document.querySelectorAll('.showcase-main .scene-body button:not([disabled])')].filter((b) => b.getBoundingClientRect().width > 0)`

try {
  await A.waitFor?.(`!!document.querySelector('nav, .sidebar, [class*=nav]')`, 60_000)
  await sleep(4000)
  if (!await clickText('a, button, [role=button], .nav-link, div', 'UI Kit')) {
    note('no "UI Kit" item in the side bar: not a development build?')
    process.exitCode = 3
  } else {
    await sleep(1500)
    const scenes = (await A.ev(`[...document.querySelectorAll('.showcase-nav .nav-item')].map((b) => b.textContent.trim())`)) || []
    if (!scenes.length) { note('the UI Kit opened but its side list named no scene'); process.exitCode = 3 }
    for (const scene of scenes) {
      if (!await clickText('.showcase-nav .nav-item', scene)) { note(`scene "${scene}" could not be opened`); continue }
      const states = (await A.ev(`[...document.querySelectorAll('.scene-toolbar .state-chip')].map((b) => b.textContent.trim())`)) || []
      out.scenes.push({ scene, states })
      for (const state of states.length ? states : ['']) {
        if (state && !await clickText('.scene-toolbar .state-chip', state)) { note(`${scene}: state "${state}" could not be opened`); continue }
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
        for (const b of buttons.slice(0, MAX_PRESSES)) {
          const before = await signature()
          const p = await A.at(`${SCENE_BUTTONS}[${b.i}]`)
          if (!p) continue
          await A.mouse(p)
          await sleep(1000)
          const after = await signature()
          if (before === after) {
            const file = await picture(`silent-${where}-${b.words}`)
            out.silent.push({ where, button: b.words || '(no words)', picture: file })
          }
          await esc()
          await clickText('.showcase-nav .nav-item', scene)
          if (state) await clickText('.scene-toolbar .state-chip', state)
        }
      }
    }
  }
} catch (e) {
  note(`walk stopped: ${e.message}`)
  process.exitCode = 3
} finally {
  writeFileSync(join(SHOTS, 'walk.json'), JSON.stringify(out, null, 1))
  writeFileSync(join(SHOTS, 'walk.md'), reportMarkdown(out))
  console.log(`WALK scenes=${out.scenes.length} repeated=${out.repeated.length} silent=${out.silent.length} report=${join(SHOTS, 'walk.md')}`)
  await A.stop()
}
