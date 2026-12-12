# ChatGPT Continuity PWA Implementation Plan

> Use the Superpowers execution and test-driven development workflows. Astra gave local development a GO. Dani authorized the start: “If the subagent says that it's a go and we're ready to build and plan, then you can get started without my approval.”

The goal is to deliver the requested single-page PWA, including real Jev qualification and an authorized, verified release. The architecture uses browser workers for local import and analysis, React for review, and a same-origin Node gateway for server-held Jev credentials. The proposed stack is TypeScript, React, Vite, Node 24, a bounded ZIP library, Vitest, and Playwright.

Read the [proposed design](../specs/2026-12-11-chatgpt-continuity-design.md) with this outline. A complete implementation requires every acceptance row in that design. Local success cannot substitute for live Jev evidence or deployed-flow proof.

## Global constraints

1. Preserve existing work, applicable instructions, and historical `docs/launch-prompt.md`. Back up files before edits. Work on the approved local implementation.
2. Follow the root `AGENTS.md` and preserve the parent instructions. Use a descriptive `feat/` branch and publish phase pull requests to Dani's chosen private repository, `droxey/chatgpt-continuity-muse`. Dani authorized deployment to CapRover on `bots.ac` when the app is ready. The exact hostname, gateway credentials, HTTPS configuration, rollback, and live Jev qualification still need verification.
3. Keep imports local, originals read-only, and the working session ephemeral. Keep heavy source data in the worker. Derived views, extraction, packets, previews, and exports consume one confirmed privacy projection and rescan. Never cache private content, tokens, or API responses in the service worker. Keep provider credentials server-side.
4. For each behavior task, run the focused test and observe the expected failure before implementation. Implement the smallest complete behavior, rerun it, and refactor without losing the proof. Do not write busywork tests for prose.
5. Use fresh subagents with the ownership boundaries below. Commit only when authorized and only owned changes after focused checks and self-review. Run one independent whole-diff review before publication, with repository CodeRabbit and build-skip rules. Never claim an unrun test or provider evaluation passed.

## Shared interfaces and file ownership

| Owner | Files | Contract |
| --- | --- | --- |
| Core pipeline | `src/domain/types.ts`, `src/core/`, `src/workers/analysis.worker.ts`, `tests/fixtures/` | `readExport(files, limits, progress, signal)` retains an `ImportBundle` in the worker. `validateBundle(bundle)` returns `ValidationReport`. `extractItems(view, report)` consumes `ProjectedView` and returns source-backed `ExtractedItem[]`. Page queries return bounded results rather than the full bundle. |
| Privacy and package | `src/privacy/`, `src/export/` | `scanPrivacy(bundle, catalog)` returns `PrivacyFinding[]`. `projectPrivacy(source, policy)` returns `ProjectedView` with fingerprint and span mapping. `buildPackage(reviewedState, options)` consumes the current projection and returns files plus `ContinuityPackage` manifest. |
| Frontend | `src/App.tsx`, `src/ui/`, `src/styles/`, `src/state/` | Consumes domain types and worker messages. Owns stage gates, review state, semantic-packet preview, and download controls. Does not import server modules. |
| Server and PWA | `server/`, `public/`, `src/jev/`, build/PWA configuration | `classifyCandidates(request, signal)` returns typed results and `JevReceipt`. Serves safe static assets and protected provider routes. |
| Integration and QA | `tests/e2e/`, browser configuration, evidence and setup docs | Proves complete flows and release gates against the current artifact. Does not change another owner's module without coordination. |

Agree on the types in Task 1 before parallel work. Run Tasks 2 through 6 in the core lane, Tasks 7 through 9 in the interface lane, and Tasks 10 and 11 in the server/PWA lane when their stated dependencies are available. Tasks 12 through 15 integrate those lanes. Avoid parallel edits to shared types and package configuration.

## Acceptance checks

These checks define the requested release outcome. Each needs evidence against the candidate artifact.

