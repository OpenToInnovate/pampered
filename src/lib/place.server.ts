/**
 * Server-side sharded venue lookup.
 *
 * Reads a single 1/256th static JSON shard from Workers Assets (`env.ASSETS`)
 * in production / `wrangler dev`, or from `public/data/p/<shard>.json` on disk
 * during build-time pre-rendering and local Node dev. Never bundles the whole
 * directory into the Worker isolate.
 */
import type { PlaceRecord } from "./search";

type AssetsBinding = { fetch(req: Request): Promise<Response> };

const MAX_SHARDS = 8;
const shardCache = new Map<string, Record<string, PlaceRecord>>();

function cacheShard(shard: string, bucket: Record<string, PlaceRecord>): void {
  if (shardCache.size >= MAX_SHARDS) {
    const oldest = shardCache.keys().next().value;
    if (oldest !== undefined) shardCache.delete(oldest);
  }
  shardCache.set(shard, bucket);
}

export async function findPlaceInShard(id: string, shard: string): Promise<PlaceRecord | null> {
  if (!/^[0-9a-f]{2}$/.test(shard)) return null;

  const cached = shardCache.get(shard);
  if (cached) return cached[id] ?? null;

  const assets = (globalThis as { __env__?: { ASSETS?: AssetsBinding } }).__env__?.ASSETS;
  if (assets && typeof assets.fetch === "function") {
    const res = await assets.fetch(new Request(`https://assets.local/data/p/${shard}.json`));
    if (!res.ok) return null;
    const bucket = (await res.json()) as Record<string, PlaceRecord>;
    cacheShard(shard, bucket);
    return bucket[id] ?? null;
  }

  try {
    const [{ readFile }, { resolve }] = await Promise.all([
      import("node:fs/promises"),
      import("node:path"),
    ]);
    const raw = await readFile(resolve(process.cwd(), "public", "data", "p", `${shard}.json`), "utf8");
    const bucket = JSON.parse(raw) as Record<string, PlaceRecord>;
    cacheShard(shard, bucket);
    return bucket[id] ?? null;
  } catch {
    return null;
  }
}
