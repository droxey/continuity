import {afterEach, expect, it} from 'vitest';
import {mkdtempSync,mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../../server/index.mjs';

const running=[];
afterEach(async()=>{await Promise.all(running.splice(0).map(s=>new Promise(r=>{s.close(r);s.closeAllConnections();})));});
async function app() {
  const dist=mkdtempSync(join(tmpdir(),'continuity-static-'));
  mkdirSync(join(dist,'assets'));writeFileSync(join(dist,'index.html'),'<title>Synthetic fixture</title>');
  writeFileSync(join(dist,'assets','app.js'),'export const example = true;');
  const s=createApp({dist,env:{}});running.push(s);
  await new Promise(r=>s.listen(0,'127.0.0.1',r));return 'http://127.0.0.1:'+s.address().port;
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
