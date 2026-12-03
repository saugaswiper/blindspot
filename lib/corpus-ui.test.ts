import { describe, expect, it } from "vitest";
import { pickLeafClusters, rankTopics, startReviewQuery, topicsToCsv, type LocalTopic } from "@/lib/corpus-ui";
import type { TopicCluster } from "@/lib/corpus-topics";
import type { AnalyzedTopic } from "@/lib/corpus-gap-server";

const cl = (clusterId: string, size: number, parentId: string | null = null): TopicCluster => ({
  clusterId, parentId, size, topTerms: ["a", "b"], representativeIds: [], cohesion: 0.3, yearHist: {}, pubTypeMix: {}, memberIds: [],
});
const lt = (clusterId: string, size: number): LocalTopic => ({
  clusterId, parentId: null, parentTerms: null, size, topTerms: ["ketamine", "depression", "infusion", "dose", "x"], sampleTitles: ["T"], yearHist: {}, cohesion: 0.3, insideReviews: 0,
});
const at = (clusterId: string, score: number, label: string | null = "Ketamine for depression"): AnalyzedTopic =>
  ({
    clusterId,
    label: { clusterId, label, reviewQuestion: null, pico: null, searchQuery: null, supportingTerms: [], supportingTitles: [], reason: label ? null : "mixed" },
    outside: { status: "checked", count: 2, latestYear: 2019, livingReview: false, top: [{ title: 'A "quoted", title', year: 2019, doi: "10.1/x" }], query: "a AND b", querySource: "terms" },
    opportunity: {
      score, status: "update_opportunity", formula: "",
      components: {
        primaryStudies: 40, feasibility: "High", feasibilityPoints: 30, latestReviewYear: 2019, latestReviewWhere: "outside",
        yearsSinceReview: 7, recencyPoints: 15, primarySinceReview: 12, newEvidencePoints: 15, recentFiveYears: 10, priorFiveYears: 5,
        growthPoints: 15, livingReview: false, livingPenalty: 0,
      },
    },
  }) as AnalyzedTopic;

describe("corpus UI helpers", () => {
  it("pickLeafClusters replaces split themes with their subtopics, largest first", () => {
    const leaves = pickLeafClusters({ themes: [cl("t1", 500), cl("t2", 50)], subtopics: [cl("t1.1", 300, "t1"), cl("t1.2", 200, "t1")] });
    expect(leaves.map((c) => c.clusterId)).toEqual(["t1.1", "t1.2", "t2"]);
  });

  it("rankTopics puts analysed topics first by score, then the rest by size", () => {
    const m = new Map([["b", at("b", 40)], ["c", at("c", 80)]]);
    expect(rankTopics([lt("a", 900), lt("b", 10), lt("c", 5), lt("d", 20)], m).map((t) => t.clusterId)).toEqual(["c", "b", "a", "d"]);
  });

  it("topicsToCsv writes every score component and escapes quotes and commas", () => {
    const csv = topicsToCsv([lt("b", 10), lt("a", 5)], new Map([["b", at("b", 75)]]));
    const lines = csv.trim().split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain("years_since_review");
    expect(lines[1]).toContain('"A ""quoted"", title (2019) doi:10.1/x"');
    expect(lines[1].startsWith("1,b,Ketamine for depression,update_opportunity,75,10,40,High,2019,outside,7,12,10,5,no,2,")).toBe(true);
    expect(lines[2]).toContain("not analysed");
  });

  it("startReviewQuery uses the label, else the top 4 terms", () => {
    expect(startReviewQuery(lt("a", 1), at("a", 1))).toBe("Ketamine for depression");
    expect(startReviewQuery(lt("a", 1), at("a", 1, null))).toBe("ketamine depression infusion dose");
    expect(startReviewQuery(lt("a", 1), undefined)).toBe("ketamine depression infusion dose");
  });
});
