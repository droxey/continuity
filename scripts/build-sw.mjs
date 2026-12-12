import {createHash} from "node:crypto";
import {readdir,readFile,writeFile} from "node:fs/promises";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";

export async function buildServiceWorker(root) {
  const shell=["index.html","manifest.webmanifest","icon-192.png","icon-512.png","icon-maskable.png"];
  const assets=await readdir(join(root,"assets"),{withFileTypes:true});
  for(const asset of assets.sort((a,b)=>a.name.localeCompare(b.name))) {
    if(asset.isFile() && /^[a-zA-Z0-9_.-]+-[a-zA-Z0-9_-]{8,}\.(?:js|css)$/.test(asset.name)) shell.push("assets/"+asset.name);
  }
  const files=await Promise.all(shell.map(async path=>({
    path:"/"+path,integrity:"sha256-"+createHash("sha256").update(await readFile(join(root,path))).digest("base64")
  })));
  const version=createHash("sha256").update(JSON.stringify(files)).digest("hex").slice(0,24);
  const code=`const prefix = "continuity-shell-v1-";
const cacheName = prefix + ${JSON.stringify(version)};
const files = ${JSON.stringify(files,null,2)};
const known = new Set(files.map(file => file.path));
self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    const requests = files.map(file => new Request(new URL(file.path, self.location.origin), {
      credentials: "omit", cache: "reload", redirect: "error", integrity: file.integrity
    }));
    await cache.addAll(requests);
  })());
});
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith(prefix) && name !== cacheName).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});
self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || url.search || request.headers.has("authorization")) return;
  const path = url.pathname === "/" && request.mode === "navigate" ? "/index.html" : url.pathname;
  if (!known.has(path)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    return await cache.match(new URL(path, self.location.origin).href) || fetch(request);
  })());
});
`;
  await writeFile(join(root,"sw.js"),code);
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  await buildServiceWorker(resolve(process.argv[2]??"dist"));
}
