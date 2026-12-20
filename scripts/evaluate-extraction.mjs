// Usage: node scripts/evaluate-extraction.mjs DATASET.json SUPPLIED_FILE
// DATASET is a versioned object with datasetId and cases. Each case has id,
// text, expected (one of the seven categories or null), split='heldout',
// annotator and origin. These labels are attestations, not proof of
// independence. Keep held-out data separate from tuning.
// Scoring is per category: a case whose expected category is C counts as a
// positive judgment for C and a negative judgment for every other category.
// A null case counts as a negative judgment for all seven. Predicted is the
// set of categories the extractor assigns to the case text.
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

const hash = data => createHash('sha256').update(data).digest('hex');
export const CATEGORIES = ['instructions','preferences','project context','decisions','tasks','workflows','knowledge'];
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const interval = (success,total) => {
  if (!total) return null;
  const z=1.959963984540054, p=success/total, d=1+z*z/total;
  const center=(p+z*z/(2*total))/d, margin=z*Math.sqrt(p*(1-p)/total+z*z/(4*total*total))/d;
  return [Math.max(0,center-margin),Math.min(1,center+margin)];
};

export function evaluateExtraction(dataset, extractor, suppliedFileDigest) {
  if (!dataset || !nonempty(dataset.version) || !nonempty(dataset.datasetId) || !Array.isArray(dataset.cases) || !/^[a-f0-9]{64}$/.test(suppliedFileDigest)) throw Error('Invalid dataset or supplied file digest.');
  const ids=new Set(), texts=new Set();
  const groups=new Map(CATEGORIES.map(c=>[c,{category:c,positive:0,negative:0,tp:0,fp:0,fn:0}]));
  let distinct=0;
  for (const item of dataset.cases) {
    if (!item || !nonempty(item.id) || ids.has(item.id) || typeof item.text!=='string' || !item.text.trim() || !(item.expected===null || CATEGORIES.includes(item.expected)) || item.split!=='heldout' || !nonempty(item.annotator) || !nonempty(item.origin)) throw Error('Invalid held-out case.');
    const textHash=hash(item.text);
    if (texts.has(textHash)) throw Error('Duplicate case text.');
    ids.add(item.id); texts.add(textHash); distinct++;
    const predicted=new Set(extractor(item.text));
    for (const c of CATEGORIES) {
      const g=groups.get(c);
      if (item.expected===c) { g.positive++; predicted.has(c) ? g.tp++ : g.fn++; }
      else { g.negative++; if (predicted.has(c)) g.fp++; }
    }
  }
  return {datasetId:dataset.datasetId,version:dataset.version,datasetDigest:hash(JSON.stringify(dataset)),suppliedFileDigest,digestScope:'Supplied file only; its relationship to the running extractor is not verified.',independence:'unverified attestation',distinctExamples:distinct,
    overlap:'Each case is one distinct text. It contributes one positive judgment to its expected category (or none, for null cases) and one negative judgment to every other category, so per-category negative denominators overlap across categories and must not be summed as independent records.',
    groups:[...groups.values()].map(g=>({...g,precision:g.tp+g.fp?g.tp/(g.tp+g.fp):null,recall:g.tp+g.fn?g.tp/(g.tp+g.fn):null,precisionInterval95:interval(g.tp,g.tp+g.fp),recallInterval95:interval(g.tp,g.tp+g.fn),sampleSizeSufficient:g.positive>=50 && g.negative>=50,rubricPass:g.positive>=50 && g.negative>=50 && g.tp/(g.tp+g.fp)>=0.95 && g.tp/(g.tp+g.fn)>=0.90}))};
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [, , datasetPath, artifactPath]=process.argv;
  if (!datasetPath || !artifactPath) throw Error('Provide dataset JSON and a file to digest.');
  const [{createServer},raw,artifact]=await Promise.all([import('vite'),readFile(datasetPath,'utf8'),readFile(artifactPath)]);
  const vite=await createServer({logLevel:'silent',server:{middlewareMode:true},appType:'custom'});
  try {
    const {extractCandidates}=await vite.ssrLoadModule('/src/core/extract.ts');
    const extractor = text => {
      const source={id:'S1',text,role:'user',branch:'active',conversation:'heldout',node:'n1',part:0,parent:null,file:'heldout',time:null};
      return extractCandidates([source]).items.map(item=>item.category);
    };
    process.stdout.write(JSON.stringify(evaluateExtraction(JSON.parse(raw),extractor,hash(artifact)),null,2)+'\n');
  } finally { await vite.close(); }
}
