# Handoff 142: brief 021 slice 1 (screen a topic's own records)

*Built by the operator session.*

## Changes
- **`lib/corpus-store.ts`:** local persistence for an upload in IndexedDB (`blindspot-corpus`).
  - Three stores: `corpora` (metadata and topics), `clusters` (records per leaf topic, so opening a topic loads only its records) and `sessions` (question, criteria, neighbour choice, verdicts in order).
  - API: `corpusIdFor` (FNV of name, size and count), `saveCorpus`, `loadCorpusMeta`, `loadClusterRecords`, `saveSession`/`loadSession`, `deleteCorpus` (removes the upload, every topic and every session), `listCorpora`.
  - Two backends: `memoryBackend` (tests) and `indexedDbBackend` (main thread and workers).
- **`lib/corpus-screening.ts`:**
  - `coldStartScores`: brief 015 condition C, TF-IDF cosine to the protocol text.
  - `screeningOrder`: cold start until there is ≥ 1 include and ≥ 1 exclude, then `rankRecords` active learning; decided records leave the queue.
  - Also `neighbourClusters`, `workSaved` (WSS@r) and `recallAt`.
- **`lib/corpus.worker.ts`:** after clustering, saves the records per leaf topic to IndexedDB from inside the worker. It reports `corpusId`, or `storeError` (private mode, quota), in which case live search remains.
- **`lib/corpus-screen.worker.ts`:** keeps a topic's records and re-ranks after each decision.
- **`app/corpus/[corpusId]/[clusterId]` + `components/CorpusScreening.tsx`:**
  - The user edits the question and criteria (prefilled from the label or terms). Neighbouring topics are **on by default** (see the results below).
  - Record view with Include, Exclude and Undo (keys I, E, U), progress, which ordering method is in use, and the advisory stopping check (`stoppingTest`, with an "untestable-few-includes" message).
  - CSV export of decisions; "Edit question" keeps decisions.
  - A reload resumes where you left off; an "Upload not found" state when the upload isn't stored.
- **`components/CorpusUpload.tsx`:**
  - Each card gets "Screen these N records" (local screening) plus a secondary "Search live databases" link.
  - "Delete this upload from this browser", with storage used.
  - A "Saved in this browser" list with per-upload Delete.
- **Tests:**
  - `lib/corpus-screening.test.ts` (5): cold-start order, empty protocol, switch to active learning, neighbours, WSS and recall.
  - `lib/corpus-store.test.ts` (4): deterministic id, lossless save and reload, delete removes everything and nothing else, and no `fetch` or XHR during save, load, rank and delete.
- **`scripts/eval-corpus-screening.ts`** writes `spec/benchmarks/021-screening.json` (metrics only).

## Deviation from the brief
- **Protocol:** the brief said to generate it with the existing route. That route needs a saved search `resultId` with a gap analysis, so it can't take a corpus topic. Slice 1 uses the user-edited question and criteria as the protocol text, entirely on the device: no server call and no Gemini (credits are depleted anyway).
  - Follow-up: a corpus-aware protocol route that receives the question text only.
- **AC2:** used a structured-clone in-memory backend behind the same interface, not `fake-indexeddb`, to avoid adding a dependency. The real IndexedDB was exercised in the browser (below).

## Measured (`claimed`)
**AC1:** Set B 8-review mix; for each review, the leaf topic holding most of its includes; Set B protocol title, objectives and criteria as the question; oracle labels; re-rank every 10 decisions. Medians:

| Set screened | Include capture | Recall at 50% screened | WSS@95 |
|---|---|---|---|
| Topic alone | **0.545** | 1.0 | 0.656 |
| With neighbours | **1.0** | 1.0 | 0.734 |

- Random order gives 0.5 recall at 50% and WSS 0.
- **Finding:** topics are coarser than review questions, so screening one topic alone loses about half of the includes. That is why neighbours are on by default, and the UI says why.
- The worst case is CD013590: 0.286 capture even with neighbours, because its includes are spread across themes. Merging topics or a capture warning is a follow-up.
- Active learning beats the cold start alone. For example, CD015432 with neighbours scores WSS 0.691 against 0.252 for the cold start alone; see `coldStartOnlyWss95` in the JSON.

**AC4 (built-in Chromium, dev server):**
- 50k upload: the worker run, including the IndexedDB save, takes 12.7 s; the browser reports 62 MB used.
- Opening a topic with neighbours (3,706 records): 0.3 s to the first record; re-rank 0.2 s.
- After a full page reload: first record on screen at **2.86 s** from navigation start (dev mode).

**Browser checks:**
- Resume after reload, keys I, E and U, and Undo all work.
- Delete empties all three IndexedDB stores (checked directly).
- 400 px: no horizontal scroll. Text contrast: light min 5.09, dark min 4.94.

**Gates:** vitest has 12 failures (the baseline) and 1,109 passing; eslint, tsc and build pass.

## Open
- A topic-merge suggestion or capture warning when includes spread across themes (CD013590).
- A corpus-aware protocol generation route (question text only).
- Mobile memory is untested.
