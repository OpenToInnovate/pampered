/**
 * Browser-side search, filtering, and source counting over the precomputed
 * static directory. Zero database calls.
 */
import { openState } from "./format";
import { placeHasSource } from "./sources";

export interface PlaceRecord {
  id: string;
  name: string | null;
  lat: number;
  lon: number;
  /** Selection id whose colour the pin takes. */
  primary: string | null;
  selections: string[];
  dogPolicy: string;
  source: string;
  /** 0 or 1 rather than a boolean, because this arrives as JSON and `false` survives it. */
  verified: 0 | 1;
  city?: string;
  street?: string;
  postcode?: string;
  openingHours?: string;
  phone?: string;
  website?: string;
  instagram?: string;
  notes?: string;
  bookingUrl?: string;
  bookingLabel?: string;
  image?: string;
  /** Plain-text description contributed to OpenStreetMap. */
  description?: string;
  email?: string;
  facebook?: string;
  wikipedia?: string;
  wikidata?: string;
  mapillary?: string;
  panoramax?: string;
  toilets?: string;
  operator?: string;
  brand?: string;
  /** Provider id from content/vets.yaml, for vet rows only. */
  vetProvider?: string;
  /** 1–5. Either the verified-details score or a rating from the Pampered team. */
  rating?: number;
  /** "details" (built from provable facts) or "pampered" (the team's own rating). */
  ratingBasis?: string;
  cuisine?: string;
  outdoorSeating?: string;
  indoorSeating?: string;
  wheelchair?: string;
  internetAccess?: string;
  takeaway?: string;
  dietVegan?: string;
  dietVegetarian?: string;
  dogWater?: string;
  dogTreats?: string;
  dogMenu?: string;
  dogConditional?: string;
  areaHint?: string;
  fenced?: string;
  lit?: string;
  surface?: string;
  fee?: string;
  emergency?: string;
  fhrsId?: string;
  fhrsRating?: string;
  fhrsDate?: string;
  overtureId?: string;
  neEntity?: string;
  sourceUrl?: string;
  areaHa?: number;
  designation?: string;
  extraSources?: string[];
  provenance?: string;
  osmUpdated?: string;
  /** YYYY-MM-DD, the newest "last checked" date OpenStreetMap records. Absent when none is recorded. */
  checkedOn?: string;
  /** Metres from the search centre. Present only after a search, never in the data files. */
  distance?: number | null;
}

export interface Manifest {
  builtAt: string;
  total: number;
  counts: Record<string, number>;
  sourceCounts?: Record<string, number>;
  fields: string[];
}

export type PolicyFilter = "inside" | "off_leash" | null;

export interface SearchParams {
  bbox: [minLon: number, minLat: number, maxLon: number, maxLat: number];
  /** Empty means every loaded selection. */
  selections: readonly string[];
  /** Empty means every source. */
  sources?: readonly string[];
  q?: string;
  near?: readonly [number, number] | null;
  radius?: number | null;
  limit?: number;
  /** Only venues that are open right now. */
  openNow?: boolean;
  /** Quick dog-access filter. */
  policy?: PolicyFilter;
  /** Restrict vet rows to one provider id (the visitor's own vet). */
  vetProvider?: string | null;
  /** 'near' by metres from the search centre, 'name' alphabetically. */
  order?: "near" | "name";
}

/** True only when we can prove the place is open at `at`. */
export function isOpenNow(hours: string | null | undefined, at: Date = new Date()): boolean {
  return openState(hours, at)?.tone === "good";
}

const INSIDE_POLICIES = new Set(["yes", "inside", "permitted", "designated"]);
const OFF_LEASH_POLICIES = new Set(["off_leash", "unleashed", "designated"]);

export function matchesPolicyFilter(policy: string | undefined, filter: PolicyFilter): boolean {
  if (!filter) return true;
  if (filter === "inside") return INSIDE_POLICIES.has(policy ?? "");
  if (filter === "off_leash") return OFF_LEASH_POLICIES.has(policy ?? "");
  return true;
}

export interface SearchResult {
  places: PlaceRecord[];
  /** Every matching record in the viewport (uncapped by drawer `limit`) for map clustering. */
  allPlaces: PlaceRecord[];
  total: number;
  /** Counts per selection before the selection filter. */
  counts: Record<string, number>;
  /** Counts per source (primary + extraSources) before the source filter. */
  sourceCounts: Record<string, number>;
  /** True when the viewport held more records than the drawer list cap. */
  truncated: boolean;
}

