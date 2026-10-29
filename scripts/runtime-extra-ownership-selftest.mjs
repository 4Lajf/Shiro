import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {seasonalRuntimeProofForCandidate,seasonalManifestTargetFileMappings} from '../common/modules/seasonal/grab/deliveryPlan.js'
import {verifySeasonalRuntimeFileMapping} from '../common/modules/seasonal/grab/benchmarkVerifier.js'
import {ANIMETOSHO_CATALOG_REFERENCE_VERSION,animetoshoCatalogReferenceUrl} from '../common/modules/seasonal/grab/catalogReference.js'
const hash='1'.repeat(40),candidate={title:'Example Adventure - 01',infoHash:hash}
const target={anilistId:12345,anidbAid:123,format:'ONA',nextEpisode:1,titles:['Example Adventure'],rawSearchTitles:['Example Adventure'],episodes:1,latestAired:1,year:2024}
const manifest={infoHash:hash,name:'Example Adventure',files:[{path:'Example Adventure - 01.mkv',name:'Example Adventure - 01.mkv',length:100}]}
const makeRef=(aid=123,infoHash=hash)=>{const json=JSON.stringify({info_hash:infoHash,anidb_aid:aid});return{version:ANIMETOSHO_CATALOG_REFERENCE_VERSION,url:animetoshoCatalogReferenceUrl(candidate),status:'fetched',json,sha256:createHash('sha256').update(json).digest('hex')}}
const intent={targetMediaId:12345,targetEpisode:1,wantedEpisodes:[1],extrasTarget:true,runtimeProof:seasonalRuntimeProofForCandidate(target,candidate)}
const map=(m=manifest,i=intent,reference=makeRef(),extra={})=>seasonalManifestTargetFileMappings(m,[i],{selectedFileIndexes:[0],infoHash:hash,catalogReferences:new Map([['12345:1',reference]]),...extra})
assert.equal(map().mappings.length,1)
assert.equal(verifySeasonalRuntimeFileMapping(candidate,target,manifest,0,{catalogReference:makeRef()}).verdict,'verified')
assert.equal(map(manifest,intent,null).mappings.length,0)
assert.equal(map(manifest,intent,makeRef(456)).mappings.length,0)
assert.equal(map(manifest,intent,makeRef(123,'2'.repeat(40))).mappings.length,0)
assert.equal(map({...manifest,infoHash:'2'.repeat(40)}).mappings.length,0)
assert.equal(map(manifest,{...intent,targetMediaId:456}).mappings.length,0)
assert.equal(map(manifest,{...intent,targetEpisode:2}).mappings.length,0)
assert.equal(map(manifest,{...intent,runtimeProof:null}).mappings.length,0)
assert.equal(map(manifest,{...intent,wantedEpisodes:[2]}).mappings.length,0)
assert.equal(map(manifest,{...intent,wholePackFallback:true}).mappings.length,0)
assert.equal(map(manifest,{...intent,runtimeProof:seasonalRuntimeProofForCandidate({...target,format:'MOVIE'},candidate)},null).mappings.length,0,'an extras-classified movie also requires exact catalog ownership')
assert.equal(map({...manifest,files:[...manifest.files,...manifest.files]}).mappings.length,0)
for(const name of ['Other Adventure - 01.mkv','Example Adventure - 02.mkv','Example Adventure - 00.mkv','Example Adventure - NCOP.mkv','Example Adventure (2020) - 01.mkv'])assert.equal(map({...manifest,files:[{path:name,name,length:100}]}).mappings.length,0,name)
// An executable beside the episode is left out: the worker's store never opens, writes or selects it (refusal audit N2).
assert.equal(map({...manifest,files:[...manifest.files,{path:'installer.exe',name:'installer.exe',length:100}]}).mappings.length,1)
assert.equal(map(manifest,intent,makeRef(),{selectedFileIndexes:[]}).mappings.length,0)
assert.equal(map(manifest.files,intent,makeRef(),{infoHash:undefined}).mappings.length,0)
assert.equal(map(manifest.files).mappings.length,1)
// Content extras need their explicit OAD/OVA episode label. The normal episode
// parser deliberately excludes these labels unless the caller opts in.
const ovaTarget={...target,format:'OVA',extrasParentSeasonHint:1,
  relatedTitles:[{id:12344,relationType:'PARENT',format:'TV',titles:['Example Adventure']}],
  titles:['Example Adventure OVA'],rawSearchTitles:['Example Adventure OVA']}
