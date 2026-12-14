// Synthetic text and identities. Only the published structural fields are retained.
export function record(text = 'I prefer short reports.', id = 'fixture-a') {
  return {
    conversation_id: id, current_node: 'leaf', title: 'Synthetic fixture',
    mapping: {
      root: { id: 'root', parent: null, children: ['leaf'], message: null },
      leaf: { id: 'leaf', parent: 'root', children: [], message: {
        id: 'leaf', create_time: null, author: { role: 'user' },
        content: { content_type: 'text', parts: [text] },
      } },
    },
  }
}
export const jsonFile = (name: string, records: unknown) => new File([JSON.stringify(records)],name)
