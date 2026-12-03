import { afterEach, describe, expect, it, vi } from "vitest";
import {
  corpusIdFor, deleteCorpus, listCorpora, loadClusterRecords, loadCorpusMeta, loadSession, memoryBackend, saveCorpus, saveSession,
  type CorpusMeta,
} from "@/lib/corpus-store";
import { screeningOrder } from "@/lib/corpus-screening";
import type { CorpusRecord } from "@/lib/corpus-import";

const rec = (id: string, title: string): CorpusRecord => ({
  id, title, abstract: `Abstract of ${title}, with "quotes" and ünïcode.`, year: 2020, doi: `10.1/${id}`, pubTypes: ["Journal Article"], keywords: ["k"], source: "ris",
});
const meta = (corpusId: string): CorpusMeta => ({
  corpusId, fileName: "export.ris", createdAt: "2026-12-03T00:00:00.000Z", recordCount: 3,
  topics: [
    { clusterId: "t1.1", parentId: "t1", parentTerms: ["a"], size: 2, topTerms: ["x"], sampleTitles: ["A"], yearHist: { "2020": 2 }, cohesion: 0.3, insideReviews: 0 },
    { clusterId: "t1.2", parentId: "t1", parentTerms: ["a"], size: 1, topTerms: ["y"], sampleTitles: ["C"], yearHist: { "2020": 1 }, cohesion: 0.3, insideReviews: 0 },
  ],
});

afterEach(() => vi.unstubAllGlobals());

describe("corpus store", () => {
  it("corpusIdFor is deterministic and depends on name, size and count", () => {
    expect(corpusIdFor("a.ris", 10, 5)).toBe(corpusIdFor("a.ris", 10, 5));
    expect(corpusIdFor("a.ris", 10, 5)).not.toBe(corpusIdFor("a.ris", 11, 5));
  });

  it("saves and reloads a corpus losslessly, per topic", async () => {
    const kv = memoryBackend();
    const byLeaf = new Map([["t1.1", [rec("r1", "A"), rec("r2", "B")]], ["t1.2", [rec("r3", "C")]]]);
    await saveCorpus(kv, meta("c1"), byLeaf);
    expect(await loadCorpusMeta(kv, "c1")).toEqual(meta("c1"));
    expect(await loadClusterRecords(kv, "c1", ["t1.1"])).toEqual(byLeaf.get("t1.1"));
    expect(await loadClusterRecords(kv, "c1", ["t1.1", "t1.2"])).toHaveLength(3);
    const s = { question: "Q", criteria: "C", includeNeighbours: true, verdicts: [{ id: "r1", verdict: "include" as const }], updatedAt: "x" };
    await saveSession(kv, "c1", "t1.1", s);
    expect(await loadSession(kv, "c1", "t1.1")).toEqual(s);
    expect((await listCorpora(kv)).map((m) => m.corpusId)).toEqual(["c1"]);
  });

  it("delete removes the upload, every topic's records and every session, and nothing else", async () => {
    const kv = memoryBackend();
    await saveCorpus(kv, meta("c1"), new Map([["t1.1", [rec("r1", "A")]]]));
    await saveCorpus(kv, meta("c2"), new Map([["t1.1", [rec("r9", "Z")]]]));
    await saveSession(kv, "c1", "t1.1", { question: "Q", criteria: "", includeNeighbours: false, verdicts: [], updatedAt: "x" });
    await deleteCorpus(kv, "c1");
    expect(await kv.keys("corpora")).toEqual(["c2"]);
    expect(await kv.keys("clusters")).toEqual(["c2|t1.1"]);
    expect(await kv.keys("sessions")).toEqual([]);
  });

  it("save, load, rank and delete make no network request (records never leave the browser)", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    vi.stubGlobal("XMLHttpRequest", vi.fn());
    const kv = memoryBackend();
    await saveCorpus(kv, meta("c1"), new Map([["t1.1", [rec("r1", "ketamine"), rec("r2", "gardening")]]]));
    const recs = await loadClusterRecords(kv, "c1", ["t1.1"]);
    screeningOrder(recs, "ketamine", []);
    screeningOrder(recs, "ketamine", [{ id: "r1", verdict: "include" }, { id: "r2", verdict: "exclude" }]);
    await deleteCorpus(kv, "c1");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