- AC-01: Validate a ChatGPT export, report structural and coverage problems, and preserve branch and message references. Exercise published legacy and current formats, ambiguous and malformed inputs, unknown JSON, missing shards, and unsupported content. Verify private export compatibility with a separate authorized real export. #ac-01-validate-a-chatgpt-export-report-structura — integration
- AC-02: Let users review privacy findings, edit missed spans, choose removal settings, and inspect their effect. Check the 100-category inventory, honest detector coverage, stale consent invalidation, and final scans of every output format with removal enabled and disabled. #ac-02-let-users-review-privacy-findings-edit-mis — e2e
- AC-03: Recover instructions, preferences, project context, decisions, tasks, workflows, and knowledge for review. Check all seven categories on held-out cases, message visitation, faithful branch and date references, contradictions, review controls, and explicit approval before instruction reuse. #ac-03-recover-instructions-preferences-project-c — integration
- AC-04: Export a reviewable continuity package with source references, omissions, and coverage limits. Check Markdown and JSON round trips, safe ZIP entries, reference resolution, manifest counts, privacy scans, and browser downloads. #ac-04-export-a-reviewable-continuity-package-wit — e2e
- AC-05: Run the single-page app from upload through download. Verify the production build, manifest, icons, service worker, offline use after an online load, network and cache privacy, keyboard and focus, announcements, narrow layout, limits, cancellation, reset, and safe provider failure. #ac-05-run-the-single-page-app-from-upload-throug — e2e
- AC-06: Qualify Jev classification with authorized live synthetic requests and the approved rubric. Record genuine receipts tied to the exact artifact, model, rubric, policy, packet, held-out datasets, and observations. Include category and privacy results, denied calls, and conservative budget accounting. #ac-06-qualify-jev-classification-with-authorized — agent-evaluation
- AC-07: Release the exact qualified artifact on CapRover at `bots.ac`. Record the HTTPS URL and revision. Verify health, the deployed critical flow, origin and access restrictions, persistent single-instance budgets, exact-artifact local checks, and required independent review. #ac-07-release-the-exact-qualified-artifact-on-ca — manual

The design's numeric release thresholds remain proposals and are not approved. Do not report qualification by meeting them until the rubric is approved and genuine evaluation evidence exists.

## Task 1. Establish the approved project and contracts

### Plan

- [x] Confirm design and plan approval, inspect current files, create root instructions as required, and create the local branch. #confirm-design-and-plan-approval-inspect-current

### Build

- [x] Own `package.json`, the lockfile, TypeScript/Vite/Vitest configuration, `src/domain/types.ts`, and minimal test setup. Pin compatible versions using the verified Node 24 environment. #own-package-json-the-lockfile-typescript-vite-vi
- [ ] Write a failing domain-contract smoke test, then add the minimal compileable project and shared types. Define every design type, explicit `approvedForReuse` status, policy/packet fingerprints, worker-owned handles, and bounded typed page/progress messages. #write-a-failing-domain-contract-smoke-test-then-

### Test

- [ ] Add scripts for `dev`, `build`, `typecheck`, `test`, and `test:e2e`. Verify the configuration and record the initial expected failure and green run. #add-scripts-for-dev-build-typecheck-test-and-tes

```sh
npm run typecheck
```

## Task 2. Read bounded legacy and sharded exports

### Build

- [ ] Own `src/core/import.ts`, `src/core/import.test.ts`, and source-compatible fixtures. Derive privacy-safe structural fixtures from actual published legacy and current-shard records with source/transformation notes. Label generated adversarial cases separately and genuine private-export compatibility unverified until tested. #own-src-core-import-ts-src-core-import-test-ts-a
- [x] Implement `readExport` with incremental accounting, pre-parse structural budgets, and explicit dataset selection. Never inflate ancillary HTML or attachments or merge ambiguous roots automatically. Produce a complete supplied-file inventory and recovery errors. #implement-readexport-with-incremental-accounting

