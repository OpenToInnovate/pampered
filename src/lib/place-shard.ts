/**
 * Deterministic 256-way FNV-1a shard key for venue records.
 *
 * Venue pages look up `/data/p/<shard>.json` (or `public/data/p/<shard>.json`
 * at build time) instead of bundling the whole directory into the Worker.
 */
export function placeShard(id: string): string {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) & 0xff).toString(16).padStart(2, "0");
}
