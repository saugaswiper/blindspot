/**
 * Corpus topic gaps (brief 020 slice 2): what crosses the wire, how labels are
 * validated (cite-or-null), and the transparent review-opportunity score.
 *
 * The client builds `ClusterSummary` from its local records: top terms, up to 8
 * titles, and counts. Abstracts never leave the browser; the request schema is
 * strict, so an `abstract` (or any unknown) field is rejected.
 */

import { z } from "zod";
import { getFeasibilityScore } from "@/lib/feasibility";
import type { FeasibilityScore } from "@/types";
import type { CorpusRecord } from "@/lib/corpus-import";
import type { TopicCluster } from "@/lib/corpus-topics";

const yearCounts = z.record(z.string().regex(/^\d{4}$/), z.number().int().min(0));

export const ClusterSummarySchema = z
  .object({
    clusterId: z.string().min(1).max(40),
    topTerms: z.array(z.string().min(1).max(60)).min(1).max(20),
    sampleTitles: z.array(z.string().min(1).max(500)).min(1).max(8),
    size: z.number().int().min(1),
    /** Primary (non-review) records per publication year. */
    primaryYearHist: yearCounts,
    /** Publication years of systematic reviews / meta-analyses found inside the cluster. */
    insideReviewYears: z.array(z.number().int().min(1800).max(2100)).max(500),
    cohesion: z.number().min(0).max(1),
  })
  .strict();

export const CorpusTopicsRequestSchema = z
  .object({
    clusters: z.array(ClusterSummarySchema).min(1).max(25),
  })
  .strict();

export type ClusterSummary = z.infer<typeof ClusterSummarySchema>;

const REVIEW_PT = /systematic review|meta-analysis|meta analysis|review/i;
const REVIEW_TITLE = /systematic review|meta-analys|metaanalys|umbrella review|scoping review/i;

/** A record counts as a review (not primary evidence) by publication type or title. */
export function isReviewRecord(r: Pick<CorpusRecord, "title" | "pubTypes">): boolean {
  return r.pubTypes.some((p) => REVIEW_PT.test(p)) || REVIEW_TITLE.test(r.title);
}

/** Client side: build the titles-and-counts summary for one cluster. */
export function buildClusterSummary(cluster: TopicCluster, byId: Map<string, CorpusRecord>): ClusterSummary {
  const primaryYearHist: Record<string, number> = {};
  const insideReviewYears: number[] = [];
  for (const id of cluster.memberIds) {
    const r = byId.get(id);
    if (!r) continue;
    if (isReviewRecord(r)) {
      if (r.year) insideReviewYears.push(r.year);
    } else if (r.year) {
      primaryYearHist[r.year] = (primaryYearHist[r.year] ?? 0) + 1;
    }
  }
  return {
    clusterId: cluster.clusterId,
    topTerms: cluster.topTerms,
    sampleTitles: cluster.representativeIds
      .map((id) => byId.get(id)?.title?.slice(0, 500) ?? "")
      .filter(Boolean)
      .slice(0, 8),
    size: cluster.size,
    primaryYearHist,
    insideReviewYears: insideReviewYears.slice(0, 500),
    cohesion: Math.min(1, Math.max(0, cluster.cohesion)),
  };
}

// ---------------------------------------------------------------------------
// Labels: cite-or-null, enforced in code (not trusted from the model).
// ---------------------------------------------------------------------------

export interface ClusterLabel {
  clusterId: string;
  label: string | null;
  reviewQuestion: string | null;
  pico: { population: string; intervention: string; comparison: string; outcome: string } | null;
  searchQuery: string | null;
  supportingTerms: string[];
  supportingTitles: number[];
  reason: string | null;
}

const RawLabel = z.object({
  clusterId: z.string(),
  label: z.string().nullable().optional(),
  reviewQuestion: z.string().nullable().optional(),
  pico: z
    .object({ population: z.string(), intervention: z.string(), comparison: z.string(), outcome: z.string() })
    .nullable()
    .optional(),
  searchQuery: z.string().nullable().optional(),
  supportingTerms: z.array(z.string()).optional(),
  supportingTitles: z.array(z.number()).optional(),
  reason: z.string().nullable().optional(),
});

