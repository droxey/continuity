import { expect, test } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { detectRecord } from './detect'
import { adapt } from './adapters'
import { readExport, streamExport } from '../import'
import { Normalizer, normalize } from '../normalize'
import { limits } from '../../domain/types'
import { record } from '../../../tests/core/fixtures/records'
import { claudeCodeLines, claudeConversation, codexLines, grokExport, jsonl } from '../../../tests/core/fixtures/providers'

const file = (name: string, text: string) => new File([text], name)
const sec = (iso: string) => Date.parse(iso) / 1000

test('detects each provider from the record shape alone', () => {
  expect(detectRecord(record())).toBe('chatgpt')
  expect(detectRecord(claudeConversation())).toBe('claude')
  expect(detectRecord(grokExport().conversations[0])).toBe('grok')
  expect(detectRecord(claudeCodeLines())).toBe('claude-code')
  expect(detectRecord(codexLines())).toBe('codex')
  for (const unknown of [null, 1, 'x', {}, [], [{ type: 'other' }], { chat_messages: {} }]) expect(detectRecord(unknown)).toBeNull()
})

test('Claude adapter keeps text blocks and counts thinking, tools and attachments as opaque', () => {
  const result = adapt('claude', claudeConversation())
  if (!result.ok) throw new Error(result.detail)
  expect(result.conversation.id).toBe('claude-conv-1')
  expect(result.conversation.messages.map(m => [m.id, m.role, m.parts, m.opaque, m.time])).toEqual([
    ['msg-1', 'user', ['I prefer short reports.'], 1, sec('2026-01-02T03:04:05Z')],
    ['msg-2', 'assistant', ['Noted. I will keep reports short.'], 2, sec('2026-01-02T03:05:00Z')],
  ])
})

test('Claude adapter falls back to the legacy text field and rejects a missing uuid', () => {
  const legacy = claudeConversation()
  legacy.chat_messages[0] = { ...legacy.chat_messages[0], content: undefined as never, attachments: [] }
  const result = adapt('claude', legacy)
  expect(result.ok && result.conversation.messages[0].parts).toEqual(['I prefer short reports.'])
  expect(adapt('claude', { ...claudeConversation(), uuid: '' })).toMatchObject({ ok: false, code: 'identity' })
})

test('Grok adapter unwraps responses, reads both time forms, maps any non-human sender to assistant and keeps traces as reasoning', () => {
  const result = adapt('grok', grokExport().conversations[0])
  if (!result.ok) throw new Error(result.detail)
  expect(result.conversation.id).toBe('grok-conv-1')
  expect(result.conversation.messages.map(m => [m.id, m.role, m.parts, m.opaque, m.time])).toEqual([
    ['resp-1', 'user', ['We decided to pilot the list in January.'], 0, 1770091506],
    ['resp-2:thinking', 'reasoning', ['hidden reasoning'], 0, sec('2026-02-03T04:05:30Z')],
    ['resp-2:agent-1', 'reasoning', ['Checked the calendar.'], 0, sec('2026-02-03T04:05:30Z')],
    // One attachment, one search result, one card, two steps and one agent trace without text.
    ['resp-2', 'assistant', ['January works for the pilot.'], 6, sec('2026-02-03T04:05:30Z')],
  ])
})

test('Grok adapter accepts the flat response form and warns when the conversation id is missing', () => {
  const item = grokExport().conversations[0]
  const flat = { conversation: { title: 'No id' }, responses: item.responses.map(r => r.response) }
  const result = adapt('grok', flat, 'fallback-7')
  if (!result.ok) throw new Error(result.detail)
  expect(result.conversation.id).toBe('fallback-7')
  expect(result.warnings.map(w => w.code)).toContain('synthetic-id')
  expect(result.conversation.messages).toHaveLength(4)
})

