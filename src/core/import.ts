import { limits, type FileEntry, type Issue, type Limits } from '../domain/types'
import { archiveEntries, checkPath, type Entry } from './archive'
import { jsonArrayRecords } from './json-stream'
import { parseBounded } from './preflight'

export interface Row { value: unknown; file: string; index: number }
export interface Intake {
  records: Row[]
  issues: Issue[]
  files: FileEntry[]
  digest: string
}
/** Receives the file inventory first, then each conversation record in order. */
export interface RecordSink {
  inventory?: (files: readonly FileEntry[]) => void
  record: (row: Row) => void | Promise<void>
}
export interface Progress { bytes: number; total: number }
const enc = new TextEncoder()
export async function digest(input: string | Uint8Array<ArrayBuffer>) {
  const value = await crypto.subtle.digest('SHA-256', typeof input === 'string' ? enc.encode(input) : input)
  return Array.from(new Uint8Array(value), b => b.toString(16).padStart(2,'0')).join('')
}
const pattern = /^conversations(?:-(\d+))?\.json$/
const base = (path:string) => path.split('/').at(-1) ?? ''
/** Container layouts, in priority order. ChatGPT and Claude share `conversations.json`, so records decide the provider later. */
type Family = 'conversations' | 'grok' | 'jsonl'
const families:readonly Family[] = ['conversations','grok','jsonl']
function familyOf(path:string):Family|null {
  const name=base(path)
  if (pattern.test(name)) return 'conversations'
  if (name==='prod-grok-backend.json') return 'grok'
  // Claude Code and Codex both keep a prompt index named history.jsonl. It holds no replies.
  if (/\.jsonl$/i.test(name) && name!=='history.jsonl') return 'jsonl'
  return null
}

/** List the files in one ZIP or in loose files. Provider-agnostic: nothing is read until an entry is streamed. */
export async function openEntries(files: readonly File[], caps:Limits = limits): Promise<Entry[]> {
  if (!files.length) throw new Error('Choose an export ZIP, conversation JSON files or session JSONL files.')
  if (files.length>caps.entries || files.reduce((n,f)=>n+f.size,0)>caps.inputBytes) throw new Error('Selected input exceeds the size or entry limit.')
  let entries: Entry[]
  const zips=files.filter(f=>/\.zip$/i.test(f.name))
  if (zips.length) {
    if (zips.length!==files.length) throw new Error('Choose ZIP archives or extracted JSON files, not both.')
    if (zips.length===1) entries=await archiveEntries(files[0],caps)
    else {
      // Several ZIPs form one export, such as a split download. Prefix each entry with its archive name.
      entries=[]
      for (const zip of zips) {
        checkPath(zip.name)
        for (const e of await archiveEntries(zip,caps)) entries.push({...e,name:`${zip.name}/${e.name}`})
        if (entries.length>caps.entries) throw new Error('ZIP entry count exceeds the import limit.')
      }
    }
  } else {
    entries=files.map(f=>{
      const name=f.webkitRelativePath || f.name
      checkPath(name)
      return { name, size:f.size, stream:()=>f.stream() as ReadableStream<Uint8Array> }
    })
  }
  const names=new Set(entries.map(e=>e.name.normalize('NFC')))
  if (names.size!==entries.length) throw new Error('Duplicate paths. Choose an unambiguous dataset.')
  return entries
}

/** Digest fixed-size blocks so the result does not depend on how a stream chunks its bytes. */
class BlockDigest {
  private static size = 8 * 1024 ** 2
  private block = new Uint8Array(BlockDigest.size)
  private used = 0
  private parts: Promise<string>[] = []
  add(chunk: Uint8Array) {
    for (let at=0; at<chunk.length;) {
      const n=Math.min(chunk.length-at, BlockDigest.size-this.used)
      this.block.set(chunk.subarray(at,at+n),this.used)
      this.used+=n; at+=n
      if (this.used===BlockDigest.size) this.flush()
    }
  }
  private flush() {
    this.parts.push(digest(this.block.slice(0,this.used)))
    this.used=0
  }
  async finish() { this.flush(); return digest((await Promise.all(this.parts)).join(',')) }
}

