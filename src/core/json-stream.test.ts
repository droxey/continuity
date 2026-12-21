import { expect, test } from 'vitest'
import { jsonArrayRecords, jsonLineRecords, jsonMemberArrayRecords } from './json-stream'
import { limits, type Limits } from '../domain/types'

const bytes = (text: string) => new TextEncoder().encode(text)
/** Emit `input` in chunks of `size` bytes, so tokens and UTF-8 sequences split across reads. */
function chunked(input: Uint8Array, size: number, onCancel?: () => void) {
  let at = 0
  return new ReadableStream<Uint8Array>({
    pull(c) { if (at >= input.length) c.close(); else { c.enqueue(input.slice(at, at + size)); at += size } },
    cancel() { onCancel?.() },
  })
}
const collect = async (stream: ReadableStream<Uint8Array>, caps: Limits = limits) => {
  const out: unknown[] = []
  for await (const r of jsonArrayRecords(stream, caps)) out.push(r.value)
  return out
}

test('splits array elements across every chunk boundary, including UTF-8, escapes and a BOM', async () => {
  const values = [{ a: 'café \u{1F600} "q" \\ ]}', b: [1, { c: null }] }, 'x,]', 12.5e3, true, null, []]
  const input = new Uint8Array([0xef, 0xbb, 0xbf, ...bytes(' [ ' + values.map(v => JSON.stringify(v)).join(' ,\n') + ' ] \n')])
  for (const size of [1, 2, 3, 7, 64]) expect(await collect(chunked(input, size))).toEqual(values)
  expect(await collect(chunked(bytes('[]'), 1))).toEqual([])
})

test('rejects truncated, trailing and non-array JSON', async () => {
  for (const text of ['', '[', '[{"a":1}', '[{"a":1},', '[1,]', '[,1]', '[1] 2', '[1][2]', '{"a":1}', '[{"a":1,"a":2}]', '[{"a":]']) {
    await expect(collect(chunked(bytes(text), 3)), text).rejects.toThrow()
  }
})

test('bounds one record and invalid UTF-8 without reading the rest', async () => {
  let cancelled = false
  const big = bytes(JSON.stringify([{ t: 'x'.repeat(5000) }, { t: 'y' }]))
  await expect(collect(chunked(big, 100, () => { cancelled = true }), { ...limits, recordBytes: 1000 })).rejects.toThrow(/record byte limit/)
  expect(cancelled).toBe(true)
  await expect(collect(chunked(new Uint8Array([0x5b, 0x22, 0xff, 0x22, 0x5d]), 1))).rejects.toThrow(/UTF-8/)
})

test('applies the value budget per record, not per file', async () => {
  const rows = Array.from({ length: 50 }, () => ({ a: [1, 2, 3, 4, 5] }))
  expect(await collect(chunked(bytes(JSON.stringify(rows)), 50), { ...limits, values: 10 })).toHaveLength(50)
  await expect(collect(chunked(bytes(JSON.stringify([{ a: Array(20).fill(1) }])), 50), { ...limits, values: 10 })).rejects.toThrow(/value limit/)
})

test('keeps a byte order mark inside a string and rejects one between tokens, like JSON.parse', async () => {
  const input = new Uint8Array([...bytes('["a'), 0xef, 0xbb, 0xbf, ...bytes('b", 1]')])
  expect(await collect(chunked(input, 2))).toEqual(['a\ufeffb', 1])
  const between = new Uint8Array([...bytes('[{"a":'), 0xef, 0xbb, 0xbf, ...bytes('1}]')])
  await expect(collect(chunked(between, 2))).rejects.toThrow()
  const outside = new Uint8Array([...bytes('[1,'), 0xef, 0xbb, 0xbf, ...bytes('2]')])
  await expect(collect(chunked(outside, 2))).rejects.toThrow()
})

