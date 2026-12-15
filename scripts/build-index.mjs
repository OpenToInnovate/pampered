#!/usr/bin/env node
/**
 * Merge OpenStreetMap, UK FSA FHRS, Natural England, Overture Maps, and curated
 * files into one normalised list.
 *
 *   npm run refresh:all    first, to pull external open datasets
 *   npm run build:index    this, to merge
 *   npm run sync           optional, to push into D1
 *
 * Precedence: curated / manual > osm > natural-england > overture.
 * Suppressions and enrichments are logged, never silent.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  OSM_CACHE_DIR,
  ROOT,
  isoNow,
  loadCuratedPlaces,
  loadRegions,
  loadSelections,
  loadVets,
  slugify,
} from "./lib/content.mjs";
import { vetProviderOf, vetRating } from "./lib/vet-match.mjs";

const log = (...args) => console.log(...args);

/** Metres. Closer than this with a similar name, and two rows are one place. */
const DUPLICATE_RADIUS_M = 60;
/** Parks/reserves span larger areas than pubs; 200 m catches OSM vs NE centroids cleanly. */
const PARK_DUPLICATE_RADIUS_M = 200;

function distMetres(lat1, lon1, lat2, lon2) {
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dphi = p2 - p1;
  const dl = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dphi / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** "The Dog & Duck" and "dog and duck" are the same name. */
function nameTokens(name) {
  return new Set(
    String(name ?? "")
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(/[^a-z0-9 ]/g, " ")
      .split(/\s+/)
      .filter((t) => t && t !== "the" && t !== "a"),
  );
}

function namesSimilar(a, b) {
  const ta = nameTokens(a);
  const tb = nameTokens(b);
  if (!ta.size || !tb.size) return false;
  let overlap = 0;
  for (const t of ta) if (tb.has(t)) overlap++;
  return overlap / (ta.size + tb.size - overlap) >= 0.5;
}

/** Node has lat/lon; ways and relations arrive with a centre from `out center`. */
function elementPoint(el) {
  if (typeof el.lat === "number" && typeof el.lon === "number") return [el.lat, el.lon];
  if (el.center && typeof el.center.lat === "number") return [el.center.lat, el.center.lon];
  return null;
}

function pick(...values) {
  for (const v of values) if (v !== undefined && v !== null && v !== "") return v;
  return null;
}

const KNOWN_DOG = new Set([
  "yes",
  "designated",
  "permitted",
  "inside",
  "outside",
  "leashed",
  "off_leash",
  "unleashed",
  "no",
]);

function dogPolicyOf(tags) {
  const raw = tags.dog;
  if (raw == null) return "unknown";
  if (raw === "unleashed") return "off_leash";
  return KNOWN_DOG.has(raw) ? raw : "unknown";
}

/** Which selections an element's tags satisfy, in selections.yaml order. */
function selectionsFor(tags, selections) {
  const matched = [];
  for (const sel of selections) {
    const spec = sel.osm;
    if (!spec) continue;
    const branches = spec.any ?? (spec.tags ? [{ tags: spec.tags, exclude: spec.exclude }] : []);
    const hit = branches.some((branch) => {
      const okTags = Object.entries(branch.tags ?? {}).every(([key, values]) => {
        const actual = tags[key];
        const list = Array.isArray(values) ? values : [values];
        return actual != null && list.includes(actual);
      });
      if (!okTags) return false;
      if (!branch.exclude) return true;
      return Object.entries(branch.exclude).every(([key, values]) => {
        const actual = tags[key];
        const list = Array.isArray(values) ? values : [values];
        return actual == null || !list.includes(actual);
      });
    });
    if (hit) matched.push(sel.id);
  }
  return matched;
}

function lastCheckedOn(tags, todayIso) {
  const dates = [tags.check_date, tags["survey:date"]]
    .flatMap((v) => String(v ?? "").split(";"))
    .map((v) => v.trim())
    .filter((v) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
      return v >= "2000-01-01" && v <= todayIso && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
    });
  return dates.sort().at(-1) ?? null;
}

