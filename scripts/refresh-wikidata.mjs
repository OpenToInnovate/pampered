#!/usr/bin/env node
/**
 * Enrich OpenStreetMap elements that carry `wikidata` (Q-id) or `wikipedia`
 * tags with Wikimedia Commons photos (P18), official websites (P856), and
 * short English descriptions.
 *
 * Reads:
 *   data/osm/*.json
 * Writes:
 *   data/wikidata/media.json
 *
 * Resumable: cached Q-ids are skipped unless `--force` is passed.
 */
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { OSM_CACHE_DIR, ROOT, USER_AGENT, isoNow } from "./lib/content.mjs";

const WIKIDATA_DIR = join(ROOT, "data", "wikidata");
const OUT_FILE = join(WIKIDATA_DIR, "media.json");
const FORCE = process.argv.includes("--force");
const BATCH_SIZE = 45;

const log = (...args) => console.log(...args);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function commonsUrl(filename) {
  if (!filename || typeof filename !== "string") return null;
  const clean = filename.trim().replace(/ /g, "_");
  if (!clean) return null;
  return `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(clean)}?width=800`;
}

function claimString(claims, prop) {
  const arr = claims?.[prop];
  if (!Array.isArray(arr) || !arr.length) return null;
  const val = arr[0]?.mainsnak?.datavalue?.value;
  return typeof val === "string" && val.trim() ? val.trim() : null;
}

async function fetchWikidataBatch(qids) {
  const url =
    `https://www.wikidata.org/w/api.php?action=wbgetentities` +
    `&ids=${encodeURIComponent(qids.join("|"))}` +
    `&props=claims|descriptions&languages=en&format=json`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        signal: AbortSignal.timeout(20_000),
      });
      if (res.status === 429 || res.status >= 500) {
        if (attempt < 3) {
          await sleep(2000 * attempt);
          continue;
        }
        return null;
      }
      if (!res.ok) return null;
      return await res.json();
    } catch {
      if (attempt < 3) await sleep(1500);
    }
  }
  return null;
}

async function resolveWikipediaTitles(titles) {
  // Batch resolve English Wikipedia titles to Wikidata Q-ids via Wikipedia API
  const map = {};
  for (let i = 0; i < titles.length; i += 40) {
    const chunk = titles.slice(i, i + 40);
    const cleanTitles = chunk.map((t) => t.replace(/^en:/i, "").trim());
    const url =
      `https://en.wikipedia.org/w/api.php?action=query&prop=pageprops` +
      `&ppprop=wikibase_item&redirects=1&titles=${encodeURIComponent(cleanTitles.join("|"))}&format=json`;
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) continue;
      const data = await res.json();
      const normMap = new Map();
      for (const n of data.query?.normalized ?? []) normMap.set(n.to, n.from);
      for (const r of data.query?.redirects ?? []) normMap.set(r.to, r.from);
      for (const page of Object.values(data.query?.pages ?? {})) {
        const qid = page?.pageprops?.wikibase_item;
        if (!qid || !/^Q\d+$/i.test(qid)) continue;
        const orig = normMap.get(page.title) ?? page.title;
        map[`en:${orig}`] = qid.toUpperCase();
        map[orig] = qid.toUpperCase();
      }
    } catch {
      /* ignore batch failure */
    }
    await sleep(250);
  }
  return map;
}

async function main() {
  let files;
  try {
    files = (await readdir(OSM_CACHE_DIR)).filter(
      (f) => f.endsWith(".json") && f !== "manifest.json" && !/\.\d+\.\d+/.test(f),
    );
  } catch {
    log("No data/osm/ cache found.");
    return;
  }

  const qids = new Set();
  const wikiTitles = new Set();

  for (const file of files) {
    const data = JSON.parse(await readFile(join(OSM_CACHE_DIR, file), "utf8").catch(() => "{}"));
    for (const el of data.elements ?? []) {
      const tags = el.tags ?? {};
      if (tags.wikidata && /^Q\d+$/i.test(tags.wikidata.trim())) {
        qids.add(tags.wikidata.trim().toUpperCase());
      } else if (tags.wikipedia && /^en:/i.test(tags.wikipedia.trim())) {
        wikiTitles.add(tags.wikipedia.trim());
      }
    }
  }

  await mkdir(WIKIDATA_DIR, { recursive: true });
  let cache = {
    version: 1,
    fetchedAt: isoNow(),
    licence: "CC0 / Wikimedia Commons",
    items: {},
    byTitle: {},
  };
  if (!FORCE) {
    try {
      const existing = JSON.parse(await readFile(OUT_FILE, "utf8"));
      if (existing && typeof existing.items === "object") {
        cache = { ...cache, ...existing, byTitle: existing.byTitle ?? {} };
      }
    } catch {
      /* fresh */
    }
  }

  const missingTitles = [...wikiTitles].filter((t) => FORCE || !(t in cache.byTitle));
  if (missingTitles.length) {
    log(`\nWikidata: resolving ${missingTitles.length} Wikipedia title(s) to Q-ids…`);
    const resolved = await resolveWikipediaTitles(missingTitles);
    Object.assign(cache.byTitle, resolved);
    for (const qid of Object.values(resolved)) qids.add(qid);
  }
  for (const qid of Object.values(cache.byTitle)) {
    if (/^Q\d+$/i.test(qid)) qids.add(qid.toUpperCase());
  }

  const todo = [...qids].filter((id) => FORCE || !(id in cache.items));
  log(`\nWikidata: ${qids.size} unique Q-id(s); ${todo.length} to fetch.\n`);
  if (!todo.length) {
    await writeFile(OUT_FILE, JSON.stringify(cache));
    return;
  }

  let fetched = 0;
  let enriched = 0;
  for (let i = 0; i < todo.length; i += BATCH_SIZE) {
    const chunk = todo.slice(i, i + BATCH_SIZE);
    const data = await fetchWikidataBatch(chunk);
    const entities = data?.entities ?? {};
    for (const qid of chunk) {
      const ent = entities[qid];
      if (!ent || ent.missing !== undefined) {
        cache.items[qid] = null;
        continue;
      }
      const p18 = claimString(ent.claims, "P18");
      const p856 = claimString(ent.claims, "P856");
      const desc = ent.descriptions?.en?.value ?? null;
      const image = commonsUrl(p18);
      const website = p856 && /^https?:\/\//i.test(p856) ? p856 : null;
      if (image || desc || website) {
        cache.items[qid] = { image, description: desc, website };
        enriched++;
      } else {
        cache.items[qid] = null;
      }
    }
    fetched += chunk.length;
    cache.fetchedAt = isoNow();
    await writeFile(OUT_FILE, JSON.stringify(cache));
    log(`  Wikidata progress: ${fetched}/${todo.length} (${enriched} with media/descriptions)`);
    await sleep(250);
  }

  log(`\nDone. ${enriched} Wikidata records with media/descriptions cached.\n`);
}

main().catch((err) => {
  console.error(`\nrefresh:wikidata failed: ${err instanceof Error ? err.message : err}\n`);
  process.exitCode = 1;
});
