import { expect, test, vi } from 'vitest'
import { strToU8,zipSync } from 'fflate'
import { readExport, streamExport } from './import'
import { limits } from '../domain/types'
import { record,jsonFile } from '../../tests/core/fixtures/records'
import { publishedExportRecord } from '../../tests/core/fixtures/published-export'
import { zip64 } from '../../tests/core/fixtures/zip64'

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

/** A File whose whole-content readers fail, so tests prove the importer only streams. */
class StreamOnlyFile extends File {
  override arrayBuffer():Promise<ArrayBuffer> { throw new Error('Whole file was read') }
  override text():Promise<string> { throw new Error('Whole file was read') }
}
test('streams JSON past the old 16 MiB, 1,000 conversation and 64 KiB part caps', async () => {
  const long = 'L'.repeat(200 * 1024)
  const rows = Array.from({ length: 1500 }, (_, i) => record(i ? `Message ${i} ${'x'.repeat(12000)}` : long, `c${i}`))
  const file = new StreamOnlyFile([JSON.stringify(rows)], 'conversations.json')
  expect(file.size).toBeGreaterThan(16 * 1024 ** 2)
  const progress = vi.fn()
  const result = await readExport([file], limits, progress)
  expect(result.records).toHaveLength(1500)
  expect(result.records[1499]).toMatchObject({ file: 'conversations.json', index: 1499 })
  expect((result.records[0].value as ReturnType<typeof record>).mapping.leaf.message.content.parts[0]).toBe(long)
  expect(progress).toHaveBeenLastCalledWith({ bytes: file.size, total: file.size })
})
test('reads Zip64 archives, including more than 65,535 entries', async () => {
  const payload = strToU8(JSON.stringify([record()]))
  const small = await readExport([new File([zip64({ 'export/conversations.json': payload, 'export/a.png': new Uint8Array(10) })], 'export.zip')])
  expect(small.records).toHaveLength(1)
  expect(small.files.map(f => f.name)).toEqual(['export/conversations.json', 'export/a.png'])
  const many: Record<string, Uint8Array> = { 'conversations.json': payload }
  for (let i = 0; i < 70000; i++) many[`files/${i}.png`] = new Uint8Array(1)
  const result = await readExport([new File([zip64(many)], 'export.zip')])
  expect(result.files).toHaveLength(70001)
  expect(result.records).toHaveLength(1)
}, 30000)
test('rejects a Zip64 entry whose size lies, and limits the directory', async () => {
  const payload = strToU8(JSON.stringify([record()]))
  const archive = zip64({ 'conversations.json': payload })
  const lied = new Uint8Array(archive)
  const view = new DataView(lied.buffer)
  const nameEnd = 30 + 'conversations.json'.length
  view.setBigUint64(nameEnd + 4, 3n, true) // local uncompressed size
  await expect(readExport([new File([lied], 'a.zip')])).rejects.toThrow(/ZIP/)
  await expect(readExport([new File([archive], 'a.zip')], { ...limits, directoryBytes: 10 })).rejects.toThrow(/limit/)
  await expect(readExport([new File([archive], 'a.zip')], { ...limits, entries: 0 })).rejects.toThrow(/limit/)
})
test('the dataset digest does not depend on the container or chunking', async () => {
  const json = strToU8(JSON.stringify([record(), record('Second.', 'b')]))
  const direct = await readExport([new File([json], 'conversations.json')])
  const zipped = await readExport([new File([new Uint8Array(zipSync({ 'conversations.json': json }, { level: 9 }))], 'e.zip')])
  expect(zipped.digest).toBe(direct.digest)
  const other = await readExport([new File([strToU8(JSON.stringify([record()]))], 'conversations.json')])
  expect(other.digest).not.toBe(direct.digest)
})
test('cancelling mid-stream stops reading', async () => {
  const controller = new AbortController()
  const rows = Array.from({ length: 50 }, (_, i) => record(`Row ${i}`, `r${i}`))
  const seen: number[] = []
  await expect(streamExport([jsonFile('conversations.json', rows)], { record: row => { seen.push(row.index); if (row.index === 2) controller.abort() } }, limits, undefined, controller.signal)).rejects.toThrow()
  expect(seen.length).toBeLessThan(50)
})
test('reads Zip64 archives from streaming writers that use 4-byte data descriptors', async () => {
  const payload = strToU8(JSON.stringify([record(), record('Second.', 'b')]))
  const result = await readExport([new File([zip64({ 'conversations.json': payload, 'a.png': new Uint8Array(5) }, { streamed: true })], 'export.zip')])
  expect(result.records).toHaveLength(2)
  expect(result.files.map(f => f.name)).toEqual(['conversations.json', 'a.png'])
})
test('treats several ZIPs as one export and rejects ZIPs mixed with JSON', async () => {
  const first = new File([new Uint8Array(zipSync({ 'conversations.json': strToU8(JSON.stringify([record()])) }))], 'part-1.zip')
  const second = new File([new Uint8Array(zipSync({ 'notes.txt': strToU8('hi') }))], 'part-2.zip')
  const result = await readExport([first, second])
  expect(result.files.map(f => f.name)).toEqual(['part-1.zip/conversations.json', 'part-2.zip/notes.txt'])
  expect(result.records).toHaveLength(1)
  await expect(readExport([first, second], { ...limits, entries: 1 })).rejects.toThrow(/limit/)
  await expect(readExport([first, jsonFile('conversations.json', [record()])])).rejects.toThrow(/not both/)
})

