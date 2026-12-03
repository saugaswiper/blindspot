import { describe, expect, it } from "vitest";
import {
  CorpusTopicsRequestSchema, buildClusterSummary, isReviewRecord, scoreOpportunity, validateClusterLabels,
  type ClusterSummary, type OutsideReviewCheck,
} from "@/lib/corpus-gap";
import { analyzeClusters, checkOutsideReviews, labelClusters } from "@/lib/corpus-gap-server";
import type { CorpusRecord } from "@/lib/corpus-import";
import type { TopicCluster } from "@/lib/corpus-topics";

const summary = (p: Partial<ClusterSummary> = {}): ClusterSummary => ({
  clusterId: "t1", topTerms: ["ketamine", "depression", "infusion", "esketamine"], sampleTitles: ["Ketamine for depression", "Esketamine nasal spray"],
  size: 120, primaryYearHist: {}, insideReviewYears: [], cohesion: 0.3, ...p,
});
const hist = (pairs: [number, number][]) => Object.fromEntries(pairs.map(([y, n]) => [String(y), n]));
const checked = (p: Partial<OutsideReviewCheck> = {}): OutsideReviewCheck => ({ status: "checked", count: 0, latestYear: null, livingReview: false, top: [], query: "q", ...p });

describe("request schema (titles and counts only)", () => {
  it("accepts a summary and rejects abstracts or unknown fields", () => {
    expect(CorpusTopicsRequestSchema.safeParse({ clusters: [summary()] }).success).toBe(true);
    expect(CorpusTopicsRequestSchema.safeParse({ clusters: [{ ...summary(), abstracts: ["x"] }] }).success).toBe(false);
    expect(CorpusTopicsRequestSchema.safeParse({ clusters: [{ ...summary(), abstract: "x" }] }).success).toBe(false);
    expect(CorpusTopicsRequestSchema.safeParse({ clusters: [summary()], records: [] }).success).toBe(false);
    expect(CorpusTopicsRequestSchema.safeParse({ clusters: [summary({ sampleTitles: Array(9).fill("t") })] }).success).toBe(false);
    expect(CorpusTopicsRequestSchema.safeParse({ clusters: Array(26).fill(summary()) }).success).toBe(false);
  });
});

describe("buildClusterSummary", () => {
  it("splits primary vs review records and keeps only titles + counts", () => {
    const recs: CorpusRecord[] = [
      { id: "a", title: "Trial A", abstract: "secret abstract", year: 2020, pubTypes: ["Randomized Controlled Trial"], keywords: [], source: "medline" },
      { id: "b", title: "A systematic review of B", abstract: "secret", year: 2018, pubTypes: [], keywords: [], source: "medline" },
      { id: "c", title: "Trial C", abstract: null, year: 2020, pubTypes: ["Journal Article"], keywords: [], source: "medline" },
    ];
    const cluster = { clusterId: "t1", parentId: null, size: 3, topTerms: ["x"], representativeIds: ["a", "b"], cohesion: 0.4, yearHist: {}, pubTypeMix: {}, memberIds: ["a", "b", "c"] } as TopicCluster;
    const s = buildClusterSummary(cluster, new Map(recs.map((r) => [r.id, r])));
    expect(s.primaryYearHist).toEqual({ "2020": 2 });
    expect(s.insideReviewYears).toEqual([2018]);
    expect(JSON.stringify(s)).not.toContain("secret");
    expect(CorpusTopicsRequestSchema.safeParse({ clusters: [s] }).success).toBe(true);
    expect(isReviewRecord({ title: "x", pubTypes: ["Meta-Analysis"] })).toBe(true);
  });
});

describe("validateClusterLabels (cite-or-null)", () => {
  const c = summary();
  it("keeps a label citing ≥2 own terms and ≥1 valid title", () => {
    const [l] = validateClusterLabels({ clusters: [{ clusterId: "t1", label: "Ketamine for depression", reviewQuestion: "Q?", pico: null, searchQuery: "ketamine AND depression", supportingTerms: ["Ketamine", "depression", "made-up"], supportingTitles: [1, 7] }] }, [c]);
    expect(l.label).toBe("Ketamine for depression");
    expect(l.supportingTerms).toEqual(["Ketamine", "depression"]);
    expect(l.supportingTitles).toEqual([1]);
  });
  it("nulls a label whose citations are not in the input", () => {
    const [l] = validateClusterLabels({ clusters: [{ clusterId: "t1", label: "Invented", supportingTerms: ["foo", "bar"], supportingTitles: [9] }] }, [c]);
    expect(l.label).toBeNull();
    expect(l.reason).toMatch(/not supported/);
  });
  it("handles missing clusters and garbage output", () => {
    expect(validateClusterLabels({ clusters: [] }, [c])[0].reason).toMatch(/no label/);
    expect(validateClusterLabels("nonsense", [c])[0].label).toBeNull();
  });
});

