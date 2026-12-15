/**
 * Every piece of view state lives in the URL: camera, selections, source filter,
 * dog-policy quick filter, selected place, and directions state.
 */
import { regions, defaultSelectionIds } from "~/content/selections";
import { clampBbox } from "./geo";
import type { Bbox, LonLat } from "./geo";
import type { TravelMode } from "./routing";
import type { PolicyFilter } from "./search";
import { KNOWN_SOURCE_IDS } from "./sources";

export interface ViewState {
  /** Free-text search. Empty means no text filter. */
  q: string;
  /** Where the map is looking. `null` until the map reports a camera. */
  at: LonLat | null;
  zoom: number;
  bearing: number;
  pitch: number;
  /** Which selections are on the map. */
  sel: string[];
  /** Optional source filter (`osm`, `fhrs`, `overture`, `natural-england`, `curated`, `manual`). */
  src: string[];
  /** Quick dog-access filter. */
  policy: PolicyFilter;
  /** The venue whose card is open, or null. */
  place: string | null;
  /** Destination place id when Directions mode is open. */
  to: string | null;
  /** Optional custom origin `[lon, lat]` for Directions. */
  from: LonLat | null;
  /** Travel mode for Directions. */
  mode: TravelMode;
  /** Centre of the "near me" search, when the visitor has asked for one. */
  near: LonLat | null;
  /** Radius in metres for the "near me" search, or null for no limit. */
  radius: number | null;
  /** Only venues that are open right now. */
  openNow: boolean;
  /** "near" by metres from the search centre, "name" alphabetically. */
  order: "near" | "name";
}

export const DEFAULT_VIEW: ViewState = {
  q: "",
  at: null,
  zoom: 10.6,
  bearing: 0,
  pitch: 0,
  sel: [...defaultSelectionIds],
  src: [],
  policy: null,
  place: null,
  to: null,
  from: null,
  mode: "walk",
  near: null,
  radius: null,
  openNow: false,
  order: "name",
};

export const FALLBACK_CENTRE: LonLat = regions[0]?.centre ?? [-0.1276, 51.5074];
export const FALLBACK_ZOOM = regions[0]?.zoom ?? 10.6;

const isFiniteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

const numParam = (raw: string | null): number | null => {
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
};

function parseLonLat(raw: string | null): LonLat | null {
  if (!raw) return null;
  const parts = raw.split(",").map(Number);
  const lon = parts[0];
  const lat = parts[1];
  if (parts.length >= 2 && isFiniteNumber(lon) && isFiniteNumber(lat) && Math.abs(lat) <= 85.1) {
    return [lon, lat];
  }
  return null;
}

export function parseView(search: string, knownIds: ReadonlySet<string>): ViewState {
  const p = new URLSearchParams(search);

  const q = (p.get("q") ?? "").slice(0, 120).trim();

  let at: LonLat | null = null;
  let zoom = DEFAULT_VIEW.zoom;
  let bearing = 0;
  let pitch = 0;
  const raw = p.get("at");
  if (raw) {
    const parts = raw.split(",").map(Number);
    const lon = parts[0];
    const lat = parts[1];
    if (parts.length >= 2 && isFiniteNumber(lon) && isFiniteNumber(lat) && Math.abs(lat) <= 85.1) {
      at = [lon, lat];
      const z = parts[2];
      const b = parts[3];
      const pi = parts[4];
      if (isFiniteNumber(z)) zoom = clamp(z, 2, 19);
      if (isFiniteNumber(b)) bearing = ((b % 360) + 360) % 360;
      if (isFiniteNumber(pi)) pitch = clamp(pi, 0, 70);
    }
  }

  const rawSel = (p.get("sel") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && knownIds.has(s));
  const sel = rawSel.length ? dedupe(rawSel) : [...defaultSelectionIds];

  const src = dedupe(
    (p.get("src") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && KNOWN_SOURCE_IDS.has(s)),
  );

  const rawPolicy = p.get("policy");
  const policy: PolicyFilter =
    rawPolicy === "inside" || rawPolicy === "off_leash" ? rawPolicy : null;

  const to = p.get("to")?.trim() || null;
  const from = parseLonLat(p.get("from"));
  const rawMode = p.get("mode");
  const mode: TravelMode = rawMode === "cycle" || rawMode === "drive" ? rawMode : "walk";

  const near = parseLonLat(p.get("near"));
  const radiusNum = numParam(p.get("radius"));
  const radius = radiusNum == null ? null : clamp(radiusNum, 100, 50_000);
  const openNow = p.get("open") === "1";
  const rawOrder = (p.get("order") ?? "name").trim().toLowerCase();
  const order = rawOrder === "near" ? "near" : "name";

  return {
    q,
    at: at ?? [FALLBACK_CENTRE[0], FALLBACK_CENTRE[1]],
    zoom,
    bearing,
    pitch,
    sel,
    src,
    policy,
    place: p.get("p"),
    to,
    from,
    mode,
    near,
    radius,
    openNow,
    order,
  };
}

