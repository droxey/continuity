import {categories} from '../domain/types'
import {object} from '../core/normalize'
import {digest} from '../core/import'
import {hasLikelySecret,scanPrivacy,type PrivacyPolicy} from '../privacy'
import type {Review} from './review'
import {packedBytes} from './transfer'
const model='jev-1.14.0'
const probability=(n:unknown):n is number=>typeof n==='number' && Number.isFinite(n) && n>=0 && n<=1
const tokenCount=(n:unknown)=>n===null || (typeof n==='number' && Number.isSafeInteger(n) && n>=0)
const choiceLabels=new Set<string>([...categories,'other'])
export type JevConsent={inputTokenBound:number,priceUsdPerMillion:string,priceVersion:string,model:string}
export const validConsent=(value:unknown):value is JevConsent=>{
  if(!object(value)||Object.keys(value).length!==4) return false
  const consent=value as Record<string,unknown>
  return Number.isSafeInteger(consent.inputTokenBound)&&(consent.inputTokenBound as number)>=1&&typeof consent.priceUsdPerMillion==='string'&&typeof consent.priceVersion==='string'&&consent.model===model
}
export async function packet(review:Review,itemId:unknown,policyFingerprint:string,policy:PrivacyPolicy,consent?:JevConsent) {
  const item=review.get(itemId)
  const text=review.projection.projectText(item.text)
  if(new TextEncoder().encode(text).length>8192) throw new Error('The selected passage exceeds the 8 KiB Jev limit. Shorten it in review.')
  if(hasLikelySecret(text)) throw new Error('This passage may contain a secret. Remove it before using Jev.')
  const findings=scanPrivacy([{id:'packet',text}],{terms:policy.terms})
  const sourceIds=new Set(item.sourceIds)
  const hasRetainedManual=review.projection.findings.some(f=>f.origin==='manual' && sourceIds.has(f.sourceId) && text.toLowerCase().includes(f.value.toLowerCase()))
  if(findings.length || hasRetainedManual) throw new Error('The passage still contains a detected privacy finding. Remove it before using Jev.')
  const role=['user','assistant','system','tool'].includes(item.role)?item.role:'unknown'
  const body=JSON.stringify({model,policyFingerprint,purpose:'classify',...(consent?{consent}:{}),candidate:{id:item.id,text,role}})
  review.projection.assertSafe(body)
  return {body,fingerprint:await digest(body)}
}
export function validateReceipt(value:unknown,fingerprint:string) {
  const invalid=()=>new Error('Jev returned an invalid or stale receipt. Review the exact packet and retry.')
  if(!object(value)||value.model!==model||value.packetFingerprint!==fingerprint||!object(value.answers)||!object(value.usage)) throw invalid()
  const {category,fits,quality}=value.answers
  if(!object(category) || category.type!=='choice' || !choiceLabels.has(String(category.choice)) || !probability(category.confidence)
    || !object(category.probabilities) || !Object.values(category.probabilities).length
    || !Object.entries(category.probabilities).every(([label,p])=>choiceLabels.has(label)&&probability(p))) throw invalid()
  const probabilities=category.probabilities as Record<string,number>
  const scores=Object.values(probabilities)
  if(!Object.hasOwn(probabilities,String(category.choice)) || Math.abs(scores.reduce((n,v)=>n+v,0)-1)>0.005
    || probabilities[String(category.choice)]<Math.max(...scores)) throw invalid()
  if(!object(fits)||fits.type!=='noul'||!probability(fits.noul) || !object(quality) || quality.type!=='score' || typeof quality.score!=='number' || !Number.isFinite(quality.score) || !probability(quality.confidence)) throw invalid()
  if(!tokenCount(value.usage.input_tokens)||!tokenCount(value.usage.output_tokens) || !(value.requestId===null || typeof value.requestId==='string')) throw invalid()
  if(packedBytes(value)>16384) throw invalid()
  return {model,requestId:value.requestId,packetFingerprint:fingerprint,answers:value.answers,usage:value.usage}
}
