/**
 * Shared types, polyline6 decoder, and response normalisers for in-app
 * turn-by-turn directions (FOSSGIS Valhalla primary + FOSSGIS OSRM failover).
 */
import { bboxOfPoints, distMetres } from "./geo";
import type { Bbox, LonLat } from "./geo";

export type TravelMode = "walk" | "cycle" | "drive";

export type ManeuverType =
  | "depart"
  | "arrive"
  | "straight"
  | "slight-left"
  | "left"
  | "sharp-left"
  | "slight-right"
  | "right"
  | "sharp-right"
  | "uturn"
  | "roundabout"
  | "ferry"
  | "keep-left"
  | "keep-right";

export interface RouteStep {
  instruction: string;
  street: string;
  distanceM: number;
  durationS: number;
  maneuver: ManeuverType;
  location: LonLat;
  beginIndex: number;
  endIndex: number;
}

export interface RouteOption {
  id: string;
  summary: string;
  distanceM: number;
  durationS: number;
  geometry: LonLat[];
  steps: RouteStep[];
  bbox: Bbox;
  straightLine?: boolean;
}

export type RouteResponse =
  | {
      ok: true;
      mode: TravelMode;
      provider: "valhalla" | "osrm" | "straight-line";
      attribution: string;
      routes: RouteOption[];
    }
  | {
      ok: false;
      error: string;
    };

export const MODE_LABELS: Record<TravelMode, string> = {
  walk: "Walk",
  cycle: "Cycle",
  drive: "Drive",
};

/**
 * Decode a Valhalla precision-6 encoded polyline string (`[lat, lon]`) into
 * GeoJSON `[lon, lat]` coordinates.
 */
export function decodePolyline6(encoded: string): LonLat[] {
  const coords: LonLat[] = [];
  let index = 0;
  let lat = 0;
  let lon = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLon = result & 1 ? ~(result >> 1) : result >> 1;
    lon += dLon;

    coords.push([lon / 1e6, lat / 1e6]);
  }
  return coords;
}

function mapValhallaManeuver(typeNum: number | undefined): ManeuverType {
  switch (typeNum) {
    case 1:
    case 2:
    case 3:
      return "depart";
    case 4:
    case 5:
    case 6:
      return "arrive";
    case 7:
    case 8:
      return "straight";
    case 9:
      return "slight-right";
    case 10:
      return "right";
    case 11:
      return "sharp-right";
    case 12:
    case 13:
      return "uturn";
    case 14:
      return "sharp-left";
    case 15:
      return "left";
    case 16:
      return "slight-left";
    case 17:
    case 18:
    case 20:
    case 22:
    case 24:
      return "keep-right";
    case 19:
    case 21:
    case 23:
    case 25:
      return "keep-left";
    case 26:
    case 27:
      return "roundabout";
    case 28:
    case 29:
      return "ferry";
    default:
      return "straight";
  }
}

interface ValhallaTripLike {
  legs?: {
    shape?: string;
    summary?: { length?: number; time?: number };
    maneuvers?: {
      type?: number;
      instruction?: string;
      street_names?: string[];
      length?: number;
      time?: number;
      begin_shape_index?: number;
      end_shape_index?: number;
    }[];
  }[];
  summary?: { length?: number; time?: number };
}

