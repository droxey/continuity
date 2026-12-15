import type { Counts, Issue, Limits, SourceRef, SourceText } from '../../domain/types'
import { adapt } from './adapters'
import { digest } from '../import'
import type { ProviderId } from './types'

/** Normalizer state shared by every provider, so limits and labels stay continuous across one dataset. */
export interface EmitState {
  caps: Limits
  counts: Counts
  sources: SourceText[]
  refs: Map<string, SourceRef[]>
  seen: Map<string, { hash: string; sources: string[] }>
  units: { value: number }
  issue: (level: Issue['level'], code: string, detail: string) => void
}

/** Turn one record of a linear provider into source texts and locators. */
export async function emitLinear(state: EmitState, provider: Exclude<ProviderId, 'chatgpt'>, row: { value: unknown; file: string; index: number }, fileLabel: string) {
  const { caps, counts } = state
  const label = `${fileLabel}, record ${row.index + 1}`
  const result = adapt(provider, row.value, `${row.file}#${row.index}`)
  if (!result.ok) { state.issue('error', result.code, `${label}. ${result.detail}`); return }
  for (const warning of result.warnings) state.issue('warning', warning.code, `${label}. ${warning.detail}`)
  const { conversation } = result
  const key = `${provider}:${conversation.id}`, hash = await digest(JSON.stringify(row.value))
  const previous = state.seen.get(key)
  if (previous) {
    if (previous.hash !== hash) { state.issue('error', 'identity-collision', `${label}. Different conversations have the same identifier. Choose compatible files.`); return }
    counts.duplicates++
    for (const sid of previous.sources) {
      const list = state.refs.get(sid)!
      list.push({ ...list[0], file: row.file, recordIndex: row.index })
    }
    return
  }
  const sourceIds: string[] = []
  state.seen.set(key, { hash, sources: sourceIds })
  const name = `C${++counts.conversations}`
  counts.opaque += conversation.opaque
  let parent: string | null = null
  conversation.messages.forEach((m, position) => {
    if (++counts.nodes > caps.nodes) throw new Error('Mapping node limit exceeded.')
    const node = `N${counts.nodes}`
    if (m.branch === 'alternative') counts.alternatives++
    if (m.role === 'unknown') state.issue('warning', 'unknown-role', `${label}, ${node}. The author role is unsupported.`)
    counts.opaque += m.opaque
    const nodeId = m.id ?? `message-${position + 1}`
    for (const [part, text] of m.parts.entries()) {
      if (!text.trim()) continue
      state.units.value += text.length
      if (++counts.sources > caps.parts || state.units.value > caps.textUnits) throw new Error('Text part or retained text limit exceeded.')
      const sid = `S${counts.sources}`
      state.refs.set(sid, [{ file: row.file, recordIndex: row.index, conversationId: conversation.id, nodeId, messageId: m.id, part, provider }])
      state.sources.push({ id: sid, text, role: m.role, branch: m.branch, conversation: name, node, parent, part, file: fileLabel, time: m.time })
      sourceIds.push(sid)
    }
    parent = node
  })
}
