import type { Limits } from '../domain/types'
import { parseBounded } from './preflight'

export interface JsonRecord { value: unknown; bytes: number }
const syntax = () => new Error('Invalid JSON. Choose an unmodified ChatGPT conversation export.')
const notArray = () => new Error('Expected a conversation array. This JSON format is unsupported.')
const bom = [0xef, 0xbb, 0xbf]
const space = (b: number) => b===0x20 || b===0x0a || b===0x0d || b===0x09

/**
 * Split a top-level JSON array into its elements without holding the whole document.
 * Each element is then fully validated by `parseBounded`, so this scanner only tracks
 * strings and nesting to find element boundaries. Peak memory is one element.
 */
export async function* jsonArrayRecords(stream: ReadableStream<Uint8Array>, caps: Limits, signal?: AbortSignal): AsyncGenerator<JsonRecord> {
  const reader = stream.getReader()
  // ignoreBOM keeps a byte order mark inside an element as text, so JSON.parse rejects it.
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  // before: expect '['. first: '[' read, expect element or ']'. value: inside an element.
  // after: expect ',' or ']'. comma: expect element. done: only whitespace may follow.
  let state: 'bom'|'before'|'first'|'value'|'after'|'comma'|'done' = 'bom'
  let depth = 0, inString = false, escaped = false, scalar = false, bomAt = 0
  let pieces: Uint8Array[] = [], pieceBytes = 0
  const take = (chunk: Uint8Array, start: number, end: number) => {
    pieceBytes += end-start
    if (pieceBytes > caps.recordBytes) throw new Error('A single conversation exceeds the record byte limit.')
    pieces.push(chunk.subarray(start,end))
  }
  const finish = (): JsonRecord => {
    const bytes = pieceBytes
    let text = ''
    try {
      for (const p of pieces) text += decoder.decode(p, { stream: true })
      text += decoder.decode()
    } catch { throw new Error('Conversation JSON contains invalid UTF-8.') }
    pieces = []; pieceBytes = 0
    return { value: parseBounded(text, caps, { values: 0 }), bytes }
  }
  try {
    while (true) {
      signal?.throwIfAborted()
      const { value: chunk, done } = await reader.read()
      if (done) break
      const ready: JsonRecord[] = []
      // An element that began in an earlier chunk continues from this chunk's first byte.
      let start = state==='value' ? 0 : -1
      for (let i=0; i<chunk.length; i++) {
        const b = chunk[i]
        if (state==='bom') {
          // A UTF-8 byte order mark is accepted only at the start, as TextDecoder does.
          if (b===bom[bomAt]) { if (++bomAt===3) state='before'; continue }
          if (bomAt) throw syntax()
          state='before'
        }
        if (state==='value') {
          if (inString) {
            if (escaped) escaped = false
            else if (b===0x5c) escaped = true
            else if (b===0x22) { inString = false; if (depth===0) { take(chunk,start,i+1); start=-1; ready.push(finish()); state='after' } }
            continue
          }
          if (scalar) {
            if (space(b) || b===0x2c || b===0x5d) { take(chunk,start,i); start=-1; ready.push(finish()); state='after'; scalar=false; i--; }
            continue
          }
          if (b===0x22) inString = true
          else if (b===0x7b || b===0x5b) { if (++depth>caps.depth+1) throw new Error('JSON nesting depth limit exceeded.') }
          else if (b===0x7d || b===0x5d) { if (--depth===0) { take(chunk,start,i+1); start=-1; ready.push(finish()); state='after' } }
          continue
        }
        if (space(b)) continue
        if (state==='before') { if (b!==0x5b) throw notArray(); state='first'; continue }
        if (state==='done') throw syntax()
        if (state==='after') {
          if (b===0x2c) state='comma'
          else if (b===0x5d) state='done'
          else throw syntax()
          continue
        }
        if (state==='first' && b===0x5d) { state='done'; continue }
        // An element starts here.
        state='value'; start=i; depth=0
        if (b===0x22) inString=true
        else if (b===0x7b || b===0x5b) depth=1
        else if (b===0x7d || b===0x5d || b===0x2c) throw syntax()
        else scalar=true
      }
      if (start>=0) take(chunk,start,chunk.length)
      for (const record of ready) yield record
    }
    if (state==='value' && scalar) { yield finish(); state='after' }
    if (state==='bom' || state==='before') throw syntax()
    if (state!=='done') throw syntax()
  } finally {
    // Stop reading and inflating as soon as the consumer stops, fails or cancels.
    await reader.cancel().catch(()=>{})
  }
}

/**
 * Read JSON Lines: one bounded JSON value per line. Blank lines are skipped.
 * For session logs such as Claude Code or Codex CLI `.jsonl` files.
 */
export async function* jsonLineRecords(stream: ReadableStream<Uint8Array>, caps: Limits, signal?: AbortSignal): AsyncGenerator<JsonRecord> {
  const reader = stream.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  let pieces: Uint8Array[] = [], pieceBytes = 0, first = true
  const line = (): JsonRecord | undefined => {
    let text = ''
    try {
      for (const p of pieces) text += decoder.decode(p, { stream: true })
      text += decoder.decode()
    } catch { throw new Error('JSON Lines file contains invalid UTF-8.') }
    const bytes = pieceBytes
    pieces = []; pieceBytes = 0
    // A byte order mark is accepted only at the start of the file.
    if (first && text.charCodeAt(0)===0xfeff) text = text.slice(1)
    first = false
    if (!text.trim()) return undefined
    return { value: parseBounded(text.replace(/\r$/u,''), caps, { values: 0 }), bytes }
  }
  const take = (chunk: Uint8Array, start: number, end: number) => {
    pieceBytes += end-start
    if (pieceBytes > caps.recordBytes) throw new Error('A single line exceeds the record byte limit.')
    pieces.push(chunk.subarray(start,end))
  }
  try {
    while (true) {
      signal?.throwIfAborted()
      const { value: chunk, done } = await reader.read()
      if (done) break
      const ready: JsonRecord[] = []
      let start = 0
      for (let i=chunk.indexOf(0x0a); i>=0; i=chunk.indexOf(0x0a,start)) {
        take(chunk,start,i)
        const record = line()
        if (record) ready.push(record)
        start = i+1
      }
      if (start<chunk.length) take(chunk,start,chunk.length)
      for (const record of ready) yield record
    }
    const record = line()
    if (record) yield record
  } finally {
    await reader.cancel().catch(()=>{})
  }
}
