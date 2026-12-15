import { describe, expect, it } from "vitest";
import { placeShard } from "../src/lib/place-shard";

describe("placeShard", () => {
  it("is deterministic and returns two lowercase hex characters", () => {
    const ids = [
      "",
      "osm-node-123456",
      "osm-way-987654321",
      "the-marquess-of-granby",
      "café-ñ-🐕",
      "place/with:punctuation?x=1&y=2",
    ];
    for (const id of ids) {
      const a = placeShard(id);
      const b = placeShard(id);
      expect(a).toBe(b);
      expect(a).toMatch(/^[0-9a-f]{2}$/);
    }
  });

  it("spreads a sample of IDs across many buckets", () => {
    const buckets = new Set<string>();
    for (let i = 0; i < 500; i++) {
      buckets.add(placeShard(`osm-node-${100000 + i}`));
    }
    expect(buckets.size).toBeGreaterThan(150);
  });
});