test('accepts shards across ZIPs but rejects multiple unsharded datasets', async () => {
  const zip = (name:string, path:string, id:string) => new File([new Uint8Array(zipSync({[path]:strToU8(JSON.stringify([record('text',id)]))}))],name)
  const first=zip('first.zip','export/conversations-0.json','a')
  const second=zip('second.zip','export/conversations-1.json','b')
  expect((await readExport([first,second])).records).toHaveLength(2)
  await expect(readExport([zip('a.zip','conversations.json','a'),zip('b.zip','conversations.json','b')])).rejects.toThrow(/one dataset/i)
})
test('accepts the deep metadata nesting found in real exports, still bounds beyond it', async () => {
  const nest = (levels: number): unknown => levels === 0 ? 'x' : { nested: nest(levels - 1) }
  const deep = {...record(), mapping: {root: {...record().mapping.root, message: null}, leaf: {...record().mapping.leaf, message: {...record().mapping.leaf.message, metadata: {refs: nest(40)}}}}}
  await expect(readExport([jsonFile('conversations.json', [deep])])).resolves.toBeDefined()
  const tooDeep = {...record(), mapping: {root: {...record().mapping.root, message: null}, leaf: {...record().mapping.leaf, message: {...record().mapping.leaf.message, metadata: {refs: nest(80)}}}}}
  await expect(readExport([jsonFile('conversations.json', [tooDeep])])).rejects.toThrow(/depth/i)
})

test('every provider applies the same limits to each conversation, not to the whole file', async () => {
  const caps = { ...limits, recordBytes: 8192, values: 200 }
  const turns = (n: number, size: number, at: number) => Array.from({ length: n }, (_, i) => ({ id: `m${at}-${i}`, text: 'y'.repeat(size) }))
  const grok = (n: number, size: number) => ({ projects: [], conversations: Array.from({ length: 40 }, (_, c) => ({ conversation: { id: `g${c}` }, responses: turns(n, size, c).map(t => ({ response: { _id: t.id, sender: 'human', message: t.text } })) })) })
  const chatgpt = (n: number, size: number) => Array.from({ length: 40 }, (_, c) => ({ id: `c${c}`, turns: turns(n, size, c) }))
  const sessions = (n: number, size: number) => Array.from({ length: 40 }, (_, c) => new File([turns(n, size, c).map(t => JSON.stringify(t)).join('\n')], `s${c}.jsonl`))
  const each = (n: number, size: number) => [[jsonFile('prod-grok-backend.json', grok(n, size))], [jsonFile('conversations.json', chatgpt(n, size))], sessions(n, size)]
  // 40 conversations of 3 turns: over both caps in total, under them in each conversation.
  for (const files of each(3, 60)) expect((await readExport(files, caps)).records).toHaveLength(40)
  // One conversation over a cap is refused the same way by every provider.
  for (const files of each(6, 1500)) await expect(readExport(files, caps)).rejects.toThrow(/record byte limit/)
  for (const files of each(70, 1)) await expect(readExport(files, caps)).rejects.toThrow(/value limit/)
})
