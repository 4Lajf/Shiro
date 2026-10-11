import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { planQueue } from './benchmark-unresolved-run.mjs'
const hash=x=>createHash('sha256').update(x).digest('hex')
const root=fs.mkdtempSync(path.join(os.tmpdir(),'shiru-unresolved-test-'))
const runner=path.resolve('scripts/benchmark-unresolved-run.mjs')
try {
 fs.mkdirSync(path.join(root,'scripts'))
 fs.writeFileSync(path.join(root,'scripts/shiru-node-hooks-sync.mjs'),'')
 fs.writeFileSync(path.join(root,'scripts/tv-selection-replay.mjs'),`import fs from 'node:fs';const [w,r,o]=process.argv.slice(2);const e=JSON.parse(fs.readFileSync(r)).rows[0];if(e.id===2){setInterval(()=>{},1000)}else {fs.writeFileSync(o,JSON.stringify({diagnosticOnly:true,rows:[{id:e.id,sourceSha256:e.sha256,...(e.id===3?{error:'missing_retained_evidence'}:{delivery:{ok:true,reason:'verified_delivery',existenceGate:'recorded_receipts'}})}]}))}`)
 const rows=[]
 for(const [id,format] of [[1,'TV'],[2,'MOVIE'],[3,'OVA']]){const file=path.join(root,'probe-'+id+'.json'),bytes=JSON.stringify({id,format,targetSnapshot:{},strictReplay:{cascade:{candidatePool:[]},runtimeCache:{}}});fs.writeFileSync(file,bytes);rows.push({malId:id,anilistId:id,format,queue:'faulty_match_verification',baseline:{outcome:'unproven',probePath:file,probeSha256:hash(bytes)}})}
 rows.push({malId:4,anilistId:4,queue:'preserve_verified'})
 assert.equal(planQueue({rows},null).length,3)
 assert.throws(()=>planQueue({rows:[rows[0],rows[0]]},null),/duplicate/)
 const ledger=path.join(root,'ledger.json'),out=path.join(root,'output');fs.writeFileSync(ledger,JSON.stringify({rows}))
 const base=[runner,'--ledger',ledger,'--out',out,'--workspace',root,'--timeout-ms','15000','--concurrency','2']
 const call=extra=>spawnSync(process.execPath,[...base,...extra],{encoding:'utf8',timeout:120000,windowsHide:true})
 const badBoot=call(['--boot','bogus']);assert.notEqual(badBoot.status,0);assert.match(badBoot.stderr,/invalid_boot/);assert.equal(fs.existsSync(out),false)
 const dry=call(['--dry-run']);assert.equal(dry.status,0,dry.stderr);assert.equal(fs.existsSync(out),false)
 const wide=call(['--dry-run','--concurrency','8']);assert.equal(wide.status,0,wide.stderr);const over=call(['--dry-run','--concurrency','9']);assert.notEqual(over.status,0);assert.match(over.stderr,/invalid_limits/)
 const first=call([]);assert.equal(first.status,0,first.stderr)
 const summary=JSON.parse(fs.readFileSync(path.join(out,'progress.json')));assert.equal(summary.completed,3);assert.equal(summary.certified,false);assert.equal(summary.counts.timeout,1);assert.equal(summary.counts.replay_error,1);assert.equal(summary.counts.retained_delivery_diagnostic_ok,1,'a deletion-gated delivery is a gated pass')
 assert.equal('boot' in JSON.parse(fs.readFileSync(path.join(out,'manifest.json'))).identity,false,'stock boot keeps the historical run identity')
 const otherBoot=call(['--resume','--boot','stubs']);assert.notEqual(otherBoot.status,0);assert.match(otherBoot.stderr,/resume_inputs_changed/)
 const saved=fs.readFileSync(path.join(out,'rows/1.json'),'utf8');const resumed=call(['--resume']);assert.equal(resumed.status,0,resumed.stderr);assert.equal(fs.readFileSync(path.join(out,'rows/1.json'),'utf8'),saved)
 fs.appendFileSync(path.join(root,'scripts/shiru-node-hooks-sync.mjs'),'\n');const changed=call(['--resume']);assert.notEqual(changed.status,0);assert.match(changed.stderr,/resume_inputs_changed/)
 // Warm workers: row 1 is served warm; row 2 hangs until the worker is killed and is then timed by its
 // own process; row 3 crashes the worker after a partial write and must be replayed by its own
 // process from a clean directory.
 fs.writeFileSync(path.join(root,'scripts/tv-selection-replay-worker.mjs'),`import fs from 'node:fs';process.on('disconnect',()=>process.exit(0));process.on('message',m=>{if(m.type!=='job')return;const [w,r,o]=m.argv;const e=JSON.parse(fs.readFileSync(r)).rows[0];if(e.id===2)return;if(e.id===3){fs.writeFileSync(o+'.rows.ndjson','partial');process.exit(9)};fs.writeFileSync(o,JSON.stringify({diagnosticOnly:true,rows:[{id:e.id,sourceSha256:e.sha256,delivery:{ok:true,reason:'verified_delivery',existenceGate:'recorded_receipts'}}]}));process.send({type:'done',ok:true,stdout:Buffer.from('warm\\n').toString('base64'),stderr:'',heapUsed:0,idleOutput:{stdout:'',stderr:''}})});process.on('message',m=>{if(m.type==='ack')process.send({type:'acked',ok:true})});process.send({type:'ready',ok:true,idleOutput:{stdout:'',stderr:''}})`)
 const warmOut=path.join(root,'warm'),warm=spawnSync(process.execPath,[runner,'--ledger',ledger,'--out',warmOut,'--workspace',root,'--timeout-ms','15000','--concurrency','2'],{encoding:'utf8',timeout:120000,windowsHide:true});assert.equal(warm.status,0,warm.stderr)
 const warmSummary=JSON.parse(fs.readFileSync(path.join(warmOut,'progress.json')));assert.deepEqual(warmSummary.counts,summary.counts)
 assert.equal(JSON.parse(fs.readFileSync(path.join(warmOut,'manifest.json'))).identity.executor,'warm-worker-v2')
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(warmOut,'rows/1.json'))).replay,JSON.parse(saved).replay)
 const stats=warm.stdout.split('\n').filter(Boolean).map(l=>JSON.parse(l)).find(l=>l.warmWorkers)?.warmWorkers;assert.equal(stats.warmRows,1);assert.equal(stats.fallbackRows,2);assert.equal(stats.timeouts,1)
 const workOf=id=>path.join(warmOut,'work',fs.readdirSync(path.join(warmOut,'work')).find(d=>d.startsWith(id+'-')))
 assert.equal(fs.readFileSync(path.join(workOf(1),'stdout.log'),'utf8'),'warm\n');assert.equal(fs.existsSync(path.join(workOf(3),'replay.json.rows.ndjson')),false)
 const warmPrelink=call(['--boot','prelink','--dry-run']);assert.notEqual(warmPrelink.status,0);assert.match(warmPrelink.stderr,/prelink_requires_per_process/)
 assert.equal(fs.existsSync(path.join(warmOut,'.node-compile-cache')),false,'compile cache removed after a completed run')
 const perProcess=spawnSync(process.execPath,[runner,'--ledger',ledger,'--out',path.join(root,'per-process'),'--workspace',root,'--timeout-ms','15000','--concurrency','2','--per-process','--dry-run'],{encoding:'utf8',timeout:120000,windowsHide:true});assert.equal(perProcess.status,0,perProcess.stderr)
 const workspace=(name,files)=>{const ws=path.join(root,name);fs.mkdirSync(path.join(ws,'scripts'),{recursive:true});for(const [file,text] of Object.entries(files))fs.writeFileSync(path.join(ws,'scripts',file),text);return ws}
 const runIn=(ws,name,extra=[])=>{const dir=path.join(root,name+'-out');const r=spawnSync(process.execPath,[runner,'--ledger',ledger,'--out',dir,'--workspace',ws,'--timeout-ms','15000','--concurrency','2',...extra],{encoding:'utf8',timeout:120000,windowsHide:true});return {...r,dir,progress:()=>JSON.parse(fs.readFileSync(path.join(dir,'progress.json'))),identity:()=>JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'))).identity}}
 const replaySource=fs.readFileSync(path.join(root,'scripts/tv-selection-replay.mjs'),'utf8')
 // A workspace from before the in-thread hooks runs per process with its own async hooks, not as all-blocked rows.
 const legacy=runIn(workspace('legacy',{'shiru-node-hooks.mjs':'','tv-selection-replay.mjs':replaySource}),'legacy');assert.equal(legacy.status,0,legacy.stderr)
 assert.deepEqual(legacy.progress().counts,summary.counts);assert.equal(legacy.identity().executor,'process-per-row');assert.equal(legacy.identity().hooks,'async')
 const legacyStubs=runIn(path.join(root,'legacy'),'legacy-stubs',['--boot','stubs']);assert.notEqual(legacyStubs.status,0);assert.match(legacyStubs.stderr,/workspace_without_sync_hooks/)
 const noHooks=runIn(workspace('no-hooks',{'tv-selection-replay.mjs':replaySource}),'no-hooks');assert.notEqual(noHooks.status,0);assert.match(noHooks.stderr,/workspace_missing_hooks/);assert.equal(fs.existsSync(noHooks.dir),false)
 // Every row blocked is a failed run, not a complete one.
 const broken=runIn(workspace('broken',{'shiru-node-hooks-sync.mjs':'','tv-selection-replay.mjs':'process.exit(3)'}),'broken');assert.notEqual(broken.status,0);assert.match(broken.stderr,/all_rows_blocked:replay_process_failed/);assert.equal(broken.progress().state,'failed_all_rows_blocked')
 // A worker that never reports ready is killed at the boot timeout; its rows run per process and the run still ends.
 const silent=runIn(workspace('silent',{'shiru-node-hooks-sync.mjs':'','tv-selection-replay.mjs':replaySource,'tv-selection-replay-worker.mjs':`process.on('disconnect',()=>process.exit(0));setInterval(()=>{},1000)`}),'silent',['--timeout-ms','4000'])
 assert.equal(silent.status,0,silent.stderr);assert.deepEqual(silent.progress().counts,summary.counts)
 const silentStats=silent.stdout.split('\n').filter(Boolean).map(l=>JSON.parse(l)).find(l=>l.warmWorkers)?.warmWorkers;assert.ok(silentStats.bootTimeouts>=2,JSON.stringify(silentStats));assert.equal(silentStats.warmRows,0)
 // The real worker over a stand-in replay: a rejection and an exitCode left behind by a row decide that
 // row as they would in its own process, and the worker is recycled before the next row.
 const lateRows=[]
 for(const id of [11,12,13,14]){const file=path.join(root,'probe-'+id+'.json'),bytes=JSON.stringify({id,format:'TV',targetSnapshot:{},strictReplay:{cascade:{candidatePool:[]},runtimeCache:{}}});fs.writeFileSync(file,bytes);lateRows.push({malId:id,anilistId:id,format:'TV',queue:'faulty_match_verification',baseline:{outcome:'unproven',probePath:file,probeSha256:hash(bytes)}})}
 const lateLedger=path.join(root,'late-ledger.json');fs.writeFileSync(lateLedger,JSON.stringify({rows:lateRows}))
 const lateWs=workspace('late',{'shiru-node-hooks-sync.mjs':'',
  'anitomyscript-counting-shim.mjs':`export default function anitomyscript(){};export const anitomyCallCount=()=>0;export const bootAnitomy=()=>{}`,
  'tv-selection-replay.mjs':`import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url'
export async function loadReplayRuntime(){}
export async function replayRoster(argv){const [w,r,o]=argv;const e=JSON.parse(fs.readFileSync(r)).rows[0]
 if(e.id===12)setTimeout(()=>{Promise.reject(new Error('late_rejection'))},50)
 if(e.id===13)setTimeout(()=>{process.exitCode=1},50)
 fs.writeFileSync(o,JSON.stringify({diagnosticOnly:true,rows:[{id:e.id,sourceSha256:e.sha256,delivery:{ok:true}}]}))}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await replayRoster(process.argv.slice(2))`})
 for(const file of ['tv-selection-replay-worker.mjs','tv-selection-replay-worker-resolve.mjs'])fs.copyFileSync(path.resolve('scripts',file),path.join(lateWs,'scripts',file))
 const lateRun=extra=>{const dir=path.join(root,'late-'+extra.length+'-out');const r=spawnSync(process.execPath,[runner,'--ledger',lateLedger,'--out',dir,'--workspace',lateWs,'--timeout-ms','15000','--concurrency','1',...extra],{encoding:'utf8',timeout:120000,windowsHide:true})
  assert.equal(r.status,0,r.stderr);return {r,statuses:Object.fromEntries([11,12,13,14].map(id=>{const row=JSON.parse(fs.readFileSync(path.join(dir,'rows',id+'.json')));return [id,row.status+':'+(row.error||'')]}))}}
 const lateFresh=lateRun(['--per-process']),lateWarm=lateRun([])
 // Those fixture deliveries carry no existenceGate: replayed without the nyaa deletion gate,
 // they keep the replay's own `_ungated` status (replay-delivery-tally.mjs), never a gated pass.
 assert.deepEqual(lateFresh.statuses,{11:'retained_delivery_diagnostic_ok_ungated:',12:'blocked:replay_process_failed',13:'blocked:replay_process_failed',14:'retained_delivery_diagnostic_ok_ungated:'})
 assert.deepEqual(lateWarm.statuses,lateFresh.statuses)
 const lateStats=lateWarm.r.stdout.split('\n').filter(Boolean).map(l=>JSON.parse(l)).find(l=>l.warmWorkers)?.warmWorkers
 assert.equal(lateStats.warmRows,2,JSON.stringify(lateStats));assert.equal(lateStats.fallbackRows,2);assert.equal(lateStats.workersStarted,3)
 console.log('Unresolved runner tests passed: queue exclusion, duplicate refusal, dry-run, all-format children, timeout, errors, atomic resume, boot validation and binding, source binding, warm workers with process fallback, boot timeout, late faults, legacy workspaces and all-blocked runs')
} finally {assert.ok(root.startsWith(path.join(os.tmpdir(),'shiru-unresolved-test-')));fs.rmSync(root,{recursive:true,force:true})}
