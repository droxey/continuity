import { expect, test } from 'vitest'
import { jsonArrayRecords, jsonLineRecords } from './json-stream'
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
