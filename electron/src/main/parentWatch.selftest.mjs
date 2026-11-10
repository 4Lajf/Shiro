// node --experimental-default-type=module electron/src/main/parentWatch.selftest.mjs
// The watch with a hand-held "alive" answer, then for real: a process whose parent ends must end itself within a few seconds.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { watchParent, isAlive } from './parentWatch.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const self = fileURLToPath(import.meta.url)
const moduleUrl = pathToFileURL(fileURLToPath(new URL('./parentWatch.js', import.meta.url))).href

// Roles of the real test. "parent": starts the watcher, prints its pid, and ends. "watcher": watches its parent and would live 60 s.
if (process.argv[2] === 'watcher') {
  const { watchParent: watch } = await import(moduleUrl)
  watch({ exit: () => process.exit(0), everyMs: 300 })
  setTimeout(() => process.exit(7), 60_000)
  process.send?.('ready')
} else if (process.argv[2] === 'parent') {
  const child = spawn(process.execPath, ['--experimental-default-type=module', self, 'watcher'], { detached: true, stdio: 'ignore' })
  child.unref()
  console.log(child.pid)
  await sleep(800)
  process.exit(0)
} else {
  let passed = 0
  const ok = (name) => { passed++; console.log(`ok ${name}`) }

  // 1. while the parent is alive nothing happens; when it is gone, exit is called once
  {
    let parentAlive = true
    let exits = 0
    watchParent({ ppid: 123, alive: () => parentAlive, exit: () => { exits++ }, everyMs: 20 })
    await sleep(120)
    assert.equal(exits, 0)
    parentAlive = false
    await sleep(120)
    assert.equal(exits, 1)
    ok('exit is called once, only after the parent is gone')
  }
  // 2. stop() ends the watch
  {
    let exits = 0
    const stop = watchParent({ ppid: 123, alive: () => false, exit: () => { exits++ }, everyMs: 50 })
    stop()
    await sleep(150)
    assert.equal(exits, 0)
    ok('a stopped watch never exits')
  }
  // 3. isAlive
  assert.equal(isAlive(process.pid), true)
  ok('isAlive: this process is alive')

  // 4. for real: the watcher's parent ends, and the watcher is gone within 5 s (it would otherwise live 60 s)
  {
    const parent = spawn(process.execPath, ['--experimental-default-type=module', self, 'parent'], { stdio: ['ignore', 'pipe', 'inherit'] })
    let out = ''
    parent.stdout.on('data', (d) => { out += d })
    await new Promise((resolve) => parent.on('close', resolve))
    const pid = Number(out.trim())
    assert.ok(pid > 0, `the parent printed the watcher's pid (${out})`)
    let gone = false
    const t0 = Date.now()
    while (!gone && Date.now() - t0 < 5_000) { gone = !isAlive(pid); if (!gone) await sleep(100) }
    if (!gone) { try { process.kill(pid) } catch {} }
    assert.equal(gone, true, 'the orphaned watcher ended itself within 5 s')
    ok(`a real orphaned process ended itself ${Date.now() - t0} ms after its parent`)
  }
  console.log(`parentWatch.selftest: ${passed} passed`)
}
