# Provider exports

Continuity reads conversation exports from five tools. This page says how to get each export, what the importer reads, and how sure we are about each format.

## Get your export

| Tool | How to get it | What to choose in Continuity |
| --- | --- | --- |
| ChatGPT | Request a data export in ChatGPT's settings. | The ZIP, `conversations.json`, or numbered `conversations-NNN.json` shards. |
| Claude | Settings, Privacy, Export data. Anthropic emails a link. See [Export your Claude data](https://support.claude.com/en/articles/9450526-export-your-claude-data). | The ZIP or its `conversations.json`. |
| Grok | On grok.com, Settings, Data, Export Data, per a [third-party guide](https://ai-chat-importer.com/guides/import-grok-conversations). xAI emails a link. | The ZIP or its `prod-grok-backend.json`. |
| Claude Code | No export step. Sessions are saved on your computer in `~/.claude/projects/<project>/<session>.jsonl`. | One or more `.jsonl` session files, or a ZIP of the `projects` folder. |
| Codex CLI | No export step. Sessions are saved in `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`. | One or more rollout `.jsonl` files, or a ZIP of the `sessions` folder. |

The Claude Code and Codex folder paths come from the community schemas linked below.

Large Claude exports can arrive as several ZIP files, per Anthropic's help page. You can select multiple ZIPs together when they contain one compatible dataset. If each ZIP contains its own `conversations.json`, import them separately.

## How sure we are

| Tool | Format source | Checked against a real export |
| --- | --- | --- |
| ChatGPT | Public sample, see [fixture provenance](../../tests/core/fixtures/README.md). | Structure only. |
| Claude | Anthropic documents how to export but not the file schema. Field names come from the open-source [pond-db Claude adapter](https://docs.rs/pond-db/0.3.2/src/pond/adapter/claude_ai_export.rs.html). | No. |
| Grok | xAI publishes no schema. Field names come from the [Portable AI Memory Grok notes](https://portable-ai-memory.org/providers/grok/) and the [polylogue Grok parser](https://github.com/Sinity/polylogue/pull/3201). | No. |
| Claude Code | Anthropic publishes no log schema. Field names come from a [reverse-engineered schema](https://lin-guanguo.github.io/llm-memory-research/agent-cli/claude-session-file-schema/). | No. |
| Codex CLI | OpenAI publishes no rollout schema. Field names come from a [reverse-engineered schema](https://lin-guanguo.github.io/llm-memory-research/agent-cli/codex-session-file-schema/). | No. |

The test fixtures in `tests/core/fixtures/providers.ts` are synthetic. They follow these field names, but no private export was used. If a real export fails to import, the validation report names the record and the problem.

Gemini is not supported yet. Google Takeout includes Gemini Apps activity, per [Google's help page](https://support.google.com/gemini/answer/16920332), but Google doesn't document its per-chat fields. Perplexity, Microsoft Copilot and Cursor have no documented user export that we could verify.

## What the importer reads

Continuity picks the files by layout, then picks the provider by the shape of each record. File names alone can't tell ChatGPT and Claude apart, because both use `conversations.json`.

| Tool | Record | Kept as text | Counted as excluded content |
| --- | --- | --- | --- |
| ChatGPT | One `mapping` tree per conversation. | `text` and `multimodal_text` string parts. | Attachments and other content types. |
| Claude | One conversation with `uuid` and `chat_messages`. | `text` content blocks, or the older `text` field. | Thinking, tool use, tool results, attachments and files. |
| Grok | One `conversations[]` item with `conversation` and `responses`. | Each response's `message`. `thinking_trace` and each `agent_thinking_traces[].thinking_trace` become `reasoning` messages before their reply, on its branch. The package leaves them out unless the user checks Include model reasoning on the export screen. Replies off the path to the last response are alternative branches. | File attachments, generated images, web search results, cards and tool steps, which are counted. Top-level sections other than `conversations`, such as `media_posts`, are skipped with a warning. |
| Claude Code | One `.jsonl` file. Only `user` and `assistant` lines are read. | String content and `text` blocks. | Tool calls, tool results, images, thinking, shell and command echoes, and compact summaries. |
| Codex CLI | One `.jsonl` file. Only `response_item` messages are read. | `input_text` and `output_text` items. | Reasoning, function calls and their outputs, developer and system prompts, and injected environment context and AGENTS.md text. |

Excluded content never reaches privacy review or the package. This matters for coding logs, because tool results often hold whole files.

Claude Code subagent turns (`isSidechain`) are marked as alternative branches. A subagent log keeps its own conversation, keyed by session and agent id. A log line that is too large, nested too deeply or cut off is skipped, and the validation report counts it. Codex `event_msg` lines repeat the same text for the terminal, so they're skipped. Both tools keep a `history.jsonl` prompt index. It has no replies, so Continuity lists it and leaves it out.

## Design

The goal is one review workflow for every export, without touching the ChatGPT parser.

Each provider has an adapter in `src/core/providers/adapters.ts`. An adapter turns one record into a linear conversation: messages with an id, a role, a branch, a time in seconds, text parts, and a count of excluded content. `src/core/providers/emit.ts` turns that into the same source texts and locators that ChatGPT records produce. It shares the same counters, so every text and size limit applies across the whole dataset.

The provider travels with the data in three places. The validation report shows the detected export. Each source locator records its provider. The package manifest stores `sourceProvider`, and the Markdown package says which export it came from.

One import holds one provider. A dataset that mixes providers is blocked, so a package never blends two tools' identifiers.
