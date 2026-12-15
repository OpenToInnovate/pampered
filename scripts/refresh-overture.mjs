#!/usr/bin/env node
/**
 * Pull dog-relevant places in Great Britain from Overture Maps (CC-BY 4.0) via
 * STAC + HTTP Range GeoParquet reads using `hyparquet`.
 *
 * Writes:
 *   data/overture/places.json
 *
 * Options:
 *   --max-groups=N   stop after N GB row groups (for quick testing)
 *   --dry-run        inspect STAC + row-group counts without writing
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { asyncBufferFromUrl, parquetMetadataAsync, parquetReadObjects } from "hyparquet";
import { compressors } from "hyparquet-compressors";
import { ROOT, isoNow, loadSelections } from "./lib/content.mjs";

const OVERTURE_DIR = join(ROOT, "data", "overture");
const OUT_FILE = join(OVERTURE_DIR, "places.json");
const STAC_CATALOG = "https://stac.overturemaps.org/catalog.json";
const DRY_RUN = process.argv.includes("--dry-run");
const MAX_GROUPS = Number(
  (process.argv.find((a) => a.startsWith("--max-groups=")) ?? "--max-groups=0").split("=")[1],
);

const log = (...args) => console.log(...args);

/** Exact Overture `taxonomy.primary` / `categories.primary` -> Pampered selection id. */
const CATEGORY_MAP = new Map([
  ["pet_groomer", "groomers"],
  ["pet_grooming", "groomers"],
  ["pet_store", "pet-shops"],
  ["pet_supply_store", "pet-shops"],
  ["veterinarian", "vet"],
  ["animal_hospital", "vet"],
  ["veterinary_clinic", "vet"],
  ["pet_boarding", "dog-hotels"],
  ["pet_sitting", "dog-hotels"],
  ["dog_day_care", "dog-hotels"],
  ["animal_shelter", "dog-hotels"],
  ["dog_park", "walks-parks"],
]);

