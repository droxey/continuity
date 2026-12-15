import {afterEach, expect, it} from 'vitest';
import {mkdtempSync,mkdirSync,writeFileSync} from 'node:fs';
import {request as httpRequest} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../../server/index.mjs';

const running=[];
afterEach(async()=>{await Promise.all(running.splice(0).map(s=>new Promise(r=>{s.close(r);s.closeAllConnections();})));});
async function app(env={},gateway) {
  const dist=mkdtempSync(join(tmpdir(),'continuity-static-'));
  mkdirSync(join(dist,'assets'));writeFileSync(join(dist,'index.html'),'<title>Synthetic fixture</title>');
  writeFileSync(join(dist,'assets','app.js'),'export const example = true;');
  const s=createApp({dist,env,gateway});running.push(s);
  await new Promise(r=>s.listen(0,'127.0.0.1',r));return 'http://127.0.0.1:'+s.address().port;
}
function requestWithHost(url,path,{method='GET',headers={},body}={}) {
  const target=new URL(url);
  return new Promise((resolve,reject)=>{
    const request=httpRequest({hostname:target.hostname,port:target.port,path,method,headers},response=>{
      let text='';response.setEncoding('utf8');response.on('data',chunk=>text+=chunk);
      response.on('end',()=>resolve({status:response.statusCode,headers:response.headers,text:async()=>text,json:async()=>JSON.parse(text)}));
    });
    request.on('error',reject);if(body)request.write(body);request.end();
  });
}
it('serves the app and same-origin scripts with restrictive headers',async()=>{
  const url=await app();const r=await fetch(url);
  expect(r.status).toBe(200);expect(await r.text()).toContain('Synthetic fixture');
  expect(r.headers.get('content-security-policy')).toContain("connect-src 'self'");
  expect((await fetch(url+'/assets/app.js')).headers.get('content-type')).toContain('javascript');
});
it('only exposes compiled assets and reports missing Jev configuration without secrets',async()=>{
  const url=await app();const r=await fetch(url+'/api/jev/status');const data=await r.json();
  expect(data).toMatchObject({available:false,model:'jev-1.14.0',requiresToken:false});
  expect(data.reason).toMatch(/key|configured|setup/i);
  expect(r.headers.get('cache-control')).toContain('no-store');
  for (const path of ['/server/index.mjs','/docs/private','/api/unknown','/.env'])
    expect((await fetch(url+path)).status).toBe(404);
});
it('rejects a foreign origin before accepting inference requests',async()=>{
  const url=await app();const r=await fetch(url+'/api/jev/classify',{method:'POST',headers:{Origin:'https://other.invalid','Content-Type':'application/json'},body:'{}'});
  expect(r.status).toBe(403);
});
it('fails closed for a production app with no access credentials',async()=>{
  const url=await app({NODE_ENV:'production'});
  const r=await fetch(url);
  expect(r.status).toBe(503);
  expect(r.headers.get('cache-control')).toContain('no-store');
  expect(await r.text()).not.toMatch(/password|token/i);
});
it('fails closed for production credentials without a valid HTTPS origin or a strong password',async()=>{
  const cases=[
    {NODE_ENV:'production',APP_BASIC_AUTH_USER:'synthetic-user',APP_BASIC_AUTH_PASSWORD:'synthetic-password'},
    {NODE_ENV:'production',APP_ORIGIN:'http://continuity.example.test',APP_BASIC_AUTH_USER:'synthetic-user',APP_BASIC_AUTH_PASSWORD:'synthetic-password'},
    {NODE_ENV:'production',APP_ORIGIN:'https://continuity.example.test/path',APP_BASIC_AUTH_USER:'synthetic-user',APP_BASIC_AUTH_PASSWORD:'synthetic-password'},
    {NODE_ENV:'production',APP_ORIGIN:'https://continuity.example.test',APP_BASIC_AUTH_USER:'synthetic-user',APP_BASIC_AUTH_PASSWORD:'too-short'},
  ];
  for(const env of cases){
    const url=await app(env);
    expect((await fetch(url)).status).toBe(503);
  }
});
it('requires HTTP Basic authentication for production pages and API routes',async()=>{
  const url=await app({NODE_ENV:'production',APP_ORIGIN:'https://continuity.example.test',APP_BASIC_AUTH_USER:'synthetic-user',APP_BASIC_AUTH_PASSWORD:'synthetic-password'});
  const proxyHttps={'X-Forwarded-Proto':'https'};
  const unauthenticated=await fetch(url,{headers:proxyHttps});
  expect(unauthenticated.status).toBe(401);
  expect(unauthenticated.headers.get('www-authenticate')).toContain('Basic');
  for(const path of ['/api/jev/status','/api/jev/classify','/api/jev/evaluate']){
    const response=await fetch(url+path,path==='/api/jev/status'?{headers:proxyHttps}:{method:'POST',headers:{...proxyHttps,'Content-Type':'application/json'},body:'{}'});
    expect(response.status).toBe(401);
  }
  const wrong=Buffer.from('synthetic-user:wrong-password').toString('base64');
  expect((await fetch(url,{headers:{...proxyHttps,Authorization:'Basic '+wrong}})).status).toBe(401);
  const correct=Buffer.from('synthetic-user:synthetic-password').toString('base64');
  const page=await requestWithHost(url,'/',{headers:{...proxyHttps,Host:'continuity.example.test',Authorization:'Basic '+correct}});
  expect(page.status).toBe(200);
  expect((await requestWithHost(url,'/api/jev/status',{headers:{...proxyHttps,Host:'continuity.example.test',Authorization:'Basic '+correct}})).status).toBe(200);
});
it('rejects production requests without a trusted HTTPS proxy scheme before authentication or content',async()=>{
  const url=await app({NODE_ENV:'production',APP_ORIGIN:'https://continuity.example.test',APP_BASIC_AUTH_USER:'synthetic-user',APP_BASIC_AUTH_PASSWORD:'synthetic-password'});
  for(const scheme of [undefined,'http']){
    const headers={Host:'continuity.example.test'};
    if(scheme)headers['X-Forwarded-Proto']=scheme;
    const response=await requestWithHost(url,'/',{headers});
    expect(response.status).toBe(400);
    expect(response.headers['www-authenticate']).toBeUndefined();
    expect(response.text).not.toContain('Synthetic fixture');
  }
});
it('allows only matching Jev bearer tokens to reach the classify and evaluate handlers',async()=>{
  const calls=[];
  const env={NODE_ENV:'production',APP_ORIGIN:'https://continuity.example.test',APP_BASIC_AUTH_USER:'synthetic-user',APP_BASIC_AUTH_PASSWORD:'synthetic-password',APP_ACCESS_TOKEN:'synthetic-app-access-token-32-chars'};
  const gateway={status:()=>({available:true}),handle:async(_req,path)=>{calls.push(path);return {available:true};}};
  const url=await app(env,gateway);
  const options={method:'POST',headers:{Authorization:'Bearer synthetic-app-access-token-32-chars','Content-Type':'application/json',Host:'continuity.example.test',Origin:'https://continuity.example.test','X-Forwarded-Proto':'https'},body:'{}'};
  for(const path of ['/api/jev/classify','/api/jev/evaluate'])
    expect((await requestWithHost(url,path,options)).status).toBe(200);
  expect(calls).toEqual(['/api/jev/classify','/api/jev/evaluate']);
  expect((await requestWithHost(url,'/api/jev/classify',{...options,headers:{...options.headers,Authorization:'Bearer wrong'}})).status).toBe(401);
  expect((await requestWithHost(url,'/api/jev/status',{headers:{Host:'continuity.example.test',Authorization:'Bearer synthetic-app-access-token-32-chars','X-Forwarded-Proto':'https'}})).status).toBe(401);
  expect((await requestWithHost(url,'/api/jev/evaluate',{method:'POST',headers:{Host:'continuity.example.test',Origin:'https://continuity.example.test','Content-Type':'application/json','X-Forwarded-Proto':'https'},body:'{}'})).status).toBe(401);
});
it('requires Basic Auth on Jev routes when the bearer token is shorter than 32 characters',async()=>{
  for(const token of ['a','synthetic-app-access-token-31ch']) {
    const calls=[];
    const env={NODE_ENV:'production',APP_ORIGIN:'https://continuity.example.test',APP_BASIC_AUTH_USER:'synthetic-user',APP_BASIC_AUTH_PASSWORD:'synthetic-password',APP_ACCESS_TOKEN:token};
    const gateway={status:()=>({available:true}),handle:async(_req,path)=>{calls.push(path);return {available:true};}};
    const url=await app(env,gateway);
    const response=await requestWithHost(url,'/api/jev/classify',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Host:'continuity.example.test',Origin:'https://continuity.example.test','X-Forwarded-Proto':'https'},body:'{}'});
    expect(response.status).toBe(401);
    expect(calls).toEqual([]);
  }
});
