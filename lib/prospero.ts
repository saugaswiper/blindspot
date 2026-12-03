/**
 * PROSPERO registry integration for Blindspot.
 *
 * Queries the PROSPERO (International Prospective Register of Systematic Reviews)
 * to check if a systematic review is already registered on a given topic.
 *
 * PROSPERO URL: https://www.crd.york.ac.uk/prospero/
 * API endpoint: https://www.crd.york.ac.uk/prospero/api/
 *
 * This prevents researchers from pursuing topics where a review is already in progress.
 */

import { userAgent } from "@/lib/site";

interface ProsperoRecord {
  id: string;
  title: string;
  status: string;
}

interface ProsperoApiResponse {
  total: number;
  records: ProsperoRecord[];
}

/**
 * Search PROSPERO for registered systematic reviews matching a query.
 * Returns the number of matching registrations.
 *
 * The endpoint below currently answers `{"status":"error",...}` with HTTP 200
 * (audit 2026-12-03, brief 022), which used to be read as 0 matches. Only a
 * numeric `total` counts now; anything else is null ("not checked"), never 0.
 *
 * @param query - The search query (topic, title keywords, etc.)
 * @returns count, or null when PROSPERO could not be checked
 */
export async function searchProspero(query: string): Promise<number | null> {
  if (!query || query.trim().length === 0) {
    return null;
  }

  try {
    // PROSPERO search endpoint
    const url = new URL("https://www.crd.york.ac.uk/prospero/api/");
    url.searchParams.set("q", query.trim());

    const res = await fetch(url.toString(), {
      headers: {
        "User-Agent": userAgent(),
      },
      // Cache for 24 hours since PROSPERO data doesn't change frequently
      next: { revalidate: 86400 },
    });

    if (!res.ok) {
      console.warn(`PROSPERO API returned ${res.status}; registry not checked`);
      return null;
    }

    const data = (await res.json()) as Partial<ProsperoApiResponse>;
    return typeof data.total === "number" && Number.isFinite(data.total) ? data.total : null;
  } catch (error) {
    // Network errors, malformed JSON, etc. Don't crash the whole search.
    console.warn("PROSPERO search failed:", error);
    return null;
  }
}

/**
 * Format a message about existing PROSPERO registrations.
 *
 * @param count - Number of matching registrations
 * @returns A human-friendly string describing the finding, or empty string if none
 */
export function formatProsperoWarning(count: number): string {
  if (count === 0) {
    return "";
  }
  if (count === 1) {
    return "⚠ 1 systematic review may already be registered on PROSPERO for this topic.";
  }
  return `⚠ ${count} systematic reviews may already be registered on PROSPERO for this topic.`;
}

/**
 * NEW-1: Formats a compact PROSPERO status for the persistent metric badge
 * in the results summary header.
 *
 * Returns a label suitable for an inline badge, plus a flag indicating
 * whether any matching registrations were found.
 *
 * @param count - Number of matching PROSPERO registrations
 * @returns { label: string; hasMatch: boolean }
 */
export function formatProsperoStatus(count: number): { label: string; hasMatch: boolean } {
  if (count === 0) {
    return { label: "No match", hasMatch: false };
  }
  if (count === 1) {
    return { label: "1 match", hasMatch: true };
  }
  return { label: `${count} matches`, hasMatch: true };
}

/**
 * Check if a query should trigger PROSPERO search.
 * Returns false for very short or generic queries to avoid noise.
 *
 * @param query - The search query
 * @returns boolean - True if the query is substantial enough to search
 */
export function isQuerySubstantialEnough(query: string): boolean {
  // Require at least 3 words or 15 characters
  const words = query.trim().split(/\s+/).length;
  return words >= 2 && query.length >= 10;
}
