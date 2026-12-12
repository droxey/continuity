import {constants} from 'node:fs';
import {open} from 'node:fs/promises';
import {join} from 'node:path';
import {createManifest,verifyManifest} from './evidence-manifest.mjs';
import {createCanonicalManifest} from './canonical-manifest.mjs';
import {digest,evaluation,model,proposedRubricFingerprint} from '../server/contract.mjs';

const limitations='File hashes and packet content are compared to selected local bytes. This does not verify evidence origin, accuracy, completeness, independence, execution, relevance, or release readiness. Concurrent filesystem changes are not ruled out.';

async function textRecord(root,file) {
  if(file.bytes>16384) throw Error('Text evidence exceeds 16 KiB.');
  const handle=await open(join(root,file.path),constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stat=await handle.stat();
    if(!stat.isFile()||stat.size!==file.bytes) throw Error('Evidence changed.');
    const buffer=Buffer.alloc(file.bytes+1);let count=0;
    while(count<buffer.length){const {bytesRead}=await handle.read(buffer,count,buffer.length-count,count);if(!bytesRead)break;count+=bytesRead;}
    if(count!==file.bytes||digest(buffer.subarray(0,count))!==file.sha256) throw Error('Evidence changed.');
    return {reference:file.path,content:new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,count))};
  } finally {await handle.close();}
}

export async function assembleEvaluation(root,selection) {
  if(!selection||Object.keys(selection).sort().join(',')!=='artifact,dataset,evidence,policy,requirements'||!Array.isArray(selection.artifact)||!selection.artifact.length||!Array.isArray(selection.dataset)||!selection.dataset.length||!Array.isArray(selection.requirements)||!Array.isArray(selection.evidence)||!selection.requirements.length||!selection.evidence.length) throw Error('Invalid evidence selection.');
  const paths=[...selection.artifact,...selection.dataset,selection.policy,...selection.requirements,...selection.evidence];
  const manifest=await createManifest(root,paths);
  const artifactManifest=await createCanonicalManifest(root,selection.artifact);
  const datasetManifest=await createCanonicalManifest(root,selection.dataset);
  const byPath=new Map(manifest.files.map(file=>[file.path,file]));
  if([...artifactManifest.files,...datasetManifest.files].some(file=>JSON.stringify(file)!==JSON.stringify(byPath.get(file.path)))) throw Error('Evidence changed during assembly.');
  const requirements=[];for(const path of selection.requirements) requirements.push(await textRecord(root,byPath.get(path)));
  const evidence=[];for(const path of selection.evidence) evidence.push(await textRecord(root,byPath.get(path)));
  const packet={purpose:'evaluate',model,policyFingerprint:byPath.get(selection.policy).sha256,rubricFingerprint:proposedRubricFingerprint,artifactFingerprint:artifactManifest.digest,datasetFingerprint:datasetManifest.digest,requirements,evidence};
  evaluation(packet);
  if(!(await verifyManifest(root,manifest)).matches) throw Error('Evidence changed during assembly.');
  return {selection,manifest,artifactManifest,datasetManifest,packet,packetFingerprint:digest(JSON.stringify(packet)),limitations};
}

export async function verifyEvaluation(root,result) {
  try {
    const rebuilt=await assembleEvaluation(root,result.selection);
    return {matches:JSON.stringify(rebuilt)===JSON.stringify(result)};
  } catch {return {matches:false};}
}
