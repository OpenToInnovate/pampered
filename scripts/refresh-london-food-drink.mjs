#!/usr/bin/env node
/**
 * Discover and verify dog-friendly cafés, pubs, bars, bakeries, and
 * restaurants across Greater London directly from their own public websites,
 * seeded from Overture Maps Places (CC-BY 4.0) and verified against UK FSA FHRS.
 *
 * Writes:
 *   data/discovered/london-food-drink.json
 *
 * Options:
 *   --limit=N   max unique URLs to scan this run (default 3500)
 *   --force     re-scan cached URLs
 *   --skip-fhrs skip Stage C FSA FHRS verification
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { asyncBufferFromUrl, parquetMetadataAsync, parquetReadObjects } from "hyparquet";
import { compressors } from "hyparquet-compressors";
import { OSM_CACHE_DIR, ROOT, USER_AGENT, isoNow } from "./lib/content.mjs";
import { distMetres, namesSimilar, normalisePostcode } from "./lib/dedupe.mjs";
import {
  classifyDogFriendlyText,
  extractVisibleText,
  findSubpageCandidates,
  isBotChallengeHtml,
} from "./lib/website-dog-check.mjs";

const OUT_DIR = join(ROOT, "data", "discovered");
const OUT_FILE = join(OUT_DIR, "london-food-drink.json");
const STAC_CATALOG = "https://stac.overturemaps.org/catalog.json";

// Greater London bounding box [south, west, north, east]
const LONDON_BBOX = [51.28, -0.52, 51.70, 0.35];

const FORCE = process.argv.includes("--force");
const RECHECK_POSITIVES = process.argv.includes("--recheck-positives");
const SKIP_FHRS = process.argv.includes("--skip-fhrs");
const LIMIT = Number(
  (process.argv.find((a) => a.startsWith("--limit=")) ?? "--limit=3500").split("=")[1],
);
const SCAN_CONCURRENCY = 20;
const FHRS_CONCURRENCY = 3;
const MAX_HTML_BYTES = 350_000;

const log = (...args) => console.log(...args);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const EXCLUDED_TAXONOMIES = new Set([
  "nightclub",
  "strip_club",
  "catering",
  "caterer",
  "food_delivery_service",
  "liquor_store",
  "supermarket",
  "convenience_store",
  "vending_machine",
  "wholesale_grocer",
]);

const BLOCKED_HOSTS = [
  "facebook.com",
  "instagram.com",
  "twitter.com",
  "x.com",
  "tiktok.com",
  "youtube.com",
  "linkedin.com",
  "deliveroo.",
  "ubereats.",
  "just-eat.",
  "tripadvisor.",
  "yelp.",
  "opentable.",
  "google.",
  "linktr.ee",
  "bit.ly",
  "tinyurl.com",
  "timeout.com",
  "whatpub.com",
  "camra.org.uk",
  "allinlondon.co.uk",
  "designmynight.com",
  "squaremeal.co.uk",
  "thefork.",
  "resy.com",
  "bigreddirectory.com",
];

function overlapsBbox(a, b) {
  return !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
}

function rowGroupBbox(rg) {
  const stat = (path) =>
    rg.columns.find((c) => c.meta_data?.path_in_schema?.join(".") === path)?.meta_data?.statistics;
  const xmin = stat("bbox.xmin");
  const xmax = stat("bbox.xmax");
  const ymin = stat("bbox.ymin");
  const ymax = stat("bbox.ymax");
  if (
    xmin?.min_value == null ||
    xmax?.max_value == null ||
    ymin?.min_value == null ||
    ymax?.max_value == null
  ) {
    return null;
  }
  return [Number(xmin.min_value), Number(ymin.min_value), Number(xmax.max_value), Number(ymax.max_value)];
}

function cleanStr(v) {
  if (v == null) return null;
  const s = String(v).trim();
  return s.length ? s : null;
}

function normaliseWebsiteUrl(raw) {
  const s = cleanStr(raw);
  if (!s) return null;
  const withProto = /^https?:\/\//i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(withProto);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const host = u.hostname.toLowerCase();
    if (!host.includes(".") || BLOCKED_HOSTS.some((b) => host.includes(b))) return null;
    for (const k of [...u.searchParams.keys()]) {
      if (k.startsWith("utm_") || k === "fbclid" || k === "gclid") u.searchParams.delete(k);
    }
    u.hash = "";
    // Normalise trailing slash on root path only
    if (u.pathname === "") u.pathname = "/";
    return u.href;
  } catch {
    return null;
  }
}

async function extractOvertureLondonCandidates() {
  const [south, west, north, east] = LONDON_BBOX;
  const ldnBox = [west, south, east, north];

  log("\nStage A: Scanning Overture Maps for Greater London hospitality venues…");
  const catalog = await fetch(STAC_CATALOG, { signal: AbortSignal.timeout(20_000) }).then((r) => {
    if (!r.ok) throw new Error(`STAC catalog ${r.status}`);
    return r.json();
  });
  const release = catalog.latest;
  const collectionUrl = `https://stac.overturemaps.org/${encodeURIComponent(release)}/places/place/collection.json`;
  const collection = await fetch(collectionUrl, { signal: AbortSignal.timeout(20_000) }).then((r) => {
    if (!r.ok) throw new Error(`STAC collection ${r.status}`);
    return r.json();
  });

  const colNames = new Set((collection["table:columns"] ?? []).map((c) => c.name));
  const wantedCols = [
    "id",
    "names",
    "taxonomy",
    "confidence",
    "operating_status",
    "websites",
    "phones",
    "addresses",
    "brand",
    "bbox",
  ].filter((c) => colNames.has(c));

  const itemLinks = (collection.links ?? []).filter((l) => l.rel === "item");
  const items = await Promise.all(
    itemLinks.map((l) =>
      fetch(new URL(l.href, collectionUrl).href, { signal: AbortSignal.timeout(20_000) }).then((r) => r.json()),
    ),
  );
  const ldnItems = items.filter((it) => Array.isArray(it.bbox) && overlapsBbox(it.bbox, ldnBox));
  log(`  Release ${release}: ${ldnItems.length} partition(s) overlap Greater London`);

  const candidates = [];
  const seen = new Set();

  for (const item of ldnItems) {
    const url = item.assets?.aws?.href ?? item.assets?.azure?.href ?? Object.values(item.assets ?? {})[0]?.href;
    if (!url) continue;
    const file = await asyncBufferFromUrl({ url });
    const metadata = await parquetMetadataAsync(file);

    let rowStart = 0;
    for (let gi = 0; gi < metadata.row_groups.length; gi++) {
      const rg = metadata.row_groups[gi];
      const numRows = Number(rg.num_rows);
      const rgBox = rowGroupBbox(rg);
      const inside = !rgBox || overlapsBbox(rgBox, ldnBox);
      if (inside) {
        const rows = await parquetReadObjects({
          file,
          metadata,
          compressors,
          rowStart,
          rowEnd: rowStart + numRows,
          columns: wantedCols,
        });
        for (const r of rows) {
          const bx = r.bbox;
          if (!bx) continue;
          const lon = (Number(bx.xmin) + Number(bx.xmax)) / 2;
          const lat = (Number(bx.ymin) + Number(bx.ymax)) / 2;
          if (lat < south || lat > north || lon < west || lon > east) continue;

          const status = cleanStr(r.operating_status);
          if (status && status !== "open" && status !== "operating") continue;

          const conf = Number(r.confidence ?? 0);
          if (!Number.isFinite(conf) || conf < 0.85) continue;

          const hier = r.taxonomy?.hierarchy;
          const primary = r.taxonomy?.primary;
          if (!Array.isArray(hier) || hier[0] !== "food_and_drink") continue;
          if (EXCLUDED_TAXONOMIES.has(primary)) continue;

          const website = Array.isArray(r.websites) ? normaliseWebsiteUrl(r.websites[0]) : null;
          if (!website) continue;

          const name = cleanStr(r.names?.primary);
          if (!name || seen.has(r.id)) continue;
          seen.add(r.id);

          const addr = Array.isArray(r.addresses) ? r.addresses[0] : null;
          const country = cleanStr(addr?.country);
          if (country && country !== "GB") continue;

          candidates.push({
            overtureId: r.id,
            name,
            category: primary ?? "food_and_drink",
            lat: Math.round(lat * 100_000) / 100_000,
            lon: Math.round(lon * 100_000) / 100_000,
            website,
            phone: Array.isArray(r.phones) ? cleanStr(r.phones[0]) : null,
            street: cleanStr(addr?.freeform),
            city: cleanStr(addr?.locality) ?? "London",
            postcode: cleanStr(addr?.postcode),
            brand: cleanStr(r.brand?.names?.primary),
          });
        }
      }
      rowStart += numRows;
    }
  }

  // Also include existing OSM London food-drink venues with websites for amenity enrichment
  try {
    const osm = JSON.parse(await readFile(join(OSM_CACHE_DIR, "food-drink.json"), "utf8"));
    for (const el of osm.elements ?? []) {
      const tags = el.tags ?? {};
      const lat = typeof el.lat === "number" ? el.lat : el.center?.lat;
      const lon = typeof el.lon === "number" ? el.lon : el.center?.lon;
      if (typeof lat !== "number" || typeof lon !== "number") continue;
      if (lat < south || lat > north || lon < west || lon > east) continue;
      const website = normaliseWebsiteUrl(tags["contact:website"] ?? tags.website);
      const name = cleanStr(tags.name ?? tags.brand);
      if (!website || !name) continue;
      candidates.push({
        overtureId: `osm:${el.type}/${el.id}`,
        osmExisting: true,
        name,
        category: tags.amenity ?? tags.shop ?? "food_and_drink",
        lat: Math.round(lat * 100_000) / 100_000,
        lon: Math.round(lon * 100_000) / 100_000,
        website,
        phone: cleanStr(tags["contact:phone"] ?? tags.phone),
        street: [tags["addr:housenumber"], tags["addr:street"]].filter(Boolean).join(" ") || null,
        city: cleanStr(tags["addr:city"]) ?? "London",
        postcode: cleanStr(tags["addr:postcode"]),
        brand: cleanStr(tags.brand),
      });
    }
  } catch {
    /* optional */
  }

  return { release, candidates };
}

