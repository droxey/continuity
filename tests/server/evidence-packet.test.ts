import {expect,it} from 'vitest';
import {mkdtemp,writeFile,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {assembleEvaluation,verifyEvaluation} from '../../scripts/evidence-packet.mjs';

async function fixture() {
  const root=await mkdtemp(join(tmpdir(),'eval-packet-'));
  for(const [name,body] of Object.entries({artifact:'binary artifact',artifact2:'second asset',dataset:'dataset',dataset2:'second shard',policy:'privacy policy',requirements:'The import validates input.',evidence:'Synthetic test passed.'})) await writeFile(join(root,name),body);
  return {root,selection:{artifact:['artifact','artifact2'],dataset:['dataset','dataset2'],policy:'policy',requirements:['requirements'],evidence:['evidence']}};
}
it('assembles exact file-backed content and detects changed files or packet bytes',async()=>{
  const {root,selection}=await fixture();const result=await assembleEvaluation(root,selection);
  expect(result.packet.evidence[0]).toEqual({reference:'evidence',content:'Synthetic test passed.'});
  expect(result.limitations).toMatch(/does not verify/i);
  expect(await verifyEvaluation(root,result)).toEqual({matches:true});
  expect(await verifyEvaluation(root,{...result,packet:{...result.packet,evidence:[{reference:'evidence',content:'altered'}]}})).toEqual({matches:false});
  await writeFile(join(root,'artifact'),'changed');
  expect(await verifyEvaluation(root,result)).toEqual({matches:false});
});
it('binds canonical multi-file selections independent of order and detects any changed selected file',async()=>{
  const {root,selection}=await fixture();
  const result=await assembleEvaluation(root,selection);
  const reordered=await assembleEvaluation(root,{...selection,artifact:[...selection.artifact].reverse(),dataset:[...selection.dataset].reverse()});
  expect(result.packet.artifactFingerprint).toBe(result.artifactManifest.digest);
  expect(result.packet.datasetFingerprint).toBe(result.datasetManifest.digest);
  expect(result.packet.artifactFingerprint).toBe(reordered.packet.artifactFingerprint);
  expect(result.packet.datasetFingerprint).toBe(reordered.packet.datasetFingerprint);
  await writeFile(join(root,'dataset2'),'changed');
  expect(await verifyEvaluation(root,result)).toEqual({matches:false});
});
it('rejects unsafe paths, duplicate roles, invalid UTF-8, and secrets',async()=>{
  const {root,selection}=await fixture();
  await expect(assembleEvaluation(root,{...selection,evidence:['../outside']})).rejects.toThrow();
  await expect(assembleEvaluation(root,{...selection,evidence:['artifact']})).rejects.toThrow();
  await expect(assembleEvaluation(root,{...selection,artifact:[]})).rejects.toThrow();
  await expect(assembleEvaluation(root,{...selection,dataset:['dataset','artifact2']})).rejects.toThrow();
  await symlink('evidence',join(root,'link'));
  await expect(assembleEvaluation(root,{...selection,evidence:['link']})).rejects.toThrow();
  await writeFile(join(root,'evidence'),Buffer.from([0xff]));
  await expect(assembleEvaluation(root,selection)).rejects.toThrow();
  await writeFile(join(root,'evidence'),'password = example-only');
  await expect(assembleEvaluation(root,selection)).rejects.toThrow();
});
