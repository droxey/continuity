# ChatGPT continuity PWA design

Review this proposed design before product implementation. Dani has selected a single-page progressive web app (PWA). The architecture, interface, release rubric, and implementation tasks below await approval. The active goal includes a released app and a genuine Jev evaluation. Neither exists yet.

## Outcome and scope

People with an authorized ChatGPT export can validate it, review privacy risks, recover useful information, and download a continuity package with source references. The app preserves instructions, preferences, project context, decisions, tasks, workflows, and knowledge. Users can inspect and change the results before export.

Every export offers personal-data removal. A catalog contains at least 100 distinct personal-data categories, with definitions, safe examples, context sensitivity, handling choices, and detector coverage. A long catalog does not imply detection coverage. Jev supplies real semantic classification and evaluation where authorized. Rules, simulated responses, and provider results remain visibly distinct.

The previous launch prompt is a historical handoff. The current goal authorizes building a PWA after the required design and plan approval. It does not authorize a native mobile builder, paid service changes, public deployment, workspace-policy bypass, or native ChatGPT history restoration.

## Approach proposed for approval

| Approach | Benefit | Cost or constraint |
| --- | --- | --- |
| Local-first PWA with a same-origin Jev gateway | Raw exports remain in the browser. The full app runs on localhost. A server-held key supports real Jev work. | Hosted release needs a protected gateway and deployment approval. |
| Hosted PWA with server-side import processing | Centralized processing can support larger jobs and shared accounts. | It adds private-data uploads, retention, account management, and operational work beyond the current need. |

Use the local-first approach. Build one responsive app rather than a dashboard of unrelated products. Use React and TypeScript with Vite, browser workers for intake and analysis, and a small Node server for static files and Jev requests. Node `24.22.3` and npm `11.21.3` were verified locally by the coordinating agent. Pin compatible dependencies and commit a lockfile after implementation is approved.

The server binds to loopback by default. A production mode can serve the same built application and API behind HTTPS for the private operator and approved teammates. Remote inference remains disabled until its origin, access, persistent aggregate budget, and upstream organization cap are approved and configured. The access token is entered at runtime and stays in memory. This is not a public inference service. An account database, billing product, background jobs, native app, and multi-provider imports remain outside this release.

## User journey

| Stage | What the user can do | Gate before advancing |
| --- | --- | --- |
| Upload | Choose a ZIP export or a set of JSON export shards. See limits before choosing. Use a clearly labeled synthetic sample if desired. | A recognized, bounded input set is readable. |
| Validate | Inspect blocking errors, warnings, coverage, branches, duplicates, timestamps, and unsupported content. Open each issue at its source. | Blocking structural errors are resolved or the input is replaced. Acknowledge limitations without hiding them. |
| Privacy review | Inspect findings in an explicitly labeled local source viewer. Choose categories, keep, remove, or manually edit spans the detectors missed, and preview each change. | Confirm a versioned privacy policy before extraction. Unresolved supported findings and uninspected content are visible. |
| Extract and review | Browse all seven categories using the confirmed privacy projection. Inspect sources, exclude, edit, merge, reclassify, or approve selected instructions for reuse. Preview and authorize each exact Jev packet when needed. | Local analysis reflects the current policy. Edits invalidate affected projections, scans, results, and packet consent until recomputed. |
| Package | Choose removal settings and download Markdown, JSON, or a ZIP containing both and a manifest. | Regenerate every field from the confirmed projection, scan the final files, and show instruction reuse status and scope gaps. |

The page uses a persistent stage list, a main work area, and a source-detail panel. It shows progress, cancellation, empty states, and specific recovery actions. Keyboard access, visible focus, screen-reader announcements, reduced motion, and a usable narrow-screen layout are required. Long result sets use bounded pages rather than rendering every message at once.

## Intake and validation

Recognize `conversations.json` and numeric `conversations-<digits>.json` shards, including within a safe export subfolder. Inventory every JSON entry, including unrecognized entries. Read all shards in the explicitly selected compatible dataset. A mixture of a legacy file and shards, multiple export roots, incompatible envelopes, or colliding identities is an ambiguity gate. Ask the user to choose a dataset or reject it before analysis. Never blindly merge roots or take the first match. Record selected and excluded files, payload sizes, record counts, parsed counts, and detected numbering gaps. Without a trustworthy source manifest, report that completeness cannot be established beyond the supplied files.

