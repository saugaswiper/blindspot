/**
 * Brief 020 slice 1 evaluation: does topic discovery recover known topics?
 * Truth: Cochrane Set B (Chan et al. 2025, doi:10.17632/7sgmg89zb6.1, CC BY 4.0) —
 * each review's records form one "true topic". Mix reviews, cluster, compare.
 * Writes metrics only (no record text) to spec/benchmarks/020-topics.json.
 *
 * Run: npx tsx scripts/eval-corpus-topics.ts [--mix 8] [--skip-full]
 * Needs the Set B cache (npx tsx scripts/fetch-chan2025-setb.ts).
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseSetBReview, reviewIdFromFile, type SetBReview } from "@/lib/screening-benchmark-setb";
import { clusterAgreement, defaultK, discoverTopics, includeCapture, type TopicInput } from "@/lib/corpus-topics";
import { dedupeCorpus, importCorpus } from "@/lib/corpus-import";

const arg = (k: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined; };
const mixSize = Number(arg("mix") ?? 8);
const dir = join(homedir(), ".cache/blindspot/chan2025/x");

const reviews: SetBReview[] = readdirSync(dir).sort().flatMap((f) => {
  const id = reviewIdFromFile(f);
  return id ? [parseSetBReview(id, readFileSync(join(dir, f), "utf8"))] : [];
});

function evaluate(set: SetBReview[], k?: number) {
  const recs: TopicInput[] = [];
  const truth: string[] = [];
  const isInclude: boolean[] = [];
  for (const r of set) for (const x of r.records) {
    recs.push({ id: `${r.reviewId}:${x.id}`, title: x.title, abstract: x.abstract });
    truth.push(r.reviewId);
    isInclude.push(x.label);
  }
  const t0 = performance.now();
  const res = discoverTopics(recs, { k, seed: 1 });
  const ms = performance.now() - t0;
  const clusters = recs.map((x) => res.assignment.get(x.id)!);
  const agreement = clusterAgreement(clusters, truth);
  const perReview = set.map((r) => {
    const inc = recs.flatMap((x, i) => (truth[i] === r.reviewId && isInclude[i] ? [clusters[i]] : []));
    return { reviewId: r.reviewId, n: r.records.length, includes: inc.length, includeCapture: includeCapture(inc) };
  });
  const caps = perReview.map((p) => p.includeCapture).sort((a, b) => a - b);
  const median = caps.length % 2 ? caps[(caps.length - 1) / 2] : (caps[caps.length / 2 - 1] + caps[caps.length / 2]) / 2;
  return {
    n: recs.length, k: res.themes.length, subtopics: res.subtopics.length, vocabulary: res.vocabularySize,
    purity: agreement.purity, nmi: agreement.nmi,
    includeCapture: { median, worst: caps[0], perReview },
    clusterMs: Math.round(ms),
  };
}

// Mixed corpus: the `mixSize` smallest reviews (deterministic, covers different Cochrane topics).
const mix = [...reviews].sort((a, b) => a.records.length - b.records.length).slice(0, mixSize);
const mixDefault = evaluate(mix);
const mixOracle = evaluate(mix, mixSize);
const out: Record<string, unknown> = {
  dataset: "Chan et al. 2025 Set B, doi:10.17632/7sgmg89zb6.1, CC BY 4.0",
  claimed: true,
  mix: { reviews: mix.map((r) => r.reviewId), defaultK: mixDefault, oracleK: mixOracle },
};
console.log("mix default k:", JSON.stringify(mixDefault, (k, v) => (k === "perReview" ? undefined : v)));
console.log("mix oracle k:", JSON.stringify(mixOracle, (k, v) => (k === "perReview" ? undefined : v)));

// Whole pipeline at 10k: synthesise an RIS export in memory (never written), import, dedupe, cluster.
{
  const recs = mix.flatMap((r) => r.records).slice(0, 10_000);
  const ris = recs.map((x, i) => `TY  - JOUR\nTI  - ${x.title}\nAB  - ${x.abstract ?? ""}\nPY  - 2020\nAN  - ${i}\nER  - `).join("\n");
  const t0 = performance.now();
  const imp = importCorpus(ris, "export.ris");
  const dd = dedupeCorpus(imp.records);
  const res = discoverTopics(dd.records, { seed: 1 });
  out.pipeline10k = {
    input: recs.length, parsed: imp.records.length, malformed: imp.malformed.length, afterDedupe: dd.records.length,
    removed: dd.removed, themes: res.themes.length, totalMs: Math.round(performance.now() - t0),
  };
  console.log("pipeline 10k:", JSON.stringify(out.pipeline10k));
}

if (!process.argv.includes("--skip-full")) {
  const full = evaluate(reviews, reviews.length);
  out.full22 = full;
  console.log("all 22:", JSON.stringify(full, (k, v) => (k === "perReview" ? undefined : v)));
  const fullDefault = evaluate(reviews);
  out.full22DefaultK = fullDefault;
  console.log("all 22 default k:", JSON.stringify(fullDefault, (k, v) => (k === "perReview" ? undefined : v)));
}

writeFileSync("spec/benchmarks/020-topics.json", JSON.stringify(out, null, 2) + "\n");
console.log("wrote spec/benchmarks/020-topics.json; defaultK for mix n:", defaultK(mix.reduce((s, r) => s + r.records.length, 0)));
