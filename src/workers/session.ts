import {streamExport,type Progress} from '../core/import'
import {Normalizer,object} from '../core/normalize'
import {sampleFile} from '../core/sample'
import {type ImportBundle,type SourceText} from '../domain/types'
import {buildContinuityPackage} from '../export'
import {decisionFor,privacyFingerprint,projectPrivacy,scanPrivacy,type PrivacyPolicy} from '../privacy'
import {Review} from './review'
import {packet,validateReceipt,validConsent,type JevConsent} from './jev'
import {integer,page,textSlice} from './transfer'
export {page} from './transfer'

type Fields=Record<string,unknown>
type Projection=ReturnType<typeof projectPrivacy>
type Built=Awaited<ReturnType<typeof buildContinuityPackage>>
interface Confirmed { policy:PrivacyPolicy; removal:boolean; fingerprint:string; projection:Projection }
const formatOf=(value:unknown) => {
  if(value!=='zip' && value!=='json' && value!=='markdown') throw new Error('Choose ZIP, JSON, or Markdown.')
  return value
}
function policyOf(fields:Fields) {
  if(!object(fields.policy) || typeof fields.removal!=='boolean') throw new Error('Choose the privacy policy and removal setting.')
  return {policy:fields.policy as PrivacyPolicy,removal:fields.removal}
}
function validatedProjection(bundle:ImportBundle,policy:PrivacyPolicy,removal:boolean) {
  const view=projectPrivacy(bundle.sources,policy,removal)
  if(policy.spans?.length) {
    const found=new Set(view.findings.filter(f=>f.origin==='manual').map(f=>JSON.stringify([f.sourceId,f.start,f.end,f.category])))
    if(policy.spans.some(s=>!found.has(JSON.stringify([s.sourceId,s.start,s.end,s.category])))) throw new Error('A manual span is stale. Reopen the source and select the text again.')
  }
  return view
}
function sourceRow(source:SourceText,offset:unknown) {return {...source,...textSlice(source.text,offset)}}

