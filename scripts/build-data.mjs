#!/usr/bin/env node
/**
 * Publish the directory as static assets. Nothing at request time touches D1.
 *
 * This is the fix for the thing that took two sites down. Pampered used to ask
 * D1 for every viewport query, and its footer asked D1 for two full-table row
 * counts on every page view — about 14,500 rows per visit on a 7,000-row table.
 * That exhausted the account's daily D1 row-read quota, and because the quota
 * is per-account rather than per-database it took korg-e.com/mir down with it.
 *
 * So the dataset is precomputed here instead. The browser fetches one small
 * JSON per selection and filters it itself. Measured cost of the default
 * selections: 26 KB gzipped. The whole directory: 187 KB. Neither touches a
 * database.
 *
 *   npm run build:data      this
 *   npm run build           then, which runs this via prebuild
 *
 * Writes:
 *   public/data/manifest.json      counts, build time, field list
 *   public/data/<selection>.json   slim records for that selection
 *   public/data/p/<00..ff>.json    256 sharded maps for venue pages (so the
 *                                  Worker never bundles published.json)
 *   data/published.json            the whole thing, kept for build/inspection
 *
 * Null fields are dropped rather than serialised. Most OpenStreetMap rows have
 * no notes, no phone and no booking link, and an explicit null for each of those
 * is roughly a third of the bytes.
 */
import { mkdir, readdir, readFile, unlink, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { join } from "node:path";
import { ROOT, loadSelections, loadVets } from "./lib/content.mjs";

const OUT_DIR = join(ROOT, "public", "data");
const log = (...args) => console.log(...args);

/**
 * One published record, in the same shape the components already consumed from
 * the old SlimPlace API. That is deliberate: nothing downstream of this file
 * had to change to remove the database from the request path, which is the
 * difference between a fix and a rewrite.
 *
 * Coordinates are rounded to four decimals, about 11 metres at this latitude —
 * a fraction of the width of the building most of these venues sit in.
 *
 * Null fields are dropped rather than serialised. Most OpenStreetMap rows have
 * no notes, no phone and no booking link, and an explicit null for each of those
 * is roughly a third of the bytes.
 */
function publish(place) {
  const rec = {
    id: place.id,
    name: place.name ?? null,
    lat: round(place.lat, 4),
    lon: round(place.lon, 4),
    primary: place.primary ?? null,
    selections: place.selections ?? [],
    dogPolicy: place.dog_policy ?? "unknown",
    source: place.source ?? null,
    verified: place.verified ? 1 : 0,
  };

  const optional = {
    city: place.city,
    street: place.street,
    postcode: place.postcode,
    openingHours: place.opening_hours,
    phone: place.phone,
    website: place.website,
    instagram: place.instagram,
    notes: place.notes,
    bookingUrl: place.booking_url,
    bookingLabel: place.booking_label,
    image: place.image,
    description: place.description,
    email: place.email,
    facebook: place.facebook,
    wikipedia: place.wikipedia,
    wikidata: place.wikidata,
    mapillary: place.mapillary,
    toilets: place.toilets,
    operator: place.operator,
    brand: place.brand,
    vetProvider: place.vet_provider,
    rating: place.rating,
    ratingBasis: place.rating_basis,
    cuisine: place.cuisine,
    outdoorSeating: place.outdoor_seating,
    indoorSeating: place.indoor_seating,
    wheelchair: place.wheelchair,
    internetAccess: place.internet_access,
    takeaway: place.takeaway,
    dietVegan: place.diet_vegan,
    dietVegetarian: place.diet_vegetarian,
    dogWater: place.dog_water,
    dogTreats: place.dog_treats,
    dogMenu: place.dog_menu,
    dogConditional: place.dog_conditional,
    areaHint: place.area_hint,
    fenced: place.fenced,
    lit: place.lit,
    surface: place.surface,
    fee: place.fee,
    emergency: place.emergency,
    panoramax: place.panoramax,
    fhrsId: place.fhrs_id,
    fhrsRating: place.fhrs_rating,
    fhrsDate: place.fhrs_date,
    overtureId: place.overture_id,
    neEntity: place.ne_entity,
    sourceUrl: place.source_url,
    areaHa: place.area_ha,
    designation: place.designation,
    extraSources: place.extra_sources?.length ? place.extra_sources : undefined,
    provenance: place.provenance,
    osmUpdated: place.osm_updated,
    checkedOn: place.checked_on,
  };
  for (const [key, value] of Object.entries(optional)) {
    if (value !== null && value !== undefined && value !== "") rec[key] = value;
  }
  return rec;
}

/** Fields shown only on venue detail pages (`/p/<id>`) and omitted from map/list selection JSONs to keep homepage transfers fast. */
const DETAIL_ONLY_FIELDS = new Set([
  "description",
  "notes",
  "osmUpdated",
  "checkedOn",
  "cuisine",
  "dietVegan",
  "dietVegetarian",
  "takeaway",
  "internetAccess",
  "toilets",
  "lit",
  "surface",
  "fee",
  "emergency",
  "indoorSeating",
  "bookingUrl",
  "bookingLabel",
  "email",
  "operator",
  "areaHa",
  "designation",
  "dogTreats",
  "dogMenu",
  "dogConditional",
  "overtureId",
  "fhrsDate",
  "wikipedia",
  "wikidata",
  "mapillary",
  "panoramax",
  "instagram",
  "facebook",
]);

function toListRecord(rec) {
  const out = {};
  for (const [k, v] of Object.entries(rec)) {
    if (DETAIL_ONLY_FIELDS.has(k)) continue;
    if (k === "provenance" && (rec.id.startsWith("osm:") || rec.id.startsWith("ov:"))) continue;
    out[k] = v;
  }
  return out;
}

function round(n, places) {
  const f = 10 ** places;
  return Math.round(n * f) / f;
}

/** Keep identical to `placeShard` in `src/lib/place-shard.ts`. */
function placeShard(id) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) & 0xff).toString(16).padStart(2, "0");
}

