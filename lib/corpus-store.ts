/**
 * Local persistence for an uploaded corpus (brief 021 slice 1). Everything is
 * kept in the browser's IndexedDB: records never go to a server. Records are
 * stored per leaf topic so opening one topic does not load the whole export.
 *
 * Stores (out-of-line string keys):
 *   corpora   corpusId                → CorpusMeta
 *   clusters  `${corpusId}|${leafId}` → CorpusRecord[]
 *   sessions  `${corpusId}|${leafId}` → ScreeningSession
 */

import type { CorpusRecord } from "@/lib/corpus-import";
import type { LocalTopic } from "@/lib/corpus-ui";
import type { RankVerdict } from "@/lib/screening-ranker";

export type StoreName = "corpora" | "clusters" | "sessions";

export interface KvBackend {
  get<T>(store: StoreName, key: string): Promise<T | undefined>;
  putMany(store: StoreName, entries: [string, unknown][]): Promise<void>;
  deletePrefix(store: StoreName, prefix: string): Promise<void>;
  delete(store: StoreName, key: string): Promise<void>;
  keys(store: StoreName): Promise<string[]>;
}

export interface CorpusMeta {
  corpusId: string;
  fileName: string;
  createdAt: string;
  recordCount: number;
  topics: LocalTopic[];
}

/** "upload" = every record in the upload, ranked by the question (default); "topic" = the topic (+ neighbours) only. */
export type ScreeningScope = "upload" | "topic";

export interface ScreeningSession {
  question: string;
  criteria: string;
  includeNeighbours: boolean;
  /** Absent on sessions saved before 2026-12-03: treat as "topic". */
  scope?: ScreeningScope;
  /** In the order the reviewer decided them. */
  verdicts: RankVerdict[];
  /** When the reviewer confirmed they searched the registries (brief 022); kept with the session and exported. */
  registriesCheckedAt?: string;
  updatedAt: string;
}

/** Deterministic id for an upload: FNV-1a over name, size and record count. */
export function corpusIdFor(fileName: string, size: number, recordCount: number): string {
  let h = 0x811c9dc5;
  for (const ch of `${fileName}|${size}|${recordCount}`) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `c${h.toString(36)}${recordCount.toString(36)}`;
}

const k = (corpusId: string, leafId: string) => `${corpusId}|${leafId}`;

export async function saveCorpus(kv: KvBackend, meta: CorpusMeta, byLeaf: Map<string, CorpusRecord[]>): Promise<void> {
  // Replace any earlier copy of the same upload (keeps no stale topics), but keep its screening sessions.
  await kv.deletePrefix("clusters", `${meta.corpusId}|`);
  await kv.putMany("clusters", [...byLeaf].map(([leaf, recs]) => [k(meta.corpusId, leaf), recs]));
  await kv.putMany("corpora", [[meta.corpusId, meta]]);
}

export const loadCorpusMeta = (kv: KvBackend, corpusId: string) => kv.get<CorpusMeta>("corpora", corpusId);

export async function loadClusterRecords(kv: KvBackend, corpusId: string, leafIds: string[]): Promise<CorpusRecord[]> {
  const parts = await Promise.all(leafIds.map((l) => kv.get<CorpusRecord[]>("clusters", k(corpusId, l))));
  return parts.flatMap((p) => p ?? []);
}

export const loadSession = (kv: KvBackend, corpusId: string, leafId: string) =>
  kv.get<ScreeningSession>("sessions", k(corpusId, leafId));

export const saveSession = (kv: KvBackend, corpusId: string, leafId: string, s: ScreeningSession) =>
  kv.putMany("sessions", [[k(corpusId, leafId), s]]);

/** Remove the upload, its records and every screening session on it. */
export async function deleteCorpus(kv: KvBackend, corpusId: string): Promise<void> {
  await kv.deletePrefix("clusters", `${corpusId}|`);
  await kv.deletePrefix("sessions", `${corpusId}|`);
  await kv.delete("corpora", corpusId);
}

export async function listCorpora(kv: KvBackend): Promise<CorpusMeta[]> {
  const ids = await kv.keys("corpora");
  const metas = await Promise.all(ids.map((id) => loadCorpusMeta(kv, id)));
  return metas.filter((m): m is CorpusMeta => !!m).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** In-memory backend (tests; fallback when IndexedDB is unavailable). Values are structured-cloned like IndexedDB. */
export function memoryBackend(): KvBackend {
  const stores: Record<StoreName, Map<string, unknown>> = { corpora: new Map(), clusters: new Map(), sessions: new Map() };
  return {
    async get<T>(s: StoreName, key: string) {
      const v = stores[s].get(key);
      return v === undefined ? undefined : (structuredClone(v) as T);
    },
    async putMany(s, entries) {
      for (const [key, v] of entries) stores[s].set(key, structuredClone(v));
    },
    async deletePrefix(s, prefix) {
      for (const key of [...stores[s].keys()]) if (key.startsWith(prefix)) stores[s].delete(key);
    },
    async delete(s, key) {
      stores[s].delete(key);
    },
    async keys(s) {
      return [...stores[s].keys()];
    },
  };
}

const DB_NAME = "blindspot-corpus";

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/** IndexedDB backend; works on the main thread and inside Web Workers. */
export function indexedDbBackend(): KvBackend {
  let dbp: Promise<IDBDatabase> | null = null;
  const db = () =>
    (dbp ??= new Promise((resolve, reject) => {
      const open = indexedDB.open(DB_NAME, 1);
      open.onupgradeneeded = () => {
        for (const s of ["corpora", "clusters", "sessions"]) {
          if (!open.result.objectStoreNames.contains(s)) open.result.createObjectStore(s);
        }
      };
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    }));
  const tx = async (s: StoreName, mode: IDBTransactionMode) => (await db()).transaction(s, mode);
  const done = (t: IDBTransaction) =>
    new Promise<void>((resolve, reject) => {
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error ?? new Error("IndexedDB transaction aborted"));
    });
  return {
    async get<T>(s: StoreName, key: string) {
      return (await req((await tx(s, "readonly")).objectStore(s).get(key))) as T | undefined;
    },
    async putMany(s, entries) {
      const t = await tx(s, "readwrite");
      for (const [key, v] of entries) t.objectStore(s).put(v, key);
      await done(t);
    },
    async deletePrefix(s, prefix) {
      const t = await tx(s, "readwrite");
      t.objectStore(s).delete(IDBKeyRange.bound(prefix, `${prefix}￿`));
      await done(t);
    },
    async delete(s, key) {
      const t = await tx(s, "readwrite");
      t.objectStore(s).delete(key);
      await done(t);
    },
    async keys(s) {
      return ((await req((await tx(s, "readonly")).objectStore(s).getAllKeys())) as IDBValidKey[]).map(String);
    },
  };
}

/** The browser store, or null where IndexedDB is unavailable (some private modes). */
export function browserStore(): KvBackend | null {
  return typeof indexedDB === "undefined" ? null : indexedDbBackend();
}
