import {expect,test} from 'vitest'
import {extractItems} from './extract'
import {categories,type SourceText} from '../domain/types'
const source=(id:string,text:string,patch:Partial<SourceText>={}):SourceText=>({id,text,role:'user',branch:'active',conversation:'C1',node:id,part:0,parent:null,file:'File 1',time:null,...patch})
test('returns a source-backed candidate for every category without approving reuse',()=>{
  const texts=['Always include timestamps.','I prefer short replies.','Our project builds a reading app.','We decided to ship on Monday.','I need to review the pull request tomorrow.','First run the tests. Then generate a report.','SQLite stores the database in a single file.']
  const items=extractItems(texts.map((t,i)=>source(String(i),t)))
  for(const k of categories) expect(items.some(x=>x.category===k)).toBe(true)
  expect(items.every(i=>!i.approvedForReuse && !i.reviewed && i.sourceIds.length>0)).toBe(true)
  expect(items.find(i=>i.category==='tasks')!.text).toContain('tomorrow')
})
test('requires a user acceptance on the same branch to confirm an assistant decision',()=>{
  const suggestion=source('a','We should use the flat-file layout.',{role:'assistant',node:'left',branch:'alternative'})
  const wrong=source('b','Yes, use that.',{parent:'right'})
  const separate=extractItems([suggestion,wrong])
  expect(separate.find(i=>i.sourceIds.includes('a'))?.decisionStatus).toBe('unconfirmed')
  const accepted=extractItems([suggestion,{...wrong,parent:'left',branch:'alternative'}])
  expect(accepted.find(i=>i.sourceIds.includes('a'))).toMatchObject({decisionStatus:'accepted on branch',evidenceIds:['a','b']})
})
test('does not attribute alternate-branch or ambiguous sibling assent to a proposal',()=>{
  const proposal=source('a','We should use SQLite.',{role:'assistant',node:'n1'})
  const alternate=source('b','Yes.',{parent:'n1',branch:'alternative'})
  expect(extractItems([proposal,alternate]).find(i=>i.sourceIds.includes('a'))?.decisionStatus).toBe('unconfirmed')
  const first=source('c','Yes.',{parent:'n1'})
  const second=source('d','Agreed.',{parent:'n1'})
  for(const replies of [[first,second],[second,first]]) {
    expect(extractItems([proposal,...replies]).find(i=>i.sourceIds.includes('a'))?.decisionStatus).toBe('unconfirmed')
  }
})
test('deduplicates identical evidence and preserves contradictory statements separately',()=>{
  const x='I prefer dark mode.', y='I prefer light mode.'
  const items=extractItems([source('a',x),source('b',x),source('c',y)])
  expect(items).toHaveLength(2)
  expect(items[0].sourceIds).toEqual(['a','b'])
})
test('keeps unmatched text available for opt-in semantic review',async()=>{
  const {extractCandidates}=await import('./extract')
  const s=source('one','The blue lantern glows at dusk.')
  const result=extractCandidates([s])
  expect(result.items).toHaveLength(0)
  expect(result.unclassified[0]).toMatchObject({text:s.text,sourceIds:['one'],included:false})
})
test('requires unambiguous assent to a single unqualified proposal',()=>{
  const a=source('a','We should use SQLite.',{role:'assistant',node:'n1'})
  for(const [proposal,reply] of [[a.text,'Yes, do not use that.'],['We should use SQLite. We should use snapshots.','Agreed.'],['We should use SQLite or PostgreSQL.','Yes.']]){
    const b=source('b',reply,{parent:'n1'})
    expect(extractItems([{...a,text:proposal},b]).filter(i=>i.sourceIds.includes('a')).every(i=>i.decisionStatus!=='accepted on branch')).toBe(true)
  }
})
test('keeps distinct sentence categories and exact projected offsets',()=>{
  const text='I prefer tables. Always cite the source. First build. Then deploy.'
  const items=extractItems([source('x',text)])
  expect(items.map(i=>i.category)).toEqual(['preferences','instructions','workflows'])
  expect(items.map(i=>text.slice(i.spans![0].start,i.spans![0].end))).toEqual(items.map(i=>i.text))
})
test('classifies bounded chunks only from evidence in each chunk',async()=>{
  const {extractCandidates}=await import('./extract')
  const text='I prefer '+ 'x'.repeat(15991) + 'z'.repeat(100)
  const result=extractCandidates([source('long',text)])
  expect(result.items).toHaveLength(1)
  expect(result.items[0].category).toBe('preferences')
  expect(result.unclassified).toHaveLength(1)
  expect(result.unclassified[0]).toMatchObject({text:'z'.repeat(100),included:false})
  for(const entry of [...result.items,...result.unclassified]) {
    const span=entry.spans![0]
    expect(text.slice(span.start,span.end)).toBe(entry.text)
  }
})
test('keeps every classified item past 40,000 and lists a bounded number of unclassified passages',async()=>{
  const {extractCandidates}=await import('./extract')
  const sources=Array.from({length:40005},(_,i)=>source(String(i),`Item ${i} is stored.`))
  for(let i=0;i<5;i++) sources.push(source(`u${i}`,`Blue lantern ${i} at dusk.`))
  const result=extractCandidates(sources,2)
  expect(result.items).toHaveLength(40005)
  expect(result.unclassified.map(u=>u.id)).toEqual(['U1','U2'])
  expect(result.unclassifiedOmitted).toBe(3)
})
