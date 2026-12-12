import {expect,it} from 'vitest';
import {mkdtemp,writeFile,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCanonicalManifest,verifyCanonicalManifest} from '../../scripts/canonical-manifest.mjs';

it('produces the same digest for the same selected files regardless of selection order',async()=>{
  const root=await mkdtemp(join(tmpdir(),'canonical-'));
  await writeFile(join(root,'a'),'first');await writeFile(join(root,'b'),'second');
  const one=await createCanonicalManifest(root,['b','a']);
  const two=await createCanonicalManifest(root,['a','b']);
  expect(one).toEqual(two);
  expect(one.files.map(file=>file.path)).toEqual(['a','b']);
  expect(one.limitations).toMatch(/completeness/i);
  expect(await verifyCanonicalManifest(root,one)).toEqual({matches:true});
  await writeFile(join(root,'a'),'changed');
  expect(await verifyCanonicalManifest(root,one)).toEqual({matches:false});
});

it('rejects unsafe or duplicate selections and detects tampered manifests',async()=>{
  const root=await mkdtemp(join(tmpdir(),'canonical-'));
  await writeFile(join(root,'a'),'text');await symlink('a',join(root,'link'));
  for(const paths of [['a','a'],['../a'],['link'],[],Array(101).fill('a')])
    await expect(createCanonicalManifest(root,paths)).rejects.toThrow();
  const manifest=await createCanonicalManifest(root,['a']);
  expect(await verifyCanonicalManifest(root,{...manifest,digest:'0'.repeat(64)})).toEqual({matches:false});
  expect(await verifyCanonicalManifest(root,{...manifest,files:[...manifest.files,...manifest.files]})).toEqual({matches:false});
});

it('rejects ill-formed Unicode paths before UTF-8 encoding can alias them',async()=>{
  const root=await mkdtemp(join(tmpdir(),'canonical-'));
  await writeFile(join(root,'\uFFFD'),'replacement');
  for(const paths of [['\uD800'],['\uD801'],['\uD800','\uD801'],['\uD801','\uD800'],['\uDC00']])
    await expect(createCanonicalManifest(root,paths)).rejects.toThrow(/Invalid file selection/);
  await writeFile(join(root,'\u{1F600}'),'valid');
  expect((await createCanonicalManifest(root,['\u{1F600}'])).files[0].path).toBe('\u{1F600}');
});
