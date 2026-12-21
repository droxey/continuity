// Synthetic provider records. Every identifier, time and message is invented.
// Field names follow the sources listed in docs/providers/README.md. None of these
// records was checked against a real private export.

/** claude.ai export: `conversations.json` is an array of these. */
export function claudeConversation(id = 'claude-conv-1') {
  return {
    uuid: id, name: 'Synthetic Claude chat', summary: '',
    created_at: '2026-01-02T03:04:05.000000Z', updated_at: '2026-01-02T03:06:00.000000Z',
    account: { uuid: 'account-1' },
    chat_messages: [
      {
        uuid: 'msg-1', sender: 'human', text: 'I prefer short reports.',
        content: [{ type: 'text', text: 'I prefer short reports.' }],
        created_at: '2026-01-02T03:04:05.000000Z', updated_at: '2026-01-02T03:04:05.000000Z',
        attachments: [{ file_name: 'notes.txt', file_size: 10, file_type: 'text/plain', extracted_content: 'attachment text' }],
        files: [],
      },
      {
        uuid: 'msg-2', sender: 'assistant', text: '',
        content: [
          { type: 'thinking', thinking: 'hidden reasoning' },
          { type: 'text', text: 'Noted. I will keep reports short.' },
          { type: 'tool_use', id: 'tool-1', name: 'search', input: {} },
        ],
        created_at: '2026-01-02T03:05:00.000000Z', updated_at: '2026-01-02T03:05:00.000000Z',
        attachments: [], files: [],
      },
    ],
  }
}

/** Grok account-data export: `prod-grok-backend.json`. */
export function grokExport() {
  return {
    conversations: [{
      conversation: {
        id: 'grok-conv-1', title: 'Synthetic Grok chat', create_time: '2026-02-03T04:05:06.000Z',
        modify_time: '2026-02-03T04:06:00.000Z', user_id: 'user-1', starred: false,
      },
      responses: [
        { response: { _id: 'resp-1', conversation_id: 'grok-conv-1', parent_response_id: null, sender: 'human',
          message: 'We decided to pilot the list in January.', create_time: { $date: { $numberLong: '1770091506000' } },
          model: 'grok-3', file_attachments: [] } },
        { response: { _id: 'resp-2', conversation_id: 'grok-conv-1', parent_response_id: 'resp-1', sender: 'ASSISTANT',
          message: 'January works for the pilot.', create_time: { $date: '2026-02-03T04:05:30.000Z' },
          model: 'grok-3', thinking_trace: 'hidden reasoning', file_attachments: ['asset-1'],
          // Shapes seen in a real export: agent traces are objects, cards are JSON strings.
          agent_thinking_traces: [{ agent_id: { rollout_id: 'rollout-1' }, thinking_trace: 'Checked the calendar.' }, { agent_id: { rollout_id: 'rollout-2' } }],
          web_search_results: [{ url: 'https://example.com/a', title: 'Example', preview: 'Example preview', favicon: null }],
          card_attachments_json: ['{"id":"card-1","cardType":"example"}'],
          steps: [{}, {}] },
          share_link: {} },
      ],
    }],
    projects: [],
    media_posts: [{ id: 'post-1' }],
    tasks: [],
  }
}

/** Claude Code session log: one JSON object per line. */
export function claudeCodeLines(sessionId = 'cc-session-1') {
  const base = { sessionId, cwd: '/work/project', version: '2.0.0', userType: 'external' }
  return [
    { type: 'summary', summary: 'Synthetic session', leafUuid: 'u3' },
    { ...base, type: 'user', uuid: 'u1', parentUuid: null, isSidechain: false, timestamp: '2026-03-04T05:06:07.000Z',
      message: { role: 'user', content: 'Always cite the source file.' } },
    { ...base, type: 'assistant', uuid: 'u2', parentUuid: 'u1', isSidechain: false, timestamp: '2026-03-04T05:06:10.000Z',
      message: { id: 'msg_1', role: 'assistant', model: 'claude', content: [
        { type: 'text', text: 'I will cite the source file.' },
        { type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path: '/work/project/a.ts' } },
      ] } },
    { ...base, type: 'user', uuid: 'u3', parentUuid: 'u2', isSidechain: false, timestamp: '2026-03-04T05:06:11.000Z',
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'file contents', is_error: false }] },
      toolUseResult: { type: 'text' } },
    { ...base, type: 'user', uuid: 'u4', parentUuid: 'u3', isSidechain: true, timestamp: '2026-03-04T05:06:12.000Z',
      message: { role: 'user', content: [{ type: 'text', text: 'Subagent task prompt.' }] } },
    { type: 'file-history-snapshot', messageId: 'u1', snapshot: {} },
  ]
}

/** Codex CLI rollout: one JSON object per line, wrapped as {timestamp, type, payload}. */
export function codexLines(id = 'codex-session-1') {
  return [
    { timestamp: '2026-04-05T06:07:08.000Z', type: 'session_meta', payload: { id, timestamp: '2026-04-05T06:07:08.000Z',
      cwd: '/work/project', originator: 'codex_cli_rs', cli_version: '0.63.0', source: 'cli', model_provider: 'openai' } },
    { timestamp: '2026-04-05T06:07:09.000Z', type: 'response_item', payload: { type: 'message', role: 'user',
      content: [{ type: 'input_text', text: 'Please keep the test names short.' }] } },
    { timestamp: '2026-04-05T06:07:09.000Z', type: 'event_msg', payload: { type: 'user_message', message: 'Please keep the test names short.' } },
    { timestamp: '2026-04-05T06:07:10.000Z', type: 'response_item', payload: { type: 'reasoning', summary: [] } },
    { timestamp: '2026-04-05T06:07:11.000Z', type: 'response_item', payload: { type: 'function_call', name: 'shell', arguments: '{}', call_id: 'c1' } },
    { timestamp: '2026-04-05T06:07:12.000Z', type: 'response_item', payload: { type: 'message', role: 'assistant',
      content: [{ type: 'output_text', text: 'Short test names it is.' }] } },
    { timestamp: '2026-04-05T06:07:13.000Z', type: 'turn_context', payload: { cwd: '/work/project' } },
  ]
}

export const jsonl = (lines: unknown[]) => lines.map(line => JSON.stringify(line)).join('\n') + '\n'
