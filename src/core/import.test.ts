import { expect, test, vi } from 'vitest'
import { strToU8,zipSync } from 'fflate'
import { readExport } from './import'
import { limits } from '../domain/types'
import { record,jsonFile } from '../../tests/core/fixtures/records'
import { publishedExportRecord } from '../../tests/core/fixtures/published-export'

test('reads a redacted published-export record from direct JSON and ZIP', async () => {
  const payload = [publishedExportRecord]
  const direct = await readExport([jsonFile('conversations.json', payload)])
  expect(direct.records).toEqual([{ value: publishedExportRecord, file: 'conversations.json', index: 0 }])
  expect(direct.records[0].value).toMatchObject({
    mapping: {
      root: { message: null, parent: null, children: ['user-node'] },
      'user-node': { message: { author: { role: 'user' }, content: { content_type: 'text', parts: ['Example user prompt.'] } } },
      'assistant-node': { message: { author: { role: 'assistant' }, metadata: { model_slug: 'gpt-4o' } }, children: [] },
    },
    current_node: 'assistant-node',
  })

  const archive = zipSync({
    'export/conversations.json': strToU8(JSON.stringify(payload)),
    'export/user.json': strToU8('{}'),
  })
  const zipped = await readExport([new File([new Uint8Array(archive)], 'export.zip')])
  expect(zipped.records).toEqual([{ value: publishedExportRecord, file: 'export/conversations.json', index: 0 }])
  expect(zipped.files).toEqual([
    expect.objectContaining({ name: 'export/conversations.json', selected: true, records: 1 }),
    expect.objectContaining({ name: 'export/user.json', selected: false }),
  ])
})

test('accepts numeric shard names for the same redacted record without asserting shard schema', async () => {
  const payload = JSON.stringify([publishedExportRecord])
  const direct = await readExport([new File([payload], 'conversations-000.json')])
  expect(direct.records).toEqual([{ value: publishedExportRecord, file: 'conversations-000.json', index: 0 }])

  const archive = zipSync({ 'export/conversations-001.json': strToU8(payload) })
  const zipped = await readExport([new File([new Uint8Array(archive)], 'shard.zip')])
  expect(zipped.records).toEqual([{ value: publishedExportRecord, file: 'export/conversations-001.json', index: 0 }])
  expect(zipped.issues.map(issue => issue.code)).toContain('shard-gap')
})

