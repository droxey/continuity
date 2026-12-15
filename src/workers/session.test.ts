import {test,expect,vi} from 'vitest'
import * as exporter from '../export'
const builds=vi.hoisted(()=>({count:0}))
vi.mock('../export',async original=>{
  const real=await original<typeof exporter>()
  return {...real,buildContinuityPackage:(...args:Parameters<typeof real.buildContinuityPackage>)=>{builds.count++;return real.buildContinuityPackage(...args)}}
})
import {AnalysisSession,transferChunks,page} from './session'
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
  await s.run('edit',{itemId,patch:{text:'Always email demo@example.invalid.',approvedForReuse:true}})
  const send=await s.run('packet',{itemId,permittedDeidentified:true}) as {body:string;fingerprint:string}
  expect(send.body).not.toContain('@')
  await s.run('edit',{itemId,patch:{text:'Always read the memo.'}})
  await expect(s.run('applyJev',{itemId,fingerprint:send.fingerprint,answer:{}})).rejects.toThrow()
  const blobs:Uint8Array[]=[]
  await s.run('download',{format:'json'},buffer=>blobs.push(new Uint8Array(buffer)))
  const exported=JSON.parse(new TextDecoder().decode(await new Blob(blobs as BlobPart[]).arrayBuffer()))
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
test('bounds each download message and each paginated result',()=>{
  const data=Uint8Array.from({length:limits.workerBytes*3},(_,i)=>i%255)
  const chunks=[...transferChunks(data)]
  expect(chunks.every(b=>b.byteLength+64<=limits.workerBytes)).toBe(true)
  expect(Array.from(new Uint8Array(chunks[2]))[0]).toBe(data[chunks[0].byteLength+chunks[1].byteLength])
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
  const blobs:Uint8Array[]=[]
  await s.run('download',{format:'json'},buffer=>blobs.push(new Uint8Array(buffer)))
  return JSON.parse(new TextDecoder().decode(await new Blob(blobs as BlobPart[]).arrayBuffer())) as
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
  const parts:Uint8Array[]=[]
  await s.run('download',{format},buffer=>parts.push(new Uint8Array(buffer)))
  return new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer())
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
