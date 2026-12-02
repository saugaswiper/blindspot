import { describe, expect, it } from "vitest";
import { clusterAgreement, defaultK, discoverTopics, includeCapture, type TopicInput } from "@/lib/corpus-topics";

const VOCAB = {
  cardio: "heart cardiac statin cholesterol artery hypertension stroke infarction",
  psych: "depression anxiety ketamine antidepressant psychotherapy mood suicide insomnia",
  ortho: "fracture bone hip knee osteoporosis cartilage tendon ligament",
};

function corpus(perTopic = 40): { recs: TopicInput[]; truth: string[] } {
  const recs: TopicInput[] = [];
  const truth: string[] = [];
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const [topic, words] of Object.entries(VOCAB)) {
    const w = words.split(" ");
    for (let i = 0; i < perTopic; i++) {
      const pick = () => w[Math.floor(rand() * w.length)];
      recs.push({ id: `${topic}-${i}`, title: `${pick()} ${pick()} study`, abstract: Array.from({ length: 12 }, pick).join(" "), year: 2015 + (i % 8) });
      truth.push(topic);
    }
  }
  return { recs, truth };
}

describe("discoverTopics", () => {
  it("recovers well-separated topics (purity 1) with k = 3", () => {
    const { recs, truth } = corpus();
    const r = discoverTopics(recs, { k: 3 });
    expect(r.themes).toHaveLength(3);
    const clusters = recs.map((x) => r.assignment.get(x.id)!);
    const { purity, nmi } = clusterAgreement(clusters, truth);
    expect(purity).toBe(1);
    expect(nmi).toBeCloseTo(1, 6);
    for (const t of r.themes) {
      expect(t.topTerms.length).toBeGreaterThan(0);
      expect(t.representativeIds.length).toBeLessThanOrEqual(8);
      expect(t.cohesion).toBeGreaterThan(0);
    }
  });
  it("is deterministic for a seed", () => {
    const { recs } = corpus();
    const a = discoverTopics(recs, { k: 3, seed: 5 });
    const b = discoverTopics(recs, { k: 3, seed: 5 });
    expect([...a.assignment]).toEqual([...b.assignment]);
  });
  it("splits large themes into subtopics and refuses oversized inputs", () => {
    const { recs } = corpus(80);
    const r = discoverTopics(recs, { k: 3, minSplitSize: 50 });
    expect(r.subtopics.length).toBeGreaterThan(0);
    expect(r.subtopics.every((s) => s.parentId && s.clusterId.startsWith(`${s.parentId}.`))).toBe(true);
    expect(() => discoverTopics(recs, { maxRecords: 10 })).toThrow(/Split your export/);
  });
  it("defaultK clamps to 4–25", () => {
    expect(defaultK(10)).toBe(4);
    expect(defaultK(5000)).toBe(10);
    expect(defaultK(1_000_000)).toBe(25);
  });
});

describe("metrics", () => {
  it("purity/NMI on a hand example", () => {
    const { purity, nmi } = clusterAgreement(["a", "a", "b", "b"], ["x", "x", "y", "x"]);
    expect(purity).toBe(0.75);
    expect(nmi).toBeGreaterThan(0);
    expect(nmi).toBeLessThan(1);
  });
  it("includeCapture", () => {
    expect(includeCapture(["a", "a", "a", "b"])).toBe(0.75);
    expect(includeCapture([])).toBe(1);
  });
});
