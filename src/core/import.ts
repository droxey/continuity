import { limits, type FileEntry, type Issue, type Limits } from '../domain/types'
import { archiveEntries, checkPath, type Entry } from './archive'
import { jsonArrayRecords } from './json-stream'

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

/** List the files in one ZIP or in loose files. Provider-agnostic: nothing is read until an entry is streamed. */
export async function openEntries(files: readonly File[], caps:Limits = limits): Promise<Entry[]> {
  if (!files.length) throw new Error('Choose a ChatGPT ZIP or conversation JSON files.')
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

/** Stream a ChatGPT export into `sink` one conversation at a time. */
export async function streamExport(files: readonly File[], sink: RecordSink, caps:Limits = limits, progress?: (p:Progress)=>void, signal?:AbortSignal) {
  signal?.throwIfAborted()
  const entries=await openEntries(files,caps)
  const selected=entries.filter(e=>pattern.test(base(e.name)))
  if (!selected.length) throw new Error('No conversations.json or numeric conversation shards found.')
  const total=selected.reduce((n,e)=>n+e.size,0)
  if (total>caps.jsonBytes) throw new Error('Combined JSON byte limit exceeded.')
  const roots = new Set(selected.map(e=> e.name.slice(0,e.name.length-base(e.name).length)))
  const shards=selected.filter(e=>base(e.name)!=='conversations.json')
  if (roots.size!==1 || (shards.length!==0 && shards.length!==selected.length)) throw new Error('Choose one dataset. Select only its compatible extracted JSON files.')
  const numbers=shards.map(e=>Number(pattern.exec(base(e.name))![1]))
  if (numbers.some(n=>!Number.isSafeInteger(n)) || new Set(numbers).size!==numbers.length) throw new Error('Duplicate or unsupported shard numbers. Choose one dataset.')
  const issues:Issue[]=[{level:'warning',code:'supplied-only',detail:'Coverage is limited to the supplied files. The export may contain additional shards.'}]
  numbers.sort((a,b)=>a-b)
  if (numbers.some((n,i)=> i===0 ? n>0 : n!==numbers[i-1]+1)) issues.push({level:'warning',code:'shard-gap',detail:'A starting or intermediate shard number is missing. Add any available shards.'})
  if (selected.length<entries.length) issues.push({level:'warning',code:'excluded-files',detail:'Ancillary files are listed and excluded from text analysis.'})
  selected.sort((a,b)=>Number(pattern.exec(base(a.name))![1]??0)-Number(pattern.exec(base(b.name))![1]??0))
  const selectedNames=new Set(selected.map(e=>e.name))
  const inventory:FileEntry[]=entries.map(e=>({name:e.name,bytes:e.size,selected:selectedNames.has(e.name)}))
  const inventoryByName=new Map(inventory.map(f=>[f.name,f]))
  sink.inventory?.(inventory)
  const hashes:string[]=[]
  let bytes=0, conversations=0
  for (const entry of selected) {
    signal?.throwIfAborted()
    const blocks=new BlockDigest()
    const counted=entry.stream().pipeThrough(new TransformStream<Uint8Array,Uint8Array>({transform(chunk,out){
      bytes+=chunk.length
      blocks.add(chunk)
      out.enqueue(chunk)
    }}))
    let index=0
    for await (const {value} of jsonArrayRecords(counted,caps,signal)) {
      signal?.throwIfAborted()
      if (++conversations>caps.conversations) throw new Error('Conversation count limit exceeded.')
      await sink.record({value,file:entry.name,index:index++})
      progress?.({bytes,total})
    }
    inventoryByName.get(entry.name)!.records=index
    hashes.push(await blocks.finish())
    progress?.({bytes,total})
  }
  return {files:inventory,issues,digest:await digest(JSON.stringify(hashes))}
}

/** Collect every record. Use `streamExport` with a sink for large exports. */
export async function readExport(files: readonly File[], caps:Limits = limits, progress?: (p:Progress)=>void, signal?:AbortSignal): Promise<Intake> {
  const records:Row[]=[]
  const result=await streamExport(files,{record:row=>{records.push(row)}},caps,progress,signal)
  return {records,...result}
}
