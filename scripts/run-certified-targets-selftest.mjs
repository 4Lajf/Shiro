// scripts/run-certified-targets.ps1 must run on Windows PowerShell 5.1 (the only PowerShell on
// this machine). Static check for PowerShell 7-only constructs, then -Check dry runs under
// powershell.exe (and pwsh when present): -Check validates every input exactly as a launch
// would, then creates nothing and starts nothing.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { ps7OnlyConstructs } from './powershell-compat.mjs'

const scripts = path.dirname(fileURLToPath(import.meta.url))
const scriptPath = path.join(scripts, 'run-certified-targets.ps1')
let passed = 0
const check = (name, fn) => { fn(); passed++; console.log(`ok ${name}`) }

check('no PowerShell 7-only constructs', () => assert.deepEqual(ps7OnlyConstructs(fs.readFileSync(scriptPath, 'utf8')), []))

const shells = []
if (process.platform === 'win32') {
  const winps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  if (fs.existsSync(winps)) shells.push(winps)
  const pwsh = spawnSync('where.exe', ['pwsh'], { encoding: 'utf8' })
  if (pwsh.status === 0 && pwsh.stdout.trim()) shells.push(pwsh.stdout.trim().split(/\r?\n/)[0])
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-certified-launch-'))
try {
  // A clean throwaway checkout carrying the runner path the launcher looks for.
  const workspace = path.join(dir, 'workspace')
  fs.mkdirSync(path.join(workspace, '.local', 'scripts'), { recursive: true })
  // Stub runner: the first pass dies on a transient socket error, the second traverses (exit 2).
  fs.writeFileSync(path.join(workspace, '.local', 'scripts', 'library-search-audit.mjs'), [
    "import fs from 'node:fs'",
    "import path from 'node:path'",
    'const args = process.argv.slice(2)',
    "if (!args.includes('--certified-probe-ids') || !args.includes('--require-mal-universe')) process.exit(9)",
    "const counter = path.join(args[args.indexOf('--progress') + 1], 'stub-passes.txt')",
    "const pass = fs.existsSync(counter) ? Number(fs.readFileSync(counter, 'utf8')) + 1 : 1",
    'fs.writeFileSync(counter, String(pass))',
    "fs.writeFileSync(path.join(path.dirname(counter), 'stub-args-' + pass + '.txt'), JSON.stringify(args))",
    "console.log('heap ' + process.execArgv.find(arg => arg.startsWith('--max-old-space-size')))",
    // A full-scope run dies of a real V8 heap exhaustion on its first pass instead: a child
    // node with a 16 MB heap shares this process's output, so the log carries Node's own FATAL
    // line followed by its native stack trace (50+ lines), exactly as a real probe OOM does.
    "if (pass === 1 && /full-v[12]/.test(counter)) {",
    "  const { spawnSync } = await import('node:child_process')",
    "  const oom = spawnSync(process.execPath, ['--max-old-space-size=16', '-e', 'const a=[];for(;;)a.push(new Array(1e5).fill(1))'], { stdio: 'inherit' })",
    "  process.exit(oom.status ?? 134)",
    "}",
    // full-v2: after the OOM pass, a non-transient failure; the earlier pass's marker must not excuse it.
    // tail-v1: the same after a transient pass 1 (ECONNRESET): the shared log's tail still holds
    // pass 1's error, but only the failing pass's own lines may decide.
    "if (pass === 2 && /full-v2|tail-v1/.test(counter)) { console.error('Error: schema mismatch in probe row'); process.exit(1) }",
    "if (pass === 1) { console.error('Error: read ECONNRESET'); process.exit(1) }",
    "console.log('Probe complete'); process.exit(2)", ''].join('\n'))
  // Stub strict report: NOT READY (exit 2), report written either way.
  fs.mkdirSync(path.join(workspace, 'scripts'))
  fs.writeFileSync(path.join(workspace, 'scripts', 'shiru-node-hooks.mjs'), '// stub\n')
  fs.writeFileSync(path.join(workspace, 'scripts', 'seasonal-benchmark-report.mjs'), [
    "import fs from 'node:fs'",
    'const args = process.argv.slice(2)',
    "if (!args.includes('--require-current-source') || !args.includes('--ids-file')) process.exit(9)",
    "fs.writeFileSync(args[args.indexOf('--dir') + 1] + '/stub-report-args.json', JSON.stringify(args))",
    "fs.writeFileSync(args[args.indexOf('--out') + 1], JSON.stringify({ strictReady: false, rows: [",
    "  { id: 102, verdict: 'PASS', verdictReason: 'certified' },",
    "  { id: 103, verdict: 'NOT_PASS', verdictReason: 'over_size_band', verdictGroup: 'blocked_by_size' }] }))",
    "console.log('strict certification: NOT READY'); process.exit(2)", ''].join('\n'))
  const git = (...args) => execFileSync('git', ['-C', workspace, '-c', 'user.name=selftest', '-c', 'user.email=selftest@localhost',
    '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8' })
  git('init', '-q')
  git('add', '-A', '-f')
  git('commit', '-q', '-m', 'stub')

  // A 10,000-row MAL universe with three mapped entries (what the runner's scope check needs).
  const sourceRows = Array.from({ length: 10000 }, (_, i) => ({ malId: i + 1, rank: i + 1 }))
  const library = { malRanking: { requestedLimit: 10000, sourceRows }, entries: [1, 2, 3].map(n => ({ id: 100 + n, idMal: n })) }
  const libraryPath = path.join(dir, 'library-all.json')
  fs.writeFileSync(libraryPath, JSON.stringify(library))
  const librarySha = createHash('sha256').update(fs.readFileSync(libraryPath)).digest('hex')
  const idsPath = path.join(dir, 'ids.json')
  // As Windows PowerShell 5.1 `Set-Content -Encoding utf8` writes it: with a BOM.
  fs.writeFileSync(idsPath, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('[102,103]\r\n')]))
  const ledgerRows = Array.from({ length: 10000 }, (_, i) => ({ malId: i + 1, rank: i + 1,
    anilistId: i < 3 ? 101 + i : null, queue: i === 0 ? 'preserve_verified' : (i < 3 ? 'faulty_match_verification' : 'mapping_investigation'),
    status: i === 0 ? 'verified_retained_evidence' : (i < 3 ? 'unproven' : 'unmapped') }))
  const ledgerPath = path.join(dir, 'ledger.json')
  fs.writeFileSync(ledgerPath, JSON.stringify({ diagnosticOnly: true, finalResolved: false, rows: ledgerRows }))
  const progress = path.join(dir, 'runs', 'targets-v1')
  // A stub report_remote.py (-ReportWhere daytona): records its argv, writes the report, a box log, exits 2 (NOT READY).
  const stubTools = path.join(dir, 'daytona-tools')
  fs.mkdirSync(path.join(stubTools, 'shiru_bench'), { recursive: true })
  fs.writeFileSync(path.join(stubTools, 'shiru_bench', 'report_remote.py'), [
    'import json, sys',
    'a = sys.argv[1:]',
    "out = a[a.index('--out') + 1]",
    "open(a[a.index('--progress') + 1] + '-remote-args.json', 'w').write(json.dumps(a))",
    "open(out, 'w').write(json.dumps({'strictReady': False, 'rows': [{'id': 102, 'verdict': 'PASS', 'verdictReason': 'certified'}, "
      + "{'id': 103, 'verdict': 'NOT_PASS', 'verdictReason': 'over_size_band', 'verdictGroup': 'blocked_by_size'}]}))",
    "open(out + '.log', 'w').write('box report log line\\n')",
    "print('strict certification: NOT READY')",
    'sys.exit(2)', ''].join('\n'))
  const pyWhere = process.platform === 'win32' ? spawnSync('where.exe', ['python'], { encoding: 'utf8' }) : { status: 1 }
  const python = pyWhere.status === 0 ? pyWhere.stdout.trim().split(/\r?\n/).find(p => !/WindowsApps/i.test(p)) || null : null

  for (const shell of shells) {
    const label = path.basename(shell)
    const launch = (overrides = {}) => {
      const params = { Workspace: workspace, Library: libraryPath, Ids: idsPath, Progress: progress, LibrarySha256: librarySha, ...overrides }
      const args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-Check']
      for (const [key, value] of Object.entries(params)) {
        if (value === true) args.push(`-${key}`)
        else if (value != null) args.push(`-${key}`, value)
      }
      return spawnSync(shell, args, { encoding: 'utf8', timeout: 180_000, windowsHide: true })
    }
    const ok = launch({ ParentLedger: ledgerPath })
    check(`${label}: -Check validates a BOM-prefixed ID list, the library hash and the reconcile template`, () => {
      assert.equal(ok.status, 0, ok.stderr || ok.stdout)
      assert.match(ok.stdout, /CHECK OK - nothing created or started/)
      assert.match(ok.stdout, /\(2 IDs\)/)
      assert.match(ok.stdout, /reconcile .*targets-v1-reconcile\.json/)
      // The report's worker processes default to the logical CPUs minus 1, at most 8.
      const defaultWorkers = Math.max(1, Math.min(8, os.cpus().length - 1))
      assert.ok(ok.stdout.includes(`targets-v1-report.json (${defaultWorkers} worker process(es))`), ok.stdout)
      assert.equal(fs.existsSync(progress), false, '-Check creates no progress directory')
      assert.equal(fs.existsSync(`${progress}-reconcile.json`), false, '-Check writes no template')
    })
    const refuse = (name, overrides, pattern, setup = () => {}, teardown = () => {}) => {
      setup()
      try {
        const result = launch(overrides)
        check(`${label}: refuses ${name}`, () => {
          assert.notEqual(result.status, 0, result.stdout)
          assert.match(`${result.stdout}\n${result.stderr}`, pattern)
        })
      } finally { teardown() }
    }
    refuse('a library that is not the frozen one', { LibrarySha256: '0'.repeat(64) }, /is not the frozen/)
    const reportWorkers = launch({ ReportWorkers: '3' })
    check(`${label}: -Check shows -ReportWorkers`, () => {
      assert.equal(reportWorkers.status, 0, reportWorkers.stderr || reportWorkers.stdout)
      assert.match(reportWorkers.stdout, /report {5}.*\(3 worker process\(es\)\)/)
    })
    refuse('-ReportWorkers 0', { ReportWorkers: '0' }, /ReportWorkers/)
    refuse('-ReportWorkers 33', { ReportWorkers: '33' }, /ReportWorkers/)
    // Pinned mode: -ReuseFrom names an earlier run (its progress directory or its responses\ store).
    const armOne = path.join(dir, 'arm-1')
    fs.mkdirSync(path.join(armOne, 'responses'), { recursive: true })
    fs.writeFileSync(path.join(armOne, 'responses', 'store.json'), '{}')
    const pinned = launch({ ReuseFrom: armOne, MaxResponseAge: '7d' })
    check(`${label}: -Check accepts -ReuseFrom with a response store and shows pinned answers`, () => {
      assert.equal(pinned.status, 0, pinned.stderr || pinned.stdout)
      assert.match(pinned.stdout, /answers {4}pinned: reuse .*arm-1.responses \(younger than 7d\)/)
      assert.match(pinned.stdout, /retry {6}none/, 'a pinned rerun makes no transient retry')
    })
    const noRetry = launch({ NoTransientRetry: true })
    check(`${label}: -Check shows the transient retry of a live run, and -NoTransientRetry turns it off`, () => {
      assert.match(ok.stdout, /retry {6}once after the main pass/)
      assert.equal(noRetry.status, 0, noRetry.stderr || noRetry.stdout)
      assert.match(noRetry.stdout, /retry {6}none/)
    })
    refuse('-ReuseFrom without a response store', { ReuseFrom: path.join(dir, 'runs') }, /-ReuseFrom has no response store/,
      () => fs.mkdirSync(path.join(dir, 'runs'), { recursive: true }))
    refuse('-MaxResponseAge without -ReuseFrom', { MaxResponseAge: '7d' }, /-MaxResponseAge needs -ReuseFrom/)
    refuse('a malformed -MaxResponseAge', { ReuseFrom: armOne, MaxResponseAge: 'a week' }, /-MaxResponseAge must be an integer/)
    const outsidePath = path.join(dir, 'ids-outside.json')
    refuse('an ID outside the library', { Ids: outsidePath }, /IDs refused:[^]*targeted_scope_id_outside_library/,
      () => fs.writeFileSync(outsidePath, '[102,999]'))
    refuse('a retained proof in a reconcilable run', { Ids: path.join(dir, 'ids-control.json'), ParentLedger: ledgerPath },
      /Reconcile template refused:[^]*not promotable[^]*: 101/, () => fs.writeFileSync(path.join(dir, 'ids-control.json'), '[101,102]'))
    refuse('an existing progress directory without -Resume', {}, /already exists[^]*-Resume/,
      () => fs.mkdirSync(progress, { recursive: true }), () => fs.rmSync(progress, { recursive: true, force: true }))
    const stray = path.join(workspace, 'stray.txt')
    refuse('a dirty workspace', {}, /Workspace is not clean/, () => fs.writeFileSync(stray, 'x'), () => fs.rmSync(stray))

    // The window's own work, run in place (-WorkerWindow) against the stubs: retry on a
    // transient probe error, the report, the headline, and the reconcile template.
    const worker = spawnSync(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath,
      '-WorkerWindow', '-Workspace', workspace, '-Library', libraryPath, '-Ids', idsPath, '-Progress', progress,
      '-ParentLedger', ledgerPath, '-LibrarySha256', librarySha, '-ReuseFrom', path.join(dir, 'arm-1'), '-MaxResponseAge', '12h',
      '-ReportWorkers', '3'],
    { encoding: 'utf8', timeout: 300_000, windowsHide: true })
    try {
      check(`${label}: every probe pass gets -ReuseFrom and -MaxResponseAge`, () => {
        for (const pass of [1, 2]) {
          const args = JSON.parse(fs.readFileSync(path.join(progress, `stub-args-${pass}.txt`), 'utf8'))
          assert.equal(args[args.indexOf('--reuse-from') + 1], path.join(dir, 'arm-1'))
          assert.equal(args[args.indexOf('--max-response-age') + 1], '12h')
          assert.equal(args.includes('--transient-retry'), false, 'a pinned rerun never asks a swarm again')
        }
      })
      check(`${label}: the run retries a transient probe failure, reports, and prints the headline`, () => {
        assert.equal(worker.status, 0, worker.stderr || worker.stdout)
        assert.equal(fs.readFileSync(path.join(progress, 'stub-passes.txt'), 'utf8'), '2')
        assert.match(worker.stdout, /probe exit 1 \(retryable\)/)
        assert.equal(fs.readFileSync(`${progress}-probe.exit`, 'utf8').trim(), '2')
        assert.equal(fs.readFileSync(`${progress}-report.exit`, 'utf8').trim(), '2')
        assert.ok(fs.existsSync(`${progress}-report.json`))
        assert.equal(fs.existsSync(`${progress}-report-attempt-1.json`), false)
        assert.match(worker.stdout, /PASS 1 \/ reachable 2 = 50\.00%/)
        assert.match(worker.stdout, /strict certification: NOT READY/)
        assert.match(fs.readFileSync(`${progress}-probe.log`, 'utf8'), /ECONNRESET[^]*Probe complete/)
        assert.equal(createHash('sha256').update(fs.readFileSync(path.join(progress, 'library-all.json'))).digest('hex'), librarySha)
        const config = JSON.parse(fs.readFileSync(`${progress}-reconcile.json`, 'utf8'))
        assert.equal(config.report, `${progress}-report.json`)
        assert.equal(config.library, path.join(progress, 'library-all.json'))
        assert.deepEqual(JSON.parse(fs.readFileSync(config.scope, 'utf8')).ids, [102, 103])
        assert.match(worker.stdout, /benchmark-targeted-ledger-reconcile\.mjs/)
      })
      check(`${label}: the strict report gets --workers from -ReportWorkers`, () => {
        const args = JSON.parse(fs.readFileSync(path.join(progress, 'stub-report-args.json'), 'utf8'))
        assert.equal(args[args.indexOf('--workers') + 1], '3')
        assert.match(worker.stdout, /strict report attempt 1\/3 \(3 worker process\(es\)\)/)
      })
      // -ReportWhere daytona: the report goes through report_remote.py (a stub here: it writes the report and a box log)
      if (python) {
        const freshProgress = path.join(dir, 'runs', 'fresh-v1')   // -Check cases: a progress path with no report yet
        const remoteProgress = path.join(dir, 'runs', 'remote-v1')
        const remote = spawnSync(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath,
          '-WorkerWindow', '-Workspace', workspace, '-Library', libraryPath, '-Ids', idsPath, '-Progress', remoteProgress,
          '-LibrarySha256', librarySha, '-ReportWorkers', '7', '-ReportWhere', 'daytona', '-DaytonaTools', stubTools, '-DaytonaPython', python],
        { encoding: 'utf8', timeout: 300_000, windowsHide: true })
        check(`${label}: -ReportWhere daytona reports through report_remote.py (box workers capped at 4) and keeps its log`, () => {
          assert.equal(remote.status, 0, remote.stderr || remote.stdout)
          const args = JSON.parse(fs.readFileSync(`${remoteProgress}-remote-args.json`, 'utf8'))
          assert.equal(args[args.indexOf('--workers') + 1], '4')
          assert.equal(args[args.indexOf('--progress') + 1], remoteProgress)
          assert.equal(args[args.indexOf('--ids') + 1], idsPath)
          assert.equal(args[args.indexOf('--workspace') + 1], workspace)
          assert.equal(fs.existsSync(path.join(remoteProgress, 'stub-report-args.json')), false, 'no local report ran')
          assert.equal(fs.readFileSync(`${remoteProgress}-report.exit`, 'utf8').trim(), '2')
          assert.ok(fs.existsSync(`${remoteProgress}-report.json`))
          assert.match(remote.stdout, /strict report attempt 1\/3 \(4 worker process\(es\)\) on a Daytona box/)
          assert.match(fs.readFileSync(`${remoteProgress}-report.log`, 'utf8'), /box report log line/)
          assert.equal(fs.existsSync(`${remoteProgress}-report-attempt-1.json.log`), false)
        })
        const remoteCheck = launch({ Progress: freshProgress, ReportWhere: 'daytona', DaytonaTools: stubTools, DaytonaPython: python })
        check(`${label}: -Check shows a Daytona report`, () => {
          assert.equal(remoteCheck.status, 0, remoteCheck.stderr || remoteCheck.stdout)
          assert.match(remoteCheck.stdout, /report {5}.*\(\d worker process\(es\)\) on a Daytona box/)
        })
        refuse('-ReportWhere daytona without its python', { Progress: freshProgress, ReportWhere: 'daytona', DaytonaTools: stubTools, DaytonaPython: path.join(dir, 'no-python.exe') },
          /-DaytonaPython missing/)
        refuse('-ReportWhere daytona without report_remote.py', { Progress: freshProgress, ReportWhere: 'daytona', DaytonaTools: dir, DaytonaPython: python },
          /no report_remote\.py under -DaytonaTools/)
      }
      refuse('-ReportWhere elsewhere', { Progress: path.join(dir, 'runs', 'fresh-v1'), ReportWhere: 'cloud' }, /ReportWhere/)
      const again = launch({})
      check(`${label}: a finished run is never re-launched over its report`, () => {
        assert.notEqual(again.status, 0)
        assert.match(`${again.stdout}\n${again.stderr}`, /Report already exists/)
      })
    } finally {
      for (const name of fs.readdirSync(path.dirname(progress))) fs.rmSync(path.join(path.dirname(progress), name), { recursive: true, force: true })
    }

    // -Scope full: the whole mapped catalog, retained proofs included, reconciled as full_run.
    const fullProgress = path.join(dir, 'runs', 'full-v1')
    const tempBefore = fs.readdirSync(os.tmpdir()).filter(name => name.startsWith('shiru-full-ids-')).length
    const fullCheck = launch({ Scope: 'full', Ids: null, Progress: fullProgress, ParentLedger: ledgerPath })
    check(`${label}: -Check -Scope full builds and validates the whole catalog without writing it`, () => {
      assert.equal(fullCheck.status, 0, fullCheck.stderr || fullCheck.stdout)
      assert.match(fullCheck.stdout, /scope {6}full/)
      assert.match(fullCheck.stdout, /full-v1-ids\.json \(3 IDs; built on launch\)/)
      assert.match(fullCheck.stdout, /up to 24 passes, heap 3072 MB/)
      assert.match(fullCheck.stdout, /full-v1-reconcile\.json \(full_run\)/)
      assert.equal(fs.existsSync(`${fullProgress}-ids.json`), false, '-Check writes no ID list')
      assert.equal(fs.existsSync(fullProgress), false)
      assert.equal(fs.readdirSync(os.tmpdir()).filter(name => name.startsWith('shiru-full-ids-')).length, tempBefore, 'the throwaway list is deleted')
    })
    refuse('a -Scope full list that is not the whole catalog', { Scope: 'full', Ids: idsPath, Progress: fullProgress },
      /IDs refused:[^]*not the full-run scope: 2 IDs/)
    refuse('-Scope targeted without -Ids', { Ids: null }, /-Ids is required/)
    const fullWorker = spawnSync(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath,
      '-WorkerWindow', '-Scope', 'full', '-Workspace', workspace, '-Library', libraryPath, '-Progress', fullProgress,
      '-ParentLedger', ledgerPath, '-LibrarySha256', librarySha], { encoding: 'utf8', timeout: 300_000, windowsHide: true })
    try {
      check(`${label}: a full run writes its ID list, restarts after heap exhaustion, and templates a full_run reconcile`, () => {
        assert.equal(fullWorker.status, 0, fullWorker.stderr || fullWorker.stdout)
        assert.deepEqual(JSON.parse(fs.readFileSync(`${fullProgress}-ids.json`, 'utf8')), [101, 102, 103])
        // Two probe passes traverse the scan; a live run then makes its one transient-retry pass.
        assert.equal(fs.readFileSync(path.join(fullProgress, 'stub-passes.txt'), 'utf8'), '3')
        const passArgs = [1, 2, 3].map(pass => JSON.parse(fs.readFileSync(path.join(fullProgress, `stub-args-${pass}.txt`), 'utf8')))
        assert.deepEqual(passArgs.map(args => args.includes('--transient-retry')), [false, false, true])
        assert.match(fullWorker.stdout, /\(transient-retry pass: --transient-retry\)/)
        assert.equal(fs.readFileSync(`${fullProgress}-probe.exit`, 'utf8').trim(), '2', 'the retry pass decides the probe exit')
        assert.match(fullWorker.stdout, /probe pass 1 ran out of heap/)
        assert.match(fullWorker.stdout, /probe exit \d+ \(retryable\)/)
        const log = fs.readFileSync(`${fullProgress}-probe.log`, 'utf8')
        assert.match(log, /heap --max-old-space-size=3072[^]*heap out of memory[^]*Probe complete/)
        // The case a 15-line log tail missed: Node's stack after the FATAL line is longer than that.
        const lines = log.split(/\r?\n/)
        const fatal = lines.findIndex(line => /^FATAL ERROR: .*heap/.test(line))
        const nextPass = lines.findIndex((line, i) => i > fatal && line.startsWith('heap --max-old-space-size'))
        assert.ok(fatal > 0 && nextPass - fatal > 15, `FATAL at ${fatal}, next pass at ${nextPass}`)
        const config = JSON.parse(fs.readFileSync(`${fullProgress}-reconcile.json`, 'utf8'))
        assert.equal(config.mode, 'full_run')
        assert.equal(config.allowedQueues, undefined)
        assert.equal(config.ids, `${fullProgress}-ids.json`)
        assert.deepEqual(JSON.parse(fs.readFileSync(config.scope, 'utf8')).ids, [101, 102, 103])
        assert.match(fullWorker.stdout, /full_run: every mapped row from this run/)
        assert.match(fullWorker.stdout, /status --progress/)
        // Not given: the default worker count reaches the report.
        const args = JSON.parse(fs.readFileSync(path.join(fullProgress, 'stub-report-args.json'), 'utf8'))
        assert.equal(args[args.indexOf('--workers') + 1], String(Math.max(1, Math.min(8, os.cpus().length - 1))))
      })
      const scopedProgress = path.join(dir, 'runs', 'full-v2')
      const scoped = spawnSync(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath,
        '-WorkerWindow', '-Scope', 'full', '-Workspace', workspace, '-Library', libraryPath, '-Progress', scopedProgress,
        '-LibrarySha256', librarySha], { encoding: 'utf8', timeout: 300_000, windowsHide: true })
      check(`${label}: a heap marker counts only for its own pass; a later non-transient failure still stops the run`, () => {
        assert.notEqual(scoped.status, 0, scoped.stdout)
        assert.equal(fs.readFileSync(path.join(scopedProgress, 'stub-passes.txt'), 'utf8'), '2')
        assert.match(`${scoped.stdout}\n${scoped.stderr}`, /Probe failed \(exit 1\) with a non-transient error/)
        assert.equal(fs.readFileSync(`${scopedProgress}-probe.exit`, 'utf8').trim(), '1')
      })
      const tailProgress = path.join(dir, 'runs', 'tail-v1')
      const tail = spawnSync(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath,
        '-WorkerWindow', '-Scope', 'full', '-Workspace', workspace, '-Library', libraryPath, '-Progress', tailProgress,
        '-LibrarySha256', librarySha], { encoding: 'utf8', timeout: 300_000, windowsHide: true })
      check(`${label}: an earlier pass's transient error in the log never excuses a later pass's failure`, () => {
        assert.notEqual(tail.status, 0, tail.stdout)
        assert.equal(fs.readFileSync(path.join(tailProgress, 'stub-passes.txt'), 'utf8'), '2')
        assert.match(fs.readFileSync(`${tailProgress}-probe.log`, 'utf8'), /ECONNRESET[^]*schema mismatch/, 'pass 1 error is in the shared log')
        assert.match(`${tail.stdout}\n${tail.stderr}`, /Probe failed \(exit 1\) with a non-transient error/)
      })
      const resumeCheck = launch({ Scope: 'full', Ids: null, Progress: fullProgress, Resume: true })
      check(`${label}: -Resume of a finished full run is refused over its report`, () => {
        assert.notEqual(resumeCheck.status, 0)
        assert.match(`${resumeCheck.stdout}\n${resumeCheck.stderr}`, /Report already exists/)
      })
    } finally {
      for (const name of fs.readdirSync(path.dirname(fullProgress))) fs.rmSync(path.join(path.dirname(fullProgress), name), { recursive: true, force: true })
    }
  }
} finally { fs.rmSync(dir, { recursive: true, force: true }) }
if (!shells.length) console.log('skip: no PowerShell on this platform; static checks only')
console.log(`${passed} certified-target launcher checks passed`)
