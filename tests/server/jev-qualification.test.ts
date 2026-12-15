import {afterEach, expect, it} from 'vitest';
import {mkdtempSync,mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../../server/index.mjs';
import {categories, model} from '../../server/contract.mjs';
import {labelKey, runCases, scoreRun, tuneThresholds, validateDataset, wilson} from '../../scripts/jev-qualification.mjs';

type Case = {id:string; role:string; text:string; primary:string; labels:Record<string,boolean>; split:string};
const token='T'.repeat(40);
const labels=(on:string[])=>Object.fromEntries(categories.map((c:string)=>[c,on.includes(c)]));
const dataset=(cases:Case[],split='heldout')=>({datasetId:'synthetic-'+split,split,cases});
const kase=(n:number,primary:string,on:string[]=[primary],split='heldout'):Case=>({id:'U'+n,role:'user',text:'Synthetic passage '+n,primary,labels:labels(on),split});

const running:any[]=[];
afterEach(async()=>{await Promise.all(running.splice(0).map(s=>new Promise(r=>{s.close(r);s.closeAllConnections();})));});

function answersFor(text:string, score:(id:string)=>Record<string,number>) {
  const id=/(\d+)/.exec(text)![1];
  const nouls=score(id);
  return {category:{type:'choice',choice:nouls.choice ?? 'other',confidence:.9,probabilities:{}},
    ...Object.fromEntries(categories.map((c:string)=>[labelKey(c),{type:'noul',noul:nouls[c] ?? 0}]))};
}
async function server(score:(id:string)=>any, failOn=new Set<string>()) {
  const seen:{headers:any; body:any}[]=[];
  const gateway={status:()=>({available:true,model,requiresToken:true}),async handle(req:any){
    let raw='';for await (const chunk of req) raw+=chunk;
    const body=JSON.parse(raw);seen.push({headers:req.headers,body});
    if(failOn.has(body.candidate.id)){const e:any=new Error('x');e.safeStatus=429;e.safeMessage='Jev budget is exhausted.';throw e;}
    return {model,requestId:'req_'+body.candidate.id,usage:{input_tokens:600,output_tokens:0},packetFingerprint:'f'.repeat(64),answers:answersFor(body.candidate.text,score)};
  }};
  const dist=mkdtempSync(join(tmpdir(),'continuity-static-'));
  mkdirSync(join(dist,'assets'));writeFileSync(join(dist,'index.html'),'<title>x</title>');
  const s=createApp({dist,env:{APP_ACCESS_TOKEN:token},gateway});running.push(s);
  await new Promise(r=>s.listen(0,'127.0.0.1',r));
  return {url:'http://127.0.0.1:'+s.address().port,seen};
}

it('validates datasets strictly', () => {
  const good=dataset([kase(1,'tasks'),kase(2,'other',[])]);
  expect(validateDataset(good,'heldout')).toHaveLength(2);
  expect(()=>validateDataset(good,'tuning')).toThrow(/split/);
  expect(()=>validateDataset(dataset([kase(1,'tasks'),kase(1,'tasks')]),'heldout')).toThrow(/duplicate/i);
  expect(()=>validateDataset(dataset([{...kase(1,'tasks'),id:'X1'}]),'heldout')).toThrow(/id/);
  expect(()=>validateDataset(dataset([{...kase(1,'tasks'),primary:'nope'}]),'heldout')).toThrow(/primary/);
  const missing=kase(1,'tasks');delete (missing.labels as any).tasks;
  expect(()=>validateDataset(dataset([missing]),'heldout')).toThrow(/labels/);
  expect(()=>validateDataset(dataset([{...kase(1,'tasks'),text:' '}]),'heldout')).toThrow(/text/);
});

it('runs cases through the real local server, records no passage text, resumes and stops on the first refusal', async () => {
  const {url,seen}=await server(()=>({choice:'tasks',tasks:.9}),new Set(['U3']));
  const cases=validateDataset(dataset([kase(1,'tasks'),kase(2,'tasks'),kase(3,'tasks'),kase(4,'tasks')]),'heldout');
  const records:any[]=[];const sleeps:number[]=[];
  const policyFingerprint='a'.repeat(64);
  const first=runCases({cases,url,token,policyFingerprint,pass:1,done:new Set(['U1#1']),append:(r:any)=>records.push(r),intervalMs:6500,sleep:async(ms:number)=>{sleeps.push(ms);}});
  await expect(first).rejects.toThrow(/429.*budget is exhausted/);
  expect(seen.map(s=>s.body.candidate.id)).toEqual(['U2','U3']);
  expect(records.map(r=>r.caseId)).toEqual(['U2']);
  expect(sleeps).toEqual([6500]);
  const h=seen[0].headers;
  expect(h.authorization).toBe('Bearer '+token);expect(h.origin).toBe(url);expect(h['content-type']).toBe('application/json');
  expect(seen[0].body).toEqual({purpose:'classify',model,policyFingerprint,candidate:{id:'U2',role:'user',text:'Synthetic passage 2'}});
  expect(JSON.stringify(records)).not.toContain('Synthetic passage');
  expect(records[0]).toMatchObject({caseId:'U2',pass:1,requestId:'req_U2',usage:{input_tokens:600}});
  expect(records[0].answers[labelKey('tasks')]).toEqual({type:'noul',noul:.9});
});

it('refuses to send the access token over plain http to a non-loopback host', async () => {
  await expect(runCases({cases:[],url:'http://example.invalid',token,policyFingerprint:'a'.repeat(64),pass:1,done:new Set(),append:()=>{}})).rejects.toThrow(/loopback|https/);
});

const rec=(id:string,nouls:Record<string,number>,choice='other',pass=1)=>({caseId:id,pass,answers:{category:{type:'choice',choice},
  ...Object.fromEntries(categories.map((c:string)=>[labelKey(c),{type:'noul',noul:nouls[c] ?? 0}]))}});

it('tunes per-category thresholds for the highest recall at the precision target', () => {
  const cases=[...Array.from({length:20},(_,i)=>kase(i+1,'tasks',['tasks'],'tuning')),...Array.from({length:20},(_,i)=>kase(i+21,'other',[],'tuning'))];
  const records=[...cases.slice(0,20).map((c,i)=>rec(c.id,{tasks:i<18?.8:.3})),...cases.slice(20).map((c,i)=>rec(c.id,{tasks:i<2?.5:.1}))];
  const t=tuneThresholds(cases,records,{datasetId:'d',datasetDigest:'b'.repeat(64)});
  expect(t.tunedOn).toEqual({datasetId:'d',datasetDigest:'b'.repeat(64)});
  // Lower thresholds keep more positives but their precision (20/22, 18/20) misses 0.95.
  expect(t.thresholds.tasks).toBe(.8);
  expect(t.metrics.tasks).toMatchObject({rule:'precision-target',precision:1,recall:.9});
});

it('scores held-out runs with Wilson intervals, sample-size gates, agreement and stability', () => {
  const cases=[...Array.from({length:50},(_,i)=>kase(i+1,'tasks')),...Array.from({length:50},(_,i)=>kase(i+51,'other',[]))];
  const thresholds={version:1,model,tunedOn:{datasetId:'t',datasetDigest:'c'.repeat(64)},thresholds:Object.fromEntries(categories.map((c:string)=>[c,.5]))};
  const records=[...cases.slice(0,50).map((c,i)=>rec(c.id,{tasks:i<48?.9:.2},'tasks')),...cases.slice(50,99).map(c=>rec(c.id,{},'other')),
    rec('U1',{tasks:.1},'tasks',2)];
  const r=scoreRun(cases,records,thresholds,{datasetId:'h',datasetDigest:'d'.repeat(64)});
  expect(r.categories.tasks).toMatchObject({tp:48,fp:0,fn:2,tn:49,missing:1,precision:1,recall:.96,sampleSizeSufficient:true,pass:false});
  expect(r.categories.tasks.recallInterval95).toEqual(wilson(48,50));
  expect(r.categories.decisions.sampleSizeSufficient).toBe(false);
  expect(r.missing).toEqual(['U100']);
  expect(r.primaryAgreement).toMatchObject({agree:99,total:99});
  expect(r.stability).toMatchObject({repeated:1,flipped:['U1']});
  expect(r.pass).toBe(false);
  expect(()=>scoreRun(cases,records,{...thresholds,tunedOn:{datasetId:'h',datasetDigest:'d'.repeat(64)}},{datasetId:'h',datasetDigest:'d'.repeat(64)})).toThrow(/tuned on/);
});
