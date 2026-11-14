// Makes this folder's status-*.txt and start-*.out by running the server repo's REAL scripts (tools/daytona/server_job.sh gate and
// status, deploy/coolify/gate-start.sh, server-gate.sh, gate-archive.sh, daytona-job.sh) the way that repo's own test does
// (test/server-gate-result.test.mjs): in a made-up git tree and data folder, with its stand-ins (a fake gate.sh with no box, a fake flock,
// df, ssh, docker and setsid that run the container's commands here). Nothing reaches a server or a rented machine.
//   node make-status.mjs <server repo checkout> [<out dir, default: this folder>]
// Every file it writes is the real scripts' own output, with two changes: the made-up data folder's path on this PC is written as
// /data (the volume's path in the container) and the stand-ins' folder as /stand-ins; the `docker top` lines of a running check are the
// stand-in docker's (the test's FAKE_TOP), as the container would list it.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SERVER = path.resolve(process.argv[2] || '')
const OUT = path.resolve(process.argv[3] || path.dirname(fileURLToPath(import.meta.url)))
if (!fs.existsSync(path.join(SERVER, 'tools/daytona/server_job.sh'))) { console.error('usage: node make-status.mjs <server repo checkout> [out]'); process.exit(2) }
const posix = (p) => p.replace(/\\/g, '/')
const write = (f, body, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); if (mode) fs.chmodSync(f, mode) }
const read = (f) => fs.readFileSync(f, 'utf8')
const PATH_KEY = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') || 'PATH'
const dirs = []
const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d }
process.on('exit', () => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }) })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// The server repo test's fake gate.sh, plus FAKE_SIDES_RC (a failing step).
const FAKE_GATE = `#!/bin/sh
G=$ARI_HARNESS_LOCAL/audit-2026-10-10/v2/gatedata
M=$1; S=$3
if [ "$M" = sides ]; then [ -z "\${FAKE_SIDES_RC:-}" ] || exit "$FAKE_SIDES_RC"; mkdir -p "$G/side-$S" && echo x > "$G/side-$S/$S-fullpos.jsonl" && echo y > "$G/side-$S/$S-pk.jsonl"; exit 0; fi
if [ "$M" = post-remote ]; then
  if [ -n "\${FAKE_POST_SLEEP:-}" ]; then sleep "$FAKE_POST_SLEEP"; fi
  mkdir -p "$G/out-$S"
  printf '{"verdict":"%s","recallPrev":{"fullpos":{"lost":0},"pk":{"lost":0}}}\\n' "\${FAKE_VERDICT:-PASS}" > "$G/out-$S/gate-all-$S.json"
  [ "\${FAKE_VERDICT:-PASS}" = PASS ]; exit $?
fi
exit 2
`
const ARCHIVE_WRAPPER = `#!/bin/bash
if [ "$1" = keep ] && [ -n "\${FAKE_KEEP_RC:-}" ]; then echo "fake keep fails" >&2; exit "$FAKE_KEEP_RC"; fi
exec bash "$(dirname "$0")/gate-archive.real.sh" "$@"
`
const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'core.autocrlf=false', '-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args], { cwd, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(r.stderr)
  return r.stdout.trim()
}
function makeTree () {
  const T = tmp('gate-tree-')
  for (const f of ['server-gate.sh', 'daytona-job.sh', 'gate-start.sh']) write(path.join(T, 'deploy/coolify', f), read(path.join(SERVER, 'deploy/coolify', f)))
  write(path.join(T, 'deploy/coolify/gate-archive.real.sh'), read(path.join(SERVER, 'deploy/coolify/gate-archive.sh')))
  write(path.join(T, 'deploy/coolify/gate-archive.sh'), ARCHIVE_WRAPPER)
  write(path.join(T, 'src/live/job-state.mjs'), read(path.join(SERVER, 'src/live/job-state.mjs')))
  write(path.join(T, 'config/shiru-commit.json'), JSON.stringify({ commit: '638ff2cfe6f7b605609bf151da18b58582f84935' }))
  write(path.join(T, 'tools/daytona/gate/gate.sh'), FAKE_GATE)
  write(path.join(T, 'package.json'), '{"type":"module"}\n')
  write(path.join(T, 'src/shiru/node_modules/.keep'), '')
  git(T, 'init', '-q'); git(T, 'add', '-A'); git(T, 'commit', '-q', '-m', 'tree')
  return { T, commit: git(T, 'rev-parse', 'HEAD') }
}
function makeData (prevs = ['s7757bc1b', 's27bb8b02']) {
  const D = tmp('gate-data-')
  const H = path.join(D, 'harness'); const L = path.join(H, 'local'); const G = path.join(L, 'audit-2026-10-10/v2/gatedata')
  write(path.join(L, 'audit-2026-10-10/round30/fixF/sf.txt'), 'SF=\n')
  write(path.join(G, 'master-286044f6-r23gl/rows.jsonl'), 'm\n')
  write(path.join(G, 'releases-merged.jsonl'), 'r\n')
  fs.mkdirSync(path.join(L, 'audit-2026-10-10/v2/acceptgate'), { recursive: true })
  write(path.join(H, 'seeder-proof/mal-top-seeder-proof-v4/library-all.json'), '[]')
  write(path.join(H, 'py312-venv/bin/python'), '#!/bin/sh\nexit 0\n', 0o755)
  for (const p of prevs) { write(path.join(G, `side-${p}/${p}-fullpos.jsonl`), 'p\n'); write(path.join(G, `side-${p}/${p}-pk.jsonl`), 'q\n'); write(path.join(G, `out-${p}/gate-all-${p}.json`), '{"verdict":"PASS"}') }
  return { D, G, jobs: path.join(D, 'jobs') }
}
function fakeBin (leader = true) {
  const B = tmp('gate-bin-')
  write(path.join(B, 'flock'), '#!/bin/sh\nexit ${FAKE_FLOCK_RC:-0}\n', 0o755)
  write(path.join(B, 'df'), '#!/bin/sh\necho "Filesystem 1024-blocks Used Available Capacity Mounted on"\necho "fake 209715200 0 ${FAKE_DF_KB:-104857600} 0% /"\n', 0o755)
  write(path.join(B, 'ssh'), '#!/bin/bash\nwhile [ $# -gt 0 ]; do case "$1" in -o) shift 2 ;; -*) shift ;; *) break ;; esac; done\nshift\ncase "$*" in *"/root/ri-heavy/"*) exit 1 ;; esac\nexec bash -c "$*"\n', 0o755)
  write(path.join(B, 'docker'), `#!/bin/bash
cmd=$1; shift
case "$cmd" in
  ps) echo index-test-1 ;;
  exec) while [ $# -gt 0 ]; do case "$1" in -i|-d) shift ;; -u) shift 2 ;; *) break ;; esac; done; shift; exec "$@" ;;
  top) echo "UID PID PPID C STIME TTY TIME CMD"; if [ -n "\${FAKE_TOP:-}" ]; then echo "$FAKE_TOP"; fi ;;
  *) exit 99 ;;
esac
`, 0o755)
  // leader=false: a setsid that does not make a new group (the case gate-start.sh refuses with exit 6).
  write(path.join(B, 'setsid'), leader ? '#!/bin/bash\nset -m\n"$@" &\nwait $!\n' : '#!/bin/bash\n"$@"\n', 0o755)
  return B
}
const BIN = fakeBin(true)
const BIN_NOLEADER = fakeBin(false)