describe("scoreOpportunity", () => {
  it("open gap: enough studies, no review anywhere", () => {
    const s = scoreOpportunity(summary({ primaryYearHist: hist([[2019, 5], [2023, 10], [2025, 10]]) }), checked(), 2026);
    expect(s.status).toBe("open_gap");
    expect(s.components.primaryStudies).toBe(25);
    expect(s.score).toBe(30 + 30 + 25 + 15);
  });
  it("update opportunity: old outside review, new evidence since", () => {
    const s = scoreOpportunity(summary({ primaryYearHist: hist([[2012, 10], [2020, 8], [2024, 4]]) }), checked({ latestYear: 2015, count: 3 }), 2026);
    expect(s.status).toBe("update_opportunity");
    expect(s.components.latestReviewWhere).toBe("outside");
    expect(s.components.primarySinceReview).toBe(12);
    expect(s.components.recencyPoints).toBe(25);
  });
  it("recently reviewed (inside the corpus) and living-review penalty", () => {
    const base = summary({ primaryYearHist: hist([[2020, 20]]), insideReviewYears: [2025] });
    expect(scoreOpportunity(base, checked({ latestYear: 2019 }), 2026)).toMatchObject({ status: "recently_reviewed", components: { latestReviewWhere: "inside" } });
    const living = scoreOpportunity(summary({ primaryYearHist: hist([[2020, 20]]) }), checked({ latestYear: 2016, livingReview: true }), 2026);
    expect(living.components.livingPenalty).toBe(30);
    expect(living.status).toBe("recently_reviewed");
  });
  it("never calls a gap open without the outside check; insufficient evidence wins", () => {
    expect(scoreOpportunity(summary({ primaryYearHist: hist([[2020, 20]]) }), { ...checked(), status: "unavailable" }, 2026).status).toBe("unverified");
    expect(scoreOpportunity(summary({ primaryYearHist: hist([[2020, 2]]) }), checked(), 2026).status).toBe("insufficient_evidence");
  });
});

describe("server orchestration (no network)", () => {
  it("batches ≤10 clusters per Gemini call (25 → 3 calls)", async () => {
    const cs = Array.from({ length: 25 }, (_, i) => summary({ clusterId: `t${i}` }));
    const { calls, labels } = await labelClusters(cs, async () => ({ clusters: [] }));
    expect(calls).toBe(3);
    expect(labels).toHaveLength(25);
  });
  it("a failed batch becomes null labels, not an error", async () => {
    const { labels } = await labelClusters([summary()], async () => { throw new Error("down"); });
    expect(labels[0].label).toBeNull();
  });
  it("outside check merges sources, flags living reviews, survives a failing source", async () => {
    const r = await checkOutsideReviews("q", [
      async () => [{ title: "A living systematic review of X", year: 2024, journal: "", abstract_snippet: "", pmid: "1" }],
      async () => [{ title: "Old review", year: 2010, journal: "", abstract_snippet: "", pmid: "1" }, { title: "Other", year: 2018, journal: "", abstract_snippet: "", doi: "10.1/x" }],
      async () => { throw new Error("rate limited"); },
    ]);
    expect(r).toMatchObject({ status: "checked", count: 2, latestYear: 2024, livingReview: true });
    const none = await checkOutsideReviews("q", [async () => { throw new Error("x"); }]);
    expect(none.status).toBe("unavailable");
  });
  it("analyzeClusters falls back to a terms query for unlabelled clusters and skips clusters with no usable query", async () => {
    const cs = [
      summary({ clusterId: "a", primaryYearHist: hist([[2024, 30]]) }),
      summary({ clusterId: "b", primaryYearHist: hist([[2024, 30]]) }),
      summary({ clusterId: "c", topTerms: ["x"], primaryYearHist: hist([[2024, 30]]) }),
    ];
    const label = async () => ({ clusters: [{ clusterId: "a", label: "L", searchQuery: "ketamine AND depression", supportingTerms: ["ketamine", "depression"], supportingTitles: [1] }] });
    const { topics, geminiCalls } = await analyzeClusters(cs, { label, searchers: [async () => []], currentYear: 2026, registry: async () => 7 });
    expect(geminiCalls).toBe(1);
    expect(topics[0].clusterId).toBe("a");
    expect(topics[0].opportunity.status).toBe("open_gap");
    const b = topics.find((t) => t.clusterId === "b")!;
    expect(b.outside).toMatchObject({ status: "checked", querySource: "terms", query: "ketamine AND depression AND infusion", osfRegistrations: 7 });
    const c = topics.find((t) => t.clusterId === "c")!;
    expect(c.outside.status).toBe("skipped");
    expect(c.opportunity.status).toBe("unverified");
  });
});