### Test

- [ ] Cover direct JSON, all numeric shards, safe paths, unknown JSON inventory, mixed roots, legacy-plus-shard ambiguity, duplicate names, malformed/encrypted ZIPs, traversal, declared-size lies, decompression limits, and cancellation. Observe failures. #cover-direct-json-all-numeric-shards-safe-paths-
- [ ] Verify the focused cases and assert ignored payloads never enter normalized text. #verify-the-focused-cases-and-assert-ignored-payl

```sh
npm run test -- src/core/import.test.ts
```

## Task 3. Normalize and validate conversation graphs

### Build

- [ ] Own `src/core/normalize.ts`, `src/core/validate.ts`, and their focused tests. #own-src-core-normalize-ts-src-core-validate-ts-a
- [ ] Implement bounded traversal and `validateBundle`. Preserve all branches with source references and enforce the chosen profile's complexity budgets. Report source completeness as unknown when only supplied-file coverage is provable. #implement-bounded-traversal-and-validatebundle-p

### Test

- [ ] Add failures for alternate IDs, null roots/timestamps, contentless nodes, malformed roles/parts, missing parents, inconsistent children, cycles, disconnected nodes, repeated IDs, numbering gaps, count/depth/string caps, and high-degree graphs. #add-failures-for-alternate-ids-null-roots-timest
- [ ] Verify every known source message is counted or explicitly excluded, with no fabricated text or silent branch loss. #verify-every-known-source-message-is-counted-or-

```sh
npm run test -- src/core/normalize.test.ts src/core/validate.test.ts
```

## Task 4. Build the personal-data catalog and detector coverage

### Build

- [x] Own `src/privacy/catalog.ts`, `src/privacy/detect.ts`, and their tests. #own-src-privacy-catalog-ts-src-privacy-detect-ts
- [ ] Convert the [100-category review catalog](../../privacy-taxonomy.md) into reviewable entries with stable IDs, definitions, examples, context, handling, and honest detector support. Review overlap and duplicates. #convert-the-100-category-review-catalog-privacy-
- [x] Implement scanning and arbitrary span labeling/editing. Manual-only entries must never appear as implemented detectors or receive invented recall scores. #implement-scanning-and-arbitrary-span-labeling-e

### Test

- [ ] Test contextual positives, benign negatives, missed-span manual edits, overlapping categories, and unsupported coverage. Add the release rubric's held-out/adversarial examples for every claimed automatic type. Use no real credentials. #test-contextual-positives-benign-negatives-misse

```sh
npm run test -- src/privacy/catalog.test.ts src/privacy/detect.test.ts
```

## Task 5. Extract useful information across all seven categories

### Build

- [x] Own `src/core/extract.ts`, `src/core/extract.test.ts`, and labeled source fixtures. #own-src-core-extract-ts-src-core-extract-test-ts
- [x] Build candidates across all projected messages with source-backed rules, duplicate references, and review metadata. Keep inferred, confirmed, superseded, and conflicting claims distinct. Require same-branch acceptance evidence and preserve original date wording. #build-candidates-across-all-projected-messages-w

### Test

- [ ] Test all seven categories, indirect semantic examples, contradictions, assistant suggestions, tool output, prompt injection, sibling-branch false acceptance, and relative dates with missing or ambiguous historical anchors. #test-all-seven-categories-indirect-semantic-exam
- [x] Verify complete visitation and faithful excerpts with policy-consistent source mappings. Default instruction reuse approval to false. Queue semantic candidates without claiming rule-only completeness. #verify-complete-visitation-and-faithful-excerpts

```sh
npm run test -- src/core/extract.test.ts
```

## Task 6. Transform privacy settings and build safe packages

### Build