Accept the known conversation-array form. Add other shapes only with an explicit adapter and fixtures. ChatGPT has no stable published conversation-graph schema. Derive privacy-safe structural fixtures from actual published legacy and current-shard records, retain the source and transformation notes, and label generated adversarial cases separately. Genuine private-export compatibility stays unverified until an authorized real export is tested. Preserve conversation IDs from `id` or `conversation_id`, mapping-node IDs, `current_node`, role, text parts, branch relationships, and nullable timestamps. A null root message is valid. Contentless nonroot nodes produce a warning, not invented content. Missing parents, inconsistent children, repeated IDs, invalid types, cycles, and disconnected branches have explicit findings. Traverse with visited sets and bounded work. Preserve active and alternative branches with labels. A claimed accepted decision needs evidence along the same branch, never a join between sibling alternatives. Deduplicate exact duplicate records while retaining every source reference.

Use the compact profile by default. Offer the desktop profile only as an explicit larger-workload choice after its capacity tests pass. Viewport width does not establish available memory. These proposed hard limits bound different sources of work, not just input bytes.

| Limit | Compact default | Desktop profile |
| --- | --- | --- |
| Selected ZIP or JSON input bytes | 32 MiB | 128 MiB |
| Aggregate decompressed JSON bytes | 16 MiB | 64 MiB |
| One JSON payload | 16 MiB | 32 MiB |
| ZIP entry count | 2,000 | 10,000 |
| Conversations | 1,000 | 5,000 |
| Mapping nodes | 20,000 | 100,000 |
| Graph edges | 40,000 | 200,000 |
| JSON values, including collection entries | 200,000 | 1,000,000 |
| JSON nesting depth | 32 | 32 |
| Retained text parts | 40,000 | 200,000 |
| Retained text in UTF-16 code units | 2,000,000 | 8,000,000 |
| One decoded string in UTF-8 bytes | 64 KiB | 256 KiB |
| One worker-to-page message | 128 KiB | 256 KiB |

Preflight nesting, string size, and structural-value budgets before allocating the full parsed object. Track actual decompressed bytes and normalized graph/text counts. Reject inputs that exceed a bound before the next expensive phase. Avoid whole-archive buffers, duplicate text representations, and structured cloning of the full syntax tree. Keep the heavy bundle and raw source in the worker. Send bounded pages of at most 50 compact or 100 desktop rows, capped excerpts, counts, and on-demand source slices. Terminate and replace the worker on cancel or allocation failure. Do not retry a failing import automatically.

Reject traversal paths, absolute paths, NUL names, ambiguous duplicate entries, encrypted archives, unsupported compression, and malformed containers. Do not inflate irrelevant attachments. Treat `index.html`, older `chat.html`, and all embedded markup as untrusted ancillary files. Never render or execute them.

Attachment contents, images, audio, and opaque tool payloads are outside the initial text-analysis scope. Show their counts and coverage gaps. Do not package opaque originals under a claim that personal data was removed. Benchmark each advertised profile at its proposed maximum and with worst-case dense values, deep structures, long strings, high-degree graphs, cross-shard duplicates, and attempted oversize worker transfers. Demonstrate bounded failure and cancellation during decode, parse, traversal, detection, and serialization. The proposed UI cancellation target is an acknowledged cancel within 250 milliseconds through worker termination. Record actual timing and peak-memory observations.

The proposed initial browser qualification targets are current Chrome, Firefox, and WebKit engines on the verified Mac, plus a narrow viewport and keyboard checks. Record exact engine versions and machine conditions. A viewport test is not proof of physical iPhone or Android memory capacity, installation, or performance. Keep those claims unverified until tested on the relevant physical device. Do not advertise a 256 MiB capacity or infer maximum-capacity support from a 10,000-message sample.

## Domain model and ownership boundaries

| Type | Responsibility |
| --- | --- |
| `ImportBundle` | Worker-owned input digest, complete file inventory, selected dataset, normalized conversations, and excluded-content coverage. |
| `SourceRef` | Input digest, file/shard, conversation ID, node/message ID, branch label, and text span or JSON pointer. |
| `ValidationReport` | Blocking errors, warnings, counts, completeness limits, and source references. |
| `PrivacyFinding` | Category ID, source span, detection method, confidence type, review decision, and replacement policy. |
| `PrivacyPolicy` | Version, category and span decisions, removal mode, explicit manual edits, and a stable fingerprint. |
| `ProjectedView` | Policy fingerprint, safe text and labels, source-span mapping, and scan status. It never implies permission to expose raw source. |
| `ExtractedItem` | One or more categories, projected text, local raw-source references, attributed speaker, review state, derivation method, and explicit `approvedForReuse` status. |
| `JevReceipt` | Exact approved packet digest, policy fingerprint, purpose, rubric/model identifiers, timestamp, actual answers, and coverage. |
| `ContinuityPackage` | Reviewed projected items, policy fingerprint, instruction reuse status, manifest, coverage and validation reports, and export files. |

