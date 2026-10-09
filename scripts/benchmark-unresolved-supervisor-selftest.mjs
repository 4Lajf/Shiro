import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {fatalFailure} from './benchmark-unresolved-supervisor.mjs'
const root=fs.mkdtempSync(path.join(os.tmpdir(),'shiru-supervisor-test-'))
try{
 const supervisor=path.resolve('scripts/benchmark-unresolved-supervisor.mjs'),preload=path.resolve('scripts/windows-fs-retry.mjs'),runner=path.join(root,'runner.mjs'),ledger=path.join(root,'ledger.json')
 fs.writeFileSync(ledger,'{}')
 fs.writeFileSync(runner,`import fs from 'node:fs';import path from 'node:path';const a=process.argv;const out=a[a.indexOf('--out')+1];const counter=path.join(out,'launches');const n=fs.existsSync(counter)?Number(fs.readFileSync(counter))+1:1;fs.writeFileSync(counter,String(n));if(n===1){console.error('EPERM rename progress.json');process.exitCode=1}else fs.writeFileSync(path.join(out,'progress.json'),JSON.stringify({state:'complete'}))`)
 const out=path.join(root,'out');const args=[supervisor,'--workspace',root,'--ledger',ledger,'--out',out,'--runner',runner,'--preload',preload]
 const result=spawnSync(process.execPath,args,{encoding:'utf8',timeout:30000,windowsHide:true});assert.equal(result.status,0,result.stderr)
 const status=JSON.parse(fs.readFileSync(path.join(out,'supervisor.json')));assert.equal(status.state,'complete');assert.equal(status.restarts,1);assert.equal(status.launch,2);assert.equal(fs.existsSync(path.join(out,'supervisor.lock.json')),false);assert.equal(fs.readdirSync(path.join(out,'supervisor-logs')).length,4)
 fs.writeFileSync(runner,`console.error('resume_inputs_changed');process.exitCode=1`)
 const fatalOut=path.join(root,'fatal');const fatalArgs=[...args];fatalArgs[fatalArgs.indexOf('--out')+1]=fatalOut
 const fatal=spawnSync(process.execPath,fatalArgs,{encoding:'utf8',timeout:30000,windowsHide:true});assert.notEqual(fatal.status,0);const final=JSON.parse(fs.readFileSync(path.join(fatalOut,'supervisor.json')));assert.equal(final.state,'fatal_error');assert.equal(final.restarts,0)
 assert.equal(fatalFailure('checkpoint_artifact_changed:123'),true);assert.equal(fatalFailure('invalid_boot'),true);assert.equal(fatalFailure('prelink_file_changed:file:///x'),true);assert.equal(fatalFailure('all_rows_blocked:replay_process_failed'),true);assert.equal(fatalFailure('workspace_missing_hooks:x'),true);assert.equal(fatalFailure('EBUSY rename temporary'),false)
 console.log('Supervisor tests passed: transient restart, exact resume CLI, receipt/log persistence, completion, fatal integrity stop and lease cleanup')
}finally{assert.ok(root.startsWith(path.join(os.tmpdir(),'shiru-supervisor-test-')));fs.rmSync(root,{recursive:true,force:true})}