/** Bytes, so the log can be compared against the payload budget in AGENTS.md. */
function gzipSize(text) {
  return gzipSync(Buffer.from(text), { level: 9 }).length;
}

/**
 * Rebuild from the OSM cache when it is here, and from the committed published
 * data when it is not.
 *
 * `data/osm/` is 8.4 MB of raw OpenStreetMap responses and is gitignored, so a
 * fresh clone cannot produce `data/index.json`. It does not need to: the
 * published files in `public/data/` are the site's content, they are committed,
 * and they are enough to assemble `data/published.json`, which is the only thing
 * the Worker bundle needs. So a clean clone — or CI — builds the same site
 * without the cache, and nobody refreshes OpenStreetMap by accident.
 */
async function loadSource(selections) {
  const indexPath = join(ROOT, "data", "index.json");
  try {
    const index = JSON.parse(await readFile(indexPath, "utf8"));
    return { mode: "rebuild", index };
  } catch {
    /* fall through */
  }

  // Prefer data/published.json in assemble mode (CI) so 256 venue shards retain all detail-only fields.
  try {
    const published = JSON.parse(await readFile(join(ROOT, "data", "published.json"), "utf8"));
    if (Array.isArray(published?.places) && published.places.length) {
      log("No data/index.json; assembling shards from committed data/published.json.");
      return {
        mode: "assemble",
        records: published.places,
        builtAt: published.builtAt ?? new Date().toISOString(),
      };
    }
  } catch {
    /* fall through */
  }

  const groups = new Map();
  let total = 0;
  let builtAt = null;
  for (const selection of selections) {
    try {
      const body = JSON.parse(
        await readFile(join(OUT_DIR, `${selection.id}.json`), "utf8"),
      );
      groups.set(selection.id, body.places ?? []);
      total += (body.places ?? []).length;
      builtAt = body.builtAt ?? builtAt;
    } catch {
      log(`  - ${selection.id}: no published data`);
    }
  }
  if (!total) {
    throw new Error(
      "No data/index.json and no published data. Run `npm run refresh && npm run build:index`.",
    );
  }
  log("No data/index.json; assembling from the committed published data.");
  return { mode: "assemble", records: mergeGroups(groups), builtAt: builtAt ?? new Date().toISOString() };
}

function mergeGroups(groups) {
  const seen = new Map();
  for (const list of groups.values()) for (const rec of list) if (!seen.has(rec.id)) seen.set(rec.id, rec);
  return [...seen.values()];
}

