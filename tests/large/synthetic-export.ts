import { closeSync, openSync, writeSync } from 'node:fs'

/**
 * Writes a deterministic synthetic ChatGPT `conversations.json` of at least `target` bytes.
 * The text is made-up syllables plus sentence shapes the extractor classifies, so no real export is needed.
 */
export function writeSyntheticExport(path: string, target: number) {
  let seed = 42
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff }
  const syllables = ['ka','lo','mi','ru','te','zo','fa','ni','po','sa','du','ve','xo','qi','bo','ga','hu','jy','wi','ce']
  const word = () => { let w = ''; const n = 2 + (rnd() * 3 | 0); for (let i = 0; i < n; i++) w += syllables[rnd() * syllables.length | 0]; return w }
  const filler = (n: number) => Array.from({ length: n }, word).join(' ')
  let k = 0
  const classified = [
    () => `We decided to adopt ${word()} ${++k} for the ${word()} module ${filler(8)}.`,
    () => `I prefer the ${word()} layout ${++k} with ${filler(9)}.`,
    () => `Our project tracks ${word()} item ${++k} near ${filler(8)}.`,
    () => `Always include ${word()} marker ${++k} after ${filler(8)}.`,
    () => `I need to finish ${word()} draft ${++k} before ${filler(8)}.`,
    () => `The ${word()} index ${++k} contains ${filler(9)}.`,
  ]
  const sentence = () => {
    if (rnd() < 0.3) return classified[rnd() * classified.length | 0]()
    const s = filler(12)
    return s[0].toUpperCase() + s.slice(1) + '.'
  }
  const fd = openSync(path, 'w')
  let bytes = 0, conversations = 0, messages = 0, buffer: string[] = []
  const write = (text: string) => {
    buffer.push(text); bytes += Buffer.byteLength(text)
    if (buffer.length >= 2000) { writeSync(fd, buffer.join('')); buffer = [] }
  }
  try {
    write('[')
    while (bytes < target) {
      const n = 20 + (rnd() * 40 | 0)
      const mapping: Record<string, unknown> = { root: { id: 'root', parent: null, children: ['m0'], message: null } }
      for (let i = 0; i < n; i++) {
        let text = sentence() + ' ' + sentence()
        if (rnd() < 0.001) text += ` Write to user${messages}@example.invalid soon.`
        if (rnd() < 0.15) text += '\n\n' + sentence()
        const parent = i ? `m${i - 1}` : 'root'
        mapping[`m${i}`] = { id: `m${i}`, parent, children: i + 1 < n ? [`m${i + 1}`] : [],
          message: { id: `m${i}`, author: { role: i % 2 ? 'assistant' : 'user' }, create_time: 1700000000 + messages,
            content: { content_type: 'text', parts: [text] }, status: 'finished_successfully', end_turn: true, weight: 1,
            metadata: { model_slug: 'gpt-4o', parent_id: parent, is_complete: true, citations: [], pad: 'x'.repeat(260) },
            recipient: 'all', channel: null } }
        messages++
      }
      write((conversations ? ',' : '') + JSON.stringify({ id: `c${conversations}`, title: `Conversation ${conversations}`,
        create_time: 1700000000 + conversations, mapping, current_node: `m${n - 1}` }))
      conversations++
    }
    write(']')
    writeSync(fd, buffer.join(''))
  } finally { closeSync(fd) }
  return { bytes, conversations, messages }
}
