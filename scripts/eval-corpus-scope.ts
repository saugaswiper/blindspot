/**
 * Accuracy check for brief 021: what to screen for a chosen topic.
 *   A = leaf topic + neighbouring leaves (current default)
 *   W = the whole upload, ranked by the protocol (cold start → active learning)
 * For each Set B review in the 8-review mix: records screened until 95% of ALL the
 * review's includes in the upload are found (n95; null if never reached within the set),
 * and recall after screening |A| records. Oracle labels; re-rank every BATCH (or 2% of screened).
 * Metrics only → spec/benchmarks/021-scope.json.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseSetBReview, reviewIdFromFile } from "@/lib/screening-benchmark-setb";
import { discoverTopics } from "@/lib/corpus-topics";
import { pickLeafClusters } from "@/lib/corpus-ui";
import { neighbourClusters, screeningOrder } from "@/lib/corpus-screening";
import type { RankRecord, RankVerdict } from "@/lib/screening-ranker";

const BATCH = 10;
const dir = join(homedir(), ".cache/blindspot/chan2025/x");

/** Screen in ranked order until `need` includes are found or the set is exhausted / cap reached. */
function run(records: RankRecord[], protocol: string, isInc: (id: string) => boolean, need: number, cap: number) {
  const verdicts: RankVerdict[] = [];
  const labels: boolean[] = [];
  let found = 0;
  let n95: number | null = null;
  while (verdicts.length < Math.min(records.length, cap)) {
    const { order } = screeningOrder(records, protocol, verdicts);
    const step = Math.max(BATCH, Math.floor(verdicts.length * 0.02));
    for (const o of order.slice(0, step)) {
      const inc = isInc(o.id);
      verdicts.push({ id: o.id, verdict: inc ? "include" : "exclude" });
      labels.push(inc);
      if (inc && ++found >= need && n95 === null) n95 = verdicts.length;
    }
    if (n95 !== null) break;
  }
  return { n95, labels };
}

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
  const leaves = pickLeafClusters(discoverTopics(records.map((r) => ({ ...r, year: null })), { seed: 1 }));
  const byId = new Map(records.map((r) => [r.id, r]));

  const rows = mix.map((rev) => {
    const isInc = (id: string) => inc.has(id) && src.get(id) === rev.reviewId;
    const total = records.filter((r) => isInc(r.id)).length;
    const need = Math.ceil(0.95 * total);
    const best = leaves.map((l) => ({ l, n: l.memberIds.filter(isInc).length })).sort((a, b) => b.n - a.n)[0].l;
    const aIds = [best.memberIds, ...neighbourClusters(leaves, best.clusterId).map((n) => n.memberIds)].flat();
    const protocol = `${rev.protocol.title}\n${rev.protocol.objectives}\n${rev.protocol.criteria}`;
    const A = run(aIds.map((id) => byId.get(id)!), protocol, isInc, need, aIds.length);
    const W = run(records, protocol, isInc, need, 3 * aIds.length);
    const recallAfter = (labels: boolean[], k: number) => labels.slice(0, k).filter(Boolean).length / total;
    return {
      review: rev.reviewId,
      includes: total,
      sizeA: aIds.length,
      captureA: Math.round((aIds.filter(isInc).length / total) * 1000) / 1000,
      n95_A: A.n95,
      n95_whole: W.n95,
      recallAt_sizeA: { A: Math.round(recallAfter(A.labels, aIds.length) * 1000) / 1000, whole: Math.round(recallAfter(W.labels, aIds.length) * 1000) / 1000 },
    };
  });
  const out = {
    dataset: "Chan et al. 2025 Set B, doi:10.17632/7sgmg89zb6.1, CC BY 4.0",
    claimed: true,
    corpusRecords: records.length,
    method: "oracle labels; protocol cold start then rankRecords active learning; re-rank every max(10, 2% screened); whole-upload run capped at 3×|A|",
    reviews: rows,
    wallMs: Date.now() - t0,
  };
  writeFileSync("spec/benchmarks/021-scope.json", JSON.stringify(out, null, 2) + "\n");
  for (const r of rows) console.log(r.review, `inc=${r.includes} |A|=${r.sizeA} capA=${r.captureA} n95 A=${r.n95_A} whole=${r.n95_whole} recall@|A| A=${r.recallAt_sizeA.A} whole=${r.recallAt_sizeA.whole}`);
  console.log("wall", out.wallMs);
}
void main();
