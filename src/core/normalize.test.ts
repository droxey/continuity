import { test,expect } from 'vitest'
import { readExport } from './import'
import { normalize } from './normalize'
import { limits } from '../domain/types'
import { record,jsonFile } from '../../tests/core/fixtures/records'
const input = async (rows:unknown[]) => readExport([jsonFile('conversations.json',rows)])
test('preserves roles, nullable times, branch evidence, safe labels, duplicate provenance', async () => {
  const x=record(), m={...x.mapping, alt:{...x.mapping.leaf,id:'alt',message:{...x.mapping.leaf.message,id:'alt'}}}
  m.root={...m.root,children:['leaf','alt']}
  const row={...x,mapping:m}
  const b=(await normalize(await input([row,row])))
  expect(b.report.blocked).toBe(false)
  expect(b.report.counts.duplicates).toBe(1)
  expect(b.sources.map(s=>s.branch).sort()).toEqual(['active','alternative'])
  expect(b.sources[0].time).toBeNull()
  expect(b.sources[0].conversation).not.toBe(x.conversation_id)
  expect(b.refs.get(b.sources[0].id)).toHaveLength(2)
})
test('blocks invalid, inconsistent, cyclic and disconnected graphs and colliding IDs',async()=>{
  const x=record()
  const cyclic={...x.mapping.leaf,parent:'leaf',children:['leaf']}
  for (const rows of [
    [{...x,id:'other'}],[{...x,mapping:{...x.mapping,leaf:cyclic}}],
    [{...x,mapping:{...x.mapping,leaf:{...x.mapping.leaf,parent:'missing'}}}],
    [{...x,current_node:'missing'}],[x,record('conflicting row')],[{...x,mapping:{...x.mapping,spare:{id:'spare',message:null,parent:null,children:[]}}}],
  ]) expect((await normalize(await input(rows))).report.blocked).toBe(true)
})
test('counts uninspected non-text data without extracting opaque fields',async()=>{
  const x=record()
  const row={...x,mapping:{...x.mapping,leaf:{...x.mapping.leaf,message:{...x.mapping.leaf.message,content:{content_type:'code',text:'opaque'}}}}}
  const b=(await normalize(await input([row])))
  expect(b.report.counts.opaque).toBe(1)
  expect(b.sources).toHaveLength(0)
})
test('enforces normalized graph and content limits',async()=>{
  const intake=await input([record()])
  for (const opts of [{nodes:1},{edges:1},{textUnits:1},{parts:0}]) await expect(normalize(intake,{...limits,...opts})).rejects.toThrow(/limit/i)
})