const lines = async (stream: ReadableStream<Uint8Array>, caps: Limits = limits) => {
  const out: unknown[] = []
  for await (const r of jsonLineRecords(stream, caps)) out.push(r.value)
  return out
}
test('reads JSON Lines across chunk boundaries with CRLF, blank lines and a leading BOM', async () => {
  const values = [{ a: 'café \u{1F600}' }, [1, 2], 'x', null]
  const text = values.map(v => JSON.stringify(v)).join('\r\n') + '\n\n  \n'
  const input = new Uint8Array([0xef, 0xbb, 0xbf, ...bytes(text)])
  for (const size of [1, 2, 3, 7, 64]) expect(await lines(chunked(input, size))).toEqual(values)
  expect(await lines(chunked(bytes('{"last":true}'), 4))).toEqual([{ last: true }])
  expect(await lines(chunked(bytes(''), 4))).toEqual([])
})
test('rejects bad JSON Lines: a later BOM, invalid JSON, invalid UTF-8 and oversized lines', async () => {
  const laterBom = new Uint8Array([...bytes('1\n'), 0xef, 0xbb, 0xbf, ...bytes('2\n')])
  await expect(lines(chunked(laterBom, 3))).rejects.toThrow()
  await expect(lines(chunked(bytes('{"a":1}\n{"a":\n'), 3))).rejects.toThrow()
  await expect(lines(chunked(new Uint8Array([0x22, 0xff, 0x22, 0x0a]), 2))).rejects.toThrow(/UTF-8/)
  let cancelled = false
  const long = bytes(JSON.stringify('x'.repeat(100)) + '\n')
  await expect(lines(chunked(long, 8, () => { cancelled = true }), { ...limits, recordBytes: 50 })).rejects.toThrow(/record byte limit/)
  expect(cancelled).toBe(true)
})

const member = async (stream: ReadableStream<Uint8Array>, caps: Limits = limits) => {
  const out: unknown[] = []
  for await (const r of jsonMemberArrayRecords(stream, 'conversations', caps)) out.push(r.value)
  return out
}

test('streams the elements of one top-level member array and skips the other members', async () => {
  const conversations = [{ id: 'a', t: 'x "]}" \\ \u{1F600}' }, { id: 'b', r: [1, [2, { c: null }]] }]
  const doc = { projects: [{ name: 'p ]} "', n: -1.5e3, ok: true, none: null }], conversations, tasks: {}, media_posts: [] }
  const input = new Uint8Array([0xef, 0xbb, 0xbf, ...bytes(' ' + JSON.stringify(doc, null, 1) + '\n')])
  for (const size of [1, 2, 3, 7, 64]) expect(await member(chunked(input, size))).toEqual(conversations)
  expect(await member(chunked(bytes('{"conversations":[]}'), 1))).toEqual([])
  expect(await member(chunked(bytes('{"conversation\\u0073":[1]}'), 2))).toEqual([1])
})

test('reports each skipped member that holds content, at any chunk size', async () => {
  const doc = '{ "projects" : [ ] , "conversations":[], "media_posts":[{"a":[]}], "tasks":{ }, "meta":{"k":1}, "v":"x", "n":3 }'
  for (const size of [1, 2, 5, 64]) {
    const seen: string[] = []
    for await (const _ of jsonMemberArrayRecords(chunked(bytes(doc), size), 'conversations', limits, undefined, m => { seen.push(m) })) void _
    expect(seen).toEqual(['media_posts', 'meta'])
  }
})

test('rejects a missing, repeated or non-array member and malformed surrounding JSON', async () => {
  for (const text of ['', '[]', '{}', '{"projects":[]}', '{"conversations":{}}', '{"conversations":"x"}',
    '{"conversations":[],"conversations":[]}', '{"conversations":[]', '{"conversations":[]} x', '{"conversations":[],}',
    '{"a":[},"conversations":[]}', '{"a":nope,"conversations":[]}', '{"a" 1,"conversations":[]}', '{"conversations":[1,]}', '{conversations:[]}']) {
    await expect(member(chunked(bytes(text), 3)), text).rejects.toThrow()
  }
  await expect(member(chunked(new Uint8Array([...bytes('{"a":"'), 0xff, ...bytes('","conversations":[]}')]), 2))).rejects.toThrow(/UTF-8/)
})

test('bounds each member record, not the whole document', async () => {
  const rows = Array.from({ length: 40 }, (_, i) => ({ id: i, t: 'z'.repeat(100) }))
  const doc = bytes(JSON.stringify({ projects: [{ big: 'p'.repeat(5000) }], conversations: rows }))
  expect(await member(chunked(doc, 97), { ...limits, recordBytes: 200, values: 10 })).toHaveLength(40)
  await expect(member(chunked(bytes(JSON.stringify({ conversations: [{ t: 'x'.repeat(500) }] })), 50), { ...limits, recordBytes: 200 })).rejects.toThrow(/record byte limit/)
})
