# Handoff 139: Brief 020 slice 1, corpus import + dedupe + topic discovery

*Built by the operator session. The loop's CLI login had expired (`401 OAuth access token has expired`), so the dev agent could not run.*

## Addresses
`spec/briefs/020.md` slice 1 (operator pivot, Priority NEXT). There is no UI and no LLM yet. All results are `claimed` until the tester reruns them.

## Changes
- **`lib/csv.ts`:** `parseCsv`, moved out of `lib/screening-benchmark-setb.ts`, which re-exports it.
- **`lib/corpus-import.ts`:**
  - Parsers into `CorpusRecord`:
    - `parseRis`: tags TI/T1/CT, AB/N2, PY/Y1/DA, DO, PM/C2 and AN when DB says PubMed/MEDLINE, JO/JF/T2/JA, M3/PT, KW; untagged continuation lines; records without `ER`.
    - `parseMedline`: continuation lines, multiple PT/MH/OT, DOI from LID/AID `[doi]`.
    - `parseCorpusCsv`: header auto-mapping, returned as `columnMapping`; `[No abstract available]` becomes null.
  - Also `detectFormat` and `importCorpus`.
  - Malformed entries are counted with a reason, never dropped silently.
  - `dedupeCorpus`: DOI, then PMID, then normalised title + year, with counts per key.
- **`lib/corpus-topics.ts`:**
  - Its own TF-IDF, pruned to terms in ≥ 2 docs and ≤ 50% of docs. Clustering needs this; the ranker's vectoriser is unpruned. It reuses `tokenize`.
  - Two-level spherical k-means, k-means++ seeded (mulberry32, sampled at 20k for seeding). k₁ = clamp(round(√(n/50)), 4, 25); themes of ≥ 200 records are split into 2–8 subtopics.
  - Per cluster: top 12 centroid terms, 8 most central record ids, cohesion (mean cosine to the centroid), year histogram, publication-type mix, member ids.
  - Above `maxRecords` (150k) it throws "Split your export".
  - Metrics: `clusterAgreement` (purity, NMI) and `includeCapture`.
- **Tests** (13): `lib/corpus-import.test.ts`, `lib/corpus-topics.test.ts`. They cover synthetic fixtures for all formats, malformed reporting, dedupe order, separable-topic recovery (purity 1), determinism, subtopic ids, the size limit, and the metric math.
- **Scripts:**
  - `scripts/eval-corpus-topics.ts`, writing `spec/benchmarks/020-topics.json` (metrics only);
  - `scripts/check-medline-roundtrip.ts`, writing `spec/benchmarks/020-medline-roundtrip.json` (PMIDs and counts only).

## Measured (`claimed`)
**AC1, parsers:**
- All synthetic fixtures parse, and malformed entries are reported.
- **Real PubMed MEDLINE round-trip:** 200/200 PMIDs ("ketamine depression", efetch), 0 malformed, 0 missing. 200 have a DOI, year and publication types; 180 have an abstract.

**AC2, topics on a mix of the 8 smallest Set B reviews** (13,756 records, deduping skipped so each record keeps its source label):

| k | purity | NMI | include capture median / worst |
|---|---|---|---|
| default (17) | 0.866 | **0.678** | **1.00** / 0.39 (CD013590) |
| oracle (8) | 0.874 | 0.766 | 1.00 / 0.86 |

- Per review at default k: 7/8 have capture ≥ 0.98; CD013590's 28 includes split across clusters (0.39), but reach 0.86 at k = 8.
- The bar (median ≥ 0.80, NMI ≥ 0.5) is met.
- Subtopics (66) are not yet evaluated against truth.

**AC3, scale:**
- **10k full pipeline** (synthesised RIS in memory, import, dedupe, cluster): **1.5 s**. The bar is ≤ 60 s.
- **All 22 reviews, 142,504 records:** cluster in 41 s. NMI 0.51 and purity 0.70 at k = 22; capture median 1.00, worst 0.32 (k = 22) and 0.49 (default 25).
- Peak RSS was 3.5 GB for the whole script, which includes loading all 22 raw CSVs. **Browser memory at 50k is unmeasured**; slice 3 must check it in a Web Worker.
- 50k was not run separately; it falls between the 10k and 142k measurements.

**AC4, hygiene:**
- The existing scan of `models/` and `spec/benchmarks/` passes with the new files.
- `npm test`: 1083 pass, 12 fail (known baseline), 18 skipped. Lint is clean on the touched files, `tsc` is clean, and `npm run build` succeeds.

## Notes for slice 2 and the tester
- Default k over-splits reviews whose includes span sub-themes (CD013590). This argues for showing themes **and** subtopics, and for picking the review question at either level.
- Cohesion and top terms are ready to send to the labelling route; titles go through only as `representativeIds` mapped client-side.
- The tester should rerun `scripts/eval-corpus-topics.ts` (needs the Set B cache) and the MEDLINE check (network).

## Stale wiki pages
- Corpus Topic Discovery: slice 1 shipped, with the numbers above.
- Roadmap & Status.
