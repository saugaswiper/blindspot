/// <reference lib="webworker" />
/**
 * Web Worker (brief 021): keep a topic's records and re-rank the screening
 * queue after each decision, off the main thread. No network access.
 */
import { screeningOrder, type OrderMethod } from "@/lib/corpus-screening";
import type { RankRecord, RankVerdict } from "@/lib/screening-ranker";

export type ScreenWorkerIn =
  | { type: "init"; records: RankRecord[] }
  | { type: "rank"; protocolText: string; verdicts: RankVerdict[]; seq: number };
export type ScreenWorkerOut = { type: "order"; ids: string[]; method: OrderMethod; seq: number; ms: number };

let records: RankRecord[] = [];

self.onmessage = (e: MessageEvent<ScreenWorkerIn>) => {
  const m = e.data;
  if (m.type === "init") {
    records = m.records;
    return;
  }
  const t0 = performance.now();
  const { order, method } = screeningOrder(records, m.protocolText, m.verdicts);
  const out: ScreenWorkerOut = { type: "order", ids: order.map((o) => o.id), method, seq: m.seq, ms: Math.round(performance.now() - t0) };
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(out);
};
