import {test,expect} from 'vitest'
import {AnalysisSession,transferChunks,page} from './session'
import {record,jsonFile} from '../../tests/core/fixtures/records'
import {limits} from '../domain/types'
const input=(text:string) => ({files:[jsonFile('conversations.json',[record(text)])]})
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
