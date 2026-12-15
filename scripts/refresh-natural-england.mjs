#!/usr/bin/env node
/**
 * Pull Natural England Country Parks & Planning Data Local Nature Reserves
 * (England), both published under the Open Government Licence v3.0.
 *
 * Writes:
 *   data/natural-england/parks.json
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ROOT, USER_AGENT, isoNow } from "./lib/content.mjs";

const NE_DIR = join(ROOT, "data", "natural-england");
const OUT_FILE = join(NE_DIR, "parks.json");
const log = (...args) => console.log(...args);

function bboxCentre(geometry) {
  if (!geometry) return null;
  if (geometry.type === "Point" && Array.isArray(geometry.coordinates)) {
    return [geometry.coordinates[1], geometry.coordinates[0]];
  }
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  const walk = (c) => {
    if (!Array.isArray(c)) return;
    if (typeof c[0] === "number" && typeof c[1] === "number") {
      minLon = Math.min(minLon, c[0]);
      maxLon = Math.max(maxLon, c[0]);
      minLat = Math.min(minLat, c[1]);
      maxLat = Math.max(maxLat, c[1]);
      return;
    }
    for (const child of c) walk(child);
  };
  walk(geometry.coordinates);
  if (!Number.isFinite(minLat)) return null;
  return [(minLat + maxLat) / 2, (minLon + maxLon) / 2];
}

function parseWktPoint(wkt) {
  const m = /POINT\s*\(\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\)/i.exec(String(wkt ?? ""));
  if (!m) return null;
  return [Number(m[2]), Number(m[1])]; // [lat, lon]
}

async function fetchCountryParks() {
  const items = [];
  let offset = 0;
  const pageSize = 500;
  while (true) {
    const url =
      "https://services.arcgis.com/JJzESW51TqeY9uat/arcgis/rest/services/" +
      `Country_Parks_England/FeatureServer/0/query?where=1%3D1&outFields=*&outSR=4326&f=geojson&resultOffset=${offset}&resultRecordCount=${pageSize}`;
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`ArcGIS Country Parks ${res.status}`);
    const data = await res.json();
    const features = Array.isArray(data.features) ? data.features : [];
    for (const f of features) {
      const p = f.properties ?? {};
      const pt = bboxCentre(f.geometry);
      const name = String(p.NAME ?? p.name ?? p.SITE_NAME ?? "").trim();
      if (!pt || !name) continue;
      const ref = String(p.REF_CODE ?? p.OBJECTID ?? p.FID ?? items.length + 1);
      const areaRaw = p.AREA_HA ?? p.HECTARES ?? (p.Shape__Area ? Number(p.Shape__Area) / 10_000 : null);
      const areaHa = areaRaw != null && Number.isFinite(Number(areaRaw)) ? Math.round(Number(areaRaw) * 10) / 10 : null;
      items.push({
        kind: "cp",
        ref,
        name,
        lat: pt[0],
        lon: pt[1],
        designation: "Country Park (Natural England)",
        areaHa,
        website: p.WEBSITE && /^https?:\/\//i.test(String(p.WEBSITE)) ? String(p.WEBSITE) : null,
        sourceUrl: "https://naturalengland-defra.opendata.arcgis.com/datasets/country-parks-england",
      });
    }
    if (features.length < pageSize && !data.exceededTransferLimit) break;
    offset += features.length;
    if (!features.length) break;
  }
  return items;
}

async function fetchLocalNatureReserves() {
  const items = [];
  let offset = 0;
  const limit = 500;
  while (true) {
    const url = `https://planning.data.gov.uk/entity.json?dataset=local-nature-reserve&limit=${limit}&offset=${offset}`;
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`Planning Data LNR ${res.status}`);
    const data = await res.json();
    const entities = Array.isArray(data.entities) ? data.entities : [];
    for (const e of entities) {
      const pt = parseWktPoint(e.point);
      const name = String(e.name ?? "").trim();
      if (!pt || !name) continue;
      items.push({
        kind: "lnr",
        ref: String(e.entity),
        entity: String(e.entity),
        name,
        lat: pt[0],
        lon: pt[1],
        designation: "Local Nature Reserve (Natural England)",
        areaHa: null,
        website: e["documentation-url"] && /^https?:\/\//i.test(String(e["documentation-url"])) ? String(e["documentation-url"]) : null,
        sourceUrl: `https://www.planning.data.gov.uk/entity/${encodeURIComponent(String(e.entity))}`,
      });
    }
    if (entities.length < limit) break;
    offset += entities.length;
  }
  return items;
}

async function main() {
  await mkdir(NE_DIR, { recursive: true });
  log("\nFetching Natural England open datasets (OGL v3.0)…");

  const [cp, lnr] = await Promise.all([
    fetchCountryParks().catch((err) => {
      log(`  ! Country Parks failed: ${err.message}`);
      return [];
    }),
    fetchLocalNatureReserves().catch((err) => {
      log(`  ! Local Nature Reserves failed: ${err.message}`);
      return [];
    }),
  ]);

  const items = [...cp, ...lnr];
  if (!items.length) throw new Error("No Natural England features returned");

  await writeFile(
    OUT_FILE,
    JSON.stringify({
      version: 1,
      fetchedAt: isoNow(),
      licence: "Open Government Licence v3.0",
      counts: { countryParks: cp.length, localNatureReserves: lnr.length },
      items,
    }),
  );
  log(`  Country Parks: ${cp.length}, Local Nature Reserves: ${lnr.length}`);
  log(`  Wrote ${items.length} places to data/natural-england/parks.json\n`);
}

main().catch((err) => {
  console.error(`\nrefresh:ne failed: ${err instanceof Error ? err.message : err}\n`);
  process.exitCode = 1;
});