Keep shared types in `src/domain/types.ts`. The core worker returns typed progress and result messages. UI code owns presentation and review state. The core library owns import, validation, privacy transforms, extraction, and packaging. `server/` owns provider access, authentication, limits, and safe operational logs. No worker or browser module can import server credentials.

## Privacy and useful extraction

Keep raw originals read-only. Store the working session in memory by default. Do not persist imported text, inferred personal data, tokens, or requests in local storage, browser caches, service-worker caches, telemetry, or server logs. Reload and Clear session discard working state. Clear session releases in-memory data and object URLs rather than deleting source files from the device.

Use the [100-category review catalog](../../privacy-taxonomy.md). It distinguishes personal data, sensitive contextual data, secrets, and information about third parties. One hundred reviewable categories is not a promise of one hundred working detectors. Record implemented rules, tested semantic review, manual-only categories, unsupported formats, false positives, and known misses. Let the user select and edit any span, including a missed finding, and assign its categories. Findings remain proposals until reviewed. Pseudonyms can still link records, so the app distinguishes removal, pseudonymization, and anonymization and promises no complete anonymity.

Raw imports and raw local candidates can remain read-only in the worker for provenance. Privacy review gates extraction. After the user confirms a policy, every derived view, extraction input, preview, edited item, outgoing source label, export field, and Jev packet uses the same `projectPrivacy` operation and rescan. Raw originals appear only in an explicitly labeled local source viewer. They cannot flow into a packet or export through a source-reference shortcut.

Bind packet consent to the exact serialized packet fingerprint, privacy-policy fingerprint, purpose, model, and authorized cost scope. An edit to any bound input invalidates that consent. Policy or source changes invalidate affected extraction and provider results. Preserve review decisions only when their source spans and meaning still match, otherwise show a stale decision and require review. Regenerate affected projections and rerun extraction or scanning before exporting or requesting fresh consent. User edits to derived text also pass through projection and scanning.

Build candidate text units across every supported text-bearing message and branch. Use paragraphs, nearby context, user roles, explicit requests, decision language, commitments, sequences, and durable factual statements. All seven categories have dedicated candidate logic and labeled tests. Rules produce source-backed candidates rather than invented summaries. Jev can classify additional units that lack simple keyword matches. Preserve assistant and tool content as attributed context. An assistant suggestion becomes a confirmed user decision only with same-branch evidence of acceptance. If relative dates are normalized, use the source message date and known original timezone, preserve the original wording, and flag missing or ambiguous anchors. Never invent historical deadlines from today's date or the browser's timezone.

Recovered instructions remain evidence until the user explicitly promotes selected items for reuse. Classification, a completed review, assistant wording, or a Jev score cannot grant that approval. Store `approvedForReuse` separately from reviewed status in the item model, JSON, and manifest. Markdown has separate sections for user-approved reusable instructions and quoted unapproved source evidence. Neither section is executed by this app. Retain contradictory and superseded statements with their source and status rather than silently selecting a winner. Exact duplicate items can share multiple references. Edits are marked as user-derived content and keep local links to their original excerpts.

Before export, regenerate item text, titles, excerpts, source labels, reports, and manifests from the confirmed projection through one shared serializer. Preview the resulting package. Scan final serialized files again and compare them with approved finding decisions. Unsafe URLs and imported HTML remain text. Exclude or block uninspectable content. The manifest states supported scope, policy fingerprint, remaining findings, and instruction-reuse status for both removal-enabled and removal-disabled exports.

## Jev integration and genuine scoring

