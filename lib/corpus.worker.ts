/// <reference lib="webworker" />
/**
 * Web Worker (brief 020 slice 3): import, dedupe and cluster a user's export
 * off the main thread. Records stay inside this worker; only cluster summaries
 * (terms, ≤ 8 titles, counts) are posted back.
 */
import { importCorpus, dedupeCorpus } from "@/lib/corpus-import";
import { discoverTopics } from "@/lib/corpus-topics";
import { buildClusterSummary, isReviewRecord } from "@/lib/corpus-gap";
import { pickLeafClusters, MAX_ANALYSED, type LocalTopic, type WorkerMessage } from "@/lib/corpus-ui";
import { browserStore, corpusIdFor, saveCorpus } from "@/lib/corpus-store";
import type { CorpusRecord } from "@/lib/corpus-import";

const post = (m: WorkerMessage) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);

self.onmessage = async (e: MessageEvent<{ file: File }>) => {
  const t0 = performance.now();
  try {
    const { file } = e.data;
    post({ type: "progress", stage: "reading" });
    const text = await file.text();
    post({ type: "progress", stage: "parsing" });
    const imported = importCorpus(text, file.name);
    post({ type: "progress", stage: "deduplicating", detail: `${imported.records.length.toLocaleString("en-US")} records` });
    const deduped = dedupeCorpus(imported.records);
    const records = deduped.records;
    if (records.length < 20) {
      throw new Error(`Only ${records.length} usable records were found. Topic discovery needs at least 20; check the file is a full database export.`);
    }
    post({ type: "progress", stage: "clustering", detail: `${records.length.toLocaleString("en-US")} unique records` });
    const result = discoverTopics(records, { maxRecords: 60_000 });
    post({ type: "progress", stage: "summarising" });
    const byId = new Map(records.map((r) => [r.id, r]));
    const themeTerms = new Map(result.themes.map((t) => [t.clusterId, t.topTerms]));
    const leaves = pickLeafClusters(result);
    const summaries = leaves.slice(0, MAX_ANALYSED).map((c) => buildClusterSummary(c, byId));
    const topics: LocalTopic[] = leaves.map((c) => ({
      clusterId: c.clusterId,
      parentId: c.parentId,
      parentTerms: c.parentId ? themeTerms.get(c.parentId)?.slice(0, 4) ?? null : null,
      size: c.size,
      topTerms: c.topTerms,
      sampleTitles: c.representativeIds.map((id) => byId.get(id)?.title ?? "").filter(Boolean).slice(0, 5),
      yearHist: c.yearHist,
      cohesion: c.cohesion,
      insideReviews: c.memberIds.reduce((n, id) => (byId.get(id) && isReviewRecord(byId.get(id)!) ? n + 1 : n), 0),
    }));
    // Keep the records in this browser (IndexedDB), grouped by leaf topic, for screening (brief 021).
    post({ type: "progress", stage: "saving" });
    let corpusId: string | null = corpusIdFor(file.name, file.size, records.length);
    let storeError: string | undefined;
    try {
      const kv = browserStore();
      if (!kv) throw new Error("This browser has no local database (IndexedDB) available.");
      const byLeaf = new Map<string, CorpusRecord[]>();
      for (const c of leaves) byLeaf.set(c.clusterId, c.memberIds.map((id) => byId.get(id)!).filter(Boolean));
      await saveCorpus(kv, { corpusId, fileName: file.name, createdAt: new Date().toISOString(), recordCount: records.length, topics }, byLeaf);
    } catch (err) {
      corpusId = null;
      storeError = err instanceof Error ? err.message : "Could not save the records in this browser.";
    }
    const removed = deduped.removed;
    post({
      type: "done",
      summary: {
        fileName: file.name,
        format: imported.format,
        imported: imported.records.length,
        malformed: imported.malformed.length,
        duplicatesRemoved: removed.doi + removed.pmid + removed.titleYear,
        columnMapping: imported.columnMapping,
        records: records.length,
        vocabularySize: result.vocabularySize,
        topics,
        summaries,
        ms: Math.round(performance.now() - t0),
        corpusId,
        storeError,
      },
    });
  } catch (err) {
    post({ type: "error", message: err instanceof Error ? err.message : "Could not read this file." });
  }
};
