import type { Limits } from '../domain/types'
const enc = new TextEncoder()
const syntax = () => new Error('Invalid JSON. Choose an unmodified ChatGPT conversation export.')

/** Validate JSON tokens and key uniqueness before allocating the full object graph. */
export function parseBounded(text: string, limits: Limits, budget: { values: number }): unknown {
  let pos = 0
  const white = () => { while (pos<text.length && /[ \n\r\t]/u.test(text[pos])) pos++ }
  const count = () => { if (++budget.values > limits.values) throw new Error('JSON value limit exceeded.') }
  function string() {
    const start = pos++
    while (pos<text.length && text[pos] !== '"') {
      if (text[pos] === '\\') pos++
      if (++pos-start > 6*limits.stringBytes+2) throw new Error('String byte limit exceeded.')
    }
    if (text[pos++] !== '"') throw syntax()
    let value: string
    try { value = JSON.parse(text.slice(start,pos)) as string } catch { throw syntax() }
    if (enc.encode(value).length > limits.stringBytes) throw new Error('String byte limit exceeded.')
    return value
  }
  const literal = /(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/y
  function value(depth: number) {
    white(); count()
    const kind = text[pos]
    if (kind === '"') { string(); return }
    if (kind !== '[' && kind !== '{') {
      literal.lastIndex = pos
      const match = literal.exec(text)
      if (!match) throw syntax()
      pos=literal.lastIndex
      return
    }
    if (depth > limits.depth) throw new Error('JSON nesting depth limit exceeded.')
    pos++; white()
    const close = kind==='{' ? '}' : ']'
    const keys = kind==='{' ? new Set<string>() : undefined
    if (text[pos]===close) { pos++; return }
    while (pos<text.length) {
      if (keys) {
        white()
        if (text[pos]!=='"') throw syntax()
        count()
        const key=string()
        if (keys.has(key)) throw new Error('Duplicate JSON object key. Choose an unambiguous dataset.')
        keys.add(key)
        white()
        if (text[pos++]!==':') throw syntax()
      }
      value(depth+1); white()
      const token=text[pos++]
      if (token===close) return
      if (token!==',') throw syntax()
    }
    throw syntax()
  }
  value(1); white()
  if (pos!==text.length) throw syntax()
  return JSON.parse(text) as unknown
}
