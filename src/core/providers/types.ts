import type { Branch } from '../../domain/types'

export const providers = ['chatgpt', 'claude', 'grok', 'claude-code', 'codex'] as const
export type ProviderId = typeof providers[number]
export const providerNames: Readonly<Record<ProviderId, string>> = {
  chatgpt: 'ChatGPT', claude: 'Claude', grok: 'Grok', 'claude-code': 'Claude Code', codex: 'Codex CLI',
}

/** `reasoning` is a model's thinking trace, kept apart from the reply it produced. */
export type Role = 'user' | 'assistant' | 'reasoning' | 'tool' | 'system' | 'unknown'

/** One message in a provider-neutral, linear conversation. Only plain text parts are kept. */
export interface LinearMessage {
  id: string | null
  role: Role
  branch: Branch
  /** Seconds since the Unix epoch, or null when the export has no valid time. */
  time: number | null
  parts: string[]
  /** Attachments, tool calls, reasoning and other non-text content left out of inspection. */
  opaque: number
}

export interface LinearConversation {
  id: string
  messages: LinearMessage[]
  /** Non-message items, such as tool calls logged as their own lines. */
  opaque: number
}

export interface AdaptIssue { code: string; detail: string }
export type Adapted =
  | { ok: true; conversation: LinearConversation; warnings: AdaptIssue[] }
  | ({ ok: false } & AdaptIssue)
