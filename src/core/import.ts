import { limits, type FileEntry, type Issue, type Limits } from '../domain/types'
import { archiveEntries, checkPath, type Entry } from './archive'
import { parseBounded } from './preflight'

export interface Intake {
  records: { value: unknown; file: string; index: number }[]
  issues: Issue[]
  files: FileEntry[]
  digest: string
}
const enc = new TextEncoder()
export async function digest(input: string | Uint8Array<ArrayBuffer>) {
  const value = await crypto.subtle.digest('SHA-256', typeof input === 'string' ? enc.encode(input) : input)
  return Array.from(new Uint8Array(value), b => b.toString(16).padStart(2,'0')).join('')
}
const pattern = /^conversations(?:-(\d+))?\.json$/
const base = (path:string) => path.split('/').at(-1) ?? ''

export async function readExport(files: readonly File[], caps:Limits = limits, progress?: (n:number)=>void, signal?:AbortSignal): Promise<Intake> {
  signal?.throwIfAborted()
  if (!files.length) throw new Error('Choose a ChatGPT ZIP or conversation JSON files.')
  if (files.length>caps.entries || files.reduce((n,f)=>n+f.size,0)>caps.inputBytes) throw new Error('Selected input exceeds the compact size or entry limit.')
  let entries: Entry[]
  if (files.some(f=>/\.zip$/i.test(f.name))) {
    if (files.length!==1) throw new Error('Choose one ZIP dataset, or choose extracted JSON shards together.')
    entries=await archiveEntries(files[0],caps)
  } else {
    entries=files.map(f=>{
      const name=f.webkitRelativePath || f.name
      checkPath(name)
      return { name, size:f.size, read:async(cap:number)=>{
        if (f.size>cap) throw new Error('JSON byte limit exceeded.')
        return new Uint8Array(await f.arrayBuffer())
      }}
    })
  }
  const names=new Set(entries.map(e=>e.name.normalize('NFC')))
  if (names.size!==entries.length) throw new Error('Duplicate paths. Choose an unambiguous dataset.')
  const selected=entries.filter(e=>pattern.test(base(e.name)))
  if (!selected.length) throw new Error('No conversations.json or numeric conversation shards found.')
  if (selected.reduce((n,e)=>n+e.size,0)>caps.jsonBytes) throw new Error('Combined JSON byte limit exceeded.')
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
  const budget={values:0}, records:Intake['records']=[], hashes:string[]=[]
  let bytesRead=0
  for (const entry of selected) {
    signal?.throwIfAborted()
    const bytes=await entry.read(caps.jsonBytes-bytesRead)
    bytesRead+=bytes.length
    let text:string
    try { text=new TextDecoder('utf-8',{fatal:true}).decode(bytes) } catch { throw new Error('Conversation JSON contains invalid UTF-8.') }
    const data=parseBounded(text,caps,budget)
    if (!Array.isArray(data)) throw new Error('Expected a conversation array. This JSON format is unsupported.')
    if (records.length+data.length>caps.conversations) throw new Error('Conversation count limit exceeded.')
    data.forEach((value,index)=>records.push({value,file:entry.name,index}))
    inventoryByName.get(entry.name)!.records=data.length
    hashes.push(await digest(bytes))
    progress?.(hashes.length)
  }
  return {records,files:inventory,issues,digest:await digest(JSON.stringify(hashes))}
}