function photoUrl(tags) {
  const direct = tags.image;
  if (direct && /^https?:\/\//i.test(direct)) return direct;
  const commons = tags.wikimedia_commons;
  if (commons && /^file:/i.test(commons)) {
    const file = commons.slice(5).trim().replace(/ /g, "_");
    if (file) return `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}?width=800`;
  }
  return null;
}

function firstNumericFhrs(raw) {
  if (!raw) return null;
  for (const part of String(raw).split(";")) {
    const clean = part.trim();
    if (/^\d+$/.test(clean)) return clean;
  }
  return null;
}

function osmRow(el, selectionId, selections, osmTimestamp) {
  const tags = el.tags ?? {};
  const point = elementPoint(el);
  if (!point) return { skip: `no coordinates (${el.type}/${el.id})` };

  const name = pick(tags.name, tags.operator, tags.brand);
  const isArea = el.type !== "node";
  const fetchedSelection = selections.find((s) => s.id === selectionId);

  // Unnamed footpaths tagged dog=off_leash/leashed turn the list into hundreds
  // of identical "Dog parks" lines with no usable name. Skip unnamed highways.
  if (!name && tags.highway && !fetchedSelection?.allowUnnamed) {
    return { skip: `unnamed highway (${el.type}/${el.id})` };
  }
  if (!name && !isArea && !fetchedSelection?.allowUnnamed) {
    return { skip: `no name (${el.type}/${el.id})` };
  }

  const ids = selectionsFor(tags, selections);
  if (!ids.length) return { skip: `matched no selection on re-evaluation (${el.type}/${el.id})` };

  const street =
    [tags["addr:housenumber"], tags["addr:street"]].filter(Boolean).join(" ") ||
    tags["addr:housename"] ||
    null;
  const city = pick(tags["addr:city"], tags["addr:town"], tags["addr:suburb"], tags["addr:village"]);

  let policy = dogPolicyOf(tags);
  if (policy === "unknown") {
    if (ids.includes("dog-parks")) {
      const offLead =
        tags.dog === "unleashed" || tags.off_leash === "yes" || tags.off_leash === "true";
      policy = offLead ? "off_leash" : "designated";
    } else if (ids.includes("water-bowls")) policy = "yes";
    else if (ids.includes("dog-bins")) policy = "yes";
    else if (ids.includes("vet")) policy = "yes";
    else if (ids.includes("dog-hotels")) policy = "yes";
    else if (ids.includes("groomers")) policy = "yes";
    else if (ids.includes("pet-shops")) policy = "permitted";
  }

  if (policy === "unknown") return { skip: `no dog tag (${el.type}/${el.id})` };

  return {
    row: {
      id: `osm:${el.type}/${el.id}`,
      source: "osm",
      verified: false,
      name: name ?? null,
      selections: ids,
      primary: ids[0] ?? null,
      lat: point[0],
      lon: point[1],
      street,
      city,
      region: null,
      postcode: tags["addr:postcode"] ?? null,
      phone: pick(tags["contact:phone"], tags.phone),
      website: pick(tags["contact:website"], tags.website),
      instagram: pick(tags["contact:instagram"], tags.instagram),
      image: photoUrl(tags),
      description: pick(tags.description, tags["dog:description"]),
      email: tags["contact:email"] ?? tags.email ?? null,
      facebook: tags["contact:facebook"] ?? tags.facebook ?? null,
      wikipedia: tags.wikipedia ?? null,
      wikidata: tags.wikidata ?? null,
      mapillary: tags.mapillary ?? null,
      panoramax: tags.panoramax ?? null,
      toilets: tags.toilets ?? null,
      operator: tags.operator ?? null,
      brand: tags.brand ?? null,
      opening_hours: tags.opening_hours ?? null,
      dog_policy: policy,
      outdoor_seating: tags.outdoor_seating ?? null,
      indoor_seating: tags.indoor_seating ?? null,
      wheelchair: tags.wheelchair ?? null,
      internet_access: tags.internet_access ?? null,
      takeaway: tags.takeaway ?? null,
      diet_vegan: tags["diet:vegan"] ?? null,
      diet_vegetarian: tags["diet:vegetarian"] ?? null,
      dog_water: pick(tags["dog:water"], tags["drinking_water:dog"]),
      dog_treats: tags["dog:treats"] ?? null,
      dog_menu: tags["dog:menu"] ?? null,
      fenced: pick(tags.fenced, tags.barrier === "fence" ? "yes" : null),
      lit: tags.lit ?? null,
      surface: tags.surface ?? null,
      fee: tags.fee ?? null,
      emergency: tags.emergency ?? null,
      fhrs_id: firstNumericFhrs(tags["fhrs:id"]),
      fhrs_rating: null,
      fhrs_date: null,
      overture_id: null,
      ne_entity: null,
      source_url: null,
      area_ha: null,
      designation: null,
      extra_sources: [],
      cuisine: tags.cuisine ?? null,
      booking_url: null,
      booking_label: null,
      notes: null,
      provenance: `osm:${el.type}/${el.id} @ ${osmTimestamp ?? el.timestamp ?? "unknown"}`,
      osm_updated: el.timestamp ?? null,
      checked_on: lastCheckedOn(tags, isoNow().slice(0, 10)),
      created_at: "",
      updated_at: isoNow(),
    },
  };
}

function curatedRow(place, knownSelectionIds, knownRegionIds) {
  const problems = [];
  const id = /^[a-z0-9][a-z0-9-]*$/.test(place.id ?? "") ? place.id : slugify(place.name ?? "place");
  if (place.source !== "curated" && place.source !== "manual") {
    problems.push(`source must be "curated" or "manual", got ${JSON.stringify(place.source)}`);
  }
  if (place.source === "manual" && place.verified) {
    problems.push("a manual row may not claim verified");
  }
  for (const sel of place.selections ?? []) {
    if (!knownSelectionIds.has(sel)) problems.push(`unknown selection ${JSON.stringify(sel)}`);
  }
  if (place.region && !knownRegionIds.has(place.region)) {
    problems.push(`unknown region ${JSON.stringify(place.region)}`);
  }
  if (typeof place.lat !== "number" || typeof place.lon !== "number") {
    problems.push("lat and lon must both be numbers");
  }
  if (place.checked_on != null && !/^\d{4}-\d{2}-\d{2}$/.test(String(place.checked_on))) {
    problems.push(`checked_on must be YYYY-MM-DD, got ${JSON.stringify(place.checked_on)}`);
  }
  if (!place.name || typeof place.name !== "string") problems.push("name is required");
  if (problems.length) return { problems: { id, file: place.__file, problems } };

  return {
    row: {
      id,
      source: place.source,
      verified: place.source === "curated" && place.verified === true,
      name: place.name,
      selections: [...(place.selections ?? [])],
      primary: (place.selections ?? [])[0] ?? null,
      lat: place.lat,
      lon: place.lon,
      street: place.street ?? null,
      city: place.city ?? null,
      region: place.region ?? null,
      postcode: place.postcode ?? null,
      phone: place.phone ?? null,
      website: place.website ?? null,
      instagram: place.instagram ?? null,
      image: place.image ?? null,
      description: place.description ?? null,
      email: place.email ?? null,
      facebook: place.facebook ?? null,
      wikipedia: place.wikipedia ?? null,
      wikidata: place.wikidata ?? null,
      mapillary: place.mapillary ?? null,
      panoramax: place.panoramax ?? null,
      toilets: place.toilets ?? null,
      operator: place.operator ?? null,
      brand: place.brand ?? null,
      opening_hours: place.opening_hours ?? null,
      dog_policy: place.dog_policy ?? "unknown",
      outdoor_seating: place.outdoor_seating ?? null,
      wheelchair: place.wheelchair ?? null,
      cuisine: place.cuisine ?? null,
      booking_url: place.booking?.url ?? null,
      booking_label: place.booking?.label ?? null,
      notes: place.notes ?? null,
      extra_sources: [],
      provenance: `${place.__file} @ ${isoNow()}`,
      osm_updated: null,
      checked_on: place.checked_on ?? null,
      created_at: "",
      updated_at: isoNow(),
    },
  };
}

async function readJsonSafe(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return null;
  }
}