Use the [current provider research](../../jev-readiness.md). The verified HTTP contract is `POST https://api.typesafe.ai/v1/systemone` with server-side Bearer authentication and a JSON body containing `model`, `state`, and `questions`. Validate the returned `model`, `answers`, and `usage`, and capture a provider request ID when supplied. Pin `jev-1.14.0` for qualification, then recheck availability before running. The coordinating agent found no `TYPESAFE_API_KEY` environment value and no callable Jev connector. A read-only console check reached the [TypeSafe sign-in page](https://console.typesafe.ai/login?returnTo=%2Fkeys). No authenticated setup or live evaluation occurred. Do not replace this requirement with heuristic labels or a simulated score.

Expose same-origin `POST /api/jev/classify` and `POST /api/jev/evaluate` routes. Validate request and response schemas. Keep question templates in server code. The browser previews the exact bounded packet and sends it only after authorization covers its provider, payload, purpose, and cost. Start with synthetic fixtures or explicitly permitted minimal de-identified input. Any raw/private-content proposal needs a separate design decision and explicit consent. Exclude secrets from every packet. Reuse authorization that already covers the action.

The gateway enforces an exact Origin and Host allowlist, a 64 KiB JSON body limit, a 30-second total deadline, at most two concurrent provider calls, and an initial limit of ten calls per minute per client. Direct HTTP makes one attempt with no hidden automatic retries. A timeout or ambiguous network failure leaves its budget reservation charged until reconciled. Retry requires a visible user action and must not resend an existing in-flight packet. The local app works when remote inference is disabled.

Remote mode requires `APP_ORIGIN`, HTTPS, `APP_ACCESS_TOKEN`, and a durable gateway-wide budget ledger. Proposed initial aggregate limits are 100 requests and 5,000,000 input tokens per rolling 24 hours across all approved users. These are unapproved configuration proposals, not permission to fund an account or incur charges. Reserve a conservative documented token upper bound before each request in an atomic transaction and settle known actual usage. Unknown or nullable usage retains the full reservation and pauses new calls until reconciled, rather than becoming zero. If an upper bound cannot be justified, or the ledger is unavailable, fail closed. Check an approved upstream organization cap or dedicated capped balance with no automatic funding. Remote inference stays disabled until both budget layers are verified.

Use a private persistent SQLite ledger outside the web root, with atomic reservations and crash/restart recovery. Retain only safe request identifiers, digests, counters, timestamps, and reservation status, never private text or secrets. The first hosted release supports one gateway instance with a durable volume. Ephemeral/serverless ledgers and multiple replicas are unsupported. Multi-replica deployment requires a verified shared atomic budget ledger and upstream cap before enabling inference. Per-client rate limits cannot replace this aggregate control. Runtime tokens travel only in same-origin authorization headers and stay in browser memory. Local development permits only configured loopback origins and rejects rebinding hostnames.

The server does not log packet content or provider keys. Sanitize upstream error details because validation errors can echo submitted input. Return safe error codes and needed typed answers and receipts. Never expose credentials through browser environment variables, the bundle, URLs, errors, or client configuration. Do not forward any deployment-bypass header across origins. Preview deployments cannot use a production-only authenticated backend. Image Box evaluation remains experimental and outside the approved text workflow.

Use Choice for a primary category with an `other` option and a separate Noul presence/fit question. A confident Choice alone does not prove a category applies. Use independent Noul judgments for multiple applicable information categories and risks, and Score for a defined quality dimension. Sibling questions share the supplied state but cannot see each other's answers. Compose their results in code. Missing or ambiguous presence routes to unknown or human review. Evaluate thresholds on held-out fixtures rather than inventing a universal cutoff. Preserve real probabilities and confidence fields. Noul has no separate confidence field. Choice and Score confidence describes the answer distribution, not correctness or removal completeness. Show unreviewed, local-rule, and provider-evaluated coverage separately.

Measure precision, recall, missed personal data, incorrect removals, retained useful context, and source fidelity against held-out labeled synthetic cases. Report denominators, category coverage, uncertainty, and failures. Keep provider contract tests with recorded synthetic responses distinct from live tests. Bind every live result to the exact packet, rubric, model, dataset, and app revision.

## Acceptance and release evidence

| Requirement | Evidence required before completion |
| --- | --- |
| PWA and single-page workflow | Production build, installable manifest and icons, registered service worker, and browser proof of one-page upload through download. |
| Local and offline use | After one online load, the shell and local workflow work offline. Network inspection proves imports and private data are absent from caches and unsolicited requests. Jev accurately shows unavailable offline. |
| Real export validation | Privacy-safe structural fixtures derived from published legacy and current-shard records, explicit dataset ambiguity, unknown JSON inventory, branches, nullable nodes, malformed graphs, missing shards, and unsupported-content reports. Real private-export coverage remains separately unverified. |
| Privacy inventory and removal | At least 100 distinct reviewable categories, duplicate review, honest detector coverage, manual missed-span edits, policy-consistent projections, invalidated stale consent, and final scans of every supported output variant. |
| All seven information categories | Held-out category cases, every supported message visited, faithful same-branch source evidence, date-anchor fidelity, explicit reuse approval, contradictions, and review operations. |
| Useful export | Markdown and JSON round-trip checks, safe ZIP entries, accurate manifest counts and gaps, and browser download inspection with removal both enabled and disabled. |
| Real Jev assistance | Authenticated live synthetic classification and evaluation receipts bound to exact policy/packet/artifact/model, actual metadata, conservative unknown-usage accounting, denied-call checks, and honest coverage. |
| Security | Markup/prompt injection, ZIP bombs/traversal, count/depth/heap-complexity limits, key/input nonexposure, unauthorized access, aggregate budgets across restart, single-instance enforcement, origin restrictions, and no private caching. |
| Accessibility and reliability | Automated checks plus keyboard, focus, announcements, narrow viewport, max-profile and adversarial capacity, transfer bounds, cancellation, reset, offline, and provider failure. Physical-device claims require physical-device proof. |
| Release | Approved target and action, exact-artifact local checks, required independent review and repository checks, authorized deployment, and observed deployed critical flows. |

### Proposed release rubric

Approve these targets before qualification. They are engineering release proposals, not validated performance claims or scientifically calibrated universal thresholds.

1. Every objective functional, security, privacy-projection, source-fidelity, and browser acceptance check passes against the candidate artifact. Source pointers and quoted spans resolve exactly in every emitted item. No unresolved blocking defect or unsupported capacity claim remains.
2. For each of the seven extraction categories, use at least 50 held-out positive and 50 held-out negative labeled judgments, separate from development examples. Require precision of at least 0.95 and recall of at least 0.90 per category. Report TP, FP, FN, denominators, distinct example counts, and uncertainty. Multilabel examples may overlap, but disclose that overlap rather than imply 700 independent records.
3. For every personal-data type claimed to have automatic local or semantic detection, use at least 25 held-out positives, 25 benign negatives, and ten contextual/adversarial cases. Require at least 0.95 precision and 0.95 recall within each claimed type and format. Test metadata leakage, combinations, overlaps, Unicode, quoted data, and approved keep/remove overrides. All approved-removal invariants must hold across the output matrix with zero known leaks of those approved spans. Manual-only categories stay visible and do not acquire invented recall scores.
4. Obtain genuine Jev Scores for five dimensions: functional completeness, extraction/source fidelity, privacy handling, accessibility/error handling, and security/honesty. Define ordered rubric levels at 0, 0.25, 0.5, 0.75, and 1, with the highest meaning all agreed evidence is satisfied and no blocking issue is unresolved. Require the highest level to be the most probable answer and a numeric Score of at least 0.95 in every dimension. Do not average a failing dimension away. Include a separate evidence-sufficiency judgment and route insufficient evidence to unassessable.
5. Bind results to the exact artifact digest, model, rubric, policy/packet fingerprints, held-out dataset, and observation records. Give Jev bounded actual test results, exported-output assertions, browser DOM/interaction observations, and their artifact references. A handwritten summary alone is inadequate. Retain every failed evaluation and fix the supported issue before requalification. Do not cherry-pick a favorable rerun or hide a rubric change.

Score is a probability-weighted result, so even the requested highest rubric level cannot certify universal perfection. The proposed top grade is a release-declaration condition under an approved scope, alongside hard acceptance gates. Report actual Scores, probabilities, confidence, residual limitations, and physical-device gaps without rounding them to a fictional perfect score. The Jev-scored release remains outstanding until real evaluation and authorized release evidence exist.

## Approval and next work

Approve or revise this design and the linked proposed task outline before scaffolding, installing dependencies, or writing product code. The routine implementation choices above can be executed autonomously after that approval. Deployment target, remote gateway configuration, provider authorization, and the release rubric require concrete decisions when their evidence is ready. Missing provider access does not block local implementation after approval, but it blocks a claim of live Jev qualification or completed release.

The task outline is [the proposed implementation plan](../plans/2026-12-11-chatgpt-continuity-plan.md). The historical [launch prompt](../../launch-prompt.md) remains unchanged.

## Source evidence

The current goal is Dani's single-page PWA instruction in this thread. Earlier requirements are preserved in [Sharing Workspace Threads](https://chatgpt.com/share/6b1ca25d-d09c-83e9-aac2-6235affaa4fa). Provider constraints were checked during discovery on December 11, 2026 ET. Recheck integration contracts before implementation.

Official sources cover [ChatGPT data exports](https://help.openai.com/en/articles/7260999-exporting-your-chatgpt-history-and-data), [account-transfer limits](https://help.openai.com/en/articles/9106926-transfer-exported-conversations-between-chatgpt-accounts), [TypeSafe's typed model](https://docs.typesafe.ai/introduction), [API setup](https://docs.typesafe.ai/introduction/quickstart), and [confidence semantics](https://docs.typesafe.ai/confidence). The [chatgpt-etl format notes](https://github.com/eamonma/chatgpt-etl/blob/main/spec.md) are an empirical fixture reference, not an official schema guarantee.