const ovaCandidate={...candidate,title:'Example Adventure OVA - 01'}
const ovaIntent={...intent,runtimeProof:seasonalRuntimeProofForCandidate(ovaTarget,ovaCandidate)}
for(const label of ['OAD 01','OVA 01']){
  const name=`Example Adventure - ${label}.mkv`
  const ovaManifest={...manifest,files:[{path:name,name,length:100}]}
  assert.equal(map(ovaManifest,ovaIntent).mappings.length,1,label)
  assert.equal(map(ovaManifest,ovaIntent,null).mappings.length,0,'label alone is not catalog ownership')
  const unboundParent={...ovaTarget};delete unboundParent.extrasParentSeasonHint
  // The exact catalog binding (hash + AniDB aid) proves the work without a parent season;
  // unbound by the catalog, the label alone still proves nothing.
  const unboundIntent={...ovaIntent,runtimeProof:seasonalRuntimeProofForCandidate(unboundParent,ovaCandidate)}
  assert.equal(map(ovaManifest,unboundIntent).mappings.length,1,'catalog binding settles the parent season')
  assert.equal(map(ovaManifest,unboundIntent,null).mappings.length,0,'unbound parent without catalog ownership')
}
for(const label of ['OAD 02','OVA 00','NCOP 01','NCED 01','PV 01']){
  const name=`Example Adventure - ${label}.mkv`
  assert.equal(map({...manifest,files:[{path:name,name,length:100}]},ovaIntent).mappings.length,0,label)
}
// A target may accept both reset and absolute numbering, but this delivery
// intent requested only episode 1. Episode 5 in the same pack must not become
// a second claim, while duplicate episode-1 files must still veto ownership.
const dualNumberedTarget={...ovaTarget,episodes:6,mappedEpisode:1,absoluteEpisode:5}
const dualNumberedIntent={...ovaIntent,runtimeProof:seasonalRuntimeProofForCandidate(dualNumberedTarget,ovaCandidate)}
const dualFiles=[1,2,3,4,5,6].map(episode=>({path:`Example Adventure - OVA ${String(episode).padStart(2,'0')}.mkv`,length:100}))
const dualManifest={...manifest,files:dualFiles}
assert.deepEqual(map(dualManifest,dualNumberedIntent).mappings.map(row=>row.fileIndex),[0])
assert.equal(map(dualManifest,{...dualNumberedIntent,wantedEpisodes:[5]}).mappings.length,0,'a different requested episode cannot claim the staged file')
assert.equal(map({...dualManifest,files:[...dualFiles,{...dualFiles[0]}]},dualNumberedIntent).mappings.length,0,'duplicate requested files remain ambiguous')

// A primary ONA can own episode one within a complete base-plus-Special pack.
// Keep relation type/count across the worker proof boundary; otherwise the
// selected-file oracle and the worker disagree about the same immutable files.
const mixedTarget={...target,episodes:12,latestAired:12,relatedTitles:[{id:12346,relationType:'SEQUEL',format:'SPECIAL',episodes:2,
  titles:['Example Adventure Specials','Example Adventure Episode 13','Example Adventure Episode 14']}]}
const mixedCandidate={...candidate,title:'Example Adventure + Special'}
const mixedFiles=[14,...Array.from({length:12},(_,index)=>index+2),1].map(episode=>({
  path:`Example Adventure/Example Adventure - ${String(episode).padStart(2,'0')}.mkv`,length:100
}))
const mixedManifest={infoHash:hash,name:'Example Adventure',files:mixedFiles}
const mixedRef={...makeRef(),url:animetoshoCatalogReferenceUrl(mixedCandidate)}
const mixedProof=seasonalRuntimeProofForCandidate(mixedTarget,mixedCandidate)
assert.equal(mixedProof.target.relatedTitles[0].relationType,'SEQUEL')
assert.equal(mixedProof.target.relatedTitles[0].episodes,2)
const mixedIntent={targetMediaId:12345,targetEpisode:1,wantedEpisodes:[1],extrasTarget:true,
  extrasKind:'ona',runtimeProof:mixedProof}