/**
 * Validate model output against the clusters it was given. A label survives only
 * if it cites ≥ 2 of that cluster's own terms and ≥ 1 valid title number; any
 * citation not found in the input is dropped. Unsupported labels become null.
 */
export function validateClusterLabels(raw: unknown, clusters: ClusterSummary[]): ClusterLabel[] {
  const list = (raw as { clusters?: unknown })?.clusters;
  const parsed = new Map<string, z.infer<typeof RawLabel>>();
  if (Array.isArray(list)) {
    for (const item of list) {
      const r = RawLabel.safeParse(item);
      if (r.success && !parsed.has(r.data.clusterId)) parsed.set(r.data.clusterId, r.data);
    }
  }
  return clusters.map((c) => {
    const r = parsed.get(c.clusterId);
    const empty = (reason: string): ClusterLabel => ({
      clusterId: c.clusterId, label: null, reviewQuestion: null, pico: null, searchQuery: null,
      supportingTerms: [], supportingTitles: [], reason,
    });
    if (!r) return empty("no label returned for this cluster");
    const terms = new Set(c.topTerms.map((t) => t.toLowerCase()));
    const supportingTerms = (r.supportingTerms ?? []).filter((t) => terms.has(t.toLowerCase()));
    const supportingTitles = (r.supportingTitles ?? []).filter((n) => Number.isInteger(n) && n >= 1 && n <= c.sampleTitles.length);
    if (!r.label) return { ...empty(r.reason ?? "model could not label this cluster"), supportingTerms, supportingTitles };
    if (supportingTerms.length < 2 || supportingTitles.length < 1) {
      return { ...empty("label not supported by the cluster's own terms and titles"), supportingTerms, supportingTitles };
    }
    return {
      clusterId: c.clusterId,
      label: r.label.trim(),
      reviewQuestion: r.reviewQuestion?.trim() || null,
      pico: r.pico ?? null,
      searchQuery: r.searchQuery?.trim() || null,
      supportingTerms,
      supportingTitles,
      reason: null,
    };
  });
}

/** The user prompt for one labelling batch (≤ 10 clusters): numbered titles and terms only. */
export function buildLabelPrompt(clusters: ClusterSummary[]): string {
  return clusters
    .map(
      (c) =>
        `Cluster ${c.clusterId} (${c.size} records)\nTerms: ${c.topTerms.join(", ")}\nTitles:\n` +
        c.sampleTitles.map((t, i) => `${i + 1}. ${t}`).join("\n")
    )
    .join("\n\n");
}

// ---------------------------------------------------------------------------
// Opportunity score: every component returned, no hidden weights.
// ---------------------------------------------------------------------------

export interface OutsideReviewCheck {
  status: "checked" | "unavailable" | "skipped";
  count: number;
  latestYear: number | null;
  livingReview: boolean;
  /** Most recent matches, newest first (max 5). */
  top: { title: string; year: number; doi?: string; pmid?: string; source?: string }[];
  query: string | null;
  /** Where the query came from: the model's label, or the cluster's own top terms (fallback). */
  querySource?: "label" | "terms";
  /**
   * OSF registrations matching the same query (brief 022): a protocol may already be
   * registered even when no review is published. null/undefined = not checked.
   * PROSPERO has no working API, so it is never reported as checked.
   */
  osfRegistrations?: number | null;
}

/**
 * Fallback outside-check query when labelling fails: the cluster's top 3 terms
 * joined with AND, so the gap check never depends on the LLM being available.
 */
export function fallbackQuery(topTerms: string[]): string | null {
  const terms = topTerms.filter((t) => /^[a-z0-9-]{3,}$/i.test(t)).slice(0, 3);
  return terms.length >= 2 ? terms.join(" AND ") : null;
}

export type GapStatus = "open_gap" | "update_opportunity" | "recently_reviewed" | "insufficient_evidence" | "unverified";

