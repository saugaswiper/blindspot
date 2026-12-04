/**
 * Screening a topic from the user's own corpus (brief 021 slice 1).
 *
 * Order = protocol cold start (brief 015 condition C: TF-IDF cosine between the
 * protocol text and title+abstract, zero labels) until the reviewer has at least
 * one include AND one exclude; then the active-learning ranker (`rankRecords`,
 * condition B). Ranking only reorders the queue; every record is still shown.
 * Runs locally; nothing here touches the network.
 */

import { rankRecords, tokenize, type RankRecord, type RankVerdict } from "@/lib/screening-ranker";

export interface ScoredId {
  id: string;
  score: number;
}

interface DocVectors {
  df: Map<string, number>;
  tfs: Map<string, number>[];
}
/** Tokenised documents per records array: built once, reused on every re-rank (50k records stay fast). */
const docCache = new WeakMap<RankRecord[], DocVectors>();
function docVectors(records: RankRecord[]): DocVectors {
  const hit = docCache.get(records);
  if (hit) return hit;
  const df = new Map<string, number>();
  const tfs = records.map((r) => {
    const tf = new Map<string, number>();
    for (const t of tokenize(`${r.title} ${r.abstract ?? ""}`)) tf.set(t, (tf.get(t) ?? 0) + 1);
    for (const t of tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
    return tf;
  });
  const v = { df, tfs };
  docCache.set(records, v);
  return v;
}

/** Cosine similarity of each record to the protocol text, most similar first (stable). */
export function coldStartScores(records: RankRecord[], protocolText: string): ScoredId[] {
  const { df, tfs } = docVectors(records);
  const n = records.length;
  const idf = (t: string) => Math.log((n + 1) / ((df.get(t) ?? 0) + 1)) + 1;

  const q = new Map<string, number>();
  for (const t of tokenize(protocolText)) if (df.has(t)) q.set(t, (q.get(t) ?? 0) + 1);
  let qNorm = 0;
  for (const [t, c] of q) {
    const w = c * idf(t);
    q.set(t, w);
    qNorm += w * w;
  }
  qNorm = Math.sqrt(qNorm);

  const scored = tfs.map((tf, i) => {
    if (!qNorm || !tf.size) return { id: records[i].id, score: 0, i };
    let dot = 0;
    let dNorm = 0;
    for (const [t, c] of tf) {
      const w = c * idf(t);
      dNorm += w * w;
      const qw = q.get(t);
      if (qw) dot += w * qw;
    }
    return { id: records[i].id, score: dot / (qNorm * Math.sqrt(dNorm)), i };
  });
  scored.sort((a, b) => b.score - a.score || a.i - b.i);
  return scored.map(({ id, score }) => ({ id, score }));
}

export type OrderMethod = "protocol-cold-start" | "active-learning";

/** Undecided record ids, likeliest include first, and which method produced the order. */
export function screeningOrder(
  records: RankRecord[],
  protocolText: string,
  verdicts: RankVerdict[]
): { order: ScoredId[]; method: OrderMethod } {
  const decided = new Set(verdicts.map((v) => v.id));
  const learn = verdicts.some((v) => v.verdict === "include") && verdicts.some((v) => v.verdict === "exclude");
  const ranked = learn ? rankRecords(records, verdicts) : coldStartScores(records, protocolText);
  return { order: ranked.filter((r) => !decided.has(r.id)), method: learn ? "active-learning" : "protocol-cold-start" };
}

/** Leaf topics sharing a parent theme with `clusterId` (its neighbours), excluding itself. */
export function neighbourClusters<T extends { clusterId: string; parentId: string | null }>(topics: T[], clusterId: string): T[] {
  const self = topics.find((t) => t.clusterId === clusterId);
  if (!self?.parentId) return [];
  return topics.filter((t) => t.parentId === self.parentId && t.clusterId !== clusterId);
}

/** Work saved over sampling at a recall level (Cohen 2006): (N − n_screened)/N − (1 − recall). */
export function workSaved(labelsInOrder: boolean[], recall = 0.95): number | null {
  const total = labelsInOrder.filter(Boolean).length;
  if (!total) return null;
  const need = Math.ceil(recall * total);
  let found = 0;
  for (let i = 0; i < labelsInOrder.length; i++) {
    if (labelsInOrder[i] && ++found >= need) return (labelsInOrder.length - (i + 1)) / labelsInOrder.length - (1 - recall);
  }
  return null;
}

/** Share of includes found after screening `frac` of the list in order. */
export function recallAt(labelsInOrder: boolean[], frac: number): number | null {
  const total = labelsInOrder.filter(Boolean).length;
  if (!total) return null;
  const k = Math.round(frac * labelsInOrder.length);
  return labelsInOrder.slice(0, k).filter(Boolean).length / total;
}