async function fetchHtmlLimited(url) {
  try {
    const res = await fetch(url, {
      redirect: "follow",
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; PamperedBot/1.0; +https://pampered.korg-e.com/)",
        Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-GB,en;q=0.9",
      },
      signal: AbortSignal.timeout(7000),
    });
    if (res.status === 403 || res.status === 429 || res.status >= 500) {
      return { skip: `http-${res.status}` };
    }
    if (!res.ok) return { skip: `http-${res.status}` };
    const ct = (res.headers.get("content-type") ?? "").toLowerCase();
    if (!ct.includes("text/html") && !ct.includes("application/xhtml")) {
      return { skip: "non-html" };
    }
    if (res.headers.get("cf-mitigated")) return { skip: "bot-challenge" };

    // Stream up to MAX_HTML_BYTES
    const reader = res.body?.getReader();
    if (!reader) return { skip: "no-body" };
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
      if (total >= MAX_HTML_BYTES) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
    const html = Buffer.concat(chunks).toString("utf8");
    if (isBotChallengeHtml(html)) return { skip: "bot-challenge" };
    return { html, finalUrl: res.url || url };
  } catch (err) {
    return { skip: err?.name === "TimeoutError" ? "timeout" : "fetch-error" };
  }
}

const GENERIC_HUB_PATH_RE =
  /^\/(?:pubs-near-me|find-a-pub|find-us|our-pubs|food-drink|store-locator)\/?$/i;

