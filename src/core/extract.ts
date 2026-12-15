import type { Category, ExtractedItem, SourceText } from '../domain/types'

const rules: [Category, RegExp][] = [
  ['workflows', /(?:\bfirst\b[\s\S]*?\b(?:then|next|finally)\b|\b(?:workflow|procedure|steps?)\s*(?:is|are|:)|^1[.)]\s[\s\S]*?\b2[.)]\s)/i],
  ['preferences', /\b(?:I|we)\s+(?:usually\s+)?(?:prefer|like|dislike|favor|favour|would rather)\b|\bmy preference\b/i],
  ['decisions', /\b(?:decided|agreed|selected|chose|opted for|we(?:'ll| will) use|the decision|let['’]s use|we should use)\b/i],
  ['project context', /\b(?:our|my|this|the)\s+(?:project|product|app|team|repository|service)\b|\b(?:project goal|project scope|tech stack|milestone)\b/i],
  ['instructions', /(?:^|[.!?]\s+)(?:please\s+)?(?:always|never|use|keep|follow|avoid|ensure|include|write|send|only|do not|don't|must|when you)\b|\b(?:your instructions|you must|please make sure)\b/i],
  ['tasks', /\b(?:to[- ]do|task|need(?:s)? to|must finish|I(?:'ll| will)|we(?:'ll| will)|by (?:tomorrow|Friday)|remind me|please (?:fix|review|build|create|run))\b/i],
  ['knowledge', /\b(?:is|are|was|means|contains?|supports?|requires?|stores?|uses?|produces?|works?|equals?|consists)\b/i],
]
const acceptance = /^(?:yes(?:, (?:use|do) that)?|agreed|approved|go with that|use that)[.!]?$/i
const nodeKey = (s:SourceText,node:string) => JSON.stringify([s.conversation,node])
const branchKey = (s:SourceText,node:string) => JSON.stringify([s.conversation,node,s.branch])
export type UnclassifiedUnit = Omit<ExtractedItem,'category'>
interface Slice {text:string;start:number;end:number}

function units(text:string): Slice[] {
  const list:Slice[]=[]
  let from=0
  for(const candidate of text.split(/\n\s*\n|(?<=[.!?])\s+(?=[A-Z])/u)) {
    const start=text.indexOf(candidate,from)
    from=start+candidate.length
    const value=candidate.trim()
    if(!value) continue
    const offset=start+candidate.indexOf(value)
    const last=list.at(-1)
    if(last && /^(?:first\b|1[.)])/i.test(last.text) && /^(?:then|next|finally|\d+[.)])\b/i.test(value)) {
      last.end=offset+value.length
      last.text=text.slice(last.start,last.end)
    } else list.push({text:value,start:offset,end:offset+value.length})
  }
  const bounded:Slice[]=[]
  for(const unit of list) {
    for(let start=unit.start;start<unit.end;) {
      let end=Math.min(start+16000,unit.end)
      if(end<unit.end && /[\uD800-\uDBFF]/u.test(text[end-1])) end--
      bounded.push({text:text.slice(start,end),start,end})
      start=end
    }
  }
  return bounded
}

/**
 * Unclassified passages kept for manual review. Beyond this, passages are only counted, because a large
 * export yields millions of them and nobody reviews them one by one. Classified items are all kept;
 * their text is bounded by the source text the import limits already allow.
 */
export const unclassifiedKept = 40000

export function extractCandidates(sources: readonly SourceText[], keep = unclassifiedKept) {
  const acceptances=new Map<string,SourceText[]>(),nodeParts=new Map<string,number>()
  for(const s of sources) {
    const key=nodeKey(s,s.node)
    nodeParts.set(key,(nodeParts.get(key)??0)+1)
    if(s.role==='user' && s.parent && acceptance.test(s.text.trim())) {
      const key=branchKey(s,s.parent)
      const replies=acceptances.get(key)??[]
      replies.push(s)
      acceptances.set(key,replies)
    }
  }
  const items:ExtractedItem[]=[], unclassified:UnclassifiedUnit[]=[]
  let unclassifiedOmitted=0
  const grouped=new Map<string,ExtractedItem>(), groupedRefs=new Map<string,Set<string>>()
  for(const s of sources) {
    const slices=units(s.text)
    for(const {text,start,end} of slices) {
      const span={sourceId:s.id,start,end}
      const category=rules.find(([,pattern])=>pattern.test(text))?.[0]
      if(!category) {
        if(unclassified.length>=keep) {unclassifiedOmitted++;continue}
        unclassified.push({id:`U${unclassified.length+1}`,text,sourceIds:[s.id],spans:[span],role:s.role,branch:s.branch,included:false,approvedForReuse:false,reviewed:false})
        continue
      }
      const decision=category==='decisions'
      const simpleProposal = slices.length===1 && nodeParts.get(nodeKey(s,s.node))===1 && !/\b(?:and|or|but|unless|if)\b|[;?]/i.test(text)
      const replies=decision && s.role==='assistant' && simpleProposal ? acceptances.get(branchKey(s,s.node)) : undefined
      const reply=replies?.length===1 ? replies[0] : undefined
      const accepted=reply && nodeParts.get(nodeKey(reply,reply.node))===1 ? reply : undefined
      const status=decision ? (s.role==='user'?'reported':accepted?'accepted on branch':'unconfirmed') : undefined
      const groupingKey=JSON.stringify([category,s.role,s.branch,text,decision?nodeKey(s,s.node):null])
      const same=grouped.get(groupingKey)
      if (same) {
        const refs=groupedRefs.get(same.id)!
        if(!refs.has(s.id)) {same.sourceIds.push(s.id);refs.add(s.id)}
        same.spans!.push(span)
        continue
      }
      const spans=[span]
      if(accepted) spans.push({sourceId:accepted.id,start:0,end:accepted.text.length})
      const item:ExtractedItem={id:`I${items.length+1}`,text,category,sourceIds:[s.id],role:s.role,branch:s.branch,spans,
        included:true,approvedForReuse:false,reviewed:false,method:'local rule',decisionStatus:status,
        evidenceIds:accepted?[s.id,accepted.id]:undefined}
      items.push(item)
      grouped.set(groupingKey,item)
      groupedRefs.set(item.id,new Set([s.id]))
    }
  }
  return {items,unclassified,unclassifiedOmitted}
}

export const extractItems = (sources:readonly SourceText[]) => extractCandidates(sources).items