/** Stream conversation records into a sink. */
export async function streamExport(files: readonly File[], sink: RecordSink, caps:Limits = limits, progress?: (p:Progress)=>void, signal?:AbortSignal, onEntry?: (completed:number)=>void) {
  signal?.throwIfAborted()
  const entries=await openEntries(files,caps)
  const family=families.find(f=>entries.some(e=>familyOf(e.name)===f))
  if (!family) throw new Error('No supported conversation files found. Choose a ChatGPT, Claude, Grok, Claude Code or Codex export.')
  const selected=entries.filter(e=>familyOf(e.name)===family)
  const total=selected.reduce((n,e)=>n+e.size,0)
  if (total>caps.jsonBytes) throw new Error('Combined JSON byte limit exceeded.')
  const multiZip=files.length>1 && files.every(f=>/\.zip$/i.test(f.name))
  const roots = new Set(selected.map(e=> {
    const name=multiZip ? e.name.slice(e.name.indexOf('/')+1) : e.name
    return name.slice(0,name.length-base(name).length)
  }))
  const shards=family==='conversations' ? selected.filter(e=>base(e.name)!=='conversations.json') : []
  // Session logs live in one folder per project or day, so only JSON datasets need a single root.
  if ((family!=='jsonl' && roots.size!==1) || (family==='grok' && selected.length!==1) || (family==='conversations' && !shards.length && selected.length!==1) || (shards.length!==0 && shards.length!==selected.length)) throw new Error('Choose one dataset. Select only its compatible extracted JSON files.')
  const numbers=shards.map(e=>Number(pattern.exec(base(e.name))![1]))
  if (numbers.some(n=>!Number.isSafeInteger(n)) || new Set(numbers).size!==numbers.length) throw new Error('Duplicate or unsupported shard numbers. Choose one dataset.')
  const issues:Issue[]=[{level:'warning',code:'supplied-only',detail:'Coverage is limited to the supplied files. The export may contain more files.'}]
  numbers.sort((a,b)=>a-b)
  if (numbers.some((n,i)=> i===0 ? n>0 : n!==numbers[i-1]+1)) issues.push({level:'warning',code:'shard-gap',detail:'A starting or intermediate shard number is missing. Add any available shards.'})
  if (selected.length<entries.length) issues.push({level:'warning',code:'excluded-files',detail:'Ancillary files are listed and excluded from text analysis.'})
  if (family==='conversations') selected.sort((a,b)=>Number(pattern.exec(base(a.name))![1]??0)-Number(pattern.exec(base(b.name))![1]??0))
  else selected.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)
  const selectedNames=new Set(selected.map(e=>e.name))
  const inventory:FileEntry[]=entries.map(e=>({name:e.name,bytes:e.size,selected:selectedNames.has(e.name)}))
  const inventoryByName=new Map(inventory.map(f=>[f.name,f]))
  sink.inventory?.(inventory)
  const hashes:string[]=[], skipped={lines:0}, budget={values:0}
  let bytes=0, conversations=0, completed=0
  for (const entry of selected) {
    signal?.throwIfAborted()
    const blocks=new BlockDigest()
    const counted=entry.stream().pipeThrough(new TransformStream<Uint8Array,Uint8Array>({transform(chunk,out){
      bytes+=chunk.length
      if (bytes>caps.jsonBytes) throw new Error('Combined JSON byte limit exceeded.')
      blocks.add(chunk)
      out.enqueue(chunk)
    }}))
    let index=0
    const records=family==='conversations' ? jsonArrayRecords(counted,caps,signal) : otherRecords(family,counted,caps,skipped,budget,signal)
    for await (const {value} of records) {
      signal?.throwIfAborted()
      if (++conversations>caps.conversations) throw new Error('Conversation count limit exceeded.')
      await sink.record({value,file:entry.name,index:index++})
      progress?.({bytes,total})
    }
    inventoryByName.get(entry.name)!.records=index
    hashes.push(await blocks.finish())
    progress?.({bytes,total})
    onEntry?.(++completed)
  }
  if (skipped.lines) issues.push({level:'warning',code:'unreadable-lines',detail:`${skipped.lines} lines were too large, nested too deeply or cut off and were excluded from inspection.`})
  return {files:inventory,issues,digest:await digest(JSON.stringify(hashes))}
}

