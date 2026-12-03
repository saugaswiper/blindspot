import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { searchProspero, formatProsperoWarning, formatProsperoStatus, isQuerySubstantialEnough } from "./prospero";

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("prospero", () => {
  describe("formatProsperoWarning", () => {
    it("returns empty string when count is 0", () => {
      expect(formatProsperoWarning(0)).toBe("");
    });

    it("formats singular warning for count = 1", () => {
      expect(formatProsperoWarning(1)).toBe(
        "⚠ 1 systematic review may already be registered on PROSPERO for this topic.",
      );
    });

    it("formats plural warning for count > 1", () => {
      expect(formatProsperoWarning(2)).toBe(
        "⚠ 2 systematic reviews may already be registered on PROSPERO for this topic.",
      );
      expect(formatProsperoWarning(10)).toBe(
        "⚠ 10 systematic reviews may already be registered on PROSPERO for this topic.",
      );
    });
  });

  describe("formatProsperoStatus", () => {
    it("returns no match when count is 0", () => {
      const result = formatProsperoStatus(0);
      expect(result.label).toBe("No match");
      expect(result.hasMatch).toBe(false);
    });

    it("returns singular match label for count = 1", () => {
      const result = formatProsperoStatus(1);
      expect(result.label).toBe("1 match");
      expect(result.hasMatch).toBe(true);
    });

    it("returns plural matches label for count = 2", () => {
      const result = formatProsperoStatus(2);
      expect(result.label).toBe("2 matches");
      expect(result.hasMatch).toBe(true);
    });

    it("returns plural matches label for large counts", () => {
      const result = formatProsperoStatus(42);
      expect(result.label).toBe("42 matches");
      expect(result.hasMatch).toBe(true);
    });
  });

  describe("isQuerySubstantialEnough", () => {
    it("returns false for empty or whitespace-only queries", () => {
      expect(isQuerySubstantialEnough("")).toBe(false);
      expect(isQuerySubstantialEnough("   ")).toBe(false);
    });

    it("returns false for single-word queries", () => {
      expect(isQuerySubstantialEnough("depression")).toBe(false);
    });

    it("returns false for very short two-word queries", () => {
      expect(isQuerySubstantialEnough("a b")).toBe(false);
    });

    it("returns true for multi-word queries with sufficient length", () => {
      expect(isQuerySubstantialEnough("cognitive behavioral therapy")).toBe(
        true,
      );
      expect(isQuerySubstantialEnough("CBT insomnia children")).toBe(true);
      expect(
        isQuerySubstantialEnough(
          "effectiveness of cognitive behavioral therapy",
        ),
      ).toBe(true);
    });

    it("returns true for two-word queries with sufficient length", () => {
      expect(isQuerySubstantialEnough("systematic review")).toBe(true);
      expect(isQuerySubstantialEnough("cardiac surgery")).toBe(true);
    });

    it("handles whitespace variations", () => {
      expect(isQuerySubstantialEnough("  depression   anxiety  ")).toBe(true);
      expect(isQuerySubstantialEnough("\t cognitive \n therapy")).toBe(true);
    });
  });

  describe("searchProspero", () => {
    it("returns null for the live error shape seen in the 2026-12-03 audit (HTTP 200 + status error)", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ status: "error", errormessage: "Error code: header value undefined" }),
      }) as unknown as typeof fetch;
      expect(await searchProspero("depression anxiety")).toBeNull();
    });

    it("returns null (not checked) for empty queries", async () => {
      const result = await searchProspero("");
      expect(result).toBeNull();
    });

    it("returns null for whitespace-only queries", async () => {
      const result = await searchProspero("   ");
      expect(result).toBeNull();
    });

    it("handles network errors gracefully", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockRejectedValue(new Error("Network error")),
      );

      const result = await searchProspero("depression anxiety");
      expect(result).toBeNull();
    });

    it("returns null, never 0, for non-200 responses", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({
          ok: false,
          status: 503,
        }),
      );

      const result = await searchProspero("depression anxiety");
      expect(result).toBeNull();
    });

    it("parses successful API response", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({
          ok: true,
          json: vi.fn().mockResolvedValue({
            total: 3,
            records: [
              { id: "12345", title: "CBT for anxiety", status: "Active" },
              { id: "12346", title: "CBT for depression", status: "Active" },
              { id: "12347", title: "Mindfulness for anxiety", status: "Active" },
            ],
          }),
        }),
      );

      const result = await searchProspero("anxiety depression");
      expect(result).toBe(3);
    });

    it("handles malformed API responses", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({
          ok: true,
          json: vi.fn().mockRejectedValue(new Error("Invalid JSON")),
        }),
      );

      const result = await searchProspero("depression anxiety");
      expect(result).toBeNull();
    });

    it("handles missing total field in response", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({
          ok: true,
          json: vi.fn().mockResolvedValue({
            records: [],
          }),
        }),
      );

      const result = await searchProspero("depression anxiety");
      expect(result).toBeNull();
    });
  });
});