- [x] Own `src/privacy/transform.ts`, `src/export/package.ts`, and focused tests. #own-src-privacy-transform-ts-src-export-package-
- [x] Implement `projectPrivacy` with stable fingerprints and source mappings. Reuse it for derived views, extraction, packets, previews, and outputs. Rescan projected/serialized bytes and invalidate affected results on policy changes. #implement-projectprivacy-with-stable-fingerprint
- [x] Emit reuse approval in JSON/manifests. Separate approved reusable instructions from clearly quoted unapproved evidence in Markdown. Prove both removal modes preserve choices and never mutate originals or execute recovered instructions. #emit-reuse-approval-in-json-manifests-separate-a

### Test

- [ ] Test overrides, replacements, every title/source/report/manifest field, new edits, unsafe URLs, Markdown delimiters, opaque attachments, stale policy/consent, and raw-source reference leakage. #test-overrides-replacements-every-title-source-r

```sh
npm run test -- src/privacy/transform.test.ts src/export/package.test.ts
```

## Task 7. Build the upload and validation interface

### Build

- [x] Own `src/App.tsx`, `src/ui/import/`, `src/state/`, and relevant component tests. #own-src-app-tsx-src-ui-import-src-state-and-rele
- [ ] Connect worker handles and bounded page queries without cloning the whole source tree. Keep navigation and the explicitly labeled local raw-source viewer responsive. Show actual counts and coverage. #connect-worker-handles-and-bounded-page-queries-
- [x] Verify structural errors block extraction and source text is rendered as text rather than executable HTML. #verify-structural-errors-block-extraction-and-so

### Test

- [ ] Test stage states, dataset ambiguity, shard uploads, blocking errors, warning acknowledgement, bounded pages, oversize worker-message rejection, cancellation during expensive phases, and reset. #test-stage-states-dataset-ambiguity-shard-upload

```sh
npm run test -- src/ui/import
```

## Task 8. Build privacy and extraction review

### Build

- [x] Own `src/ui/review/` and its component tests. Reuse the stable state contracts. #own-src-ui-review-and-its-component-tests-reuse-
- [ ] Implement keyboard-operable review and method/coverage labels. Privacy confirmation gates extraction. Policy edits regenerate affected views/analysis and invalidate consent. Preserve only matching review decisions. Mark edits as derived. Reuse approval requires a distinct user action, and instructions never execute in the app. #implement-keyboard-operable-review-and-method-co

### Test

- [ ] Test category controls, individual/missed-span edits, seven filters, local sources, exclusions, merges, same-branch evidence, explicit instruction promotion, and late worker/provider results after policy edits. #test-category-controls-individual-missed-span-ed
- [ ] Verify screen-reader announcements, focus after stage changes, paginated large result sets, and narrow-screen controls. #verify-screen-reader-announcements-focus-after-s

```sh
npm run test -- src/ui/review
```

## Task 9. Add preview and browser downloads

### Build

- [x] Own `src/ui/export/` and its component tests. #own-src-ui-export-and-its-component-tests
- [x] Connect the current projection to `buildPackage`. Show included, excluded, unreviewed, and reuse-approved items. Require acknowledgement of coverage gaps. #connect-the-current-projection-to-buildpackage-s
- [x] Verify downloads reflect the preview and never silently restore excluded raw attachments or removed metadata. #verify-downloads-reflect-the-preview-and-never-s

### Test

- [ ] Test privacy choice for every variant, reanalysis after policy edits, final findings, reuse status, quoted evidence, manifest preview, names, object-URL cleanup, and failures. #test-privacy-choice-for-every-variant-reanalysis

```sh
npm run test -- src/ui/export
```

## Task 10. Implement the protected Jev gateway

### Build

