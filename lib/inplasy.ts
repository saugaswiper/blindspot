/**
 * ACC-11: INPLASY (International Platform of Registered Systematic Review and
 * Meta-analysis Protocols) integration for Blindspot.
 *
 * INPLASY is the #2 registry by volume after PROSPERO, with 2,370+ registered
 * protocols as of 2026. It is particularly used in East Asian academic contexts
 * (China, South Korea, Japan) and medical topics. The OSF comment in
 * lib/osf-registry.ts mistakenly implied INPLASY was already checked — this
 * module closes that coverage gap.
 *
 * INPLASY URL:  https://inplasy.com/
 * API endpoint: https://inplasy.com/wp-json/wp/v2/posts?search=<query>&per_page=1
 *               Returns `X-WP-Total` header with the full match count.
 */

/**
 * INPLASY has no working public search API: the WordPress posts endpoint used
 * before holds no protocols (X-WP-Total is 0 for every search, even an empty one),
 * so every topic showed "No match" (audit 2026-12-03, brief 022). Until a real
 * source exists this returns null ("not checked") without a network call, and
 * the UI links to INPLASY's own search instead.
 */
export async function searchINPLASY(query: string): Promise<number | null> {
  void query;
  return null;
}

/**
 * Format a compact INPLASY registry status label for UI display.
 *
 * Returns a label suitable for an inline badge, plus a flag indicating
 * whether any matching registrations were found.
 *
 * @param count — Number of matching INPLASY registrations
 */
export function formatINPLASYStatus(count: number): { label: string; hasMatch: boolean } {
  if (count === 0) {
    return { label: "No match", hasMatch: false };
  }
  if (count === 1) {
    return { label: "1 match", hasMatch: true };
  }
  return { label: `${count} matches`, hasMatch: true };
}

/**
 * Format a human-friendly INPLASY warning message for the detail banner.
 *
 * @param count — Number of matching INPLASY registrations
 * @returns Warning string, or empty string if count is 0
 */
export function formatINPLASYWarning(count: number): string {
  if (count === 0) return "";
  if (count === 1) {
    return "⚠ 1 systematic review protocol may already be registered on INPLASY for this topic.";
  }
  return `⚠ ${count} systematic review protocols may already be registered on INPLASY for this topic.`;
}
