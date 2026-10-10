/** Offline unattended retained-evidence diagnostics; never issues a certificate. */
import './windows-fs-retry.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { buildReplayPrelink, verifyReplayPrelink } from './benchmark-prelink.mjs'
import { deliveryTallyKey } from './replay-delivery-tally.mjs'
const here = path.dirname(fileURLToPath(import.meta.url))
const sha = value => createHash('sha256').update(value).digest('hex')
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'))
function atomic(file, value) { const tmp = file + '.tmp-' + process.pid; fs.writeFileSync(tmp, JSON.stringify(value, null, 2)); fs.renameSync(tmp, file) }
export function planQueue(ledger, tvDirectory) {
  const ids = new Set()
  return ledger.rows.filter(r => r.queue === 'faulty_match_verification').map(r => {
    if (!Number.isSafeInteger(r.malId) || ids.has(r.malId)) throw new Error('invalid_or_duplicate_queue_id')
    ids.add(r.malId)
    const tv = r.format === 'TV' && r.independent && tvDirectory
    return { malId: r.malId, id: r.anilistId, title: r.title, format: r.format, baseline: r.baseline?.outcome,
      file: tv ? path.join(tvDirectory, `probe-${r.anilistId}.json`) : r.baseline?.probePath,
      expectedSha256: tv ? null : r.baseline?.probeSha256,
      manifestFingerprint: tv ? r.independent.manifestFingerprint : null,
      evidence: tv ? 'fresh_tv_retained' : r.baseline?.segment || 'original' }
  })
}
export function sourceSeal(workspace) {
  const files=[]
  function walk(dir) { if (!fs.existsSync(dir)) return; for(const e of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))) {
    if (['node_modules','.git','dist','build'].includes(e.name) || e.isSymbolicLink()) continue
    const file=path.join(dir,e.name)
    if(e.isDirectory()) walk(file)
    else if(/\.(?:js|mjs|cjs|json|svelte|ts)$/.test(e.name)) files.push([path.relative(workspace,file).replaceAll('\\','/'),sha(fs.readFileSync(file))])
  } }
  for(const dir of ['common','client','electron','scripts','.local/scripts']) walk(path.join(workspace,dir))
  for(const name of ['package.json','pnpm-lock.yaml']) {const file=path.join(workspace,name);if(fs.existsSync(file))files.push([name,sha(fs.readFileSync(file))])}
  return {sha256:sha(JSON.stringify(files)),files}
}
// Children share one V8 compile cache inside the run directory; Node validates every entry
// against the module source, and the directory is removed once the run completes.
function dropCompileCache(dir){try{if(!fs.existsSync(dir))return;for(const e of fs.readdirSync(dir,{withFileTypes:true})){const sub=path.join(dir,e.name)
 if(e.isDirectory()){for(const f of fs.readdirSync(sub))fs.unlinkSync(path.join(sub,f));fs.rmdirSync(sub)}else fs.unlinkSync(sub)}fs.rmdirSync(dir)}catch(error){console.error(JSON.stringify({event:'compile_cache_cleanup_skipped',code:error.code||error.message}))}}