async function main() {
  const { selections } = await loadSelections();
  const source = await loadSource(selections);

  await mkdir(OUT_DIR, { recursive: true });

  const builtAt = source.builtAt ?? new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const records = source.mode === "rebuild" ? source.index.places.map(publish) : source.records;

  // Group by selection. List JSONs omit detail-only fields (`toListRecord`) so
  // first-visit selection fetches stay fast, while shards & published.json hold all fields.
  const bySelection = new Map(selections.map((s) => [s.id, []]));
  for (const rec of records) {
    const slim = toListRecord(rec);
    for (const id of rec.selections) {
      const bucket = bySelection.get(id);
      if (bucket) bucket.push(slim);
    }
  }

  const counts = {};
  let defaultRaw = 0;
  let defaultGz = 0;

  for (const selection of selections) {
    // In assemble mode the per-selection files are the *source*, so they must
    // not be written back. Rewriting them from the union they were just read
    // from loses every place that belonged to no currently-listed selection, and
    // each run shrinks the data a little more — which is how a build step
    // becomes a very slow way to delete a directory.
    const body =
      source.mode === "rebuild"
        ? JSON.stringify({ selection: selection.id, builtAt, places: bySelection.get(selection.id) ?? [] })
        : await readFile(join(OUT_DIR, `${selection.id}.json`), "utf8").catch(
            () => JSON.stringify({ selection: selection.id, builtAt, places: [] }),
          );
    if (source.mode === "rebuild") {
      await writeFile(join(OUT_DIR, `${selection.id}.json`), body);
    }

    const gz = gzipSize(body);
    counts[selection.id] = (bySelection.get(selection.id) ?? []).length;
    if (selection.default) {
      defaultRaw += body.length;
      defaultGz += gz;
    }
    log(`  ${selection.id.padEnd(13)} ${String(counts[selection.id]).padStart(5)}  ${kb(body.length).padStart(6)} raw  ${kb(gz).padStart(6)} gzip`);
  }

  const sourceCounts = {};
  for (const rec of records) {
    if (rec.source) sourceCounts[rec.source] = (sourceCounts[rec.source] ?? 0) + 1;
    for (const extra of rec.extraSources ?? []) {
      sourceCounts[extra] = (sourceCounts[extra] ?? 0) + 1;
    }
  }

  const manifest = {
    builtAt,
    total: records.length,
    counts,
    sourceCounts,
    fields: [
      "id", "name", "lat", "lon", "primary", "selections", "dogPolicy", "source", "verified",
      "city", "street", "postcode", "openingHours", "phone", "website", "instagram",
      "notes", "bookingUrl", "bookingLabel", "image", "description", "email",
      "facebook", "wikipedia", "wikidata", "mapillary", "panoramax", "toilets", "operator",
      "cuisine", "outdoorSeating", "indoorSeating", "wheelchair", "internetAccess", "takeaway",
      "dietVegan", "dietVegetarian", "dogWater", "dogTreats", "dogMenu", "dogConditional", "areaHint", "fenced", "lit",
      "surface", "fee", "emergency", "fhrsId", "fhrsRating", "fhrsDate", "overtureId",
      "neEntity", "sourceUrl", "areaHa", "designation", "extraSources",
      "provenance", "osmUpdated", "checkedOn", "brand", "vetProvider", "rating", "ratingBasis",
    ],
  };
  await writeFile(join(OUT_DIR, "manifest.json"), JSON.stringify(manifest, null, 2));

  // The provider registry the picker and the sponsor card read. Counts come from
  // the same rows as the vet layer, so the chip and the list cannot disagree.
  // Only vet rows with a matched provider are counted; unmatched practices are
  // simply not attributed to a brand.
  const { vets, policy } = await loadVets();
  const vetRows = records.filter((r) => r.selections?.includes("vet"));
  const providerCounts = {};
  for (const row of vetRows) {
    if (!row.vetProvider) continue;
    providerCounts[row.vetProvider] = (providerCounts[row.vetProvider] ?? 0) + 1;
  }
  const providers = vets.map((v) => ({
    id: v.id,
    name: v.name,
    colour: v.colour,
    logo: v.logo ?? null,
    planUrl: v.plan_url ?? null,
    website: v.website ?? null,
    sponsor: v.sponsor === true,
    confirmed: v.confirmed === true,
    count: providerCounts[v.id] ?? 0,
  }));
  await writeFile(
    join(OUT_DIR, "vets.json"),
    JSON.stringify({
      builtAt,
      policy,
      providers,
      attributed: Object.values(providerCounts).reduce((a, b) => a + b, 0),
      total: vetRows.length,
    }),
  );

  // Publish curated and recurring dog-friendly events for "Events today".
  let eventsList = [];
  try {
    const rawEvents = await readFile(join(ROOT, "content", "events.yaml"), "utf8");
    const parsedEvents = (await import("yaml")).parse(rawEvents);
    if (Array.isArray(parsedEvents?.events)) {
      eventsList = parsedEvents.events.map((e) => ({
        id: String(e.id),
        title: String(e.title),
        kind: e.kind ?? "event",
        ...(e.date ? { date: String(e.date) } : {}),
        ...(Array.isArray(e.days) ? { days: e.days.map(String) } : {}),
        ...(e.daily === true ? { daily: true } : {}),
        ...(e.start_time ? { startTime: String(e.start_time) } : {}),
        ...(e.end_time ? { endTime: String(e.end_time) } : {}),
        location: String(e.location),
        ...(e.city ? { city: String(e.city) } : {}),
        lat: Number(e.lat),
        lon: Number(e.lon),
        summary: String(e.summary ?? ""),
        ...(e.source_label ? { sourceLabel: String(e.source_label) } : {}),
        ...(e.source_url ? { sourceUrl: String(e.source_url) } : {}),
        verified: e.verified === true,
        ...(e.dog_policy ? { dogPolicy: String(e.dog_policy) } : {}),
      }));
    }
  } catch {
    // Missing events.yaml simply publishes an empty list.
  }
  await writeFile(join(OUT_DIR, "events.json"), JSON.stringify({ builtAt, events: eventsList }));

  // A selection that disappears from selections.yaml must take its data file
  // with it: a stale file keeps serving old rows to anybody who still has the
  // URL, and looks like a layer the site does not have. Rebuild mode owns the
  // directory, so it prunes; assemble mode only reads, so it must not touch
  // anything. tube.json is not a selection — the refresh:tube script owns it.
  if (source.mode === "rebuild") {
    const keep = new Set([
      ...selections.map((s) => `${s.id}.json`),
      "manifest.json",
      "tube.json",
      "vets.json",
      "events.json",
    ]);
    for (const entry of await readdir(OUT_DIR)) {
      if (entry.endsWith(".json") && !keep.has(entry)) {
        await unlink(join(OUT_DIR, entry));
        log(`  pruned stale ${entry}`);
      }
    }
  }

  // 256 static JSON buckets (`public/data/p/00.json`..`ff.json`), keyed by
  // place id, so venue pages fetch one small shard via Workers Assets instead
  // of bundling the entire directory into the Worker.
  const shardDir = join(OUT_DIR, "p");
  await mkdir(shardDir, { recursive: true });
  const shards = Array.from({ length: 256 }, () => ({}));
  for (const rec of records) {
    const idx = Number.parseInt(placeShard(rec.id), 16);
    shards[idx][rec.id] = rec;
  }
  await Promise.all(
    shards.map((bucket, i) =>
      writeFile(join(shardDir, `${i.toString(16).padStart(2, "0")}.json`), JSON.stringify(bucket)),
    ),
  );

  // The full set, kept on disk for offline inspection and build verification.
  await writeFile(join(ROOT, "data", "published.json"), JSON.stringify({ builtAt, places: records }));

  const manifestBody = await readFile(join(OUT_DIR, "manifest.json"), "utf8");
  log("");
  log(`  default selections  ${kb(defaultRaw)} raw  ${kb(defaultGz)} gzip`);
  log(`  manifest.json       ${kb(manifestBody.length)} raw`);
  log(`  whole directory     ${kb(JSON.stringify(records).length)} raw`);
  log(`\nPublished ${records.length.toLocaleString("en-GB")} places to public/data/ at ${builtAt}`);
  log("Request-time database reads: 0\n");
}

function kb(bytes) {
  return `${(bytes / 1024).toFixed(0)}kB`;
}

main().catch((error) => {
  log(`\nbuild:data failed: ${error instanceof Error ? error.stack ?? error.message : error}\n`);
  process.exitCode = 1;
});
