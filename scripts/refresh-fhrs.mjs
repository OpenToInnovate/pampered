#!/usr/bin/env node
/**
 * Enrich OpenStreetMap food & drink venues with UK Food Standards Agency (FHRS)
 * food hygiene ratings and verified addresses (Open Government Licence v3.0).
 *
 * Pass 1: Direct lookup for elements that carry an `fhrs:id` tag in OSM.
 * Pass 2: Strict geo + postcode/name matching for food & drink venues without `fhrs:id`.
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
import {
  cleanNameTokens,
  distMetres,
  namesSimilar,
  normalisePostcode,
} from "./lib/dedupe.mjs";

const FHRS_DIR = join(ROOT, "data", "fhrs");
const OUT_FILE = join(FHRS_DIR, "establishments.json");
const FORCE = process.argv.includes("--force");
const CONCURRENCY = 2;

const log = (...args) => console.log(...args);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function toItem(data, fallbackId) {
  return {
    id: String(data.FHRSID ?? fallbackId),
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
  };
}

async function fetchJson(url) {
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
      return { data: await res.json() };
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

async function fetchEstablishment(id) {
  const outcome = await fetchJson(`https://api.ratings.food.gov.uk/Establishments/${encodeURIComponent(id)}`);
  if (outcome.data) return { item: toItem(outcome.data, id) };
  return outcome;
}

function elementPoint(el) {
  if (typeof el.lat === "number" && typeof el.lon === "number") return [el.lat, el.lon];
  if (el.center && typeof el.center.lat === "number") return [el.center.lat, el.center.lon];
  return null;
}

function firstDistinctiveWords(name) {
  const tokens = [...cleanNameTokens(name)];
  if (tokens.length) return tokens.slice(0, 2).join(" ");
  return String(name ?? "").trim().split(/\s+/).slice(0, 2).join(" ");
}

async function fuzzyMatchEstablishment(el) {
  const tags = el.tags ?? {};
  const name = tags.name ?? tags.brand ?? tags.operator;
  const pt = elementPoint(el);
  if (!name || !pt) return { missing: true };

  const queryName = firstDistinctiveWords(name);
  if (!queryName || queryName.length < 2) return { missing: true };

  const url =
    `https://api.ratings.food.gov.uk/Establishments` +
    `?longitude=${pt[1].toFixed(5)}&latitude=${pt[0].toFixed(5)}` +
    `&maxDistanceLimit=1&name=${encodeURIComponent(queryName)}`;

  const outcome = await fetchJson(url);
  if (!outcome.data) return outcome;
  const list = Array.isArray(outcome.data.establishments) ? outcome.data.establishments : [];

  const osmPc = normalisePostcode(tags["addr:postcode"]);
  let best = null;
  let bestDist = Infinity;

  for (const est of list) {
    const elat = Number(est.geocode?.latitude);
    const elon = Number(est.geocode?.longitude);
    if (!Number.isFinite(elat) || !Number.isFinite(elon)) continue;
    const d = distMetres(pt[0], pt[1], elat, elon);
    if (d > 80) continue;

    const estName = est.BusinessName ?? "";
    const estPc = normalisePostcode(est.PostCode);
    const pcOk = osmPc && estPc && osmPc === estPc;
    const nameOk = namesSimilar(name, estName);
    if ((pcOk || nameOk) && d < bestDist) {
      best = est;
      bestDist = d;
    }
  }

  return best ? { item: toItem(best, best.FHRSID) } : { missing: true };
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
  const missingFhrsEls = [];
  for (const el of osm.elements ?? []) {
    const raw = el.tags?.["fhrs:id"];
    let foundId = false;
    if (raw) {
      for (const part of String(raw).split(";")) {
        const clean = part.trim();
        if (/^\d+$/.test(clean)) {
          ids.add(clean);
          foundId = true;
          break;
        }
      }
    }
    if (!foundId) missingFhrsEls.push(el);
  }

  await mkdir(FHRS_DIR, { recursive: true });
  let cache = {
    version: 1,
    fetchedAt: isoNow(),
    licence: "Open Government Licence v3.0",
    items: {},
    byOsmId: {},
  };
  if (!FORCE) {
    try {
      const existing = JSON.parse(await readFile(OUT_FILE, "utf8"));
      if (existing && typeof existing.items === "object") {
        cache = { ...cache, ...existing, byOsmId: existing.byOsmId ?? {} };
      }
    } catch {
      /* fresh */
    }
  }

  // Pass 1: Direct FHRS IDs
  const todo = [...ids].filter((id) => FORCE || !(id in cache.items));
  log(`\nFHRS Pass 1: ${ids.size} unique fhrs:id(s); ${todo.length} to fetch.`);
  if (todo.length) {
    let done = 0;
    let hits = 0;
    let errors = 0;
    let cursor = 0;
    async function worker1() {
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
          log(`  Pass 1 progress: ${done}/${todo.length} (${hits} found, ${errors} errors)`);
        }
        await sleep(180);
      }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker1()));
  }

  // Pass 2: Fuzzy geo + name lookup for food-drink venues lacking fhrs:id
  const todoFuzzy = missingFhrsEls.filter((el) => {
    const key = `osm:${el.type}/${el.id}`;
    return FORCE || !(key in cache.byOsmId);
  });
  log(`FHRS Pass 2: ${missingFhrsEls.length} venues without fhrs:id; ${todoFuzzy.length} to match.\n`);
  if (todoFuzzy.length) {
    let done = 0;
    let hits = 0;
    let errors = 0;
    let cursor = 0;
    async function worker2() {
      while (cursor < todoFuzzy.length) {
        const el = todoFuzzy[cursor++];
        const key = `osm:${el.type}/${el.id}`;
        const outcome = await fuzzyMatchEstablishment(el);
        if (outcome.item) {
          cache.byOsmId[key] = outcome.item;
          cache.items[outcome.item.id] ??= outcome.item;
          hits++;
        } else if (outcome.missing) {
          cache.byOsmId[key] = null;
        } else {
          errors++;
        }
        done++;
        if (done % 25 === 0 || done === todoFuzzy.length) {
          cache.fetchedAt = isoNow();
          await writeFile(OUT_FILE, JSON.stringify(cache));
          log(`  Pass 2 progress: ${done}/${todoFuzzy.length} (${hits} matched, ${errors} errors)`);
        }
        await sleep(200);
      }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker2()));
  }

  cache.fetchedAt = isoNow();
  await writeFile(OUT_FILE, JSON.stringify(cache));
  log(
    `\nDone. ${Object.values(cache.items).filter(Boolean).length} direct + ${Object.values(cache.byOsmId).filter(Boolean).length} fuzzy FHRS records cached.\n`,
  );
}

main().catch((err) => {
  console.error(`\nrefresh:fhrs failed: ${err instanceof Error ? err.message : err}\n`);
  process.exitCode = 1;
});