export interface OpportunityScore {
  score: number;
  status: GapStatus;
  components: {
    primaryStudies: number;
    feasibility: FeasibilityScore;
    feasibilityPoints: number;
    latestReviewYear: number | null;
    latestReviewWhere: "inside" | "outside" | null;
    yearsSinceReview: number | null;
    recencyPoints: number;
    primarySinceReview: number;
    newEvidencePoints: number;
    recentFiveYears: number;
    priorFiveYears: number;
    growthPoints: number;
    livingReview: boolean;
    livingPenalty: number;
  };
  formula: string;
}

export const OPPORTUNITY_FORMULA =
  "score = feasibility (High 30, Moderate 20, Low 10, Insufficient 0) + review recency (no review found 30; ≥10 y 25; 5–9 y 15; 2–4 y 5; <2 y 0) " +
  "+ new evidence since the latest review (25 × min(1, primary studies after it / 20)) + growth (last 5 y vs prior 5 y: ≥1.5× 15; ≥1× 8; else 0) " +
  "− 30 if a living review exists; clamped to 0–100. Status needs the outside-corpus review check; without it the topic is 'unverified'.";

const FEAS_POINTS: Record<FeasibilityScore, number> = { High: 30, Moderate: 20, Low: 10, Insufficient: 0 };

export function scoreOpportunity(c: ClusterSummary, outside: OutsideReviewCheck, currentYear: number): OpportunityScore {
  const years = Object.entries(c.primaryYearHist).map(([y, n]) => [Number(y), n] as const);
  const primaryStudies = years.reduce((s, [, n]) => s + n, 0);
  const feasibility = getFeasibilityScore(primaryStudies);
  const insideLatest = c.insideReviewYears.length ? Math.max(...c.insideReviewYears) : null;
  const outsideLatest = outside.status === "checked" ? outside.latestYear : null;
  const latestReviewYear =
    insideLatest === null ? outsideLatest : outsideLatest === null ? insideLatest : Math.max(insideLatest, outsideLatest);
  const latestReviewWhere =
    latestReviewYear === null ? null : latestReviewYear === outsideLatest ? "outside" : "inside";
  const yearsSinceReview = latestReviewYear === null ? null : Math.max(0, currentYear - latestReviewYear);
  const recencyPoints =
    yearsSinceReview === null ? 30 : yearsSinceReview >= 10 ? 25 : yearsSinceReview >= 5 ? 15 : yearsSinceReview >= 2 ? 5 : 0;
  const primarySinceReview =
    latestReviewYear === null ? primaryStudies : years.filter(([y]) => y > latestReviewYear).reduce((s, [, n]) => s + n, 0);
  const newEvidencePoints = Math.round(25 * Math.min(1, primarySinceReview / 20));
  const recentFiveYears = years.filter(([y]) => y > currentYear - 5).reduce((s, [, n]) => s + n, 0);
  const priorFiveYears = years.filter(([y]) => y > currentYear - 10 && y <= currentYear - 5).reduce((s, [, n]) => s + n, 0);
  const growth = priorFiveYears === 0 ? (recentFiveYears > 0 ? Infinity : 0) : recentFiveYears / priorFiveYears;
  const growthPoints = growth >= 1.5 ? 15 : growth >= 1 ? 8 : 0;
  const livingReview = outside.status === "checked" && outside.livingReview;
  const livingPenalty = livingReview ? 30 : 0;
  const raw = FEAS_POINTS[feasibility] + recencyPoints + newEvidencePoints + growthPoints - livingPenalty;
  const score = Math.max(0, Math.min(100, raw));

  let status: GapStatus;
  if (feasibility === "Insufficient") status = "insufficient_evidence";
  else if (outside.status !== "checked") status = "unverified";
  else if (latestReviewYear === null) status = "open_gap";
  else if (yearsSinceReview! < 2 || livingReview) status = "recently_reviewed";
  else status = "update_opportunity";

  return {
    score,
    status,
    components: {
      primaryStudies, feasibility, feasibilityPoints: FEAS_POINTS[feasibility],
      latestReviewYear, latestReviewWhere, yearsSinceReview, recencyPoints,
      primarySinceReview, newEvidencePoints, recentFiveYears, priorFiveYears, growthPoints,
      livingReview, livingPenalty,
    },
    formula: OPPORTUNITY_FORMULA,
  };
}
