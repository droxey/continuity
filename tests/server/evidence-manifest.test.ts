import {it,expect} from 'vitest';
import {mkdtemp,writeFile,mkdir,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync,spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {createManifest,verifyManifest} from '../../scripts/evidence-manifest.mjs';

it('hashes selected files and detects subsequent changes without asserting their meaning',async()=>{
  const root=await mkdtemp(join(tmpdir(),'evidence-manifest-'));
  await mkdir(join(root,'records'));await writeFile(join(root,'records','result.json'),'synthetic result');
  const manifest=await createManifest(root,['records/result.json']);
  expect(manifest.files[0]).toEqual({path:'records/result.json',bytes:16,sha256:createHash('sha256').update('synthetic result').digest('hex')});
  expect(manifest.limitations).toMatch(/does not verify/i);
  expect(await verifyManifest(root,manifest)).toEqual({matches:true});
  await writeFile(join(root,'records','result.json'),'changed');
  expect(await verifyManifest(root,manifest)).toEqual({matches:false});
});

it.skipIf(process.platform==='win32')('rejects a named pipe without waiting for a writer',async()=>{
  const root=await mkdtemp(join(tmpdir(),'evidence-fifo-'));
  execFileSync('mkfifo',[join(root,'pipe')]);
  const moduleUrl=pathToFileURL(join(process.cwd(),'scripts/evidence-manifest.mjs')).href;
  const code=`import {createManifest} from ${JSON.stringify(moduleUrl)}; try { await createManifest(process.argv[1], ['pipe']); process.exitCode=2; } catch {}`;
  const child=spawnSync(process.execPath,['--input-type=module','-e',code,root],{timeout:1500});
  expect(child.error?.message).toBeUndefined();
  expect(child.status).toBe(0);
});

it('rejects traversal, duplicate paths, symlinks, and oversized files',async()=>{
  const root=await mkdtemp(join(tmpdir(),'evidence-manifest-'));
  await writeFile(join(root,'small'),'x');await writeFile(join(root,'large'),Buffer.alloc(1024*1024+1));
  await symlink('small',join(root,'link'));
  for(const paths of [['../outside'],['/absolute'],['small','small'],['link'],['large'],['./small'],[]])
    await expect(createManifest(root,paths)).rejects.toThrow();
});
