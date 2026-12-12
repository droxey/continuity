import {createHash} from 'node:crypto';
import {createManifest} from './evidence-manifest.mjs';

const limitations='The digest identifies the selected file paths and bytes only. It does not establish completeness, origin, execution, accuracy, independence, or relevance. Concurrent filesystem modifications are not ruled out.';
const comparePaths=(a,b)=>Buffer.compare(Buffer.from(a,'utf8'),Buffer.from(b,'utf8'));
const fingerprint=files=>createHash('sha256').update(JSON.stringify({version:1,algorithm:'sha256',files}),'utf8').digest('hex');

export async function createCanonicalManifest(root,paths) {
  if(!Array.isArray(paths)||paths.some(path=>typeof path!=='string'||!path.isWellFormed())) throw Error('Invalid file selection.');
  const selected=[...paths].sort(comparePaths);
  const {files}=await createManifest(root,selected);
  return {version:1,algorithm:'sha256',files,digest:fingerprint(files),limitations};
}

export async function verifyCanonicalManifest(root,manifest) {
  try {
    if(!manifest||manifest.version!==1||manifest.algorithm!=='sha256'||!Array.isArray(manifest.files)||typeof manifest.digest!=='string') return {matches:false};
    const actual=await createCanonicalManifest(root,manifest.files.map(file=>file?.path));
    return {matches:manifest.digest===actual.digest && JSON.stringify(manifest.files)===JSON.stringify(actual.files)};
  } catch {return {matches:false};}
}
