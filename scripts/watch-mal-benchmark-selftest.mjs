// The visible watchdog must run on the Windows PowerShell 5.1 this machine ships (no pwsh is
// installed). Static check for PowerShell 7-only constructs, then real -Once dry checks under
// powershell.exe (and pwsh when present) against a throwaway progress directory. -Once never
// starts a runner; the checks cover the observer snapshot, completion and the subset guard.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { ps7OnlyConstructs } from './powershell-compat.mjs'

const scripts = path.dirname(fileURLToPath(import.meta.url))
const root = path.dirname(scripts)
const scriptPath = path.join(scripts, 'watch-mal-benchmark.ps1')
const source = fs.readFileSync(scriptPath, 'utf8')
let passed = 0
const check = (name, fn) => { fn(); passed++; console.log(`ok ${name}`) }

check('no PowerShell 7-only constructs', () => assert.deepEqual(ps7OnlyConstructs(source), []))
check('the compat check itself catches each construct', () => {
  assert.deepEqual(ps7OnlyConstructs("$x = Get-Content a -Raw | ConvertFrom-Json -AsHashtable\n$y = $a ?? 1"),
    ['ConvertFrom-Json -AsHashtable', 'null-coalescing ??'])
  assert.deepEqual(ps7OnlyConstructs('[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($b))'),
    ['[Convert]::ToHexString', 'SHA256.HashData'])
  assert.deepEqual(ps7OnlyConstructs('# uses -AsHashtable only in a comment\n<# and ?? here #>\n$z = 1'), [])
})

const shells = []
if (process.platform === 'win32') {
  const systemRoot = process.env.SystemRoot || 'C:\\Windows'
  const winps = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  if (fs.existsSync(winps)) shells.push(winps)
  const pwsh = spawnSync('where.exe', ['pwsh'], { encoding: 'utf8' })
  if (pwsh.status === 0 && pwsh.stdout.trim()) shells.push(pwsh.stdout.trim().split(/\r?\n/)[0])
}

const runOnce = (shell, progress, watchRoot, extra = []) => spawnSync(shell, [
  '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath,
  '-Once', '-Root', root, '-Progress', progress, '-WatchRoot', watchRoot, ...extra
], { encoding: 'utf8', timeout: 180_000, windowsHide: true })

for (const shell of shells) {
  const label = path.basename(shell)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-watchdog-ps-'))
  try {
    const progress = path.join(dir, 'progress')
    fs.mkdirSync(progress)
    const library = { entries: [{ id: 11, format: 'TV' }, { id: 12, format: 'TV' }, { id: 13, format: 'MOVIE' }] }
    // A BOM, as PowerShell 5.1 would have written it, must not matter to the workload read.
    fs.writeFileSync(path.join(progress, 'library-all.json'), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify(library))]))
    fs.writeFileSync(path.join(progress, 'continuation.json'), JSON.stringify({ directory: progress, checkpoints: [{ id: 13 }] }))
    fs.writeFileSync(path.join(progress, 'probe-11.json'), '{\n  "status": "ok"\n}\n')
    const log = watch => fs.readFileSync(path.join(watch, 'progress.log'), 'utf8')

    const observe = path.join(dir, 'watch-observe')
    const first = runOnce(shell, progress, observe)
    check(`${label}: -Once observer snapshot runs`, () => {
      assert.equal(first.status, 0, first.stderr || first.stdout)
      assert.match(log(observe), /inherited 1 completed checkpoints/)
      assert.match(log(observe), /Observer-only snapshot: runner absent; no restart requested\./)
      assert.doesNotMatch(log(observe), /WATCHDOG ERROR/)
    })

    fs.writeFileSync(path.join(progress, 'probe-12.json'), '{\n  "status": "miss"\n}\n')
    const done = path.join(dir, 'watch-done')
    const second = runOnce(shell, progress, done)
    check(`${label}: -Once records completion through the Node helper`, () => {
      assert.equal(second.status, 0, second.stderr || second.stdout)
      const status = JSON.parse(fs.readFileSync(path.join(done, 'status.json'), 'utf8').replace(/^\uFEFF/, ''))
      assert.equal(status.total, 3)
      assert.equal(status.traversed, 3)
      assert.equal(status.state, 'needs_attention', 'the inherited checkpoint file is absent, so its status is unknown')
      assert.ok(status.at, 'the observation time is attached')
      assert.ok(fs.existsSync(path.join(done, 'NEEDS-ATTENTION')))
    })

    fs.writeFileSync(path.join(progress, 'continuation.json'), JSON.stringify({ directory: progress, checkpoints: [] }))
    fs.writeFileSync(path.join(progress, 'probe-13.json'), '{\n  "status": "ok"\n}\n')
    const finished = path.join(dir, 'watch-finished')
    const third = runOnce(shell, progress, finished)
    check(`${label}: -Once marks a fully traversed run finished_exit_unknown`, () => {
      assert.equal(third.status, 0, third.stderr || third.stdout)
      const status = JSON.parse(fs.readFileSync(path.join(finished, 'status.json'), 'utf8').replace(/^\uFEFF/, ''))
      assert.deepEqual([status.state, status.terminal, status.deferred], ['finished_exit_unknown', 3, 0])
      assert.ok(fs.existsSync(path.join(finished, 'FINISHED-EXIT-UNKNOWN')))
    })

    fs.writeFileSync(path.join(progress, 'benchmark-subset.json'), JSON.stringify({ version: 'benchmark-format-subset-v1', format: 'TV', ids: [11, 12] }))
    const subset = path.join(dir, 'watch-subset')
    const fourth = runOnce(shell, progress, subset)
    check(`${label}: a subset receipt without -TargetFormat is refused`, () => {
      assert.notEqual(fourth.status, 0)
      assert.match(log(subset), /WATCHDOG ERROR: .*Subset run requires -TargetFormat TV\./)
    })
    const fifth = runOnce(shell, progress, path.join(dir, 'watch-tv'), ['-TargetFormat', 'TV'])
    check(`${label}: a subset receipt that does not match the library is refused`, () => {
      assert.notEqual(fifth.status, 0)
      assert.match(log(path.join(dir, 'watch-tv')), /TV subset receipt does not match the frozen library/)
    })
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}
if (!shells.length) console.log('skip: no PowerShell on this platform; static checks only')
console.log(`${passed} watchdog PowerShell compatibility checks passed`)
