// node scripts/smoke-leftovers.selftest.mjs
// A deliberately orphaned process (its parent has ended) carrying a marker is found and ended; nothing without the marker is.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { basename } from 'node:path'
import { processesMatching, endLeftovers } from './smoke-leftovers.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const self = fileURLToPath(import.meta.url)
const alive = (pid) => { try { process.kill(pid, 0); return true } catch (e) { return e?.code === 'EPERM' } }
const name = basename(process.execPath).replace(/\.exe$/i, '')

if (process.argv[2] === 'idle') {
  // the leftover: does nothing for a minute (argv[3] is the marker, there only to be found by)
  setTimeout(() => process.exit(0), 60_000)
} else if (process.argv[2] === 'parent') {
  // starts the leftover, prints its pid, and ends: the leftover is now an orphan
  const child = spawn(process.execPath, [self, 'idle', process.argv[3]], { detached: true, stdio: 'ignore' })
  child.unref()
  console.log(child.pid)
  await sleep(500)
  process.exit(0)
} else {
  const marker = `shiru-leftover-test-${process.pid}-${Date.now()}`
  const parent = spawn(process.execPath, [self, 'parent', marker], { stdio: ['ignore', 'pipe', 'inherit'] })
  let out = ''
  parent.stdout.on('data', (d) => { out += d })
  await new Promise((resolve) => parent.on('close', resolve))
  const pid = Number(out.trim())
  assert.ok(pid > 0 && alive(pid), 'the orphan is running')
  try {
    const found = await processesMatching(marker, { name })
    assert.deepEqual(found.map((p) => p.pid), [pid], 'exactly the orphan is found by its marker')
    assert.equal(found[0].kind, 'main')
    console.log('ok the orphaned process is found by its marker')
    assert.deepEqual(await processesMatching(`${marker}-other`, { name }), [], 'another marker finds nothing')
    console.log('ok another marker finds nothing')
    const ended = await endLeftovers(marker, { name })
    assert.deepEqual(ended.map((p) => p.pid), [pid])
    let gone = false
    for (let t0 = Date.now(); !gone && Date.now() - t0 < 5_000; await sleep(100)) gone = !alive(pid)
    assert.equal(gone, true, 'the orphan was ended')
    console.log('ok the orphaned process is ended and reported')
    assert.deepEqual(await endLeftovers(marker, { name }), [], 'a second pass finds nothing left')
    console.log('ok nothing is left afterwards')
    await assert.rejects(processesMatching('a b; rm'), /not a safe marker/)
    console.log('ok an unsafe marker is refused')
  } finally {
    if (alive(pid)) { try { process.kill(pid) } catch {} }
  }
  console.log('smoke-leftovers.selftest: 5 passed')
}
