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
 fs.writeFileSync(path.join(root,'scripts/shiru-node-hooks.mjs'),'')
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
 const first=call([]);assert.equal(first.status,0,first.stderr)
 const summary=JSON.parse(fs.readFileSync(path.join(out,'progress.json')));assert.equal(summary.completed,3);assert.equal(summary.certified,false);assert.equal(summary.counts.timeout,1);assert.equal(summary.counts.replay_error,1);assert.equal(summary.counts.retained_delivery_diagnostic_ok,1)
 assert.equal('boot' in JSON.parse(fs.readFileSync(path.join(out,'manifest.json'))).identity,false,'stock boot keeps the historical run identity')
 const otherBoot=call(['--resume','--boot','stubs']);assert.notEqual(otherBoot.status,0);assert.match(otherBoot.stderr,/resume_inputs_changed/)
 const saved=fs.readFileSync(path.join(out,'rows/1.json'),'utf8');const resumed=call(['--resume']);assert.equal(resumed.status,0,resumed.stderr);assert.equal(fs.readFileSync(path.join(out,'rows/1.json'),'utf8'),saved)
 fs.appendFileSync(path.join(root,'scripts/shiru-node-hooks.mjs'),'\n');const changed=call(['--resume']);assert.notEqual(changed.status,0);assert.match(changed.stderr,/resume_inputs_changed/)
 console.log('Unresolved runner tests passed: queue exclusion, duplicate refusal, dry-run, boot validation and binding, all-format children, timeout, errors, atomic resume and source binding')
} finally {assert.ok(root.startsWith(path.join(os.tmpdir(),'shiru-unresolved-test-')));fs.rmSync(root,{recursive:true,force:true})}
