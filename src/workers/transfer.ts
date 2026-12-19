import {limits} from '../domain/types'
const utf8=new TextEncoder()
export const packedBytes=(value:unknown)=>utf8.encode(JSON.stringify(value)).length
export const integer=(n:unknown)=>typeof n==='number' && Number.isSafeInteger(n) && n>=0 ? n : 0
export function page<T,U=T>(all:readonly T[], requested:unknown, transform:(item:T)=>U = (v=>v as unknown as U)) {
  const offset=Math.min(integer(requested),all.length), rows:U[]=[]
  let bytes=256
  for(let i=offset;i<all.length && rows.length<limits.pageSize;i++) {
    const row=transform(all[i]), next=packedBytes(row)+1
    if(bytes+next>limits.workerBytes-128) {
      if(!rows.length) throw new Error('This row is too large to display. Open a smaller text slice.')
      break
    }
    rows.push(row)
    bytes+=next
  }
  const next=offset+rows.length
  return {rows,total:all.length,nextOffset:next<all.length?next:null}
}
/** Split bytes into messages that each stay under the worker transfer limit. */
export function* transferChunks(data:Uint8Array) {
  const size=Math.max(1,limits.workerBytes-64)
  for(let start=0;start<data.length;start+=size) yield data.subarray(start,Math.min(start+size,data.length))
}
export function textSlice(text:string,offset:unknown) {
  const start=Math.min(integer(offset),text.length)
  let end=Math.min(start+16000,text.length)
  if(end<text.length && /[\uD800-\uDBFF]/u.test(text[end-1])) end--
  return {text:text.slice(start,end),charOffset:start,textLength:text.length,nextCharOffset:end<text.length?end:null}
}
