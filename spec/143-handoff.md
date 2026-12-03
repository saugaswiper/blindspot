# Handoff 143: brief 022 slice 1 (honest registry status)

*Built by the operator session.*

## Audit finding (live, 2026-12-03)
Every automatic registry check gave a false signal on every results page:

| Registry | Shown to users | Cause |
|---|---|---|
| PROSPERO | ✓ "No match" | `crd.york.ac.uk/prospero/api/?q=` returns `{"status":"error","errormessage":"Error code: header value undefined"}` with HTTP 200; `data.total ?? 0` turned that into 0 |
| OSF | ⚠ "323,332 matches" | `api.osf.io/v2/registrations/?q=` ignores `q`; nonsense and real queries both return the full 323,332 |
| INPLASY | "No match" | the WordPress posts endpoint holds no protocols (`X-WP-Total: 0` even with no search term) |

The hero also said "Searches across … PROSPERO".

## Changes
- **`lib/registry-status.ts`:** `trustedRegistryCount`. PROSPERO and INPLASY are always "not checked". OSF counts ≥ 100k (the legacy all-registrations total) are dropped. Also `registrySearchUrl`, `plainRegistryQuery`.
- **`lib/prospero.ts`:** only a numeric `total` counts; otherwise null (never 0).
- **`lib/osf-registry.ts`:** now uses the SHARE full-text index (`share.osf.io/api/v3/index-card-search`, `resourceType=Registration`); null on failure.
- **`lib/inplasy.ts`:** returns null with no network call until a real source exists.
- **Personal address removed:** the operator's personal email had been hardcoded in the OSF and INPLASY User-Agent; both now use the generic `userAgent()`.
- **`app/api/search/route.ts`:** short queries give null, not 0. OSF gets the plain topic (`baseQuery`) instead of the boolean review query.
- **`components/ResultsDashboard.tsx`:** `RegistryNotChecked` badge ("Search manually", "not checked automatically"); counts and warnings use trusted values only. The PROSPERO link no longer goes to a broken `display_record.php` URL.
- **`components/PrintableReport.tsx`:** stats and alerts use trusted values only.
- **`components/HeroSourceLogos.tsx`:** PROSPERO removed from "Searches across".
- **Corpus:**
  - `analyzeClusters` adds `outside.osfRegistrations` (injectable `registry` dependency).
  - Topic cards show the OSF count (linked) plus "search PROSPERO yourself (no automatic check exists)"; there is an `osf_registrations` CSV column.
  - The screening setup has a "Before you screen: check registries" fieldset with PROSPERO, OSF and INPLASY search links and a **required** confirmation; `ScreeningSession.registriesCheckedAt` is stored with the session.
- **Tests:**
  - `lib/registry-status.test.ts` (6): sanitiser, legacy values, query stripping, SHARE URL and parsing, null on failure, INPLASY makes no request.
  - `lib/prospero.test.ts`: expects null on failure, plus the live error shape.
  - `lib/corpus-gap.test.ts` asserts `osfRegistrations`.

## Measured (`claimed`, live)
- **OSF via the new function:**
  - "ketamine treatment-resistant depression": 38;
  - `("tdcs"[tiab]) AND aphasia`: 4 (boolean syntax stripped);
  - "zzqxv qqzzk": 0.
- **PROSPERO:** null.
- **Gates:** vitest has 12 failures (the baseline) and 1,116 passing; tsc, eslint and build pass.

## Not verified
- The results-page badges and the screening-setup fieldset were not opened in the browser in this run (type, lint and build only). Tester: check a cached result renders "Search manually" for PROSPERO, OSF and INPLASY, and that "Start screening" is blocked until the registry box is ticked.
