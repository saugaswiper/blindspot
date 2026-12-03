import { describe, expect, it } from "vitest";
import { coldStartScores, neighbourClusters, recallAt, screeningOrder, workSaved } from "@/lib/corpus-screening";

const recs = [
  { id: "a", title: "Gardening tips for spring", abstract: "Soil and seeds." },
  { id: "b", title: "Ketamine infusion for treatment-resistant depression", abstract: "Randomised trial of ketamine versus placebo." },
  { id: "c", title: "Railway timetables", abstract: null },
  { id: "d", title: "Esketamine nasal spray in depression", abstract: "Ketamine enantiomer trial." },
];

describe("corpus screening order", () => {
  it("cold start puts records most similar to the protocol first, stable on ties", () => {
    const ids = coldStartScores(recs, "ketamine for treatment-resistant depression; randomised trials").map((r) => r.id);
    expect(ids.slice(0, 2)).toEqual(["b", "d"]);
    expect(ids.slice(2)).toEqual(["a", "c"]);
  });

  it("an empty protocol keeps input order", () => {
    expect(coldStartScores(recs, "").map((r) => r.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("uses the cold start until there is one include AND one exclude, then active learning; decided records leave the queue", () => {
    const p = "ketamine depression";
    const one = screeningOrder(recs, p, [{ id: "b", verdict: "include" }]);
    expect(one.method).toBe("protocol-cold-start");
    expect(one.order.map((o) => o.id)).not.toContain("b");
    const two = screeningOrder(recs, p, [{ id: "b", verdict: "include" }, { id: "a", verdict: "exclude" }]);
    expect(two.method).toBe("active-learning");
    expect(two.order.map((o) => o.id)).toEqual(["d", "c"]);
  });

  it("neighbours are the other leaves of the same parent theme", () => {
    const topics = [
      { clusterId: "t1.1", parentId: "t1" },
      { clusterId: "t1.2", parentId: "t1" },
      { clusterId: "t2", parentId: null },
    ];
    expect(neighbourClusters(topics, "t1.1").map((t) => t.clusterId)).toEqual(["t1.2"]);
    expect(neighbourClusters(topics, "t2")).toEqual([]);
  });

  it("workSaved and recallAt", () => {
    const perfect = [true, true, false, false, false, false, false, false, false, false];
    expect(workSaved(perfect)).toBeCloseTo(0.8 - 0.05);
    expect(recallAt(perfect, 0.5)).toBe(1);
    expect(workSaved([false, false])).toBeNull();
  });
});
