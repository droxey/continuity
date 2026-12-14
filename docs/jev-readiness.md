# Jev readiness for the ChatGPT export importer

Local implementation can proceed. A live Jev score requires an authorized TypeSafe organization and its API key in the server environment. As of December 12, 2026 ET, `TYPESAFE_API_KEY` is unset in the local environment and no live evaluation has run. Reuse an existing key from [TypeSafe API keys](https://console.typesafe.ai/keys) and inject it as a runtime secret when the evaluator is ready. The authenticated [TypeSafe Playground](https://console.typesafe.ai/playground) is a separate browser surface. The published access paths did not establish an in-ChatGPT Playground. Check the key's organization balance only if access or billing fails. [Quick start](https://docs.typesafe.ai/introduction/quickstart.md), [TypeSafe billing help](https://help.typesafe.ai/articles/5505198974-what-s-a-402-error-and-how-can-i-add-more-credits)

## Current release gate

Dani authorized deployment on CapRover at `bots.ac`. The production app URL is not selected, and the [CapRover dashboard](https://captain.dev.bots.ac) still needs an interactive sign-in. Production requires an exact HTTPS `APP_ORIGIN`, `APP_BASIC_AUTH_USER`, and `APP_BASIC_AUTH_PASSWORD` of at least 16 characters. Keep access credentials and `TYPESAFE_API_KEY` in the CapRover environment, not in source or chat.

The server now has an evaluation route, but it is disabled unless `JEV_EVALUATION_ENABLED=true`. Its typed results remain proposed assessments. Do not treat them as qualification until the rubric is approved, held-out evaluation data is prepared and the authorized live provider response is recorded. Jev settings also require `APP_ACCESS_TOKEN`, `JEV_ENABLED=true`, confirmed upstream and input caps, single-instance and persistent-volume checks, finite request and token limits, and a persistent `JEV_LEDGER_PATH`. These configuration flags do not replace verification of the underlying caps or storage.

## Implement the provider adapter

Send UTF-8 JSON to `POST https://api.typesafe.ai/v1/systemone` with `Authorization: Bearer <server key>` and `Content-Type: application/json`. Supply `model`, `state` (string, object, or array), and a nonempty `questions` object keyed by stable application IDs. Each question has a `type` and the `instructions` and `criteria` it needs. The response includes `model`, typed `answers` under the original keys, and `usage.input_tokens` and `usage.output_tokens`. Capture `x-typesafe-request-id` when present. Pin `jev-1.14.0` for qualification so future alias changes can't affect comparisons. [System One API](https://docs.typesafe.ai/api/system-one.md), [OpenAPI](https://api.typesafe.ai/openapi.json), [Models](https://docs.typesafe.ai/models.md), [Request ID](https://docs.typesafe.ai/sdk/javascript/api/interfaces/WithResponse.md)

| Question | Input and output | Importer use |
| --- | --- | --- |
| Choice | Named options in `criteria` (up to 255). Returns `choice`, `probabilities`, and `confidence`. | Pick a primary category. Ask a companion Noul whether any category fits. Allow unknown and manual correction. |
| Score | Descriptive ordered levels in `criteria` (up to 10). Returns a probability-weighted `score`, `legend`, `probabilities`, and `confidence`. | Rate one quality dimension, such as how well a candidate preserves the source instruction. |
| Noul | A yes/no instruction with optional `criteria.true` and `criteria.false`. Returns `noul`, the probability of yes. | Ask one question per independent label or possible failure. Near 0.5 signals uncertainty. |
| Box | Locates a region in an image and returns normalized edges and nullable confidence. Requires Jev 1.14 and the experimental `TypeSafe-Danger-Zone-Images: true` header. | Keep attachment handling local unless image evaluation is separately in scope. |

Choice and Score confidence measures how concentrated the probabilities are. Report it with the answer and the options or levels. Establish actual correctness and calibration on labeled examples. Jev answers typed questions. A Choice can return high confidence even when every option is a poor fit. Put the category definitions in the shared state so the companion Noul can evaluate them independently. Let local extraction supply verbatim spans and source references. [Companion Noul](https://docs.typesafe.ai/patterns/companion-noul.md), [Choice](https://docs.typesafe.ai/primitives/choice.md), [Score](https://docs.typesafe.ai/primitives/score.md), [Noul](https://docs.typesafe.ai/primitives/noul.md), [Box](https://docs.typesafe.ai/primitives/box.md), [Confidence](https://docs.typesafe.ai/confidence.md)

Keep passages small and group independent questions over the same passage. Default context is 64k tokens for state plus all questions and 32k for state plus any one question. There is no independent question count cap. The long-context opt-in raises both limits to 262k. The HTTP body limit is 32 MiB, and each of state, instructions, and criteria supports up to 64 nested levels. Keep rate budgets below the key's organization limits. The published price is $0.042 per million input tokens. [Models and limits](https://docs.typesafe.ai/models.md), [Request rules and errors](https://docs.typesafe.ai/api/errors.md), [Organization rate limits](https://console.typesafe.ai/rate-limits)

Use server-side HTTP for the initial adapter. If adopting `@typesafe-ai/sdk`, use Node.js 22 or newer. Direct TypeScript execution in the quick start uses Node.js 22.18 or newer. The SDK defaults to 10 seconds per attempt and two retries. Set an end-to-end deadline with an abort signal and an explicit retry budget. Honor `Retry-After` within that budget. Surface invalid credentials, depleted credits, malformed requests, and overlong context as distinct outcomes. Handle nullable SDK token counts as unknown. Keep request and response bodies out of logs. A validation error can include part of the rejected input. [JavaScript SDK](https://docs.typesafe.ai/sdk/javascript.md), [SDK configuration](https://docs.typesafe.ai/sdk/javascript/api/interfaces/TypeSafeClientConfig.md), [SDK retry policy](https://docs.typesafe.ai/sdk/javascript/api/interfaces/RetryPolicy.md), [SDK usage fields](https://docs.typesafe.ai/sdk/javascript/api/interfaces/Usage.md), [Validation schema](https://api.typesafe.ai/openapi.json)

## Keep imports local and verify the result

1. Parse and inspect the archive on-device. Validate the schema and source references. Show privacy findings and the proposed removals before exporting or sending any excerpt. Scan the finished artifact, including metadata and manifest entries. Ask Jev about the smallest relevant state, using reviewed excerpts only if consent covers the provider, payload, and cost. Start with synthetic fixtures. TypeSafe documents its data-handling terms and an enterprise zero-retention option. [State](https://docs.typesafe.ai/concepts/state.md), [TypeSafe legal](https://docs.typesafe.ai/legal.md)
2. Use a local evaluation process with the key in its environment. If remote Jev evaluation ships later, use an authenticated server endpoint with per-user limits, bounded payloads, fixed question templates, and a spend cap. Store no key in the browser bundle, service worker, or client storage. Keep excerpts out of service logs. [SDK browser and logging settings](https://docs.typesafe.ai/sdk/javascript/api/interfaces/TypeSafeClientConfig.md)
3. Validate candidates in code before asking Jev about semantics. Compare each extracted instruction to its source. Use independent Noul checks for missing evidence, changed meaning, and residual personal data. Route conflicting or uncertain findings to review. Generate candidate spans locally, then ask Jev to select or grade them. A candidate the local pass misses cannot be recovered by Choice. Borrow source comparison from the citation cookbook and per-rule checks from TypeSafe's SDE cascade. [Citation checks](https://docs.typesafe.ai/cookbooks/citation_check.md), [Verify answers](https://docs.typesafe.ai/cookbooks/verify_llm_outputs.md), [SDE cascade](https://docs.typesafe.ai/cookbooks/sde_cascade.md), [Candidate-first extraction](https://docs.typesafe.ai/cookbooks/pre_parsed_value_extraction_cookbook.md)
4. Preserve relative task dates as written. When the source supplies a reliable date and time zone, resolve the date in code from that source. Flag missing or ambiguous anchors for review. [Date extraction](https://docs.typesafe.ai/cookbooks/date_extraction_cookbook.md)

## Collect release evidence with synthetic fixtures

Use versioned, labeled fixtures separate from any examples used to tune the questions. Keep variants of the same source conversation in the same split so a near duplicate cannot appear in both tuning and release fixtures. [Held-out fixture design](https://docs.typesafe.ai/cookbooks/autoresearch_feature_discovery.md) Cover metadata, instructions, preferences, projects, decisions, tasks, workflows, and knowledge. Include seeded data in message bodies, titles, metadata, and exported artifacts. Include ambiguous sources, case variations, overlapping categories, and content that tries to issue new instructions.

| Quality area | Deterministic check | Jev judgment |
| --- | --- | --- |
| Metadata | Required fields and resolvable source pointers. | Score project or topic labeling as missing or wrong (0), partially supported (1), or supported by the source (2). |
| Privacy | Count missed seeded identifiers, false removals, and residual identifiers in the final export. | Noul for each residual category under test. Score intent preservation as materially changed (0), partly preserved (1), or preserved (2). |
| Extraction | Compare output to labeled spans and verify exact quotes, authorship, and provenance. | Choice for primary category. Score evidence support as unsupported or contradicted (0), partial (1), or fully supported (2). |

Report detection precision and recall with counts and denominators. Record incorrect removals, residual data, preserved context, category coverage, calibration, and missing or failed responses separately. Repeat identical requests for a small fixture subset to measure stability. Use held-out labels to measure correctness and to check thresholds chosen on separate tuning fixtures. A privacy failure takes precedence over average scores. [Question tuning](https://docs.typesafe.ai/cookbooks/question_tuning.md), [Repeatability](https://docs.typesafe.ai/cookbooks/consistency_choice_cookbook.md), [Composite scoring](https://docs.typesafe.ai/patterns/composite-scoring.md), [Model failure modes](https://docs.typesafe.ai/model-jaggedness.md)

Each live run should record the time with zone, build and fixture hashes, rubric version, requested and returned model IDs, successful request IDs when provided, input and output tokens, typed answers, and failures. Label all local rules and fixtures explicitly. Mark the provider result unavailable until an authenticated request succeeds. Preserve the original provider distributions without including credentials or private export content.

## Documentation coverage on December 11, 2026 ET

Fetched all 151 pages in the [official index](https://docs.typesafe.ai/llms.txt), the [OpenAPI spec](https://api.typesafe.ai/openapi.json), and the [optional blog landing page](https://typesafe.ai/blog). All 151 indexed pages were accessible and reviewed at the depth shown below.

- **Integration detail (45 pages).** Reviewed guidance and examples for the API contract, provider design, and evaluation workflow.
- **SDK reference (67 pages).** Checked class and method signatures, field meanings, and behavior unique to each page. Read inherited error fields, duplicate type definitions, and shared documentation once.
- **Walkthrough review (39 pages).** Re-fetched these pages and reviewed their workflow sections, constraints, and relevant example code paths. Repeated fixtures, recorded results, and plotting code were sampled.

Embedded notebooks were reviewed as documentation. Notebook execution, linked files, and blog articles were outside the index review. The unindexed v1 migration guide linked by the installed skill returned HTTP 404. The live v1 System One reference and OpenAPI spec document the current endpoint. The authenticated account and live API behavior remain unverified.

<details>
<summary>Indexed documentation pages</summary>

- [Introduction](https://docs.typesafe.ai/introduction.md) (integration detail)
- [Quick start](https://docs.typesafe.ai/introduction/quickstart.md) (integration detail)
- [Jev with coding agents](https://docs.typesafe.ai/introduction/coding-agents.md) (integration detail)
- [Use cases](https://docs.typesafe.ai/concepts/use-case-map.md) (walkthrough review)
- [System One](https://docs.typesafe.ai/concepts/system-one.md) (integration detail)
- [State](https://docs.typesafe.ai/concepts/state.md) (integration detail)
- [Primitives (Questions)](https://docs.typesafe.ai/primitives.md) (integration detail)
- [Choice](https://docs.typesafe.ai/primitives/choice.md) (integration detail)
- [Score](https://docs.typesafe.ai/primitives/score.md) (integration detail)
- [Noul](https://docs.typesafe.ai/primitives/noul.md) (integration detail)
- [Box](https://docs.typesafe.ai/primitives/box.md) (walkthrough review)
- [Advanced: structure](https://docs.typesafe.ai/primitives/advanced.md) (integration detail)
- [Images](https://docs.typesafe.ai/images.md) (integration detail)
- [Confidence](https://docs.typesafe.ai/confidence.md) (integration detail)
- [How to build with TypeSafe](https://docs.typesafe.ai/concepts/how-to-build-with-system-one.md) (integration detail)
- [AI primer](https://docs.typesafe.ai/introduction/machine-learning-primer.md) (walkthrough review)
- [Patterns](https://docs.typesafe.ai/patterns.md) (integration detail)
- [Speculative fan-out](https://docs.typesafe.ai/patterns/fan-out.md) (integration detail)
- [Screen with a Noul first](https://docs.typesafe.ai/patterns/noul-screen.md) (integration detail)
- [Companion Noul](https://docs.typesafe.ai/patterns/companion-noul.md) (integration detail)
- [Routing by confidence](https://docs.typesafe.ai/patterns/confidence-routing.md) (integration detail)
- [Routing by probability](https://docs.typesafe.ai/patterns/probability-routing.md) (integration detail)
- [Composite scoring](https://docs.typesafe.ai/patterns/composite-scoring.md) (integration detail)
- [Cookbooks](https://docs.typesafe.ai/cookbooks.md) (walkthrough review)
- [Function calling](https://docs.typesafe.ai/cookbooks/function_calling.md) (walkthrough review)
- [Skill suggestion](https://docs.typesafe.ai/cookbooks/skill_suggestion.md) (walkthrough review)
- [Guardrails for LLMs](https://docs.typesafe.ai/cookbooks/llm_guardrails.md) (walkthrough review)
- [Double-checking citations](https://docs.typesafe.ai/cookbooks/citation_check.md) (integration detail)
- [Verifying LLM answers against their source](https://docs.typesafe.ai/cookbooks/verify_llm_outputs.md) (integration detail)
- [Classifying RAG passages](https://docs.typesafe.ai/cookbooks/classifying_rag_passages.md) (integration detail)
- [Simple memory system](https://docs.typesafe.ai/cookbooks/basic_memory.md) (walkthrough review)
- [Hierarchical classification](https://docs.typesafe.ai/cookbooks/hierarchical_classification.md) (walkthrough review)
- [Classification using confidence](https://docs.typesafe.ai/cookbooks/classification_using_confidence.md) (integration detail)
- [Twitch chat filter](https://docs.typesafe.ai/cookbooks/twitch_chat_filter.md) (walkthrough review)
- [SDE cascade](https://docs.typesafe.ai/cookbooks/sde_cascade.md) (integration detail)
- [Date extraction](https://docs.typesafe.ai/cookbooks/date_extraction_cookbook.md) (walkthrough review)
- [Pre-parsed value extraction](https://docs.typesafe.ai/cookbooks/pre_parsed_value_extraction_cookbook.md) (integration detail)
- [Structure recovery](https://docs.typesafe.ai/cookbooks/autoformat.md) (walkthrough review)
- [Shopping cart](https://docs.typesafe.ai/cookbooks/cart_from_primitives.md) (walkthrough review)
- [Reading a scanned vaccination record](https://docs.typesafe.ai/cookbooks/reading_scanned_documents.md) (walkthrough review)
- [OCR confidence and bounding boxes](https://docs.typesafe.ai/cookbooks/ocr_confidence_bounding_boxes.md) (walkthrough review)
- [Feeder-cam visit log](https://docs.typesafe.ai/cookbooks/feeder_watch.md) (walkthrough review)
- [Re-ranking](https://docs.typesafe.ai/cookbooks/rerank_typesafe.md) (walkthrough review)
- [Infinite cardinality choice](https://docs.typesafe.ai/cookbooks/infinite_cardinality_choice.md) (walkthrough review)
- [Line-by-line search](https://docs.typesafe.ai/cookbooks/semantic_find.md) (integration detail)
- [Knowledge graph entity alignment](https://docs.typesafe.ai/cookbooks/entity_alignment.md) (walkthrough review)
- [Intelliprompter](https://docs.typesafe.ai/cookbooks/intelliprompter.md) (walkthrough review)
- [Self-consistency: choices](https://docs.typesafe.ai/cookbooks/consistency_choice_cookbook.md) (integration detail)
- [Self-consistency: nouls](https://docs.typesafe.ai/cookbooks/consistency_noul_cookbook.md) (integration detail)
- [Parallel questions](https://docs.typesafe.ai/cookbooks/parallel_questions.md) (integration detail)
- [Autoresearch feature discovery](https://docs.typesafe.ai/cookbooks/autoresearch_feature_discovery.md) (walkthrough review)
- [Integrations](https://docs.typesafe.ai/integrations.md) (walkthrough review)
- [LangChain quickstart](https://docs.typesafe.ai/cookbooks/langchain_quickstart.md) (walkthrough review)
- [Tool-call safety gate](https://docs.typesafe.ai/cookbooks/langchain_safety_gate.md) (walkthrough review)
- [Pydantic AI quickstart](https://docs.typesafe.ai/cookbooks/pydantic_ai_quickstart.md) (walkthrough review)
- [Banking assistant](https://docs.typesafe.ai/cookbooks/pydantic_ai_banking_assistant.md) (walkthrough review)
- [DSPy quickstart](https://docs.typesafe.ai/cookbooks/dspy_quickstart.md) (walkthrough review)
- [Question tuning](https://docs.typesafe.ai/cookbooks/question_tuning.md) (integration detail)
- [n8n quickstart](https://docs.typesafe.ai/cookbooks/n8n_quickstart.md) (walkthrough review)
- [Support inbox triage](https://docs.typesafe.ai/cookbooks/n8n_support_triage.md) (walkthrough review)
- [Made with Jev](https://docs.typesafe.ai/demos.md) (walkthrough review)
- [Airbnb listing search in Google Sheets](https://docs.typesafe.ai/demos/airbnb-listing-search.md) (walkthrough review)
- [Smart home assistant demo](https://docs.typesafe.ai/demos/smart-home.md) (walkthrough review)
- [Content audits with Jev](https://docs.typesafe.ai/demos/content-audit.md) (walkthrough review)
- [Models](https://docs.typesafe.ai/models.md) (integration detail)
- [Agent skill](https://docs.typesafe.ai/agent-skill.md) (walkthrough review)
- [Legal](https://docs.typesafe.ai/legal.md) (integration detail)
- [Model jaggedness](https://docs.typesafe.ai/model-jaggedness.md) (integration detail)
- [Model changelog](https://docs.typesafe.ai/changelog.md) (integration detail)
- [System One](https://docs.typesafe.ai/api/system-one.md) (integration detail)
- [List models](https://docs.typesafe.ai/api/list-models.md) (integration detail)
- [Request rules and errors](https://docs.typesafe.ai/api/errors.md) (integration detail)
- [Client SDKs](https://docs.typesafe.ai/sdk.md) (integration detail)
- [TypeSafe Python SDK](https://docs.typesafe.ai/sdk/python.md) (walkthrough review)
- [Basic usage](https://docs.typesafe.ai/sdk/python/usage/basic.md) (walkthrough review)
- [Advanced usage](https://docs.typesafe.ai/sdk/python/usage/advanced.md) (integration detail)
- [Changelog](https://docs.typesafe.ai/sdk/python/changelog.md) (walkthrough review)
- [API reference](https://docs.typesafe.ai/sdk/python/api.md) (walkthrough review)
- [Asynchronous client](https://docs.typesafe.ai/sdk/python/api/clients/async.md) (SDK reference)
- [Synchronous client](https://docs.typesafe.ai/sdk/python/api/clients/sync.md) (SDK reference)
- [Questions](https://docs.typesafe.ai/sdk/python/api/types/questions.md) (SDK reference)
- [Assets](https://docs.typesafe.ai/sdk/python/api/types/assets.md) (SDK reference)
- [Answers and responses](https://docs.typesafe.ai/sdk/python/api/types/responses.md) (SDK reference)
- [Retries](https://docs.typesafe.ai/sdk/python/api/retries.md) (SDK reference)
- [Common types](https://docs.typesafe.ai/sdk/python/api/types/common.md) (SDK reference)
- [Exceptions](https://docs.typesafe.ai/sdk/python/api/exceptions.md) (SDK reference)
- [Constants](https://docs.typesafe.ai/sdk/python/api/constants.md) (SDK reference)
- [JavaScript SDK](https://docs.typesafe.ai/sdk/javascript.md) (integration detail)
- [Changelog](https://docs.typesafe.ai/sdk/javascript/changelog.md) (integration detail)
- [API reference](https://docs.typesafe.ai/sdk/javascript/api.md) (walkthrough review)
- [Class: APIConnectionError](https://docs.typesafe.ai/sdk/javascript/api/classes/APIConnectionError.md) (SDK reference)
- [Class: APIError](https://docs.typesafe.ai/sdk/javascript/api/classes/APIError.md) (SDK reference)
- [Class: APIPromise<T>](https://docs.typesafe.ai/sdk/javascript/api/classes/APIPromise.md) (SDK reference)
- [Class: APITimeoutError](https://docs.typesafe.ai/sdk/javascript/api/classes/APITimeoutError.md) (SDK reference)
- [Class: APIUserAbortError](https://docs.typesafe.ai/sdk/javascript/api/classes/APIUserAbortError.md) (SDK reference)
- [Class: AuthenticationError](https://docs.typesafe.ai/sdk/javascript/api/classes/AuthenticationError.md) (SDK reference)
- [Class: BadRequestError](https://docs.typesafe.ai/sdk/javascript/api/classes/BadRequestError.md) (SDK reference)
- [Class: Image](https://docs.typesafe.ai/sdk/javascript/api/classes/Image.md) (SDK reference)
- [Class: InternalServerError](https://docs.typesafe.ai/sdk/javascript/api/classes/InternalServerError.md) (SDK reference)
- [Class: NotFoundError](https://docs.typesafe.ai/sdk/javascript/api/classes/NotFoundError.md) (SDK reference)
- [Class: PermissionDeniedError](https://docs.typesafe.ai/sdk/javascript/api/classes/PermissionDeniedError.md) (SDK reference)
- [Class: RateLimitError](https://docs.typesafe.ai/sdk/javascript/api/classes/RateLimitError.md) (SDK reference)
- [Class: TypeSafeClient](https://docs.typesafe.ai/sdk/javascript/api/classes/TypeSafeClient.md) (SDK reference)
- [Class: TypeSafeError](https://docs.typesafe.ai/sdk/javascript/api/classes/TypeSafeError.md) (SDK reference)
- [Class: UnprocessableEntityError](https://docs.typesafe.ai/sdk/javascript/api/classes/UnprocessableEntityError.md) (SDK reference)
- [Interface: BoxCoordinates](https://docs.typesafe.ai/sdk/javascript/api/interfaces/BoxCoordinates.md) (SDK reference)
- [Interface: BoxQuestion](https://docs.typesafe.ai/sdk/javascript/api/interfaces/BoxQuestion.md) (SDK reference)
- [Interface: BoxResponse](https://docs.typesafe.ai/sdk/javascript/api/interfaces/BoxResponse.md) (SDK reference)
- [Interface: ChoiceQuestion<T>](https://docs.typesafe.ai/sdk/javascript/api/interfaces/ChoiceQuestion.md) (SDK reference)
- [Interface: ChoiceResponse<T>](https://docs.typesafe.ai/sdk/javascript/api/interfaces/ChoiceResponse.md) (SDK reference)
- [Interface: Logger](https://docs.typesafe.ai/sdk/javascript/api/interfaces/Logger.md) (SDK reference)
- [Interface: ModelCard](https://docs.typesafe.ai/sdk/javascript/api/interfaces/ModelCard.md) (SDK reference)
- [Interface: Models](https://docs.typesafe.ai/sdk/javascript/api/interfaces/Models.md) (SDK reference)
- [Interface: NoulQuestion](https://docs.typesafe.ai/sdk/javascript/api/interfaces/NoulQuestion.md) (SDK reference)
- [Interface: NoulResponse](https://docs.typesafe.ai/sdk/javascript/api/interfaces/NoulResponse.md) (SDK reference)
- [Interface: Questions](https://docs.typesafe.ai/sdk/javascript/api/interfaces/Questions.md) (SDK reference)
- [Interface: RequestOptions](https://docs.typesafe.ai/sdk/javascript/api/interfaces/RequestOptions.md) (SDK reference)
- [Interface: RetryPolicy](https://docs.typesafe.ai/sdk/javascript/api/interfaces/RetryPolicy.md) (integration detail)
- [Interface: ScoreQuestion<T>](https://docs.typesafe.ai/sdk/javascript/api/interfaces/ScoreQuestion.md) (SDK reference)
- [Interface: ScoreResponse<T>](https://docs.typesafe.ai/sdk/javascript/api/interfaces/ScoreResponse.md) (SDK reference)
- [Interface: SystemOneRequest<Q>](https://docs.typesafe.ai/sdk/javascript/api/interfaces/SystemOneRequest.md) (SDK reference)
- [Interface: SystemOneResult<Q>](https://docs.typesafe.ai/sdk/javascript/api/interfaces/SystemOneResult.md) (SDK reference)
- [Interface: TextWithAssets](https://docs.typesafe.ai/sdk/javascript/api/interfaces/TextWithAssets.md) (SDK reference)
- [Interface: TypeSafeClientConfig](https://docs.typesafe.ai/sdk/javascript/api/interfaces/TypeSafeClientConfig.md) (integration detail)
- [Interface: Usage](https://docs.typesafe.ai/sdk/javascript/api/interfaces/Usage.md) (SDK reference)
- [Interface: WithResponse<T>](https://docs.typesafe.ai/sdk/javascript/api/interfaces/WithResponse.md) (integration detail)
- [Type Alias: Asset](https://docs.typesafe.ai/sdk/javascript/api/type-aliases/Asset.md) (SDK reference)
- [Type Alias: ChoiceCriteria](https://docs.typesafe.ai/sdk/javascript/api/type-aliases/ChoiceCriteria.md) (SDK reference)
- [Type Alias: Compression](https://docs.typesafe.ai/sdk/javascript/api/type-aliases/Compression.md) (SDK reference)
- [Type Alias: ContentValue](https://docs.typesafe.ai/sdk/javascript/api/type-aliases/ContentValue.md) (SDK reference)
- [Type Alias: Description](https://docs.typesafe.ai/sdk/javascript/api/type-aliases/Description.md) (SDK reference)
- [Type Alias: EntryType](https://docs.typesafe.ai/sdk/javascript/api/type-aliases/EntryType.md) (SDK reference)
- [Type Alias: EnvVar](https://docs.typesafe.ai/sdk/javascript/api/type-aliases/EnvVar.md) (SDK reference)
- [Type Alias: Fetch](https://docs.typesafe.ai/sdk/javascript/api/type-aliases/Fetch.md) (SDK reference)
- [Type Alias: JsonValue](https://docs.typesafe.ai/sdk/javascript/api/type-aliases/JsonValue.md) (SDK reference)
- [Type Alias: LogLevel](https://docs.typesafe.ai/sdk/javascript/api/type-aliases/LogLevel.md) (SDK reference)
- [Type Alias: Question](https://docs.typesafe.ai/sdk/javascript/api/type-aliases/Question.md) (SDK reference)
- [Type Alias: ResultFor<T>](https://docs.typesafe.ai/sdk/javascript/api/type-aliases/ResultFor.md) (SDK reference)
- [Type Alias: ScoreCriteria](https://docs.typesafe.ai/sdk/javascript/api/type-aliases/ScoreCriteria.md) (SDK reference)
- [Type Alias: ScoreLegend<T>](https://docs.typesafe.ai/sdk/javascript/api/type-aliases/ScoreLegend.md) (SDK reference)
- [Type Alias: ScoreOf<T>](https://docs.typesafe.ai/sdk/javascript/api/type-aliases/ScoreOf.md) (SDK reference)
- [Type Alias: SentContent<T>](https://docs.typesafe.ai/sdk/javascript/api/type-aliases/SentContent.md) (SDK reference)
- [Variable: ENV](https://docs.typesafe.ai/sdk/javascript/api/variables/ENV.md) (SDK reference)
- [Variable: LOG_LEVELS](https://docs.typesafe.ai/sdk/javascript/api/variables/LOG_LEVELS.md) (SDK reference)
- [Variable: noul](https://docs.typesafe.ai/sdk/javascript/api/variables/noul.md) (SDK reference)
- [Variable: score](https://docs.typesafe.ai/sdk/javascript/api/variables/score.md) (SDK reference)
- [Variable: VERSION](https://docs.typesafe.ai/sdk/javascript/api/variables/VERSION.md) (SDK reference)
- [Variable: withAssets](https://docs.typesafe.ai/sdk/javascript/api/variables/withAssets.md) (SDK reference)
- [Function: box()](https://docs.typesafe.ai/sdk/javascript/api/functions/box.md) (SDK reference)
- [Function: choice()](https://docs.typesafe.ai/sdk/javascript/api/functions/choice.md) (SDK reference)
- [Function: image()](https://docs.typesafe.ai/sdk/javascript/api/functions/image.md) (SDK reference)

</details>