test('reads every numeric shard, inventories ancillary files, and reports scope gaps', async () => {
  const zip = zipSync({
    'export/conversations-000.json': strToU8(JSON.stringify([record()])),
    'export/conversations-002.json': strToU8(JSON.stringify([record('Another record.', 'b')])),
    'export/chat.html': strToU8('ignored'), 'export/user.json': strToU8('ignored'),
  })
  const result = await readExport([new File([new Uint8Array(zip)], 'export.zip')])
  expect(result.records).toHaveLength(2)
  expect(result.files.filter(f => f.selected)).toHaveLength(2)
  expect(result.issues.map(f => f.code)).toContain('shard-gap')
  expect(result.issues.map(f => f.code)).toContain('supplied-only')
})
test('rejects mixed roots, mixed layouts and duplicate shard numbers', async () => {
  for (const names of [['a/conversations.json','b/conversations.json'],['conversations.json','conversations-01.json'],['conversations-1.json','conversations-01.json']]) {
    const archive = zipSync(Object.fromEntries(names.map(n=>[n,strToU8('[]')])))
    await expect(readExport([new File([new Uint8Array(archive)], 'export.zip')])).rejects.toThrow(/dataset|duplicate/i)
  }
})
test('bounds structural complexity, string length, decoded bytes and input size', async () => {
  const f = jsonFile('conversations.json',[record()])
  for (const opts of [{depth:3},{values:10},{stringBytes:4},{jsonBytes:5},{inputBytes:5},{conversations:0}]) {
    await expect(readExport([f], {...limits,...opts})).rejects.toThrow(/limit/i)
  }
})
test('rejects ZIP deflate output beyond a false declared size and JSON byte cap', async () => {
  const payload = strToU8(JSON.stringify([{ text: 'x'.repeat(256) }]))
  const archive = zipSync({ 'conversations.json': payload }, { level: 6 })
  const cap = 64
  const file = (bytes: Uint8Array) => new File([new Uint8Array(bytes)], 'export.zip')

  const original = new DataView(archive.buffer, archive.byteOffset, archive.byteLength)
  const central = original.getUint32(archive.length - 22 + 16, true)
  expect(original.getUint32(0, true)).toBe(0x04034b50)
  expect(original.getUint32(central, true)).toBe(0x02014b50)
  expect(original.getUint16(8, true)).toBe(8)
  expect(payload.length).toBeGreaterThan(cap)
  expect(original.getUint32(22, true)).toBe(payload.length)
  expect(original.getUint32(central + 24, true)).toBe(payload.length)

  const atLimit = await readExport([file(archive)], { ...limits, jsonBytes: payload.length })
  expect(atLimit.records).toHaveLength(1)
  await expect(readExport([file(archive)], { ...limits, jsonBytes: payload.length - 1 }))
    .rejects.toThrow(/limit/i)

  const lied = new Uint8Array(archive)
  const headers = new DataView(lied.buffer, lied.byteOffset, lied.byteLength)
  headers.setUint32(22, 2, true)
  headers.setUint32(central + 24, 2, true)
  const progress = vi.fn()
  await expect(readExport([file(lied)], { ...limits, jsonBytes: cap }, progress))
    .rejects.toThrow(/declared size|byte limit/i)
  expect(progress).not.toHaveBeenCalled()
})

test('rejects invalid providers of bytes and ambiguous object keys', async () => {
  for (const text of ['[{"a":1,"a":2}]', '{}','[{"x":]', '', '[1,]']) {
    await expect(readExport([new File([text],'conversations.json')])).rejects.toThrow()
  }
  await expect(readExport([new File(['garbage'],'bad.zip')])).rejects.toThrow()
  const zip = zipSync({'../conversations.json':strToU8('[]')})
  await expect(readExport([new File([new Uint8Array(zip)],'bad.zip')])).rejects.toThrow(/path/)
})
test('cancelled import releases work before decoding', async () => {
  const c = new AbortController(); c.abort()
  await expect(readExport([jsonFile('conversations.json',[])], limits, undefined,c.signal)).rejects.toThrow()
})
test('reads only ZIP directory, local metadata, and selected payload slices',async()=>{
  const archive=zipSync({'conversations.json':strToU8('[]'),'large.dat':new Uint8Array(1000000)},{level:0})
  const ranges:[number,number][]=[]
  class SelectiveFile extends File {
    override arrayBuffer():Promise<ArrayBuffer> { throw new Error('Whole ZIP was read') }
    override slice(start=0,end=this.size,type?:string) { ranges.push([start,end]);return super.slice(start,end,type) }
  }
  const result=await readExport([new SelectiveFile([new Uint8Array(archive)],'select.zip')])
  expect(result.files).toHaveLength(2)
  expect(Math.max(...ranges.map(([a,b])=>b-a))).toBeLessThan(10000)
})
test('rejects Unicode-equivalent duplicate names and ZIP symbolic links',async()=>{
  const names=zipSync({'conversations.json':strToU8('[]'),'caf\u00e9.txt':new Uint8Array(),'cafe\u0301.txt':new Uint8Array()})
  await expect(readExport([new File([new Uint8Array(names)],'a.zip')])).rejects.toThrow(/duplicate/i)
  const symlink=zipSync({'conversations.json':[strToU8('[]'),{os:3,attrs:0xa1ff0000}]})
  await expect(readExport([new File([new Uint8Array(symlink)],'a.zip')])).rejects.toThrow(/symbolic/i)
})
