/**
 * Brief 022 slice 1: which registry counts can be trusted.
 *
 * Audit 2026-12-03 found all three automatic registry checks gave false signals:
 * - PROSPERO: the assumed API (crd.york.ac.uk/prospero/api/?q=) returns
 *   `{"status":"error"}` with HTTP 200, which was read as 0 → "✓ No match" for every topic.
 * - INPLASY: the WordPress posts endpoint holds no protocols (X-WP-Total is 0 for any
 *   search, including an empty one) → "No match" for every topic.
 * - OSF: api.osf.io ignores `q`, so every query counted all ~323k registrations.
 *
 * PROSPERO and INPLASY are therefore "not checked" (a manual search link is shown),
 * and stored results from before the fix are never presented as checked. OSF now uses
 * the SHARE full-text search; legacy OSF values (the all-registrations total) are dropped.
 */

export type Registry = "prospero" | "osf" | "inplasy";

/** Any OSF count at or above this is the pre-fix "all registrations" total, not a topic match. */
export const OSF_LEGACY_INVALID_MIN = 100_000;

/** A count the UI may show as a registry result, or null = not checked (show a manual search link). */
export function trustedRegistryCount(registry: Registry, value: number | null | undefined): number | null {
  if (value === null || value === undefined || !Number.isFinite(value) || value < 0) return null;
  if (registry === "prospero" || registry === "inplasy") return null; // no working automatic check yet
  if (registry === "osf" && value >= OSF_LEGACY_INVALID_MIN) return null;
  return value;
}

/** Where a user can search the registry themselves. */
export function registrySearchUrl(registry: Registry, query: string): string {
  const q = encodeURIComponent(query.trim());
  if (registry === "prospero") return "https://www.crd.york.ac.uk/prospero/";
  if (registry === "osf") return `https://osf.io/registries/discover?q=${q}`;
  return `https://inplasy.com/?s=${q}`;
}

export const REGISTRY_LABEL: Record<Registry, string> = { prospero: "PROSPERO", osf: "OSF", inplasy: "INPLASY" };

/** Plain text for full-text registry search: drop boolean operators, brackets, quotes and field tags. */
export function plainRegistryQuery(query: string): string {
  return query
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\b(AND|OR|NOT)\b|[()"*]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
