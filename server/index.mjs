import {createServer} from 'node:http';
import {createHash,timingSafeEqual} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {realpath,stat} from 'node:fs/promises';
import {extname,join,resolve,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createGateway,strongAccessToken} from './gateway.mjs';

export const model='jev-1.14.0';
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.webmanifest':'application/manifest+json','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon','.woff2':'font/woff2','.json':'application/json'};
const rootAssets=new Set(['index.html','sw.js','service-worker.js','manifest.webmanifest','manifest.json','favicon.ico','favicon.svg','icon.svg','apple-touch-icon.png']);
const headers={
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; manifest-src 'self'; worker-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cache-Control':'no-store',
};
export function sendJson(res,status,body) {
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(body));
}
function sameSecret(value,expected) {
  const actualHash=createHash('sha256').update(value,'utf8').digest();
  const expectedHash=createHash('sha256').update(expected,'utf8').digest();
  return timingSafeEqual(actualHash,expectedHash);
}
function basicAuthMatches(header,user,password) {
  if(typeof header!=='string'||!header.startsWith('Basic '))return false;
  const encoded=header.slice(6);
  if(!encoded||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded))return false;
  let credentials;
  try{credentials=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.from(encoded,'base64'));}catch{return false;}
  const separator=credentials.indexOf(':');
  if(separator<1)return false;
  const userMatches=sameSecret(credentials.slice(0,separator),user);
  const passwordMatches=sameSecret(credentials.slice(separator+1),password);
  return userMatches&&passwordMatches;
}
function jevBearerMatches(header,token) {
  if(typeof header!=='string'||!strongAccessToken(token))return false;
  const match=/^Bearer ([^\s]+)$/.exec(header);
  return Boolean(match)&&sameSecret(match[1],token);
}
function acceptedOrigin(host,port,configured) {
  if(configured){
    try {const url=new URL(configured);return url.origin===configured && url.host===host ? configured : null;}
    catch{return null;}
  }
  for(const name of ['localhost','127.0.0.1','[::1]']){
    const origin=new URL('http://'+name+':'+port);
    if(host===origin.host) return origin.origin;
  }
  return null;
}
async function staticFile(req,res,dist,path) {
  const name=path==='/'?'index.html':path.slice(1);
  if(!rootAssets.has(name) && !/^(?:(?:assets|icons)\/[A-Za-z0-9._-]+\.(?:js|css|png|svg|woff2)|(?:icon|maskable|apple-touch-icon)[\w-]*\.png)$/.test(name))
    return sendJson(res,404,{error:'File not found.'});
  try{
    const root=await realpath(dist);
    const full=await realpath(join(root,name));
    if(!full.startsWith(root+sep))return sendJson(res,404,{error:'File not found.'});
    const file=await stat(full);if(!file.isFile())return sendJson(res,404,{error:'File not found.'});
    res.writeHead(200,{'Content-Type':mime[extname(full)],'Content-Length':file.size,'Cache-Control':name.startsWith('assets/')?'public, max-age=31536000, immutable':'no-cache'});
    if(req.method==='HEAD')res.end();
    else createReadStream(full).on('error',()=>res.destroy()).pipe(res);
  }catch{return sendJson(res,404,{error:'File not found. Build the app before starting the server.'});}
}

export function createApp({dist=fileURLToPath(new URL('../dist/',import.meta.url)),env=process.env,gateway}={}) {
  const status=()=>gateway?.status() ?? {available:false,model,requiresToken:Boolean(env.APP_ACCESS_TOKEN),reason:'Jev is not configured. Local review remains available.'};
  const production=env.NODE_ENV==='production';
  const accessUser=env.APP_BASIC_AUTH_USER;
  const accessPassword=env.APP_BASIC_AUTH_PASSWORD;
  const accessConfigured=typeof accessUser==='string'&&accessUser.length>0&&!accessUser.includes(':')&&typeof accessPassword==='string'&&accessPassword.length>0;
  let productionOriginConfigured=false;
  try{const origin=new URL(env.APP_ORIGIN);productionOriginConfigured=origin.protocol==='https:'&&origin.origin===env.APP_ORIGIN;}catch{}
  const productionAccessConfigured=accessConfigured&&accessPassword.length>=16&&productionOriginConfigured;
  return createServer(async(req,res)=>{
    for(const [key,value] of Object.entries(headers))res.setHeader(key,value);
    try{
      if(production&&!productionAccessConfigured)return sendJson(res,503,{error:'App access is not configured.'});
      if(production&&req.headers['x-forwarded-proto']!=='https')return sendJson(res,400,{error:'HTTPS is required.'});
      const path=new URL(req.url,'http://localhost').pathname;
      const jevPost=req.method==='POST'&&['/api/jev/classify','/api/jev/evaluate'].includes(path);
      const validJevBearer=jevPost&&jevBearerMatches(req.headers.authorization,env.APP_ACCESS_TOKEN);
      if(accessConfigured&&!basicAuthMatches(req.headers.authorization,accessUser,accessPassword)&&!validJevBearer){
        res.setHeader('WWW-Authenticate','Basic realm="Continuity", charset="UTF-8"');
        return sendJson(res,401,{error:'Authentication is required.'});
      }
      const listener=req.socket.server?.address();
      if(!env.APP_ORIGIN && (!listener || typeof listener==='string' || !['127.0.0.1','::1'].includes(listener.address)))return sendJson(res,403,{error:'Local mode requires a loopback listener.'});
      const origin=acceptedOrigin(req.headers.host,req.socket.localPort,env.APP_ORIGIN);
      if (req.headers.origin) {
        try { if (new URL(req.headers.origin).host !== req.headers.host) return sendJson(res,403,{error:'Origin is not allowed.'}); } catch { return sendJson(res,403,{error:'Origin is not allowed.'}); }
      }
      if(!origin || (req.headers.origin && req.headers.origin!==origin))return sendJson(res,403,{error:'Origin is not allowed.'});
      if(path==='/api/jev/status' && req.method==='GET')return sendJson(res,200,status());
      if(['/api/jev/classify','/api/jev/evaluate'].includes(path) && req.method==='POST'){
        if(req.headers.origin!==origin)return sendJson(res,403,{error:'A matching Origin header is required.'});
        if((req.headers['content-type'] ?? '').split(';',1)[0].trim()!=='application/json')return sendJson(res,415,{error:'Content-Type application/json is required.'});
        if(!gateway)return sendJson(res,503,{error:status().reason});
        const result=await gateway.handle(req,path);return sendJson(res,200,result);
      }
      if(path.startsWith('/api/') || !['GET','HEAD'].includes(req.method))return sendJson(res,404,{error:'Route not found.'});
      return await staticFile(req,res,dist,path);
    }catch(error){return sendJson(res,error?.safeStatus ?? 500,{error:error?.safeMessage ?? 'The request could not be completed.'});}
  });
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const port=Number(process.env.PORT ?? 4173);
  const server=createApp({gateway:createGateway()});
  server.listen(port,process.env.HOST ?? '127.0.0.1',()=>console.log('Continuity server listening on port '+port+'.'));
}
