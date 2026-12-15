import {limits,categories,type Category,type ExtractedItem} from '../domain/types'
import {extractCandidates,type UnclassifiedUnit} from '../core/extract'
import {object} from '../core/normalize'
import type {projectPrivacy} from '../privacy'
import {page} from './transfer'
type Projection=ReturnType<typeof projectPrivacy>
export const categoryOf=(v:unknown):Category=>{
  if(!categories.includes(v as Category)) throw new Error('Select one of the seven extraction categories.')
  return v as Category
}
const picked=(item:ExtractedItem|UnclassifiedUnit)=>({
  ...item,spans:undefined,sourceIds:item.sourceIds.slice(0,50),evidenceIds:item.evidenceIds?.slice(0,50),sourceCount:item.sourceIds.length,
})

export class Review {
  items:ExtractedItem[]
  unclassified:UnclassifiedUnit[]
  /** Unclassified passages counted but not kept for review. */
  readonly unclassifiedOmitted:number
  private itemTextUnits:number
  constructor(readonly projection:Projection) {
    const results=extractCandidates(projection.sources)
    this.items=results.items
    this.unclassified=results.unclassified
    this.unclassifiedOmitted=results.unclassifiedOmitted
    this.itemTextUnits=this.items.reduce((n,i)=>n+i.text.length,0)
  }
  get unclassifiedTotal() {return this.unclassified.length+this.unclassifiedOmitted}
  get(id:unknown) {
    const item=this.items.find(i=>i.id===id)??this.unclassified.find(i=>i.id===id)
    if(!item) throw new Error('This item is no longer current. Refresh the review list.')
    return item
  }
  listing(unclassified:boolean,category:unknown,offset:unknown) {
    if(unclassified) return {...page(this.unclassified,offset,picked),omitted:this.unclassifiedOmitted}
    return page(this.items.filter(i=>!category||i.category===category),offset,picked)
  }
  classify(itemId:unknown,category:unknown) {
    const index=this.unclassified.findIndex(i=>i.id===itemId)
    if(index<0) throw new Error('Select a current unclassified passage.')
    const item:ExtractedItem={...this.unclassified[index],category:categoryOf(category),method:'user edit',included:false}
    if(this.itemTextUnits+item.text.length>limits.textUnits) throw new Error('Reviewed text exceeds the compact limit.')
    this.itemTextUnits+=item.text.length
    this.unclassified.splice(index,1)
    this.items.push(item)
    return {item:picked(item)}
  }
  edit(itemId:unknown,patch:unknown) {
    const i=this.items.findIndex(x=>x.id===itemId)
    if(i<0 || !object(patch)) throw new Error('Choose an item and a valid edit.')
    const item={...this.items[i]}
    if(patch.category!==undefined || patch.text!==undefined) {
      if(patch.category!==undefined) item.category=categoryOf(patch.category)
      if(patch.text!==undefined) {
        if(typeof patch.text!=='string'||!patch.text.trim()||patch.text.length>16000) throw new Error('Enter 1 to 16,000 characters for an edited item.')
        item.text=this.projection.projectText(patch.text)
        this.projection.assertSafe(item.text)
      }
      item.edited=true;item.method='user edit';item.approvedForReuse=false;item.reviewed=false;item.decisionStatus=undefined
      item.relationship=undefined
    }
    if(patch.relationship!==undefined) {
      if(patch.relationship===null) item.relationship=undefined
      else {
        const r=patch.relationship
        if(!object(r) || !['superseded by','contradicts'].includes(String(r.kind)) || typeof r.targetId!=='string' || r.targetId===item.id || !this.items.some(other=>other.id===r.targetId)) throw new Error('Choose a different existing item for this relationship.')
        item.relationship={kind:r.kind as 'superseded by'|'contradicts',targetId:r.targetId}
      }
    }
    for(const field of ['included','reviewed','approvedForReuse'] as const) {
      if(patch[field]!==undefined) {
        if(typeof patch[field]!=='boolean') throw new Error('Invalid review decision.')
        item[field]=patch[field] as boolean
      }
    }
    if(!item.included || item.category!=='instructions') item.approvedForReuse=false
    const units=this.itemTextUnits+item.text.length-this.items[i].text.length
    if(units>limits.textUnits || item.text.length>16000) throw new Error('Reviewed text exceeds the compact limit. Shorten the edit.')
    this.itemTextUnits=units
    if(patch.text!==undefined || patch.category!==undefined) {
      this.items=this.items.map(other=>other.relationship?.targetId===item.id?{...other,relationship:undefined}:other)
    }
    this.items[i]=item
    return {item:picked(item)}
  }
  merge(ids:unknown) {
    if(!Array.isArray(ids) || ids.length<2 || ids.length>50 || new Set(ids).size!==ids.length) throw new Error('Select 2 to 50 distinct items to merge.')
    const group=ids.map(id=>this.items.find(i=>i.id===id))
    if(group.some(i=>!i)) throw new Error('One of the selected items is no longer available.')
    const entries=group as ExtractedItem[],first=entries[0]
    if(this.items.some(i=>i.relationship && (ids.includes(i.id)||ids.includes(i.relationship.targetId)))) throw new Error('Clear relationships involving these items before merging.')
    if(entries.some(i=>i.role!==first.role||i.branch!==first.branch)) throw new Error('Choose items with the same speaker role and branch label.')
    if(entries.some(i=>i.category!==first.category)) throw new Error('Choose items in the same category.')
    const sourceConversations=new Map(this.projection.sources.map(source=>[source.id,source.conversation] as const))
    const conversations=new Set(entries.flatMap(item=>item.sourceIds.map(id=>sourceConversations.get(id))))
    if(entries.some(item=>!item.sourceIds.length) || conversations.size!==1 || conversations.has(undefined) || conversations.has('')) {
      throw new Error('Choose items from one conversation with resolved sources.')
    }
    const text=this.projection.projectText(entries.map(i=>i.text).join('\n\n'))
    if(text.length>16000) throw new Error('The merged text exceeds 16,000 characters. Select fewer items.')
    this.projection.assertSafe(text)
    const merged:ExtractedItem={...first,text,spans:entries.flatMap(i=>i.spans??[]),
      sourceIds:[...new Set(entries.flatMap(i=>i.sourceIds))],evidenceIds:[...new Set(entries.flatMap(i=>i.evidenceIds??[]))],
      reviewed:false,approvedForReuse:false,edited:true,method:'user edit',decisionStatus:undefined}
    const units=this.itemTextUnits+text.length-entries.reduce((n,i)=>n+i.text.length,0)
    if(units>limits.textUnits) throw new Error('Reviewed text exceeds the compact limit.')
    this.itemTextUnits=units
    const remove=new Set(ids)
    this.items=this.items.flatMap(i=>i.id===first.id?[merged]:remove.has(i.id)?[]:[i])
    return {item:picked(merged)}
  }
  summary() {
    const included=this.items.filter(i=>i.included).length
    return {total:this.items.length,included,excluded:this.items.length-included,reviewed:this.items.filter(i=>i.reviewed).length,
      approvedForReuse:this.items.filter(i=>i.approvedForReuse).length,unclassified:this.unclassifiedTotal}
  }
}
