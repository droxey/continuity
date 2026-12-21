import {test,expect,vi} from 'vitest'
import * as exporter from '../export'
const builds=vi.hoisted(()=>({count:0}))
vi.mock('../export',async original=>{
  const real=await original<typeof exporter>()
  return {...real,buildContinuityPackage:(...args:Parameters<typeof real.buildContinuityPackage>)=>{builds.count++;return real.buildContinuityPackage(...args)}}
})
import {AnalysisSession,page,transferChunks} from './session'
import {AnalysisClient} from '../state/worker'
import {Review} from './review'
import {record,jsonFile} from '../../tests/core/fixtures/records'
import {limits,type SourceText} from '../domain/types'
import {projectPrivacy} from '../privacy'
const input=(text:string) => ({files:[jsonFile('conversations.json',[record(text)])]})
test('rejects merging a task with an instruction from one conversation',async()=>{
  const s=new AnalysisSession()
  await s.run('import',input('We need to finish the migration.\n\nAlways use numbered steps.'))
  await s.run('confirm',{policy:{},removal:true});await s.run('extract')
  const rows=(await s.run('items') as {rows:{id:string;category:string}[]}).rows
  expect(rows.map(row=>row.category)).toEqual(['tasks','instructions'])
  await expect(s.run('merge',{itemIds:rows.map(row=>row.id)})).rejects.toThrow(/same category/i)
})
test('rejects merging preferences from different conversations',async()=>{
  const s=new AnalysisSession()
  await s.run('import',{files:[jsonFile('conversations.json',[
    record('I prefer concise replies.','first'),record('I prefer numbered replies.','second'),
  ])]})
  await s.run('confirm',{policy:{},removal:true});await s.run('extract')
  const rows=(await s.run('items') as {rows:{id:string;category:string}[]}).rows
  expect(rows.map(row=>row.category)).toEqual(['preferences','preferences'])
  await expect(s.run('merge',{itemIds:rows.map(row=>row.id)})).rejects.toThrow(/one conversation/i)
})
test('rejects a merge when an item already contains sources from multiple conversations',async()=>{
  const s=new AnalysisSession()
  await s.run('import',{files:[jsonFile('conversations.json',[
    record('I prefer concise replies.\n\nI prefer numbered replies.','first'),
    record('I prefer concise replies.','second'),
  ])]})
  await s.run('confirm',{policy:{},removal:true});await s.run('extract')
  const rows=(await s.run('items') as {rows:{id:string;sourceIds:string[]}[]}).rows
  expect(rows).toHaveLength(2)
  expect(rows[0].sourceIds).toHaveLength(2)
  await expect(s.run('merge',{itemIds:rows.map(row=>row.id)})).rejects.toThrow(/one conversation/i)
})
test('rejects merging when an item source cannot be resolved',()=>{
  const sources:SourceText[]=[
    {id:'S1',text:'I prefer concise replies.',role:'user',branch:'active',conversation:'first',node:'one',part:0,parent:null,file:'fixture',time:null},
    {id:'S2',text:'I prefer numbered replies.',role:'user',branch:'active',conversation:'first',node:'two',part:0,parent:null,file:'fixture',time:null},
  ]
  const review=new Review(projectPrivacy(sources,{},true))
  review.items[0].sourceIds=['missing']
  expect(()=>review.merge(review.items.map(item=>item.id))).toThrow(/resolved sources/i)
})
test('merges preferences from one conversation',async()=>{
  const s=new AnalysisSession()
  await s.run('import',input('I prefer concise replies.\n\nI prefer numbered replies.'))
  await s.run('confirm',{policy:{},removal:true});await s.run('extract')
  const rows=(await s.run('items') as {rows:{id:string}[]}).rows
  const result=await s.run('merge',{itemIds:rows.map(row=>row.id)}) as {item:{category:string;sourceIds:string[]}}
  expect(result.item).toMatchObject({category:'preferences'})
  expect(result.item.sourceIds).toHaveLength(1)
  expect((await s.run('items') as {total:number}).total).toBe(1)
})
test('preserves and clears user-marked relationships without guessing',async()=>{
  const s=new AnalysisSession()
  await s.run('import',input('I prefer Python.\n\nI prefer Rust.'))
  await s.run('confirm',{policy:{},removal:true});await s.run('extract')
  const rows=(await s.run('items') as {rows:{id:string;relationship?:unknown}[]}).rows
  expect(rows).toHaveLength(2);expect(rows[0].relationship).toBeUndefined()
  await s.run('edit',{itemId:rows[0].id,patch:{relationship:{kind:'superseded by',targetId:rows[1].id}}})
  expect((await s.run('items') as {rows:{relationship?:unknown}[]}).rows[0].relationship).toEqual({kind:'superseded by',targetId:rows[1].id})
  await expect(s.run('edit',{itemId:rows[0].id,patch:{relationship:{kind:'contradicts',targetId:rows[0].id}}})).rejects.toThrow()
  await s.run('edit',{itemId:rows[1].id,patch:{text:'I prefer Go.'}})
  expect((await s.run('items') as {rows:{relationship?:unknown}[]}).rows[0].relationship).toBeUndefined()
  await s.run('edit',{itemId:rows[0].id,patch:{relationship:null}})
  expect((await s.run('items') as {rows:{relationship?:unknown}[]}).rows[0].relationship).toBeUndefined()
})
test('reports omitted review items and unclassified passages in package coverage',async()=>{
  const s=new AnalysisSession()
  await s.run('import',input('I prefer concise replies.\n\nThe lantern glows at dusk.'))
  await s.run('confirm',{policy:{},removal:true});await s.run('extract')
  const items=await s.run('items') as {rows:{id:string}[]}
  await s.run('edit',{itemId:items.rows[0].id,patch:{included:false}})
  const result=await s.run('packagePreview',{format:'json'}) as {manifest:{omissions:unknown}}
  expect(result.manifest.omissions).toEqual({excludedReviewItems:1,unclassifiedPassages:1,opaqueContent:0,unselectedFiles:0})
})
test('gates data on validation and privacy, sanitizes edits and resets prior results',async()=>{
  const s=new AnalysisSession()
  await s.run('import',input('Always use demo@example.invalid in results.'))
  await expect(s.run('extract')).rejects.toThrow(/privacy/i)
  const p=await s.run('confirm',{policy:{},removal:true})
  expect(p).toHaveProperty('fingerprint')
  await s.run('extract')
  const listing=await s.run('items') as {rows:{id:string;text:string}[]}
  const itemId=listing.rows[0].id
  expect(listing.rows[0].text).not.toContain('@')
  await s.run('edit',{itemId,patch:{text:'Always email demo@example.invalid.'}})
  await s.run('edit',{itemId,patch:{approvedForReuse:true}})
  const send=await s.run('packet',{itemId,permittedDeidentified:true}) as {body:string;fingerprint:string}
  expect(send.body).not.toContain('@')
  await s.run('edit',{itemId,patch:{text:'Always read the memo.'}})
  await expect(s.run('applyJev',{itemId,fingerprint:send.fingerprint,answer:{}})).rejects.toThrow()
  const download=await s.run('download',{format:'json'}) as {file:Blob;bytes:number}
  expect(download.file).toBeInstanceOf(Blob)
  expect(download.file.size).toBe(download.bytes)
  const exported=JSON.parse(await download.file.text())
  expect(JSON.stringify(exported)).not.toContain('demo@example.invalid')
  expect(JSON.stringify(exported)).toContain('Always read the memo.')
  await s.run('invalidate')
  await expect(s.run('download',{format:'json'})).rejects.toThrow()
})
test('exposes evidence only through the requested local or projected viewer',async()=>{
  const s=new AnalysisSession()
  await s.run('import',input('I prefer me@example.invalid.'))
  await expect(s.run('sources',{})).rejects.toThrow(/privacy/i)
  expect(JSON.stringify(await s.run('sources',{raw:true}))).toContain('me@example.invalid')
  await s.run('confirm',{policy:{},removal:true})
  expect(JSON.stringify(await s.run('sources',{}))).not.toContain('me@example.invalid')
})
test('supports unclassified units, decisions, consent and explicit approval',async()=>{
  const s=new AnalysisSession()
  await s.run('import',input('The lantern glows at dusk.'))
  await s.run('confirm',{policy:{},removal:true}); await s.run('extract')
  const unit=(await s.run('unclassified') as {rows:{id:string}[]}).rows[0]
  const packet=await s.run('packet',{itemId:unit.id,permittedDeidentified:true}) as {fingerprint:string}
  await s.run('applyJev',{itemId:unit.id,fingerprint:packet.fingerprint,answer:{model:'jev-1.14.0',packetFingerprint:packet.fingerprint,requestId:'example',usage:{input_tokens:1,output_tokens:1},answers:{category:{type:'choice',choice:'knowledge',confidence:0.7,probabilities:{knowledge:1}},fits:{type:'noul',noul:0.87},quality:{type:'score',score:0.8,confidence:0.7}}}})
  expect(await s.run('items')).toMatchObject({total:0})
  await s.run('classifyUnit',{itemId:unit.id,category:'knowledge'})
  const result=await s.run('items') as {rows:{included:boolean;approvedForReuse:boolean}[]}
  expect(result.rows[0]).toMatchObject({included:false,approvedForReuse:false})
})
test('bounds each paginated result',()=>{
  const result=page(Array.from({length:100},()=>({text:'\u0000'.repeat(8000)})),0)
  expect(new TextEncoder().encode(JSON.stringify(result)).length).toBeLessThan(limits.workerBytes)
  expect(result.nextOffset).toBeGreaterThan(0)
})
test('requires permission, enabled removal and clean text before a private-source Jev packet',async()=>{
  const s=new AnalysisSession()
  await s.run('import',input('Always contact example@demo.invalid.'))
  for(const [removal,policy,agreed] of [[false,{},true],[true,{},false],[true,{categories:{'PD-013':{action:'keep'}}},true]] as const) {
    await s.run('confirm',{removal,policy});await s.run('extract')
    await expect(s.run('packet',{itemId:'I1',permittedDeidentified:agreed})).rejects.toThrow()
  }
})
test('preserves readable output for long escaped text and bounds package previews',async()=>{
  const s=new AnalysisSession()
  await s.run('import',input('Always archive '+ '\u0000'.repeat(42000)))
  await s.run('confirm',{policy:{},removal:true});await s.run('extract')
  const result=await s.run('items') as {rows:{text:string}[]}
  expect(result.rows[0].text.length).toBeLessThanOrEqual(16000)
  const preview=await s.run('packagePreview',{format:'zip'}) as {excerpt:string,nextOffset:number|null}
  expect(preview.excerpt).toContain('"items"')
  expect(preview.nextOffset).toBeGreaterThan(0)
})
async function exportJson(text:string,policy:Record<string,unknown>={}) {
  const s=new AnalysisSession()
  await s.run('import',input(text))
  await s.run('confirm',{policy,removal:true});await s.run('extract')
  const {file}=await s.run('download',{format:'json'}) as {file:Blob}
  return JSON.parse(await file.text()) as
    {items:{text:string;sourceIds:string[]}[];sources:{id:string;text:string}[];manifest:{remainingFindings:number}}
}
test('cuts exported evidence from the redacted text when an earlier value was removed',async()=>{
  const exported=await exportJson('Write to person.quinn.long.address@example-company.com please. My key is sk-abcdefghijklmnopqrstuvwxyz0123 ok. We decided to use Rust for the parser.')
  const serialized=JSON.stringify(exported)
  for(const raw of ['person.quinn','example-company','sk-abcdefghij']) expect(serialized).not.toContain(raw)
  const evidence=new Map(exported.sources.map(source=>[source.id,source.text]))
  for(const item of exported.items) for(const id of item.sourceIds) expect(evidence.get(id)).toBe(item.text)
  expect(exported.items.map(item=>item.text)).toContain('We decided to use Rust for the parser.')
})
test('exports when a removal marker is longer than the removed value',async()=>{
  const exported=await exportJson('Mail me at q@x.io now. We decided to use Rust for the parser.')
  expect(JSON.stringify(exported)).not.toContain('q@x.io')
  expect(exported.sources.map(source=>source.text)).toContain('We decided to use Rust for the parser.')
})
test('removes a custom term that an excerpt boundary would cut in half',async()=>{
  // The email shift puts the third sentence's redacted start on "Jane" in the original text.
  const text='Email abcdefghijk@example.io now. Meet Dr. Jane Smith there. We decided to use Rust.'
  expect(text.indexOf('Jane')).toBe('Email [removed] now. Meet [removed] there. '.length)
  const exported=await exportJson(text,{terms:[{value:'Dr. Jane Smith',category:'PD-001',decision:{action:'remove'}}]})
  expect(JSON.stringify(exported)).not.toMatch(/Jane|Smith|abcdefghijk/)
  expect(exported.manifest.remainingFindings).toBe(0)
})
test('removes an email that straddles a 16,000-character excerpt edge',async()=>{
  const email='person.q@example.com'
  const lead='This note is long: '
  const text=lead+'a'.repeat(15988-lead.length-1)+' '+email+' and that is the end of it'
  expect(text.indexOf(email)).toBe(15988)
  const exported=await exportJson(text)
  expect(exported.sources.length).toBeGreaterThan(0)
  expect(JSON.stringify(exported)).not.toMatch(/person\.q|@exa/)
})