/** Simple spatial grid index for fast 60m–200m duplicate checks over thousands of rows. */
function makeGrid(cellDeg = 0.01) {
  const cells = new Map();
  const keyOf = (lat, lon) => `${Math.floor(lat / cellDeg)},${Math.floor(lon / cellDeg)}`;
  return {
    add(row) {
      const k = keyOf(row.lat, row.lon);
      let list = cells.get(k);
      if (!list) {
        list = [];
        cells.set(k, list);
      }
      list.push(row);
    },
    nearby(lat, lon) {
      const glat = Math.floor(lat / cellDeg);
      const glon = Math.floor(lon / cellDeg);
      const out = [];
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const list = cells.get(`${glat + dy},${glon + dx}`);
          if (list) out.push(...list);
        }
      }
      return out;
    },
  };
}

async function main() {
  const { area, selections } = await loadSelections();
  const { regions } = await loadRegions();
  const knownSelectionIds = new Set(selections.map((s) => s.id));
  const knownRegionIds = new Set(regions.map((r) => r.id));

  const builtAt = isoNow();
  const stats = {
    osmElements: 0,
    osmRows: 0,
    osmSkipped: {},
    fhrsEnriched: 0,
    neAdded: 0,
    neEnriched: 0,
    overtureAdded: 0,
    overtureEnriched: 0,
    curated: 0,
    manual: 0,
    curatedErrors: [],
    suppressed: [],
  };

  // ---- OSM ----
  const byIdentity = new Map();
  for (const sel of selections) {
    if (!sel.osm) continue;
    const file = await readJsonSafe(join(OSM_CACHE_DIR, `${sel.id}.json`));
    if (!file) {
      log(`  - ${sel.id}: no OSM cache (run npm run refresh first)`);
      continue;
    }
    for (const el of file.elements ?? []) {
      stats.osmElements++;
      const outcome = osmRow(el, sel.id, selections, file.osmTimestamp);
      if (outcome.skip) {
        const key = outcome.skip.replace(/ \([^)]*\)$/, "");
        stats.osmSkipped[key] = (stats.osmSkipped[key] ?? 0) + 1;
        continue;
      }
      const existing = byIdentity.get(outcome.row.id);
      if (existing) {
        existing.selections = [...new Set([...existing.selections, ...outcome.row.selections])];
        existing.primary = existing.selections[0] ?? null;
      } else {
        byIdentity.set(outcome.row.id, outcome.row);
        stats.osmRows++;
      }
    }
  }

  // ---- FHRS enrichment ----
  const fhrs = await readJsonSafe(join(ROOT, "data", "fhrs", "establishments.json"));
  if (fhrs?.items) {
    for (const row of byIdentity.values()) {
      if (!row.fhrs_id) continue;
      const hit = fhrs.items[row.fhrs_id];
      if (!hit) continue;
      row.fhrs_rating = hit.ratingValue ?? null;
      row.fhrs_date = hit.ratingDate ?? null;
      if (!row.postcode && hit.postCode) row.postcode = hit.postCode;
      if (!row.street && hit.addressLine1) row.street = hit.addressLine1;
      if (!row.extra_sources.includes("fhrs")) row.extra_sources.push("fhrs");
      stats.fhrsEnriched++;
    }
  }

  // Build spatial grid of OSM rows for fast Natural England + Overture deduping
  const grid = makeGrid(0.01);
  for (const row of byIdentity.values()) grid.add(row);

  // ---- Natural England (Country Parks & Local Nature Reserves) ----
  const ne = await readJsonSafe(join(ROOT, "data", "natural-england", "parks.json"));
  if (ne?.items) {
    for (const item of ne.items) {
      const candidates = grid.nearby(item.lat, item.lon);
      const match = candidates.find(
        (c) =>
          c.name &&
          distMetres(item.lat, item.lon, c.lat, c.lon) <= PARK_DUPLICATE_RADIUS_M &&
          namesSimilar(item.name, c.name),
      );
      if (match) {
        if (!match.selections.includes("walks-parks")) match.selections.push("walks-parks");
        match.designation ??= item.designation;
        match.area_ha ??= item.areaHa ?? null;
        match.ne_entity ??= item.entity ?? null;
        match.source_url ??= item.sourceUrl ?? null;
        if (!match.website && item.website) match.website = item.website;
        if (!match.extra_sources.includes("natural-england")) {
          match.extra_sources.push("natural-england");
        }
        stats.neEnriched++;
        continue;
      }

      const id = `ne:${item.kind}/${item.ref}`;
      if (byIdentity.has(id)) continue;
      const row = {
        id,
        source: "natural-england",
        verified: false,
        name: item.name,
        selections: ["walks-parks"],
        primary: "walks-parks",
        lat: item.lat,
        lon: item.lon,
        street: null,
        city: null,
        region: null,
        postcode: null,
        phone: null,
        website: item.website ?? null,
        instagram: null,
        image: null,
        description: null,
        email: null,
        facebook: null,
        wikipedia: null,
        wikidata: null,
        mapillary: null,
        panoramax: null,
        toilets: null,
        operator: "Natural England",
        brand: null,
        opening_hours: null,
        dog_policy: "unknown",
        designation: item.designation ?? null,
        area_ha: item.areaHa ?? null,
        ne_entity: item.entity ?? null,
        source_url: item.sourceUrl ?? null,
        extra_sources: [],
        notes: `${item.designation ?? "Designated green space"} — check local signs for dog lead and livestock rules.`,
        provenance: `natural-england:${item.kind}/${item.ref} @ ${ne.fetchedAt ?? builtAt}`,
        osm_updated: null,
        checked_on: null,
        created_at: "",
        updated_at: builtAt,
      };
      byIdentity.set(id, row);
      grid.add(row);
      stats.neAdded++;
    }
  }

  // ---- Overture Maps Places ----
  const overture = await readJsonSafe(join(ROOT, "data", "overture", "places.json"));
  if (overture?.items) {
    for (const item of overture.items) {
      if ((item.confidence ?? 0) < 0.90) continue;
      const targetSelection = item.selection === "dog-parks" ? "walks-parks" : item.selection;
      if (!knownSelectionIds.has(targetSelection)) continue;
      const candidates = grid.nearby(item.lat, item.lon);
      const match = candidates.find(
        (c) =>
          c.name &&
          distMetres(item.lat, item.lon, c.lat, c.lon) <= DUPLICATE_RADIUS_M &&
          namesSimilar(item.name, c.name),
      );
      if (match) {
        if (!match.selections.includes(targetSelection)) match.selections.push(targetSelection);
        match.overture_id ??= item.id;
        if (!match.phone && item.phone) match.phone = item.phone;
        if (!match.website && item.website) match.website = item.website;
        if (!match.postcode && item.postcode) match.postcode = item.postcode;
        if (!match.street && item.street) match.street = item.street;
        if (!match.city && item.city) match.city = item.city;
        if (!match.brand && item.brand) match.brand = item.brand;
        if (!match.extra_sources.includes("overture")) match.extra_sources.push("overture");
        stats.overtureEnriched++;
        continue;
      }

      const id = `ov:${item.id}`;
      const row = {
        id,
        source: "overture",
        verified: false,
        name: item.name,
        selections: [targetSelection],
        primary: targetSelection,
        lat: item.lat,
        lon: item.lon,
        street: item.street ?? null,
        city: item.city ?? null,
        region: null,
        postcode: item.postcode ?? null,
        phone: item.phone ?? null,
        website: item.website ?? null,
        instagram: null,
        image: null,
        description: null,
        email: null,
        facebook: null,
        wikipedia: null,
        wikidata: null,
        mapillary: null,
        panoramax: null,
        toilets: null,
        operator: null,
        brand: item.brand ?? null,
        opening_hours: null,
        dog_policy: targetSelection === "pet-shops" ? "permitted" : "yes",
        overture_id: null,
        extra_sources: [],
        notes: null,
        provenance: `overture:${overture.release ?? "latest"}`,
        osm_updated: null,
        checked_on: null,
        created_at: "",
        updated_at: builtAt,
      };
      byIdentity.set(id, row);
      grid.add(row);
      stats.overtureAdded++;
    }
  }

  // ---- Curated ----
  const curated = await loadCuratedPlaces();
  for (const place of curated) {
    const outcome = curatedRow(place, knownSelectionIds, knownRegionIds);
    if (outcome.problems) {
      stats.curatedErrors.push(outcome.problems);
      continue;
    }
    const row = outcome.row;
    stats[row.source]++;

    for (const [id, existing] of byIdentity) {
      if (existing.source === "curated" || existing.source === "manual") continue;
      if (distMetres(row.lat, row.lon, existing.lat, existing.lon) > DUPLICATE_RADIUS_M) continue;
      if (!row.name || !existing.name || !namesSimilar(row.name, existing.name)) continue;
      byIdentity.delete(id);
      stats.suppressed.push({ curated: row.id, suppressed: id, name: existing.name });
      if (existing.source === "osm") stats.osmRows--;
    }
    byIdentity.set(row.id, row);
  }

  const places = [...byIdentity.values()];
  const { vets } = await loadVets();
  const byId = new Map(vets.map((v) => [v.id, v]));
  for (const row of places) {
    row.brand ??= null;
    row.vet_provider = vetProviderOf(row, vets);
    row.rating = row.selections.includes("vet") ? vetRating(row) : null;
    row.rating_basis = row.rating == null ? null : "details";
    const override = row.vet_provider ? byId.get(row.vet_provider)?.rating : null;
    if (row.rating != null && Number.isInteger(override) && override >= 1 && override <= 5) {
      row.rating = override;
      row.rating_basis = "pampered";
    }
  }

  await mkdir(join(ROOT, "data"), { recursive: true });
  await writeFile(
    join(ROOT, "data", "index.json"),
    JSON.stringify({ builtAt, area, stats, places }),
  );

  log(`\nBuilt data/index.json at ${builtAt}`);
  log(`  OSM: ${stats.osmElements.toLocaleString("en-GB")} elements -> ${stats.osmRows.toLocaleString("en-GB")} rows`);
  for (const [reason, n] of Object.entries(stats.osmSkipped)) log(`    skipped: ${reason} (${n})`);
  if (stats.fhrsEnriched) log(`  FHRS: enriched ${stats.fhrsEnriched.toLocaleString("en-GB")} venues`);
  if (stats.neAdded || stats.neEnriched) {
    log(`  Natural England: +${stats.neAdded} new, ${stats.neEnriched} matched to OSM`);
  }
  if (stats.overtureAdded || stats.overtureEnriched) {
    log(`  Overture Maps: +${stats.overtureAdded} new, ${stats.overtureEnriched} matched to OSM`);
  }
  log(`  curated: ${stats.curated}, manual: ${stats.manual}`);
  if (stats.curatedErrors.length) {
    log(`  ERRORS in content/places/:`);
    for (const err of stats.curatedErrors) {
      log(`    ${err.file} / ${err.id}: ${err.problems.join("; ")}`);
    }
  }
  if (stats.suppressed.length) {
    log(`  suppressed duplicates: ${stats.suppressed.length}`);
  }
  log(`\nTotal: ${places.length.toLocaleString("en-GB")} places. Next: npm run build:data\n`);

  if (stats.curatedErrors.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`\nbuild:index failed: ${error instanceof Error ? error.message : error}\n`);
  process.exitCode = 1;
});