/** Collect every record. Use `streamExport` with a sink for large exports. */
export async function readExport(files: readonly File[], caps:Limits = limits, progress?: (p:Progress)=>void, signal?:AbortSignal): Promise<Intake> {
  const records:Row[]=[]
  const result=await streamExport(files,{record:row=>{records.push(row)}},caps,progress,signal)
  return {records,...result}
}

/** Grok wraps conversations in an object; a JSONL session is one logical record. */
async function* otherRecords(family:'grok'|'jsonl',stream:ReadableStream<Uint8Array>,caps:Limits,skipped:{lines:number},budget:{values:number},signal?:AbortSignal):AsyncGenerator<{value:unknown}> {
  const reader=stream.getReader()
  const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:family==='jsonl'})
  const validator=family==='jsonl' ? new TextDecoder('utf-8',{fatal:true}) : undefined
  const chunks:Uint8Array[]=[]
  const lines:unknown[]=[]
  let length=0, retained=0, oversized=false, first=true
  const add=(part:Uint8Array) => {
    length+=part.length
    if (length>caps.recordBytes) { oversized=true; chunks.length=0; return }
    if (!oversized) chunks.push(part)
  }
  const readText=() => {
    const bytes=new Uint8Array(length)
    let offset=0
    for (const chunk of chunks) { bytes.set(chunk,offset); offset+=chunk.length }
    return decoder.decode(bytes)
  }
  const consumeLine=() => {
    if (oversized) skipped.lines++
    else {
      let text=readText()
      if (first && text.startsWith('\uFEFF')) text=text.slice(1)
      try {
        if (!/^[ \r\t]*$/u.test(text)) {
          const value=parseBounded(text,caps,budget)
          retained+=length
          if (retained>caps.recordBytes) throw new Error('Session record byte limit exceeded.')
          lines.push(value)
        }
      } catch(error) {
        if (!/String byte limit|nesting depth|Invalid JSON|Duplicate JSON/i.test((error as Error).message)) throw error
        skipped.lines++
      }
    }
    first=false
    chunks.length=0; length=0; oversized=false
  }
  try {
    while (true) {
      signal?.throwIfAborted()
      const {value,done}=await reader.read()
      if (done) break
      if (validator) {
        try { validator.decode(value,{stream:true}) } catch { throw new Error('JSON Lines file contains invalid UTF-8.') }
      }
      if (family==='grok') {
        add(value)
        if (oversized) throw new Error('Grok file exceeds the record byte limit.')
      } else {
        let start=0
        for (let i=0;i<value.length;i++) if (value[i]===10) { add(value.subarray(start,i)); consumeLine(); start=i+1 }
        add(value.subarray(start))
      }
    }
    if (family==='jsonl') {
      try { validator!.decode() } catch { throw new Error('JSON Lines file contains invalid UTF-8.') }
      if (length || oversized) consumeLine()
      if (lines.length) yield {value:lines}
    } else {
      let text:string
      try { text=readText() } catch { throw new Error('Conversation JSON contains invalid UTF-8.') }
      const data=parseBounded(text,caps,budget)
      if (data===null || typeof data!=='object' || !Array.isArray((data as {conversations?:unknown}).conversations)) throw new Error('Expected a Grok export with a conversations array.')
      for (const value of (data as {conversations:unknown[]}).conversations) yield {value}
    }
  } finally { await reader.cancel().catch(()=>{}) }
}
