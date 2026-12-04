# 144 — handoff: screen the whole upload by default (brief 021, accuracy)

## Why
Topics are coarser than review questions. Screening only the chosen topic plus its neighbours missed included studies: for CD013590, 71% of the includes sat outside that set, so 95% recall was impossible. Ranking every record in the upload by the review question reached 95% recall on all 8 Set B reviews (`spec/benchmarks/021-scope.json`, from `scripts/eval-corpus-scope.ts`).

| Review | n95, topic+neighbours | n95, whole upload |
|---|---|---|
| CD011218 | 245 | 332 |
| CD013042 | 377 | 568 |
| CD015306 | 62 | 47 |
| CD013590 | not reached (71% of includes outside the set) | 350 |
| CD015432 | 346 | 340 |
| CD015067 | 232 | 234 |
| CD015038 | 232 | 205 |
| CD013199 | 180 | 173 |

The whole upload costs more screening on 2 reviews and is about the same on the rest. In exchange it never loses studies outright. Because recall matters most, it is now the default.

## Changes
- `lib/corpus-store.ts`: `ScreeningScope = "upload" | "topic"`, stored in the session. Sessions saved before this change have no scope and are treated as "topic", so resumed work keeps its records.
- `components/CorpusScreening.tsx`: a "What to screen" radio group (whole upload, recommended; or topic plus neighbours, with the CD013590 warning). It replaces the neighbours checkbox, and the header text follows the chosen scope.
- `lib/corpus-screening.ts`: word counts for each record are now computed once (WeakMap cache) and reused on every re-rank.

## Browser check (50k Set B mix, dev server)
- Time to the first record on the whole upload (49,906 records): 2.75 s, including loading all records from IndexedDB and the first ranking.
- First active-learning re-rank (after 1 include and 1 exclude): 2.66 s, running in the worker. The page never froze for more than 22 ms.
- Temporary file `public/__corpus-50k.csv` was deleted.

## Checks
tsc clean, eslint clean on the changed files, vitest 1116 passed with the same 12 failures as before.

## Next
- The outside-review check still misses CD013042 and CD013590.
- Clustering quality (NMI) against review labels.
- Brief 022 slices 2–5.
