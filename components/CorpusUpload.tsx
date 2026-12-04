"use client";

/**
 * Upload a database export → topics → ranked review opportunities (brief 020 slice 3).
 * Parsing and clustering run in a Web Worker; records never leave the browser.
 * Only cluster summaries (terms, ≤ 8 titles, counts) go to /api/corpus/topics.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { AnalyzedTopic } from "@/lib/corpus-gap-server";
import type { GapStatus } from "@/lib/corpus-gap";
import { SafeNumberTicker } from "@/components/magicui/safe";
import { browserStore, deleteCorpus, listCorpora, type CorpusMeta } from "@/lib/corpus-store";
import { plainRegistryQuery, registrySearchUrl } from "@/lib/registry-status";
import {
  MAX_FILE_BYTES,
  rankTopics,
  startReviewQuery,
  topicsToCsv,
  type LocalTopic,
  type WorkerMessage,
  type WorkerSummary,
} from "@/lib/corpus-ui";

type Phase =
  | { kind: "idle" }
  | { kind: "working"; stage: string; detail?: string }
  | { kind: "error"; message: string }
  | { kind: "ready"; summary: WorkerSummary };

type Analysis =
  | { kind: "none" }
  | { kind: "running" }
  | { kind: "signin" }
  | { kind: "failed"; message: string }
  | { kind: "done"; byId: Map<string, AnalyzedTopic>; formula: string };

const STAGE_TEXT: Record<string, string> = {
  reading: "Reading file",
  parsing: "Parsing records",
  deduplicating: "Removing duplicates",
  clustering: "Finding topics",
  summarising: "Summarising topics",
  saving: "Saving records in this browser",
};

const STATUS: Record<GapStatus, { text: string; color: string; bg: string }> = {
  open_gap: { text: "Open gap: no review found", color: "var(--success)", bg: "var(--success-bg)" },
  update_opportunity: { text: "Update opportunity", color: "var(--brand)", bg: "var(--surface-2)" },
  recently_reviewed: { text: "Recently reviewed", color: "var(--foreground)", bg: "var(--warning-bg)" },
  insufficient_evidence: { text: "Too few primary studies", color: "var(--foreground)", bg: "var(--surface-2)" },
  unverified: { text: "Not checked outside your export", color: "var(--foreground)", bg: "var(--surface-2)" },
};

function reviewLink(r: { doi?: string; pmid?: string }): string | null {
  if (r.doi) return `https://doi.org/${r.doi}`;
  if (r.pmid) return `https://pubmed.ncbi.nlm.nih.gov/${r.pmid}/`;
  return null;
}

function YearTrend({ hist }: { hist: Record<string, number> }) {
  const years = Object.keys(hist).map(Number).sort((a, b) => a - b);
  if (!years.length) return null;
  const from = Math.max(years[0], years[years.length - 1] - 19);
  const span = Array.from({ length: years[years.length - 1] - from + 1 }, (_, i) => from + i);
  const max = Math.max(...span.map((y) => hist[y] ?? 0), 1);
  const text = span.filter((y) => hist[y]).map((y) => `${y}: ${hist[y]}`).join(", ");
  return (
    <div>
      <div className="flex items-end gap-px h-8" role="img" aria-label={`Records per year, ${from} to ${span[span.length - 1]}. ${text}`}>
        {span.map((y) => (
          <div
            key={y}
            className="flex-1 rounded-sm"
            style={{ height: `${Math.max(4, ((hist[y] ?? 0) / max) * 100)}%`, background: hist[y] ? "var(--accent)" : "var(--border)" }}
          />
        ))}
      </div>
      <div className="flex justify-between text-[11px] mt-1" style={{ color: "var(--muted)" }} aria-hidden="true">
        <span>{from}</span>
        <span>{span[span.length - 1]}</span>
      </div>
    </div>
  );
}

function TopicCard({ rank, topic, a, corpusId }: { rank: number; topic: LocalTopic; a: AnalyzedTopic | undefined; corpusId: string | null }) {
  const heading = a?.label.label ?? topic.topTerms.slice(0, 4).join(" · ");
  const status = a ? STATUS[a.opportunity.status] : null;
  const c = a?.opportunity.components;
  const latest = a?.outside.top[0];
  const q = startReviewQuery(topic, a);
  return (
    <li className="rounded-lg p-4 sm:p-5" style={{ background: "var(--surface)", border: "1px solid var(--border)" }}>
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <span className="font-serif text-2xl leading-none" style={{ color: "var(--accent)" }} aria-hidden="true">
          {rank}
        </span>
        <div className="flex-1 min-w-[12rem]">
          <h3 className="font-semibold text-base leading-snug" style={{ color: "var(--foreground)" }}>
            <span className="sr-only">Topic {rank}: </span>
            {heading}
          </h3>
          {!a?.label.label && (
            <p className="text-xs mt-0.5" style={{ color: "var(--muted)" }}>
              {a?.label.reason ? `Unlabelled (${a.label.reason}); shown by its top terms.` : "Shown by its top terms."}
            </p>
          )}
          {topic.parentTerms && (
            <p className="text-xs mt-0.5" style={{ color: "var(--muted)" }}>
              Part of a broader theme: {topic.parentTerms.join(", ")}
            </p>
          )}
        </div>
        {a && (
          <div className="text-right">
            <p className="text-2xl font-semibold leading-none" style={{ color: "var(--foreground)" }}>
              <SafeNumberTicker value={a.opportunity.score} />
              <span className="text-xs font-normal" style={{ color: "var(--muted)" }}>
                /100<span className="sr-only"> opportunity score</span>
              </span>
            </p>
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-2 mt-3 text-xs">
        {status && (
          <span className="px-2 py-0.5 rounded-full font-medium" style={{ color: status.color, background: status.bg, border: `1px solid ${status.color}` }}>
            {status.text}
          </span>
        )}
        <span className="px-2 py-0.5 rounded-full" style={{ color: "var(--muted)", border: "1px solid var(--border)" }}>
          {topic.size.toLocaleString("en-US")} records in your export
        </span>
        {topic.cohesion < 0.12 && (
          <span className="px-2 py-0.5 rounded-full" style={{ color: "var(--foreground)", background: "var(--warning-bg)", border: "1px solid var(--warning)" }}>
            Loose topic: records are mixed
          </span>
        )}
      </div>

      {a?.label.reviewQuestion && (
        <p className="text-sm mt-3" style={{ color: "var(--foreground)" }}>
          <span className="font-medium">Possible question: </span>
          {a.label.reviewQuestion}
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2 mt-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider mb-1" style={{ color: "var(--muted)" }}>Representative titles</p>
          <ul className="text-sm space-y-1 list-disc pl-4" style={{ color: "var(--foreground)" }}>
            {topic.sampleTitles.slice(0, 4).map((t, i) => (
              <li key={i} className="leading-snug">{t}</li>
            ))}
          </ul>
        </div>
        <div className="space-y-3">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider mb-1" style={{ color: "var(--muted)" }}>Top terms</p>
            <p className="text-sm" style={{ color: "var(--foreground)" }}>{topic.topTerms.slice(0, 10).join(", ")}</p>
          </div>
          <div>
            <p className="text-xs font-medium uppercase tracking-wider mb-1" style={{ color: "var(--muted)" }}>Year trend</p>
            <YearTrend hist={topic.yearHist} />
          </div>
        </div>
      </div>

      {a && (
        <div className="mt-4 text-sm" style={{ color: "var(--foreground)" }}>
          <p>
            <span className="font-medium">Latest systematic review: </span>
            {c?.latestReviewYear ? (
              <>
                {c.latestReviewYear} ({c.latestReviewWhere === "inside" ? "inside your export" : "found outside it"})
                {latest && c.latestReviewWhere === "outside" && (
                  <>
                    {": "}
                    {reviewLink(latest) ? (
                      <a href={reviewLink(latest)!} target="_blank" rel="noopener noreferrer" className="underline" style={{ color: "var(--brand)" }}>
                        {latest.title}
                        <span className="sr-only"> (opens in a new tab)</span>
                      </a>
                    ) : (
                      latest.title
                    )}
                  </>
                )}
              </>
            ) : a.outside.status === "checked" ? (
              "none found inside or outside your export"
            ) : (
              "not checked outside your export"
            )}
          </p>
          <p className="mt-1">
            <span className="font-medium">Registered protocols: </span>
            {typeof a.outside.osfRegistrations === "number" ? (
              <a href={registrySearchUrl("osf", plainRegistryQuery(a.outside.query ?? q))} target="_blank" rel="noopener noreferrer" className="underline" style={{ color: "var(--brand)" }}>
                {a.outside.osfRegistrations.toLocaleString("en-US")} on OSF matching these terms<span className="sr-only"> (opens in a new tab)</span>
              </a>
            ) : (
              "OSF not checked"
            )}
            {"; "}
            <a href={registrySearchUrl("prospero", q)} target="_blank" rel="noopener noreferrer" className="underline" style={{ color: "var(--brand)" }}>
              search PROSPERO yourself<span className="sr-only"> (opens in a new tab)</span>
            </a>{" "}
            (no automatic check exists)
          </p>
          <details className="mt-2">
            <summary className="cursor-pointer text-sm underline" style={{ color: "var(--brand)" }}>How this score was calculated</summary>
            <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 mt-2 text-sm">
              <dt>Feasibility ({c!.feasibility}, {c!.primaryStudies} primary studies)</dt><dd className="text-right">+{c!.feasibilityPoints}</dd>
              <dt>Review recency ({c!.yearsSinceReview === null ? "no review found" : `${c!.yearsSinceReview} years since`})</dt><dd className="text-right">+{c!.recencyPoints}</dd>
              <dt>New studies since that review ({c!.primarySinceReview})</dt><dd className="text-right">+{c!.newEvidencePoints}</dd>
              <dt>Growth (last 5 y {c!.recentFiveYears} vs prior 5 y {c!.priorFiveYears})</dt><dd className="text-right">+{c!.growthPoints}</dd>
              {c!.livingReview && (<><dt>Living review exists</dt><dd className="text-right">−{c!.livingPenalty}</dd></>)}
            </dl>
            {a.outside.query && (
              <p className="text-xs mt-2" style={{ color: "var(--muted)" }}>
                Outside search ({a.outside.querySource === "terms" ? "from top terms" : "from the label"}): <code>{a.outside.query}</code>
                {a.outside.status === "checked" ? `, ${a.outside.count} reviews found` : `, ${a.outside.status}`}
              </p>
            )}
          </details>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        {corpusId && (
          <a
            href={`/corpus/${corpusId}/${encodeURIComponent(topic.clusterId)}?q=${encodeURIComponent(q)}`}
            className="inline-flex items-center min-h-[44px] px-4 rounded-lg text-sm font-medium"
            style={{ background: "var(--accent)", color: "var(--on-accent)" }}
          >
            Screen these {topic.size.toLocaleString("en-US")} records
          </a>
        )}
        <a href={`/?q=${encodeURIComponent(q)}&autosubmit=1`} className="inline-flex items-center min-h-[44px] text-sm underline" style={{ color: "var(--brand)" }}>
          Search live databases for this topic
        </a>
      </div>
    </li>
  );
}

export function CorpusUpload() {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [analysis, setAnalysis] = useState<Analysis>({ kind: "none" });
  const [dragging, setDragging] = useState(false);
  const [storageMb, setStorageMb] = useState<number | null>(null);
  const [saved, setSaved] = useState<CorpusMeta[]>([]);
  const refreshSaved = useCallback(() => {
    const kv = browserStore();
    if (kv) listCorpora(kv).then(setSaved).catch(() => setSaved([]));
  }, []);
  useEffect(() => refreshSaved(), [refreshSaved, phase.kind]);
  const workerRef = useRef<Worker | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => () => workerRef.current?.terminate(), []);

  const analyse = useCallback(async (summary: WorkerSummary) => {
    setAnalysis({ kind: "running" });
    try {
      const res = await fetch("/api/corpus/topics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clusters: summary.summaries }),
      });
      if (res.status === 401) return setAnalysis({ kind: "signin" });
      const data = (await res.json()) as { topics?: AnalyzedTopic[]; formula?: string; error?: string };
      if (!res.ok || !data.topics) return setAnalysis({ kind: "failed", message: data.error ?? "The gap check failed." });
      setAnalysis({ kind: "done", byId: new Map(data.topics.map((t) => [t.clusterId, t])), formula: data.formula ?? "" });
    } catch {
      setAnalysis({ kind: "failed", message: "Network error during the gap check." });
    }
  }, []);

  const start = useCallback(
    (file: File) => {
      if (file.size > MAX_FILE_BYTES) {
        setPhase({ kind: "error", message: "This file is larger than 250 MB. Split your export into smaller searches." });
        return;
      }
      workerRef.current?.terminate();
      setAnalysis({ kind: "none" });
      setPhase({ kind: "working", stage: "reading" });
      const worker = new Worker(new URL("../lib/corpus.worker.ts", import.meta.url));
      workerRef.current = worker;
      worker.onmessage = (e: MessageEvent<WorkerMessage>) => {
        const m = e.data;
        if (m.type === "progress") setPhase({ kind: "working", stage: m.stage, detail: m.detail });
        else if (m.type === "error") {
          setPhase({ kind: "error", message: m.message });
          worker.terminate();
        } else {
          setPhase({ kind: "ready", summary: m.summary });
          navigator.storage?.estimate?.().then((e) => setStorageMb(e.usage ? Math.round(e.usage / 1048576) : null)).catch(() => {});
          worker.terminate();
          void analyse(m.summary);
          requestAnimationFrame(() => resultsRef.current?.focus());
        }
      };
      worker.onerror = () => setPhase({ kind: "error", message: "The file could not be processed in this browser." });
      worker.postMessage({ file });
    },
    [analyse]
  );

  const onFiles = (files: FileList | null) => {
    if (files?.[0]) start(files[0]);
  };

  const byId = analysis.kind === "done" ? analysis.byId : new Map<string, AnalyzedTopic>();
  const ranked = phase.kind === "ready" ? rankTopics(phase.summary.topics, byId) : [];

  const downloadCsv = () => {
    if (phase.kind !== "ready") return;
    const blob = new Blob([topicsToCsv(ranked, byId)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `blindspot-topics-${phase.summary.fileName.replace(/\.[^.]+$/, "")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      <span className="text-xs font-medium tracking-[0.18em] uppercase" style={{ color: "var(--muted)" }}>
        Start from your own search
      </span>
      <h2 className="font-serif text-xl sm:text-2xl mt-1 mb-1 leading-snug" style={{ color: "var(--foreground)" }}>
        Upload a database export, find the review gaps inside it
      </h2>
      <p className="text-sm mb-5 leading-relaxed" style={{ color: "var(--muted)" }}>
        RIS (Embase, Scopus, Web of Science, CINAHL), PubMed MEDLINE (.nbib) or CSV, up to 50,000 records. Records are processed in
        your browser; only topic terms, a few titles and counts are sent to check for existing reviews.
      </p>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          onFiles(e.dataTransfer.files);
        }}
        className="rounded-lg p-6 text-center"
        style={{ border: `2px dashed ${dragging ? "var(--accent)" : "var(--border)"}`, background: dragging ? "var(--surface-2)" : "transparent" }}
      >
        <p className="text-sm mb-3" style={{ color: "var(--foreground)" }}>Drag your export file here, or</p>
        <label
          htmlFor="corpus-file"
          className="inline-flex items-center min-h-[44px] px-5 rounded-lg text-sm font-medium cursor-pointer focus-within:outline focus-within:outline-2"
          style={{ background: "var(--accent)", color: "var(--on-accent)", outlineColor: "var(--ring)" }}
        >
          Choose a file
          <input
            ref={inputRef}
            id="corpus-file"
            type="file"
            accept=".ris,.nbib,.txt,.csv"
            className="sr-only"
            onChange={(e) => {
              onFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </label>
      </div>

      {saved.length > 0 && phase.kind !== "ready" && (
        <div className="mt-4 text-sm" style={{ color: "var(--foreground)" }}>
          <p className="text-xs font-medium uppercase tracking-wider mb-1" style={{ color: "var(--muted)" }}>Saved in this browser</p>
          <ul className="space-y-1">
            {saved.map((m) => (
              <li key={m.corpusId} className="flex flex-wrap items-center gap-x-3">
                <span>
                  {m.fileName} ({m.recordCount.toLocaleString("en-US")} records, {new Date(m.createdAt).toLocaleDateString()})
                </span>
                <button
                  type="button"
                  className="underline min-h-[44px]"
                  style={{ color: "var(--brand)" }}
                  aria-label={`Delete ${m.fileName} and its screening decisions from this browser`}
                  onClick={async () => {
                    const kv = browserStore();
                    if (kv) await deleteCorpus(kv, m.corpusId);
                    refreshSaved();
                  }}
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div aria-live="polite" className="mt-4 text-sm" style={{ color: "var(--foreground)" }}>
        {phase.kind === "working" && (
          <p className="flex items-center gap-2">
            <span className="inline-block h-3 w-3 rounded-full animate-pulse" style={{ background: "var(--accent)" }} aria-hidden="true" />
            {STAGE_TEXT[phase.stage] ?? phase.stage}
            {phase.detail ? ` (${phase.detail})` : ""}…
          </p>
        )}
        {phase.kind === "ready" && analysis.kind === "running" && (
          <p>Found {phase.summary.topics.length} topics. Checking for existing reviews and scoring the largest {phase.summary.summaries.length}…</p>
        )}
      </div>
      {phase.kind === "error" && (
        <p role="alert" className="mt-4 text-sm rounded-lg p-3" style={{ color: "var(--danger)", background: "var(--danger-bg)" }}>
          {phase.message}
        </p>
      )}

      {phase.kind === "ready" && (
        <section className="mt-6" aria-labelledby="corpus-results-heading">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="corpus-results-heading" ref={resultsRef} tabIndex={-1} className="font-serif text-xl outline-none" style={{ color: "var(--foreground)" }}>
              {ranked.length} topics in {phase.summary.fileName}
            </h2>
            <button
              type="button"
              onClick={downloadCsv}
              className="min-h-[44px] px-4 rounded-lg text-sm font-medium"
              style={{ border: "1px solid var(--border)", color: "var(--foreground)", background: "var(--surface)" }}
            >
              Download topics (CSV)
            </button>
          </div>
          <p className="text-xs mt-1" style={{ color: "var(--muted)" }}>
            {phase.summary.imported.toLocaleString("en-US")} records read ({phase.summary.format.toUpperCase()}),{" "}
            {phase.summary.duplicatesRemoved.toLocaleString("en-US")} duplicates removed
            {phase.summary.malformed ? `, ${phase.summary.malformed} ${phase.summary.malformed === 1 ? "entry" : "entries"} with format problems` : ""}; {(phase.summary.ms / 1000).toFixed(1)} s.
            {phase.summary.columnMapping &&
              ` Columns used: ${Object.entries(phase.summary.columnMapping)
                .filter(([, v]) => v)
                .map(([k, v]) => `${k} ← ${v}`)
                .join(", ")}.`}
          </p>
          <p className="text-xs mt-1 flex flex-wrap items-center gap-x-3" style={{ color: "var(--muted)" }}>
            {phase.summary.corpusId ? (
              <>
                <span>Records are saved in this browser only{storageMb !== null ? ` (about ${storageMb} MB used)` : ""}, so you can screen a topic and come back later.</span>
                <button
                  type="button"
                  className="underline min-h-[44px]"
                  style={{ color: "var(--brand)" }}
                  onClick={async () => {
                    const kv = browserStore();
                    if (kv && phase.summary.corpusId) await deleteCorpus(kv, phase.summary.corpusId);
                    setPhase({ kind: "idle" });
                    refreshSaved();
                    setAnalysis({ kind: "none" });
                  }}
                >
                  Delete this upload from this browser
                </button>
              </>
            ) : (
              <span>Records could not be saved in this browser ({phase.summary.storeError ?? "unknown reason"}), so screening a topic from this upload is unavailable; live search still works.</span>
            )}
          </p>
          {analysis.kind === "signin" && (
            <p className="mt-3 text-sm rounded-lg p-3" style={{ background: "var(--warning-bg)", color: "var(--foreground)" }}>
              <a href="/login" className="underline font-medium">Sign in</a> to check each topic for existing reviews and rank them. Topics below are ordered by size.
            </p>
          )}
          {analysis.kind === "failed" && (
            <p role="alert" className="mt-3 text-sm rounded-lg p-3" style={{ color: "var(--danger)", background: "var(--danger-bg)" }}>
              {analysis.message} Topics below are ordered by size.{" "}
              <button type="button" className="underline" onClick={() => void analyse(phase.summary)}>Try again</button>
            </p>
          )}
          {analysis.kind === "done" && (
            <details className="mt-3 text-xs" style={{ color: "var(--muted)" }}>
              <summary className="cursor-pointer">How topics are ranked</summary>
              <p className="mt-1">{analysis.formula}</p>
            </details>
          )}
          <ol className="mt-4 space-y-4">
            {ranked.map((t, i) => (
              <TopicCard key={t.clusterId} rank={i + 1} topic={t} a={byId.get(t.clusterId)} corpusId={phase.summary.corpusId} />
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