export function serialiseView(view: ViewState): string {
  const p = new URLSearchParams();
  if (view.q) p.set("q", view.q);

  const lon = round(view.at?.[0] ?? FALLBACK_CENTRE[0], 5);
  const lat = round(view.at?.[1] ?? FALLBACK_CENTRE[1], 5);
  const z = round(view.zoom, 2);
  const parts = view.pitch > 1 ? [lon, lat, z, round(view.bearing, 0), round(view.pitch, 0)] : [lon, lat, z];
  p.set("at", parts.join(","));

  const sel = dedupe(view.sel);
  if (sel.length && sel.join(",") !== defaultSelectionIds.join(",")) p.set("sel", sel.join(","));
  const src = dedupe(view.src ?? []);
  if (src.length) p.set("src", src.join(","));
  if (view.policy) p.set("policy", view.policy);
  if (view.place) p.set("p", view.place);
  if (view.from) p.set("from", `${round(view.from[0], 5)},${round(view.from[1], 5)}`);
  if (view.to) {
    p.set("to", view.to);
    if (view.mode !== "walk") p.set("mode", view.mode);
  }
  if (view.near) p.set("near", `${round(view.near[0], 5)},${round(view.near[1], 5)}`);
  if (view.radius) p.set("radius", String(Math.round(view.radius)));
  if (view.openNow) p.set("open", "1");
  if (view.order !== "name") p.set("order", view.order);
  return `?${p.toString()}`;
}

export function cameraForCommit(view: ViewState, live: { centre: LonLat; zoom: number; bearing: number } | null): ViewState {
  if (!live) return view;
  return { ...view, at: live.centre, zoom: live.zoom, bearing: live.bearing };
}

export function toggleSelection(current: readonly string[], id: string, known: ReadonlySet<string>): string[] {
  if (!known.has(id)) return [...current];
  return current.includes(id) ? current.filter((s) => s !== id) : [...current, id];
}

export function viewFromBbox(bbox: Bbox): Partial<ViewState> {
  return {
    at: [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2],
    zoom: bboxToZoom(bbox),
  };
}

export function bboxToZoom(bbox: Bbox, viewportPx = 512): number {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  const lonSpan = Math.max(1e-6, maxLon - minLon);
  const latSpanClamped = Math.max(1e-6, mercatorY(minLat) - mercatorY(maxLat));
  const zoomX = Math.log2((viewportPx * 360) / (lonSpan * 256));
  const zoomY = Math.log2((viewportPx * 360) / (latSpanClamped * 256));
  return clamp(Math.min(zoomX, zoomY), 2, 19);
}

function mercatorY(lat: number): number {
  const clamped = clamp(lat, -85.051129, 85.051129);
  const rad = (clamped * Math.PI) / 180;
  return Math.log(Math.tan(Math.PI / 4 + rad / 2));
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function bboxForCamera(centre: LonLat, zoom: number, widthPx = 800, heightPx = 600): Bbox {
  const degPerPx = 360 / (256 * 2 ** clamp(zoom, 2, 19));
  const halfW = ((widthPx / 2) * degPerPx) / Math.max(0.2, Math.cos((centre[1] * Math.PI) / 180));
  const halfH = (heightPx / 2) * degPerPx;
  return clampBbox([centre[0] - halfW, centre[1] - halfH, centre[0] + halfW, centre[1] + halfH]);
}

function round(n: number, places: number): number {
  const f = 10 ** places;
  return Math.round(n * f) / f;
}

function dedupe(list: readonly string[]): string[] {
  return [...new Set(list)];
}