const mixedMap=(m=mixedManifest,i=mixedIntent,ref=mixedRef,indexes=[13])=>seasonalManifestTargetFileMappings(m,[i],{
  selectedFileIndexes:indexes,infoHash:hash,catalogReferences:new Map([['12345:1',ref]])
})
assert.deepEqual(mixedMap().mappings,[{fileIndex:13,targetMediaId:12345,targetEpisode:1}])
assert.equal(verifySeasonalRuntimeFileMapping(mixedProof.candidate,mixedProof.target,mixedManifest,13,
  {catalogReference:mixedRef}).verdict,'verified')
// The primary ONA owns its own name: no catalog row is needed for its numbered file.
assert.equal(mixedMap(mixedManifest,mixedIntent,null).mappings.length,1)
// A multi-video pack Anime Tosho files under another work is judged on its files (a pack of several works is filed under one
// aid; the selected file must still prove itself), while a single video it files under another work stays vetoed.
assert.equal(mixedMap(mixedManifest,mixedIntent,makeRef(456)).mappings.length,1,'multi-video catalog mismatch is neutral')
const loneFile={...mixedManifest,files:[mixedFiles[13]]}
assert.equal(mixedMap(loneFile,mixedIntent,makeRef(456),[0]).mappings.length,0,'a single video filed under another work stays vetoed')
assert.equal(mixedMap(mixedManifest,mixedIntent,mixedRef,[0]).mappings.length,0)
// Relations matter only when another work answers to the same name: a series named
// `Example Adventure (TV)` could hold episode 1, so only the exact catalog binding settles it.
const withRelations=(relatedTitles)=>({...mixedIntent,runtimeProof:seasonalRuntimeProofForCandidate({...mixedTarget,relatedTitles},mixedCandidate)})
for(const relatedTitles of [[],[{...mixedTarget.relatedTitles[0],format:'TV'}],[{...mixedTarget.relatedTitles[0],episodes:3}]])
  assert.equal(mixedMap(mixedManifest,withRelations(relatedTitles),null).mappings.length,1,'differently named relations do not compete')
const namesake=withRelations([...mixedTarget.relatedTitles,{id:12344,relationType:'PREQUEL',format:'TV',titles:['Example Adventure TV']}])
assert.equal(mixedMap(mixedManifest,namesake,null).mappings.length,0,'a namesake series could hold episode 1')
assert.equal(mixedMap(mixedManifest,namesake).mappings.length,1,'the exact catalog binding settles a primary work')
assert.equal(mixedMap({...mixedManifest,files:[...mixedFiles,mixedFiles[13]]}).mappings.length,0,'an unselected duplicate still vetoes')
assert.equal(mixedMap({...mixedManifest,files:mixedFiles.slice(1)}).mappings.length,0)
// Another work's file elsewhere in the pack does not rename this work's own numbered file.
assert.equal(mixedMap({...mixedManifest,files:mixedFiles.map((file,index)=>index===0
  ? {...file,path:'Other Adventure/Other Adventure - 14.mkv'}:file)}).mappings.length,1)
const laterTvTarget={...target,format:'OVA',episodes:1,year:1991,
  relatedTitles:[{id:12346,relationType:'ALTERNATIVE',format:'TV',episodes:12,year:2024,
    titles:['Example Adventure TV']} ]}
const laterTvCandidate={...candidate,date:'2024-04-09T00:00:00Z'}
const laterTvProof=seasonalRuntimeProofForCandidate(laterTvTarget,laterTvCandidate)
assert.equal(laterTvProof.candidate.date,'2024-04-09T00:00:00.000Z')
assert.ok(verifySeasonalRuntimeFileMapping(laterTvProof.candidate,laterTvProof.target,manifest,0,
  {catalogReference:makeRef()}).uncertainties.includes('selected_file_unproven_alias_ownership'),
  'a release from the related TV premiere year cannot own the original OVA episode')
console.log('Runtime extra ownership tests passed: explicit catalog-bound file, missing/conflicting reference, wrong hash/target/episode/year/work, duplicates, extras, unsafe files and array hash binding')
