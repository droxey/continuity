// Measures real Chrome memory while the app imports a large export and builds each package format.
// Run from the continuity repo root (needs `npm ci` done):
//   node scripts/browser-memory/gen.mjs /tmp/conversations.json 1.3e9   (once)
//   node scripts/browser-memory/measure-browser-memory.mjs /tmp/conversations.json
// Optional: CHROME_CHANNEL=chrome uses installed Google Chrome; default is Playwright's Chromium.
import {chromium} from '@playwright/test'
import {spawn,execFileSync} from 'node:child_process'
import fs from 'node:fs'

const exportPath=process.argv[2]
if(!exportPath || !fs.existsSync(exportPath)) { console.error('usage: node measure-browser-memory.mjs <conversations.json>'); process.exit(2) }
const PORT=4173, LONG=60*60*1000
const mib=kb=>Math.round(kb/1024)

// Build and serve the app.
execFileSync('npm',['run','build'],{stdio:'inherit'})
const server=spawn(process.execPath,['server/index.mjs'],{env:{...process.env,PORT:String(PORT)},stdio:'ignore'})
for(let i=0;i<50;i++){ try{ await fetch(`http://127.0.0.1:${PORT}/`); break }catch{ await new Promise(r=>setTimeout(r,200)) } }

const launched=await chromium.launchServer({channel:process.env.CHROME_CHANNEL,args:['--js-flags=--trace-gc'],handleSIGINT:false})
const rootPid=launched.process().pid
let gcLog=''
launched.process().stdout?.on('data',d=>{gcLog+=d})
launched.process().stderr?.on('data',d=>{gcLog+=d})

// Sample every Chrome process under the launched browser twice a second.
function snapshot() {
  const rows=execFileSync('ps',['-A','-o','pid=,ppid=,rss=,args='],{encoding:'utf8',maxBuffer:64*2**20}).trim().split('\n').map(line=>{
    const m=line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/); return m && {pid:+m[1],ppid:+m[2],rss:+m[3],args:m[4]}
  }).filter(Boolean)
  const kids=new Set([rootPid]); let grew=true
  while(grew){ grew=false; for(const r of rows) if(kids.has(r.ppid)&&!kids.has(r.pid)){kids.add(r.pid);grew=true} }
  const by={browser:0,renderer:0,gpu:0,other:0,total:0}
  for(const r of rows) if(kids.has(r.pid)){
    const type=r.pid===rootPid?'browser':/--type=renderer/.test(r.args)?'renderer':/--type=gpu/.test(r.args)?'gpu':'other'
    if(type==='renderer') by.renderer=Math.max(by.renderer,r.rss); else by[type]+=r.rss
    by.total+=r.rss
  }
  return by
}
let peak={}, phase='start'
const phases=[]
const timer=setInterval(()=>{ try{ const s=snapshot(); for(const k in s) peak[k]=Math.max(peak[k]??0,s[k]) }catch{} },500)
const start=Date.now()
function endPhase(name){
  const row={phase:name,seconds:Math.round((Date.now()-start)/1000),peakRendererMiB:mib(peak.renderer??0),peakBrowserMiB:mib(peak.browser??0),peakAllChromeMiB:mib(peak.total??0)}
  phases.push(row); console.log(JSON.stringify(row)); peak={}; phase=name
}

const browser=await chromium.connect(launched.wsEndpoint())
const context=await browser.newContext({acceptDownloads:true})
// Diagnostic: DELAY_REVOKE=1 keeps blob URLs alive for 10 minutes, to test whether an early revoke cancels big downloads.
if(process.env.DELAY_REVOKE==='1') await context.addInitScript(()=>{const revoke=URL.revokeObjectURL.bind(URL);URL.revokeObjectURL=u=>setTimeout(()=>revoke(u),600000)})
const page=await context.newPage()
page.setDefaultTimeout(LONG)
let crashed=false
page.on('crash',()=>{crashed=true;console.log('RENDERER CRASHED (out of memory is the usual cause)')})
page.on('console',m=>{ if(m.type()==='error') console.log('console error:',m.text()) })

try {
  await page.goto(`http://127.0.0.1:${PORT}/`)
  endPhase('load')
  await page.getByLabel('Choose export files').setInputFiles(exportPath)
  await page.getByRole('heading',{name:'Validate your export'}).waitFor()
  endPhase('import')
  await page.getByRole('checkbox',{name:/reviewed the validation/i}).check()
  await page.getByRole('button',{name:'Review privacy'}).click()
  await page.getByRole('button',{name:'Confirm privacy and extract'}).click()
  await page.getByRole('heading',{name:'Review extracted items'}).waitFor()
  endPhase('confirm+extract')
  await page.getByRole('button',{name:'Preview package'}).click()
  await page.getByRole('heading',{name:'Preview your package'}).waitFor()
  for(const format of ['zip','json','markdown']){
    await page.getByLabel('File format').selectOption(format)
    await page.getByRole('checkbox',{name:/reviewed the package/i}).check()
    endPhase('preview-'+format)
    const pending=page.waitForEvent('download',{timeout:LONG})
    await page.getByRole('button',{name:'Download package'}).click()
    const download=await pending
    const failure=await download.failure()
    let size=null
    if(!failure){ size=0; for await (const part of (await download.createReadStream())) size+=part.length }
    endPhase('download-'+format)
    console.log(JSON.stringify({format,bytes:size,failure}))
    await download.delete().catch(()=>{})
  }
} catch(error) {
  endPhase('failed-after-'+phase)
  console.log('STOPPED:',crashed?'renderer crashed':error.message.split('\n')[0])
  const alert=await page.getByRole('alert').first().textContent({timeout:2000}).catch(()=>null)
  if(alert) console.log('app alert:',alert)
} finally {
  clearInterval(timer)
  // Best effort: peak V8 heap per isolate from --trace-gc (the worker is the largest one).
  const isolates=new Map()
  for(const m of gcLog.matchAll(/\[(\d+):(0x[0-9a-f]+)\][^\n]*?(?:Scavenge|Mark-Compact|Mark-Sweep|Minor[\w-]*)\S*\s+([\d.]+) \(/g))
    isolates.set(m[2],Math.max(isolates.get(m[2])??0,+m[3]))
  const heaps=[...isolates.values()].sort((a,b)=>b-a).slice(0,3).map(Math.round)
  console.log(JSON.stringify({peakV8HeapMBByIsolate:heaps.length?heaps:'not captured (Chrome did not print --trace-gc here)'}))
  fs.writeFileSync('browser-memory-gc.log',gcLog.split('\n').filter(l=>/Mark-Compact|Mark-Sweep/.test(l)).join('\n'))
  fs.writeFileSync('browser-memory-results.json',JSON.stringify({exportBytes:fs.statSync(exportPath).size,phases,peakV8HeapMBByIsolate:heaps},null,2))
  await browser.close().catch(()=>{}); await launched.close().catch(()=>{}); server.kill()
}