test('Grok traces follow the branch of the reply they belong to', () => {
  const r = (id: string, parent: string | null, sender: string, extra = {}) => ({ response: { _id: id, parent_response_id: parent, sender, message: id, create_time: 1, ...extra } })
  const result = adapt('grok', { conversation: { id: 'c' }, responses: [
    r('q', null, 'human'), r('old', 'q', 'assistant', { thinking_trace: 'first try' }), r('new', 'q', 'assistant', { agent_thinking_traces: [{ thinking_trace: 'second try' }] }),
  ] })
  if (!result.ok) throw new Error(result.detail)
  expect(result.conversation.messages.map(m => [m.id, m.role, m.branch])).toEqual([
    ['q', 'user', 'active'], ['old:thinking', 'reasoning', 'alternative'], ['old', 'assistant', 'alternative'],
    ['new:agent-1', 'reasoning', 'active'], ['new', 'assistant', 'active'],
  ])
})

test('Claude Code adapter keeps chat text, marks sidechains and excludes tool traffic', () => {
  const result = adapt('claude-code', claudeCodeLines())
  if (!result.ok) throw new Error(result.detail)
  expect(result.conversation.id).toBe('cc-session-1')
  expect(result.conversation.messages.map(m => [m.id, m.role, m.branch, m.parts, m.opaque])).toEqual([
    ['u1', 'user', 'active', ['Always cite the source file.'], 0],
    ['u2', 'assistant', 'active', ['I will cite the source file.'], 1],
    ['u3', 'tool', 'active', [], 1],
    ['u4', 'user', 'alternative', ['Subagent task prompt.'], 0],
  ])
})

test('Codex adapter reads response_item messages once and counts other items as opaque', () => {
  const result = adapt('codex', codexLines())
  if (!result.ok) throw new Error(result.detail)
  expect(result.conversation.id).toBe('codex-session-1')
  expect(result.conversation.messages.map(m => [m.role, m.parts])).toEqual([
    ['user', ['Please keep the test names short.']],
    ['assistant', ['Short test names it is.']],
  ])
  expect(result.conversation.opaque).toBe(2)
})

test('imports a Claude conversations.json and carries the provider into the report and source refs', async () => {
  const bundle = await normalize(await readExport([file('conversations.json', JSON.stringify([claudeConversation()]))]))
  expect(bundle.report.blocked).toBe(false)
  expect(bundle.report.provider).toBe('claude')
  expect(bundle.sources.map(s => [s.text, s.role, s.branch, s.conversation, s.parent])).toEqual([
    ['I prefer short reports.', 'user', 'active', 'C1', null],
    ['Noted. I will keep reports short.', 'assistant', 'active', 'C1', 'N1'],
  ])
  expect(bundle.refs.get('S1')).toEqual([{ file: 'conversations.json', recordIndex: 0, conversationId: 'claude-conv-1', nodeId: 'msg-1', messageId: 'msg-1', part: 0, provider: 'claude' }])
  expect(bundle.report.counts).toMatchObject({ conversations: 1, sources: 2, opaque: 3 })
  expect(bundle.report.issues.map(i => i.code)).toContain('opaque')
})

test('imports a Grok export from a ZIP and inventories ancillary files', async () => {
  const zip = zipSync({
    'ttl/30d/export_data/u/prod-grok-backend.json': strToU8(JSON.stringify(grokExport())),
    'ttl/30d/export_data/u/prod-mc-billing.json': strToU8('{}'),
  })
  const intake = await readExport([new File([new Uint8Array(zip)], 'grok.zip')])
  expect(intake.files.filter(f => f.selected).map(f => f.records)).toEqual([1])
  const bundle = await normalize(intake)
  expect(bundle.report.provider).toBe('grok')
  expect(bundle.sources.map(s => [s.role, s.text])).toEqual([
    ['user', 'We decided to pilot the list in January.'], ['reasoning', 'hidden reasoning'],
    ['reasoning', 'Checked the calendar.'], ['assistant', 'January works for the pilot.'],
  ])
  expect(bundle.report.issues.map(i => i.code)).toContain('excluded-files')
  // Empty sections stay quiet. Only media_posts has content.
  expect(intake.issues.find(i => i.code === 'ignored-sections')?.detail).toBe('1 non-conversation section was not imported: media_posts.')
})

