// Usage: node scripts/evaluate-privacy.mjs DATASET.json SUPPLIED_FILE
// DATASET is a versioned object with datasetId and cases. Each case has id,
// category, format, kind (positive, negative, adversarial), text, UTF-16
// spans [[start,end]], split='heldout', annotator and origin. These labels are
// attestations, not proof of independence. Keep held-out data separate from
// tuning, and do not submit private data to a remote service.
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

const hash = data => createHash('sha256').update(data).digest('hex');
const categories = new Set(['PD-013','PD-014','PD-029','PD-032']);
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const interval = (success,total) => {
  if (!total) return null;
  const z=1.959963984540054, p=success/total, d=1+z*z/total;
  const center=(p+z*z/(2*total))/d, margin=z*Math.sqrt(p*(1-p)/total+z*z/(4*total*total))/d;
  return [Math.max(0,center-margin),Math.min(1,center+margin)];
};

export function evaluatePrivacy(dataset, detector, suppliedFileDigest) {
  if (!dataset || !nonempty(dataset.version) || !nonempty(dataset.datasetId) || !Array.isArray(dataset.cases) || !/^[a-f0-9]{64}$/.test(suppliedFileDigest)) throw Error('Invalid dataset or supplied file digest.');
  const ids=new Set(), texts=new Set(), groups=new Map();
  for (const item of dataset.cases) {
    if (!item || !nonempty(item.id) || ids.has(item.id) || !categories.has(item.category) || !nonempty(item.format) || !['positive','negative','adversarial'].includes(item.kind) || typeof item.text!=='string' || item.split!=='heldout' || !nonempty(item.annotator) || !nonempty(item.origin) || !Array.isArray(item.spans)) throw Error('Invalid held-out case.');
    const textHash=hash(item.text);
    if (texts.has(textHash)) throw Error('Duplicate case text.');
    ids.add(item.id); texts.add(textHash);
    const expected=new Set();
    for (const span of item.spans) {
      if (!Array.isArray(span) || span.length!==2 || !span.every(Number.isInteger) || span[0]<0 || span[0]>=span[1] || span[1]>item.text.length) throw Error('Invalid annotated span.');
      const key=span.join(':'); if(expected.has(key)) throw Error('Duplicate annotated span.'); expected.add(key);
    }
    if ((item.kind==='positive' && !expected.size) || (item.kind==='negative' && expected.size)) throw Error('Case kind and spans disagree.');
    const key=JSON.stringify([item.category,item.format]);
    const group=groups.get(key) ?? {category:item.category,format:item.format,positive:0,negative:0,adversarial:0,tp:0,fp:0,fn:0};
    group[item.kind]++;
    const predicted=new Set([...detector(item.text)].filter(x=>x.category===item.category).map(x=>`${x.start}:${x.end}`));
    for(const span of predicted) expected.has(span) ? group.tp++ : group.fp++;
    for(const span of expected) if(!predicted.has(span)) group.fn++;
    groups.set(key,group);
  }
  return {datasetId:dataset.datasetId,version:dataset.version,datasetDigest:hash(JSON.stringify(dataset)),suppliedFileDigest,digestScope:'Supplied file only; its relationship to the running detector is not verified.',independence:'unverified attestation',groups:[...groups.values()].map(g=>({...g,precision:g.tp+g.fp?g.tp/(g.tp+g.fp):null,recall:g.tp+g.fn?g.tp/(g.tp+g.fn):null,precisionInterval95:interval(g.tp,g.tp+g.fp),recallInterval95:interval(g.tp,g.tp+g.fn),sampleSizeSufficient:g.positive>=25 && g.negative>=25 && g.adversarial>=10,assessable:false}))};
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [, , datasetPath, artifactPath]=process.argv;
  if (!datasetPath || !artifactPath) throw Error('Provide dataset JSON and a file to digest.');
  const [{createServer},raw,artifact]=await Promise.all([import('vite'),readFile(datasetPath,'utf8'),readFile(artifactPath)]);
  const vite=await createServer({logLevel:'silent',server:{middlewareMode:true},appType:'custom'});
  try {
    const {localMatches}=await vite.ssrLoadModule('/src/privacy/detect.ts');
    process.stdout.write(JSON.stringify(evaluatePrivacy(JSON.parse(raw),localMatches,hash(artifact)),null,2)+'\n');
  } finally { await vite.close(); }
}
