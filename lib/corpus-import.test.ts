import { describe, expect, it } from "vitest";
import { dedupeCorpus, detectFormat, importCorpus, parseCorpusCsv, parseMedline, parseRis, type CorpusRecord } from "@/lib/corpus-import";

const RIS = [
  "TY  - JOUR",
  "TI  - Ketamine for treatment-resistant",
  "      depression: a randomised trial",
  "AB  - Background text.",
  "PY  - 2021///",
  "DO  - https://doi.org/10.1000/ABC",
  "DB  - MEDLINE",
  "AN  - 34567890",
  "KW  - ketamine; depression",
  "M3  - Article",
  "JO  - J Psych",
  "ER  - ",
  "TY  - JOUR",
  "AB  - Only an abstract here.",
  "PY  - 2019",
  "ER  - ",
  "TY  - JOUR",
  "PY  - 2018",
  "ER  - ",
  "TY  - CONF",
  "TI  - Unclosed record",
].join("\n");

const MEDLINE = [
  "PMID- 111",
  "TI  - Exercise for depression in older",
  "      adults.",
  "AB  - We studied exercise.",
  "DP  - 2020 Mar",
  "PT  - Journal Article",
  "PT  - Randomized Controlled Trial",
  "LID - 10.1000/xyz [doi]",
  "MH  - Depression/therapy",
  "JT  - Journal of Things",
  "",
  "PMID- 222",
  "TI  - A systematic review.",
  "DP  - 2022",
  "PT  - Systematic Review",
  "",
].join("\n");

const CSV = [
  "Authors,Title,Year,Source title,DOI,Abstract,Author Keywords,Document Type,PubMed ID",
  'A B,"Trial, with comma",2020,J One,10.1/a,"An abstract.",x; y,Article,123',
  "C D,Second title,2019,J Two,,[No abstract available],,Review,",
  "broken,row",
].join("\n");

describe("parseRis", () => {
  const r = parseRis(RIS);
  it("parses fields, continuation lines and identifiers", () => {
    const a = r.records[0];
    expect(a.title).toBe("Ketamine for treatment-resistant depression: a randomised trial");
    expect(a.year).toBe(2021);
    expect(a.doi).toBe("10.1000/abc");
    expect(a.pmid).toBe("34567890");
    expect(a.keywords).toEqual(["ketamine", "depression"]);
    expect(a.pubTypes).toEqual(["Article"]);
    expect(a.journal).toBe("J Psych");
  });
  it("keeps abstract-only records, reports empty and unclosed ones", () => {
    expect(r.records.map((x) => x.title)).toEqual([
      "Ketamine for treatment-resistant depression: a randomised trial",
      "",
      "Unclosed record",
    ]);
    expect(r.malformed.map((m) => m.reason)).toEqual(["no title and no abstract", "file ended before ER (kept)"]);
  });
});

describe("parseMedline", () => {
  const r = parseMedline(MEDLINE);
  it("parses continuation lines, multiple PT, DOI from LID", () => {
    expect(r.records).toHaveLength(2);
    const a = r.records[0];
    expect(a.title).toBe("Exercise for depression in older adults.");
    expect(a.pmid).toBe("111");
    expect(a.doi).toBe("10.1000/xyz");
    expect(a.year).toBe(2020);
    expect(a.pubTypes).toEqual(["Journal Article", "Randomized Controlled Trial"]);
    expect(a.keywords).toEqual(["Depression/therapy"]);
    expect(r.records[1].abstract).toBeNull();
  });
});

describe("parseCorpusCsv", () => {
  const r = parseCorpusCsv(CSV);
  it("maps headers and reports the mapping", () => {
    expect(r.columnMapping?.title).toBe("Title");
    expect(r.columnMapping?.pmid).toBe("PubMed ID");
    expect(r.records[0]).toMatchObject({ title: "Trial, with comma", year: 2020, doi: "10.1/a", pmid: "123", keywords: ["x", "y"] });
  });
  it("treats '[No abstract available]' as null and reports short rows", () => {
    expect(r.records[1].abstract).toBeNull();
    expect(r.records).toHaveLength(2);
    expect(r.malformed[0].reason).toMatch(/2 columns/);
  });
});

describe("detectFormat / importCorpus", () => {
  it("detects by extension, then content", () => {
    expect(detectFormat("", "x.nbib")).toBe("medline");
    expect(detectFormat(RIS)).toBe("ris");
    expect(detectFormat(MEDLINE)).toBe("medline");
    expect(detectFormat(CSV)).toBe("csv");
    expect(() => importCorpus("hello world")).toThrow(/Unrecognised/);
  });
});

describe("dedupeCorpus", () => {
  const rec = (id: string, p: Partial<CorpusRecord>): CorpusRecord => ({
    id, title: "T", abstract: null, year: 2020, pubTypes: [], keywords: [], source: "ris", ...p,
  });
  it("dedupes by DOI, then PMID, then title+year, keeping the first", () => {
    const out = dedupeCorpus([
      rec("1", { doi: "10.1/a", title: "Alpha" }),
      rec("2", { doi: "10.1/a", title: "Alpha copy" }),
      rec("3", { pmid: "9", title: "Beta" }),
      rec("4", { pmid: "9", title: "Beta (Embase)" }),
      rec("5", { title: "Gamma: a trial." }),
      rec("6", { title: "GAMMA - a trial" }),
      rec("7", { title: "Gamma: a trial.", year: 2021 }),
    ]);
    expect(out.records.map((r) => r.id)).toEqual(["1", "3", "5", "7"]);
    expect(out.removed).toEqual({ doi: 1, pmid: 1, titleYear: 1 });
  });
});