test('imports Claude Code sessions from several project folders and skips prompt history', async () => {
  const zip = zipSync({
    'projects/-work-a/s1.jsonl': strToU8(jsonl(claudeCodeLines('s1'))),
    'projects/-work-b/s2.jsonl': strToU8(jsonl(claudeCodeLines('s2'))),
    'history.jsonl': strToU8(jsonl([{ display: 'old prompt', project: '/work/a' }])),
  })
  const bundle = await normalize(await readExport([new File([new Uint8Array(zip)], 'claude-code.zip')]))
  expect(bundle.report.blocked).toBe(false)
  expect(bundle.report.provider).toBe('claude-code')
  expect(bundle.report.counts.conversations).toBe(2)
  expect(bundle.sources.filter(s => s.branch === 'alternative')).toHaveLength(2)
  expect(bundle.report.files.find(f => f.name === 'history.jsonl')?.selected).toBe(false)
})

test('imports loose Codex rollout files', async () => {
  const bundle = await normalize(await readExport([file('rollout-2026-04-05T06-07-08-a.jsonl', jsonl(codexLines('a'))), file('rollout-b.jsonl', jsonl(codexLines('b')))]))
  expect(bundle.report.provider).toBe('codex')
  expect(bundle.sources.map(s => s.text)).toEqual(['Please keep the test names short.', 'Short test names it is.', 'Please keep the test names short.', 'Short test names it is.'])
})

test('reports duplicates once and blocks identifier collisions for linear providers', async () => {
  const same = await normalize(await readExport([file('conversations.json', JSON.stringify([claudeConversation(), claudeConversation()]))]))
  expect(same.report.counts.duplicates).toBe(1)
  expect(same.refs.get('S1')).toHaveLength(2)
  const other = { ...claudeConversation(), name: 'Different' }
  const clash = await normalize(await readExport([file('conversations.json', JSON.stringify([claudeConversation(), other]))]))
  expect(clash.report.blocked).toBe(true)
  expect(clash.report.issues.map(i => i.code)).toContain('identity-collision')
})

test('blocks a dataset that mixes providers', async () => {
  const bundle = await normalize(await readExport([file('conversations.json', JSON.stringify([record(), claudeConversation()]))]))
  expect(bundle.report.blocked).toBe(true)
  expect(bundle.report.issues.map(i => i.code)).toContain('mixed-providers')
})

test('prefers JSON datasets over session logs, rejects two Grok files, flags malformed JSONL and rejects a Grok file without conversations', async () => {
  const mixed = await readExport([file('conversations.json', '[]'), file('s.jsonl', jsonl(codexLines()))])
  expect(mixed.files.map(f => [f.name, f.selected])).toEqual([['conversations.json', true], ['s.jsonl', false]])
  await expect(readExport([file('a/prod-grok-backend.json', '{}'), file('b/prod-grok-backend.json', '{}')])).rejects.toThrow(/one dataset/i)
  expect((await readExport([file('s.jsonl', '{"type":"session_meta"}\n{oops\n')])).issues.map(i => i.code)).toContain('unreadable-lines')
  await expect(readExport([file('prod-grok-backend.json', '{"projects":[]}')])).rejects.toThrow(/conversations array/i)
})

test('streams a Grok file larger than one record, applying record limits per conversation', async () => {
  const base = grokExport()
  const conversations = Array.from({ length: 30 }, (_, i) => ({ ...base.conversations[0], conversation: { ...base.conversations[0].conversation, id: `grok-conv-${i}` } }))
  const text = JSON.stringify({ ...base, conversations, projects: [{ note: 'p'.repeat(4000) }] })
  const one = JSON.stringify(conversations[0]).length
  const caps = { ...limits, recordBytes: one + 64, values: 200 }
  expect(text.length).toBeGreaterThan(caps.recordBytes * 20)
  const intake = await readExport([file('prod-grok-backend.json', text)], caps)
  expect(intake.records).toHaveLength(30)
  expect(intake.files[0].records).toBe(30)
  const bundle = await normalize(intake)
  expect(bundle.report.provider).toBe('grok')
  expect(bundle.report.counts.conversations).toBe(30)
  await expect(readExport([file('prod-grok-backend.json', text)], { ...caps, recordBytes: one - 1 })).rejects.toThrow(/record byte limit/)
})

