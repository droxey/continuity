# Import fixture provenance

## Published export structure

`published-export.ts` keeps a small set of field names, value types, and nesting from the public [Seoul weather sample](https://github.com/sanand0/openai-conversations/blob/main/samples/seoul-weather-early-october.json) in `sanand0/openai-conversations` (MIT). The [TreeTrace provenance note](https://github.com/TreeTraceTool/TreeTrace/blob/main/test/fixtures/adapters/PROVENANCE.md) identifies its [scrubbed fixture](https://github.com/TreeTraceTool/TreeTrace/blob/main/test/fixtures/adapters/chatgpt-conversations.json) as derived from that sample and verified against it. The retained structures are the conversation's `mapping`, root node with a null `message`, linked message nodes, `author`, typed `content`, timestamps, status, model metadata, `current_node`, and conversation IDs.

The local fixture changes every title, identifier, timestamp, and message text. It drops most nodes and metadata, then reconnects one root, one user message, and one assistant message. No conversation content from the public sample or a private export is copied here. The tests wrap this one record in an array for `conversations.json`, as TreeTrace's fixture does. The original `sanand0` sample is a single JSON object, not that array.

The direct JSON and ZIP tests check that `readExport` accepts and inventories this redacted structural subset. They do not prove compatibility with a genuine private export or with fields omitted from this fixture.

## Numeric shard container tests

The `conversations-000.json` and `conversations-001.json` tests place the same redacted record in files with numeric shard names. They check filename selection, ZIP ingestion, and gap reporting only. We have not verified a numeric shard record's schema against public export data, so these tests make no shard schema claim.

## Generated adversarial fixtures

`records.ts` creates fully synthetic records for limits, mixed layouts, duplicate names, and other adversarial import tests. These records are test construction, not sourced export examples.

## Provider fixtures

`providers.ts` builds synthetic Claude, Grok, Claude Code and Codex CLI records. Every identifier, time and message is invented. The field names follow the sources listed in [Provider exports](../../../docs/providers/README.md). None of these records was checked against a real private export, so the tests prove the adapters match those documented shapes, not that every real export imports.
