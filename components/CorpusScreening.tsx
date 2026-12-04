"use client";

/**
 * Screen one topic's records from the user's own upload (brief 021 slice 1).
 * Records come from this browser's IndexedDB and never leave it; ranking runs in
 * a Web Worker (protocol cold start, then active learning). Decisions are saved
 * locally after every click, so a reload resumes where the reviewer left off.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { CorpusRecord } from "@/lib/corpus-import";
import type { LocalTopic } from "@/lib/corpus-ui";
import type { RankVerdict } from "@/lib/screening-ranker";
import { stoppingTest } from "@/lib/screening-ranker";
import { neighbourClusters, type OrderMethod } from "@/lib/corpus-screening";
import { registrySearchUrl, REGISTRY_LABEL, type Registry } from "@/lib/registry-status";
import {
  browserStore,
  loadClusterRecords,
  loadCorpusMeta,
  loadSession,
  saveSession,
  type CorpusMeta,
  type ScreeningScope,
  type ScreeningSession,
} from "@/lib/corpus-store";
import type { ScreenWorkerIn, ScreenWorkerOut } from "@/lib/corpus-screen.worker";

type Load =
  | { kind: "loading" }
  | { kind: "missing"; message: string }
  | { kind: "ready"; meta: CorpusMeta; topic: LocalTopic; neighbours: LocalTopic[] };

const card = { background: "var(--surface)", border: "1px solid var(--border)" } as const;
const btn = "inline-flex items-center justify-center min-h-[44px] px-4 rounded-lg text-sm font-medium";

function csvCell(v: unknown) {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function CorpusScreening({ corpusId, clusterId, initialQuestion }: { corpusId: string; clusterId: string; initialQuestion: string }) {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [session, setSession] = useState<ScreeningSession | null>(null);
  const [draft, setDraft] = useState<{ question: string; criteria: string; includeNeighbours: boolean; scope: ScreeningScope; verdicts: RankVerdict[]; registriesChecked: boolean }>({ question: initialQuestion, criteria: "", includeNeighbours: true, scope: "upload", verdicts: [], registriesChecked: false });
  const [records, setRecords] = useState<CorpusRecord[] | null>(null);
  const [order, setOrder] = useState<{ ids: string[]; method: OrderMethod } | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const seqRef = useRef(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const kv = useMemo(() => browserStore(), []);

  // 1. Load the topic and any saved session.
  useEffect(() => {
    if (!kv) {
      setLoad({ kind: "missing", message: "This browser has no local database (IndexedDB), so uploads cannot be kept for screening." });
      return;
    }
    let live = true;
    (async () => {
      const meta = await loadCorpusMeta(kv, corpusId);
      const topic = meta?.topics.find((t) => t.clusterId === clusterId);
      if (!live) return;
      if (!meta || !topic) {
        setLoad({ kind: "missing", message: "This upload is not stored in this browser. It may have been deleted, or opened on another device." });
        return;
      }
      setLoad({ kind: "ready", meta, topic, neighbours: neighbourClusters(meta.topics, clusterId) });
      const saved = await loadSession(kv, corpusId, clusterId);
      if (live && saved) setSession(saved);
    })().catch(() => live && setLoad({ kind: "missing", message: "Could not read the stored upload." }));
    return () => {
      live = false;
    };
  }, [kv, corpusId, clusterId]);

  const protocolText = session ? `${session.question}\n${session.criteria}` : "";

  // 2. Once screening starts: load the records into the worker.
  useEffect(() => {
    if (!kv || !session || load.kind !== "ready") return;
    let live = true;
    // Sessions saved before the scope option existed screened topic (+ neighbours) only.
    const leafIds =
      (session.scope ?? "topic") === "upload"
        ? load.meta.topics.map((t) => t.clusterId)
        : [clusterId, ...(session.includeNeighbours ? load.neighbours.map((n) => n.clusterId) : [])];
    loadClusterRecords(kv, corpusId, leafIds).then((recs) => {
      if (!live) return;
      const worker = new Worker(new URL("../lib/corpus-screen.worker.ts", import.meta.url));
      worker.onmessage = (e: MessageEvent<ScreenWorkerOut>) => {
        if (e.data.seq === seqRef.current) setOrder({ ids: e.data.ids, method: e.data.method });
      };
      worker.postMessage({ type: "init", records: recs.map((r) => ({ id: r.id, title: r.title, abstract: r.abstract })) } satisfies ScreenWorkerIn);
      workerRef.current = worker;
      setRecords(recs);
    });
    return () => {
      live = false;
      workerRef.current?.terminate();
      workerRef.current = null;
    };
    // Re-load only when the record set changes, not on every verdict.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kv, corpusId, clusterId, load.kind, session?.includeNeighbours, session?.scope, session !== null]);

  // 3. Re-rank whenever the verdicts or the protocol change.
  useEffect(() => {
    if (!records || !session || !workerRef.current) return;
    seqRef.current += 1;
    workerRef.current.postMessage({ type: "rank", protocolText, verdicts: session.verdicts, seq: seqRef.current } satisfies ScreenWorkerIn);
  }, [records, session, protocolText]);

  const persist = useCallback(
    (next: ScreeningSession) => {
      setSession(next);
      if (kv) void saveSession(kv, corpusId, clusterId, next);
    },
    [kv, corpusId, clusterId]
  );

  const byId = useMemo(() => new Map((records ?? []).map((r) => [r.id, r])), [records]);
  const current = order && order.ids.length ? byId.get(order.ids[0]) : undefined;

  const decide = useCallback(
    (verdict: RankVerdict["verdict"]) => {
      if (!session || !current) return;
      setOrder((o) => (o ? { ...o, ids: o.ids.slice(1) } : o));
      persist({ ...session, verdicts: [...session.verdicts, { id: current.id, verdict }], updatedAt: new Date().toISOString() });
    },
    [session, current, persist]
  );
  const undo = useCallback(() => {
    if (!session?.verdicts.length) return;
    persist({ ...session, verdicts: session.verdicts.slice(0, -1), updatedAt: new Date().toISOString() });
  }, [session, persist]);

  // Keyboard: I include, E exclude, U undo (ignored while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)) return;
      if (e.key === "i") decide("include");
      else if (e.key === "e") decide("exclude");
      else if (e.key === "u") undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [decide, undo]);

  if (load.kind === "loading") return <p aria-live="polite">Loading your upload…</p>;
  if (load.kind === "missing")
    return (
      <div className="rounded-xl p-6" style={card}>
        <h1 className="font-serif text-2xl mb-2">Upload not found</h1>
        <p className="text-sm mb-4">{load.message}</p>
        <Link href="/#upload" className={btn} style={{ background: "var(--accent)", color: "var(--on-accent)" }}>Upload a database export</Link>
      </div>
    );

  const { topic, neighbours, meta } = load;
  const neighbourSize = neighbours.reduce((n, t) => n + t.size, 0);
  const scope: ScreeningScope = session ? session.scope ?? "topic" : draft.scope;
  const total = records?.length ?? (scope === "upload" ? meta.recordCount : topic.size + (session?.includeNeighbours ? neighbourSize : 0));
  const screened = session?.verdicts.length ?? 0;
  const includes = session?.verdicts.filter((v) => v.verdict === "include").length ?? 0;
  const stop = session && records ? stoppingTest(session.verdicts.map((v) => v.verdict === "include"), records.length) : null;

  const downloadCsv = () => {
    if (!session || !records) return;
    const verdict = new Map(session.verdicts.map((v, i) => [v.id, { v: v.verdict, i: i + 1 }]));
    const rows = records
      .map((r) => ({ r, d: verdict.get(r.id) }))
      .sort((a, b) => (a.d?.i ?? Infinity) - (b.d?.i ?? Infinity));
    const lines = [
      "screening_order,decision,title,year,journal,doi,pmid",
      ...rows.map(({ r, d }) => [d?.i ?? "", d?.v ?? "not screened", r.title, r.year ?? "", r.journal ?? "", r.doi ?? "", r.pmid ?? ""].map(csvCell).join(",")),
    ];
    const url = URL.createObjectURL(new Blob([lines.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `blindspot-screening-${clusterId}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      <p className="text-xs font-medium tracking-[0.18em] uppercase" style={{ color: "var(--muted)" }}>
        Screening from {meta.fileName}
      </p>
      <h1 ref={headingRef} tabIndex={-1} className="font-serif text-2xl sm:text-3xl mt-1 mb-2 leading-snug outline-none">
        {session?.question || topic.topTerms.slice(0, 4).join(" · ")}
      </h1>
      <p className="text-sm mb-6" style={{ color: "var(--muted)" }}>
        {session && scope === "upload"
          ? `All ${meta.recordCount.toLocaleString("en-US")} records in your upload, ranked by your question`
          : `${topic.size.toLocaleString("en-US")} records in this topic${session?.includeNeighbours && neighbourSize ? `, plus ${neighbourSize.toLocaleString("en-US")} from neighbouring topics` : ""}`}
        . Records stay in this browser; nothing is uploaded while you screen.
      </p>

      {!session ? (
        <form
          className="rounded-xl p-5 sm:p-6 space-y-4"
          style={card}
          onSubmit={(e) => {
            e.preventDefault();
            if (!draft.question.trim()) return;
            // Editing the question keeps earlier decisions.
            const { registriesChecked, ...rest } = draft;
            if (!registriesChecked) return;
            persist({ ...rest, question: draft.question.trim(), criteria: draft.criteria.trim(), registriesCheckedAt: session ? undefined : new Date().toISOString(), updatedAt: new Date().toISOString() });
            requestAnimationFrame(() => headingRef.current?.focus());
          }}
        >
          <div>
            <label htmlFor="q" className="block text-sm font-medium mb-1">Review question</label>
            <textarea
              id="q"
              required
              rows={2}
              value={draft.question}
              onChange={(e) => setDraft({ ...draft, question: e.target.value })}
              className="w-full rounded-lg p-3 text-sm"
              style={{ background: "var(--background)", border: "1px solid var(--border)", color: "var(--foreground)" }}
            />
          </div>
          <div>
            <label htmlFor="crit" className="block text-sm font-medium mb-1">Inclusion criteria <span style={{ color: "var(--muted)" }}>(optional)</span></label>
            <p id="crit-hint" className="text-xs mb-1" style={{ color: "var(--muted)" }}>
              Population, intervention, comparison, outcomes and study designs. The first records shown are those most similar to this text and the question.
            </p>
            <textarea
              id="crit"
              aria-describedby="crit-hint"
              rows={4}
              value={draft.criteria}
              onChange={(e) => setDraft({ ...draft, criteria: e.target.value })}
              className="w-full rounded-lg p-3 text-sm"
              style={{ background: "var(--background)", border: "1px solid var(--border)", color: "var(--foreground)" }}
            />
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium mb-1">What to screen</legend>
            <label className="flex items-start gap-2 text-sm">
              <input type="radio" name="scope" className="mt-1 h-4 w-4" checked={draft.scope === "upload"} onChange={() => setDraft({ ...draft, scope: "upload" })} />
              <span>
                <strong>Your whole upload ({meta.recordCount.toLocaleString("en-US")} records), ranked by your question.</strong> Recommended. The likeliest studies come first, so you
                screen only the top of the list, and studies outside this topic are not lost. In testing on 8 Cochrane reviews this found 95% of the included studies for all 8.
              </span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="radio"
                name="scope"
                className="mt-1 h-4 w-4"
                checked={draft.scope === "topic"}
                onChange={() => setDraft({ ...draft, scope: "topic", includeNeighbours: true })}
              />
              <span>
                Only this topic{neighbours.length ? ` and its ${neighbours.length} neighbouring ${neighbours.length === 1 ? "topic" : "topics"}` : ""} (
                {(topic.size + neighbourSize).toLocaleString("en-US")} records). A smaller set, but topics are approximate: in testing, one review lost 71% of its included
                studies this way.
              </span>
            </label>
          </fieldset>
          <fieldset className="rounded-lg p-4 space-y-2" style={{ border: "1px solid var(--border)" }}>
            <legend className="text-sm font-medium px-1">Before you screen: check registries</legend>
            <p className="text-xs" style={{ color: "var(--muted)" }}>
              Another team may already be doing this review. Blindspot cannot check PROSPERO or INPLASY automatically, so search them yourself
              for your question. Registering your own protocol before screening also prevents duplicated work.
            </p>
            <ul className="text-sm flex flex-wrap gap-x-4">
              {(["prospero", "osf", "inplasy"] as Registry[]).map((r) => (
                <li key={r}>
                  <a href={registrySearchUrl(r, draft.question)} target="_blank" rel="noopener noreferrer" className="underline inline-flex min-h-[44px] items-center" style={{ color: "var(--brand)" }}>
                    Search {REGISTRY_LABEL[r]}<span className="sr-only"> (opens in a new tab)</span>
                  </a>
                </li>
              ))}
            </ul>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" required className="mt-1 h-4 w-4" checked={draft.registriesChecked} onChange={(e) => setDraft({ ...draft, registriesChecked: e.target.checked })} />
              <span>I have searched these registries and no registered review already answers this question (or my protocol will explain the overlap).</span>
            </label>
          </fieldset>
          <button type="submit" className={btn} style={{ background: "var(--accent)", color: "var(--on-accent)" }}>
            Start screening
          </button>
        </form>
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl p-4 text-sm flex flex-wrap gap-x-6 gap-y-2 items-center" style={card} aria-live="polite">
            <span><strong>{screened.toLocaleString("en-US")}</strong> of {total.toLocaleString("en-US")} screened</span>
            <span><strong>{includes}</strong> included</span>
            <span style={{ color: "var(--muted)" }}>
              Order: {order?.method === "active-learning" ? "learning from your decisions" : "similarity to your question (until you have one include and one exclude)"}
            </span>
          </div>

          {stop && screened > 0 && (
            <p className="text-sm rounded-lg p-3" style={{ background: stop.stop ? "var(--success-bg)" : "var(--surface-2)", color: "var(--foreground)" }}>
              <span className="font-medium">Stopping check (advisory): </span>
              {stop.stop
                ? `95% recall is statistically likely reached (p = ${stop.p.toFixed(3)}). You may stop, or keep screening to be safe.`
                : stop.reason === "untestable-few-includes"
                  ? "Too few includes found so far for the statistical recall check. Keep screening, or check a random sample of the rest."
                  : "Not enough evidence yet that 95% of includes have been found. Keep screening."}
            </p>
          )}

          {!records || !order ? (
            <p aria-live="polite">Ranking records…</p>
          ) : current ? (
            <article className="rounded-xl p-5 sm:p-6" style={card} aria-labelledby="rec-title">
              <p className="text-xs mb-2" style={{ color: "var(--muted)" }}>
                Record {screened + 1} of {total}
                {current.year ? ` · ${current.year}` : ""}
                {current.journal ? ` · ${current.journal}` : ""}
              </p>
              <h2 id="rec-title" className="font-semibold text-lg leading-snug mb-3">{current.title || "(no title)"}</h2>
              <p className="text-sm leading-relaxed whitespace-pre-line" style={{ color: "var(--foreground)" }}>
                {current.abstract || "No abstract in your export."}
              </p>
              <div className="flex flex-wrap gap-3 mt-5">
                <button type="button" onClick={() => decide("include")} className={btn} style={{ background: "var(--success-bg)", color: "var(--foreground)", border: "1px solid var(--success)" }}>
                  Include <kbd className="ml-2 text-xs opacity-70">I</kbd>
                </button>
                <button type="button" onClick={() => decide("exclude")} className={btn} style={{ background: "var(--danger-bg)", color: "var(--foreground)", border: "1px solid var(--danger)" }}>
                  Exclude <kbd className="ml-2 text-xs opacity-70">E</kbd>
                </button>
                <button type="button" onClick={undo} disabled={!screened} className={btn} style={{ border: "1px solid var(--border)", color: "var(--foreground)", opacity: screened ? 1 : 0.5 }}>
                  Undo <kbd className="ml-2 text-xs opacity-70">U</kbd>
                </button>
              </div>
            </article>
          ) : (
            <p className="rounded-xl p-5 text-sm" style={card}>All {total} records screened.</p>
          )}

          <div className="flex flex-wrap gap-3">
            <button type="button" onClick={downloadCsv} className={btn} style={{ border: "1px solid var(--border)", color: "var(--foreground)", background: "var(--surface)" }}>
              Download decisions (CSV)
            </button>
            <button
              type="button"
              onClick={() => {
                setSession(null);
                setRecords(null);
                setOrder(null);
                setDraft({ question: session.question, criteria: session.criteria, includeNeighbours: session.includeNeighbours, scope: session.scope ?? "topic", verdicts: session.verdicts, registriesChecked: !!session.registriesCheckedAt });
              }}
              className={btn}
              style={{ border: "1px solid var(--border)", color: "var(--foreground)", background: "var(--surface)" }}
            >
              Edit question
            </button>
          </div>
          <p className="text-xs" style={{ color: "var(--muted)" }}>
            Ranking only changes the order: every record stays in the queue. Decisions are saved in this browser after each click.
          </p>
        </div>
      )}
    </div>
  );
}
