/** Restarts the same sealed offline runner after operational failures. No evidence repair. */
import fs from 'node:fs'
import path from 'node:path'
import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {fileURLToPath,pathToFileURL} from 'node:url'
const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const alive=pid=>{if(!Number.isSafeInteger(pid)||pid<1)return false;try{process.kill(pid,0);return true}catch(e){return e.code!=='ESRCH'}}
export function fatalFailure(text){return /(?:resume_inputs_changed|checkpoint_(?:digest_mismatch|evidence_changed|artifact_changed)|invalid_checkpoint|source_changed_during_run|invalid_source_changed|runner_already_live|resume_manifest_missing|invalid_or_duplicate_queue_id|invalid_queue_subset|invalid_limits|invalid_boot|prelink_|all_rows_blocked|workspace_missing_|unknown_argument|missing_argument|Usage:|ERR_MODULE_NOT_FOUND|Cannot find module|SyntaxError)/i.test(text)}
function tail(file){const fd=fs.openSync(file,'r');try{const size=fs.fstatSync(fd).size,n=Math.min(size,65536),b=Buffer.alloc(n);fs.readSync(fd,b,0,n,size-n);return b.toString('utf8')}finally{fs.closeSync(fd)}}
export async function supervise(argv){
 const opts={concurrency:'2','timeout-ms':'180000'}
 for(let i=0;i<argv.length;i++){const k=argv[i];if(!['--workspace','--ledger','--out','--runner','--preload','--concurrency','--timeout-ms','--boot'].includes(k)||!argv[i+1])throw new Error('Invalid supervisor arguments');opts[k.slice(2)]=argv[++i]}
 for(const k of ['workspace','ledger','out','runner','preload']){if(!opts[k])throw new Error('Missing --'+k);opts[k]=path.resolve(opts[k])}
 await import(pathToFileURL(opts.preload).href)
 fs.mkdirSync(opts.out,{recursive:true});const logs=path.join(opts.out,'supervisor-logs');fs.mkdirSync(logs,{recursive:true})
 const lock=path.join(opts.out,'supervisor.lock.json'),statusFile=path.join(opts.out,'supervisor.json')
 const atomic=(file,value)=>{const temp=file+'.tmp-'+process.pid;fs.writeFileSync(temp,JSON.stringify(value,null,2));fs.renameSync(temp,file)}
 const publishFile=(file,value)=>{try{atomic(file,value);return true}catch(error){
  if(!['EPERM','EBUSY','EACCES'].includes(error.code))throw error
  console.error(JSON.stringify({event:'supervisor_status_write_deferred',file,code:error.code}));return false
 }}
 if(fs.existsSync(lock)){const prior=JSON.parse(fs.readFileSync(lock,'utf8'));if(alive(prior.pid)||alive(prior.childPid))throw new Error('supervisor_or_child_already_live');fs.unlinkSync(lock)}
 const identity={runner:opts.runner,runnerSha256:sha(opts.runner),preload:opts.preload,preloadSha256:sha(opts.preload),workspace:opts.workspace,ledger:opts.ledger,ledgerSha256:sha(opts.ledger),out:opts.out,...(opts.boot?{boot:opts.boot}:{})}
 fs.writeFileSync(lock,JSON.stringify({pid:process.pid,childPid:null}),{flag:'wx'})
 let child=null,stopping=false,restarts=0,launch=0,delay=2000,lastFailure=null
 const stop=()=>{stopping=true;if(child)child.kill()}
 process.once('SIGINT',stop);process.once('SIGTERM',stop)
 const publish=(state,extra={})=>publishFile(statusFile,{...identity,pid:process.pid,childPid:child?.pid||null,state,restarts,launch,updatedAt:new Date().toISOString(),lastFailure,...extra})
 try{
 while(!stopping){
  if(sha(opts.runner)!==identity.runnerSha256||sha(opts.preload)!==identity.preloadSha256||sha(opts.ledger)!==identity.ledgerSha256){publish('fatal_integrity_change');throw new Error('supervisor_bound_inputs_changed')}
  launch++;const tag=Date.now()+'-'+launch,stdoutFile=path.join(logs,tag+'.stdout.log'),stderrFile=path.join(logs,tag+'.stderr.log')
  const outfd=fs.openSync(stdoutFile,'a'),errfd=fs.openSync(stderrFile,'a');const began=Date.now()
  let outcome
  try{
   outcome=await new Promise(resolve=>{
    let settled=false;const done=result=>{if(settled)return;settled=true;resolve(result)}
    child=spawn(process.execPath,['--import',pathToFileURL(opts.preload).href,opts.runner,'--workspace',opts.workspace,'--ledger',opts.ledger,'--out',opts.out,'--concurrency',opts.concurrency,'--timeout-ms',opts['timeout-ms'],...(opts.boot?['--boot',opts.boot]:[]),'--resume'],{cwd:opts.workspace,windowsHide:true,stdio:['ignore',outfd,errfd]})
    child.once('error',error=>done({error:error.message}));child.once('close',(code,signal)=>done({code,signal}))
    // Retain child PID in the lease even if the supervisor itself crashes.
    try{publishFile(lock,{pid:process.pid,childPid:child.pid||null});publish('running',{stdoutFile,stderrFile})}catch(error){child.kill();child.once('close',()=>done({error:error.message}));lastFailure=error.message}
   })
  }finally{fs.closeSync(outfd);fs.closeSync(errfd);child=null;publishFile(lock,{pid:process.pid,childPid:null})}
  const output=tail(stderrFile)+'\n'+tail(stdoutFile);lastFailure={...outcome,stderrTail:output.slice(-4000),stdoutFile,stderrFile}
  if(stopping){publish('stopped');break}
  if(outcome.code===0){let progress;try{progress=JSON.parse(fs.readFileSync(path.join(opts.out,'progress.json'),'utf8'))}catch{}
   if(progress?.state==='complete'){publish('complete');return}
   if(progress?.state==='invalid_source_changed'){publish('fatal_integrity_change');throw new Error('invalid_source_changed')}
  }
  if(fatalFailure(output+'\n'+(outcome.error||''))){publish('fatal_error');throw new Error('runner_fatal_error_see_supervisor_logs')}
  restarts++;if(Date.now()-began>60000)delay=2000
  publish('backoff',{retryInMs:delay});console.log(JSON.stringify({state:'backoff',restarts,retryInMs:delay,lastExit:outcome.code}))
  const until=Date.now()+delay;while(!stopping&&Date.now()<until)await new Promise(r=>setTimeout(r,Math.min(250,until-Date.now())))
  delay=Math.min(60000,delay*2)
 }
 if(stopping)publish('stopped')
 }finally{
  if(child){child.kill();await new Promise(resolve=>child.once('close',resolve));child=null}
  process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);fs.unlinkSync(lock)
 }
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))supervise(process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1})
