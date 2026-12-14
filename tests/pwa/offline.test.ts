import {beforeEach,test,expect,vi} from "vitest";
import {mkdtemp, mkdir, readFile, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {runInNewContext} from "node:vm";
const builder = await import("../../scripts/build-sw.mjs").catch(()=>({}));
let root:string;
beforeEach(async()=>{
  root=await mkdtemp(join(tmpdir(),"continuity-sw-"));await mkdir(join(root,"assets"));
  for(const f of ["index.html","manifest.webmanifest","icon-192.png","icon-512.png","icon-maskable.png","assets/index-Abcdef124.js","assets/style-Abcdef123.css","assets/analysis.worker-FEDC1234.js","personal.json","assets/secret.json"]){
    await writeFile(join(root,f),f);
  }
});
async function runtime(){
  expect(builder.buildServiceWorker,"offline shell builder").toBeTypeOf("function");
  await builder.buildServiceWorker(root);
  const handlers:Record<string,Function>={};
  const cache={addAll:vi.fn().mockResolvedValue(undefined),match:vi.fn().mockResolvedValue(new Response("cached"))};
  const caches={open:vi.fn().mockResolvedValue(cache),keys:vi.fn().mockResolvedValue(["continuity-shell-v1-obsolete","unrelated"]),delete:vi.fn().mockResolvedValue(true)};
  const self={location:new URL("https://instance.invalid/sw.js"),registration:{scope:"https://instance.invalid/"},addEventListener:(event:string,cb:Function)=>{handlers[event]=cb},clients:{claim:async()=>{}},skipWaiting:async()=>{}};
  runInNewContext(await readFile(join(root,"sw.js"),"utf8"),{self,caches,URL,Request,Response,fetch:vi.fn().mockRejectedValue(new Error("offline")),Set,Promise});
  return {handlers,cache,caches};
}
test("precache holds only the allowed release shell and worker, verifies integrity, rotates only its own caches",async()=>{
  const {handlers,cache,caches}=await runtime();
  let result:Promise<unknown>;const waitUntil=(p:Promise<unknown>)=>{result=p};
  handlers.install({waitUntil});await result!;
  const requests:Request[]=cache.addAll.mock.calls[0][0];
  expect(requests.map(x=>new URL(x.url).pathname).sort()).toEqual(["/index.html","/manifest.webmanifest","/icon-192.png","/icon-512.png","/icon-maskable.png","/assets/index-Abcdef124.js","/assets/style-Abcdef123.css","/assets/analysis.worker-FEDC1234.js"].sort());
  expect(requests.every(r=>r.integrity.startsWith("sha256-")&&r.credentials==="omit"&&r.redirect==="error")).toBe(true);
  handlers.activate({waitUntil});await result!;
  expect(caches.delete.mock.calls).toEqual([["continuity-shell-v1-obsolete"]]);
});
test("serves the shell offline while bypassing API, authorization, external origins, private paths and queries",async()=>{
  const {handlers}=await runtime();
  function dispatch(path:string,mode="cors",method="GET",headers:Headers=new Headers()) {
    const respondWith=vi.fn();handlers.fetch({request:{url:new URL(path,"https://instance.invalid").href,mode,method,headers},respondWith});
    return respondWith;
  }
  expect(await (await dispatch("/","navigate").mock.calls[0][0]).text()).toBe("cached");
  for(const path of ["/api/jev/status","/assets/index-Abcdef124.js?packet=private","/conversations.json","https://other.invalid/index.html"])
    expect(dispatch(path,"navigate")).not.toHaveBeenCalled();
  expect(dispatch("/index.html","navigate","POST")).not.toHaveBeenCalled();
  expect(dispatch("/index.html","navigate","GET",new Headers({Authorization:"opaque-example"}))).not.toHaveBeenCalled();
});
