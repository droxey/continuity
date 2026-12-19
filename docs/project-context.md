# Workspace thread transfer

Dani's active goal is to build and release a single-page progressive web app (PWA). Users upload a ChatGPT export, validate structure and data quality, review privacy risks, and recover instructions, preferences, project context, decisions, tasks, workflows, and knowledge. The goal includes optional personal-data removal, real Jev-assisted classification and confidence scoring, and a reviewable continuity package with source references. It also requires a genuine Jev-scored release. This goal supersedes the prompt-only deliverable.

Astra gave the local build a GO. Dani authorized work when the reviewer approved it. Dani has authorized a CapRover release on `bots.ac`; the app URL, production access credentials, held-out evaluation data, and genuine Jev score are still missing. The [design](superpowers/specs/2026-12-11-chatgpt-continuity-design.md) and [task plan](superpowers/plans/2026-12-11-chatgpt-continuity-plan.md) guide implementation. The [launch prompt](launch-prompt.md) records the original handoff.

## What Dani asked for

1. Find a way to share all ChatGPT, Codex, and Work threads from a workspace with a standard account.
2. Give every export a personal data removal option. Start with a list of at least 100 distinct kinds of personal data.
3. Use Jev to develop removal metrics and confidence scores. Recover Dani's other instructions from the project conversation and use Jev to help with them too.
4. Read all official TypeSafe docs and use Jev Playground in ChatGPT without asking Dani to set it up.
5. Base the complete launch prompt on the pasted Superpowers workflow. Discover requirements and define the smallest viable product. Get design and plan approval before substantial implementation. Use test-driven development, review, verification, delivery, and continuity. Prepare for App Builder. Create its link only on explicit request. [Sharing Workspace Threads](https://chatgpt.com/share/6b1ca25d-d09c-83e9-aac2-6235affaa4fa)

## What the sources support

Provider documentation was checked on December 11, 2026 ET.

- OpenAI documents uploading exported `conversations.json` into a chat in another account for reference. This leaves the original sidebar history behind. ChatGPT Business and Enterprise lack self-serve export in Settings. [OpenAI account transfer guidance](https://help.openai.com/en/articles/9106926-transfer-exported-conversations-between-chatgpt-accounts)
- Personal shared chats can use snapshots. Managed sharing has access restrictions. Check the source workspace's rules before relying on a shared link. [OpenAI sharing guidance](https://help.openai.com/en/articles/7925741-sharing-conversations-and-scheduled-tasks-in-chatgpt)
- Codex documents read-only thread snapshots on macOS and per-thread Markdown exports in the command line. Bulk native restoration across accounts for ChatGPT, Codex, and Work remains unverified. [Codex thread snapshots](https://learn.chatgpt.com/docs/use-chatgpt#share-a-read-only-snapshot-of-a-codex-thread) and [Codex command reference](https://learn.chatgpt.com/docs/developer-commands)
- Jev evaluates supplied state through typed questions. Choice, Score, Noul, and Box return structured values. TypeSafe documents access through its browser Playground, software development kits, and API using `TYPESAFE_API_KEY`. This session has no connected Jev tool. No key was inspected and no live evaluation ran. [TypeSafe introduction](https://docs.typesafe.ai/introduction) and [TypeSafe quickstart](https://docs.typesafe.ai/introduction/quickstart)

## Proposed PWA workflow

This workflow is provisional. The current workspace contains documentation and has no Git repository or product code. Node `24.22.3` and npm `11.21.3` were verified locally by the coordinating agent. The PWA platform is now selected. Architecture and implementation choices remain proposed.

1. Process authorized ChatGPT ZIP or JSON exports locally, including all supplied numeric conversation shards. Start with synthetic data while confirming supported schema variants and source coverage.
2. Use the [100-category review catalog](privacy-taxonomy.md) and honest detector coverage. Let the user inspect, label, remove, or edit any span, including missed findings. Confirm a versioned policy before extraction. Keep raw source in a labeled local viewer. Derived views, packets, previews, and exports use one projected and rescanned form.
3. Export reviewed projected information with safe source references. Separate reviewed instructions from items explicitly approved for reuse in Markdown, JSON, and the manifest. Classification cannot grant approval. Keep acceptance evidence on the same branch.
4. Start Jev with synthetic or explicitly permitted minimal de-identified inputs. Bind consent to exact packet/policy/purpose/model/cost scope and invalidate it on edits. Remote inference stays disabled without approved private access, durable gateway-wide budgets, and upstream caps. Keep secrets out of packets and sanitize input-echoing errors.

## Provisional acceptance checks

- The destination account can read the continuity pack through a supported route. The pack identifies the sources and records it covers.
- The inventory has at least 100 distinct reviewable entries. It does not imply 100 working detectors. Each export offers a removal option and reflects the confirmed policy and review decisions.
- Labeled samples measure missed personal data and useful context removed by mistake. Choice and Score confidence reflects how concentrated Jev's answers are. It cannot establish that removal is complete. [TypeSafe confidence documentation](https://docs.typesafe.ai/confidence)
- The workflow respects workspace sharing rules. Raw personal content and credentials stay out of source code and logs.

## Ideas awaiting approval

“AI Continuity,” its tagline, and the 120-category inventory came from the assistant. It suggested scores for detection, removal, residual exposure, context preservation, and verification. The proposed weights and thresholds lack measured validation.

Multi-provider support, seven screens, a dashboard, automations, HTML/TXT/CSV outputs, accounts, billing, native mobile support, and native account import remain broader ideas. The user has chosen a PWA with a ChatGPT-export workflow. The proposed design uses a local browser pipeline, source-backed review, a protected Jev gateway, and Markdown/JSON/ZIP continuity output. Astra reviewed this approach and local implementation can proceed.

## Next gate and missing release evidence

Follow the approved local implementation plan and check each task against the design. The original meaning of “standard account” does not block planning this upload-and-extract PWA.

The release rubric was approved by Dani on December 19, 2026, as proposed in the design spec, with its thresholds unchanged. The local environment has no `TYPESAFE_API_KEY`, and no live Jev call has run. The production app must use an exact HTTPS `APP_ORIGIN` and configured `APP_BASIC_AUTH_USER` and `APP_BASIC_AUTH_PASSWORD`. Jev evaluation has a separate `JEV_EVALUATION_ENABLED` switch. Remaining release evidence: the held-out evaluation run against the approved rubric, real Jev results, the production CapRover URL and credentials, and a deployed critical-flow check. No model grade can prove a perfect app. Keep the full goal active until the approved release rubric's functional evidence, real Jev results, and deployed workflow are verified.
