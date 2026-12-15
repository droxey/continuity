import { limits, type Counts, type ImportBundle, type Issue, type Limits, type SourceRef, type SourceText } from '../domain/types'
import type { Intake } from './import'
import { detectRecord } from './providers/detect'
import { emitLinear, type EmitState } from './providers/emit'
import { providerNames, type ProviderId } from './providers/types'

type ObjectValue = Record<string, unknown>
export const object = (v: unknown): v is ObjectValue => v !== null && typeof v === 'object' && !Array.isArray(v)
const stringId = (v: unknown): v is string => typeof v === 'string' && v.length>0
interface NodeRecord { raw: ObjectValue; parent: string | null; children: Set<string>; label: string }
interface SeenRecord { serialized: string; sources: string[] }

export function normalize(intake:Intake, caps:Limits=limits):ImportBundle {
  const issues:Issue[]=[...intake.issues], sources:SourceText[]=[], refs=new Map<string,SourceRef[]>()
  const counts:Counts={files:intake.files.length,conversations:0,nodes:0,sources:0,opaque:0,duplicates:0,alternatives:0}
  const seen=new Map<string,SeenRecord>()
  const fileLabels=new Map(intake.files.map((f,i)=>[f.name,`File ${i+1}`]))
  let edges=0, blocked=false
  function issue(level:Issue['level'],code:string,detail:string,sourceId?:string) {
    issues.push({level,code,detail,sourceId})
    if(level==='error') blocked=true
  }
  // Linear providers share the same counters and limits as ChatGPT records.
  const linear:EmitState={caps,counts,sources,refs,seen,units:{value:0},issue}
  let provider:ProviderId|undefined
  for (const row of intake.records) {
    const value=row.value
    const recordLabel=`${fileLabels.get(row.file)}, record ${row.index+1}`
    const problem = (code:string, detail:string) => issue('error',code,`${recordLabel}. ${detail}`)
    const detected=detectRecord(value)
    if (detected && provider && detected!==provider) { problem('mixed-providers',`This ${providerNames[detected]} record is in a ${providerNames[provider]} dataset. Import one provider at a time.`); continue }
    provider??=detected??undefined
    if (detected && detected!=='chatgpt') { emitLinear(linear,detected,row,fileLabels.get(row.file)!); continue }
    if (!detected && Array.isArray(value)) { problem('format','This session log is not a recognized Claude Code or Codex CLI log.'); continue }
    if (!object(value) || !object(value.mapping)) { problem('mapping','Expected a ChatGPT mapping, a Claude chat_messages list or a Grok responses list.'); continue }
    const id=value.id??value.conversation_id
    if (!stringId(id) || (value.id!=null && value.conversation_id!=null && value.id!==value.conversation_id)) {
      problem('identity','The conversation identifiers are missing or inconsistent.'); continue
    }
    const previous=seen.get(id), serialized=JSON.stringify(value)
    if(previous) {
      if(previous.serialized!==serialized) { problem('identity-collision','Different conversations have the same identifier. Choose compatible files.'); continue }
      counts.duplicates++
      for(const sid of previous.sources) {
        const list=refs.get(sid)!
        list.push({...list[0],file:row.file,recordIndex:row.index})
      }
      continue
    }
    const conversation=`C${++counts.conversations}`
    const sourceIds:string[]=[]
    seen.set(id,{serialized,sources:sourceIds})
    const mapping=new Map<string,NodeRecord>()
    for(const [key,n] of Object.entries(value.mapping)) {
      if (++counts.nodes>caps.nodes) throw new Error('Mapping node limit exceeded.')
      if(!object(n) || n.id!==key || !stringId(key) || !(n.parent===null || stringId(n.parent)) || !Array.isArray(n.children) || !n.children.every(stringId)) {
        problem('node-shape','A mapping node has an invalid identifier, parent or children.'); continue
      }
      edges+=n.children.length+Number(n.parent!==null)
      if(edges>caps.edges) throw new Error('Graph edge limit exceeded.')
      const children=new Set<string>(n.children)
      if(children.size!==n.children.length) problem('duplicate-child','A node lists the same child twice.')
      mapping.set(key,{raw:n,parent:n.parent,children,label:`N${counts.nodes}`})
    }
    const roots:string[]=[]
    for(const [key,n] of mapping) {
      if(n.parent===null) roots.push(key)
      else if(!mapping.get(n.parent)?.children.has(key)) problem('parent-link','A parent is missing or lacks the reverse link.')
      for(const child of n.children) if(mapping.get(child)?.parent!==key) problem('child-link','A child is missing or has an inconsistent parent.')
    }
    if(roots.length!==1) problem('root-count','Expected one conversation root.')
    // Resolve parent chains once, including disconnected cyclic components.
    const done=new Set<string>()
    for(const key of mapping.keys()) {
      const path=new Set<string>()
      let cursor:string|null=key
      while(cursor!==null && mapping.has(cursor) && !done.has(cursor)) {
        if(path.has(cursor)) {problem('cycle','A conversation parent chain contains a cycle.');break}
        path.add(cursor)
        cursor=mapping.get(cursor)!.parent
      }
      for(const visit of path) done.add(visit)
    }
    const reached=new Set<string>(), stack=roots.length ? [roots[0]] : []
    while(stack.length) {
      const key=stack.pop()!
      if(reached.has(key) || !mapping.has(key)) continue
      reached.add(key)
      for(const child of mapping.get(key)!.children) stack.push(child)
    }
    if(reached.size!==mapping.size) problem('disconnected','Some nodes are disconnected from the conversation root.')
    const active=new Set<string>()
    if(!stringId(value.current_node) || !mapping.has(value.current_node)) problem('current-node','The active conversation endpoint is missing.')
    else {
      let cursor:string|null=value.current_node
      while(cursor!==null && mapping.has(cursor) && !active.has(cursor)) {
        active.add(cursor)
        cursor=mapping.get(cursor)!.parent
      }
    }
    const messageIds=new Set<string>()
    for (const [key,n] of mapping) {
      const message=n.raw.message, branch=active.has(key)?'active':'alternative'
      if(branch==='alternative') counts.alternatives++
      if (message===null && n.parent===null) continue
      if(message===null) { issue('warning','empty-node',`${recordLabel}, ${n.label}. This node has no message.`);continue }
      if(!object(message) || !object(message.author) || !stringId(message.author.role) || !object(message.content)) {
        problem('message-shape','A message lacks an author, role or content object.');continue
      }
      const messageId=message.id
      if(!stringId(messageId) || messageIds.has(messageId)) problem('message-id','A message identifier is missing or repeated.')
      if(stringId(messageId)) messageIds.add(messageId)
      const role=['user','assistant','tool','system'].includes(message.author.role)?message.author.role:'unknown'
      if(role==='unknown') issue('warning','unknown-role',`${recordLabel}, ${n.label}. The author role is unsupported.`)
      const time=typeof message.create_time==='number' && Number.isFinite(message.create_time)?message.create_time:null
      if(time===null && message.create_time!=null) issue('warning','timestamp',`${recordLabel}, ${n.label}. The message time is invalid.`)
      if(object(message.metadata) && Array.isArray(message.metadata.attachments)) counts.opaque+=message.metadata.attachments.length
      const {parts,content_type:kind}=message.content
      if(kind!=='text' && kind!=='multimodal_text') {counts.opaque++;continue}
      if(!Array.isArray(parts)) {problem('parts','Text parts must form an array.');continue}
      for (const [part,text] of parts.entries()) {
        if(typeof text!=='string') {counts.opaque++; continue}
        if(!text.trim()) continue
        linear.units.value+=text.length
        if(++counts.sources>caps.parts || linear.units.value>caps.textUnits) throw new Error('Text part or retained text limit exceeded.')
        const sid=`S${counts.sources}`
        const ref={file:row.file,recordIndex:row.index,conversationId:id,nodeId:key,messageId:stringId(messageId)?messageId:null,part,provider:'chatgpt' as const}
        refs.set(sid,[ref])
        sources.push({id:sid,text,role,branch,conversation,node:n.label,parent:n.parent===null?null:mapping.get(n.parent)?.label??null,part,file:fileLabels.get(row.file)!,time})
        sourceIds.push(sid)
      }
    }
  }
  if(!counts.conversations) issue('warning','empty-export','The selected dataset contains no supported conversations.')
  if(counts.opaque) issue('warning','opaque','Attachments and unsupported content were excluded from inspection and export.')
  return {sources,refs,digest:intake.digest,report:{issues,files:intake.files,counts,blocked,issueCount:issues.length,provider}}
}
