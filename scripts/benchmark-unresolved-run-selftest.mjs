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
 fs.writeFileSync(path.join(root,'scripts/tv-selection-replay.mjs'),`import fs from 'node:fs';const [w,r,o]=process.argv.slice(2);const e=JSON.parse(fs.readFileSync(r)).rows[0];if(e.id===2){setInterval(()=>{},1000)}else {fs.writeFileSync(o,JSON.stringify({diagnosticOnly:true,rows:[{id:e.id,sourceSha256:e.sha256,...(e.id===3?{error:'missing_retained_evidence'}:{delivery:{ok:true}})}]}))}`)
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
 const summary=JSON.parse(fs.readFileSync(path.join(out,'progress.json')));assert.equal(summary.completed,3);assert.equal(summary.certified,false);assert.equal(summary.counts.timeout,1);assert.equal(summary.counts.replay_error,1);assert.equal(summary.counts.retained_delivery_diagnostic_ok,1)
 assert.equal('boot' in JSON.parse(fs.readFileSync(path.join(out,'manifest.json'))).identity,false,'stock boot keeps the historical run identity')
 const otherBoot=call(['--resume','--boot','stubs']);assert.notEqual(otherBoot.status,0);assert.match(otherBoot.stderr,/resume_inputs_changed/)
 const saved=fs.readFileSync(path.join(out,'rows/1.json'),'utf8');const resumed=call(['--resume']);assert.equal(resumed.status,0,resumed.stderr);assert.equal(fs.readFileSync(path.join(out,'rows/1.json'),'utf8'),saved)
 fs.appendFileSync(path.join(root,'scripts/shiru-node-hooks-sync.mjs'),'\n');const changed=call(['--resume']);assert.notEqual(changed.status,0);assert.match(changed.stderr,/resume_inputs_changed/)
 // Warm workers: row 1 is served warm, row 2 hangs until the worker is killed, row 3 crashes the
 // worker after a partial write and must be replayed by its own process from a clean directory.
 fs.writeFileSync(path.join(root,'scripts/tv-selection-replay-worker.mjs'),`import fs from 'node:fs';process.on('disconnect',()=>process.exit(0));process.on('message',m=>{const [w,r,o]=m.argv;const e=JSON.parse(fs.readFileSync(r)).rows[0];if(e.id===2)return;if(e.id===3){fs.writeFileSync(o+'.rows.ndjson','partial');process.exit(9)};fs.writeFileSync(o,JSON.stringify({diagnosticOnly:true,rows:[{id:e.id,sourceSha256:e.sha256,delivery:{ok:true}}]}));process.send({type:'done',ok:true,stdout:Buffer.from('warm\\n').toString('base64'),stderr:'',heapUsed:0,idleOutput:{stdout:'',stderr:''}})});process.send({type:'ready',ok:true,idleOutput:{stdout:'',stderr:''}})`)
 const warmOut=path.join(root,'warm'),warm=spawnSync(process.execPath,[runner,'--ledger',ledger,'--out',warmOut,'--workspace',root,'--timeout-ms','15000','--concurrency','2'],{encoding:'utf8',timeout:120000,windowsHide:true});assert.equal(warm.status,0,warm.stderr)
 const warmSummary=JSON.parse(fs.readFileSync(path.join(warmOut,'progress.json')));assert.deepEqual(warmSummary.counts,summary.counts)
 assert.equal(JSON.parse(fs.readFileSync(path.join(warmOut,'manifest.json'))).identity.executor,'warm-worker-v1')
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(warmOut,'rows/1.json'))).replay,JSON.parse(saved).replay)
 const stats=warm.stdout.split('\n').filter(Boolean).map(l=>JSON.parse(l)).find(l=>l.warmWorkers)?.warmWorkers;assert.equal(stats.warmRows,1);assert.equal(stats.fallbackRows,1);assert.equal(stats.timeouts,1)
 const workOf=id=>path.join(warmOut,'work',fs.readdirSync(path.join(warmOut,'work')).find(d=>d.startsWith(id+'-')))
 assert.equal(fs.readFileSync(path.join(workOf(1),'stdout.log'),'utf8'),'warm\n');assert.equal(fs.existsSync(path.join(workOf(3),'replay.json.rows.ndjson')),false)
 const warmPrelink=call(['--boot','prelink','--dry-run']);assert.notEqual(warmPrelink.status,0);assert.match(warmPrelink.stderr,/prelink_requires_per_process/)
 assert.equal(fs.existsSync(path.join(warmOut,'.node-compile-cache')),false,'compile cache removed after a completed run')
 const perProcess=spawnSync(process.execPath,[runner,'--ledger',ledger,'--out',path.join(root,'per-process'),'--workspace',root,'--timeout-ms','15000','--concurrency','2','--per-process','--dry-run'],{encoding:'utf8',timeout:120000,windowsHide:true});assert.equal(perProcess.status,0,perProcess.stderr)
 console.log('Unresolved runner tests passed: queue exclusion, duplicate refusal, dry-run, all-format children, timeout, errors, atomic resume, boot validation and binding, source binding and warm workers with process fallback')
} finally {assert.ok(root.startsWith(path.join(os.tmpdir(),'shiru-unresolved-test-')));fs.rmSync(root,{recursive:true,force:true})}