test('linear providers respect the shared text limits', async () => {
  const intake = await readExport([file('conversations.json', JSON.stringify([claudeConversation()]))])
  const { limits } = await import('../../domain/types')
  await expect(normalize(intake, { ...limits, parts: 1 })).rejects.toThrow(/limit/i)
  await expect(normalize(intake, { ...limits, textUnits: 5 })).rejects.toThrow(/limit/i)
})

test('Claude Code shell output, command echoes and compact summaries stay out of sources', () => {
  const lines = claudeCodeLines()
  const at = (uuid: string, content: unknown, extra = {}) => ({ ...lines[1], uuid, message: { role: 'user', content }, ...extra })
  const result = adapt('claude-code', [
    ...lines,
    at('x1', '<bash-input>env</bash-input>'),
    at('x2', '<bash-stdout>SECRET=abc123</bash-stdout><bash-stderr></bash-stderr>'),
    at('x3', [{ type: 'text', text: '<local-command-stdout>output</local-command-stdout>' }]),
    at('x4', 'This session is being continued from a previous conversation.', { isCompactSummary: true }),
  ])
  if (!result.ok) throw new Error(result.detail)
  const text = result.conversation.messages.flatMap(m => m.parts).join(' ')
  expect(text).not.toMatch(/SECRET|bash-input|output|continued/)
  expect(result.conversation.messages.slice(-4).map(m => m.opaque)).toEqual([1, 1, 1, 1])
})

test('Codex injected context and developer messages stay out of sources', () => {
  const lines = codexLines()
  const msg = (role: string, text: string) => ({ timestamp: '2026-04-05T06:07:09.000Z', type: 'response_item', payload: { type: 'message', role, content: [{ type: 'input_text', text }] } })
  const result = adapt('codex', [...lines,
    msg('user', '<environment_context>\n  <cwd>/Users/someone/secret</cwd>\n</environment_context>'),
    msg('user', '<user_instructions>\nAGENTS text\n</user_instructions>'),
    msg('user', '# AGENTS.md instructions for /work\n\nrules'),
    msg('developer', 'sandbox policy text')])
  if (!result.ok) throw new Error(result.detail)
  const text = result.conversation.messages.flatMap(m => m.parts).join(' ')
  expect(text).not.toMatch(/secret|AGENTS|sandbox/)
})

test('Claude Code subagent logs that share the parent session id import as separate conversations', async () => {
  const agent = claudeCodeLines('s1').map(line => 'uuid' in line ? { ...line, agentId: 'a1', isSidechain: true } : line)
  const zip = zipSync({
    'projects/-work-a/s1.jsonl': strToU8(jsonl(claudeCodeLines('s1'))),
    'projects/-work-a/s1/subagents/agent-a1.jsonl': strToU8(jsonl(agent)),
  })
  const bundle = await normalize(await readExport([new File([new Uint8Array(zip)], 'cc.zip')]))
  expect(bundle.report.blocked).toBe(false)
  expect(bundle.report.counts.conversations).toBe(2)
})

test('oversized or truncated JSONL lines are skipped with a warning, not fatal', async () => {
  const big = { ...claudeCodeLines()[3], message: { role: 'user', content: [{ type: 'tool_result', content: 'x'.repeat(70 * 1024) }] } }
  const text = jsonl([...claudeCodeLines(), big]) + '{"type":"user","sessionId":"cc-session-1","message":{"role":"us'
  const intake = await readExport([file('s.jsonl', text)], { ...limits, stringBytes: 64 * 1024 })
  expect(intake.issues.find(i => i.code === 'unreadable-lines')?.detail).toMatch(/2 lines/)
  const bundle = await normalize(intake)
  expect(bundle.report.blocked).toBe(false)
  expect(bundle.sources.map(s => s.text)).toContain('Always cite the source file.')
  await expect(readExport([file('s.jsonl', jsonl(claudeCodeLines()))], { ...limits, values: 5 })).rejects.toThrow(/value limit/i)
})

