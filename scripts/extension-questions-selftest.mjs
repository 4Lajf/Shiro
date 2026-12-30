// An extension's question waits until it is answered (common/modules/extensions/extensionQuestionsCore.js): the pop-up message
// lasts two minutes, Settings > Extensions lists the waiting ones with the same two buttons.
// Run: node --experimental-default-type=module scripts/extension-questions-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createExtensionQuestions } from '../common/modules/extensions/extensionQuestionsCore.js'

let passed = 0
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ok ${name}`) }

/** A stand-in for the app: the published list, the pop-ups shown (with their yes) and the ones closed. */
function app () {
  const seen = { lists: [], popups: [], closed: [] }
  const questions = createExtensionQuestions({
    publish: (waiting) => seen.lists.push(waiting),
    show: (question, yes) => { const handle = `popup-${seen.popups.length + 1}`; seen.popups.push({ handle, question, yes }); return handle },
    hide: (handle) => seen.closed.push(handle)
  })
  return { questions, seen, last: () => seen.lists.at(-1) }
}
const update = (onYes = () => 'updated') => ({ kind: 'update', title: 'Update Sample?', description: 'Sample 1.0 to 1.1. Until then the version you have keeps running.', yes: 'Update', no: 'Not now', onYes })
const changed = (onYes = () => 'reloaded') => ({ kind: 'changed', title: 'Sample changed', description: 'Its code is no longer what you added.', yes: 'Use the new code', no: 'Keep it out', onYes })

await ok('a question is shown as a pop-up and waits in the list, with its words and no code', () => {
  const { questions, seen, last } = app()
  const id = questions.put(update())
  assert.equal(seen.popups.length, 1)
  assert.deepEqual(last(), [{ id, kind: 'update', title: 'Update Sample?', description: 'Sample 1.0 to 1.1. Until then the version you have keeps running.', yes: 'Update', no: 'Not now' }])
  assert.deepEqual(seen.popups[0].question, last()[0], 'the pop-up and the list say the same')
  assert.equal('onYes' in last()[0], false, 'what is published holds no function')
})

await ok('the pop-up going away, or its "no", leaves the question waiting', () => {
  const { questions, seen } = app()
  questions.put(update())
  // Nothing is called when a pop-up times out or its second button is pressed: the list is as it was.
  assert.equal(questions.waiting().length, 1)
  assert.deepEqual(seen.closed, [])
})

await ok('yes in the pop-up runs the question once and takes it off the list; its result is handed back', async () => {
  let ran = 0
  const { questions, seen, last } = app()
  questions.put(update(async () => { ran++; return 'updated' }))
  assert.equal(await seen.popups[0].yes(), 'updated', 'the caller can wait for the update')
  assert.equal(ran, 1)
  assert.deepEqual(last(), [])
  assert.equal(await seen.popups[0].yes(), undefined, 'a second press does nothing')
  assert.equal(ran, 1)
})

await ok('yes in Settings runs the question once and closes its pop-up', () => {
  let ran = 0
  const { questions, seen, last } = app()
  const id = questions.put(changed(() => { ran++; return 'reloaded' }))
  assert.equal(questions.answer(id, true), 'reloaded')
  assert.equal(ran, 1)
  assert.deepEqual(seen.closed, ['popup-1'])
  assert.deepEqual(last(), [])
  seen.popups[0].yes()
  assert.equal(ran, 1, 'the closed pop-up can no longer run it')
})

await ok('no in Settings takes the question off the list without running it, and closes its pop-up', () => {
  let ran = 0
  const { questions, seen, last } = app()
  const id = questions.put(update(() => { ran++ }))
  assert.equal(questions.answer(id, false), undefined)
  assert.equal(ran, 0)
  assert.deepEqual(last(), [])
  assert.deepEqual(seen.closed, ['popup-1'])
})

await ok('two questions wait side by side, oldest first; answering one leaves the other', () => {
  const { questions, last } = app()
  const a = questions.put(update())
  const b = questions.put(changed())
  assert.deepEqual(last().map((q) => q.id), [a, b])
  questions.answer(a, false)
  assert.deepEqual(last().map((q) => q.title), ['Sample changed'])
})

await ok('the same question put again replaces the waiting one (one row, one pop-up left open)', () => {
  let first = 0
  let second = 0
  const { questions, seen, last } = app()
  questions.put(update(() => { first++ }))
  const again = questions.put(update(() => { second++ }))
  assert.deepEqual(last().map((q) => q.id), [again])
  assert.deepEqual(seen.closed, ['popup-1'], 'the older pop-up is closed')
  seen.popups[0].yes()
  assert.equal(first, 0, 'the replaced question can no longer be answered')
  questions.answer(again, true)
  assert.equal(second, 1)
})

await ok('an unknown or already answered id does nothing', () => {
  const { questions, seen } = app()
  assert.equal(questions.answer(99, true), undefined)
  assert.deepEqual(seen.lists, [])
})

await ok('a pop-up that cannot be closed does not stop the answer', () => {
  let ran = 0
  const questions = createExtensionQuestions({ publish: () => {}, show: () => 'h', hide: () => { throw new Error('gone') } })
  const id = questions.put(update(() => { ran++ }))
  questions.answer(id, true)
  assert.equal(ran, 1)
})

await ok('with no pop-up at all the list still works', () => {
  const lists = []
  const questions = createExtensionQuestions({ publish: (w) => lists.push(w) })
  const id = questions.put(update(() => 'updated'))
  assert.equal(lists.at(-1).length, 1)
  assert.equal(questions.answer(id, true), 'updated')
})

await ok('the pop-up of a question is the stacked one: its text in full lines, the two buttons under it (the "Sample changed" question, 20 Nov)', () => {
  // Read as text: the app's module loads the pop-up library, which a plain node run cannot. Beside the text the long button labels
  // ("Use the new code") left it a word or two a line; the stacked pop-up's rules wrap the buttons under a text of full width.
  const module = readFileSync(new URL('../common/modules/extensions/extensionQuestions.js', import.meta.url), 'utf8')
  const css = readFileSync(new URL('../common/shiro.css', import.meta.url), 'utf8')
  const name = module.match(/export const QUESTION_TOAST_CLASS = '([\w-]+)'/)?.[1]
  assert.equal(name, 'toast-stacked')
  assert.match(module, /toast\(title, \{[^}]*class: kind === 'update' \? 'toast-pair' : QUESTION_TOAST_CLASS,/)
  assert.match(css, new RegExp(`\\[data-sonner-toast\\]\\.${name} \\{[^}]*flex-wrap: wrap !important;`))
  assert.match(css, new RegExp(`\\[data-sonner-toast\\]\\.${name} > \\[data-content\\] \\{[^}]*flex: 1 1 100% !important;`))
})

console.log(`extension-questions-selftest: ${passed} passed`)