- [ ] Own `server/`, `src/jev/`, provider tests, and durable `server/budget-ledger.ts`. Use the [verified contract](../../jev-readiness.md), fixed templates, and qualification model `jev-1.14.0`. #own-server-src-jev-provider-tests-and-durable-se
- [ ] Implement server-held-key requests with a 64 KiB body cap, one HTTP attempt within a 30-second deadline, two concurrent calls, and ten calls per minute per client. Remote inference stays disabled until approved private access, exact origin, access token, durable single-instance ledger, and upstream cap exist. Apply the proposed 100-request/5,000,000-input-token rolling daily budget only after approval. Unknown usage retains its conservative reservation. #implement-server-held-key-requests-with-a-64-kib
- [ ] Bind consent to exact projected packet, policy, purpose, model, and cost scope. Reject stale consent and duplicate in-flight sends. Show safe receipts and unavailable states. Never use hidden SDK retries or make live calls in unit tests. #bind-consent-to-exact-projected-packet-policy-pu

### Test

- [ ] Test missing configuration, wrong origin/host/token, oversized input, rate/concurrency, malformed responses, input-echoing errors, and key leakage. Test atomic aggregate reservations across users, ledger outage, restart/crash, nullable usage, exhausted budgets, unsupported replicas, and missing upstream caps. #test-missing-configuration-wrong-origin-host-tok
- [ ] Verify secrets and packet contents remain absent from logs, URLs, and browser build assets. #verify-secrets-and-packet-contents-remain-absent

```sh
npm run test -- server src/jev
```

## Task 11. Add installability and safe offline operation

### Build

- [x] Own `public/`, manifest/icons, service-worker code, and related build configuration. Coordinate package changes with Task 1's owner. #own-public-manifest-icons-service-worker-code-an
- [x] Cache only versioned public app-shell resources. Keep imports, object URLs, tokens, and provider requests out of caches and background queues. The offline UI must disable live Jev actions accurately. #cache-only-versioned-public-app-shell-resources-

### Test

- [ ] Write failing checks for manifest fields, same-origin asset scope, cache allowlisting, failed fetches, updates, and API/import cache exclusion. #write-failing-checks-for-manifest-fields-same-or
- [ ] Verify the production build and install/offline flow in a browser. #verify-the-production-build-and-install-offline-

```sh
npm run build
```

## Task 12. Integrate real semantic review and measurement

### Build

- [ ] Own the integration between review UI and `src/jev/`, plus held-out synthetic evaluation fixtures and reports. #own-the-integration-between-review-ui-and-src-je
- [ ] Connect results without changing reuse approval, with method/model/coverage labels and projected text. Implement the design's held-out denominators, per-category measures, and exact provenance checks. #connect-results-without-changing-reuse-approval-

### Test

- [ ] Test missing/stale consent after policy/text edits, projected scope, multilabel categories, confident Choice with ambiguous/negative presence, missed semantic cases, Noul without confidence, errors, and cancellation. Unknown usage must block further spending until reconciled. #test-missing-stale-consent-after-policy-text-edi
- [ ] Obtain or verify authorized provider access. Run live synthetic classification when authorized and record genuine receipts. Keep live qualification pending if access remains unavailable. #obtain-or-verify-authorized-provider-access-run-

```sh
npm run test -- src/jev tests/evaluation
```

## Task 13. Prove the end-to-end workflow

### Test

- [ ] Own `tests/e2e/` and the browser configuration. Use synthetic exports and the current production artifact. #own-tests-e2e-and-the-browser-configuration-use-
- [ ] Cover sourced legacy/current-shard fixtures, dataset ambiguity, all categories, missed-span edits, policy/consent invalidation, reuse approval, same-branch evidence, downloads, reset, offline work, denied requests, and safe provider failure. #cover-sourced-legacy-current-shard-fixtures-data
- [ ] Run automated accessibility checks plus manual keyboard, focus, narrow-screen, and cancellation checks. Capture actual network and cache evidence without private input. #run-automated-accessibility-checks-plus-manual-k
- [ ] Benchmark every advertised profile at its maximum counts/bytes and worst-case dense values, depth, strings, graphs, duplicate shards, and worker transfers. Cancel during decode, parse, analysis, and serialization. Record exact Chrome/Firefox/WebKit versions, timing, and peak-memory observations. A 10,000-message sample is not capacity proof, and a viewport is not physical-device qualification. #benchmark-every-advertised-profile-at-its-maximu

