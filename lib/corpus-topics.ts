/**
 * Corpus topic discovery (brief 020 slice 1): TF-IDF + two-level spherical
 * k-means over an imported corpus, with per-cluster summaries for labelling.
 *
 * Deterministic (seeded k-means++), pure TypeScript, runs in a Web Worker or
 * Node. Its own vectoriser (not the ranker's) prunes rare and ubiquitous terms,
 * which clustering needs and ranking does not. Only summaries (top terms,
 * record ids) leave this module; callers decide what text to show or send.
 */

import { tokenize } from "@/lib/screening-ranker";

export interface TopicInput {
  id: string;
  title: string;
  abstract?: string | null;
  keywords?: string[];
  year?: number | null;
  pubTypes?: string[];
}

export interface TopicCluster {
  clusterId: string;
  /** Parent theme for subtopics; null for level-1 themes. */
  parentId: string | null;
  size: number;
  topTerms: string[];
  /** Record ids nearest the centroid, most central first (max 8). */
  representativeIds: string[];
  /** Mean cosine similarity of members to the centroid, 0–1. */
  cohesion: number;
  yearHist: Record<string, number>;
  pubTypeMix: Record<string, number>;
  memberIds: string[];
}

export interface TopicResult {
  themes: TopicCluster[];
  subtopics: TopicCluster[];
  /** Record id → level-1 theme id. */
  assignment: Map<string, string>;
  vocabularySize: number;
}

export interface TopicOptions {
  seed?: number;
  /** Override level-1 k (default clamp(round(√(n/50)), 4, 25)). */
  k?: number;
  /** Themes at least this large are split into subtopics (default 200). */
  minSplitSize?: number;
  maxIterations?: number;
  /** Refuse inputs above this size so callers can ask for a split export. */
  maxRecords?: number;
}

export const DEFAULT_MAX_RECORDS = 150_000;

