# Handoff 141: brief 020 slice 3 (upload UI as the main entry)

*Built by the operator session.*

## Changes
- **`components/CorpusUpload.tsx`:** the new main entry on the home page, above the type-a-topic search (now labelled "Or start from a topic").
  - Dropzone and file picker (RIS, .nbib, .txt, CSV; 250 MB cap).
  - Progress stages announced through an `aria-live` region.
  - Results heading receives focus when ready.
  - Ranked topic cards show the label (or top terms plus the reason it is unlabelled), score out of 100, status pill, records in the export, a "loose topic" warning, the review question, representative titles, top terms, a year-trend bar chart (with a text alternative), the latest SR linked by DOI or PMID, and a `<details>` breakdown of every score component plus the outside query.
  - "Download topics (CSV)".
  - "Start a review on this topic" opens `/?q=<label or terms>&autosubmit=1` (the existing search → protocol → screening flow).
  - When signed out, topics are listed by size with a sign-in prompt; a failed gap check offers a retry.
- **`lib/corpus.worker.ts`:** Web Worker that imports, dedupes, clusters (limit 60k) and summarises. Records stay in the worker; only summaries are posted back.
- **`lib/corpus-ui.ts`:** `pickLeafClusters` (subtopics replace split themes; the 25 largest are analysed), `rankTopics`, `topicsToCsv`, `startReviewQuery`.
  - Tests: `lib/corpus-ui.test.ts` (4).

## Measured (`claimed`, dev server, built-in browser)
- **Set B 8-review mix as CSV** (13,756 rows, 22 MB): read, parse, dedupe and cluster in the worker in **2.2 s**, giving 68 leaf topics, with no main-thread freeze.
- **Rendering of the scored state** was checked with a stubbed route response, because signing in needs the operator's credentials. The real route itself is covered by handoff 140.
- **Accessibility:**
  - 400 px wide: no horizontal scroll.
  - Text contrast of the new UI (935 elements): light min 4.78, dark min 4.94.
  - Status shown by text, not colour alone.
  - Touch targets ≥ 44 px.

## Not done / open
- **Screening the cluster's own records** (brief 015 condition C cold start) needs records persisted across pages. It has its own brief per brief 020. For now, "Start a review" uses the existing live search.
- **Browser memory at 50k records** is not yet measured.
- **Existing design-token issue (not this change):** navy `--on-accent` on gold `--accent` is 3.81:1 in light mode for primary buttons site-wide, including the new ones. Route it to design brief 019.
- **Existing hydration mismatch** in `ThemeToggle` (seen in the dev console).
- **Gates:** vitest has 12 failures (the baseline); eslint, tsc and build pass.

## Addendum (2026-12-03): 50k-record check (`claimed`)
- Set B, the first 50,000 records as CSV (99 MB), in the built-in browser (Chromium):
  - **11.1 s** end to end;
  - 49,906 unique records, 156 leaf topics (25 themes);
  - longest main-thread pause 188 ms, while the cards render;
  - page heap 36 MB.
- Worker memory is not visible from the page. The same pipeline under Node peaks at about **570 MB** heap, freed when the worker ends. That is fine on desktop; phones and low-memory tablets are untested.
- Fixed: the malformed count said "skipped", but entries with format problems can still be kept (for example RIS records missing `ER`). It now reads "N entries with format problems".
