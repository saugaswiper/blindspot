/**
 * Brief 020 slice 2 evaluation: on a mix of Cochrane Set B reviews, does the
 * outside-corpus review check find each source review (so the topic is never
 * called an open gap)? Uses real Gemini labelling and real PubMed / OpenAlex /
 * Europe PMC searches. Writes metrics, labels and queries only (no record text)
 * to spec/benchmarks/020-gaps.json.
 *
 * Run (needs GEMINI_API_KEY, Set B cache): npx tsx scripts/eval-corpus-gaps.ts [--mix 8]
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseSetBReview, reviewIdFromFile, type SetBReview } from "@/lib/screening-benchmark-setb";
import { discoverTopics, type TopicInput } from "@/lib/corpus-topics";
import { buildClusterSummary } from "@/lib/corpus-gap";
import { analyzeClusters } from "@/lib/corpus-gap-server";
import { tokenize } from "@/lib/screening-ranker";
import { searchExistingReviews as pubmed } from "@/lib/pubmed";
import { searchExistingReviews as openalex } from "@/lib/openalex";
import { searchExistingReviews as europepmc } from "@/lib/europepmc";
import type { CorpusRecord } from "@/lib/corpus-import";
import type { ExistingReview } from "@/types";

const arg = (k: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined; };
const mixSize = Number(arg("mix") ?? 8);
const dir = join(homedir(), ".cache/blindspot/chan2025/x");

function jaccard(a: string, b: string): number {
  const A = new Set(tokenize(a));
  const B = new Set(tokenize(b));
  const inter = [...A].filter((t) => B.has(t)).length;
  return inter / (A.size + B.size - inter || 1);
}

async function main() {
  const reviews: SetBReview[] = readdirSync(dir).sort().flatMap((f) => {
    const id = reviewIdFromFile(f);
    return id ? [parseSetBReview(id, readFileSync(join(dir, f), "utf8"))] : [];
  });
  const mix = [...reviews].sort((a, b) => a.records.length - b.records.length).slice(0, mixSize);

  const recs: CorpusRecord[] = [];
  const src: string[] = [];
  const inc: boolean[] = [];
  for (const r of mix) for (const x of r.records) {
    recs.push({ id: `${r.reviewId}:${x.id}`, title: x.title, abstract: x.abstract, year: null, pubTypes: [], keywords: [], source: "csv" });
    src.push(r.reviewId);
    inc.push(x.label);
  }
  const topics = discoverTopics(recs as TopicInput[], { seed: 1 });
  const byId = new Map(recs.map((r) => [r.id, r]));
  const summaries = topics.themes.slice(0, 25).map((t) => buildClusterSummary(t, byId));

  // Record every outside result per query so the source review can be matched in full, not just the top 5.
  const seen = new Map<string, ExistingReview[]>();
  const record = (fn: (q: string) => Promise<ExistingReview[]>) => async (q: string) => {
    const out = await fn(q);
    seen.set(q, (seen.get(q) ?? []).concat(out));
    return out;
  };
  const t0 = performance.now();
  const { topics: analyzed, geminiCalls } = await analyzeClusters(summaries, { searchers: [record(pubmed), record(openalex), record(europepmc)] });
  const ms = Math.round(performance.now() - t0);
  const byCluster = new Map(analyzed.map((a) => [a.clusterId, a]));

  const perReview = mix.map((r) => {
    // The review's topic = the theme holding most of its included studies.
    const counts = new Map<string, number>();
    recs.forEach((x, i) => { if (src[i] === r.reviewId && inc[i]) { const c = topics.assignment.get(x.id)!; counts.set(c, (counts.get(c) ?? 0) + 1); } });
    const clusterId = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
    const a = clusterId ? byCluster.get(clusterId) : undefined;
    const found = a?.outside.query ? seen.get(a.outside.query) ?? [] : [];
    const best = found.map((x) => ({ sim: jaccard(x.title, r.protocol.title), year: x.year })).sort((p, q) => q.sim - p.sim)[0];
    return {
      reviewId: r.reviewId,
      clusterId,
      label: a?.label.label ?? null,
      labelReason: a?.label.reason ?? null,
      searchQuery: a?.outside.query ?? null,
      outsideStatus: a?.outside.status ?? "missing",
      outsideCount: a?.outside.count ?? 0,
      latestYear: a?.outside.latestYear ?? null,
      sourceTitleSimilarity: best ? Math.round(best.sim * 100) / 100 : 0,
      foundSourceReview: !!best && best.sim >= 0.5,
      notCalledOpen: a?.opportunity.status !== "open_gap",
      atLeastOneReviewFound: (a?.outside.count ?? 0) > 0,
    };
  });
  const out = {
    dataset: "Chan et al. 2025 Set B, doi:10.17632/7sgmg89zb6.1, CC BY 4.0",
    claimed: true,
    mix: mix.map((r) => r.reviewId),
    clusters: summaries.length,
    geminiCalls,
    labelled: analyzed.filter((a) => a.label.label).length,
    wallMs: ms,
    foundSourceReview: perReview.filter((p) => p.foundSourceReview).length,
    atLeastOneReviewFound: perReview.filter((p) => p.atLeastOneReviewFound).length,
    calledOpenWrongly: perReview.filter((p) => !p.notCalledOpen).length,
    matchRule: "Jaccard similarity of title tokens ≥ 0.5 between an outside result and the Cochrane review's title",
    perReview,
  };
  writeFileSync("spec/benchmarks/020-gaps.json", JSON.stringify(out, null, 2) + "\n");
  console.log(JSON.stringify({ ...out, perReview: undefined }));
  for (const p of perReview) console.log(p.reviewId, p.clusterId, p.outsideStatus, p.outsideCount, p.sourceTitleSimilarity, p.foundSourceReview ? "FOUND" : "-", "|", p.label, "|", p.searchQuery);
}

main();
