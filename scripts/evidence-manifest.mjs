import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,open,realpath} from 'node:fs/promises';
import {resolve,join,sep} from 'node:path';

const limit=1024*1024, totalLimit=16*limit;
const limitations='Hashes identify the bytes read from selected files. This does not verify their origin, accuracy, independence, execution, completeness, or relevance. Concurrent filesystem modification is not ruled out.';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');

async function record(root,path) {
  if(typeof path!=='string'||path.length>512||path.includes('\\')||path.startsWith('/')||path.split('/').some(part=>!part||part==='.'||part==='..')) throw Error('Invalid evidence path.');
  let current=root;
  for(const part of path.split('/')) {
    current=join(current,part);
    if((await lstat(current)).isSymbolicLink()) throw Error('Symbolic links are not supported.');
  }
  if(!(await lstat(current)).isFile()) throw Error('Evidence must be a regular file no larger than 1 MiB.');
  const actual=await realpath(current);
  if(!actual.startsWith(root+sep)) throw Error('Evidence path escapes its root.');
  const handle=await open(current,constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const before=await handle.stat();
    if(!before.isFile()||before.size>limit) throw Error('Evidence must be a regular file no larger than 1 MiB.');
    const buffer=Buffer.alloc(before.size+1);
    let count=0;
    while(count<buffer.length) {const {bytesRead}=await handle.read(buffer,count,buffer.length-count,count);if(!bytesRead)break;count+=bytesRead;}
    const after=await handle.stat();
    if(count!==before.size||after.size!==before.size||after.mtimeMs!==before.mtimeMs) throw Error('Evidence changed while reading.');
    return {path,bytes:count,sha256:hash(buffer.subarray(0,count))};
  } finally {await handle.close();}
}

export async function createManifest(directory,paths) {
  if(!Array.isArray(paths)||paths.length<1||paths.length>100||new Set(paths).size!==paths.length) throw Error('Select 1 to 100 distinct files.');
  const root=await realpath(resolve(directory));
  const files=[];let size=0;
  for(const path of paths) {const file=await record(root,path);size+=file.bytes;if(size>totalLimit)throw Error('Evidence exceeds the total size limit.');files.push(file);}
  return {version:1,algorithm:'sha256',files,limitations};
}

export async function verifyManifest(directory,manifest) {
  if(!manifest||manifest.version!==1||manifest.algorithm!=='sha256'||!Array.isArray(manifest.files)||manifest.files.some(file=>!file||typeof file.path!=='string'||!Number.isSafeInteger(file.bytes)||!/^([a-f0-9]{64})$/.test(file.sha256))) throw Error('Invalid evidence manifest.');
  try {
    const actual=await createManifest(directory,manifest.files.map(file=>file.path));
    return {matches:actual.files.every((file,i)=>file.bytes===manifest.files[i].bytes&&file.sha256===manifest.files[i].sha256)};
  } catch {return {matches:false};}
}
