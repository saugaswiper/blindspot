/**
 * Brief 021 AC1: screen a topic from the user's own corpus.
 * Set B 8-smallest-review mix → topics (brief 020) → for each source review, the
 * leaf topic holding most of its includes → simulated screening with oracle labels:
 * protocol cold start (Set B protocol title + objectives + criteria), then active
 * learning, re-ranking every BATCH decisions. Also with neighbouring leaves added.
 * Writes metrics only (no record text) to spec/benchmarks/021-screening.json.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseSetBReview, reviewIdFromFile } from "@/lib/screening-benchmark-setb";
import { discoverTopics } from "@/lib/corpus-topics";
import { pickLeafClusters } from "@/lib/corpus-ui";
import { coldStartScores, neighbourClusters, recallAt, screeningOrder, workSaved } from "@/lib/corpus-screening";
import type { RankRecord, RankVerdict } from "@/lib/screening-ranker";

const BATCH = 10;
const dir = join(homedir(), ".cache/blindspot/chan2025/x");

function simulate(records: RankRecord[], protocol: string, isInc: (id: string) => boolean): boolean[] {
  const verdicts: RankVerdict[] = [];
  const labels: boolean[] = [];
  while (verdicts.length < records.length) {
    const { order } = screeningOrder(records, protocol, verdicts);
    for (const o of order.slice(0, BATCH)) {
      const inc = isInc(o.id);
      verdicts.push({ id: o.id, verdict: inc ? "include" : "exclude" });
      labels.push(inc);
    }
  }
  return labels;
}

const r3 = (x: number | null) => (x === null ? null : Math.round(x * 1000) / 1000);
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};

async function main() {
  const t0 = Date.now();
  const reviews = readdirSync(dir).sort().flatMap((f) => {
    const id = reviewIdFromFile(f);
    return id ? [parseSetBReview(id, readFileSync(join(dir, f), "utf8"))] : [];
  });
  const mix = [...reviews].sort((a, b) => a.records.length - b.records.length).slice(0, 8);
  const records: RankRecord[] = [];
  const src = new Map<string, string>();
  const inc = new Set<string>();
  for (const r of mix) for (const x of r.records) {
    const id = `${r.reviewId}:${x.id}`;
    records.push({ id, title: x.title, abstract: x.abstract });
    src.set(id, r.reviewId);
    if (x.label) inc.add(id);
  }
  const topics = discoverTopics(records.map((r) => ({ ...r, year: null })), { seed: 1 });
  const leaves = pickLeafClusters(topics);
  const byId = new Map(records.map((r) => [r.id, r]));

  const rows = mix.map((rev) => {
    const revInc = [...inc].filter((id) => src.get(id) === rev.reviewId);
    const best = leaves
      .map((l) => ({ l, n: l.memberIds.filter((id) => inc.has(id) && src.get(id) === rev.reviewId).length }))
      .sort((a, b) => b.n - a.n)[0].l;
    const protocol = `${rev.protocol.title}\n${rev.protocol.objectives}\n${rev.protocol.criteria}`;
    const isInc = (id: string) => inc.has(id) && src.get(id) === rev.reviewId;
    const run = (ids: string[]) => {
      const recs = ids.map((id) => byId.get(id)!);
      const captured = ids.filter(isInc).length;
      const t = Date.now();
      const labels = simulate(recs, protocol, isInc);
      const coldOnly = coldStartScores(recs, protocol).map((o) => isInc(o.id));
      return {
        records: ids.length,
        includesInSet: captured,
        includeCapture: r3(captured / revInc.length),
        recallAt50: r3(recallAt(labels, 0.5)),
        wss95: r3(workSaved(labels, 0.95)),
        coldStartOnlyWss95: r3(workSaved(coldOnly, 0.95)),
        endToEndRecallAt50: r3(((recallAt(labels, 0.5) ?? 0) * captured) / revInc.length),
        simMs: Date.now() - t,
      };
    };
    const neighbours = neighbourClusters(leaves, best.clusterId);
    return {
      review: rev.reviewId,
      reviewIncludes: revInc.length,
      leaf: best.clusterId,
      leafOnly: run(best.memberIds),
      withNeighbours: neighbours.length ? run([best.memberIds, ...neighbours.map((n) => n.memberIds)].flat()) : null,
    };
  });

  const pick = (k: "leafOnly" | "withNeighbours", f: "recallAt50" | "wss95" | "includeCapture") =>
    r3(median(rows.map((r) => (r[k] ?? r.leafOnly)[f]).filter((x): x is number => x !== null)));
  const out = {
    dataset: "Chan et al. 2025 Set B, doi:10.17632/7sgmg89zb6.1, CC BY 4.0",
    claimed: true,
    method: `protocol cold start (TF-IDF cosine to Set B protocol title+objectives+criteria) until ≥1 include and ≥1 exclude, then rankRecords active learning; re-rank every ${BATCH} decisions; oracle labels`,
    baseline: "random order: expected recall at 50% = 0.5, WSS@95 = 0",
    median: {
      leafOnly: { recallAt50: pick("leafOnly", "recallAt50"), wss95: pick("leafOnly", "wss95"), includeCapture: pick("leafOnly", "includeCapture") },
      withNeighbours: { recallAt50: pick("withNeighbours", "recallAt50"), wss95: pick("withNeighbours", "wss95"), includeCapture: pick("withNeighbours", "includeCapture") },
    },
    reviews: rows,
    wallMs: Date.now() - t0,
  };
  writeFileSync("spec/benchmarks/021-screening.json", JSON.stringify(out, null, 2) + "\n");
  console.log(JSON.stringify(out.median));
  for (const r of rows) {
    const f = (x: typeof r.leafOnly | null) => (x ? `n=${x.records} cap=${x.includeCapture} r50=${x.recallAt50} wss=${x.wss95} cold=${x.coldStartOnlyWss95}` : "-");
    console.log(r.review, r.reviewIncludes, r.leaf, "|", f(r.leafOnly), "|", f(r.withNeighbours));
  }
}
void main();
