import assert from 'node:assert/strict'
import {fetchCatalogReference,fetchRuntimeOwnershipCatalogReference,needsRuntimeOwnershipCatalogReference,runtimeOwnershipCatalogReferenceEligible,needsCatalogReference,readCatalogReference} from '../common/modules/seasonal/grab/catalogReference.js'
const hash='1'.repeat(40),candidate={title:'Distinct Story - 01',infoHash:hash,guid:'https://nyaa.si/view/1'}
const manifest={infoHash:hash,files:[{path:'Distinct Story - 01.mkv',length:100}]}
const verified={verdict:'verified',infoHashMatches:true,selectedFileIndexes:[0],conflicts:[]}
const target={format:'SPECIAL',anidbAid:123,idMal:456,nextEpisode:1,episodes:1}
let calls=[]
const jsonFetch=async url=>{calls.push(url);const response=new Response(JSON.stringify({info_hash:hash,anidb_aid:123}),{status:200});Object.defineProperty(response,'url',{value:url});return response}
for(const format of ['SPECIAL','MOVIE','OVA']){
 const t={...target,format};assert.equal(needsCatalogReference(candidate,t,manifest,verified),false,'ordinary picker fetch protocol unchanged')
 assert.equal(needsRuntimeOwnershipCatalogReference(candidate,t,manifest,verified),true)
 const receipt=await fetchRuntimeOwnershipCatalogReference(candidate,{target:t,manifest,fetchImpl:jsonFetch});assert.equal(readCatalogReference(receipt,candidate,t,manifest).status,'matched');assert.match(receipt.sha256,/^[a-f0-9]{64}$/)
 assert.equal(readCatalogReference(receipt,candidate,{...t,anidbAid:321},manifest).status,'mismatch')
 assert.equal(readCatalogReference(receipt,candidate,t,{...manifest,infoHash:'2'.repeat(40)}).status,'invalid')
}
assert.equal(calls.length,3)
for(const format of ['SPECIAL','MOVIE']){
 const t={...target,format},ambiguous={verdict:'ambiguous',conflicts:[],uncertainties:['delivery_selected_no_files']}
 assert.equal(needsCatalogReference(candidate,t,manifest,ambiguous),true,'ambiguous hash-bound movie/special can request work ownership')
 const receipt=await fetchCatalogReference(candidate,{target:t,fetchImpl:jsonFetch})
 assert.equal(readCatalogReference(receipt,candidate,t,manifest).status,'matched')
 assert.equal(readCatalogReference(receipt,candidate,{...t,anidbAid:321},manifest).status,'mismatch','same-title sibling does not inherit ownership')
 assert.equal(readCatalogReference(receipt,candidate,t,{...manifest,infoHash:'2'.repeat(40)}).status,'invalid')
 assert.equal(needsCatalogReference(candidate,t,manifest,{...ambiguous,conflicts:['wrong_work']}),false)
 assert.equal(needsCatalogReference({...candidate,infoHash:'2'.repeat(40)},t,manifest,ambiguous),false)
}
assert.equal(needsRuntimeOwnershipCatalogReference(candidate,target,manifest,{...verified,verdict:'ambiguous'}),false)
assert.equal(needsRuntimeOwnershipCatalogReference(candidate,target,manifest,{...verified,selectedFileIndexes:[0,1]}),false)
assert.equal(needsRuntimeOwnershipCatalogReference(candidate,target,manifest,{...verified,conflicts:['wrong_work']}),false)
assert.equal(runtimeOwnershipCatalogReferenceEligible(candidate,{...target,format:'MUSIC'},manifest),false)
const nyaaTarget={...target,format:'OVA',anidbAid:null}
const html=`<a href="/download/1.torrent">download</a><div>Info hash:</div><div><kbd>${hash}</kbd></div><div id="torrent-description">https://myanimelist.net/anime/456</div>`
const htmlFetch=async url=>{calls.push(url);const response=new Response(html,{status:200});Object.defineProperty(response,'url',{value:url});return response}
const nyaa=await fetchRuntimeOwnershipCatalogReference(candidate,{target:nyaaTarget,manifest,fetchImpl:htmlFetch})
assert.equal(nyaa.url,candidate.guid);assert.equal(readCatalogReference(nyaa,candidate,nyaaTarget,manifest).status,'matched')
assert.equal(readCatalogReference(nyaa,candidate,{...nyaaTarget,idMal:789},manifest).status,'mismatch')
assert.equal(runtimeOwnershipCatalogReferenceEligible({...candidate,guid:'1910979'},nyaaTarget,manifest),false)
assert.equal(runtimeOwnershipCatalogReferenceEligible({...candidate,guid:'https://nyaa.si.evil/view/1'},nyaaTarget,manifest),false)
assert.equal(runtimeOwnershipCatalogReferenceEligible(candidate,nyaaTarget,{...manifest,files:[...manifest.files,...manifest.files]}),false)
assert.equal(readCatalogReference({...nyaa,html:html.replace(hash,'2'.repeat(40))},candidate,nyaaTarget,manifest).status,'invalid')
const noReference=await fetchRuntimeOwnershipCatalogReference({...candidate,infoHash:'2'.repeat(40)},{target,manifest,fetchImpl:()=>{throw Error('must not fetch')}});assert.equal(noReference,null)
const redirected=await fetchRuntimeOwnershipCatalogReference(candidate,{target,manifest,fetchImpl:async url=>({status:302,url,body:null})});assert.equal(redirected.status,'unavailable')
console.log('Runtime ownership acquisition passed: bounded movie/special picker ownership, wrong-work/hash rejection, canonical URL guards and verified-selection short circuit')
