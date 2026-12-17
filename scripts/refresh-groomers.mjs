#!/usr/bin/env node
/**
 * Scalable dog-groomer discovery & website verification pipeline.
 * Starts in London (`--region=london`, default) and expands cleanly to any city
 * in `content/regions.yaml` (`--region=manchester`, `--region=bristol`, ...) or
 * `--region=uk`.
 *
 * Writes / merges:
 *   data/discovered/groomers.json
 *
 * Options:
 *   --region=<id>   london (default), uk, or any region slug from content/regions.yaml
 *   --limit=N       max unique websites to fetch & verify (default 1500)
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { asyncBufferFromUrl, parquetMetadataAsync, parquetReadObjects } from "hyparquet";
import { compressors } from "hyparquet-compressors";
import { ROOT, isoNow, loadRegions, loadSelections } from "./lib/content.mjs";
import {
  classifyGroomerText,
  extractVisibleText,
  isBotChallengeHtml,
} from "./lib/groomer-check.mjs";

const OUT_DIR = join(ROOT, "data", "discovered");
const OUT_FILE = join(OUT_DIR, "groomers.json");
const STAC_CATALOG = "https://stac.overturemaps.org/catalog.json";

const REGION_ARG = (
  process.argv.find((a) => a.startsWith("--region=")) ?? "--region=london"
).split("=")[1];
const LIMIT = Number(
  (process.argv.find((a) => a.startsWith("--limit=")) ?? "--limit=1500").split("=")[1],
);
const CONCURRENCY = 20;
const MAX_HTML_BYTES = 300_000;

const GROOMER_TAXONOMIES = new Set([
  "pet_groomer",
  "pet_grooming",
  "dog_groomer",
  "pet_spa",
  "dog_wash",
]);

const PET_RELATED_TAXONOMIES = new Set([
  "pet_services",
  "pet_store",
  "pet_supply_store",
  "pet_boarding",
  "pet_sitting",
  "dog_day_care",
  "dog_trainer",
  "dog_walker",
]);

const GROOMER_NAME_RE =
  /\b(?:groom|groomer|groomers|grooming|dog\s*spa|pet\s*spa|dog\s*wash|pet\s*wash|bark\s*(?:&|and)\s*bath|wash\s*(?:&|and)\s*wag|parlour|parlor|mutt\s*cuts)\b/i;

const BLOCKED_HOSTS = [
  "facebook.com",
  "instagram.com",
  "twitter.com",
  "x.com",
  "tiktok.com",
  "youtube.com",
  "linkedin.com",
  "google.",
  "yell.com",
  "yelp.",
  "treatwell.",
  "fresha.",
  "bigreddirectory.com",
];

const log = (...args) => console.log(...args);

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
  return [Number(xmin.min_value), Number(ymin.min_value), Number(xmax.max_value), Number(ymax.ymax_value)];
}

function cleanStr(v) {
  if (v == null) return null;
  const s = String(v).trim();
  return s.length ? s : null;
}

function normaliseWebsite(raw) {
  const s = cleanStr(raw);
  if (!s) return null;
  const full = /^https?:\/\//i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(full);
    if (!["http:", "https:"].includes(u.protocol)) return null;
    if (BLOCKED_HOSTS.some((h) => u.hostname.toLowerCase().includes(h))) return null;
    return u.href;
  } catch {
    return null;
  }
}

async function resolveRegionBbox(id) {
  if (id === "london") return { label: "Greater London", bbox: [51.28, -0.52, 51.70, 0.35] };
  if (id === "uk") {
    const { area } = await loadSelections();
    return { label: "Great Britain", bbox: area.bbox };
  }
  const { regions } = await loadRegions();
  const r = regions.find((x) => x.id === id);
  if (!r) throw new Error(`Unknown region "${id}". Try london, uk, or a slug from content/regions.yaml.`);
  const [lon, lat] = r.centre;
  return { label: r.label, bbox: [lat - 0.22, lon - 0.30, lat + 0.22, lon + 0.30] };
}

async function fetchWebsiteVerdict(url, name) {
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
    if (!res.ok) return { status: `http-${res.status}`, matched: false };
    const ct = (res.headers.get("content-type") ?? "").toLowerCase();
    if (!ct.includes("text/html") && !ct.includes("application/xhtml")) {
      return { status: "non-html", matched: false };
    }
    if (res.headers.get("cf-mitigated")) return { status: "bot-challenge", matched: false };

    const reader = res.body?.getReader();
    if (!reader) return { status: "no-body", matched: false };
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
    if (isBotChallengeHtml(html)) return { status: "bot-challenge", matched: false };
    const text = extractVisibleText(html);
    const verdict = classifyGroomerText(text, name);
    return {
      status: verdict.reason,
      matched: verdict.matched,
      services: verdict.services,
      snippet: verdict.snippet,
      evidenceUrl: res.url || url,
    };
  } catch (err) {
    return { status: err?.name === "TimeoutError" ? "timeout" : "fetch-error", matched: false };
  }
}

async function runPool(items, worker, concurrency) {
  let idx = 0;
  const runNext = async () => {
    while (idx < items.length) {
      const i = idx++;
      await worker(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, runNext));
}

async function main() {
  const { label, bbox } = await resolveRegionBbox(REGION_ARG);
  const [south, west, north, east] = bbox;
  const queryBox = [west, south, east, north];
  log(`Groomer discovery for ${label} [${south}, ${west}, ${north}, ${east}]…`);

  let existing = { items: [], urlVerdicts: {} };
  try {
    existing = JSON.parse(await readFile(OUT_FILE, "utf8"));
  } catch {
    /* fresh cache */
  }
  const byOvertureId = new Map((existing.items ?? []).map((it) => [it.overtureId, it]));
  const urlVerdicts = { ...(existing.urlVerdicts ?? {}) };

  const catalog = await fetch(STAC_CATALOG, { signal: AbortSignal.timeout(20_000) }).then((r) => r.json());
  const release = catalog.latest;
  const collectionUrl = `https://stac.overturemaps.org/${encodeURIComponent(release)}/places/place/collection.json`;
  const collection = await fetch(collectionUrl, { signal: AbortSignal.timeout(20_000) }).then((r) => r.json());
  const colNames = new Set((collection["table:columns"] ?? []).map((c) => c.name));
  const useTaxonomy = colNames.has("taxonomy");
  const wantedCols = [
    "id",
    "names",
    useTaxonomy ? "taxonomy" : "categories",
    "confidence",
    "operating_status",
    "websites",
    "phones",
    "addresses",
    "brand",
    "bbox",
  ].filter((c) => colNames.has(c));

  const itemLinks = (collection.links ?? []).filter((l) => l.rel === "item");
  const parts = await Promise.all(
    itemLinks.map((l) =>
      fetch(new URL(l.href, collectionUrl).href, { signal: AbortSignal.timeout(20_000) }).then((r) => r.json()),
    ),
  );
  const regionParts = parts.filter((it) => Array.isArray(it.bbox) && overlapsBbox(it.bbox, queryBox));
  log(`  Stage A: scanning Overture ${release} (${regionParts.length} partition(s))…`);

  const candidates = [];
  for (const part of regionParts) {
    const url = part.assets?.aws?.href ?? part.assets?.azure?.href ?? Object.values(part.assets ?? {})[0]?.href;
    if (!url) continue;
    const file = await asyncBufferFromUrl({ url });
    const metadata = await parquetMetadataAsync(file);

    const matchingRgs = [];
    let rowStart = 0;
    for (const rg of metadata.row_groups) {
      const numRows = Number(rg.num_rows);
      const rgBox = rowGroupBbox(rg);
      if (!rgBox || overlapsBbox(rgBox, queryBox)) {
        matchingRgs.push({ rowStart, rowEnd: rowStart + numRows });
      }
      rowStart += numRows;
    }
    log(`  Scanning ${matchingRgs.length}/${metadata.row_groups.length} overlapping row groups…`);

    let rgDone = 0;
    await runPool(
      matchingRgs,
      async ({ rowStart: start, rowEnd: end }) => {
        const rows = await parquetReadObjects({
          file,
          metadata,
          compressors,
          rowStart: start,
          rowEnd: end,
          columns: wantedCols,
        });
        for (const r of rows) {
          const bx = r.bbox;
          if (!bx) continue;
          const lon = (Number(bx.xmin) + Number(bx.xmax)) / 2;
          const lat = (Number(bx.ymin) + Number(bx.ymax)) / 2;
          if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
          if (lat < south || lat > north || lon < west || lon > east) continue;

          const addr = Array.isArray(r.addresses) ? r.addresses[0] : null;
          const country = cleanStr(addr?.country);
          if (country && country !== "GB") continue;

          const status = cleanStr(r.operating_status);
          if (status && status !== "open" && status !== "operating") continue;

          const conf = Number(r.confidence ?? 0);
          if (!Number.isFinite(conf) || conf < 0.50) continue;

          const name = cleanStr(r.names?.primary);
          if (!name) continue;

          const primaryCat = useTaxonomy ? r.taxonomy?.primary : r.categories?.primary;
          const altCats = useTaxonomy
            ? (r.taxonomy?.alternates ?? r.taxonomy?.alternate ?? [])
            : (r.categories?.alternate ?? []);
          const allCats = [primaryCat, ...altCats].filter(Boolean);
          const hasGroomerTax = allCats.some((c) => GROOMER_TAXONOMIES.has(c));
          const isNamedGroomer =
            allCats.some((c) => PET_RELATED_TAXONOMIES.has(c)) && GROOMER_NAME_RE.test(name);

          if (!hasGroomerTax && !isNamedGroomer) continue;

          const website = Array.isArray(r.websites) ? normaliseWebsite(r.websites[0]) : null;
          const phone = Array.isArray(r.phones) ? cleanStr(r.phones[0]) : null;

          candidates.push({
            overtureId: r.id,
            name,
            primaryCat,
            explicitGroomerPrimary: GROOMER_TAXONOMIES.has(primaryCat),
            confidence: conf,
            lat: Math.round(lat * 100_000) / 100_000,
            lon: Math.round(lon * 100_000) / 100_000,
            website,
            phone,
            street: cleanStr(addr?.freeform),
            city: cleanStr(addr?.locality),
            postcode: cleanStr(addr?.postcode),
            brand: cleanStr(r.brand?.names?.primary),
          });
        }
        rgDone++;
        if (rgDone % 20 === 0 || rgDone === matchingRgs.length) {
          log(`    read ${rgDone}/${matchingRgs.length} row groups (${candidates.length} candidates)`);
        }
      },
      8,
    );
  }

  log(`  Stage A found ${candidates.length} groomer candidates in ${label}.`);

  const urlsToFetch = [];
  const seenUrls = new Set();
  for (const c of candidates) {
    if (!c.website || seenUrls.has(c.website)) continue;
    seenUrls.add(c.website);
    if (!urlVerdicts[c.website]) urlsToFetch.push({ url: c.website, name: c.name });
  }
  const toCheck = urlsToFetch.slice(0, LIMIT);
  log(`  Stage B: verifying ${toCheck.length} websites (cached: ${seenUrls.size - urlsToFetch.length})…`);

  let done = 0;
  await runPool(
    toCheck,
    async (entry) => {
      urlVerdicts[entry.url] = await fetchWebsiteVerdict(entry.url, entry.name);
      done++;
      if (done % 50 === 0 || done === toCheck.length) {
        log(`    verified ${done}/${toCheck.length} websites`);
      }
    },
    CONCURRENCY,
  );

  const today = isoNow().slice(0, 10);
  let admittedRegion = 0;
  let webVerified = 0;
  let rejectedClosed = 0;

  for (const c of candidates) {
    const v = c.website ? urlVerdicts[c.website] : null;
    if (v && (v.status === "parked-or-closed" || v.status === "human-salon")) {
      rejectedClosed++;
      continue;
    }

    const websiteOk = Boolean(v?.matched);
    const strongOverture =
      (c.explicitGroomerPrimary || GROOMER_TAXONOMIES.has(c.primaryCat) || GROOMER_NAME_RE.test(c.name)) &&
      c.confidence >= 0.68 &&
      Boolean(c.phone || (c.street && c.postcode));

    if (!websiteOk && !strongOverture) continue;
    if (websiteOk) webVerified++;
    admittedRegion++;

    byOvertureId.set(c.overtureId, {
      overtureId: c.overtureId,
      name: c.name,
      lat: c.lat,
      lon: c.lon,
      website: c.website,
      phone: c.phone,
      street: c.street,
      city: c.city,
      postcode: c.postcode,
      brand: c.brand,
      websiteVerified: websiteOk,
      evidenceUrl: websiteOk ? v.evidenceUrl : null,
      evidenceSnippet: websiteOk ? v.snippet : null,
      services: websiteOk ? v.services : [],
      checkedDate: today,
    });
  }

  const items = [...byOvertureId.values()];
  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(
    OUT_FILE,
    JSON.stringify(
      {
        version: 1,
        release,
        fetchedAt: isoNow(),
        lastRegion: REGION_ARG,
        count: items.length,
        urlVerdicts,
        items,
      },
      null,
      2,
    ),
  );

  log(
    `  Done (${label}): admitted ${admittedRegion} groomers (${webVerified} website-verified, ${rejectedClosed} parked/closed/human-only skipped). Total cached across regions: ${items.length}.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