test('reviews a Grok export end to end and names the provider in the package',async()=>{
  const {grokExport}=await import('../../tests/core/fixtures/providers')
  const s=new AnalysisSession()
  await s.run('import',{files:[jsonFile('prod-grok-backend.json',grokExport())]})
  expect(await s.run('validate')).toMatchObject({provider:'grok',blocked:false})
  await s.run('confirm',{policy:{},removal:true});await s.run('extract')
  const rows=(await s.run('items') as {rows:{id:string;text:string}[]}).rows
  expect(rows.map(row=>row.text).join(' ')).toMatch(/pilot/)
  const preview=await s.run('packagePreview',{format:'markdown'}) as {excerpt:string;manifest:{sourceProvider:string}}
  expect(preview.manifest.sourceProvider).toBe('grok')
  expect(preview.excerpt).toContain('Source export: Grok.')
})
async function downloaded(s:AnalysisSession,format:string) {
  const {file}=await s.run('download',{format}) as {file:Blob}
  return new Uint8Array(await file.arrayBuffer())
}
test('reuses a built package for repeat previews and the next download',async()=>{
  const s=new AnalysisSession()
  await s.run('import',input('I prefer concise replies.\n\nWe decided to use Rust.'))
  await s.run('confirm',{policy:{},removal:true});await s.run('extract')
  const reference=new AnalysisSession()
  await reference.run('import',input('I prefer concise replies.\n\nWe decided to use Rust.'))
  await reference.run('confirm',{policy:{},removal:true});await reference.run('extract')
  const json=await reference.run('packagePreview',{format:'json'}),zip=await reference.run('packagePreview',{format:'zip'})
  const jsonBytes=await downloaded(reference,'json'),zipBytes=await downloaded(reference,'zip')
  const start=builds.count
  expect(await s.run('packagePreview',{format:'json'})).toEqual(json)
  expect(await s.run('packagePreview',{format:'json'})).toEqual(json)
  expect(await downloaded(s,'json')).toEqual(jsonBytes)
  expect(builds.count-start).toBe(1)
  expect(await s.run('packagePreview',{format:'zip'})).toEqual(zip)
  expect(await s.run('packagePreview',{format:'json'})).toEqual(json)
  expect(await downloaded(s,'zip')).toEqual(zipBytes)
  expect(builds.count-start).toBe(2)
  // Only the newest format's file is kept, so an older format's download builds again.
  expect(await downloaded(s,'json')).toEqual(jsonBytes)
  expect(builds.count-start).toBe(3)
  const md=await s.run('packagePreview',{format:'zip',member:'continuity.md'}) as {excerpt:string}
  expect(md.excerpt).toMatch(/^# Continuity package/)
})
test('builds the package again after any review or privacy change',async()=>{
  const s=new AnalysisSession()
  await s.run('import',input('I prefer concise replies.\n\nThe lantern glows at dusk.'))
  await s.run('confirm',{policy:{},removal:true});await s.run('extract')
  const excerpt=async()=>(await s.run('packagePreview',{format:'json'}) as {excerpt:string}).excerpt
  expect(await excerpt()).toContain('I prefer concise replies.')
  const itemId=(await s.run('items') as {rows:{id:string}[]}).rows[0].id
  await s.run('edit',{itemId,patch:{text:'I prefer numbered replies.'}})
  expect(await excerpt()).toContain('I prefer numbered replies.')
  const unit=(await s.run('unclassified') as {rows:{id:string}[]}).rows[0]
  await s.run('classifyUnit',{itemId:unit.id,category:'knowledge'})
  expect((await s.run('packagePreview',{format:'json'}) as {manifest:{omissions:{unclassifiedPassages:number}}}).manifest.omissions.unclassifiedPassages).toBe(0)
  await s.run('extract')
  expect(await excerpt()).toContain('I prefer concise replies.')
  await s.run('confirm',{policy:{},removal:false});await s.run('extract')
  expect((await s.run('packagePreview',{format:'json'}) as {excerpt:string}).excerpt).toContain('"removal": false')
  await s.run('invalidate')
  await expect(s.run('packagePreview',{format:'json'})).rejects.toThrow()
})
test('does not keep a package that an edit made stale while it was building',async()=>{
  const s=new AnalysisSession()
  await s.run('import',input('I prefer concise replies.'))
  await s.run('confirm',{policy:{},removal:true});await s.run('extract')
  const itemId=(await s.run('items') as {rows:{id:string}[]}).rows[0].id
  const building=s.run('packagePreview',{format:'json'})
  await s.run('edit',{itemId,patch:{text:'I prefer numbered replies.'}})
  await building
  expect((await s.run('packagePreview',{format:'json'}) as {excerpt:string}).excerpt).toContain('I prefer numbered replies.')
})

// Ported from the old branch spec (dirty tests of Dec 19, 2026).
test('forwards real shard progress from import to the worker callback',async()=>{
  const s=new AnalysisSession()
  const updates:{stage:string;completed:number;total:number|null}[]=[]
  const files=[jsonFile('conversations-000.json',[record('First export record.')]),jsonFile('conversations-001.json',[record('Second export record.')])]
  await s.run('import',{files},undefined,(update:{stage:string;completed:number;total:number|null})=>updates.push(update))
  expect(updates).toEqual([
    {stage:'import',completed:1,total:null},
    {stage:'import',completed:2,total:null},
  ])
})
test('forwards real import progress from the worker to AnalysisClient',async()=>{
  let receive:((event:{data:unknown})=>void)|undefined
  let messageListener:((event:{data:unknown})=>void)|undefined
  const fakeSelf={
    addEventListener:(_type:string,listener:(event:{data:unknown})=>void)=>{receive=listener},
    postMessage:(data:unknown)=>messageListener?.({data}),
  }
  class WorkerHarness {
    constructor() {}
    addEventListener(type:string,listener:(event:{data:unknown})=>void) { if(type==='message') messageListener=listener }
    postMessage(data:unknown) { receive?.({data}) }
    terminate() {}
  }
  vi.stubGlobal('self',fakeSelf)
  vi.stubGlobal('Worker',WorkerHarness)
  vi.resetModules()
  try {
    await import('./analysis.worker')
    const client=new AnalysisClient()
    const updates:{stage:string;completed:number;total:number|null}[]=[]
    const files=[jsonFile('conversations-000.json',[record('First export record.')]),jsonFile('conversations-001.json',[record('Second export record.')])]
    await expect(client.call('import',{files},undefined,update=>updates.push(update))).resolves.toEqual({ready:true})
    expect(updates.filter(update=>update.stage==='import' && update.total===null && update.completed>0).map(update=>update.completed)).toEqual([1,2])
  } finally {
    vi.unstubAllGlobals()
    vi.resetModules()
  }
})
test('requires a separate action to approve edited instructions for reuse',async()=>{
  const s=new AnalysisSession()
  await s.run('import',input('Always include a source reference in the handoff.'))
  await s.run('confirm',{policy:{},removal:false})
  await s.run('extract')
  const listing=await s.run('items') as {rows:{id:string;approvedForReuse:boolean}[]}
  const itemId=listing.rows[0].id

  for(const extra of [{reviewed:true},{relationship:null}]) {
    await expect(s.run('edit',{itemId,patch:{...extra,approvedForReuse:true}})).rejects.toThrow(/separate action/i)
  }
  await expect(s.run('edit',{itemId,patch:{text:'Always cite the source in the handoff.',approvedForReuse:true}})).rejects.toThrow(/separate action/i)
  const afterEdit=await s.run('items') as {rows:{id:string;approvedForReuse:boolean}[]}
  expect(afterEdit.rows[0].approvedForReuse).toBe(false)
  await s.run('edit',{itemId,patch:{approvedForReuse:true}})
  const afterApproval=await s.run('items') as {rows:{id:string;approvedForReuse:boolean}[]}
  expect(afterApproval.rows[0].approvedForReuse).toBe(true)
})
test('keeps long raw source text in the worker and serves bounded slices with true counts',async()=>{
  const sourceText='The private source remains available. '.repeat(1200)
  const s=new AnalysisSession()
  await s.run('import',input(sourceText))

  const report=await s.run('validate') as {counts:{sources:number}}
  expect(report.counts.sources).toBe(1)

  const first=await s.run('sources',{raw:true,sourceId:'S1',charOffset:0}) as {
    rows:Array<{text:string;charOffset:number;textLength:number;nextCharOffset:number|null}>,total:number,nextOffset:number|null
  }
  expect(first).toMatchObject({total:1,nextOffset:null,rows:[{charOffset:0,textLength:sourceText.length,nextCharOffset:16000}]})
  expect(first.rows[0].text).toBe(sourceText.slice(0,16000))
  expect(new TextEncoder().encode(JSON.stringify(first)).length).toBeLessThan(limits.workerBytes)

  const second=await s.run('sources',{raw:true,sourceId:'S1',charOffset:first.rows[0].nextCharOffset}) as typeof first
  expect(second.rows[0]).toMatchObject({charOffset:16000,text:sourceText.slice(16000,32000),textLength:sourceText.length,nextCharOffset:32000})
  const final=await s.run('sources',{raw:true,sourceId:'S1',charOffset:second.rows[0].nextCharOffset}) as typeof first
  expect(final.rows[0]).toMatchObject({charOffset:32000,text:sourceText.slice(32000),textLength:sourceText.length,nextCharOffset:null})
})
test('rejects a Jev receipt after the reviewed packet text changes',async()=>{
  const s=new AnalysisSession()
  await s.run('import',input('I prefer short morning reports.'))
  await s.run('confirm',{policy:{},removal:true});await s.run('extract')
  const item=(await s.run('items') as {rows:{id:string}[]}).rows[0]
  const prepared=await s.run('packet',{itemId:item.id,permittedDeidentified:true}) as {fingerprint:string;body:string}
  expect(JSON.parse(prepared.body)).toMatchObject({purpose:'classify',candidate:{text:'I prefer short morning reports.'}})
  await s.run('edit',{itemId:item.id,patch:{text:'The green widget exists.'}})
  await expect(s.run('applyJev',{itemId:item.id,fingerprint:prepared.fingerprint,answer:{}}))
    .rejects.toThrow(/packet has changed|preview it again/i)
})
test('preserves matching review decisions after a privacy policy change and invalidates Jev consent',async()=>{
  const s=new AnalysisSession()
  await s.run('import',input('I prefer short morning reports.'))
  await s.run('confirm',{policy:{},removal:true});await s.run('extract')
  const before=(await s.run('items') as {rows:{id:string;text:string;included:boolean;reviewed:boolean;sourceIds:string[]}[]}).rows[0]
  expect(before.text).toBe('I prefer short morning reports.')
  await s.run('edit',{itemId:before.id,patch:{included:false,reviewed:true}})
  const packet=await s.run('packet',{itemId:before.id,permittedDeidentified:true}) as {fingerprint:string}

  await s.run('invalidate')
  await s.run('confirm',{policy:{categories:{'PD-013':{action:'remove'}}},removal:true})
  await s.run('extract')
  const after=(await s.run('items') as {rows:{id:string;text:string;included:boolean;reviewed:boolean;sourceIds:string[]}[]}).rows[0]
  expect(after).toMatchObject({text:before.text,included:false,reviewed:true,sourceIds:before.sourceIds})
  await expect(s.run('applyJev',{itemId:after.id,fingerprint:packet.fingerprint,answer:{}})).rejects.toThrow(/packet has changed|preview it again/i)
})
test('does not transfer instruction approval to a sibling passage that collides after masking',async()=>{
  const s=new AnalysisSession()
  await s.run('import',input('Always use [name].\n\nAlways use Sam.'))
  await s.run('confirm',{policy:{},removal:true});await s.run('extract')
  const before=(await s.run('items') as {rows:{id:string;text:string;category:string}[]}).rows
  expect(before.map(row=>row.text)).toEqual(['Always use [name].','Always use Sam.'])
  await s.run('edit',{itemId:before[0].id,patch:{included:true,reviewed:true}})
  await s.run('edit',{itemId:before[0].id,patch:{approvedForReuse:true}})

  await s.run('invalidate')
  await s.run('confirm',{policy:{terms:[{value:'Sam',category:'PD-001',decision:{action:'replace',replacement:'[name]'}}]},removal:true})
  await s.run('extract')

  const after=(await s.run('items') as {rows:{text:string;included:boolean;reviewed:boolean;approvedForReuse:boolean}[]}).rows
  expect(after).toHaveLength(1)
  expect(after[0]).toMatchObject({text:'Always use [name].',included:true,reviewed:false,approvedForReuse:false})
})
test('does not transfer approval when two privacy projections reuse the same projected source span',async()=>{
  const s=new AnalysisSession()
  await s.run('import',input('X. Always use Sam. Always use Pam. Y.'))
  const policyA={terms:[
    {value:'X. Always use Sam.',category:'PD-001',decision:{action:'replace',replacement:'B.'}},
    {value:'Pam',category:'PD-001',decision:{action:'replace',replacement:'Kim'}},
    {value:'Y.',category:'PD-001',decision:{action:'replace',replacement:'C.'}},
  ]}
  await s.run('confirm',{policy:policyA,removal:true});await s.run('extract')
  const firstProjection=(await s.run('sources') as {rows:{text:string}[]}).rows[0].text
  expect(firstProjection).toBe('B. Always use Kim. C.')
  const first=(await s.run('items') as {rows:{id:string;text:string}[]}).rows.filter(row=>row.text==='Always use Kim.')
  expect(first).toHaveLength(1)
  await s.run('edit',{itemId:first[0].id,patch:{included:true,reviewed:true}})
  await s.run('edit',{itemId:first[0].id,patch:{approvedForReuse:true}})

  await s.run('invalidate')
  const policyB={terms:[
    {value:'X.',category:'PD-001',decision:{action:'replace',replacement:'B.'}},
    {value:'Sam',category:'PD-001',decision:{action:'replace',replacement:'Kim'}},
    {value:'Always use Pam. Y.',category:'PD-001',decision:{action:'replace',replacement:'C.'}},
  ]}
  await s.run('confirm',{policy:policyB,removal:true});await s.run('extract')
  const secondProjection=(await s.run('sources') as {rows:{text:string}[]}).rows[0].text
  expect(secondProjection).toBe(firstProjection)
  const second=(await s.run('items') as {rows:{id:string;text:string;reviewed:boolean;approvedForReuse:boolean}[]}).rows.filter(row=>row.text==='Always use Kim.')
  expect(second).toHaveLength(1)
  expect(second[0]).toMatchObject({reviewed:false,approvedForReuse:false})
})
test('preserves edited review state and its current receipt after unchanged privacy confirmation',async()=>{
  const s=new AnalysisSession()
  await s.run('import',input('I prefer short morning reports.'))
  await s.run('confirm',{policy:{},removal:true});await s.run('extract')
  const before=(await s.run('items') as {rows:{id:string;text:string}[]}).rows[0]
  await s.run('edit',{itemId:before.id,patch:{text:'I prefer concise morning briefs.',included:false,reviewed:true}})
  const edited=(await s.run('items') as {rows:{id:string;text:string}[]}).rows[0]
  const packet=await s.run('packet',{itemId:edited.id,permittedDeidentified:true}) as {fingerprint:string}
  await s.run('applyJev',{itemId:edited.id,fingerprint:packet.fingerprint,answer:{model:'jev-1.14.0',packetFingerprint:packet.fingerprint,requestId:'example',usage:{input_tokens:1,output_tokens:1},answers:{category:{type:'choice',choice:'knowledge',confidence:0.7,probabilities:{knowledge:1}},fits:{type:'noul',noul:0.87},quality:{type:'score',score:0.8,confidence:0.7}}}})

  await s.run('confirm',{policy:{},removal:true});await s.run('extract')

  const after=(await s.run('items') as {rows:{id:string;text:string;included:boolean;reviewed:boolean}[]}).rows[0]
  expect(after).toMatchObject({text:'I prefer concise morning briefs.',included:false,reviewed:true})
  expect((await s.run('receipt',{itemId:after.id}) as {receipt:unknown}).receipt).not.toBeNull()
})

test('review decision keys bind original source changes even when the projected source and item stay the same',()=>{
  const makeSource=(email:string):SourceText=>({
    id:'source-A',text:`I prefer concise replies. Contact ${email}.`,role:'user',branch:'active',
    conversation:'conversation-A',node:'message-A',part:0,parent:null,file:'conversations.json',time:null,
  })
  const policy={}
  const firstSource=makeSource('alice@example.invalid')
  const secondSource=makeSource('bobby@example.invalid')
  const firstReview=new Review(projectPrivacy([firstSource],policy,true))
  const firstItem=firstReview.items[0]
  expect(firstItem.text).toBe('I prefer concise replies.')
  firstReview.edit(firstItem.id,{included:false,reviewed:true})
  const session=new AnalysisSession() as unknown as {
    bundle:{sources:SourceText[]};review:Review;pendingDecisions?:unknown[];
    captureDecisions:()=>{key:string;included:boolean;reviewed:boolean;approvedForReuse:boolean}[];
    restoreDecisions:()=>void;
  }
  session.bundle={sources:[firstSource]}
  session.review=firstReview
  const decisions=session.captureDecisions()
  expect(decisions).toHaveLength(1)
  expect(decisions[0].key).not.toContain(firstSource.text)

  const secondReview=new Review(projectPrivacy([secondSource],policy,true))
  expect(secondReview.items[0].text).toBe(firstItem.text)
  session.bundle={sources:[secondSource]}
  session.review=secondReview
  session.pendingDecisions=decisions
  session.restoreDecisions()
  expect(secondReview.items[0]).toMatchObject({included:true,reviewed:false})
})

test('captures and restores 40,000 distinct candidates without copying full source text into decisions',async()=>{
  const sources=Array.from({length:40},(_,sourceIndex)=>{
    const lines=Array.from({length:1000},(_,sentenceIndex)=>{
      const label=`${String(sourceIndex).padStart(2,'0')}-${String(sentenceIndex).padStart(4,'0')}`
      return `Always cite option ${label}.`.padEnd(48,'x')
    })
    return record(lines.join('\n\n'),`conversation-${sourceIndex}`)
  })
  const file=jsonFile('conversations.json',sources)
  const session=new AnalysisSession()
  const heap=()=>((globalThis as unknown as {process?:{memoryUsage?:()=>{heapUsed:number}}}).process?.memoryUsage?.().heapUsed ?? 0)
  const memory=[{stage:'before import',heapUsed:heap()}]
  await session.run('import',{files:[file]})
  memory.push({stage:'after import',heapUsed:heap()})
  await session.run('confirm',{policy:{},removal:true})
  const initial=await session.run('extract') as {total:number}
  expect(initial.total).toBe(40_000)
  const snapshot=session as unknown as {captureDecisions:()=>{key:string}[]}
  const decisions=snapshot.captureDecisions()
  expect(decisions).toHaveLength(40_000)
  expect(new Set(decisions.map(decision=>decision.key)).size).toBe(40_000)
  memory.push({stage:'after extraction',heapUsed:heap()})
  const chosen=[]
  for(const offset of [0,20_000,39_999]) chosen.push((await session.run('items',{offset}) as {rows:{id:string}[]}).rows[0])
  for(const item of chosen.slice(0,2)) await session.run('edit',{itemId:item.id,patch:{included:false,reviewed:true}})
  await session.run('edit',{itemId:chosen[2].id,patch:{reviewed:true}})
  await session.run('edit',{itemId:chosen[2].id,patch:{approvedForReuse:true}})
  await session.run('invalidate')
  memory.push({stage:'after invalidation',heapUsed:heap()})
  await session.run('confirm',{policy:{},removal:true})
  const restored=await session.run('extract') as {total:number}
  expect(restored.total).toBe(40_000)
  memory.push({stage:'after re-extraction',heapUsed:heap()})
  const allRestored:{id:string;included:boolean;reviewed:boolean;approvedForReuse:boolean}[]=[]
  for(let offset=0;offset<40_000;) {
    const result=await session.run('items',{offset}) as {rows:typeof allRestored;nextOffset:number|null}
    allRestored.push(...result.rows)
    if(result.nextOffset===null) break
    offset=result.nextOffset
  }
  expect(allRestored).toHaveLength(40_000)
  const selectedExcluded=new Set(chosen.slice(0,2).map(item=>item.id)), selectedApproved=chosen[2].id
  for(const item of allRestored) {
    if(selectedExcluded.has(item.id)) expect(item).toMatchObject({included:false,reviewed:true,approvedForReuse:false})
    else if(item.id===selectedApproved) expect(item).toMatchObject({included:true,reviewed:true,approvedForReuse:true})
    else expect(item).toMatchObject({included:true,reviewed:false,approvedForReuse:false})
  }
  const decisionState=session as unknown as {pendingDecisions?:{key:string}[]}
  expect(decisionState.pendingDecisions).toBeUndefined()
  const processLike=(globalThis as unknown as {process?:{env?:Record<string,string|undefined>}}).process
  if(processLike?.env?.CONTINUITY_MEMORY_REPORT==='1') console.info('continuity-session-memory '+JSON.stringify(memory))
},20_000)
test('does not retain a Jev receipt after edited text is reconfirmed',async()=>{
  const s=new AnalysisSession()
  await s.run('import',input('I prefer short morning reports.'))
  await s.run('confirm',{policy:{},removal:true});await s.run('extract')
  const item=(await s.run('items') as {rows:{id:string}[]}).rows[0]
  const packet=await s.run('packet',{itemId:item.id,permittedDeidentified:true}) as {fingerprint:string}
  await s.run('applyJev',{itemId:item.id,fingerprint:packet.fingerprint,answer:{model:'jev-1.14.0',packetFingerprint:packet.fingerprint,requestId:'example',usage:{input_tokens:1,output_tokens:1},answers:{category:{type:'choice',choice:'knowledge',confidence:0.7,probabilities:{knowledge:1}},fits:{type:'noul',noul:0.87},quality:{type:'score',score:0.8,confidence:0.7}}}})
  await s.run('edit',{itemId:item.id,patch:{text:'I prefer concise morning briefs.'}})

  await s.run('confirm',{policy:{},removal:true});await s.run('extract')

  const after=(await s.run('items') as {rows:{id:string;text:string}[]}).rows[0]
  expect(after.text).toBe('I prefer concise morning briefs.')
  expect((await s.run('receipt',{itemId:after.id}) as {receipt:unknown}).receipt).toBeNull()
})
test('clears an existing Jev receipt when the privacy policy changes',async()=>{
  const s=new AnalysisSession()
  await s.run('import',input('The blue widget exists.'))
  await s.run('confirm',{policy:{},removal:true});await s.run('extract')
  const item=(await s.run('unclassified') as {rows:{id:string}[]}).rows[0]
  const packet=await s.run('packet',{itemId:item.id,permittedDeidentified:true}) as {fingerprint:string}
  await s.run('applyJev',{itemId:item.id,fingerprint:packet.fingerprint,answer:{model:'jev-1.14.0',packetFingerprint:packet.fingerprint,requestId:'example',usage:{input_tokens:1,output_tokens:1},answers:{category:{type:'choice',choice:'knowledge',confidence:0.7,probabilities:{knowledge:1}},fits:{type:'noul',noul:0.87},quality:{type:'score',score:0.8,confidence:0.7}}}})
  expect((await s.run('receipt',{itemId:item.id}) as {receipt:unknown}).receipt).not.toBeNull()

  await s.run('confirm',{policy:{categories:{'PD-013':{action:'remove'}}},removal:true})
  await s.run('extract')

  expect((await s.run('receipt',{itemId:item.id}) as {receipt:unknown}).receipt).toBeNull()
})
test('bounds each download message and each paginated result',()=>{
  const data=Uint8Array.from({length:limits.workerBytes*3},(_,i)=>i%255)
  const chunks=[...transferChunks(data)]
  expect(chunks.every(b=>b.byteLength+64<=limits.workerBytes)).toBe(true)
  expect(Array.from(new Uint8Array(chunks[2]))[0]).toBe(data[chunks[0].byteLength+chunks[1].byteLength])
  const result=page(Array.from({length:100},()=>({text:'\u0000'.repeat(8000)})),0)
  expect(new TextEncoder().encode(JSON.stringify(result)).length).toBeLessThan(limits.workerBytes)
  expect(result.nextOffset).toBeGreaterThan(0)
})
test('hands a package larger than the worker page limit to the page as one Blob',async()=>{
  const s=new AnalysisSession()
  const records=Array.from({length:3000},(_,i)=>record(`Always cite option ${i}.`,`conversation-${i}`))
  await s.run('import',{files:[jsonFile('conversations.json',records)]})
  await s.run('confirm',{policy:{},removal:true});await s.run('extract')
  const download=await s.run('download',{format:'json'}) as {file:Blob;bytes:number}
  expect(download.file).toBeInstanceOf(Blob)
  expect(download.bytes).toBeGreaterThan(limits.workerBytes)
  expect(download.file.size).toBe(download.bytes)
  const exported=JSON.parse(await download.file.text())
  expect(JSON.stringify(exported)).toContain('Always cite option 2999.')
})
test('leaves Grok reasoning out of the package unless the download opts in',async()=>{
  const s=new AnalysisSession()
  const r=(id:string,parent:string|null,sender:string,message:string,extra={})=>({response:{_id:id,parent_response_id:parent,sender,message,create_time:1,...extra}})
  await s.run('import',{files:[jsonFile('prod-grok-backend.json',{conversations:[{conversation:{id:'g1'},responses:[
    r('q',null,'human','We decided to pilot the list in January.'),
    r('a','q','assistant','January works.',{thinking_trace:'We decided to compare the March list first.'}),
  ]}]})]})
  await s.run('confirm',{policy:{},removal:true});await s.run('extract')
  const text=async(fields:Record<string,unknown>)=>(await s.run('download',{format:'json',...fields}) as {file:Blob}).file.text()
  expect(await text({})).not.toContain('March list')
  const preview=await s.run('packagePreview',{format:'json'}) as {manifest:{reasoning:{included:boolean;available:number;excludedItems:number}}}
  expect(preview.manifest.reasoning).toEqual({included:false,available:1,excludedItems:1})
  expect(await text({includeReasoning:true})).toContain('March list')
  // A cached build for one choice is never served for the other.
  expect(await text({})).not.toContain('March list')
})