interface Rows {
  idx: Int32Array[];
  val: Float64Array[];
  terms: string[];
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** L2-normalised TF-IDF rows; keeps terms in ≥ 2 docs and ≤ 50% of docs. */
export function vectorizeCorpus(records: TopicInput[]): Rows {
  const docs = records.map((r) => {
    const counts = new Map<string, number>();
    const text = `${r.title} ${r.abstract ?? ""} ${(r.keywords ?? []).join(" ")}`;
    for (const t of tokenize(text)) counts.set(t, (counts.get(t) ?? 0) + 1);
    return counts;
  });
  const n = records.length;
  const df = new Map<string, number>();
  for (const d of docs) for (const t of d.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  const maxDf = Math.max(2, Math.floor(0.5 * n));
  const index = new Map<string, number>();
  const terms: string[] = [];
  for (const [t, c] of df) {
    if (c >= 2 && c <= maxDf) {
      index.set(t, terms.length);
      terms.push(t);
    }
  }
  const idx: Int32Array[] = [];
  const val: Float64Array[] = [];
  for (const d of docs) {
    const ti: number[] = [];
    const tv: number[] = [];
    let norm = 0;
    for (const [t, c] of d) {
      const j = index.get(t);
      if (j === undefined) continue;
      const w = (1 + Math.log(c)) * Math.log(n / df.get(t)!);
      ti.push(j);
      tv.push(w);
      norm += w * w;
    }
    norm = Math.sqrt(norm) || 1;
    idx.push(Int32Array.from(ti));
    val.push(Float64Array.from(tv, (w) => w / norm));
  }
  return { idx, val, terms };
}

function dot(rows: Rows, i: number, centroid: Float64Array): number {
  const ix = rows.idx[i];
  const vx = rows.val[i];
  let s = 0;
  for (let j = 0; j < ix.length; j++) s += centroid[ix[j]] * vx[j];
  return s;
}

/** Spherical k-means over the given member rows. Returns labels (0..k-1) and centroids. */
function sphericalKMeans(
  rows: Rows,
  members: number[],
  k: number,
  seed: number,
  maxIterations: number
): { labels: Int32Array; centroids: Float64Array[] } {
  const dim = rows.terms.length;
  const rand = mulberry32(seed);
  const m = members.length;
  k = Math.max(1, Math.min(k, m));

  // k-means++ seeding on a sample (cosine distance 1 - dot).
  const sample = m > 20000 ? Array.from({ length: 20000 }, () => members[Math.floor(rand() * m)]) : members;
  const centroids: Float64Array[] = [];
  const asDense = (i: number) => {
    const c = new Float64Array(dim);
    const ix = rows.idx[i];
    const vx = rows.val[i];
    for (let j = 0; j < ix.length; j++) c[ix[j]] = vx[j];
    return c;
  };
  centroids.push(asDense(sample[Math.floor(rand() * sample.length)]));
  const best = new Float64Array(sample.length).fill(Infinity);
  while (centroids.length < k) {
    const last = centroids[centroids.length - 1];
    let total = 0;
    for (let s = 0; s < sample.length; s++) {
      const d = Math.max(0, 1 - dot(rows, sample[s], last));
      if (d < best[s]) best[s] = d;
      total += best[s] * best[s];
    }
    if (total === 0) break;
    let r = rand() * total;
    let pick = sample.length - 1;
    for (let s = 0; s < sample.length; s++) {
      r -= best[s] * best[s];
      if (r <= 0) {
        pick = s;
        break;
      }
    }
    centroids.push(asDense(sample[pick]));
  }
  k = centroids.length;

  const labels = new Int32Array(m).fill(-1);
  for (let it = 0; it < maxIterations; it++) {
    let changed = 0;
    for (let a = 0; a < m; a++) {
      let bestC = 0;
      let bestS = -Infinity;
      for (let c = 0; c < k; c++) {
        const s = dot(rows, members[a], centroids[c]);
        if (s > bestS) {
          bestS = s;
          bestC = c;
        }
      }
      if (labels[a] !== bestC) {
        labels[a] = bestC;
        changed++;
      }
    }
    // Recompute centroids (mean direction); an empty cluster keeps its old centroid.
    const sums = Array.from({ length: k }, () => new Float64Array(dim));
    const counts = new Int32Array(k);
    for (let a = 0; a < m; a++) {
      const c = labels[a];
      counts[c]++;
      const ix = rows.idx[members[a]];
      const vx = rows.val[members[a]];
      const sum = sums[c];
      for (let j = 0; j < ix.length; j++) sum[ix[j]] += vx[j];
    }
    for (let c = 0; c < k; c++) {
      if (!counts[c]) continue;
      const sum = sums[c];
      let norm = 0;
      for (let t = 0; t < dim; t++) norm += sum[t] * sum[t];
      norm = Math.sqrt(norm) || 1;
      for (let t = 0; t < dim; t++) sum[t] /= norm;
      centroids[c] = sum;
    }
    if (changed === 0 || changed / m < 0.001) break;
  }
  return { labels, centroids };
}

function summarize(
  records: TopicInput[],
  rows: Rows,
  clusterId: string,
  parentId: string | null,
  memberIdx: number[],
  centroid: Float64Array
): TopicCluster {
  const sims = memberIdx.map((i) => ({ i, s: dot(rows, i, centroid) }));
  sims.sort((a, b) => b.s - a.s || a.i - b.i);
  const topTerms = Array.from(centroid.keys())
    .filter((t) => centroid[t] > 0)
    .sort((a, b) => centroid[b] - centroid[a] || a - b)
    .slice(0, 12)
    .map((t) => rows.terms[t]);
  const yearHist: Record<string, number> = {};
  const pubTypeMix: Record<string, number> = {};
  for (const i of memberIdx) {
    const y = records[i].year;
    if (y) yearHist[y] = (yearHist[y] ?? 0) + 1;
    for (const p of records[i].pubTypes ?? []) pubTypeMix[p] = (pubTypeMix[p] ?? 0) + 1;
  }
  return {
    clusterId,
    parentId,
    size: memberIdx.length,
    topTerms,
    representativeIds: sims.slice(0, 8).map(({ i }) => records[i].id),
    cohesion: sims.length ? sims.reduce((s, x) => s + x.s, 0) / sims.length : 0,
    yearHist,
    pubTypeMix,
    memberIds: memberIdx.map((i) => records[i].id),
  };
}

export function defaultK(n: number): number {
  return Math.min(25, Math.max(4, Math.round(Math.sqrt(n / 50))));
}

/** Two-level topic discovery: themes, then subtopics inside large themes. */
export function discoverTopics(records: TopicInput[], opts: TopicOptions = {}): TopicResult {
  const { seed = 1, minSplitSize = 200, maxIterations = 30, maxRecords = DEFAULT_MAX_RECORDS } = opts;
  if (records.length > maxRecords) {
    throw new Error(
      `This export has ${records.length.toLocaleString("en-US")} records; the limit is ${maxRecords.toLocaleString("en-US")}. Split your export into smaller searches.`
    );
  }
  const rows = vectorizeCorpus(records);
  const all = records.map((_, i) => i);
  const k1 = opts.k ?? defaultK(records.length);
  const level1 = sphericalKMeans(rows, all, k1, seed, maxIterations);

  const themes: TopicCluster[] = [];
  const subtopics: TopicCluster[] = [];
  const assignment = new Map<string, string>();
  level1.centroids.forEach((centroid, c) => {
    const memberIdx = all.filter((a) => level1.labels[a] === c);
    if (!memberIdx.length) return;
    const themeId = `t${themes.length + 1}`;
    themes.push(summarize(records, rows, themeId, null, memberIdx, centroid));
    for (const i of memberIdx) assignment.set(records[i].id, themeId);
    if (memberIdx.length >= minSplitSize) {
      const k2 = Math.min(8, Math.max(2, Math.round(Math.sqrt(memberIdx.length / 50))));
      const level2 = sphericalKMeans(rows, memberIdx, k2, seed + c + 1, maxIterations);
      level2.centroids.forEach((sub, s) => {
        const subIdx = memberIdx.filter((_, a) => level2.labels[a] === s);
        if (subIdx.length) {
          subtopics.push(summarize(records, rows, `${themeId}.${subtopics.filter((x) => x.parentId === themeId).length + 1}`, themeId, subIdx, sub));
        }
      });
    }
  });
  themes.sort((a, b) => b.size - a.size);
  return { themes, subtopics, assignment, vocabularySize: rows.terms.length };
}

// ---------------------------------------------------------------------------
// Evaluation metrics (truth = a source label per record, e.g. its Cochrane review)
// ---------------------------------------------------------------------------

function entropy(counts: number[], n: number): number {
  return counts.reduce((h, c) => (c ? h - (c / n) * Math.log(c / n) : h), 0);
}

/** Purity and NMI (arithmetic normalisation) of a clustering against truth labels. */
export function clusterAgreement(clusters: string[], truth: string[]): { purity: number; nmi: number } {
  const n = clusters.length;
  if (!n) return { purity: 1, nmi: 1 };
  const joint = new Map<string, Map<string, number>>();
  const cCount = new Map<string, number>();
  const tCount = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const c = clusters[i];
    const t = truth[i];
    if (!joint.has(c)) joint.set(c, new Map());
    joint.get(c)!.set(t, (joint.get(c)!.get(t) ?? 0) + 1);
    cCount.set(c, (cCount.get(c) ?? 0) + 1);
    tCount.set(t, (tCount.get(t) ?? 0) + 1);
  }
  let pure = 0;
  let mi = 0;
  for (const [c, row] of joint) {
    pure += Math.max(...row.values());
    for (const [t, nct] of row) mi += (nct / n) * Math.log((n * nct) / (cCount.get(c)! * tCount.get(t)!));
  }
  const hc = entropy([...cCount.values()], n);
  const ht = entropy([...tCount.values()], n);
  const denom = (hc + ht) / 2;
  return { purity: pure / n, nmi: denom === 0 ? 1 : mi / denom };
}

/**
 * Include capture: for one review, the share of its included studies that sit in
 * the single cluster holding the most of them.
 */
export function includeCapture(clusterOfInclude: string[]): number {
  if (!clusterOfInclude.length) return 1;
  const counts = new Map<string, number>();
  for (const c of clusterOfInclude) counts.set(c, (counts.get(c) ?? 0) + 1);
  return Math.max(...counts.values()) / clusterOfInclude.length;
}