function stand (bin = BIN) {
  const t = makeTree(); const d = makeData()
  const env = { ...process.env, [PATH_KEY]: bin + path.delimiter + process.env[PATH_KEY], RI_DATA: posix(d.D), RI_DAYTONA_KEY: 'fake-key', GATE_ARCHIVE_LOW: '0',
    MSYS_NO_PATHCONV: '1', RI_SERVER_DATA: posix(d.D), RI_SERVER_CONTAINER: 'index-test', RI_SERVER_SSH: 'nobody@nowhere' }
  const sj = (extra, ...a) => spawnSync('bash', [posix(path.join(SERVER, 'tools/daytona/server_job.sh')), ...a], { cwd: t.T, encoding: 'utf8', env: { ...env, ...extra } })
  return { t, d, env, sj }
}
const gateArgs = (t, job, side, prev, more = []) => ['gate', t.commit, '--job', job, '--side', side, '--prev-side', prev, ...more]
// The PC's temp paths out (they name this PC's user folder): the data folder as the container's /data, the stand-ins as /stand-ins.
const clean = (text) => text.replace(/(?:[A-Za-z]:)?[\/\w.~-]*?[\/]gate-data-[A-Za-z0-9]+/g, '/data').replace(/(?:[A-Za-z]:)?[\/\w.~-]*?[\/]gate-bin-[A-Za-z0-9]+/g, '/stand-ins')
const saveStart = (name, r) => { write(path.join(OUT, `start-${name}.out`), clean(r.stdout)); return r }
const saveStatus = (name, s) => { if (s.status !== 0) throw new Error(`status ${name}: ${s.status} ${s.stderr}`); write(path.join(OUT, `status-${name}.txt`), clean(s.stdout)); console.log(`status-${name}.txt`) }
const topLine = (job, t, side, prev) => `node 4711 4700 0 09:00 ? 00:00:01 bash /data/jobs/${job}/tree/deploy/coolify/server-gate.sh --job ${job} --attempt x --commit ${t.commit} --side ${side} --prev-side ${prev}`