function args(argv) {
 const out={workspace:path.resolve(here,'..'),timeoutMs:180000,concurrency:2,boot:'stock'}
 for(let i=0;i<argv.length;i++){const a=argv[i];if(['--resume','--dry-run','--per-process'].includes(a))out[a.slice(2)]=true
 else if(['--ledger','--out','--workspace','--timeout-ms','--concurrency','--ids-file','--boot'].includes(a)){const v=argv[++i];if(!v||v.startsWith('--'))throw new Error('missing_argument:'+a);out[a.slice(2)]=v}
 else throw new Error('unknown_argument:'+a)}
 if(!out.ledger||!out.out)throw new Error('Usage: node scripts/benchmark-unresolved-run.mjs --ledger <ledger.json> --out <new-directory> [--resume] [--dry-run] [--timeout-ms 180000] [--concurrency 2] [--per-process] [--boot stock|stubs|prelink]')
 out.workspace=path.resolve(out.workspace);out.ledger=path.resolve(out.ledger);out.out=path.resolve(out.out);out.timeoutMs=Number(out['timeout-ms']||out.timeoutMs);out.concurrency=Number(out.concurrency)
 if(!Number.isSafeInteger(out.timeoutMs)||out.timeoutMs<100||!Number.isSafeInteger(out.concurrency)||out.concurrency<1||out.concurrency>8)throw new Error('invalid_limits')
 // Child boot (diagnostic speed only; verdicts must not depend on it). stock: in-thread loader hooks.
 // stubs: + SHIRU_BENCHMARK_STUBS=1 (parse-torrent's unused node-fetch chain is not loaded).
 // prelink: stubs, resolved once per run into hook-free copies (benchmark-prelink.mjs). Prelinked
 // copies bypass the warm worker's Anitomy counting shim, so prelink needs --per-process.
 if(!['stock','stubs','prelink'].includes(out.boot))throw new Error('invalid_boot')
 if(out.boot==='prelink'&&!out['per-process'])throw new Error('invalid_boot:prelink_requires_per_process')
 return out
}
/**
 * Which child boot a workspace supports. A tree from before the in-thread hooks
 * (no scripts/shiru-node-hooks-sync.mjs) runs the way the runner it shipped with did:
 * one process per row preloading the async shiru-node-hooks.mjs. Anything else that is
 * missing is refused before the first row, so a wrong --workspace cannot turn every row
 * into `blocked`.
 */