function convertValhallaTrip(trip: ValhallaTripLike, idx: number): RouteOption | null {
  const leg = trip.legs?.[0];
  if (!leg?.shape) return null;
  const geometry = decodePolyline6(leg.shape);
  if (geometry.length < 2) return null;

  const steps: RouteStep[] = (leg.maneuvers ?? []).map((m) => {
    const bi = Math.min(geometry.length - 1, Math.max(0, m.begin_shape_index ?? 0));
    const ei = Math.min(geometry.length - 1, Math.max(bi, m.end_shape_index ?? bi));
    return {
      instruction: (m.instruction ?? "Continue").replace(/\.$/, ""),
      street: m.street_names?.[0] ?? "",
      distanceM: Math.round((m.length ?? 0) * 1000),
      durationS: Math.round(m.time ?? 0),
      maneuver: mapValhallaManeuver(m.type),
      location: geometry[bi]!,
      beginIndex: bi,
      endIndex: ei,
    };
  });

  const mainStreet = steps.find((s) => s.street)?.street;
  const distanceM = Math.round((trip.summary?.length ?? leg.summary?.length ?? 0) * 1000);
  const durationS = Math.round(trip.summary?.time ?? leg.summary?.time ?? 0);

  return {
    id: `route-${idx}`,
    summary: mainStreet ? `Via ${mainStreet}` : `Route ${idx + 1}`,
    distanceM,
    durationS,
    geometry,
    steps,
    bbox: bboxOfPoints(geometry),
  };
}

export function normaliseValhalla(raw: unknown, _mode: TravelMode): RouteOption[] {
  const data = raw as { trip?: ValhallaTripLike; alternates?: { trip?: ValhallaTripLike }[] } | null;
  if (!data?.trip) return [];
  const trips: ValhallaTripLike[] = [data.trip];
  for (const alt of data.alternates ?? []) {
    if (alt?.trip) trips.push(alt.trip);
  }
  return trips
    .map((t, i) => convertValhallaTrip(t, i))
    .filter((r): r is RouteOption => r !== null);
}

function mapOsrmManeuver(type?: string, modifier?: string): ManeuverType {
  if (type === "depart") return "depart";
  if (type === "arrive") return "arrive";
  if (type === "roundabout" || type === "rotary" || type === "exit roundabout") return "roundabout";
  if (modifier === "uturn") return "uturn";
  if (modifier === "sharp left") return "sharp-left";
  if (modifier === "left") return "left";
  if (modifier === "slight left") return "slight-left";
  if (modifier === "sharp right") return "sharp-right";
  if (modifier === "right") return "right";
  if (modifier === "slight right") return "slight-right";
  if (type === "fork" && modifier?.includes("left")) return "keep-left";
  if (type === "fork" && modifier?.includes("right")) return "keep-right";
  return "straight";
}

interface OsrmStepLike {
  name?: string;
  distance?: number;
  duration?: number;
  geometry?: { coordinates?: LonLat[] };
  maneuver?: {
    type?: string;
    modifier?: string;
    location?: LonLat;
    exit?: number;
  };
}

function formatOsrmInstruction(step: OsrmStepLike): string {
  const type = step.maneuver?.type ?? "";
  const mod = step.maneuver?.modifier ?? "";
  const street = step.name?.trim() || "";
  const onto = street ? ` onto ${street}` : "";

  if (type === "depart") return street ? `Start on ${street}` : "Head towards destination";
  if (type === "arrive") return "Arrive at your destination";
  if (type === "roundabout" || type === "rotary") {
    const exit = step.maneuver?.exit;
    const ord = exit ? `${exit}${exit === 1 ? "st" : exit === 2 ? "nd" : exit === 3 ? "rd" : "th"}` : "next";
    return `At the roundabout, take the ${ord} exit${onto}`;
  }
  if (mod === "uturn") return `Make a U-turn${onto}`;
  if (type === "turn" || type === "end of road" || type === "new name" || type === "fork") {
    if (mod === "left" || mod === "right") return `Turn ${mod}${onto}`;
    if (mod === "slight left" || mod === "slight right") return `Keep ${mod.replace("slight ", "")}${onto}`;
    if (mod === "sharp left" || mod === "sharp right") return `Turn ${mod}${onto}`;
  }
  if (type === "continue" && (mod === "left" || mod === "right")) {
    return `Turn ${mod}${onto}`;
  }
  return street ? `Continue on ${street}` : "Continue straight";
}

