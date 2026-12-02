# Handoff 140: brief 020 slice 2 (labels, outside review check, opportunity score)

*Built by the operator session; the loop CLI login is still expired.*

## Addresses
`spec/briefs/020.md` slice 2. No UI yet (slice 3). Results are `claimed` until the tester reruns them.

## Changes
- **`lib/corpus-gap.ts`:**
  - `CorpusTopicsRequestSchema`: strict Zod, 1–25 cluster summaries. Each summary is top terms (≤ 20), 1–8 titles (≤ 500 chars), size, primary-study year histogram, inside-corpus review years and cohesion. **No abstracts**: unknown fields such as `abstract` are rejected.
  - `buildClusterSummary`: client side; `isReviewRecord` splits SRs/MAs from primary studies.
  - `validateClusterLabels`: cite-or-null enforced in code. A label must cite ≥ 2 of the cluster's own terms and ≥ 1 valid title number, or it becomes null with a reason.
  - `fallbackQuery`: the top 3 terms joined with AND. The outside check runs even when labelling fails (`querySource: "terms"`).
  - `scoreOpportunity` and `OPPORTUNITY_FORMULA`: feasibility, review recency, new evidence since the latest review, growth, living-review penalty. Every component is returned. Statuses are `open_gap`, `update_opportunity`, `recently_reviewed`, `insufficient_evidence` and `unverified` (the last when there is no outside check).
- **`lib/corpus-gap-server.ts`:**
  - `labelClusters`: batches of 10, so 25 clusters take 3 Gemini calls; a failed batch gives null labels.
  - `checkOutsideReviews`: PubMed, OpenAlex and Europe PMC `searchExistingReviews`, merged, with a 25 s deadline each and a living-review flag.
  - `analyzeClusters`: at most 15 outside checks (the largest clusters), sorted by score.
- **`lib/gemini.ts`:** `callGemini` takes a system prompt; `generateClusterLabels`.
- **`lib/prompts.ts`:** `CLUSTER_LABEL_SYSTEM_PROMPT`.
- **`app/api/corpus/topics/route.ts`:** POST, Supabase auth, strict schema, `maxDuration = 120`; returns `{topics, geminiCalls, formula}`.
- **Tests:** `lib/corpus-gap.test.ts` (13), covering:
  - an abstract is rejected by the schema;
  - cite-or-null;
  - the score cases;
  - 25 clusters take 3 calls;
  - the merge handles a failing source and the living flag;
  - the terms fallback and the skip.
- **`scripts/eval-corpus-gaps.ts`** writes `spec/benchmarks/020-gaps.json`.

## Measured (`claimed`): Set B 8-review mix, 17 clusters
- **Gemini credits were depleted** (AI Studio: "prepayment credits are depleted"), so the run labelled **0 clusters** and every outside check used the **terms fallback**.
- **The source Cochrane review was found for 6 of 8 topics** (Jaccard ≥ 0.5 against the review title). AC ≥ 6/8 is **met without the LLM**.
- At least one review was found for all 8 topics; none was called an open gap wrongly. Wall time 25 s.
- Misses:
  - CD013042, lateral elbow: 25 results, best Jaccard 0.17;
  - CD013590, thalassemia iron/zinc: 1 result.
- Gemini calls: 2 for 17 clusters (AC ≤ 3 per 25 is met).

## Open
- Rerun `scripts/eval-corpus-gaps.ts` once Gemini credits are topped up. Expect label-derived queries; compare them with the terms baseline above.
- Gates: vitest has 12 failures (the known baseline); eslint is clean on the new files; tsc and build pass.
