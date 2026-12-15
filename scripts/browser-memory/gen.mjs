// Synthetic ChatGPT export for memory tests: conversations.json of a target size. Deterministic.
// usage: node gen.mjs <out.json> [bytes]
import fs from 'node:fs'
const target=Number(process.argv[3]||1.3e9), out=process.argv[2]
let seed=42; const rnd=()=>{seed=(seed*1103515245+12345)&0x7fffffff;return seed/0x7fffffff}
const syl=['ka','lo','mi','ru','te','zo','fa','ni','po','sa','du','ve','xo','qi','bo','ga','hu','jy','wi','ce']
const word=()=>{let w='';const n=2+(rnd()*3|0);for(let i=0;i<n;i++)w+=syl[rnd()*syl.length|0];return w}
const filler=n=>{const a=[];for(let i=0;i<n;i++)a.push(word());return a.join(' ')}
const cap=s=>s[0].toUpperCase()+s.slice(1)
let k=0
const classified=[
 ()=>`We decided to adopt ${word()} ${++k} for the ${word()} module ${filler(8)}.`,
 ()=>`I prefer the ${word()} layout ${++k} with ${filler(9)}.`,
 ()=>`Our project tracks ${word()} item ${++k} near ${filler(8)}.`,
 ()=>`Always include ${word()} marker ${++k} after ${filler(8)}.`,
 ()=>`I need to finish ${word()} draft ${++k} before ${filler(8)}.`,
 ()=>`The ${word()} index ${++k} contains ${filler(9)}.`,
]
const sentence=()=>rnd()<0.3?classified[rnd()*classified.length|0]():cap(filler(12))+'.'
const fd=fs.openSync(out,'w'); let bytes=0, buf=[], conv=0, msgs=0
const w=s=>{buf.push(s);bytes+=Buffer.byteLength(s);if(buf.length>2000){fs.writeSync(fd,buf.join(''));buf=[]}}
w('[')
while(bytes<target){
  const id=`c${conv}`, n=20+(rnd()*40|0), mapping={root:{id:'root',parent:null,children:['m0'],message:null}}
  for(let i=0;i<n;i++){
    let text=sentence()+' '+sentence()
    if(rnd()<0.001) text+=` Write to user${msgs}@example.invalid soon.`
    if(rnd()<0.15) text+='\n\n'+sentence()
    mapping[`m${i}`]={id:`m${i}`,parent:i?`m${i-1}`:'root',children:i+1<n?[`m${i+1}`]:[],
      message:{id:`m${i}`,author:{role:i%2?'assistant':'user'},create_time:1700000000+msgs,content:{content_type:'text',parts:[text]},status:'finished_successfully',end_turn:true,weight:1,metadata:{model_slug:'gpt-4o',default_model_slug:'gpt-4o',finish_details:{type:'stop',stop_tokens:[200002]},request_id:'r'+msgs.toString(16).padStart(24,'0'),message_type:null,parent_id:i?`m${i-1}`:'root',is_complete:true,citations:[],content_references:[],timestamp_:'absolute',pad:'x'.repeat(260)},recipient:'all',channel:null}}
    msgs++
  }
  w((conv?',':'')+JSON.stringify({id,title:`Conversation ${conv}`,create_time:1700000000+conv,mapping,current_node:`m${n-1}`}))
  conv++
}
w(']'); fs.writeSync(fd,buf.join('')); fs.closeSync(fd)
console.log(JSON.stringify({bytes,conversations:conv,messages:msgs}))