function overlapsBbox(a, b) {
  // a, b: [minLon, minLat, maxLon, maxLat]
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

function cleanUrl(v) {
  const s = cleanStr(v);
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return s;
  return `https://${s}`;
}

async function main() {
  const { area } = await loadSelections();
  const [south, west, north, east] = area.bbox;
  const gbBbox = [west, south, east, north];

  log("\nResolving Overture Maps STAC catalog…");
  const catalog = await fetch(STAC_CATALOG, { signal: AbortSignal.timeout(20_000) }).then((r) => {
    if (!r.ok) throw new Error(`STAC catalog ${r.status}`);
    return r.json();
  });
  const release = catalog.latest;
  if (!release) throw new Error("STAC catalog missing `latest`");

  const collectionUrl = `https://stac.overturemaps.org/${encodeURIComponent(release)}/places/place/collection.json`;
  const collection = await fetch(collectionUrl, { signal: AbortSignal.timeout(20_000) }).then((r) => {
    if (!r.ok) throw new Error(`STAC collection ${r.status}`);
    return r.json();
  });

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
    "socials",
    "addresses",
    "brand",
    "sources",
    "bbox",
  ].filter((c) => colNames.has(c));

  const itemLinks = (collection.links ?? []).filter((l) => l.rel === "item");
  const items = await Promise.all(
    itemLinks.map((l) =>
      fetch(new URL(l.href, collectionUrl).href, { signal: AbortSignal.timeout(20_000) }).then((r) => r.json()),
    ),
  );
  const gbItems = items.filter((it) => Array.isArray(it.bbox) && overlapsBbox(it.bbox, gbBbox));
  log(`  Release ${release}: ${gbItems.length}/${items.length} STAC partition(s) overlap ${area.name}`);

  const results = [];
  const seenIds = new Set();
  let groupsScanned = 0;

  for (const item of gbItems) {
    const url = item.assets?.aws?.href ?? item.assets?.azure?.href ?? Object.values(item.assets ?? {})[0]?.href;
    if (!url) continue;
    log(`  Reading metadata: ${item.id}`);
    const file = await asyncBufferFromUrl({ url });
    const metadata = await parquetMetadataAsync(file);

    let rowStart = 0;
    for (let gi = 0; gi < metadata.row_groups.length; gi++) {
      const rg = metadata.row_groups[gi];
      const numRows = Number(rg.num_rows);
      const rgBox = rowGroupBbox(rg);
      const inside = !rgBox || overlapsBbox(rgBox, gbBbox);
      if (inside) {
        groupsScanned++;
        if (DRY_RUN) {
          if (groupsScanned <= 3) log(`    [dry-run] rg ${gi} (${numRows} rows) overlaps GB`);
        } else {
          const rows = await parquetReadObjects({
            file,
            metadata,
            compressors,
            rowStart,
            rowEnd: rowStart + numRows,
            columns: wantedCols,
          });
          for (const r of rows) {
            const cat = useTaxonomy ? r.taxonomy?.primary : r.categories?.primary;
            const selection = CATEGORY_MAP.get(cat);
            if (!selection) continue;

            const status = cleanStr(r.operating_status);
            if (status && status !== "open" && status !== "operating") continue;

            const conf = Number(r.confidence ?? 0);
            if (!Number.isFinite(conf) || conf < 0.90) continue;

            const bx = r.bbox;
            if (!bx) continue;
            const lon = (Number(bx.xmin) + Number(bx.xmax)) / 2;
            const lat = (Number(bx.ymin) + Number(bx.ymax)) / 2;
            if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
            if (lat < south || lat > north || lon < west || lon > east) continue;

            const addr = Array.isArray(r.addresses) ? r.addresses[0] : null;
            const country = cleanStr(addr?.country);
            if (country && country !== "GB") continue;

            const name = cleanStr(r.names?.primary);
            if (!name || seenIds.has(r.id)) continue;
            seenIds.add(r.id);

            const website = Array.isArray(r.websites) ? cleanUrl(r.websites[0]) : null;
            const phone = Array.isArray(r.phones) ? cleanStr(r.phones[0]) : null;
            const brand = cleanStr(r.brand?.names?.primary);
            const sources = Array.isArray(r.sources)
              ? [...new Set(r.sources.map((s) => cleanStr(s?.dataset)).filter(Boolean))]
              : [];

            results.push({
              id: r.id,
              name,
              lat: Math.round(lat * 100_000) / 100_000,
              lon: Math.round(lon * 100_000) / 100_000,
              selection,
              category: cat,
              confidence: Math.round(conf * 1000) / 1000,
              phone,
              website,
              street: cleanStr(addr?.freeform),
              city: cleanStr(addr?.locality),
              postcode: cleanStr(addr?.postcode),
              brand,
              sources,
            });
          }
          if (groupsScanned % 25 === 0) {
            log(`    scanned ${groupsScanned} GB row groups -> ${results.length} matching places`);
          }
        }
        if (MAX_GROUPS > 0 && groupsScanned >= MAX_GROUPS) break;
      }
      rowStart += numRows;
    }
    if (MAX_GROUPS > 0 && groupsScanned >= MAX_GROUPS) break;
  }

  if (DRY_RUN) {
    log(`\n[dry-run] ${groupsScanned} GB row groups would be read.\n`);
    return;
  }

  await mkdir(OVERTURE_DIR, { recursive: true });
  await writeFile(
    OUT_FILE,
    JSON.stringify({
      version: 1,
      release,
      fetchedAt: isoNow(),
      licence: "CC-BY 4.0",
      count: results.length,
      items: results,
    }),
  );
  log(`\nDone. ${results.length.toLocaleString("en-GB")} Overture places written to data/overture/places.json\n`);
}

main().catch((err) => {
  console.error(`\nrefresh:overture failed: ${err instanceof Error ? err.message : err}\n`);
  process.exitCode = 1;
});
