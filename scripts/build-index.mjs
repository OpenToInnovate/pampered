#!/usr/bin/env node
/**
 * Merge OpenStreetMap, UK FSA FHRS, UK Open Parks (Natural England, Forestry
 * England, NatureScot, NRW), Wikidata media, Overture Maps, and curated files
 * into one normalised list.
 *
 *   npm run refresh:all    first, to pull external open datasets
 *   npm run build:index    this, to merge
 *   npm run sync           optional, to push into D1
 *
 * Precedence: curated / manual > osm > uk-parks > overture.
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
import {
  distMetres,
  findDuplicateMatch,
  mergeEnrichment,
  namesSimilar,
} from "./lib/dedupe.mjs";
import { vetProviderOf, vetRating } from "./lib/vet-match.mjs";

const log = (...args) => console.log(...args);

const DUPLICATE_RADIUS_M = 120;
const CURATED_DUPLICATE_RADIUS_M = 90;
const PARK_DUPLICATE_RADIUS_M = 250;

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

function normaliseDogValue(raw) {
  if (raw == null) return "unknown";
  const v = String(raw).trim().toLowerCase();
  if (v === "unleashed") return "off_leash";
  return KNOWN_DOG.has(v) ? v : "unknown";
}

function dogPolicyOf(tags) {
  const direct = normaliseDogValue(tags.dog);
  if (direct !== "unknown") return direct;
  const plural = normaliseDogValue(tags.dogs);
  if (plural !== "unknown") return plural;
  if (tags["dog:inside"] === "yes") return "inside";
  if (tags["dog:outside"] === "yes") return "outside";
  if (tags.pets === "yes") return "permitted";
  return "unknown";
}

const CLOSED_PREFIXES = ["disused:", "abandoned:", "was:", "removed:", "demolished:"];
const CLOSED_SUFFIX_KEYS = ["amenity", "shop", "tourism", "leisure", "craft"];

function isClosedOsmElement(tags) {
  for (const prefix of CLOSED_PREFIXES) {
    for (const key of CLOSED_SUFFIX_KEYS) {
      if (tags[`${prefix}${key}`] != null) return true;
    }
  }
  if (tags.dog === "no" || tags.dogs === "no") return true;
  if (typeof tags.opening_hours === "string" && /^\s*closed\s*$/i.test(tags.opening_hours)) return true;
  return false;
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
  if (tags.panoramax) {
    return `https://api.panoramax.xyz/api/pictures/${encodeURIComponent(tags.panoramax)}/thumb.jpg`;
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
  if (isClosedOsmElement(tags)) return { skip: `closed or dog=no (${el.type}/${el.id})` };

  const name = pick(tags.name, tags.operator, tags.brand);
  const isArea = el.type !== "node";
  const fetchedSelection = selections.find((s) => s.id === selectionId);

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
    else if (ids.includes("walks-parks") && tags.designation) policy = "permitted";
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
      area_hint: null,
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
      dog_conditional: pick(tags["dog:conditional"], tags["dogs:conditional"]),
      outdoor_seating: tags.outdoor_seating ?? null,
      indoor_seating: tags.indoor_seating ?? null,
      wheelchair: tags.wheelchair ?? null,
      internet_access: tags.internet_access ?? null,
      takeaway: tags.takeaway ?? null,
      diet_vegan: tags["diet:vegan"] ?? null,
      diet_vegetarian: tags["diet:vegetarian"] ?? null,
      dog_water: pick(
        tags["dog:water"],
        tags["drinking_water:dog"],
        tags["dog:water_bowl"],
        tags.water_bowl,
        tags.dog_bowl,
        ids.includes("water-bowls") ? "yes" : null,
      ),
      dog_treats: pick(tags["dog:treats"], tags.dog_treats),
      dog_menu: pick(tags["dog:menu"], tags.dog_menu),
      fenced: pick(tags.fenced, tags.barrier === "fence" ? "yes" : null, tags.enclosure === "yes" ? "yes" : null),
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
      designation: tags.designation ?? null,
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
      area_hint: null,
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
      dog_conditional: place.dog_conditional ?? null,
      outdoor_seating: place.outdoor_seating ?? null,
      indoor_seating: place.indoor_seating ?? null,
      wheelchair: place.wheelchair ?? null,
      internet_access: place.internet_access ?? null,
      takeaway: place.takeaway ?? null,
      diet_vegan: place.diet_vegan ?? null,
      diet_vegetarian: place.diet_vegetarian ?? null,
      dog_water: place.dog_water ?? null,
      dog_treats: place.dog_treats ?? null,
      dog_menu: place.dog_menu ?? null,
      fenced: place.fenced ?? null,
      lit: place.lit ?? null,
      surface: place.surface ?? null,
      fee: place.fee ?? null,
      emergency: place.emergency ?? null,
      designation: place.designation ?? null,
      area_ha: place.area_ha ?? null,
      source_url: place.source_url ?? null,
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

/** Simple spatial grid index for fast duplicate & locality lookups. */
function makeGrid(cellDeg = 0.015) {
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
    fhrsFuzzyEnriched: 0,
    wikidataEnriched: 0,
    ukParksAdded: 0,
    ukParksEnriched: 0,
    overtureAdded: 0,
    overtureEnriched: 0,
    overtureClosedSkipped: 0,
    discoveredLondonAdded: 0,
    discoveredLondonEnriched: 0,
    discoveredGroomersAdded: 0,
    discoveredGroomersEnriched: 0,
    groomersReclassified: 0,
    areaHintsAdded: 0,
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

  // ---- FHRS enrichment (direct fhrs:id + Pass 2 geo/name match) ----
  const fhrs = await readJsonSafe(join(ROOT, "data", "fhrs", "establishments.json"));
  if (fhrs) {
    const items = fhrs.items ?? {};
    const byOsmId = fhrs.byOsmId ?? {};
    for (const row of byIdentity.values()) {
      let hit = row.fhrs_id ? items[row.fhrs_id] : null;
      let fuzzy = false;
      if (!hit && byOsmId[row.id]) {
        hit = byOsmId[row.id];
        fuzzy = true;
      }
      if (!hit) continue;
      if (!row.fhrs_id && hit.id) row.fhrs_id = String(hit.id);
      row.fhrs_rating = hit.ratingValue ?? null;
      row.fhrs_date = hit.ratingDate ?? null;
      if (!row.postcode && hit.postCode) row.postcode = hit.postCode;
      if (!row.street && hit.addressLine1) row.street = hit.addressLine1;
      if (!row.city && (hit.addressLine3 || hit.addressLine2)) {
        row.city = hit.addressLine3 || hit.addressLine2;
      }
      if (!row.extra_sources.includes("fhrs")) row.extra_sources.push("fhrs");
      if (fuzzy) stats.fhrsFuzzyEnriched++;
      else stats.fhrsEnriched++;
    }
  }

  // ---- Wikidata media & descriptions enrichment ----
  const wikidata = await readJsonSafe(join(ROOT, "data", "wikidata", "media.json"));
  if (wikidata?.items) {
    for (const row of byIdentity.values()) {
      const qid = row.wikidata && wikidata.items[row.wikidata] ? row.wikidata : wikidata.byTitle?.[row.wikipedia ?? ""];
      const media = qid ? wikidata.items[qid] : null;
      if (!media) continue;
      let touched = false;
      if (!row.image && media.image) {
        row.image = media.image;
        touched = true;
      }
      if (!row.description && media.description) {
        row.description = media.description;
        touched = true;
      }
      if (!row.website && media.website) {
        row.website = media.website;
        touched = true;
      }
      if (touched) stats.wikidataEnriched++;
    }
  }

  // Build spatial grid of OSM rows for fast UK Parks + Overture deduping
  const grid = makeGrid(0.015);
  for (const row of byIdentity.values()) grid.add(row);

  // ---- UK Open Parks (Natural England, Forestry England, NatureScot, NRW) ----
  const ukParks =
    (await readJsonSafe(join(ROOT, "data", "uk-parks", "parks.json"))) ??
    (await readJsonSafe(join(ROOT, "data", "natural-england", "parks.json")));
  if (ukParks?.items) {
    for (const item of ukParks.items) {
      const src = item.source ?? "natural-england";
      const candidates = grid.nearby(item.lat, item.lon);
      const match = findDuplicateMatch(item, candidates, {
        radiusM: PARK_DUPLICATE_RADIUS_M,
        parkMode: true,
      });
      if (match) {
        mergeEnrichment(
          match,
          {
            selection: "walks-parks",
            designation: item.designation,
            area_ha: item.areaHa ?? null,
            ne_entity: item.entity ?? null,
            source_url: item.sourceUrl ?? null,
            website: item.website ?? null,
          },
          src,
        );
        stats.ukParksEnriched++;
        continue;
      }

      const id = item.id ?? `ne:${item.kind}/${item.ref}`;
      if (byIdentity.has(id)) continue;
      const row = {
        id,
        source: src,
        verified: false,
        name: item.name,
        selections: ["walks-parks"],
        primary: "walks-parks",
        lat: item.lat,
        lon: item.lon,
        street: null,
        city: null,
        area_hint: null,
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
        operator: item.operator ?? "Natural England",
        brand: null,
        opening_hours: null,
        dog_policy: "unknown",
        dog_conditional: null,
        designation: item.designation ?? null,
        area_ha: item.areaHa ?? null,
        ne_entity: item.entity ?? null,
        source_url: item.sourceUrl ?? null,
        extra_sources: [],
        notes: `${item.designation ?? "Designated green space"} — check local signs for dog lead and livestock rules.`,
        provenance: `${src}:${item.kind}/${item.ref} @ ${ukParks.fetchedAt ?? builtAt}`,
        osm_updated: null,
        checked_on: null,
        created_at: "",
        updated_at: builtAt,
      };
      byIdentity.set(id, row);
      grid.add(row);
      stats.ukParksAdded++;
    }
  }

  // ---- Overture Maps Places + Cross-Enrichment & Closure Detection ----
  const overture = await readJsonSafe(join(ROOT, "data", "overture", "places.json"));
  if (overture?.enrichments) {
    for (const [osmId, enr] of Object.entries(overture.enrichments)) {
      const existing = byIdentity.get(osmId);
      if (!existing) continue;
      if (enr.operatingStatus === "permanently_closed") {
        const staleOsm = !existing.osm_updated || existing.osm_updated < "2024-01-01";
        const recentFhrs = existing.fhrs_date && existing.fhrs_date >= "2024-01-01";
        if (staleOsm && !recentFhrs) {
          byIdentity.delete(osmId);
          stats.osmRows--;
          stats.overtureClosedSkipped++;
          continue;
        }
      }
      mergeEnrichment(
        existing,
        {
          overture_id: enr.overtureId,
          phone: enr.phone,
          website: enr.website,
          street: enr.street,
          city: enr.city,
          postcode: enr.postcode,
          brand: enr.brand,
        },
        "overture",
      );
      stats.overtureEnriched++;
    }
  }

  if (overture?.items) {
    for (const item of overture.items) {
      const hasContact = !!(item.phone || item.website);
      const minConf = hasContact ? 0.85 : 0.90;
      if ((item.confidence ?? 0) < minConf) continue;

      const targetSelection = item.selection;
      if (!knownSelectionIds.has(targetSelection)) continue;
      const candidates = grid.nearby(item.lat, item.lon);
      const match = findDuplicateMatch(item, candidates, {
        radiusM: DUPLICATE_RADIUS_M,
        parkMode: targetSelection === "dog-parks" || targetSelection === "walks-parks",
      });
      if (match) {
        mergeEnrichment(
          match,
          {
            selection: targetSelection,
            overture_id: item.id,
            phone: item.phone,
            website: item.website,
            postcode: item.postcode,
            street: item.street,
            city: item.city,
            brand: item.brand,
          },
          "overture",
        );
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
        area_hint: null,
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
        dog_policy: targetSelection === "pet-shops" ? "permitted" : targetSelection === "dog-parks" ? "designated" : "yes",
        dog_conditional: null,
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

  // ---- Discovered London Food & Drink (Overture + Official Venue Websites) ----
  const discoveredLondon = await readJsonSafe(
    join(ROOT, "data", "discovered", "london-food-drink.json"),
  );
  if (discoveredLondon?.items) {
    const GENERIC_HUB_RE =
      /^\/(?:pubs-near-me|find-a-pub|find-us|our-pubs|food-drink|store-locator)\/?$/i;
    const isLowQualityEvidence = (website, evidenceUrl) => {
      if (!evidenceUrl) return false;
      try {
        const ev = new URL(evidenceUrl);
        if (/(?:^|\.)bigreddirectory\.com$/i.test(ev.hostname)) return true;
        if (GENERIC_HUB_RE.test(ev.pathname) && website) {
          const orig = new URL(website);
          return (
            orig.hostname !== ev.hostname ||
            orig.pathname.replace(/\/+$/, "") !== ev.pathname.replace(/\/+$/, "")
          );
        }
      } catch {
        return false;
      }
      return false;
    };

    for (const item of discoveredLondon.items) {
      if (isLowQualityEvidence(item.website, item.evidenceUrl)) continue;
      const noteLine = item.evidenceSnippet
        ? `Venue website states: "${item.evidenceSnippet}" (checked ${item.checkedDate ?? builtAt.slice(0, 10)})`
        : null;
      const candidates = grid.nearby(item.lat, item.lon);
      const match =
        (item.overtureId?.startsWith("osm:") ? byIdentity.get(item.overtureId) : null) ??
        findDuplicateMatch(item, candidates, { radiusM: 100 });

      if (match) {
        mergeEnrichment(
          match,
          {
            selection: "food-drink",
            overture_id: item.overtureId?.startsWith("osm:") ? null : item.overtureId,
            phone: item.phone,
            website: item.website,
            street: item.street,
            city: item.city,
            postcode: item.postcode,
            brand: item.brand,
            fhrs_id: item.fhrsId ?? null,
            fhrs_rating: item.fhrsRating ?? null,
            fhrs_date: item.fhrsDate ?? null,
            dog_water: item.dogWater ?? null,
            dog_treats: item.dogTreats ?? null,
            dog_menu: item.dogMenu ?? null,
            source_url: item.evidenceUrl ?? null,
            notes: noteLine,
          },
          "venue-website",
        );
        if (item.fhrsId && !match.extra_sources.includes("fhrs")) {
          match.extra_sources.push("fhrs");
        }
        stats.discoveredLondonEnriched++;
        continue;
      }

      const id = `ov:${item.overtureId}`;
      if (byIdentity.has(id)) continue;
      const extraSources = ["venue-website"];
      if (item.fhrsId) extraSources.push("fhrs");
      const row = {
        id,
        source: "overture",
        verified: false,
        name: item.name,
        selections: ["food-drink"],
        primary: "food-drink",
        lat: item.lat,
        lon: item.lon,
        street: item.street ?? null,
        city: item.city ?? "London",
        area_hint: null,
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
        dog_policy: item.dogPolicy ?? "yes",
        dog_conditional: null,
        dog_water: item.dogWater ?? null,
        dog_treats: item.dogTreats ?? null,
        dog_menu: item.dogMenu ?? null,
        fhrs_id: item.fhrsId ?? null,
        fhrs_rating: item.fhrsRating ?? null,
        fhrs_date: item.fhrsDate ?? null,
        overture_id: item.overtureId,
        source_url: item.evidenceUrl ?? null,
        extra_sources: extraSources,
        notes: noteLine,
        provenance: `overture:${discoveredLondon.release ?? "latest"} + website:${item.evidenceUrl ?? item.website} @ ${item.checkedDate ?? builtAt.slice(0, 10)}`,
        osm_updated: null,
        checked_on: null,
        created_at: "",
        updated_at: builtAt,
      };
      byIdentity.set(id, row);
      grid.add(row);
      stats.discoveredLondonAdded++;
    }
  }

  // ---- Discovered Groomers (Overture wide sweep + official websites) ----
  const discoveredGroomers = await readJsonSafe(
    join(ROOT, "data", "discovered", "groomers.json"),
  );
  if (discoveredGroomers?.items) {
    for (const item of discoveredGroomers.items) {
      const noteLine = item.evidenceSnippet
        ? `Website confirms grooming: "${item.evidenceSnippet}" (checked ${item.checkedDate ?? builtAt.slice(0, 10)})`
        : null;
      const srcTag = item.websiteVerified ? "venue-website" : "overture";
      const candidates = grid.nearby(item.lat, item.lon);
      const match = findDuplicateMatch(item, candidates, { radiusM: 100 });

      if (match) {
        mergeEnrichment(
          match,
          {
            selection: "groomers",
            overture_id: item.overtureId,
            phone: item.phone,
            website: item.website,
            street: item.street,
            city: item.city,
            postcode: item.postcode,
            brand: item.brand,
            source_url: item.evidenceUrl ?? null,
            notes: noteLine,
          },
          srcTag,
        );
        stats.discoveredGroomersEnriched++;
        continue;
      }

      const id = `ov:${item.overtureId}`;
      const existingById = byIdentity.get(id);
      if (existingById) {
        if (!existingById.selections.includes("groomers")) existingById.selections.push("groomers");
        stats.discoveredGroomersEnriched++;
        continue;
      }
      const row = {
        id,
        source: "overture",
        verified: false,
        name: item.name,
        selections: ["groomers"],
        primary: "groomers",
        lat: item.lat,
        lon: item.lon,
        street: item.street ?? null,
        city: item.city ?? null,
        area_hint: null,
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
        dog_policy: "yes",
        dog_conditional: null,
        outdoor_seating: null,
        indoor_seating: null,
        wheelchair: null,
        internet_access: null,
        takeaway: null,
        diet_vegan: null,
        diet_vegetarian: null,
        dog_water: null,
        dog_treats: null,
        dog_menu: null,
        overture_id: item.overtureId,
        source_url: item.evidenceUrl ?? null,
        extra_sources: item.websiteVerified ? ["venue-website"] : [],
        notes: noteLine,
        provenance: item.evidenceUrl
          ? `overture:${discoveredGroomers.release ?? "latest"} + website:${item.evidenceUrl} @ ${item.checkedDate ?? builtAt.slice(0, 10)}`
          : `overture:${discoveredGroomers.release ?? "latest"} @ ${item.checkedDate ?? builtAt.slice(0, 10)}`,
        osm_updated: null,
        checked_on: null,
        created_at: "",
        updated_at: builtAt,
      };
      byIdentity.set(id, row);
      grid.add(row);
      stats.discoveredGroomersAdded++;
    }
  }

  // ---- Rescue existing pet-shop / daycare / vet rows whose name explicitly offers grooming ----
  const RECLASSIFY_GROOMER_RE =
    /\b(?:dog|pet|canine|pooch)\s+groom(?:ing|er|ers|s)?\b|\bgrooming\s+(?:salon|parlour|parlor|studio|spa|centre|center)\b|\b(?:dog|pet)\s+spa\b/i;
  for (const row of byIdentity.values()) {
    if (row.selections.includes("groomers")) continue;
    if (
      !row.selections.some((s) => s === "pet-shops" || s === "dog-hotels" || s === "vet")
    ) {
      continue;
    }
    if (row.name && RECLASSIFY_GROOMER_RE.test(row.name)) {
      row.selections.push("groomers");
      stats.groomersReclassified++;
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
      if (distMetres(row.lat, row.lon, existing.lat, existing.lon) > 180) continue;
      if (!row.name || !existing.name) continue;
      const ccMatch =
        row.name.toLowerCase().includes("creature comforts") &&
        existing.name.toLowerCase().includes("creature comforts");
      if (!ccMatch && !namesSimilar(row.name, existing.name)) continue;
      byIdentity.delete(id);
      stats.suppressed.push({ curated: row.id, suppressed: id, name: existing.name });
      if (existing.source === "osm") stats.osmRows--;
    }
    byIdentity.set(row.id, row);
  }

  // ---- Locality area_hint fallback for unnamed places & missing city ----
  const cityGrid = makeGrid(0.025);
  for (const row of byIdentity.values()) {
    if (row.city && row.name) cityGrid.add(row);
  }
  for (const row of byIdentity.values()) {
    if (!row.city && (!row.name || row.selections.includes("dog-parks") || row.selections.includes("walks-parks"))) {
      let bestCity = null;
      let bestDist = 2000;
      for (const c of cityGrid.nearby(row.lat, row.lon)) {
        const d = distMetres(row.lat, row.lon, c.lat, c.lon);
        if (d < bestDist && c.city) {
          bestDist = d;
          bestCity = c.city;
        }
      }
      if (bestCity) {
        row.area_hint = bestCity;
        stats.areaHintsAdded++;
      }
    }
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
  if (stats.fhrsEnriched || stats.fhrsFuzzyEnriched) {
    log(`  FHRS: ${stats.fhrsEnriched} direct + ${stats.fhrsFuzzyEnriched} fuzzy matched`);
  }
  if (stats.wikidataEnriched) log(`  Wikidata: enriched ${stats.wikidataEnriched} places with media/descriptions`);
  if (stats.ukParksAdded || stats.ukParksEnriched) {
    log(`  UK Parks: +${stats.ukParksAdded} new, ${stats.ukParksEnriched} matched to OSM`);
  }
  if (stats.overtureAdded || stats.overtureEnriched || stats.overtureClosedSkipped) {
    log(
      `  Overture Maps: +${stats.overtureAdded} new, ${stats.overtureEnriched} matched/enriched, ${stats.overtureClosedSkipped} stale closed skipped`,
    );
  }
  if (stats.discoveredLondonAdded || stats.discoveredLondonEnriched) {
    log(
      `  Discovered London websites: +${stats.discoveredLondonAdded} new, ${stats.discoveredLondonEnriched} enriched`,
    );
  }
  if (stats.discoveredGroomersAdded || stats.discoveredGroomersEnriched || stats.groomersReclassified) {
    log(
      `  Groomer expansion: +${stats.discoveredGroomersAdded} new, ${stats.discoveredGroomersEnriched} enriched, ${stats.groomersReclassified} reclassified`,
    );
  }
  if (stats.areaHintsAdded) log(`  Area hints: added to ${stats.areaHintsAdded} places`);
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
