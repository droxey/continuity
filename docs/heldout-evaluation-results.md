# Held-out evaluation results, December 19, 2026

Run against the approved release rubric (approved by Dani on December 19, 2026, as proposed in the design spec). Local deterministic evaluation only: no live Jev calls, no API key, evaluation route not enabled. Jev dimensions are gate 3 and are not scored here.

Datasets (all synthetic, new people, values, and phrasings, separate from development fixtures):
- Privacy: `tests/heldout/privacy-heldout.json`, dataset `continuity-heldout-privacy-2026-12-19`, digest `e60209a4f10aa7745c0bd4e1fe1672bb196c8a66bac04985baf386355fd528f5`
- Extraction: `tests/heldout/extraction-heldout.json`, dataset `continuity-heldout-extraction-2026-12-19`, digest `e59e95fe1c23b4c560b200c8ad5e0e57fd25bcd5d621b543cc4516559cb6e437`
- Independence is an unverified attestation, as the harness records. Supplied-file digests cover `src/privacy/detect.ts` and `src/core/extract.ts` only; their relationship to the running code is the CLI loading those exact modules.

## Personal-data detection (rubric: 25 positive, 25 negative, 10 adversarial per claimed type; precision and recall at least 0.95)

Claimed automatic types are only the four the catalog marks `local patterns`: PD-013, PD-014, PD-029, PD-032. The other 96 catalog entries are manual review and get no invented scores here. Format is `text` for every case.

| Type | Pos | Neg | Adv | TP | FP | FN | Precision | Recall | Verdict |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| PD-013 | 25 | 25 | 10 | 31 | 0 | 0 | 1.000 | 1.000 | PASS |
| PD-014 | 25 | 25 | 10 | 31 | 0 | 0 | 1.000 | 1.000 | PASS |
| PD-029 | 25 | 25 | 10 | 31 | 0 | 0 | 1.000 | 1.000 | PASS |
| PD-032 | 25 | 25 | 10 | 31 | 0 | 0 | 1.000 | 1.000 | PASS |

Approved-removal invariant: all 124 labeled spans were removed by the default projection and the projected text passed the safety scan. Zero known leaks.

## Extraction (rubric: 50 positive and 50 negative judgments per category; precision at least 0.95, recall at least 0.90)

Distinct examples: 411 (350 category positives, 61 unclassified). Overlap disclosure: each case is one distinct text; it counts as a positive judgment for its expected category and a negative judgment for every other category, so negative denominators overlap across categories and must not be summed as independent records.

| Category | Pos | Neg | TP | FP | FN | Precision | Recall | Verdict |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| instructions | 50 | 361 | 46 | 0 | 4 | 1.000 | 0.920 | PASS |
| preferences | 50 | 361 | 46 | 0 | 4 | 1.000 | 0.920 | PASS |
| project context | 50 | 361 | 46 | 0 | 4 | 1.000 | 0.920 | PASS |
| decisions | 50 | 361 | 46 | 0 | 4 | 1.000 | 0.920 | PASS |
| tasks | 50 | 361 | 46 | 0 | 4 | 1.000 | 0.920 | PASS |
| workflows | 50 | 361 | 46 | 0 | 4 | 1.000 | 0.920 | PASS |
| knowledge | 50 | 361 | 46 | 2 | 4 | 0.958 | 0.920 | PASS |

Every category misses exactly its 4 deliberately hard positives (natural phrasings with no rule cue, for example "We went with the morning slot." for decisions), which is the whole recall loss. Two hard cases also drew a knowledge false positive each through a copula or the word "work": "Her pick was the blue cover." and "Begin with the oldest files and work forward." Both are recorded, not relabeled.

## Gate verdict

Gate 2 (held-out evaluation): PASS for all four claimed personal-data types and all seven extraction categories at full rubric size. Remaining release gates: gate 3, live Jev scoring on the five dimensions; gate 4, CapRover production URL and credentials plus a deployed critical-flow check.
