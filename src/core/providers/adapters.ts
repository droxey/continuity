import { isObject } from './detect'
import type { Adapted, AdaptIssue, LinearMessage, ProviderId, Role } from './types'

const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.length > 0
const count = (v: unknown) => Array.isArray(v) ? v.length : 0

/** ISO 8601 strings, epoch numbers (seconds or milliseconds) and MongoDB `{$date}` forms, as seconds. */
export function seconds(value: unknown): number | null {
  if (isObject(value) && '$date' in value) {
    const date = value.$date
    return seconds(isObject(date) && nonEmpty(date.$numberLong) ? Number(date.$numberLong) : date)
  }
  if (typeof value === 'number' && Number.isFinite(value)) return value > 1e11 ? value / 1000 : value
  if (nonEmpty(value)) {
    if (/^\d+$/.test(value)) return seconds(Number(value))
    const ms = Date.parse(value)
    return Number.isFinite(ms) ? ms / 1000 : null
  }
  return null
}

// Tool output and terminal context that coding agents log as chat text. They often hold file contents or secrets.
const claudeCodeEcho = /^\s*<(?:bash-(?:input|stdout|stderr)|local-command-(?:stdout|stderr|caveat)|command-(?:name|message|args))>/
const codexContext = /^\s*(?:<environment_context>|<user_instructions>|# AGENTS\.md instructions)/

function message(id: unknown, role: Role, time: unknown): LinearMessage {
  return { id: nonEmpty(id) ? id : null, role, branch: 'active', time: seconds(time), parts: [], opaque: 0 }
}

/** claude.ai export. Field names: see docs/providers/README.md. */
function claude(value: Record<string, unknown>): Adapted {
  if (!nonEmpty(value.uuid)) return { ok: false, code: 'identity', detail: 'The Claude conversation has no uuid.' }
  const warnings: AdaptIssue[] = []
  const messages: LinearMessage[] = []
  for (const raw of value.chat_messages as unknown[]) {
    if (!isObject(raw)) return { ok: false, code: 'message-shape', detail: 'A Claude message is not an object.' }
    const role: Role = raw.sender === 'human' ? 'user' : raw.sender === 'assistant' ? 'assistant' : 'unknown'
    if (role === 'unknown') warnings.push({ code: 'unknown-role', detail: 'A Claude message has an unsupported sender.' })
    const m = message(raw.uuid, role, raw.created_at)
    if (Array.isArray(raw.content)) {
      for (const block of raw.content) {
        if (isObject(block) && block.type === 'text' && typeof block.text === 'string') m.parts.push(block.text)
        else m.opaque++
      }
    } else if (typeof raw.text === 'string') m.parts.push(raw.text)
    m.opaque += count(raw.attachments) + count(raw.files)
    messages.push(m)
  }
  return { ok: true, conversation: { id: value.uuid, messages, opaque: 0 }, warnings }
}

/** Grok account-data export (`prod-grok-backend.json`), one `conversations[]` item. */
function grok(value: Record<string, unknown>, fallbackId: string): Adapted {
  const conversation = value.conversation as Record<string, unknown>
  const warnings: AdaptIssue[] = []
  let id = conversation.id
  if (!nonEmpty(id)) {
    id = fallbackId
    warnings.push({ code: 'synthetic-id', detail: 'The Grok conversation has no id. Its position in the file identifies it.' })
  }
  const replies: LinearMessage[] = [], parents: (string | null)[] = [], traces: LinearMessage[][] = []
  for (const wrapper of value.responses as unknown[]) {
    const raw = isObject(wrapper) && isObject(wrapper.response) ? wrapper.response : wrapper
    if (!isObject(raw)) return { ok: false, code: 'message-shape', detail: 'A Grok response is not an object.' }
    if (!nonEmpty(raw.sender)) return { ok: false, code: 'message-shape', detail: 'A Grok response has no sender.' }
    const m = message(raw._id, raw.sender.toLowerCase() === 'human' ? 'user' : 'assistant', raw.create_time)
    if (typeof raw.message === 'string') m.parts.push(raw.message)
    else if (raw.message != null) m.opaque++
    // Search results, cards and tool steps are Grok's working material, not the reply text.
    m.opaque += count(raw.file_attachments) + count(raw.generated_image_urls) + count(raw.web_search_results) + count(raw.card_attachments_json) + count(raw.steps)
    replies.push(m)
    parents.push(nonEmpty(raw.parent_response_id) ? raw.parent_response_id : null)
    traces.push(grokTraces(raw, m))
  }
  markGrokBranches(replies, parents)
  // Each trace precedes the reply it produced and shares that reply's branch.
  const messages = replies.flatMap((m, i) => [...traces[i].map(t => ({ ...t, branch: m.branch })), m])
  return { ok: true, conversation: { id: id as string, messages, opaque: 0 }, warnings }
}

/** Grok's reasoning: a top-level `thinking_trace` and the per-agent `agent_thinking_traces[]`. */
function grokTraces(raw: Record<string, unknown>, reply: LinearMessage): LinearMessage[] {
  const out: LinearMessage[] = []
  const add = (suffix: string, text: string) => {
    const t = message(reply.id === null ? null : `${reply.id}:${suffix}`, 'reasoning', null)
    t.time = reply.time
    t.parts.push(text)
    out.push(t)
  }
  if (nonEmpty(raw.thinking_trace)) add('thinking', raw.thinking_trace)
  if (Array.isArray(raw.agent_thinking_traces)) raw.agent_thinking_traces.forEach((item, i) => {
    if (isObject(item) && nonEmpty(item.thinking_trace)) add(`agent-${i + 1}`, item.thinking_trace)
    else reply.opaque++
  })
  return out
}

/** Regenerated replies share a parent. Keep the path that ends at the last response active. */
function markGrokBranches(messages: LinearMessage[], parents: (string | null)[]) {
  if (!parents.some(Boolean)) return
  const index = new Map(messages.flatMap((m, i) => m.id ? [[m.id, i] as const] : []))
  const active = new Set<number>()
  let cursor: number | undefined = messages.length - 1
  while (cursor !== undefined && !active.has(cursor)) {
    active.add(cursor)
    const parent: string | null = parents[cursor]
    cursor = parent === null ? undefined : index.get(parent)
  }
  messages.forEach((m, i) => { if (!active.has(i)) m.branch = 'alternative' })
}

/** Claude Code session log (`~/.claude/projects/<project>/<session>.jsonl`), as parsed lines. */
function claudeCode(lines: unknown[], fallbackId: string): Adapted {
  const messages: LinearMessage[] = []
  let id: string | null = null
  for (const line of lines) {
    if (!isObject(line) || (line.type !== 'user' && line.type !== 'assistant')) continue
    // Subagent logs repeat the parent session id, so the agent id keeps them apart.
    if (!id && nonEmpty(line.sessionId)) id = nonEmpty(line.agentId) ? `${line.sessionId}:${line.agentId}` : line.sessionId
    const body = line.message
    if (!isObject(body)) return { ok: false, code: 'message-shape', detail: 'A Claude Code entry has no message object.' }
    const m = message(line.uuid, line.isMeta === true ? 'system' : line.type, line.timestamp)
    if (line.isSidechain === true) m.branch = 'alternative'
    let tools = 0
    const blocks = typeof body.content === 'string' ? [{ type: 'text', text: body.content }] : Array.isArray(body.content) ? body.content : []
    for (const block of blocks) {
      if (isObject(block) && block.type === 'text' && typeof block.text === 'string' && line.isCompactSummary !== true && !claudeCodeEcho.test(block.text)) m.parts.push(block.text)
      else { m.opaque++; if (isObject(block) && block.type === 'tool_result') tools++ }
    }
    if (m.role === 'user' && tools && !m.parts.length) m.role = 'tool'
    messages.push(m)
  }
  return { ok: true, conversation: { id: id ?? fallbackId, messages, opaque: 0 }, warnings: [] }
}

/** Codex CLI rollout (`~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`), as parsed lines. */
function codex(lines: unknown[], fallbackId: string): Adapted {
  const messages: LinearMessage[] = []
  let id: string | null = null, opaque = 0
  for (const line of lines) {
    if (!isObject(line) || !isObject(line.payload)) continue
    const payload = line.payload
    if (line.type === 'session_meta') { if (!id && nonEmpty(payload.id)) id = payload.id; continue }
    // `event_msg` repeats user and agent text for the terminal UI. Read each message once.
    if (line.type !== 'response_item') continue
    if (payload.type !== 'message') { opaque++; continue }
    // Developer and system messages are Codex's own sandbox and policy prompts, not the conversation.
    if (payload.role === 'developer' || payload.role === 'system') { opaque++; continue }
    const role: Role = payload.role === 'user' || payload.role === 'assistant' ? payload.role : 'unknown'
    const m = message(payload.id, role, line.timestamp)
    for (const item of Array.isArray(payload.content) ? payload.content : []) {
      if (isObject(item) && (item.type === 'input_text' || item.type === 'output_text') && typeof item.text === 'string' && !codexContext.test(item.text)) m.parts.push(item.text)
      else m.opaque++
    }
    messages.push(m)
  }
  return { ok: true, conversation: { id: id ?? fallbackId, messages, opaque }, warnings: [] }
}

/** Convert one record of a linear provider. `fallbackId` names a conversation whose export lacks an id. */
export function adapt(provider: Exclude<ProviderId, 'chatgpt'>, value: unknown, fallbackId = 'unidentified'): Adapted {
  if (provider === 'claude-code' || provider === 'codex') {
    if (!Array.isArray(value)) return { ok: false, code: 'message-shape', detail: 'Expected session log lines.' }
    return provider === 'codex' ? codex(value, fallbackId) : claudeCode(value, fallbackId)
  }
  if (!isObject(value)) return { ok: false, code: 'message-shape', detail: 'Expected a conversation object.' }
  return provider === 'claude' ? claude(value) : grok(value, fallbackId)
}
