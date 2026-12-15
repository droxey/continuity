import {afterEach,expect,it} from 'vitest';
import {mkdtempSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {request as httpRequest} from 'node:http';
import {createApp} from '../../server/index.mjs';
import {createGateway} from '../../server/gateway.mjs';
import {openLedger} from '../../server/ledger.mjs';
import {proposedRubricFingerprint} from '../../server/contract.mjs';

const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const model='jev-1.14.0';
const packet=JSON.stringify({purpose:'classify',model,policyFingerprint:'b'.repeat(64),candidate:{id:'I1',role:'user',text:'Prefer a concise answer.'}});
const env=()=>({JEV_ENABLED:'true',TYPESAFE_API_KEY:'synthetic-provider-test',APP_ACCESS_TOKEN:'synthetic-local-test-access-32-chars',JEV_UPSTREAM_CAP_CONFIRMED:'true',JEV_BOUND_CONFIRMED:'true',JEV_SINGLE_INSTANCE:'true',JEV_DURABLE_VOLUME:'true',JEV_LEDGER_PATH:join(mkdtempSync(join(tmpdir(),'continuity-ledger-')),'budget.sqlite'),JEV_REQUESTS_24H:'50',JEV_TOKENS_24H:'5000000',JEV_INPUT_BOUND:'65536'});
const cleanup=[];afterEach(async()=>{for(const fn of cleanup.splice(0).reverse())await fn();});
function syntheticResponse(payload) {
  const answers={};
  for(const [key,q] of Object.entries(payload.questions)){
    if(q.type==='noul') answers[key]={type:'noul',noul:.94};
    if(q.type==='choice'){const labels=Object.keys(q.criteria);answers[key]={type:'choice',choice:labels[0],confidence:1,probabilities:Object.fromEntries(labels.map((s,i)=>[s,i?0:1]))};}
    if(q.type==='score'){const levels=q.criteria;answers[key]={type:'score',score:levels.length-1,confidence:1,legend:Object.fromEntries(levels.map((s,i)=>[i,s])),probabilities:Object.fromEntries(levels.map((s,i)=>[i,i===levels.length-1?1:0]))};}
  }
  return {model,answers,usage:{input_tokens:123,output_tokens:14}};
}
async function start(config,provider) {
  const gateway=createGateway({env:config,fetchImpl:provider});cleanup.push(()=>gateway.close());
  const s=createApp({env:config,gateway});await new Promise(r=>s.listen(0,'127.0.0.1',r));
  cleanup.push(()=>new Promise(r=>{s.close(r);s.closeAllConnections();}));
  const url='http://127.0.0.1:'+s.address().port;
  const send=(body=packet,headers={},route='classify')=>fetch(url+'/api/jev/'+route,{method:'POST',headers:{Origin:url,'Content-Type':'application/json',Authorization:'Bearer synthetic-local-test-access-32-chars',...headers},body});
  const sendHostMismatch=(body=packet)=>new Promise(resolve=>{
    const target=new URL(url+'/api/jev/classify');
    const req=httpRequest({hostname:'127.0.0.1',port:Number(target.port),path:target.pathname,method:'POST',headers:{Host:'different.invalid',Origin:url,'Content-Type':'application/json',Authorization:'Bearer synthetic-local-test-access-32-chars','Content-Length':Buffer.byteLength(body)}},res=>{let text='';res.setEncoding('utf8');res.on('data',chunk=>{text+=chunk});res.on('end',()=>resolve(new Response(text,{status:res.statusCode,headers:res.headers as HeadersInit})))});
    req.end(body);
  });
  return {gateway,send,sendHostMismatch,url};
}
it('performs a single server-templated synthetic call and returns authentic typed fields bound to exact bytes',async()=>{
  const calls=[];const service=await start(env(),async(url,opts)=>{calls.push({url,opts});const data=syntheticResponse(JSON.parse(opts.body));return Response.json(data,{headers:{'x-typesafe-request-id':'test-request-1'}});});
  const r=await service.send();const value=await r.json();
  expect(r.status).toBe(200);expect(value.packetFingerprint).toBe(hash(packet));expect(value.requestId).toBe('test-request-1');
  expect(value.answers.fits.noul).toBe(.94);expect(value.answers.quality.type).toBe('score');
  expect(Object.keys(value.answers).filter(k=>k.startsWith('label_')).length).toBe(7);
  expect(value.usage.input_tokens).toBe(123);expect(calls).toHaveLength(1);
  expect(calls[0].url).toBe('https://api.typesafe.ai/v1/systemone');expect(calls[0].opts.redirect).toBe('error');
  expect(JSON.stringify(value)).not.toContain('synthetic-provider-test');
});
it('sends an explicitly enabled evaluation once and returns a typed receipt bound to both packets',async()=>{
  const body=JSON.stringify({purpose:'evaluate',model,policyFingerprint:'b'.repeat(64),rubricFingerprint:proposedRubricFingerprint,artifactFingerprint:'c'.repeat(64),datasetFingerprint:'d'.repeat(64),requirements:[{reference:'spec.md',content:'Import a valid export.'}],evidence:[{reference:'test.json',content:'Synthetic test passed.'}]});
  const calls=[];const service=await start({...env(),JEV_EVALUATION_ENABLED:'true'},async(url,opts)=>{calls.push({url,opts});return Response.json(syntheticResponse(JSON.parse(opts.body)),{headers:{'x-typesafe-request-id':'evaluation-test-1'}});});
  const response=await service.send(body,{},'evaluate');const value=await response.json();
  expect(response.status).toBe(200);expect(calls).toHaveLength(1);
  expect(calls[0].url).toBe('https://api.typesafe.ai/v1/systemone');expect(calls[0].opts.redirect).toBe('error');
  expect(value).toMatchObject({purpose:'evaluate',requestId:'evaluation-test-1',packetFingerprint:hash(body),artifactFingerprint:'c'.repeat(64),datasetFingerprint:'d'.repeat(64)});
  expect(value.providerFingerprint).toBe(hash(calls[0].opts.body));
  expect(value.proposedAssessment.dimensions.functional_completeness).toMatchObject({normalizedScore:1,highestLevelMostProbable:true,meetsDimensionTarget:true});
  expect(value.proposedAssessment.evidenceSufficiency).toBe(.94);
  expect(value).not.toHaveProperty('qualified');
});
it('keeps provider evaluation unavailable unless its separate runtime flag is enabled',async()=>{
  const body=JSON.stringify({purpose:'evaluate',model,policyFingerprint:'b'.repeat(64),rubricFingerprint:proposedRubricFingerprint,artifactFingerprint:'c'.repeat(64),datasetFingerprint:'d'.repeat(64),requirements:[{reference:'spec.md',content:'Import a valid export.'}],evidence:[{reference:'test.json',content:'Synthetic test passed.'}]});
  let calls=0;const service=await start(env(),async()=>{calls++;return Response.json({});});
  const response=await service.send(body,{},'evaluate');
  expect(response.status).toBe(503);expect(await response.json()).toMatchObject({error:'Jev evaluation is not enabled.'});
  expect(calls).toBe(0);
});
it('denies wrong auth, nonmatching host and origin, extra keys, oversized bodies and secret-like text before spending',async()=>{
  let n=0;const a=await start(env(),async()=>{n++;throw Error('must not call')});
  for(const [data,headers,status] of [[packet,{Authorization:'Bearer wrong'},401],[packet,{Origin:'https://different.invalid'},403],[packet,{Host:'different.invalid'},403],[packet,{'Content-Type':'text/plain'},415],
    [JSON.stringify({...JSON.parse(packet),questions:{}}),{},400],['x'.repeat(65537),{},413],[JSON.stringify({...JSON.parse(packet),candidate:{id:'I2',role:'user',text:'password = example-only'}}),{},400]]) {
    const response = headers.Host ? await a.sendHostMismatch(data) : await a.send(data,headers);
    expect(response.status).toBe(status);
  }
  expect(n).toBe(0);
});
it('fails closed for missing key, unverified caps, shared replicas, non-HTTPS remote origin and missing durable storage',()=>{
  for(const partial of [{TYPESAFE_API_KEY:''},{JEV_UPSTREAM_CAP_CONFIRMED:'false'},{JEV_BOUND_CONFIRMED:'false'},{JEV_SINGLE_INSTANCE:'false'},{APP_ORIGIN:'http://example.invalid'},{JEV_LEDGER_PATH:':memory:'}]){
    const gateway=createGateway({env:{...env(),...partial}});expect(gateway.status().available).toBe(false);gateway.close();
  }
});
it('fails closed for invalid budget limits',()=>{
  for(const key of ['JEV_REQUESTS_24H','JEV_TOKENS_24H','JEV_INPUT_BOUND']) for(const value of ['', '0', '-1', '1.5', 'Infinity', 'NaN', '9007199254740992']) {
    const gateway=createGateway({env:{...env(),[key]:value}});
    expect(gateway.status().available, `${key}=${value}`).toBe(false);
    gateway.close();
  }
});
it('enforces the minute cap across caller-supplied client identifiers',async()=>{
  let calls=0;
  const a=await start(env(),async(_url,opts)=>{calls++;return Response.json(syntheticResponse(JSON.parse(opts.body)));});
  for(let i=0;i<10;i++) expect((await a.send(JSON.stringify({...JSON.parse(packet),candidate:{id:`I${i+1}`,role:'user',text:'Prefer a concise answer.'}}),{'x-continuity-client':`client-${i}`})).status).toBe(200);
  expect((await a.send(packet,{'x-continuity-client':'another-client'})).status).toBe(429);
  expect(calls).toBe(10);
});
it('disables remote inference without a strong access token before any provider call',async()=>{
  for(const token of [undefined,'','   ','a','synthetic-local-test-access-31c',' synthetic-local-test-access-32-chars']) {
    let calls=0;
    const gateway=createGateway({env:{...env(),APP_ORIGIN:'https://example.invalid',APP_ACCESS_TOKEN:token},fetchImpl:async()=>{calls++;throw Error('must not call')}});
    expect(gateway.status().available).toBe(false);
    await expect(gateway.handle({headers:{}},'/api/jev/classify')).rejects.toMatchObject({safeStatus:503});
    expect(calls).toBe(0);
    gateway.close();
  }
});
it('rejects loopback-looking requests when the server listens on all interfaces',async()=>{
  let calls=0;
  const config={...env(),APP_ACCESS_TOKEN:''};
  const gateway=createGateway({env:config,fetchImpl:async()=>{calls++;throw Error('must not call')}});
  cleanup.push(()=>gateway.close());
  const server=createApp({env:config,gateway});
  await new Promise(r=>server.listen(0,'0.0.0.0',r));
  cleanup.push(()=>new Promise(r=>{server.close(r);server.closeAllConnections()}));
  const url='http://127.0.0.1:'+server.address().port;
  const response=await fetch(url+'/api/jev/classify',{method:'POST',headers:{Origin:url,'Content-Type':'application/json'},body:packet});
  expect(response.status).toBe(403);
  expect(calls).toBe(0);
});
it('discards echoed errors and malformed answers, retains unknown-use reservations and never retries',async()=>{
  for(const provider of [async()=>new Response('synthetic submitted content',{status:422}),async()=>Response.json({model,answers:{},usage:{input_tokens:1,output_tokens:1}})]){
    let n=0;const a=await start(env(),async(...args)=>{n++;return provider(...args)});
    const r=await a.send();expect(r.status).toBe(502);expect(await r.text()).not.toContain('synthetic submitted');
    expect((await a.send()).status).toBe(503);expect(n).toBe(1);
  }
});
it('halts further calls when a returned receipt has unknown token usage',async()=>{
  const a=await start(env(),async(_u,opts)=>{const value=syntheticResponse(JSON.parse(opts.body));value.usage.input_tokens=null;return Response.json(value);});
  expect((await a.send()).status).toBe(200);expect((await a.send()).status).toBe(503);
});
it('enforces aggregate budgets across clients, restarts, duplicate packets, concurrency, minute caps and crash recovery',()=>{
  let now=1000;
  const options={path:env().JEV_LEDGER_PATH,requests:12,tokens:65536*3,bound:65536,clock:()=>now};
  const ledger=openLedger(options);
  expect(()=>openLedger(options)).toThrow();
  const a=ledger.reserve('user1',hash('1'));expect(()=>ledger.reserve('user2',hash('1'))).toThrow();
  const b=ledger.reserve('user2',hash('2'));expect(()=>ledger.reserve('user3',hash('3'))).toThrow();
  ledger.settle(a,1,1);ledger.settle(b,1,1);
  for(let i=0;i<8;i++){const r=ledger.reserve('user1',hash('a'+i));ledger.settle(r,1,1);}
  expect(()=>ledger.reserve('user1',hash('too many'))).toThrow();
  now+=60001;
  for(let i=0;i<2;i++){const last=ledger.reserve('user3',hash('last'+i));ledger.settle(last,1,1);}
  expect(()=>ledger.reserve('user4',hash('over daily'))).toThrow();ledger.close();
  const reopened=openLedger(options);expect(()=>reopened.reserve('user4',hash('over daily'))).toThrow();reopened.close();
  const crash={...options,path:env().JEV_LEDGER_PATH};const first=openLedger(crash);first.reserve('user4',hash('pending'));first.close();
  const second=openLedger(crash);expect(()=>second.reserve('user4',hash('new'))).toThrow();second.close();
});
it('reserves actual upper bounds and blocks on over-budget or unexpected reported usage',()=>{
  const settings={path:env().JEV_LEDGER_PATH,requests:10,tokens:65536,bound:65536};
  const ledger=openLedger(settings);const a=ledger.reserve('u',hash('1'));ledger.settle(a,10,2);
  expect(()=>ledger.reserve('v',hash('2'))).toThrow();ledger.close();
  const second=openLedger({...settings,path:env().JEV_LEDGER_PATH});const b=second.reserve('u',hash('1'));
  second.settle(b,65537,1);expect(()=>second.reserve('v',hash('2'))).toThrow();second.close();
});