test('skips oversized and deeply nested JSONL lines and keeps the following session messages', async () => {
  const valid = jsonl(claudeCodeLines())
  const oversized = JSON.stringify({ text: 'x'.repeat(32768) })
  const deep = `${'['.repeat(80)}0${']'.repeat(80)}`
  const intake = await readExport([file('s.jsonl', `${oversized}\n${deep}\n{oops\n${valid}`)], { ...limits, recordBytes: 16384 })
  expect(intake.issues.find(i => i.code === 'unreadable-lines')?.detail).toMatch(/3 lines/)
  const bundle = await normalize(intake)
  expect(bundle.report.blocked).toBe(false)
  expect(bundle.sources.map(s => s.text)).toContain('Always cite the source file.')
})

test('accepts a BOM only at the start of a JSONL file', async () => {
  const intake = await readExport([file('s.jsonl', '\uFEFF{"keep":1}\n\uFEFF{"skip":2}\n\uFEFF\n{"keep":3}\n')])
  expect(intake.records[0].value).toEqual([{keep:1},{keep:3}])
  expect(intake.issues.find(i => i.code === 'unreadable-lines')?.detail).toMatch(/2 lines/)
  const afterBlank = await readExport([file('s.jsonl', '\n\uFEFF{"skip":1}\n{"keep":2}\n')])
  expect(afterBlank.records[0].value).toEqual([{keep:2}])
  expect(afterBlank.issues.find(i => i.code === 'unreadable-lines')?.detail).toMatch(/1 lines/)
})

test('rejects invalid UTF-8 even in oversized or truncated JSONL lines', async () => {
  const bytes = new TextEncoder()
  for (const payload of [
    new Uint8Array([...bytes.encode('{}\n"'),0xff,...bytes.encode('"\n')]),
    new Uint8Array([...bytes.encode('x'.repeat(20)),0xff,10]),
    new Uint8Array([...bytes.encode('{}\n"'),0xe2,0x82]),
  ]) {
    await expect(readExport([new File([payload],'s.jsonl')], { ...limits, recordBytes: 8 })).rejects.toThrow(/invalid UTF-8/i)
  }
})

test('streams provider sessions into the normalizer and keeps JSONL warnings', async () => {
  const normalizer = new Normalizer()
  const result = await streamExport([file('session.jsonl', `{bad\n${jsonl(codexLines())}`)], normalizer)
  const bundle = normalizer.finish(result)
  expect(bundle.report.provider).toBe('codex')
  expect(bundle.report.issues.map(i => i.code)).toContain('unreadable-lines')
  expect(bundle.sources.map(s => s.text)).toContain('Please keep the test names short.')
})

test('applies the JSONL value budget to each session file, as other providers do per conversation', async () => {
  const files=[file('a.jsonl', '{"x":1}\n'),file('b.jsonl', '{"x":1}\n')]
  expect((await readExport(files, { ...limits, values: 3 })).records).toHaveLength(2)
  await expect(readExport([file('a.jsonl', '{"x":1}\n{"x":1}\n')], { ...limits, values: 3 })).rejects.toThrow(/value limit/i)
})

test('Grok regenerated replies off the final path are alternative branches', () => {
  const item = grokExport().conversations[0]
  const regen = { response: { ...item.responses[1].response, _id: 'resp-old', message: 'Old draft reply.' } }
  const result = adapt('grok', { ...item, responses: [item.responses[0], regen, item.responses[1]] })
  if (!result.ok) throw new Error(result.detail)
  expect(result.conversation.messages.filter(m => m.role !== 'reasoning').map(m => [m.id, m.branch])).toEqual([['resp-1', 'active'], ['resp-old', 'alternative'], ['resp-2', 'active']])
})

test('unrecognized records get a provider-neutral error', async () => {
  const log = await normalize(await readExport([file('s.jsonl', jsonl([{ type: 'other' }]))]))
  expect(log.report.issues.find(i => i.level === 'error')?.detail).toMatch(/Claude Code or Codex/)
  const json = await normalize(await readExport([file('conversations.json', '[{}]')]))
  expect(json.report.issues.find(i => i.level === 'error')?.detail).toMatch(/ChatGPT.*Claude.*Grok/)
})
