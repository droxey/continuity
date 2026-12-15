import type { Limits } from '../domain/types'

/** One file in the selected input. `stream` yields the verified, decompressed bytes. */
export interface Entry { name: string; size: number; stream: () => ReadableStream<Uint8Array> }
const decoder = new TextDecoder('utf-8', { fatal: true })
const invalid = () => new Error('Invalid or unsupported ZIP container. Choose the extracted conversation JSON files.')
export function checkPath(path: string) {
  const segments = path.replace(/\/$/, '').split('/')
  if (!path || /[\\\u0000-\u001f]/u.test(path) || /^[A-Za-z]:/u.test(path) || segments.some(s => !s || s === '.' || s === '..')) {
    throw new Error('Unsupported archive path. Choose the extracted conversation JSON files.')
  }
}

const crcTable = Uint32Array.from({length:256}, (_,byte) => {
  for (let bit=0;bit<8;bit++) byte = (byte >>> 1) ^ ((byte & 1) ? 0xedb88320 : 0)
  return byte >>> 0
})
function crc32(crc: number, bytes: Uint8Array) {
  for (let i=0;i<bytes.length;i++) crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8)
  return crc
}

/** Inflate one entry as a stream. Reject output past the declared size, short output and CRC mismatches. */
function entryStream(input: Blob, size: number, method: number, crc: number): ReadableStream<Uint8Array> {
  const inflated: ReadableStream<Uint8Array> = method === 8 ? input.stream().pipeThrough(new DecompressionStream('deflate-raw')) : input.stream()
  let written = 0, running = 0xffffffff
  return inflated.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
    transform(chunk, out) {
      if (chunk.length > size-written) throw new Error('The ZIP entry exceeded its declared size or byte limit.')
      running = crc32(running, chunk)
      written += chunk.length
      out.enqueue(chunk)
    },
    flush() { if (written!==size || ((running ^ 0xffffffff) >>> 0)!==crc) throw invalid() },
  }))
}

const MAX32 = 0xffffffff
const u16 = (v:DataView,off:number) => v.getUint16(off,true)
const u32 = (v:DataView,off:number) => v.getUint32(off,true)
function u64(v:DataView,off:number) {
  const n = v.getBigUint64(off,true)
  if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw invalid()
  return Number(n)
}
/**
 * Zip64 extended information (0x0001). Only fields whose 32-bit value is saturated are present,
 * in order: uncompressed size, compressed size, local header offset (8 bytes each), disk start (4 bytes).
 */
function zip64Fields(extra: DataView, wanted: boolean[]) {
  for (let at=0; at+4<=extra.byteLength;) {
    const id=u16(extra,at), length=u16(extra,at+2)
    if (at+4+length>extra.byteLength) throw invalid()
    if (id===1) {
      const values:number[]=[]
      let pos=at+4
      for (const [k,need] of wanted.entries()) {
        const width=k===3?4:8
        if (!need) { values.push(-1); continue }
        if (pos+width>at+4+length) throw invalid()
        values.push(width===8?u64(extra,pos):u32(extra,pos)); pos+=width
      }
      return {present:true,values}
    }
    at+=4+length
  }
  if (wanted.some(Boolean)) throw invalid()
  return {present:false,values:wanted.map(()=>-1)}
}