function isGenericHubRedirect(origUrl, finalUrl) {
  try {
    const a = new URL(origUrl);
    const b = new URL(finalUrl);
    return (
      GENERIC_HUB_PATH_RE.test(b.pathname) &&
      (a.hostname !== b.hostname ||
        a.pathname.replace(/\/+$/, "") !== b.pathname.replace(/\/+$/, ""))
    );
  } catch {
    return false;
  }
}

async function checkWebsiteGroup(url, sampleName) {
  const home = await fetchHtmlLimited(url);
  if (home.skip) return { status: home.skip, matched: false };
  if (isGenericHubRedirect(url, home.finalUrl)) {
    return { status: "redirected-generic", matched: false };
  }

  const text = extractVisibleText(home.html);
  const verdict = classifyDogFriendlyText(text, sampleName);
  if (verdict.matched) {
    return { status: "matched-home", evidenceUrl: home.finalUrl, ...verdict };
  }
  if (verdict.reason === "negative-policy") {
    return { status: "negative-home", matched: false };
  }

  // Only follow at most 1 explicit dog/faq subpage
  const subpages = findSubpageCandidates(home.html, home.finalUrl);
  const topSub = subpages.find((u) => /\b(?:dog|dogs|doggy|pooch|pet|pets|faq|faqs)\b/i.test(u));
  if (topSub) {
    const sub = await fetchHtmlLimited(topSub);
    if (!sub.skip) {
      const subText = extractVisibleText(sub.html);
      const subVerdict = classifyDogFriendlyText(subText, sampleName);
      if (subVerdict.matched) {
        return { status: "matched-subpage", evidenceUrl: sub.finalUrl, ...subVerdict };
      }
      if (subVerdict.reason === "negative-policy") {
        return { status: "negative-subpage", matched: false };
      }
    }
  }

  return { status: "no-match", matched: false };
}

