/**
 * Corpus import (brief 020 slice 1): parse a user's database export into
 * CorpusRecords and dedupe them. Formats: RIS (Embase, Scopus, WoS, CINAHL,
 * Zotero), PubMed MEDLINE (.nbib/.txt) and CSV (Scopus/WoS-style headers).
 *
 * Runs client-side (Web Worker) in the app and under Node for tests/benchmarks;
 * record text never leaves the user's machine. Malformed entries are counted
 * and reported, never dropped silently.
 */

import { parseCsv } from "@/lib/csv";
import { normalizeDoi, normalizePmid } from "@/lib/study-id";

export interface CorpusRecord {
  id: string;
  title: string;
  abstract: string | null;
  year: number | null;
  doi?: string;
  pmid?: string;
  journal?: string;
  pubTypes: string[];
  keywords: string[];
  source: CorpusFormat;
}

export type CorpusFormat = "ris" | "medline" | "csv";

export interface MalformedEntry {
  /** 1-based position of the entry in the file. */
  entry: number;
  reason: string;
}

export interface ImportResult {
  format: CorpusFormat;
  records: CorpusRecord[];
  malformed: MalformedEntry[];
  /** CSV only: which column fed each field (null = not found). */
  columnMapping?: Record<CsvField, string | null>;
}

function yearOf(text: string | undefined): number | null {
  const m = text?.match(/(1[89]\d\d|20\d\d)/);
  return m ? Number(m[1]) : null;
}

function splitList(text: string | undefined): string[] {
  return (text ?? "")
    .split(/\s*;\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Build a record, or a malformed reason when it has neither title nor abstract. */
function finish(
  partial: Omit<CorpusRecord, "id" | "source">,
  source: CorpusFormat,
  entry: number,
  out: CorpusRecord[],
  malformed: MalformedEntry[]
) {
  const title = partial.title.replace(/\s+/g, " ").trim();
  const abstract = partial.abstract?.replace(/\s+/g, " ").trim() || null;
  if (!title && !abstract) {
    malformed.push({ entry, reason: "no title and no abstract" });
    return;
  }
  out.push({ ...partial, title, abstract, id: `${source}-${entry}`, source });
}

// ---------------------------------------------------------------------------
// RIS: "TY  - JOUR" … "ER  -". Tags are two characters; untagged lines continue
// the previous field (common in Embase/Ovid exports).
// ---------------------------------------------------------------------------
const RIS_LINE = /^([A-Z][A-Z0-9])  -(?: (.*))?$/;

export function parseRis(text: string): ImportResult {
  const records: CorpusRecord[] = [];
  const malformed: MalformedEntry[] = [];
  let fields: [string, string][] | null = null;
  let entry = 0;

  const flush = () => {
    if (!fields) return;
    entry++;
    const get = (...tags: string[]) => fields!.find(([t]) => tags.includes(t))?.[1];
    const all = (...tags: string[]) => fields!.filter(([t]) => tags.includes(t)).map(([, v]) => v);
    const db = (get("DB", "DP") ?? "").toLowerCase();
    const an = get("AN");
    const pmid = all("PM", "C2")
      .concat(an && /^\d{1,9}$/.test(an.trim()) && /pubmed|medline/.test(db) ? [an] : [])
      .map((v) => v.replace(/^PMID:\s*/i, ""))
      .find((v) => /^\d{1,9}$/.test(v.trim()));
    finish(
      {
        title: get("TI", "T1", "CT") ?? "",
        abstract: all("AB", "N2").join(" ") || null,
        year: yearOf(get("PY", "Y1", "DA")),
        doi: normalizeDoi(get("DO")),
        pmid: normalizePmid(pmid),
        journal: get("JO", "JF", "T2", "JA"),
        pubTypes: all("M3", "PT").flatMap(splitList),
        keywords: all("KW").flatMap(splitList),
      },
      "ris",
      entry,
      records,
      malformed
    );
    fields = null;
  };

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^﻿/, "");
    const m = line.match(RIS_LINE);
    if (m) {
      const [, tag, value = ""] = m;
      if (tag === "TY") {
        if (fields) {
          // A new record started without "ER": keep the previous one but say so.
          malformed.push({ entry: entry + 1, reason: "record not closed with ER (kept)" });
          flush();
        }
        fields = [];
      } else if (tag === "ER") {
        flush();
      } else if (fields) {
        fields.push([tag, value.trim()]);
      }
    } else if (fields && fields.length && line.trim()) {
      fields[fields.length - 1][1] += " " + line.trim();
    }
  }
  if (fields) {
    malformed.push({ entry: entry + 1, reason: "file ended before ER (kept)" });
    flush();
  }
  return { format: "ris", records, malformed };
}

// ---------------------------------------------------------------------------
// PubMed MEDLINE: "PMID- 123", 4-character padded tags, continuation lines
// indented with six spaces, records separated by blank lines.
// ---------------------------------------------------------------------------
const MEDLINE_LINE = /^([A-Z][A-Z0-9 ]{1,3})- (.*)$/;