async function main () {
  // A PASS: exit.json PASS, every step done.
  { const { t, sj } = stand(); saveStart('pass', sj({}, ...gateArgs(t, 'gate-638ff2cf-1', 's638ff2cf_1', 's7757bc1b'))); saveStatus('pass', sj({}, 'status', 'gate-638ff2cf-1')) }
  // A FAIL (exit 9), the failed side packed, the last landed side kept.
  { const { t, sj } = stand(); saveStart('fail', sj({ FAKE_VERDICT: 'FAIL' }, ...gateArgs(t, 'gate-28842cf1-1', 's28842cf1_1', 's27bb8b02', ['--allowlist-upto', '43']))); saveStatus('fail', sj({}, 'status', 'gate-28842cf1-1')) }
  // A PASS whose packing failed: exit 0, no archive step.
  // ... then the same job name run twice more for its packing, which fails again each time.
  { const { t, sj } = stand()
    for (const [n, name] of [[1, 'pass-no-archive'], [2, 'pass-no-archive-2'], [3, 'pass-no-archive-3']]) {
      if (n > 1) await sleep(1100)
      saveStart(name, sj({ FAKE_KEEP_RC: '3' }, ...gateArgs(t, 'gate-638ff2cf-1', 's638ff2cf_1', 's7757bc1b'))); saveStatus(name, sj({}, 'status', 'gate-638ff2cf-1'))
    } }
  // Another job holds the lock: the early exit 4 (no exit.json).
  { const { t, sj } = stand(); saveStart('early4', sj({ FAKE_FLOCK_RC: '1' }, ...gateArgs(t, 'gate-638ff2cf-1', 's638ff2cf_1', 's7757bc1b'))); saveStatus('early4', sj({}, 'status', 'gate-638ff2cf-1')) }
  // An earlier attempt's exit.json (a failed step) and then this attempt's early exit 4: the reader must take this attempt's.
  { const { t, sj } = stand(); sj({ FAKE_SIDES_RC: '1' }, ...gateArgs(t, 'gate-638ff2cf-1', 's638ff2cf_1', 's7757bc1b')); await sleep(1100)
    saveStart('old-exit', sj({ FAKE_FLOCK_RC: '1' }, ...gateArgs(t, 'gate-638ff2cf-1', 's638ff2cf_1', 's7757bc1b'))); saveStatus('old-exit', sj({}, 'status', 'gate-638ff2cf-1')) }
  // A failed step (the sides step exits 1): exit.json code 1, no verdict.
  { const { t, sj } = stand(); saveStart('code1-step', sj({ FAKE_SIDES_RC: '1' }, ...gateArgs(t, 'gate-638ff2cf-1', 's638ff2cf_1', 's7757bc1b'))); saveStatus('code1-step', sj({}, 'status', 'gate-638ff2cf-1')) }
  // The previous side is missing: exit 2 naming it.
  { const { t, sj } = stand(); saveStart('code2-prev', sj({}, ...gateArgs(t, 'gate-638ff2cf-1', 's638ff2cf_1', 's0000dead'))); saveStatus('code2-prev', sj({}, 'status', 'gate-638ff2cf-1')) }
  // Not enough disk: exit 5.
  { const { t, sj } = stand(); saveStart('code5', sj({ FAKE_DF_KB: String(22 * 1024 * 1024) }, ...gateArgs(t, 'gate-638ff2cf-1', 's638ff2cf_1', 's7757bc1b'))); saveStatus('code5', sj({}, 'status', 'gate-638ff2cf-1')) }
  // The check would not lead its own process group: gate-start.sh's exit 6, no check started.
  { const { t, sj } = stand(BIN_NOLEADER); saveStart('early6', sj({}, ...gateArgs(t, 'gate-638ff2cf-1', 's638ff2cf_1', 's7757bc1b'))); saveStatus('early6', sj({}, 'status', 'gate-638ff2cf-1')) }
  // Running: the post step sleeps; status read meanwhile (docker top lists the check); then it ends with a FAIL: the same attempt's exit.
  {
    const { t, d, env, sj } = stand()
    const job = 'gate-638ff2cf-1'
    const p = spawn('bash', [posix(path.join(SERVER, 'tools/daytona/server_job.sh')), ...gateArgs(t, job, 's638ff2cf_1', 's7757bc1b')], { cwd: t.T, env: { ...env, FAKE_POST_SLEEP: '6', FAKE_VERDICT: 'FAIL' } })
    let startOut = ''; p.stdout.on('data', (b) => { startOut += b })
    const J = path.join(d.jobs, job)
    for (let i = 0; i < 100 && !fs.existsSync(path.join(J, 'steps/sides.done')); i++) await sleep(200)
    await sleep(1000)
    saveStatus('running', sj({ FAKE_TOP: topLine(job, t, 's638ff2cf_1', 's7757bc1b') }, 'status', job))
    await new Promise((r) => p.on('close', r))
    write(path.join(OUT, 'start-running.out'), clean(startOut))
    saveStatus('running-then-fail', sj({}, 'status', job))
  }
  // Another check killed with KILL while it runs (a container restart: no trap runs, no exit.json): status-gone.
  {
    const { t, d, env, sj } = stand()
    const job = 'gate-638ff2cf-1'
    const p = spawn('bash', [posix(path.join(SERVER, 'tools/daytona/server_job.sh')), ...gateArgs(t, job, 's638ff2cf_1', 's7757bc1b')], { cwd: t.T, env: { ...env, FAKE_POST_SLEEP: '30' } })
    let startOut = ''; p.stdout.on('data', (b) => { startOut += b })
    const J = path.join(d.jobs, job)
    for (let i = 0; i < 100 && !(fs.existsSync(path.join(J, 'steps/sides.done')) && fs.existsSync(path.join(J, 'pgid'))); i++) await sleep(200)
    await sleep(1500)
    const pg = read(path.join(J, 'pgid')).split(' ')[0]
    spawnSync('bash', ['-c', `kill -KILL -- -${pg} 2>/dev/null || kill -KILL ${pg}`], { encoding: 'utf8' })
    await new Promise((r) => p.on('close', r))
    write(path.join(OUT, 'start-gone.out'), clean(startOut))
    saveStatus('gone', sj({}, 'status', job))
  }
}
await main()