function closestIndex(coords: readonly LonLat[], target: LonLat, fromIdx: number): number {
  let bestIdx = fromIdx;
  let bestD = Infinity;
  for (let i = fromIdx; i < coords.length; i++) {
    const d = Math.hypot(coords[i]![0] - target[0], coords[i]![1] - target[1]);
    if (d < bestD) {
      bestD = d;
      bestIdx = i;
    } else if (d > bestD * 4 && i > fromIdx + 5) {
      break;
    }
  }
  return bestIdx;
}

export function normaliseOsrm(raw: unknown, _mode: TravelMode): RouteOption[] {
  const data = raw as {
    code?: string;
    routes?: {
      distance?: number;
      duration?: number;
      geometry?: { coordinates?: LonLat[] };
      legs?: { summary?: string; steps?: OsrmStepLike[] }[];
    }[];
  } | null;

  if (!data?.routes?.length) return [];

  return data.routes
    .map((route, idx) => {
      const geometry = route.geometry?.coordinates ?? [];
      if (geometry.length < 2) return null;
      const leg = route.legs?.[0];
      let cursor = 0;
      const rawSteps = leg?.steps ?? [];
      const steps: RouteStep[] = rawSteps.map((s, si) => {
        const loc = s.maneuver?.location ?? geometry[cursor]!;
        const bi = closestIndex(geometry, loc, cursor);
        cursor = bi;
        const nextLoc = rawSteps[si + 1]?.maneuver?.location;
        const ei = nextLoc ? closestIndex(geometry, nextLoc, bi) : geometry.length - 1;
        return {
          instruction: formatOsrmInstruction(s),
          street: s.name?.trim() ?? "",
          distanceM: Math.round(s.distance ?? 0),
          durationS: Math.round(s.duration ?? 0),
          maneuver: mapOsrmManeuver(s.maneuver?.type, s.maneuver?.modifier),
          location: loc,
          beginIndex: bi,
          endIndex: Math.max(bi, ei),
        };
      });

      const summaryName = leg?.summary?.trim();
      return {
        id: `route-${idx}`,
        summary: summaryName ? `Via ${summaryName}` : `Route ${idx + 1}`,
        distanceM: Math.round(route.distance ?? 0),
        durationS: Math.round(route.duration ?? 0),
        geometry,
        steps,
        bbox: bboxOfPoints(geometry),
      };
    })
    .filter((r): r is RouteOption => r !== null);
}

const COMPASS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"] as const;

export function bearingDegrees(from: LonLat, to: LonLat): number {
  const lat1 = (from[1] * Math.PI) / 180;
  const lat2 = (to[1] * Math.PI) / 180;
  const dLon = ((to[0] - from[0]) * Math.PI) / 180;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export function compassDirection(deg: number): string {
  return COMPASS[Math.round(deg / 45) % 8] ?? "north";
}

export function straightLineFallback(from: LonLat, to: LonLat, mode: TravelMode): RouteOption {
  const distanceM = Math.round(distMetres(from[1], from[0], to[1], to[0]));
  const speedMs = mode === "walk" ? 1.33 : mode === "cycle" ? 4.2 : 11.1;
  const durationS = Math.max(15, Math.round(distanceM / speedMs));
  const deg = bearingDegrees(from, to);
  const dir = compassDirection(deg);
  return {
    id: "straight-line",
    summary: "Direct line (routing servers busy)",
    distanceM,
    durationS,
    geometry: [from, to],
    steps: [
      {
        instruction: `Head ${dir} toward destination`,
        street: "",
        distanceM,
        durationS,
        maneuver: "depart",
        location: from,
        beginIndex: 0,
        endIndex: 1,
      },
      {
        instruction: "Arrive at destination",
        street: "",
        distanceM: 0,
        durationS: 0,
        maneuver: "arrive",
        location: to,
        beginIndex: 1,
        endIndex: 1,
      },
    ],
    bbox: bboxOfPoints([from, to]),
    straightLine: true,
  };
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "1 min";
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem ? `${h} h ${rem} min` : `${h} h`;
}

export function formatArrivalTime(seconds: number, now: Date = new Date()): string {
  const arrival = new Date(now.getTime() + Math.max(0, seconds) * 1000);
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(arrival);
}