```sh
npm run test:e2e
```

## Task 14. Review and qualify the release artifact

### Review

- [ ] Own the final evidence index and scoped repairs from independent review. Coordinate repairs with each file owner. #own-the-final-evidence-index-and-scoped-repairs-
- [ ] Run the scoped local checks for the current artifact and request the required whole-diff review. Follow repository CodeRabbit and release rules. Keep failed runs and missing proof visible. #run-the-scoped-local-checks-for-the-current-arti
- [ ] Obtain approval of the proposed rubric: all hard gates pass, held-out category/detector metrics meet their stated denominators and targets, source references resolve exactly, and each of five Jev dimensions has its highest level most probable with Score at least 0.95. These are proposed release thresholds, not calibrated guarantees. #obtain-approval-of-the-proposed-rubric-all-hard-
- [ ] Supply authorized actual test/browser observations and output assertions, not a handwritten summary alone. Bind results to artifact/model/rubric/policy/packet/dataset fingerprints. Preserve failed evaluations and reasons for rubric changes. Fix supported problems before requalification rather than cherry-picking a rerun. #supply-authorized-actual-test-browser-observatio
- [ ] Close supported defects with focused regression checks. If live Jev access or a requested grade is missing, keep qualification incomplete rather than changing the goal. #close-supported-defects-with-focused-regression-

```sh
npm run typecheck
```

## Task 15. Release the authorized target and leave continuity

### Release

- [ ] Own deployment configuration, setup/use documentation, and the release handoff. CapRover on `bots.ac` is the authorized target. Verify the app hostname, gateway credentials, HTTPS configuration, and rollback action before release. No further deployment approval is needed. #own-deployment-configuration-setup-use-documenta
- [ ] After all qualification and release gates pass, deploy the exact qualified artifact to the authorized target. Observe the deployed critical flow and gateway boundaries. Use synthetic data. Respect Preview/Production and backend-origin boundaries. #after-all-qualification-and-release-gates-pass-d
- [ ] Record the real URL, deployment revision, Jev results, tests, limitations, and remaining risks. Claim a released app only when this evidence exists. #record-the-real-url-deployment-revision-jev-resu
- [ ] Leave a short resume handoff and decisions log. Keep the goal active until every explicit requirement, genuine Jev qualification, and authorized release is proven. #leave-a-short-resume-handoff-and-decisions-log-k

## Review focus and current gaps

1. Mixed roots, legacy-plus-shard inputs, unknown JSON, and numbering gaps can produce false completeness. Tasks 2 and 3 must expose ambiguity and supplied-file scope.
2. Cross-branch acceptance and today's timezone can invent historical decisions/deadlines. Tasks 3 and 5 must retain same-branch evidence and ambiguous date anchors.
3. Raw source or stale policy/consent can leak through derived edits, packets, previews, or metadata. Tasks 6, 8, and 12 must share projection/rescan and invalidate stale state.
4. Byte caps leave heap, clone, depth, and node explosions unbounded. Tasks 2, 3, 7, and 13 must prove all complexity caps and advertised maxima in target engines.
5. Per-client limits and memory-only counters expose spending after restart or scaling. Task 10 must verify durable aggregate reservations, upstream caps, and single-instance limits before remote enablement.

Real provider access, the exact app hostname, gateway credentials, HTTPS configuration, rollback readiness, and a confirmed Jev release rubric remain outstanding. Deployment and deployed-flow evidence are still pending.

## Astra review requirements

1. Transfer each download in chunks bounded to 128 KiB including message overhead. Verify the reconstructed bytes.
2. Give every exported source a package-owned opaque locator and safe label. Include a projected evidence index that resolves references after the user clears the original session.
