import type { ProviderId } from '../core/providers/types'
export const categories = ['instructions','preferences','project context','decisions','tasks','workflows','knowledge'] as const
export type Category = typeof categories[number]
export const limits = Object.freeze({
  inputBytes: 32 * 1024 ** 2, jsonBytes: 16 * 1024 ** 2, entries: 2000, conversations: 1000,
  nodes: 20000, edges: 40000, values: 200000, depth: 32, parts: 40000,
  textUnits: 2000000, stringBytes: 64 * 1024, workerBytes: 128 * 1024, pageSize: 50,
})
export type Limits = Readonly<Record<keyof typeof limits, number>>
export type Branch = 'active' | 'alternative'
export interface SourceText {
  id: string
  text: string
  role: string
  branch: Branch
  conversation: string
  node: string
  part: number
  parent: string | null
  file: string
  time: number | null
}
export interface Issue { level: 'error'|'warning'; code: string; detail: string; sourceId?: string }
export interface FileEntry { name: string; selected: boolean; bytes: number; records?: number }
export interface Counts { files: number; conversations: number; nodes: number; sources: number; opaque: number; duplicates: number; alternatives: number }
export interface ValidationReport { issues: Issue[]; counts: Counts; files: FileEntry[]; blocked: boolean; issueCount: number; provider?: ProviderId }
export interface SourceRef { file: string; recordIndex: number; conversationId: string; nodeId: string; messageId: string | null; part: number; provider?: ProviderId }
export interface ImportBundle {
  sources: SourceText[]
  report: ValidationReport
  refs: Map<string, SourceRef[]>
  digest: string
}
export interface ExtractedItem {
  id: string
  text: string
  category: Category
  sourceIds: string[]
  role: string
  branch: Branch
  included: boolean
  approvedForReuse: boolean
  edited?: boolean
  reviewed?: boolean
  method?: 'local rule' | 'Jev suggestion' | 'user edit'
  decisionStatus?: 'reported' | 'accepted on branch' | 'unconfirmed'
  relationship?: {kind:'superseded by'|'contradicts';targetId:string}
  spans?: {sourceId:string; start:number; end:number}[]
  evidenceIds?: string[]
}
