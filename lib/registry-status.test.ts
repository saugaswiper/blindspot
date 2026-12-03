import { afterEach, describe, expect, it, vi } from "vitest";
import { OSF_LEGACY_INVALID_MIN, plainRegistryQuery, registrySearchUrl, trustedRegistryCount } from "@/lib/registry-status";
import { searchOSFRegistrations } from "@/lib/osf-registry";
import { searchINPLASY } from "@/lib/inplasy";

const realFetch = global.fetch;
afterEach(() => {
  global.fetch = realFetch;
});

describe("registry status (brief 022)", () => {
  it("never presents PROSPERO or INPLASY as checked, including stored pre-fix zeros", () => {
    expect(trustedRegistryCount("prospero", 0)).toBeNull();
    expect(trustedRegistryCount("prospero", 4)).toBeNull();
    expect(trustedRegistryCount("inplasy", 0)).toBeNull();
  });

  it("drops the legacy OSF all-registrations total but keeps real counts, including 0", () => {
    expect(trustedRegistryCount("osf", 323_332)).toBeNull();
    expect(trustedRegistryCount("osf", OSF_LEGACY_INVALID_MIN)).toBeNull();
    expect(trustedRegistryCount("osf", 66)).toBe(66);
    expect(trustedRegistryCount("osf", 0)).toBe(0);
    expect(trustedRegistryCount("osf", null)).toBeNull();
  });

  it("plainRegistryQuery strips boolean syntax and field tags", () => {
    expect(plainRegistryQuery('("ketamine"[tiab] OR esketamine*) AND depression[mh]')).toBe("ketamine esketamine depression");
  });

  it("manual search links", () => {
    expect(registrySearchUrl("osf", "ketamine depression")).toBe("https://osf.io/registries/discover?q=ketamine%20depression");
    expect(registrySearchUrl("prospero", "x")).toMatch(/^https:\/\/www\.crd\.york\.ac\.uk\/prospero\//);
  });

  it("OSF uses SHARE full-text search, reads totalResultCount, and returns null (not 0) on failure", async () => {
    const f = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: { attributes: { totalResultCount: 66 } } }) });
    global.fetch = f as unknown as typeof fetch;
    expect(await searchOSFRegistrations("ketamine AND depression")).toBe(66);
    const url = new URL(f.mock.calls[0][0] as string);
    expect(url.host).toBe("share.osf.io");
    expect(url.searchParams.get("cardSearchText")).toBe("ketamine depression");
    expect(url.searchParams.get("cardSearchFilter[resourceType]")).toBe("Registration");
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 503 }) as unknown as typeof fetch;
    expect(await searchOSFRegistrations("ketamine depression")).toBeNull();
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }) as unknown as typeof fetch;
    expect(await searchOSFRegistrations("ketamine depression")).toBeNull();
  });

  it("INPLASY makes no request and reports not checked", async () => {
    const f = vi.fn();
    global.fetch = f as unknown as typeof fetch;
    expect(await searchINPLASY("ketamine depression")).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });
});
