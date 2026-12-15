import type { ProviderId } from './types'

type ObjectValue = Record<string, unknown>
export const isObject = (v: unknown): v is ObjectValue => v !== null && typeof v === 'object' && !Array.isArray(v)

/**
 * Identify the export that produced one record by its shape. File names are not trusted:
 * ChatGPT and Claude both name their file `conversations.json`.
 * JSONL records arrive as the array of a file's parsed lines.
 */
export function detectRecord(value: unknown): ProviderId | null {
  if (isObject(value)) {
    if (isObject(value.mapping)) return 'chatgpt'
    if (Array.isArray(value.chat_messages)) return 'claude'
    if (isObject(value.conversation) && Array.isArray(value.responses)) return 'grok'
    return null
  }
  if (!Array.isArray(value)) return null
  for (const line of value) {
    if (!isObject(line)) continue
    if (line.type === 'session_meta' && isObject(line.payload)) return 'codex'
    if (typeof line.sessionId === 'string' && ['user', 'assistant', 'system'].includes(String(line.type))) return 'claude-code'
  }
  return null
}
