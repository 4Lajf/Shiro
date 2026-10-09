/** Offline unattended retained-evidence diagnostics; never issues a certificate. */
import './windows-fs-retry.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildReplayPrelink, verifyReplayPrelink } from './benchmark-prelink.mjs'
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
function args(argv) {
 const out={workspace:path.resolve(here,'..'),timeoutMs:180000,concurrency:2,boot:'stock'}
 for(let i=0;i<argv.length;i++){const a=argv[i];if(['--resume','--dry-run'].includes(a))out[a.slice(2)]=true
 else if(['--ledger','--out','--workspace','--timeout-ms','--concurrency','--ids-file','--boot'].includes(a)){const v=argv[++i];if(!v||v.startsWith('--'))throw new Error('missing_argument:'+a);out[a.slice(2)]=v}
 else throw new Error('unknown_argument:'+a)}
 if(!out.ledger||!out.out)throw new Error('Usage: node scripts/benchmark-unresolved-run.mjs --ledger <ledger.json> --out <new-directory> [--resume] [--dry-run] [--timeout-ms 180000] [--concurrency 2] [--boot stock|stubs|prelink]')
 out.workspace=path.resolve(out.workspace);out.ledger=path.resolve(out.ledger);out.out=path.resolve(out.out);out.timeoutMs=Number(out['timeout-ms']||out.timeoutMs);out.concurrency=Number(out.concurrency)
 if(!Number.isSafeInteger(out.timeoutMs)||out.timeoutMs<100||!Number.isSafeInteger(out.concurrency)||out.concurrency<1||out.concurrency>4)throw new Error('invalid_limits')
 // Child boot (diagnostic speed only; verdicts must not depend on it). stock: loader hooks per child.
 // stubs: + SHIRU_BENCHMARK_STUBS=1 (parse-torrent's unused node-fetch chain is not loaded).
 // prelink: stubs, resolved once per run into hook-free copies (benchmark-prelink.mjs).
 if(!['stock','stubs','prelink'].includes(out.boot))throw new Error('invalid_boot')
 return out
}
export async function run(argv) {
 const opts=args(argv),ledgerBytes=fs.readFileSync(opts.ledger),ledger=JSON.parse(ledgerBytes)
 let plan=planQueue(ledger,ledger.inputs?.library?path.dirname(ledger.inputs.library):null)
 const fullQueueCount=plan.length
 if(opts['ids-file']){const subset=read(opts['ids-file']);const ids=new Set(subset.malIds);if(!Array.isArray(subset.malIds)||ids.size!==subset.malIds.length||[...ids].some(id=>!plan.some(r=>r.malId===id)))throw new Error('invalid_queue_subset');plan=plan.filter(r=>ids.has(r.malId))}
 if(opts['dry-run']){console.log(JSON.stringify({diagnosticOnly:true,total:plan.length,excludedOtherQueues:ledger.rows.length-plan.length,formats:plan.reduce((a,r)=>(a[r.format]=(a[r.format]||0)+1,a),{}),concurrency:opts.concurrency,timeoutMs:opts.timeoutMs}));return}
 fs.mkdirSync(opts.out,{recursive:true})
 const lock=path.join(opts.out,'runner.lock.json');let owned=false
 if(fs.existsSync(lock)){const prior=read(lock);let live=true;try{process.kill(prior.pid,0)}catch(e){if(e.code==='ESRCH')live=false}
 if(live)throw new Error('runner_already_live:'+prior.pid);if(!opts.resume)throw new Error('stale_lock_requires_resume');fs.unlinkSync(lock)}
 fs.writeFileSync(lock,JSON.stringify({pid:process.pid,startedAt:new Date().toISOString()}),{flag:'wx'});owned=true
 try {
 const seal=sourceSeal(opts.workspace),replay=path.join(opts.workspace,'scripts/tv-selection-replay.mjs'),hook=path.join(opts.workspace,'scripts/shiru-node-hooks.mjs')
 const identity={version:'unresolved-retained-run-v1',diagnosticOnly:true,ledgerSha256:sha(ledgerBytes),planSha256:sha(JSON.stringify(plan)),fullQueueCount,sourceSha256:seal.sha256,runnerSha256:sha(fs.readFileSync(fileURLToPath(import.meta.url))),replaySha256:sha(fs.readFileSync(replay)),workspace:opts.workspace,timeoutMs:opts.timeoutMs,concurrency:opts.concurrency,
 ...(opts.boot==='stock'?{}:{boot:opts.boot})}
 const manifest=path.join(opts.out,'manifest.json'),resultDir=path.join(opts.out,'rows'),workDir=path.join(opts.out,'work')
 if(fs.existsSync(manifest)){if(!opts.resume)throw new Error('existing_run_requires_resume');if(JSON.stringify(read(manifest).identity)!==JSON.stringify(identity))throw new Error('resume_inputs_changed')}
 else{if(opts.resume)throw new Error('resume_manifest_missing');atomic(manifest,{identity,createdAt:new Date().toISOString(),plan,sourceFiles:seal.files})}
 fs.mkdirSync(resultDir,{recursive:true});fs.mkdirSync(workDir,{recursive:true})
 const childEnv={...process.env};for(const key of ['SHIRU_BENCHMARK_STUBS','SHIRU_REPLAY_PRELINK'])delete childEnv[key]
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
 async function execute(entry){const result={malId:entry.malId,id:entry.id,diagnosticOnly:true,certified:false,identitySha256:sha(JSON.stringify(identity)),evidence:entry.evidence,startedAt:new Date().toISOString()}
 try {
 if(!entry.id||!entry.file)throw new Error('missing_probe_identity')
 const bytes=fs.readFileSync(entry.file);result.probeSha256=sha(bytes);if(entry.expectedSha256&&entry.expectedSha256!==result.probeSha256)throw new Error('probe_digest_mismatch')
 const probe=JSON.parse(bytes);if(probe.id!==entry.id||probe.format!==entry.format)throw new Error('probe_identity_or_format_mismatch')
 if(entry.manifestFingerprint&&probe.runManifestFingerprint!==entry.manifestFingerprint)throw new Error('tv_manifest_binding_mismatch')
 if(!probe.targetSnapshot||!Array.isArray(probe.strictReplay?.cascade?.candidatePool)||!probe.strictReplay?.runtimeCache)throw new Error('retained_replay_inputs_missing')
 const dir=fs.mkdtempSync(path.join(workDir,entry.malId+'-')),roster=path.join(dir,'roster.json'),output=path.join(dir,'replay.json')
 atomic(roster,{rows:[{id:entry.id,format:entry.format,outcome:entry.baseline||'unproven',partition:'unresolved',file:entry.file,sha256:result.probeSha256,sourceDirectory:path.dirname(entry.file)}]})
 const childResult=await new Promise(resolve=>{const stdout=fs.openSync(path.join(dir,'stdout.log'),'w'),stderr=fs.openSync(path.join(dir,'stderr.log'),'w');let timeout=false,done=false
 const child=spawn(process.execPath,['--max-old-space-size=768','--import',pathToFileURL(childPreload).href,'--experimental-default-type=module',replay,opts.workspace,roster,output,'1/1','--all-formats','--validate-raw-metadata'],{cwd:opts.workspace,windowsHide:true,stdio:['ignore',stdout,stderr],env:childEnv});children.add(child)
 const kill=setTimeout(()=>{timeout=true;child.kill()},opts.timeoutMs)
 const finish=value=>{if(done)return;done=true;clearTimeout(kill);children.delete(child);fs.closeSync(stdout);fs.closeSync(stderr);resolve(value)}
 child.once('error',e=>finish({error:e.message}));child.once('close',(code,signal)=>finish({code,signal,timeout}))})
 result.child=childResult;result.artifact=output
 if(stop){result.status='interrupted';result.finishedAt=new Date().toISOString();return result}
 if(childResult.timeout){result.status='timeout';result.finishedAt=new Date().toISOString();return result}
 if(childResult.error||childResult.code!==0)throw new Error('replay_process_failed')
 const artifactBytes=fs.readFileSync(output);result.artifactSha256=sha(artifactBytes)
 const report=JSON.parse(artifactBytes),row=report.rows?.[0];if(report.diagnosticOnly!==true||report.rows?.length!==1||row.id!==entry.id||row.sourceSha256!==result.probeSha256)throw new Error('replay_output_binding_mismatch')
 result.replay=row;result.status=row.error?'replay_error':row.delivery?.ok?(row.delivery.reason==='verified_delivery_availability_unknown'?'file_verified_availability_unknown':'retained_delivery_diagnostic_ok'):'unresolved';if(row.error)result.error=row.error
 if(sha(fs.readFileSync(entry.file))!==result.probeSha256)throw new Error('probe_changed_during_replay')
 }catch(e){result.status='blocked';result.error=String(e.message).slice(0,500)}
 result.finishedAt=new Date().toISOString();return result}
 try {
 async function worker(){while(!stop&&cursor<plan.length){const entry=plan[cursor++];if(results.has(entry.malId))continue;active++
 const result=await execute(entry);active--;if(result.status==='interrupted')continue
 result.checkpointSha256=sha(JSON.stringify(result));atomic(path.join(resultDir,entry.malId+'.json'),result);results.set(entry.malId,result);progress('running')}}
 const workers=await Promise.allSettled(Array.from({length:opts.concurrency},()=>worker().catch(error=>{interrupt();throw error})))
 const failure=workers.find(r=>r.status==='rejected');if(failure)throw failure.reason
 if(progressError)throw progressError
 if(prelinkFile){try{verifyReplayPrelink(prelinkFile,identity.sourceSha256)}catch(error){progress('invalid_prelink_changed');throw new Error('prelink_changed_during_run_results_not_valid:'+error.message)}}
 if(sourceSeal(opts.workspace).sha256!==identity.sourceSha256){progress('invalid_source_changed');throw new Error('source_changed_during_run_results_not_valid')}
 console.log(JSON.stringify(progress(stop?'interrupted':'complete')))
 }finally{clearInterval(timer);process.removeListener('SIGINT',interrupt);process.removeListener('SIGTERM',interrupt)}
 }finally{if(owned)fs.unlinkSync(lock)}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))run(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1})

