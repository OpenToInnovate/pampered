/**
 * Loading the published dataset.
 *
 * Two layers of caching, both free and both outside the Worker:
 *
 *   memory        — so panning re-filters what is already there
 *   Cache Storage — so a second visit fetches nothing
 *
 * A selection's file is fetched once and never again. That is the whole point:
 * the directory is precomputed, and the browser holds it rather than the
 * database being asked for it again.
 */
import { createSignal } from "solid-js";
import type { Manifest, PlaceRecord } from "./search";
import { mergeRecords } from "./search";

const BASE = "/data";

/**
 * True while server-rendering.
 *
 * A relative `fetch("/data/…")` throws on the server because there is no
 * origin to resolve it against, so the server reads the bundled dataset
 * instead. The branch is dead code in the client build and never reaches the
 * browser — `scripts/guard-no-request-db.mjs` fails the build if it does.
 */
const IS_SSR = import.meta.env.SSR;

/** Cached for the life of the tab. */
const memory = new Map<string, PlaceRecord[]>();
const inflight = new Map<string, Promise<PlaceRecord[]>>();

const [manifest, setManifest] = createSignal<Manifest | null>(null);

export function datasetManifest(): Manifest | null {
  return manifest();
}

/**
 * Load the manifest once. It carries the build time and the per-selection
 * counts, which is what the footer and the legend read instead of asking a
 * database for a `COUNT(*)`.
 */
export async function loadManifest(): Promise<Manifest> {
  if (manifest()) return manifest()!;
  const body = await loadJson(`${BASE}/manifest.json`);
  const value = body as Manifest;
  setManifest(value);
  return value;
}

export async function loadSelection(id: string): Promise<PlaceRecord[]> {
  const cached = memory.get(id);
  if (cached) return cached;

  const pending = inflight.get(id);
  if (pending) return pending;

  const job = (async () => {
    try {
      const url = `${BASE}/${encodeURIComponent(id)}.json`;
      // Cache Storage first. A returning visitor reads from disk and the network
      // is never touched, which is also what keeps this working on a train.
      const stored = await readFromCache(url);
      if (stored) {
        memory.set(id, stored);
        return stored;
      }
      const places = parsePlaces(await loadJson(url));
      memory.set(id, places);
      void writeToCache(url, places);
      return places;
    } finally {
      inflight.delete(id);
    }
  })();

  inflight.set(id, job);
  return job;
}

/**
 * Load several selections at once and return the union.
 *
 * A single selection failing to load is tolerated — a visitor who cannot reach
 * one chip's data still gets the other two. Every selection failing is an
 * error, because "the directory did not load" and "there is nothing here" must
 * never look the same. Getting that wrong is what turned an eight-hour outage
 * into a site that appeared to be working.
 */
export async function loadSelections(ids: readonly string[]): Promise<PlaceRecord[]> {
  const unique = [...new Set(ids)];
  const results = await Promise.allSettled(unique.map((id) => loadSelection(id)));
  return settleSelectionLoads(results, unique.length);
}

/**
 * Merge the outcomes, refusing to look like an empty directory.
 *
 * A single selection failing is tolerated — a visitor who cannot reach one
 * chip's data still gets the other two. Every selection failing is an error,
 * because "the directory did not load" and "there is nothing here" must never
 * look the same. Getting that wrong is what turned an eight-hour outage into a
 * site that appeared to be working: HTTP 200, zero rows, no message.
 *
 * Pure, so it can be tested without a network, a browser or a stub.
 */
export function settleSelectionLoads(
  results: readonly PromiseSettledResult<PlaceRecord[]>[],
  requested: number,
): PlaceRecord[] {
  const batches: PlaceRecord[][] = [];
  let failed = 0;
  let firstError: unknown;
  for (const outcome of results) {
    if (outcome.status === "fulfilled") batches.push(outcome.value);
    else {
      failed++;
      firstError ??= outcome.reason;
    }
  }
  if (failed > 0 && failed === requested) {
    throw firstError instanceof Error ? firstError : new Error("the directory did not load");
  }
  return mergeRecords(batches);
}

export function isLoaded(id: string): boolean {
  return memory.has(id);
}

/* ------------------------------------------------------------------ loading */

async function loadJson(path: string): Promise<unknown> {
  if (IS_SSR) {
    if (path.endsWith("/manifest.json")) {
      const server = await import("./dataset.server");
      return server.readManifest();
    }
    return { places: [] };
  }
  const res = await fetch(path, { cache: "force-cache" });
  if (!res.ok) throw new Error(`${path} responded ${res.status}`);
  return res.json();
}

function parsePlaces(body: unknown): PlaceRecord[] {
  const value = body as { places?: PlaceRecord[] } | null;
  return Array.isArray(value?.places) ? value.places : [];
}

/* ------------------------------------------------------------------ caching */

const CACHE_NAME = "pampered-data-v3";

async function readFromCache(url: string): Promise<PlaceRecord[] | null> {
  if (typeof caches === "undefined" || IS_SSR) return null;
  try {
    const cache = await caches.open(CACHE_NAME);
    const hit = await cache.match(url);
    if (!hit) return null;
    return parsePlaces(await hit.json());
  } catch {
    // Private browsing, quota, or no Cache Storage. The network path still works.
    return null;
  }
}

async function writeToCache(url: string, places: PlaceRecord[]): Promise<void> {
  if (typeof caches === "undefined" || IS_SSR) return;
  try {
    if ("keys" in caches) {
      const keys = await caches.keys();
      for (const k of keys) {
        if (k.startsWith("pampered-data-") && k !== CACHE_NAME) {
          void caches.delete(k);
        }
      }
    }
    const cache = await caches.open(CACHE_NAME);
    await cache.put(url, new Response(JSON.stringify({ places }), {
      headers: { "content-type": "application/json" },
    }));
  } catch {
    // A full quota must never break the map. The next visit fetches again.
  }
}
