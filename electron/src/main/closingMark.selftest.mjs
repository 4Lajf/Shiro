// node --experimental-default-type=module electron/src/main/closingMark.selftest.mjs
// Shiro opened again while the copy before it is still closing: it waits for that copy's end and opens. Nothing opened before.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { clearClosing, markClosing, takePlace } from './closingMark.js'

const folder = mkdtempSync(join(tmpdir(), 'shiro-closing-'))
const mark = join(folder, 'closing.json')
try {
  let asked = 0
  const held = () => { asked++; return false }
  assert.equal(takePlace(held, folder, { wait: () => assert.fail('no wait') }), false, 'a copy that runs on keeps its place')
  assert.equal(asked, 1, 'and is told once')

  let steps = 0
  markClosing(folder, 4242)
  const open = takePlace(() => steps >= 3, folder, { running: (pid) => pid === 4242, wait: () => { steps++ } })
  assert.equal(open, true, 'the place of a closing copy is taken once it is free, its process still there')
  assert.equal(steps, 3)
  assert.equal(existsSync(mark), false, 'the mark goes with it, so the next start is not told that this copy is closing')

  markClosing(folder, 4242)
  let waited = 0
  assert.equal(takePlace(() => false, folder, { maxMs: 1000, running: () => true, wait: (ms) => { waited += ms } }), false, 'a copy that never ends is not waited for forever')
  assert.equal(waited, 1000)

  markClosing(folder, 4242)
  assert.equal(takePlace(() => false, folder, { running: () => false }), false, 'another start was quicker: that one runs')
  assert.equal(takePlace(() => true, folder, { running: () => assert.fail('not asked') }), true, 'a mark left behind does not hold a start with a free place')
  assert.equal(existsSync(mark), false)

  for (const broken of ['', '{', 'null', '{"pid":"x"}', '{"pid":0}', '{"pid":-1}']) {
    writeFileSync(mark, broken)
    assert.equal(takePlace(() => false, folder, { running: () => assert.fail('no such copy') }), false, `broken mark ${broken}`)
  }
  clearClosing(folder)
  clearClosing(folder)
  markClosing(join(folder, 'missing')) // cannot be written: the exit goes on

  // A real process that ends by itself, waited for with the real clock.
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 400)'], { stdio: 'ignore' })
  await new Promise((resolve) => child.once('spawn', resolve))
  markClosing(folder, child.pid)
  let calls = 0
  assert.equal(takePlace(() => { calls++; try { process.kill(child.pid, 0); return false } catch { return true } }, folder, { maxMs: 20_000 }), true, 'a real process is waited for')
  assert.ok(calls > 1)
} finally {
  rmSync(folder, { recursive: true, force: true })
}
console.log('closingMark selftest passed')