export function workspaceBoot(workspace,opts){
 const at=name=>path.join(workspace,'scripts',name),need=(name,reason)=>{if(!fs.existsSync(at(name)))throw new Error(reason+':'+at(name))}
 need('tv-selection-replay.mjs','workspace_missing_replay')
 const legacy=!fs.existsSync(at('shiru-node-hooks-sync.mjs'))
 if(legacy){need('shiru-node-hooks.mjs','workspace_missing_hooks');if(opts.boot!=='stock')throw new Error('invalid_boot:workspace_without_sync_hooks:'+opts.boot)}
 if(opts.boot==='prelink')need('benchmark-replay-boot.mjs','invalid_boot:workspace_missing_prelink_boot')
 const warmScript=at('tv-selection-replay-worker.mjs')
 return {legacy,hook:at(legacy?'shiru-node-hooks.mjs':'shiru-node-hooks-sync.mjs'),warmScript,warm:!legacy&&!opts['per-process']&&fs.existsSync(warmScript)}
}
export async function run(argv) {
 const opts=args(argv),ledgerBytes=fs.readFileSync(opts.ledger),ledger=JSON.parse(ledgerBytes)
 const boot=workspaceBoot(opts.workspace,opts)
 let plan=planQueue(ledger,ledger.inputs?.library?path.dirname(ledger.inputs.library):null)
 const fullQueueCount=plan.length
 if(opts['ids-file']){const subset=read(opts['ids-file']);const ids=new Set(subset.malIds);if(!Array.isArray(subset.malIds)||ids.size!==subset.malIds.length||[...ids].some(id=>!plan.some(r=>r.malId===id)))throw new Error('invalid_queue_subset');plan=plan.filter(r=>ids.has(r.malId))}
 if(opts['dry-run']){console.log(JSON.stringify({diagnosticOnly:true,total:plan.length,excludedOtherQueues:ledger.rows.length-plan.length,formats:plan.reduce((a,r)=>(a[r.format]=(a[r.format]||0)+1,a),{}),concurrency:opts.concurrency,timeoutMs:opts.timeoutMs,executor:boot.warm?'warm-worker':'process-per-row',hooks:boot.legacy?'async':'sync'}));return}
 fs.mkdirSync(opts.out,{recursive:true})
 const lock=path.join(opts.out,'runner.lock.json');let owned=false
 if(fs.existsSync(lock)){const prior=read(lock);let live=true;try{process.kill(prior.pid,0)}catch(e){if(e.code==='ESRCH')live=false}
 if(live)throw new Error('runner_already_live:'+prior.pid);if(!opts.resume)throw new Error('stale_lock_requires_resume');fs.unlinkSync(lock)}
 fs.writeFileSync(lock,JSON.stringify({pid:process.pid,startedAt:new Date().toISOString()}),{flag:'wx'});owned=true
 try {
 const seal=sourceSeal(opts.workspace),replay=path.join(opts.workspace,'scripts/tv-selection-replay.mjs'),hook=boot.hook
 // Rows replay in warm workers unless --per-process is given or the workspace has no worker (or only the async hooks).
 const warmScript=boot.warmScript,warmEnabled=boot.warm
 const identity={version:'unresolved-retained-run-v1',diagnosticOnly:true,ledgerSha256:sha(ledgerBytes),planSha256:sha(JSON.stringify(plan)),fullQueueCount,sourceSha256:seal.sha256,runnerSha256:sha(fs.readFileSync(fileURLToPath(import.meta.url))),replaySha256:sha(fs.readFileSync(replay)),workspace:opts.workspace,timeoutMs:opts.timeoutMs,concurrency:opts.concurrency,executor:warmEnabled?'warm-worker-v2':'process-per-row',
 ...(opts.boot==='stock'?{}:{boot:opts.boot}),...(boot.legacy?{hooks:'async'}:{})}
 const manifest=path.join(opts.out,'manifest.json'),resultDir=path.join(opts.out,'rows'),workDir=path.join(opts.out,'work'),compileCache=path.join(opts.out,'.node-compile-cache')
 if(fs.existsSync(manifest)){if(!opts.resume)throw new Error('existing_run_requires_resume');if(JSON.stringify(read(manifest).identity)!==JSON.stringify(identity))throw new Error('resume_inputs_changed')}
 else{if(opts.resume)throw new Error('resume_manifest_missing');atomic(manifest,{identity,createdAt:new Date().toISOString(),nodeVersion:process.version,plan,sourceFiles:seal.files})}
 fs.mkdirSync(resultDir,{recursive:true});fs.mkdirSync(workDir,{recursive:true})
 // Dispatch heaviest probes first so long rows overlap instead of finishing alone; plan/planSha256 keep ledger order.
 const size=file=>{try{return file?fs.statSync(file).size:0}catch{return 0}}
 const sizes=plan.map(r=>size(r.file)),order=plan.map((_,i)=>i).sort((a,b)=>sizes[b]-sizes[a]||plan[a].malId-plan[b].malId)
 const childEnv={...process.env,NODE_COMPILE_CACHE:compileCache};for(const key of ['SHIRU_BENCHMARK_STUBS','SHIRU_REPLAY_PRELINK'])delete childEnv[key]
 let childPreload=hook,prelinkFile=null
 if(opts.boot!=='stock')childEnv.SHIRU_BENCHMARK_STUBS='1'
 if(opts.boot==='prelink'){const dir=path.join(opts.out,'prelink',seal.sha256.slice(0,16)+'-'+process.pid+'-'+Date.now());prelinkFile=(await buildReplayPrelink({workspace:opts.workspace,dir,sealSha256:seal.sha256})).file
 verifyReplayPrelink(prelinkFile,seal.sha256);childPreload=path.join(opts.workspace,'scripts/benchmark-replay-boot.mjs');childEnv.SHIRU_REPLAY_PRELINK=prelinkFile}
 const results=new Map();let active=0,cursor=0,stop=false,progressError=null;const children=new Set();const started=Date.now()
 for(const row of plan){const file=path.join(resultDir,row.malId+'.json');if(!fs.existsSync(file))continue;const saved=read(file)
 const {checkpointSha256,...checkpointBody}=saved
 if(checkpointSha256!==sha(JSON.stringify(checkpointBody)))throw new Error('checkpoint_digest_mismatch:'+row.malId)
 if(saved.identitySha256!==sha(JSON.stringify(identity))||saved.malId!==row.malId)throw new Error('invalid_checkpoint:'+row.malId)
 if(saved.probeSha256&&sha(fs.readFileSync(row.file))!==saved.probeSha256)throw new Error('checkpoint_evidence_changed:'+row.malId)
 if(saved.artifactSha256&&sha(fs.readFileSync(saved.artifact))!==saved.artifactSha256)throw new Error('checkpoint_artifact_changed:'+row.malId)
 results.set(row.malId,saved)}
 const progress=state=>{const counts={};for(const r of results.values())counts[r.status]=(counts[r.status]||0)+1
 const summary={diagnosticOnly:true,certified:false,state,pid:process.pid,total:plan.length,completed:results.size,active,pending:plan.length-results.size,elapsedMs:Date.now()-started,counts,updatedAt:new Date().toISOString()};atomic(path.join(opts.out,'progress.json'),summary);return summary}
 const timer=setInterval(()=>{try{console.log(JSON.stringify(progress(stop?'stopping':'running')))}catch(error){progressError=error;interrupt()}},15000)
 const interrupt=()=>{stop=true;for(const child of children)child.kill()};process.once('SIGINT',interrupt);process.once('SIGTERM',interrupt)
 const childArgs=['--max-old-space-size=768','--import',pathToFileURL(childPreload).href,'--experimental-default-type=module']
 const replayArgs=(roster,output)=>[opts.workspace,roster,output,'1/1','--all-formats','--validate-raw-metadata']
 function perProcess(dir,roster,output){return new Promise(resolve=>{const stdout=fs.openSync(path.join(dir,'stdout.log'),'w'),stderr=fs.openSync(path.join(dir,'stderr.log'),'w');let timeout=false,done=false
 const child=spawn(process.execPath,[...childArgs,replay,...replayArgs(roster,output)],{cwd:opts.workspace,env:childEnv,windowsHide:true,stdio:['ignore',stdout,stderr]});children.add(child)
 const kill=setTimeout(()=>{timeout=true;child.kill()},opts.timeoutMs)
 const finish=value=>{if(done)return;done=true;clearTimeout(kill);children.delete(child);fs.closeSync(stdout);fs.closeSync(stderr);resolve(value)}
 child.once('error',e=>finish({error:e.message}));child.once('close',(code,signal)=>finish({code,signal,timeout}))})}
 const warm=createWarmPool()
 /**
  * Warm workers (tv-selection-replay-worker.mjs), one per concurrency slot, each replaying
  * one row at a time and writing the files a fresh replay process would. Process startup and
  * module loading used to cost more than most rows, so a worker pays them once.
  *
  * A row comes out of a worker only on the clean path: the job finished, nothing faulted and
  * nothing was printed outside it. Anything else (a throw, a crash, a process warning) clears
  * the row's partial files and replays it in its own process, today's path, so its outcome
  * is whatever that process gives, and the worker is recycled. The worker reports a job only
  * once everything the row left pending has run (the worker's `settle`), and the row is
  * accepted only after the worker answers a second check (`ack`) clean, so late rejections
  * and a non-zero exitCode count against the row as they would in its own process.
  *
  * Timeouts match a process per row, whose --timeout-ms covers Node start, hooks, imports,
  * the replay and exit. A worker that is not ready within --timeout-ms is killed and the row
  * runs in its own process (a slot whose worker fails to start twice stays per-process). A
  * warm job may use --timeout-ms minus that worker's measured boot time; past that, the worker
  * is killed and the row is replayed in its own process with the full --timeout-ms, so the
  * `timeout` status, code and signal always come from a fresh process, as before. A hanging
  * row therefore costs up to twice --timeout-ms. Rows that wrote to stderr are re-run per
  * process too, and if that output differs the warm path is switched off for the rest of the run.
  * SHIRU_WORKER_SELFCHECK=1 also replays every 20th warm row in its own process under
  * <out>/selfcheck and stops the run if anything but timing differs.
  */
 function createWarmPool(){
 const RECYCLE_ROWS=200,RECYCLE_HEAP=450*1024*1024,START_FAILURES=2,LOGS=['replay.json','replay.json.rows.ndjson','stdout.log','stderr.log']
 const pool={enabled:warmEnabled,selfcheck:process.env.SHIRU_WORKER_SELFCHECK==='1',fatal:null,stats:{workersStarted:0,bootTimeouts:0,warmRows:0,fallbackRows:0,timeouts:0,lateFaults:0,selfchecked:0,disabled:null},slots:Array.from({length:opts.concurrency},()=>({worker:null,failures:0}))}
 // Every worker not yet exited, retired ones included: the compile cache is dropped only after they are gone.
 // ('exit', not 'close': a child the runner disconnected exits without ever emitting 'close'.)
 const live=new Set()
 const quiet=out=>!out||(!out.stdout&&!out.stderr)
 const disable=reason=>{if(pool.enabled){pool.enabled=false;pool.stats.disabled=reason;console.error(JSON.stringify({warmWorkersDisabled:reason}))}}
 function start(){const child=spawn(process.execPath,[...childArgs,warmScript,opts.workspace],{cwd:opts.workspace,env:childEnv,windowsHide:true,stdio:['ignore','pipe','pipe','ipc']});children.add(child);pool.stats.workersStarted++
 const w={child,rows:0,listener:null,closed:null,diagnostic:'',spawnedAt:Date.now(),bootMs:null};w.exited=new Promise(r=>{child.once('exit',r);child.once('error',r)});live.add(w);w.exited.then(()=>live.delete(w));const note=d=>{w.diagnostic=(w.diagnostic+d).slice(-4000)}
 child.stdout.on('data',note);child.stderr.on('data',note)
 // Boot gets the budget a fresh process has for everything; a worker that never says 'ready' is killed, never waited on.
 w.ready=new Promise(resolve=>{const boot=setTimeout(()=>{pool.stats.bootTimeouts++;note('boot_timeout_after_ms:'+opts.timeoutMs);resolve(false);child.kill()},opts.timeoutMs)
 child.on('message',m=>{if(m?.type==='ready'){clearTimeout(boot);w.bootMs=Date.now()-w.spawnedAt;if(m.ok!==true)note(String(m.error));resolve(m.ok===true&&quiet(m.idleOutput))}else if(m?.type==='done'||m?.type==='acked')w.listener?.(m)})
 const gone=(code,signal)=>{if(w.closed)return;clearTimeout(boot);w.closed={code,signal};children.delete(child);resolve(false);w.listener?.({type:'closed',code,signal})}
 child.once('error',e=>{note(String(e?.message));gone(null,null)});child.once('close',gone)})
 return w}
 function retire(slot){const w=slot.worker;slot.worker=null;if(!w||w.closed)return;try{w.child.disconnect()}catch{};setTimeout(()=>{if(!w.closed)w.child.kill()},5000).unref()}
 /** Resolves with the clean 'done' once acknowledged, a failed 'done' or 'acked', 'closed', or 'timeout' (worker being killed). */
 function job(w,argv){return new Promise(resolve=>{let settled=false,done=null
 const send=message=>{try{w.child.send(message,e=>{if(e)w.child.kill()})}catch{w.child.kill()}}
 const finish=m=>{if(settled)return;settled=true;clearTimeout(kill);w.listener=null;resolve(m)}
 const kill=setTimeout(()=>{pool.stats.timeouts++;finish({type:'timeout'});w.child.kill()},Math.max(1,opts.timeoutMs-w.bootMs))
 w.listener=m=>{
 if(m.type==='done'){if(!m.ok||done)return finish({...m,ok:false});done=m;return send({type:'ack'})}
 if(m.type==='acked'){if(!done)return finish({type:'done',ok:false,error:'unexpected_ack'});if(!m.ok)pool.stats.lateFaults++;return finish(m.ok?done:{...done,ok:false,error:m.error})}
 finish(m)}
 if(w.closed)return w.listener({type:'closed',...w.closed})
 send({type:'job',argv})})}
 const clear=dir=>{for(const name of LOGS)try{fs.unlinkSync(path.join(dir,name))}catch(e){if(e.code!=='ENOENT')throw e}}
 const fallback=async(dir,roster,output)=>{clear(dir);pool.stats.fallbackRows++;return perProcess(dir,roster,output)}
 const stdoutLines=file=>fs.readFileSync(file,'utf8').split('\n').filter(Boolean).map(line=>{try{const {output,elapsedMs,...rest}=JSON.parse(line);return rest}catch{return line}})
 async function selfcheck(malId,dir,roster){const base=path.join(opts.out,'selfcheck');fs.mkdirSync(base,{recursive:true})
 const other=fs.mkdtempSync(path.join(base,malId+'-')),otherRoster=path.join(other,'roster.json');fs.copyFileSync(roster,otherRoster)
 const child=await perProcess(other,otherRoster,path.join(other,'replay.json'));pool.stats.selfchecked++
 const report=d=>{const {elapsedMs,...rest}=read(path.join(d,'replay.json'));return rest}
 const same=isDeepStrictEqual(child,{code:0,signal:null,timeout:false})&&isDeepStrictEqual(report(dir),report(other))
 &&fs.readFileSync(path.join(dir,'replay.json.rows.ndjson'),'utf8')===fs.readFileSync(path.join(other,'replay.json.rows.ndjson'),'utf8')
 &&isDeepStrictEqual(stdoutLines(path.join(dir,'stdout.log')),stdoutLines(path.join(other,'stdout.log')))
 &&fs.readFileSync(path.join(dir,'stderr.log')).equals(fs.readFileSync(path.join(other,'stderr.log')))
 if(!same){pool.fatal=new Error('warm_worker_selfcheck_mismatch:'+malId+':'+other);interrupt()}}
 /** @returns {Promise<object|null>} the child result, or null when the row must be replayed in its own process. */
 async function execute(slotIndex,malId,dir,roster,output){
 if(!pool.enabled||stop)return null
 const slot=pool.slots[slotIndex]
 if(!slot.worker){if(slot.failures>=START_FAILURES)return null;slot.worker=start()}
 const w=slot.worker
 if(!await w.ready){slot.failures++;retire(slot);console.error(JSON.stringify({warmWorkerStartFailed:w.closed||true,diagnostic:w.diagnostic.slice(-1000)}));return null}
 const m=await job(w,replayArgs(roster,output))
 if(m.type==='closed'||m.type==='timeout'){slot.worker=null
 // Interrupted: the row is not saved, so no process is started for it.
 if(stop){for(const name of ['stdout.log','stderr.log'])if(!fs.existsSync(path.join(dir,name)))fs.writeFileSync(path.join(dir,name),'');return {code:m.code??null,signal:m.signal??null,timeout:false}}
 return fallback(dir,roster,output)}
 w.rows++
 if(!quiet(m.idleOutput)){disable('worker_output_outside_job');retire(slot);return fallback(dir,roster,output)}
 if(!m.ok){retire(slot);return fallback(dir,roster,output)}
 if(w.rows>=RECYCLE_ROWS||m.heapUsed>RECYCLE_HEAP)retire(slot)
 const stdout=Buffer.from(m.stdout,'base64'),stderr=Buffer.from(m.stderr,'base64')
 if(stderr.length){const child=await fallback(dir,roster,output);if(!fs.readFileSync(path.join(dir,'stderr.log')).equals(stderr))disable('worker_stderr_differs_from_process');return child}
 fs.writeFileSync(path.join(dir,'stdout.log'),stdout);fs.writeFileSync(path.join(dir,'stderr.log'),stderr)
 pool.stats.warmRows++
 if(pool.selfcheck&&pool.stats.warmRows%20===1)await selfcheck(malId,dir,roster)
 return {code:0,signal:null,timeout:false}}
 return {execute,stats:pool.stats,get fatal(){return pool.fatal},close(){for(const slot of pool.slots)retire(slot);return Promise.all([...live].map(w=>w.exited))}}
 }
 async function execute(entry,slotIndex){const result={malId:entry.malId,id:entry.id,diagnosticOnly:true,certified:false,identitySha256:sha(JSON.stringify(identity)),evidence:entry.evidence,startedAt:new Date().toISOString()}
 try {
 if(!entry.id||!entry.file)throw new Error('missing_probe_identity')
 const bytes=fs.readFileSync(entry.file);result.probeSha256=sha(bytes);if(entry.expectedSha256&&entry.expectedSha256!==result.probeSha256)throw new Error('probe_digest_mismatch')
 const probe=JSON.parse(bytes);if(probe.id!==entry.id||probe.format!==entry.format)throw new Error('probe_identity_or_format_mismatch')
 if(entry.manifestFingerprint&&probe.runManifestFingerprint!==entry.manifestFingerprint)throw new Error('tv_manifest_binding_mismatch')
 if(!probe.targetSnapshot||!Array.isArray(probe.strictReplay?.cascade?.candidatePool)||!probe.strictReplay?.runtimeCache)throw new Error('retained_replay_inputs_missing')
 const dir=fs.mkdtempSync(path.join(workDir,entry.malId+'-')),roster=path.join(dir,'roster.json'),output=path.join(dir,'replay.json')
 atomic(roster,{rows:[{id:entry.id,format:entry.format,outcome:entry.baseline||'unproven',partition:'unresolved',file:entry.file,sha256:result.probeSha256,sourceDirectory:path.dirname(entry.file)}]})
 const childResult=await warm.execute(slotIndex,entry.malId,dir,roster,output)||await perProcess(dir,roster,output)
 result.child=childResult;result.artifact=output
 if(stop){result.status='interrupted';result.finishedAt=new Date().toISOString();return result}
 if(childResult.timeout){result.status='timeout';result.finishedAt=new Date().toISOString();return result}
 if(childResult.error||childResult.code!==0)throw new Error('replay_process_failed')
 const artifactBytes=fs.readFileSync(output);result.artifactSha256=sha(artifactBytes)
 const report=JSON.parse(artifactBytes),row=report.rows?.[0];if(report.diagnosticOnly!==true||report.rows?.length!==1||row.id!==entry.id||row.sourceSha256!==result.probeSha256)throw new Error('replay_output_binding_mismatch')
 // Same filing as the replay itself (replay-delivery-tally.mjs): a delivery replayed without the
 // nyaa deletion gate keeps its `_ungated` status rather than counting as a gated pass.
 result.replay=row;result.status=row.error?'replay_error':row.delivery?.ok?deliveryTallyKey(row.delivery):'unresolved';if(row.error)result.error=row.error
 if(sha(fs.readFileSync(entry.file))!==result.probeSha256)throw new Error('probe_changed_during_replay')
 }catch(e){result.status='blocked';result.error=String(e.message).slice(0,500)}
 result.finishedAt=new Date().toISOString();return result}
 try {
 async function worker(slotIndex){while(!stop&&cursor<plan.length){const entry=plan[order[cursor++]];if(results.has(entry.malId))continue;active++
 const result=await execute(entry,slotIndex);active--;if(result.status==='interrupted')continue
 result.checkpointSha256=sha(JSON.stringify(result));atomic(path.join(resultDir,entry.malId+'.json'),result);results.set(entry.malId,result)}}
 const workers=await Promise.allSettled(Array.from({length:opts.concurrency},(_,slotIndex)=>worker(slotIndex).catch(error=>{interrupt();throw error})))
 await warm.close()
 const failure=workers.find(r=>r.status==='rejected');if(failure)throw failure.reason
 if(warm.fatal)throw warm.fatal
 if(warmEnabled)console.log(JSON.stringify({warmWorkers:warm.stats}))
 if(progressError)throw progressError
 if(prelinkFile){try{verifyReplayPrelink(prelinkFile,identity.sourceSha256)}catch(error){progress('invalid_prelink_changed');throw new Error('prelink_changed_during_run_results_not_valid:'+error.message)}}
 if(sourceSeal(opts.workspace).sha256!==identity.sourceSha256){progress('invalid_source_changed');throw new Error('source_changed_during_run_results_not_valid')}
 // Every row blocked is a broken setup (workspace, hooks, evidence paths), never a finished run.
 if(!stop&&results.size&&[...results.values()].every(r=>r.status==='blocked')){const errors=[...new Set([...results.values()].map(r=>r.error))].slice(0,3)
 console.log(JSON.stringify(progress('failed_all_rows_blocked')));throw new Error('all_rows_blocked:'+errors.join('|'))}
 if(!stop)dropCompileCache(compileCache)
 console.log(JSON.stringify(progress(stop?'interrupted':'complete')))
 }finally{warm.close();clearInterval(timer);process.removeListener('SIGINT',interrupt);process.removeListener('SIGTERM',interrupt)}
 }finally{if(owned)fs.unlinkSync(lock)}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))run(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1})