export class AnalysisSession {
  private synthetic=false
  private bundle?:ImportBundle
  private confirmed?:Confirmed
  private review?:Review
  private drafts?:{key:string;projection:Projection}
  private receipts=new Map<string,ReturnType<typeof validateReceipt>>()
  private prepared=new Map<string,string>()
  private preparedConsent=new Map<string,JevConsent>()
  /** Preview replies per format, page and offset, and the newest built file. Any review change drops them. */
  private previews=new Map<string,unknown>()
  private built?:{format:string;result:Built}
  private revision=0
  private dropPackages() {this.previews.clear();this.built=undefined;this.revision++}
  private invalidate() {
    this.review=undefined;this.confirmed=undefined;this.drafts=undefined
    this.receipts.clear();this.prepared.clear();this.preparedConsent.clear();this.dropPackages()
  }
  private getBundle() {
    if(!this.bundle) throw new Error('Choose an export before continuing.')
    return this.bundle
  }
  private getConfirmed() {
    if(!this.confirmed) throw new Error('Confirm privacy choices before continuing.')
    return this.confirmed
  }
  private getReview() {
    this.getConfirmed()
    if(!this.review) throw new Error('Extract the projected text before reviewing the package.')
    return this.review
  }
  private async draft(bundle:ImportBundle,fields:Fields) {
    const {policy,removal}=policyOf(fields)
    const key=await privacyFingerprint(policy,removal)
    if(this.confirmed?.fingerprint===key) return this.confirmed.projection
    if(this.drafts?.key!==key) this.drafts={key,projection:validatedProjection(bundle,policy,removal)}
    return this.drafts.projection
  }
  async run(op:string,fields:Fields={},progress?:(p:Progress)=>void):Promise<unknown> {
    if(op==='sample' || op==='import') {
      this.invalidate();this.bundle=undefined
      const files=op==='sample'?[sampleFile()]:fields.files
      if(!Array.isArray(files) || files.some(f=>!(f instanceof Blob) || typeof (f as File).name!=='string')) throw new Error('Choose valid export files.')
      const normalizer=new Normalizer()
      const result=await streamExport(files as File[],normalizer,undefined,progress)
      this.bundle=normalizer.finish(result)
      this.synthetic=op==='sample'
      return {ready:true}
    }
    if(op==='invalidate' || op==='reset') {
      this.invalidate()
      if(op==='reset') this.bundle=undefined
      return {ready:true}
    }
    const bundle=this.getBundle(), report=bundle.report
    if(op==='validate') return {...report,issues:page(report.issues.slice(0,25),0).rows,files:page(report.files.slice(0,25),0).rows}
    if(op==='issues') return page(report.issues,fields.offset)
    if(op==='files') return page(report.files,fields.offset)
    if(op==='sources') {
      const sources=fields.raw===true ? bundle.sources : this.getConfirmed().projection.sources
      const list=typeof fields.sourceId==='string'?sources.filter(s=>s.id===fields.sourceId):sources
      return page(list,fields.offset,s=>sourceRow(s,fields.charOffset))
    }
    if(op==='rawRefs') {
      if(fields.raw!==true || typeof fields.sourceId!=='string') throw new Error('Open the local original viewer to inspect original locators.')
      return page(bundle.refs.get(fields.sourceId)??[],fields.offset,ref=>({...ref,file:textSlice(ref.file,0).text,conversationId:textSlice(ref.conversationId,0).text,nodeId:textSlice(ref.nodeId,0).text,messageId:ref.messageId?textSlice(ref.messageId,0).text:null}))
    }
    if(report.blocked) throw new Error('Resolve blocking validation issues and choose the corrected export.')
    if(op==='findings') {
      const policy=object(fields.policy)?fields.policy as PrivacyPolicy:{}
      const rows=scanPrivacy(bundle.sources,policy).filter(f=>!fields.category || f.category===fields.category)
      return page(rows,fields.offset,f=>({...f,value:textSlice(f.value,0).text,resolvedAction:decisionFor(f,policy)}))
    }
    if(op==='preview') {
      const projection=await this.draft(bundle,fields)
      const row=projection.sources.find(s=>s.id===fields.sourceId)
      if(!row) throw new Error('Choose an existing source.')
      return sourceRow(row,fields.charOffset)
    }
    if(op==='confirm') {
      const {policy,removal}=policyOf(fields)
      const projection=await this.draft(bundle,fields),fingerprint=await privacyFingerprint(policy,removal)
      this.invalidate()
      this.confirmed={policy,removal,projection,fingerprint}
      return {fingerprint}
    }
    const confirmed=this.getConfirmed()
    if(op==='extract') {
      this.receipts.clear();this.prepared.clear();this.preparedConsent.clear();this.dropPackages();this.review=new Review(confirmed.projection)
      return {total:this.review.items.length,unclassified:this.review.unclassifiedTotal}
    }
    const review=this.getReview()
    if(op==='summary') return review.summary()
    if(op==='items'||op==='unclassified') return review.listing(op==='unclassified',fields.category,fields.offset)
    if(op==='itemSources') {
      const item=review.get(fields.itemId)
      return page([...new Set([...item.sourceIds,...(item.evidenceIds??[])])],fields.offset)
    }
    if(op==='edit'||op==='merge'||op==='classifyUnit') {
      const result=op==='merge'?review.merge(fields.itemIds):op==='edit'?review.edit(fields.itemId,fields.patch):review.classify(fields.itemId,fields.category)
      this.prepared.clear();this.preparedConsent.clear();this.receipts.clear();this.dropPackages()
      return result
    }
    if(op==='packet') {
      if(!this.synthetic && (!confirmed.removal || fields.permittedDeidentified!==true)) {
        throw new Error('Enable personal-data removal and confirm permission to send this de-identified passage to Jev.')
      }
      const consent=fields.consent===undefined?undefined:(validConsent(fields.consent)?fields.consent:(()=>{throw new Error('The Jev approval is stale. Review the current cap and price before retrying.')})())
      const preview=await packet(review,fields.itemId,confirmed.fingerprint,confirmed.policy,consent)
      this.prepared.set(String(fields.itemId),preview.fingerprint)
      if(consent) this.preparedConsent.set(String(fields.itemId),consent); else this.preparedConsent.delete(String(fields.itemId))
      return preview
    }
    if(op==='applyJev') {
      const item=review.get(fields.itemId)
      const expected=await packet(review,item.id,confirmed.fingerprint,confirmed.policy,this.preparedConsent.get(item.id))
      if(this.prepared.get(item.id)!==expected.fingerprint || fields.fingerprint!==expected.fingerprint) throw new Error('The packet has changed. Preview it again.')
      const receipt=validateReceipt(fields.answer,expected.fingerprint)
      this.prepared.delete(item.id);this.preparedConsent.delete(item.id)
      this.receipts.set(item.id,receipt)
      return {receipt,requiresHumanReview:true}
    }
    if(op==='receipt') return {receipt:this.receipts.get(String(fields.itemId))??null}
    if(op==='download'||op==='packagePreview') {
      const format=formatOf(fields.format)
      const member=format==='zip'
        ? (['continuity.json','continuity.md','manifest.json'].includes(String(fields.member))?String(fields.member):'continuity.json')
        : format==='markdown'?'continuity.md':'continuity.json'
      const excerpt=op==='packagePreview'?{member,offset:integer(fields.offset),length:8000}:undefined
      const key=JSON.stringify([format,member,excerpt?.offset])
      if(op==='packagePreview' && this.previews.has(key)) return this.previews.get(key)
      let result=this.built?.format===format && op==='download' ? this.built.result : undefined
      if(!result) {
        // Keep one built file at a time, so a format switch never holds two packages.
        this.built=undefined
        const revision=this.revision
        result=await buildContinuityPackage({format,excerpt,items:review.items,sources:bundle.sources,policy:confirmed.policy,removal:confirmed.removal,
          projection:confirmed.projection,provider:bundle.report.provider,
          excludedCount:report.counts.opaque+report.files.filter(f=>!f.selected).length,
          omissions:{excludedReviewItems:review.items.filter(item=>!item.included).length,unclassifiedPassages:review.unclassifiedTotal,
            opaqueContent:report.counts.opaque,unselectedFiles:report.files.filter(f=>!f.selected).length}})
        if(revision===this.revision) this.built={format,result}
      }
      if(op==='packagePreview') {
        const shown=result.excerpt ?? {text:'',offset:0,total:0}
        const next=shown.offset+shown.text.length
        const {instructionReuse,...counts}=result.manifest
        const manifest={...counts,approvedInstructions:instructionReuse.filter(i=>i.approvedForReuse).length}
        const reply={filename:result.filename,mime:result.mime,bytes:result.size,excerpt:shown.text,offset:shown.offset,nextOffset:next<shown.total?next:null,truncated:next<shown.total,manifest}
        if(this.built?.result===result) {
          if(this.previews.size>=64) this.previews.clear()
          this.previews.set(key,reply)
        }
        return reply
      }
      // Post the Blob itself: the page gets a handle to the same bytes, not a second copy.
      return {filename:result.filename,mime:result.mime,bytes:result.size,file:result.file}
    }
    throw new Error('Unknown local analysis request.')
  }
}
