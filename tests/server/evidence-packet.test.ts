import {expect,it} from 'vitest';
import {mkdtemp,writeFile,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {assembleEvaluation,verifyEvaluation} from '../../scripts/evidence-packet.mjs';

async function fixture() {
  const root=await mkdtemp(join(tmpdir(),'eval-packet-'));
  for(const [name,body] of Object.entries({artifact:'binary artifact',dataset:'dataset',policy:'privacy policy',requirements:'The import validates input.',evidence:'Synthetic test passed.'})) await writeFile(join(root,name),body);
  return {root,selection:{artifact:'artifact',dataset:'dataset',policy:'policy',requirements:['requirements'],evidence:['evidence']}};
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
it('rejects unsafe paths, duplicate roles, invalid UTF-8, and secrets',async()=>{
  const {root,selection}=await fixture();
  await expect(assembleEvaluation(root,{...selection,evidence:['../outside']})).rejects.toThrow();
  await expect(assembleEvaluation(root,{...selection,evidence:['artifact']})).rejects.toThrow();
  await symlink('evidence',join(root,'link'));
  await expect(assembleEvaluation(root,{...selection,evidence:['link']})).rejects.toThrow();
  await writeFile(join(root,'evidence'),Buffer.from([0xff]));
  await expect(assembleEvaluation(root,selection)).rejects.toThrow();
  await writeFile(join(root,'evidence'),'password = example-only');
  await expect(assembleEvaluation(root,selection)).rejects.toThrow();
});
