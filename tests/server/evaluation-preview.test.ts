import {expect,it} from 'vitest';
import {mkdtemp,writeFile,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';

const script=resolve('scripts/evaluation-preview.mjs');
const run=(mode:string,root:string,input:unknown)=>spawnSync(process.execPath,[script,mode,root],{input:JSON.stringify(input),encoding:'utf8',maxBuffer:1024*1024});
async function fixture() {
  const root=await mkdtemp(join(tmpdir(),'evaluation-preview-'));
  for(const [path,content] of Object.entries({artifact:'artifact',dataset:'dataset',policy:'policy',requirements:'Import validates the export.',evidence:'Synthetic test passed.'})) await writeFile(join(root,path),content);
  return {root,selection:{artifact:['artifact'],dataset:['dataset'],policy:'policy',requirements:['requirements'],evidence:['evidence']}};
}
it('previews the exact packet and detects later file or preview changes',async()=>{
  const {root,selection}=await fixture();
  const preview=run('preview',root,selection);
  expect(preview.status).toBe(0);
  const value=JSON.parse(preview.stdout);
  expect(value.body).toBe(JSON.stringify(value.snapshot.packet));
  expect(value.fingerprint).toBe(createHash('sha256').update(value.body).digest('hex'));
  expect(value.model).toBe('jev-1.14.0');expect(value.purpose).toBe('evaluate');
  expect(value.provider).toBe('TypeSafe');expect(value.notice).toMatch(/charge/i);
  expect(value.limitations).toMatch(/does not verify/i);
  expect(JSON.parse(run('verify',root,value).stdout)).toEqual({matches:true});
  expect(JSON.parse(run('verify',root,{...value,body:'{}'}).stdout)).toEqual({matches:false});
  await writeFile(join(root,'dataset'),'changed');
  expect(JSON.parse(run('verify',root,value).stdout)).toEqual({matches:false});
});
it('fails without echoing content for secrets, unsafe paths, symlinks, invalid input and unknown modes',async()=>{
  const {root,selection}=await fixture();
  await writeFile(join(root,'evidence'),'password = example-only');
  let result=run('preview',root,selection);expect(result.status).not.toBe(0);expect(result.stderr).not.toContain('example-only');expect(result.stdout).toBe('');
  await writeFile(join(root,'evidence'),'Synthetic test passed.');
  for(const evidence of [['../outside'],['link']]) {
    if(evidence[0]==='link') await symlink('evidence',join(root,'link'));
    result=run('preview',root,{...selection,evidence});expect(result.status).not.toBe(0);expect(result.stdout).toBe('');
  }
  expect(run('send',root,selection).status).not.toBe(0);
  expect(run('verify',root,{}).status).not.toBe(0);
});
