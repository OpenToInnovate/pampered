#!/usr/bin/env node
/**
 * Pull UK public open-data green spaces (Open Government Licence v3.0):
 *   - Natural England: Country Parks, National Nature Reserves, Local Nature Reserves
 *   - NatureScot: Country Parks, Regional Parks, National Nature Reserves, Local Nature Reserves
 *   - Natural Resources Wales (Lle/DataMapWales): National & Local Nature Reserves
 *
 * Writes:
 *   data/uk-parks/parks.json
 *   data/natural-england/parks.json (same English subset for backward compatibility)
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ROOT, USER_AGENT, isoNow } from "./lib/content.mjs";

const UK_DIR = join(ROOT, "data", "uk-parks");
const NE_DIR = join(ROOT, "data", "natural-england");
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
  return [Number(m[2]), Number(m[1])];
}

function titleCaseIfCaps(raw) {
  const s = String(raw ?? "").trim().replace(/\s+/g, " ");
  if (!s) return "";
  if (s === s.toUpperCase() && /[A-Z]/.test(s)) {
    const small = new Set(["of", "the", "and", "in", "on", "at", "by", "to", "y", "yr"]);
    return s
      .toLowerCase()
      .split(" ")
      .map((w, i) => (i > 0 && small.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
      .join(" ");
  }
  return s;
}

function cleanUrl(v) {
  const s = String(v ?? "").trim();
  return /^https?:\/\//i.test(s) ? s : null;
}

async function fetchArcGisPaged(baseUrl, mapper, dedupeByRef = false) {
  const items = [];
  const byRef = new Map();
  let offset = 0;
  const pageSize = 500;
  while (true) {
    const sep = baseUrl.includes("?") ? "&" : "?";
    const url = `${baseUrl}${sep}where=1%3D1&outFields=*&outSR=4326&f=geojson&resultOffset=${offset}&resultRecordCount=${pageSize}`;
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`ArcGIS ${res.status} at ${baseUrl}`);
    const data = await res.json();
    const features = Array.isArray(data.features) ? data.features : [];
    for (const f of features) {
      const mapped = mapper(f, items.length + 1);
      if (!mapped) continue;
      if (dedupeByRef) {
        if (!byRef.has(mapped.id)) byRef.set(mapped.id, mapped);
      } else {
        items.push(mapped);
      }
    }
    if (features.length < pageSize && !data.exceededTransferLimit) break;
    offset += features.length;
    if (!features.length) break;
  }
  return dedupeByRef ? [...byRef.values()] : items;
}

async function fetchNaturalEnglandCountryParks() {
  return fetchArcGisPaged(
    "https://services.arcgis.com/JJzESW51TqeY9uat/arcgis/rest/services/Country_Parks_England/FeatureServer/0/query",
    (f, idx) => {
      const p = f.properties ?? {};
      const pt = bboxCentre(f.geometry);
      const name = titleCaseIfCaps(p.NAME ?? p.name ?? p.SITE_NAME ?? "");
      if (!pt || !name) return null;
      const ref = String(p.REF_CODE ?? p.OBJECTID ?? p.FID ?? idx);
      const areaRaw = p.AREA_HA ?? p.HECTARES ?? (p.Shape__Area ? Number(p.Shape__Area) / 10_000 : null);
      const areaHa = areaRaw != null && Number.isFinite(Number(areaRaw)) ? Math.round(Number(areaRaw) * 10) / 10 : null;
      return {
        id: `ne:cp/${ref}`,
        source: "natural-england",
        operator: "Natural England",
        kind: "cp",
        ref,
        name,
        lat: pt[0],
        lon: pt[1],
        designation: "Country Park (Natural England)",
        areaHa,
        website: cleanUrl(p.WEBSITE),
        sourceUrl: "https://naturalengland-defra.opendata.arcgis.com/datasets/country-parks-england",
      };
    },
    true,
  );
}

async function fetchNaturalEnglandNNRs() {
  return fetchArcGisPaged(
    "https://services.arcgis.com/JJzESW51TqeY9uat/arcgis/rest/services/National_Nature_Reserves_England/FeatureServer/0/query",
    (f, idx) => {
      const p = f.properties ?? {};
      const pt = bboxCentre(f.geometry);
      let name = String(p.LABEL ?? "").replace(/\s*\(NNR\)\s*$/i, "").trim();
      if (!name) name = titleCaseIfCaps(p.NAME ?? "");
      if (!pt || !name) return null;
      const ref = String(p.REF_CODE ?? p.OBJECTID ?? idx);
      const areaRaw = p.MEASURE ?? (p.Shape__Area ? Number(p.Shape__Area) / 10_000 : null);
      const areaHa = areaRaw != null && Number.isFinite(Number(areaRaw)) ? Math.round(Number(areaRaw) * 10) / 10 : null;
      return {
        id: `ne:nnr/${ref}`,
        source: "natural-england",
        operator: "Natural England",
        kind: "nnr",
        ref,
        name,
        lat: pt[0],
        lon: pt[1],
        designation: "National Nature Reserve (Natural England)",
        areaHa,
        website: cleanUrl(p.HYPERLINK),
        sourceUrl: "https://naturalengland-defra.opendata.arcgis.com/datasets/national-nature-reserves-england",
      };
    },
    true,
  );
}

async function fetchNaturalEnglandLNRs() {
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
      const name = titleCaseIfCaps(e.name ?? "");
      if (!pt || !name) continue;
      items.push({
        id: `ne:lnr/${e.entity}`,
        source: "natural-england",
        operator: "Natural England",
        kind: "lnr",
        ref: String(e.entity),
        entity: String(e.entity),
        name,
        lat: pt[0],
        lon: pt[1],
        designation: "Local Nature Reserve (Natural England)",
        areaHa: null,
        website: cleanUrl(e["documentation-url"]),
        sourceUrl: `https://www.planning.data.gov.uk/entity/${encodeURIComponent(String(e.entity))}`,
      });
    }
    if (entities.length < limit) break;
    offset += entities.length;
  }
  return items;
}

function natureScotMapper(kind, designation, suffixIfPlain) {
  return (f, idx) => {
    const p = f.properties ?? {};
    if (p.STATUS && p.STATUS !== "Current") return null;
    const pt = bboxCentre(f.geometry);
    let name = titleCaseIfCaps(p.NAME ?? "");
    if (!pt || !name) return null;
    if (suffixIfPlain && !/(park|reserve|wood|forest|hills)/i.test(name)) {
      name = `${name} ${suffixIfPlain}`;
    }
    const ref = String(p.PA_CODE ?? p.OBJECTID ?? idx);
    const areaRaw = p.SITE_HA ?? p.FEATURE_HA;
    const areaHa = areaRaw != null && Number.isFinite(Number(areaRaw)) ? Math.round(Number(areaRaw) * 10) / 10 : null;
    return {
      id: `ns:${kind}/${ref}`,
      source: "naturescot",
      operator: "NatureScot",
      kind,
      ref,
      name,
      lat: pt[0],
      lon: pt[1],
      designation,
      areaHa,
      website: cleanUrl(p.LINK),
      sourceUrl: "https://opendata.nature.scot/",
    };
  };
}

async function fetchNrwWfs(typeName, kind, designation) {
  const url =
    `https://datamap.gov.wales/geoserver/ows?service=WFS&version=2.0.0&request=GetFeature` +
    `&typeNames=${encodeURIComponent(typeName)}&srsName=EPSG:4326&outputFormat=application/json`;
  const res = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok) throw new Error(`NRW WFS ${typeName} ${res.status}`);
  const data = await res.json();
  const byRef = new Map();
  for (const [idx, f] of (data.features ?? []).entries()) {
    const p = f.properties ?? {};
    const pt = bboxCentre(f.geometry);
    const rawName = p.NNR_Name ?? p.lnr_name ?? p.NAME ?? "";
    const name = titleCaseIfCaps(rawName);
    if (!pt || !name) continue;
    const ref = String(p.NNR_Code ?? p.isis_id ?? p.objectid ?? idx + 1).trim();
    const areaRaw = p.Area_ha ?? p.cart_area ?? null;
    const areaHa = areaRaw != null && Number.isFinite(Number(areaRaw)) ? Math.round(Number(areaRaw) * 10) / 10 : null;
    const id = `nrw:${kind}/${ref}`;
    if (!byRef.has(id)) {
      byRef.set(id, {
        id,
        source: "nrw",
        operator: p.authority ? `${p.authority} / NRW` : "Natural Resources Wales",
        kind,
        ref,
        name,
        lat: pt[0],
        lon: pt[1],
        designation,
        areaHa,
        website: cleanUrl(p.metadata),
        sourceUrl: "https://datamap.gov.wales/",
      });
    }
  }
  return [...byRef.values()];
}

async function safeFeed(label, fn) {
  try {
    const items = await fn();
    log(`  + ${label}: ${items.length}`);
    return items;
  } catch (err) {
    log(`  ! ${label} skipped: ${err instanceof Error ? err.message : err}`);
    return [];
  }
}

async function main() {
  await mkdir(UK_DIR, { recursive: true });
  await mkdir(NE_DIR, { recursive: true });
  log("\nFetching UK open park & reserve datasets (OGL v3.0)…");

  const [neCp, neLnr, neNnr, nsCp, nsRp, nsNnr, nsNr, nrwNnr, nrwLnr] = await Promise.all([
    safeFeed("Natural England Country Parks", fetchNaturalEnglandCountryParks),
    safeFeed("Natural England Local Nature Reserves", fetchNaturalEnglandLNRs),
    safeFeed("Natural England National Nature Reserves", fetchNaturalEnglandNNRs),
    safeFeed("NatureScot Country Parks", () =>
      fetchArcGisPaged(
        "https://services1.arcgis.com/LM9GyVFsughzHdbO/arcgis/rest/services/Country_Parks/FeatureServer/0/query",
        natureScotMapper("cp", "Country Park (Scotland)", "Country Park"),
        true,
      ),
    ),
    safeFeed("NatureScot Regional Parks", () =>
      fetchArcGisPaged(
        "https://services1.arcgis.com/LM9GyVFsughzHdbO/arcgis/rest/services/Regional_Parks/FeatureServer/0/query",
        natureScotMapper("rp", "Regional Park (Scotland)", "Regional Park"),
        true,
      ),
    ),
    safeFeed("NatureScot National Nature Reserves", () =>
      fetchArcGisPaged(
        "https://services1.arcgis.com/LM9GyVFsughzHdbO/arcgis/rest/services/National_Nature_Reserves/FeatureServer/0/query",
        natureScotMapper("nnr", "National Nature Reserve (NatureScot)"),
        true,
      ),
    ),
    safeFeed("NatureScot Nature Reserves", () =>
      fetchArcGisPaged(
        "https://services1.arcgis.com/LM9GyVFsughzHdbO/arcgis/rest/services/Nature_Reserves/FeatureServer/0/query",
        natureScotMapper("lnr", "Nature Reserve (NatureScot)"),
        true,
      ),
    ),
    safeFeed("NRW National Nature Reserves (Wales)", () =>
      fetchNrwWfs("inspire-nrw:NRW_NNR", "nnr", "National Nature Reserve (Wales)"),
    ),
    safeFeed("NRW Local Nature Reserves (Wales)", () =>
      fetchNrwWfs("inspire-nrw:NRW_LNR", "lnr", "Local Nature Reserve (Wales)"),
    ),
  ]);

  const neItems = [...neCp, ...neLnr, ...neNnr];
  const allItems = [...neItems, ...nsCp, ...nsRp, ...nsNnr, ...nsNr, ...nrwNnr, ...nrwLnr];
  if (!allItems.length) throw new Error("No UK open park features returned");

  const fetchedAt = isoNow();
  await writeFile(
    join(UK_DIR, "parks.json"),
    JSON.stringify({
      version: 1,
      fetchedAt,
      licence: "Open Government Licence v3.0",
      counts: {
        naturalEngland: neItems.length,
        natureScot: nsCp.length + nsRp.length + nsNnr.length + nsNr.length,
        nrwWales: nrwNnr.length + nrwLnr.length,
      },
      items: allItems,
    }),
  );

  // Keep data/natural-england/parks.json updated for backward compatibility
  await writeFile(
    join(NE_DIR, "parks.json"),
    JSON.stringify({
      version: 1,
      fetchedAt,
      licence: "Open Government Licence v3.0",
      counts: { countryParks: neCp.length, localNatureReserves: neLnr.length, nationalNatureReserves: neNnr.length },
      items: neItems,
    }),
  );

  log(`\nWrote ${allItems.length.toLocaleString("en-GB")} UK open parks/reserves to data/uk-parks/parks.json\n`);
}

main().catch((err) => {
  console.error(`\nrefresh:parks failed: ${err instanceof Error ? err.message : err}\n`);
  process.exitCode = 1;
});