export const MAX_VIEWPORT_SPAN_DEG = 30;
const DEFAULT_LIMIT = 200;

export function searchPlaces(
  records: readonly PlaceRecord[],
  params: SearchParams,
): SearchResult {
  const [minLon, minLat, maxLon, maxLat] = params.bbox;
  const wanted = new Set(params.selections);
  const wantedSources = new Set(params.sources ?? []);
  const terms = tokenise(params.q);
  const centre = params.near ?? null;
  const radius = params.radius && params.radius > 0 ? params.radius : null;
  const limit = Math.min(500, Math.max(1, params.limit ?? DEFAULT_LIMIT));

  const order = params.order ?? "name";
  const sortCentre: readonly [number, number] | null =
    centre ?? (order === "near" ? [(minLon + maxLon) / 2, (minLat + maxLat) / 2] : null);

  const counts: Record<string, number> = {};
  const sourceCounts: Record<string, number> = {};
  const scored: { rec: PlaceRecord; distance: number | null }[] = [];

  for (const rec of records) {
    if (rec.lat < minLat || rec.lat > maxLat || rec.lon < minLon || rec.lon > maxLon) continue;

    if (terms.length && !matchesTerms(rec, terms)) continue;
    if (params.openNow && !isOpenNow(rec.openingHours)) continue;
    if (params.policy && !matchesPolicyFilter(rec.dogPolicy, params.policy)) continue;

    let distance: number | null = null;
    if (sortCentre) {
      distance = distMetres(sortCentre[1], sortCentre[0], rec.lat, rec.lon);
      if (centre && radius != null && distance > radius) continue;
    }

    if (params.vetProvider && rec.selections.includes("vet") && rec.vetProvider !== params.vetProvider) {
      continue;
    }

    // Count source visibility across the matching selection filter (or all if empty)
    const selectionHit = !wanted.size || rec.selections.some((id) => wanted.has(id));
    if (selectionHit) {
      if (rec.source) sourceCounts[rec.source] = (sourceCounts[rec.source] ?? 0) + 1;
      for (const extra of rec.extraSources ?? []) {
        sourceCounts[extra] = (sourceCounts[extra] ?? 0) + 1;
      }
    }

    const sourceHit = !wantedSources.size || [...wantedSources].some((s) => placeHasSource(rec, s));
    if (!sourceHit) continue;

    for (const id of rec.selections) counts[id] = (counts[id] ?? 0) + 1;

    if (!selectionHit) continue;
    scored.push({ rec, distance });
  }

  scored.sort((a, b) => {
    let cmp: number;
    if (order === "near" && sortCentre) {
      const da = a.distance ?? Infinity;
      const db = b.distance ?? Infinity;
      cmp = da - db;
    } else {
      cmp = (a.rec.name ?? "").localeCompare(b.rec.name ?? "");
    }
    if (cmp !== 0) return cmp;
    return (a.rec.id ?? "").localeCompare(b.rec.id ?? "");
  });

  const mapped = scored.map(({ rec, distance }) =>
    distance === undefined ? rec : { ...rec, distance },
  );

  return {
    places: mapped.slice(0, limit),
    allPlaces: mapped,
    total: scored.length,
    counts,
    sourceCounts,
    truncated: scored.length > limit,
  };
}

function tokenise(q: string | undefined): string[] {
  if (!q) return [];
  return q
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 1)
    .slice(0, 8);
}

function matchesTerms(rec: PlaceRecord, terms: readonly string[]): boolean {
  const hay = `${rec.name ?? ""} ${rec.city ?? ""} ${rec.areaHint ?? ""} ${rec.street ?? ""} ${rec.postcode ?? ""} ${rec.cuisine ?? ""} ${rec.brand ?? ""} ${rec.operator ?? ""} ${rec.designation ?? ""}`
    .toLowerCase();
  return terms.every((t) => hay.includes(t));
}

function distMetres(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dphi = p2 - p1;
  const dl = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dphi / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function mergeRecords(batches: readonly (readonly PlaceRecord[])[]): PlaceRecord[] {
  const seen = new Map<string, PlaceRecord>();
  for (const batch of batches) {
    for (const rec of batch) if (!seen.has(rec.id)) seen.set(rec.id, rec);
  }
  return [...seen.values()];
}

export function filterBySelection(
  records: readonly PlaceRecord[],
  selections: readonly string[],
): PlaceRecord[] {
  if (!selections.length) return [];
  const wanted = new Set(selections);
  return records.filter((r) => r.selections.some((id) => wanted.has(id)));
}
