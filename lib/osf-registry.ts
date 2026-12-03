/**
 * OSF (Open Science Framework) Registries integration for Blindspot.
 *
 * Queries the OSF Registries API to check if a systematic review protocol
 * is already registered on OSF for a given topic.
 *
 * OSF Registries URL: https://osf.io/registries/
 * API documentation: https://developer.osf.io/
 *
 * OSF is the third-largest systematic review registry (2,960+ SR protocols as of
 * 2026, per a Frontiers meta-research study). It is particularly important for
 * social science, psychology, education, and public health research, where
 * PROSPERO's health focus may not apply.
 *
 * ACC-6: This check closes the coverage gap left by PROSPERO + INPLASY alone.
 */

import { userAgent } from "@/lib/site";
import { plainRegistryQuery } from "@/lib/registry-status";

/**
 * Count OSF registrations matching a topic, via the SHARE full-text index
 * (share.osf.io). The older api.osf.io `q` parameter is ignored by OSF and
 * returned every registration (~323k) for any query (audit 2026-12-03, brief 022).
 *
 * Counts all OSF registrations matching the terms, not only systematic review protocols.
 *
 * @param query - Topic text; boolean operators and field tags are stripped
 * @returns count, or null when the check could not run (never 0 on failure)
 */
export async function searchOSFRegistrations(query: string): Promise<number | null> {
  const text = plainRegistryQuery(query ?? "");
  if (text.length < 3) return null;
  try {
    const url = new URL("https://share.osf.io/api/v3/index-card-search");
    url.searchParams.set("cardSearchText", text);
    url.searchParams.set("cardSearchFilter[resourceType]", "Registration");
    url.searchParams.set("page[size]", "1");
    const res = await fetch(url.toString(), {
      headers: { "User-Agent": userAgent(), Accept: "application/vnd.api+json" },
      next: { revalidate: 86400 },
    });
    if (!res.ok) {
      console.warn(`OSF SHARE search returned ${res.status}; registry not checked`);
      return null;
    }
    const data = (await res.json()) as { data?: { attributes?: { totalResultCount?: unknown } } };
    const total = data.data?.attributes?.totalResultCount;
    return typeof total === "number" && Number.isFinite(total) ? total : null;
  } catch (error) {
    console.warn("OSF SHARE search failed:", error);
    return null;
  }
}

/**
 * Format a compact OSF registry status label for UI display.
 *
 * Returns a label suitable for an inline badge, plus a flag indicating
 * whether any matching registrations were found.
 *
 * @param count — Number of matching OSF registrations
 */
export function formatOSFStatus(count: number): { label: string; hasMatch: boolean } {
  if (count === 0) {
    return { label: "No match", hasMatch: false };
  }
  if (count === 1) {
    return { label: "1 match", hasMatch: true };
  }
  return { label: `${count} matches`, hasMatch: true };
}

/**
 * Format a human-friendly OSF warning message for the detail banner.
 *
 * @param count — Number of matching OSF registrations
 * @returns Warning string, or empty string if count is 0
 */
export function formatOSFWarning(count: number): string {
  if (count === 0) return "";
  if (count === 1) {
    return "⚠ 1 systematic review protocol may already be registered on OSF Registries for this topic.";
  }
  return `⚠ ${count} systematic review protocols may already be registered on OSF Registries for this topic.`;
}
