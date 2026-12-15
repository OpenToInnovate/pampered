/**
 * Pure client-side turn-by-turn navigation maths: route snapping, active step
 * tracking, off-route detection, dog pit-stop matching, and optional en-GB voice.
 */
import { distMetres } from "./geo";
import type { LonLat } from "./geo";
import type { RouteOption, RouteStep, TravelMode } from "./routing";
import type { PlaceRecord } from "./search";

export interface RouteProgress {
  nearestPoint: LonLat;
  distanceFromRouteM: number;
  segmentIndex: number;
  distanceAlongM: number;
  totalM: number;
  remainingM: number;
}

export interface ActiveStepState {
  stepIndex: number;
  currentStep: RouteStep;
  nextStep: RouteStep | null;
  distanceToNextManeuverM: number;
  remainingDurationS: number;
  arrived: boolean;
}

export interface RoutePitStop {
  place: PlaceRecord;
  distanceFromRouteM: number;
  distanceAlongM: number;
  kind: "water" | "bin" | "park";
}

export function projectOntoRoute(pos: LonLat, coords: readonly LonLat[]): RouteProgress {
  if (coords.length === 0) {
    return {
      nearestPoint: pos,
      distanceFromRouteM: 0,
      segmentIndex: 0,
      distanceAlongM: 0,
      totalM: 0,
      remainingM: 0,
    };
  }
  if (coords.length === 1) {
    const d = distMetres(pos[1], pos[0], coords[0]![1], coords[0]![0]);
    return {
      nearestPoint: coords[0]!,
      distanceFromRouteM: d,
      segmentIndex: 0,
      distanceAlongM: 0,
      totalM: 0,
      remainingM: d,
    };
  }

  const cosLat = Math.max(0.2, Math.cos((pos[1] * Math.PI) / 180));
  const mPerLon = 111_320 * cosLat;
  const mPerLat = 111_320;
  const px = pos[0] * mPerLon;
  const py = pos[1] * mPerLat;

  const cumDist: number[] = [0];
  for (let i = 0; i < coords.length - 1; i++) {
    const a = coords[i]!;
    const b = coords[i + 1]!;
    cumDist.push(cumDist[i]! + distMetres(a[1], a[0], b[1], b[0]));
  }
  const totalM = cumDist[cumDist.length - 1] ?? 0;

  let bestDist = Infinity;
  let bestSeg = 0;
  let bestPoint: LonLat = coords[0]!;
  let bestAlong = 0;

  for (let i = 0; i < coords.length - 1; i++) {
    const a = coords[i]!;
    const b = coords[i + 1]!;
    const ax = a[0] * mPerLon;
    const ay = a[1] * mPerLat;
    const bx = b[0] * mPerLon;
    const by = b[1] * mPerLat;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
    const cx = ax + t * dx;
    const cy = ay + t * dy;
    const d = Math.hypot(px - cx, py - cy);
    if (d < bestDist) {
      bestDist = d;
      bestSeg = i;
      bestPoint = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
      const segLen = (cumDist[i + 1] ?? 0) - (cumDist[i] ?? 0);
      bestAlong = (cumDist[i] ?? 0) + t * segLen;
    }
  }

  return {
    nearestPoint: bestPoint,
    distanceFromRouteM: bestDist,
    segmentIndex: bestSeg,
    distanceAlongM: bestAlong,
    totalM,
    remainingM: Math.max(0, totalM - bestAlong),
  };
}

export function activeStepFor(progress: RouteProgress, route: RouteOption): ActiveStepState {
  const steps = route.steps;
  if (!steps.length) {
    return {
      stepIndex: 0,
      currentStep: {
        instruction: "Head towards destination",
        street: "",
        distanceM: route.distanceM,
        durationS: route.durationS,
        maneuver: "depart",
        location: route.geometry[0] ?? [0, 0],
        beginIndex: 0,
        endIndex: Math.max(0, route.geometry.length - 1),
      },
      nextStep: null,
      distanceToNextManeuverM: progress.remainingM,
      remainingDurationS: route.durationS,
      arrived: progress.remainingM <= 25,
    };
  }

  let idx = 0;
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i]!;
    if (progress.segmentIndex >= s.beginIndex && progress.segmentIndex <= s.endIndex) {
      idx = i;
      break;
    }
    if (progress.segmentIndex > s.endIndex) idx = i;
  }

  const currentStep = steps[idx]!;
  const nextStep = steps[idx + 1] ?? null;
  const arrived = progress.remainingM <= 25;

  const target = nextStep?.location ?? route.geometry[route.geometry.length - 1] ?? currentStep.location;
  const distanceToNextManeuverM = arrived
    ? 0
    : Math.round(distMetres(progress.nearestPoint[1], progress.nearestPoint[0], target[1], target[0]));

  const frac = progress.totalM > 0 ? progress.remainingM / progress.totalM : 0;
  const remainingDurationS = arrived ? 0 : Math.round(route.durationS * Math.max(0, Math.min(1, frac)));

  return {
    stepIndex: idx,
    currentStep,
    nextStep,
    distanceToNextManeuverM,
    remainingDurationS,
    arrived,
  };
}

export function isOffRoute(distanceFromRouteM: number, mode: TravelMode): boolean {
  const threshold = mode === "drive" ? 70 : 45;
  return distanceFromRouteM > threshold;
}

export function findPitStopsAlongRoute(
  routeCoords: readonly LonLat[],
  places: readonly PlaceRecord[],
  maxDistanceM = 150,
): RoutePitStop[] {
  if (routeCoords.length < 2 || !places.length) return [];

  // Rough bbox prefilter (~0.003 deg ≈ 330m)
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  for (const [lon, lat] of routeCoords) {
    minLon = Math.min(minLon, lon);
    maxLon = Math.max(maxLon, lon);
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
  }
  const pad = 0.003;

  const hits: RoutePitStop[] = [];
  for (const place of places) {
    const kind = place.selections.includes("water-bowls")
      ? "water"
      : place.selections.includes("dog-bins")
        ? "bin"
        : place.selections.includes("dog-parks")
          ? "park"
          : null;
    if (!kind) continue;
    if (
      place.lon < minLon - pad ||
      place.lon > maxLon + pad ||
      place.lat < minLat - pad ||
      place.lat > maxLat + pad
    ) {
      continue;
    }

    const proj = projectOntoRoute([place.lon, place.lat], routeCoords);
    if (proj.distanceFromRouteM <= maxDistanceM) {
      hits.push({
        place,
        distanceFromRouteM: Math.round(proj.distanceFromRouteM),
        distanceAlongM: Math.round(proj.distanceAlongM),
        kind,
      });
    }
  }

  return hits.sort((a, b) => a.distanceAlongM - b.distanceAlongM).slice(0, 8);
}

export function speakInstruction(text: string): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "en-GB";
    utter.rate = 1.0;
    window.speechSynthesis.speak(utter);
  } catch {
    /* Speech synthesis unavailable */
  }
}