async function lookupFhrs(item) {
  const queryName = item.name.replace(/[^a-z0-9 ]/gi, " ").trim().split(/\s+/).slice(0, 2).join(" ");
  if (!queryName || queryName.length < 2) return null;
  const url =
    `https://api.ratings.food.gov.uk/Establishments` +
    `?longitude=${item.lon.toFixed(5)}&latitude=${item.lat.toFixed(5)}` +
    `&maxDistanceLimit=1&name=${encodeURIComponent(queryName)}`;
  try {
    const res = await fetch(url, {
      headers: { "x-api-version": "2", Accept: "application/json", "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const list = Array.isArray(data.establishments) ? data.establishments : [];
    const itemPc = normalisePostcode(item.postcode);
    let best = null;
    let bestDist = Infinity;
    for (const est of list) {
      const elat = Number(est.geocode?.latitude);
      const elon = Number(est.geocode?.longitude);
      if (!Number.isFinite(elat) || !Number.isFinite(elon)) continue;
      const d = distMetres(item.lat, item.lon, elat, elon);
      if (d > 80) continue;
      const estPc = normalisePostcode(est.PostCode);
      const pcOk = itemPc && estPc && itemPc === estPc;
      const nameOk = namesSimilar(item.name, est.BusinessName ?? "");
      if ((pcOk || nameOk) && d < bestDist) {
        best = est;
        bestDist = d;
      }
    }
    if (!best) return null;
    return {
      fhrsId: String(best.FHRSID),
      fhrsRating: best.RatingValue ?? null,
      fhrsDate: best.RatingDate ? String(best.RatingDate).slice(0, 10) : null,
      street: best.AddressLine1 || item.street,
      postcode: best.PostCode || item.postcode,
    };
  } catch {
    return null;
  }
}

async function main() {
  const { release, candidates } = await extractOvertureLondonCandidates();
  log(`  Found ${candidates.length.toLocaleString("en-GB")} open London food & drink candidates with official websites.`);

  // Group by normalised website URL
  const groups = new Map();
  for (const c of candidates) {
    let list = groups.get(c.website);
    if (!list) {
      list = [];
      groups.set(c.website, list);
    }
    list.push(c);
  }

  // Prioritise unique/indie URLs (<= 5 branches) first, then brand homepages
  const orderedUrls = [...groups.entries()]
    .sort((a, b) => {
      const aSmall = a[1].length <= 5 ? 0 : 1;
      const bSmall = b[1].length <= 5 ? 0 : 1;
      if (aSmall !== bSmall) return aSmall - bSmall;
      const aPubCafe = /pub|cafe|coffee|bakery|bar|bistro/i.test(a[1][0].category) ? 0 : 1;
      const bPubCafe = /pub|cafe|coffee|bakery|bar|bistro/i.test(b[1][0].category) ? 0 : 1;
      return aPubCafe - bPubCafe;
    })
    .map(([url]) => url);

  await mkdir(OUT_DIR, { recursive: true });
  let cache = {
    version: 1,
    release,
    fetchedAt: isoNow(),
    checkedDate: isoNow().slice(0, 10),
    urlVerdicts: {},
    fhrsByOvertureId: {},
    items: [],
  };
  if (!FORCE) {
    try {
      const existing = JSON.parse(await readFile(OUT_FILE, "utf8"));
      if (existing && typeof existing.urlVerdicts === "object") {
        cache = {
          ...cache,
          ...existing,
          fhrsByOvertureId: existing.fhrsByOvertureId ?? {},
        };
        if (RECHECK_POSITIVES) {
          let cleared = 0;
          for (const [u, v] of Object.entries(cache.urlVerdicts)) {
            if (v?.matched) {
              delete cache.urlVerdicts[u];
              cleared++;
            }
          }
          log(`  --recheck-positives: cleared ${cleared} positive URL verdicts for re-verification.`);
        }
      }
    } catch {
      /* fresh */
    }
  }

  const todoUrls = orderedUrls
    .filter((u) => FORCE || !(u in cache.urlVerdicts))
    .slice(0, LIMIT);

  log(
    `\nStage B: ${orderedUrls.length.toLocaleString("en-GB")} unique website URLs; scanning ${todoUrls.length} this run (concurrency ${SCAN_CONCURRENCY})…\n`,
  );

  if (todoUrls.length) {
    let done = 0;
    let matchedUrls = 0;
    let cursor = 0;
    async function scanWorker() {
      while (cursor < todoUrls.length) {
        const url = todoUrls[cursor++];
        const grp = groups.get(url) ?? [];
        const verdict = await checkWebsiteGroup(url, grp[0]?.name ?? "");
        cache.urlVerdicts[url] = verdict;
        if (verdict.matched) matchedUrls++;
        done++;
        if (done % 100 === 0 || done === todoUrls.length) {
          cache.fetchedAt = isoNow();
          await writeFile(OUT_FILE, JSON.stringify(cache));
          log(`  Website scan: ${done}/${todoUrls.length} (${matchedUrls} new positive sites)`);
        }
      }
    }
    await Promise.all(Array.from({ length: SCAN_CONCURRENCY }, () => scanWorker()));
  }

  // Materialise matched venues from all cached positive verdicts
  const checkedDate = isoNow().slice(0, 10);
  const matchedItems = [];
  for (const [url, grp] of groups.entries()) {
    const verdict = cache.urlVerdicts[url];
    if (!verdict?.matched) continue;
    // Multi-location shared brand homepages (> 5 locations) only expand if the text states it's chain-wide
    if (grp.length > 5 && !verdict.chainWide) continue;
    for (const c of grp) {
      matchedItems.push({
        ...c,
        dogPolicy: verdict.dogPolicy,
        dogWater: verdict.dogWater,
        dogTreats: verdict.dogTreats,
        dogMenu: verdict.dogMenu,
        evidenceUrl: verdict.evidenceUrl ?? url,
        evidenceSnippet: verdict.snippet,
        checkedDate,
      });
    }
  }

  // Stage C: FSA FHRS enrichment on matched London venues
  if (!SKIP_FHRS) {
    const fhrsTodo = matchedItems.filter(
      (it) => !it.osmExisting && (FORCE || !(it.overtureId in cache.fhrsByOvertureId)),
    );
    log(`\nStage C: Verifying ${fhrsTodo.length} matched venues against UK FSA FHRS…`);
    let fdone = 0;
    let fhits = 0;
    let fcursor = 0;
    async function fhrsWorker() {
      while (fcursor < fhrsTodo.length) {
        const item = fhrsTodo[fcursor++];
        const hit = await lookupFhrs(item);
        cache.fhrsByOvertureId[item.overtureId] = hit;
        if (hit) fhits++;
        fdone++;
        if (fdone % 50 === 0 || fdone === fhrsTodo.length) {
          log(`  FHRS verify: ${fdone}/${fhrsTodo.length} (${fhits} matched)`);
        }
        await sleep(150);
      }
    }
    if (fhrsTodo.length) {
      await Promise.all(Array.from({ length: FHRS_CONCURRENCY }, () => fhrsWorker()));
    }
  }

  for (const item of matchedItems) {
    const fhrs = cache.fhrsByOvertureId[item.overtureId];
    if (fhrs) {
      item.fhrsId = fhrs.fhrsId;
      item.fhrsRating = fhrs.fhrsRating;
      item.fhrsDate = fhrs.fhrsDate;
      if (!item.street && fhrs.street) item.street = fhrs.street;
      if (!item.postcode && fhrs.postcode) item.postcode = fhrs.postcode;
    }
  }

  const statusCounts = {};
  for (const v of Object.values(cache.urlVerdicts)) {
    const s = v?.status ?? "unknown";
    statusCounts[s] = (statusCounts[s] ?? 0) + 1;
  }

  cache.fetchedAt = isoNow();
  cache.checkedDate = checkedDate;
  cache.release = release;
  cache.count = matchedItems.length;
  cache.statusCounts = statusCounts;
  cache.items = matchedItems;

  await writeFile(OUT_FILE, JSON.stringify(cache));
  log(`\nDone. ${matchedItems.length} confirmed dog-friendly London venues written to data/discovered/london-food-drink.json`);
  log("Verdict breakdown:", statusCounts);
}

main().catch((err) => {
  console.error(`\nrefresh:london failed: ${err instanceof Error ? err.message : err}\n`);
  process.exitCode = 1;
});
