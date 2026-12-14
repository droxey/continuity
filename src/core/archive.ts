import type { Limits } from '../domain/types'

export interface Entry { name: string; size: number; read: (cap: number) => Promise<Uint8Array<ArrayBuffer>> }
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
function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff
  for (const b of bytes) crc = crcTable[(crc ^ b) & 255] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

async function inflate(input: Blob, size: number, method: number, cap: number, crc: number) {
  if (size > cap) throw new Error('The JSON byte limit was exceeded.')
  const stream = method === 8 ? input.stream().pipeThrough(new DecompressionStream('deflate-raw')) : input.stream()
  const reader = stream.getReader()
  const result = new Uint8Array(size)
  let written = 0
  try {
    while (true) {
      const {value, done} = await reader.read()
      if (done) break
      if (value.length > size-written) {
        await reader.cancel()
        throw new Error('The ZIP entry exceeded its declared size or byte limit.')
      }
      result.set(value,written)
      written+=value.length
    }
  } finally { reader.releaseLock() }
  if (written!==size || crc32(result)!==crc) throw invalid()
  return result
}

/** Read small headers by range. Defer reading each payload until the caller selects it. */
export async function archiveEntries(file: Blob, cap: Limits):Promise<Entry[]> {
  const range = async (start:number,size:number) => {
    if (start<0 || size<0 || start+size>file.size) throw invalid()
    return new DataView(await file.slice(start,start+size).arrayBuffer())
  }
  const u16 = (v:DataView,off:number) => v.getUint16(off,true)
  const u32 = (v:DataView,off:number) => v.getUint32(off,true)
  const nameAt = async (offset:number,length:number) => {
    if (!length || length>1024) throw invalid()
    try { return decoder.decode((await range(offset,length)).buffer) } catch { throw invalid() }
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
  if (u16(trailer,4) || u16(trailer,6) || u16(trailer,8)!==u16(trailer,10)) throw invalid()
  const count=u16(trailer,10), central=u32(trailer,16)
  if (central+u32(trailer,12)!==endAt) throw invalid()
  if (count>cap.entries) throw new Error('ZIP entry count exceeds the compact limit.')
  const entries: Entry[] = []
  const ranges:[number,number][]=[]
  let at=central
  for (let i=0;i<count;i++) {
    if (at+46>endAt) throw invalid()
    const h=await range(at,46)
    if (u32(h,0)!==0x02014b50 || u16(h,34)!==0) throw invalid()
    if (h.getUint8(5)===3 && (u32(h,38)>>>28)===10) throw new Error('ZIP symbolic links are unsupported. Choose the JSON files.')
    const flags=u16(h,8),method=u16(h,10),crc=u32(h,16),compressed=u32(h,20),size=u32(h,24)
    const nameLength=u16(h,28),local=u32(h,42)
    const next=at+46+nameLength+u16(h,30)+u16(h,32)
    if (next>endAt || (flags & ~(0x808|6)) || ![0,8].includes(method) || local+30>central) throw invalid()
    const name=await nameAt(at+46,nameLength)
    checkPath(name)
    const l=await range(local,30)
    if (u32(l,0)!==0x04034b50 || u16(l,6)!==flags || u16(l,8)!==method) throw invalid()
    const data=local+30+u16(l,26)+u16(l,28)
    if (data+compressed>central || name!==await nameAt(local+30,u16(l,26))) throw invalid()
    if (!(flags&8) && (u32(l,14)!==crc || u32(l,18)!==compressed || u32(l,22)!==size)) throw invalid()
    if (method===0 && compressed!==size) throw invalid()
    let rangeEnd=data+compressed
    if (flags&8) {
      let d=await range(rangeEnd,12)
      if (u32(d,0)===0x08074b50) {rangeEnd+=4; d=await range(rangeEnd,12)}
      if (rangeEnd+12>central || u32(d,0)!==crc || u32(d,4)!==compressed || u32(d,8)!==size) throw invalid()
      rangeEnd+=12
    }
    ranges.push([local,rangeEnd])
    entries.push({name,size,read:limit=>inflate(file.slice(data,data+compressed),size,method,limit,crc)})
    at=next
  }
  if (at!==endAt) throw invalid()
  ranges.sort((a,b)=>a[0]-b[0])
  let boundary=0
  for (const [start,stop] of ranges) {
    if (start!==boundary) throw invalid()
    boundary=stop
  }
  if (boundary!==central) throw invalid()
  return entries
}
