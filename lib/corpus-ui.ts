/**
 * Corpus topic discovery UI helpers (brief 020 slice 3): which clusters to send
 * for analysis, what the worker reports back, and CSV export. Pure functions so
 * they run in the worker, the page and tests alike.
 */

import type { TopicCluster, TopicResult } from "@/lib/corpus-topics";
import type { ClusterSummary } from "@/lib/corpus-gap";
import type { AnalyzedTopic } from "@/lib/corpus-gap-server";
import type { CorpusFormat, CsvField } from "@/lib/corpus-import";

/** The route accepts at most 25 clusters per request. */
export const MAX_ANALYSED = 25;
/** Refuse files above this size before reading them (≈ 50k records with abstracts is ~100 MB). */
export const MAX_FILE_BYTES = 250 * 1024 * 1024;

/**
 * The finest-grained topics: a theme's subtopics when it was split, otherwise
 * the theme itself. Largest first; the first `max` are analysed.
 */
export function pickLeafClusters(result: Pick<TopicResult, "themes" | "subtopics">): TopicCluster[] {
  const split = new Set(result.subtopics.map((s) => s.parentId));
  return [...result.themes.filter((t) => !split.has(t.clusterId)), ...result.subtopics].sort(
    (a, b) => b.size - a.size
  );
}

/** One topic as the page shows it: local facts (never sent anywhere) plus the server's analysis when available. */
export interface LocalTopic {
  clusterId: string;
  parentId: string | null;
  parentTerms: string[] | null;
  size: number;
  topTerms: string[];
  sampleTitles: string[];
  yearHist: Record<string, number>;
  cohesion: number;
  insideReviews: number;
}

export interface WorkerSummary {
  fileName: string;
  format: CorpusFormat;
  imported: number;
  malformed: number;
  duplicatesRemoved: number;
  columnMapping?: Record<CsvField, string | null>;
  records: number;
  vocabularySize: number;
  topics: LocalTopic[];
  /** What is sent to /api/corpus/topics (titles and counts only), largest MAX_ANALYSED topics. */
  summaries: ClusterSummary[];
  ms: number;
  /** Local IndexedDB id for the stored corpus; null when it could not be saved (e.g. private mode, quota). */
  corpusId: string | null;
  storeError?: string;
}

export type WorkerMessage =
  | { type: "progress"; stage: "reading" | "parsing" | "deduplicating" | "clustering" | "summarising" | "saving"; detail?: string }
  | { type: "done"; summary: WorkerSummary }
  | { type: "error"; message: string };

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV of the ranked topics: every score component, so the ranking can be checked in a spreadsheet. */
export function topicsToCsv(topics: LocalTopic[], analysis: Map<string, AnalyzedTopic>): string {
  const header = [
    "rank", "cluster_id", "label", "status", "score", "records", "primary_studies", "feasibility",
    "latest_review_year", "latest_review_where", "years_since_review", "primary_since_review",
    "recent_5y", "prior_5y", "living_review", "outside_reviews_found", "outside_query", "query_source",
    "latest_outside_review", "osf_registrations", "top_terms", "review_question", "label_note",
  ];
  const rows = topics.map((t, i) => {
    const a = analysis.get(t.clusterId);
    const c = a?.opportunity.components;
    const latest = a?.outside.top[0];
    return [
      i + 1, t.clusterId, a?.label.label ?? "", a?.opportunity.status ?? "not analysed", a?.opportunity.score ?? "",
      t.size, c?.primaryStudies ?? "", c?.feasibility ?? "",
      c?.latestReviewYear ?? "", c?.latestReviewWhere ?? "", c?.yearsSinceReview ?? "", c?.primarySinceReview ?? "",
      c?.recentFiveYears ?? "", c?.priorFiveYears ?? "", c ? (c.livingReview ? "yes" : "no") : "",
      a?.outside.status === "checked" ? a.outside.count : "", a?.outside.query ?? "", a?.outside.querySource ?? "",
      latest ? `${latest.title} (${latest.year})${latest.doi ? ` doi:${latest.doi}` : ""}` : "",
      typeof a?.outside.osfRegistrations === "number" ? a.outside.osfRegistrations : "not checked",
      t.topTerms.join("; "), a?.label.reviewQuestion ?? "", a?.label.reason ?? "",
    ].map(csvCell).join(",");
  });
  return [header.join(","), ...rows].join("\r\n") + "\r\n";
}

/** Order for display: analysed topics by score (desc), then the rest by size. */
export function rankTopics(topics: LocalTopic[], analysis: Map<string, AnalyzedTopic>): LocalTopic[] {
  return [...topics].sort((a, b) => {
    const sa = analysis.get(a.clusterId)?.opportunity.score;
    const sb = analysis.get(b.clusterId)?.opportunity.score;
    if (sa !== undefined && sb !== undefined) return sb - sa || b.size - a.size;
    if (sa !== undefined) return -1;
    if (sb !== undefined) return 1;
    return b.size - a.size;
  });
}

/** Query text for the existing type-a-topic search when the user starts a review on a topic. */
export function startReviewQuery(t: LocalTopic, a: AnalyzedTopic | undefined): string {
  return (a?.label.label ?? t.topTerms.slice(0, 4).join(" ")).slice(0, 200);
}