export function parseMedline(text: string): ImportResult {
  const records: CorpusRecord[] = [];
  const malformed: MalformedEntry[] = [];
  let entry = 0;
  for (const block of text.split(/\r?\n\s*\r?\n/)) {
    if (!block.trim()) continue;
    entry++;
    const fields: [string, string][] = [];
    for (const line of block.split(/\r?\n/)) {
      const m = line.match(MEDLINE_LINE);
      if (m) fields.push([m[1].trim(), m[2].trim()]);
      else if (fields.length && /^\s{2,}\S/.test(line)) fields[fields.length - 1][1] += " " + line.trim();
    }
    if (!fields.length) {
      malformed.push({ entry, reason: "no MEDLINE tags" });
      continue;
    }
    const get = (tag: string) => fields.find(([t]) => t === tag)?.[1];
    const all = (tag: string) => fields.filter(([t]) => t === tag).map(([, v]) => v);
    const doi = all("LID")
      .concat(all("AID"))
      .find((v) => /\[doi\]/.test(v))
      ?.replace(/\s*\[doi\]\s*$/, "");
    finish(
      {
        title: get("TI") ?? get("BTI") ?? "",
        abstract: get("AB") ?? null,
        year: yearOf(get("DP")),
        doi: normalizeDoi(doi),
        pmid: normalizePmid(get("PMID")),
        journal: get("JT") ?? get("TA"),
        pubTypes: all("PT"),
        keywords: all("MH").concat(all("OT")),
      },
      "medline",
      entry,
      records,
      malformed
    );
  }
  return { format: "medline", records, malformed };
}

// ---------------------------------------------------------------------------
// CSV (Scopus, WoS, generic): header auto-mapping, reported back to the user.
// ---------------------------------------------------------------------------
export type CsvField = "title" | "abstract" | "year" | "doi" | "pmid" | "journal" | "pubTypes" | "keywords";

const CSV_HEADERS: Record<CsvField, RegExp> = {
  title: /^(title|article title|document title|ti)$/i,
  abstract: /^(abstract|ab)$/i,
  year: /^(year|publication year|py|pubyear)$/i,
  doi: /^(doi|di)$/i,
  pmid: /^(pubmed id|pmid|pm)$/i,
  journal: /^(source title|journal|journal\/book|so|publication title)$/i,
  pubTypes: /^(document type|publication type|dt|pt)$/i,
  keywords: /^(author keywords|index keywords|keywords|de|id|mesh terms)$/i,
};

export function parseCorpusCsv(text: string): ImportResult {
  const rows = parseCsv(text.replace(/^﻿/, ""));
  const malformed: MalformedEntry[] = [];
  const header = (rows.shift() ?? []).map((h) => h.trim());
  const mapping = {} as Record<CsvField, string | null>;
  const cols = {} as Record<CsvField, number[]>;
  for (const field of Object.keys(CSV_HEADERS) as CsvField[]) {
    const idx = header.flatMap((h, i) => (CSV_HEADERS[field].test(h) ? [i] : []));
    cols[field] = idx;
    mapping[field] = idx.length ? idx.map((i) => header[i]).join(" + ") : null;
  }
  const records: CorpusRecord[] = [];
  rows.forEach((row, r) => {
    const entry = r + 1;
    if (row.length !== header.length) {
      malformed.push({ entry, reason: `has ${row.length} columns, header has ${header.length}` });
      if (row.length < header.length) return;
    }
    const val = (f: CsvField) => cols[f].map((i) => row[i] ?? "").filter(Boolean).join("; ");
    finish(
      {
        title: val("title"),
        abstract: /^\[no abstract available\]$/i.test(val("abstract")) ? null : val("abstract") || null,
        year: yearOf(val("year")),
        doi: normalizeDoi(val("doi")),
        pmid: normalizePmid(val("pmid")),
        journal: val("journal") || undefined,
        pubTypes: splitList(val("pubTypes")),
        keywords: splitList(val("keywords")),
      },
      "csv",
      entry,
      records,
      malformed
    );
  });
  return { format: "csv", records, malformed, columnMapping: mapping };
}

/** Guess the format from the file name, then the content. */
export function detectFormat(text: string, fileName = ""): CorpusFormat | null {
  const ext = fileName.toLowerCase().split(".").pop();
  if (ext === "ris") return "ris";
  if (ext === "nbib") return "medline";
  if (ext === "csv") return "csv";
  const head = text.slice(0, 4000).replace(/^﻿/, "");
  if (/^TY  - /m.test(head)) return "ris";
  if (/^PMID- /m.test(head)) return "medline";
  if (/^[^\n]*(title)[^\n]*,/i.test(head)) return "csv";
  return null;
}

export function importCorpus(text: string, fileName = ""): ImportResult {
  const format = detectFormat(text, fileName);
  if (format === "ris") return parseRis(text);
  if (format === "medline") return parseMedline(text);
  if (format === "csv") return parseCorpusCsv(text);
  throw new Error("Unrecognised export format: expected RIS, PubMed MEDLINE (.nbib) or CSV.");
}

export interface DedupeResult {
  records: CorpusRecord[];
  removed: { doi: number; pmid: number; titleYear: number };
}

export function normalizeTitle(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * Remove duplicates in order: DOI, then PMID, then normalised title + year.
 * The first occurrence is kept; counts per key are reported.
 */
export function dedupeCorpus(records: CorpusRecord[]): DedupeResult {
  const dois = new Set<string>();
  const pmids = new Set<string>();
  const titles = new Set<string>();
  const removed = { doi: 0, pmid: 0, titleYear: 0 };
  const kept: CorpusRecord[] = [];
  for (const r of records) {
    const tKey = r.title ? `${normalizeTitle(r.title)}|${r.year ?? ""}` : "";
    if (r.doi && dois.has(r.doi)) removed.doi++;
    else if (r.pmid && pmids.has(r.pmid)) removed.pmid++;
    else if (tKey && titles.has(tKey)) removed.titleYear++;
    else {
      kept.push(r);
      if (r.doi) dois.add(r.doi);
      if (r.pmid) pmids.add(r.pmid);
      if (tKey) titles.add(tKey);
      continue;
    }
    // A duplicate may carry identifiers the kept copy lacks; remember them too.
    if (r.doi) dois.add(r.doi);
    if (r.pmid) pmids.add(r.pmid);
  }
  return { records: kept, removed };
}