/** Read the directory and small local headers by range. Payloads are only read when a caller streams them. */
export async function archiveEntries(file: Blob, cap: Limits):Promise<Entry[]> {
  const range = async (start:number,size:number) => {
    if (start<0 || size<0 || start+size>file.size) throw invalid()
    return new DataView(await file.slice(start,start+size).arrayBuffer())
  }
  const text = (v:DataView,offset:number,length:number) => {
    if (!length || length>1024) throw invalid()
    try { return decoder.decode(new Uint8Array(v.buffer,v.byteOffset+offset,length)) } catch { throw invalid() }
  }
  let endAt = file.size-22
  let trailer=await range(endAt,22)
  if (u32(trailer,0)!==0x06054b50 || u16(trailer,20)!==0) {
    const start=Math.max(0,file.size-65557), tail=await range(start,file.size-start)
    let pos=tail.byteLength-22
    while (pos>=0 && (u32(tail,pos)!==0x06054b50 || pos+22+u16(tail,pos+20)!==tail.byteLength)) pos--
    if (pos<0) throw invalid()
    trailer=new DataView(tail.buffer,pos,22)
    endAt=start+pos
  }
  let count=u16(trailer,10), directorySize=u32(trailer,12), central=u32(trailer,16), directoryEnd=endAt
  const locator = endAt>=20 ? await range(endAt-20,20) : undefined
  if (locator && u32(locator,0)===0x07064b50) {
    if (u32(locator,4)!==0 || u32(locator,16)!==1) throw invalid()
    const recordAt=u64(locator,8), record=await range(recordAt,56)
    if (u32(record,0)!==0x06064b50 || u64(record,4)<44 || recordAt+12+u64(record,4)!==endAt-20) throw invalid()
    if (u32(record,16) || u32(record,20) || u64(record,24)!==u64(record,32)) throw invalid()
    count=u64(record,32); directorySize=u64(record,40); central=u64(record,48); directoryEnd=recordAt
  } else if (u16(trailer,4) || u16(trailer,6) || u16(trailer,8)!==u16(trailer,10) || count===0xffff || central===MAX32 || directorySize===MAX32) {
    throw invalid()
  }
  if (central+directorySize!==directoryEnd) throw invalid()
  if (count>cap.entries) throw new Error('ZIP entry count exceeds the import limit.')
  if (directorySize>cap.directoryBytes) throw new Error('ZIP directory size exceeds the import limit.')
  const directory=await range(central,directorySize)
  const entries: Entry[] = []
  const ranges:[number,number][]=[]
  let at=0
  for (let i=0;i<count;i++) {
    if (at+46>directorySize) throw invalid()
    const h=new DataView(directory.buffer,at,46)
    if (u32(h,0)!==0x02014b50) throw invalid()
    if (h.getUint8(5)===3 && (u32(h,38)>>>28)===10) throw new Error('ZIP symbolic links are unsupported. Choose the JSON files.')
    const flags=u16(h,8),method=u16(h,10),crc=u32(h,16)
    const nameLength=u16(h,28),extraLength=u16(h,30)
    const next=at+46+nameLength+extraLength+u16(h,32)
    if (next>directorySize || (flags & ~(0x808|6)) || ![0,8].includes(method)) throw invalid()
    const name=text(directory,at+46,nameLength)
    checkPath(name)
    const raw=[u32(h,24),u32(h,20),u32(h,42)], disk=u16(h,34)
    const wide=zip64Fields(new DataView(directory.buffer,at+46+nameLength,extraLength),[...raw.map(n=>n===MAX32),disk===0xffff]).values
    const [size,compressed,local]=raw.map((n,k)=>n===MAX32?wide[k]:n)
    if ((disk===0xffff ? wide[3] : disk)!==0 || local+30>central) throw invalid()
    const l=await range(local,30)
    if (u32(l,0)!==0x04034b50 || u16(l,6)!==flags || u16(l,8)!==method) throw invalid()
    const localName=u16(l,26), localExtra=u16(l,28)
    const data=local+30+localName+localExtra
    if (data+compressed>central) throw invalid()
    const tail=await range(local+30,localName+localExtra)
    if (name!==text(tail,0,localName)) throw invalid()
    const localWide=[u32(l,22),u32(l,18)].map(n=>n===MAX32)
    const localZip64=zip64Fields(new DataView(tail.buffer,localName,localExtra),localWide)
    const localSizes=localZip64.values
    // APPNOTE 4.3.9.2: a data descriptor has 8-byte sizes only when the local header has a Zip64 extra.
    const zip64=localZip64.present
    if (!(flags&8)) {
      const declared=[localWide[0]?localSizes[0]:u32(l,22), localWide[1]?localSizes[1]:u32(l,18)]
      if (u32(l,14)!==crc || declared[0]!==size || declared[1]!==compressed) throw invalid()
    }
    if (method===0 && compressed!==size) throw invalid()
    let rangeEnd=data+compressed
    if (flags&8) {
      const width=zip64?8:4, length=4+2*width
      let d=await range(rangeEnd,Math.min(length+4,central-rangeEnd))
      if (d.byteLength>=4 && u32(d,0)===0x08074b50) {rangeEnd+=4; d=new DataView(d.buffer,4)}
      if (rangeEnd+length>central || d.byteLength<length) throw invalid()
      const sizes=zip64?[u64(d,4),u64(d,12)]:[u32(d,4),u32(d,8)]
      if (u32(d,0)!==crc || sizes[0]!==compressed || sizes[1]!==size) throw invalid()
      rangeEnd+=length
    }
    ranges.push([local,rangeEnd])
    entries.push({name,size,stream:()=>entryStream(file.slice(data,data+compressed),size,method,crc)})
    at=next
  }
  if (at!==directorySize) throw invalid()
  ranges.sort((a,b)=>a[0]-b[0])
  let boundary=0
  for (const [start,stop] of ranges) {
    if (start!==boundary) throw invalid()
    boundary=stop
  }
  if (boundary!==central) throw invalid()
  return entries
}
