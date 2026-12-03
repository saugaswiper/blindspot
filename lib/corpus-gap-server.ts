/**
 * Server half of brief 020 slice 2: label clusters with Gemini (≤ 10 per call)
 * and check for existing systematic reviews outside the uploaded corpus.
 * Receives titles and counts only (see `CorpusTopicsRequestSchema`).
 */

import { generateClusterLabels } from "@/lib/gemini";
import { searchExistingReviews as searchPubmed } from "@/lib/pubmed";
import { searchExistingReviews as searchOpenAlex } from "@/lib/openalex";
import { searchExistingReviews as searchEuropePmc } from "@/lib/europepmc";
import { mergeReviews } from "@/lib/cron-search";
import { isLivingReview } from "@/lib/living-review-detection";
import { searchOSFRegistrations } from "@/lib/osf-registry";
import {
  buildLabelPrompt,
  fallbackQuery,
  scoreOpportunity,
  validateClusterLabels,
  type ClusterLabel,
  type ClusterSummary,
  type OpportunityScore,
  type OutsideReviewCheck,
} from "@/lib/corpus-gap";
import type { ExistingReview } from "@/types";

export const LABEL_BATCH = 10;
/** Outside checks run for at most this many labelled clusters, largest first. */
export const MAX_OUTSIDE_CHECKS = 15;

export async function labelClusters(
  clusters: ClusterSummary[],
  call: (prompt: string) => Promise<unknown> = generateClusterLabels
): Promise<{ labels: ClusterLabel[]; calls: number }> {
  const labels: ClusterLabel[] = [];
  let calls = 0;
  for (let i = 0; i < clusters.length; i += LABEL_BATCH) {
    const batch = clusters.slice(i, i + LABEL_BATCH);
    let raw: unknown = null;
    try {
      calls++;
      raw = await call(buildLabelPrompt(batch));
    } catch {
      raw = null; // every cluster in the batch becomes null with a reason
    }
    labels.push(...validateClusterLabels(raw, batch));
  }
  return { labels, calls };
}

function withDeadline<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error("deadline")), ms))]);
}

type Searcher = (q: string) => Promise<ExistingReview[]>;

export async function checkOutsideReviews(
  query: string,
  searchers: Searcher[] = [searchPubmed, searchOpenAlex, searchEuropePmc],
  deadlineMs = 25_000
): Promise<OutsideReviewCheck> {
  const settled = await Promise.allSettled(searchers.map((s) => withDeadline(s(query), deadlineMs)));
  const ok = settled.filter((r): r is PromiseFulfilledResult<ExistingReview[]> => r.status === "fulfilled");
  if (!ok.length) return { status: "unavailable", count: 0, latestYear: null, livingReview: false, top: [], query };
  let merged: ExistingReview[] = [];
  for (const r of ok) merged = mergeReviews(merged, r.value);
  const dated = merged.filter((r) => r.year > 0).sort((a, b) => b.year - a.year);
  return {
    status: "checked",
    count: merged.length,
    latestYear: dated[0]?.year ?? null,
    livingReview: merged.some((r) => isLivingReview(r.title, r.abstract_snippet ?? "")),
    top: dated.slice(0, 5).map(({ title, year, doi, pmid, source }) => ({ title, year, doi, pmid, source })),
    query,
  };
}

export interface AnalyzedTopic {
  clusterId: string;
  label: ClusterLabel;
  outside: OutsideReviewCheck;
  opportunity: OpportunityScore;
}

export async function analyzeClusters(
  clusters: ClusterSummary[],
  deps: {
    label?: (prompt: string) => Promise<unknown>;
    searchers?: Searcher[];
    currentYear?: number;
    /** Registered-protocol count (OSF via SHARE); null = not checked. Brief 022. */
    registry?: (query: string) => Promise<number | null>;
  } = {}
): Promise<{ topics: AnalyzedTopic[]; geminiCalls: number }> {
  const { labels, calls } = await labelClusters(clusters, deps.label);
  const byId = new Map(labels.map((l) => [l.clusterId, l]));
  const queryFor = (c: ClusterSummary) => {
    const fromLabel = byId.get(c.clusterId)?.searchQuery;
    if (fromLabel) return { q: fromLabel, source: "label" as const };
    const fromTerms = fallbackQuery(c.topTerms);
    return fromTerms ? { q: fromTerms, source: "terms" as const } : null;
  };
  const toCheck = new Set(
    clusters
      .filter((c) => queryFor(c))
      .sort((a, b) => b.size - a.size)
      .slice(0, MAX_OUTSIDE_CHECKS)
      .map((c) => c.clusterId)
  );
  const outside = new Map<string, OutsideReviewCheck>();
  await Promise.all(
    clusters.map(async (c) => {
      const query = queryFor(c);
      outside.set(
        c.clusterId,
        query && toCheck.has(c.clusterId)
          ? {
              ...(await checkOutsideReviews(query.q, deps.searchers)),
              querySource: query.source,
              osfRegistrations: await (deps.registry ?? searchOSFRegistrations)(query.q).catch(() => null),
            }
          : { status: "skipped", count: 0, latestYear: null, livingReview: false, top: [], query: query?.q ?? null, querySource: query?.source }
      );
    })
  );
  const year = deps.currentYear ?? new Date().getFullYear();
  const topics = clusters
    .map((c) => ({
      clusterId: c.clusterId,
      label: byId.get(c.clusterId)!,
      outside: outside.get(c.clusterId)!,
      opportunity: scoreOpportunity(c, outside.get(c.clusterId)!, year),
    }))
    .sort((a, b) => b.opportunity.score - a.opportunity.score);
  return { topics, geminiCalls: calls };
}
