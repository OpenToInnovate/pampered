#!/usr/bin/env node
/**
 * Enrich OpenStreetMap food & drink venues with UK Food Standards Agency (FHRS)
 * food hygiene ratings and verified addresses (Open Government Licence v3.0).
 *
 * Reads:
 *   data/osm/food-drink.json   (from `npm run refresh`)
 * Writes:
 *   data/fhrs/establishments.json
 *
 * Resumable: already-cached IDs are skipped unless `--force` is passed.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { OSM_CACHE_DIR, ROOT, USER_AGENT, isoNow } from "./lib/content.mjs";

const FHRS_DIR = join(ROOT, "data", "fhrs");
const OUT_FILE = join(FHRS_DIR, "establishments.json");
const FORCE = process.argv.includes("--force");
const CONCURRENCY = 2;

const log = (...args) => console.log(...args);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchEstablishment(id) {
  const url = `https://api.ratings.food.gov.uk/Establishments/${encodeURIComponent(id)}`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, {
        headers: {
          "x-api-version": "2",
          Accept: "application/json",
          "User-Agent": USER_AGENT,
        },
        signal: AbortSignal.timeout(15_000),
      });
      if (res.status === 404) return { missing: true };
      if (res.status === 429 || res.status >= 500) {
        if (attempt < 3) {
          await sleep(1500 * attempt);
          continue;
        }
        return { error: `HTTP ${res.status}` };
      }
      if (!res.ok) return { error: `HTTP ${res.status}` };
      const data = await res.json();
      return {
        item: {
          id: String(data.FHRSID ?? id),
          ratingValue: data.RatingValue ?? null,
          ratingDate: data.RatingDate ? String(data.RatingDate).slice(0, 10) : null,
          businessName: data.BusinessName ?? null,
          addressLine1: data.AddressLine1 || null,
          addressLine2: data.AddressLine2 || null,
          addressLine3: data.AddressLine3 || null,
          postCode: data.PostCode || null,
          lat: data.geocode?.latitude != null ? Number(data.geocode.latitude) : null,
          lon: data.geocode?.longitude != null ? Number(data.geocode.longitude) : null,
          fetchedAt: isoNow(),
        },
      };
    } catch (err) {
      if (attempt < 2) {
        await sleep(1000);
        continue;
      }
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }
  return { error: "exhausted" };
}

async function main() {
  let osm;
  try {
    osm = JSON.parse(await readFile(join(OSM_CACHE_DIR, "food-drink.json"), "utf8"));
  } catch {
    log("No data/osm/food-drink.json found — run `npm run refresh -- food-drink` first.");
    return;
  }

  const ids = new Set();
  for (const el of osm.elements ?? []) {
    const raw = el.tags?.["fhrs:id"];
    if (!raw) continue;
    for (const part of String(raw).split(";")) {
      const clean = part.trim();
      if (/^\d+$/.test(clean)) {
        ids.add(clean);
        break;
      }
    }
  }

  await mkdir(FHRS_DIR, { recursive: true });
  let cache = { version: 1, fetchedAt: isoNow(), licence: "Open Government Licence v3.0", items: {} };
  if (!FORCE) {
    try {
      const existing = JSON.parse(await readFile(OUT_FILE, "utf8"));
      if (existing && typeof existing.items === "object") cache = existing;
    } catch {
      /* fresh */
    }
  }

  const todo = [...ids].filter((id) => FORCE || !(id in cache.items));
  log(`\nFHRS: ${ids.size} unique fhrs:id(s) in food-drink; ${todo.length} to fetch.\n`);
  if (!todo.length) return;

  let done = 0;
  let hits = 0;
  let errors = 0;
  let cursor = 0;

  async function worker() {
    while (cursor < todo.length) {
      const id = todo[cursor++];
      const outcome = await fetchEstablishment(id);
      if (outcome.item) {
        cache.items[id] = outcome.item;
        hits++;
      } else if (outcome.missing) {
        cache.items[id] = null;
      } else {
        errors++;
      }
      done++;
      if (done % 50 === 0 || done === todo.length) {
        cache.fetchedAt = isoNow();
        await writeFile(OUT_FILE, JSON.stringify(cache));
        log(`  FHRS progress: ${done}/${todo.length} (${hits} found, ${errors} errors)`);
      }
      await sleep(180);
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  cache.fetchedAt = isoNow();
  await writeFile(OUT_FILE, JSON.stringify(cache));
  log(`\nDone. ${Object.values(cache.items).filter(Boolean).length} FHRS records cached.\n`);
}

main().catch((err) => {
  console.error(`\nrefresh:fhrs failed: ${err instanceof Error ? err.message : err}\n`);
  process.exitCode = 1;
});
