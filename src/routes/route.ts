/**
 * GET /route — stateless directions proxy (FOSSGIS Valhalla primary + OSRM
 * automatic failover).
 *
 * Deliberately NOT under src/routes/api/, and touches ZERO databases (no D1,
 * no KV). Normalised route responses are cached at the Cloudflare edge via
 * `caches.default` for 5 minutes to protect community routing infrastructure.
 */
import type { APIEvent } from "@solidjs/start/server";
import { distMetres } from "~/lib/geo";
import type { LonLat } from "~/lib/geo";
import {
  normaliseOsrm,
  normaliseValhalla,
  type RouteResponse,
  type TravelMode,
} from "~/lib/routing";

const USER_AGENT =
  "pampered.korg-e.com (dog-friendly directory; https://pampered.korg-e.com/)";
const MAX_DISTANCE_M = 500_000;
const CACHE_TTL_S = 300;
const UPSTREAM_TIMEOUT_MS = 8000;

function json(body: RouteResponse, status: number, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...extraHeaders,
    },
  });
}

function parseCoord(raw: string | null): LonLat | null {
  if (!raw) return null;
  const parts = raw.split(",").map(Number);
  if (parts.length !== 2) return null;
  const [lon, lat] = parts;
  if (
    lon == null ||
    lat == null ||
    !Number.isFinite(lon) ||
    !Number.isFinite(lat) ||
    lon < -11 ||
    lon > 3 ||
    lat < 49 ||
    lat > 61.5
  ) {
    return null;
  }
  return [lon, lat];
}

function parseMode(raw: string | null): TravelMode {
  if (raw === "cycle" || raw === "drive") return raw;
  return "walk";
}

function round4(n: number): string {
  return (Math.round(n * 10_000) / 10_000).toFixed(4);
}

async function fetchValhalla(from: LonLat, to: LonLat, mode: TravelMode): Promise<RouteResponse | null> {
  const costing = mode === "walk" ? "pedestrian" : mode === "cycle" ? "bicycle" : "auto";
  const res = await fetch("https://valhalla1.openstreetmap.de/route", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "user-agent": USER_AGENT,
      "x-client-id": "pampered.korg-e.com",
    },
    body: JSON.stringify({
      locations: [
        { lon: from[0], lat: from[1] },
        { lon: to[0], lat: to[1] },
      ],
      costing,
      alternates: 1,
      directions_options: { units: "kilometers", language: "en-GB" },
    }),
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  });
  if (!res.ok) return null;
  const data = await res.json();
  const routes = normaliseValhalla(data, mode);
  if (!routes.length) return null;
  return {
    ok: true,
    mode,
    provider: "valhalla",
    attribution: "Directions via OpenStreetMap / Valhalla (FOSSGIS)",
    routes,
  };
}

async function fetchOsrm(from: LonLat, to: LonLat, mode: TravelMode): Promise<RouteResponse | null> {
  const profile = mode === "walk" ? "foot" : mode === "cycle" ? "bike" : "car";
  const url =
    `https://routing.openstreetmap.de/routed-${profile}/route/v1/${profile}/` +
    `${from[0]},${from[1]};${to[0]},${to[1]}?overview=full&geometries=geojson&steps=true&alternatives=true`;
  const res = await fetch(url, {
    headers: {
      "user-agent": USER_AGENT,
      accept: "application/json",
    },
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  });
  if (!res.ok) return null;
  const data = await res.json();
  const routes = normaliseOsrm(data, mode);
  if (!routes.length) return null;
  return {
    ok: true,
    mode,
    provider: "osrm",
    attribution: "Directions via OpenStreetMap / OSRM (FOSSGIS)",
    routes,
  };
}

export async function GET(event: APIEvent): Promise<Response> {
  const url = new URL(event.request.url);
  const from = parseCoord(url.searchParams.get("from"));
  const to = parseCoord(url.searchParams.get("to"));
  const mode = parseMode(url.searchParams.get("mode"));

  if (!from || !to) {
    return json(
      { ok: false, error: "Valid start and destination coordinates within Great Britain are required." },
      400,
    );
  }

  const straightM = distMetres(from[1], from[0], to[1], to[0]);
  if (straightM > MAX_DISTANCE_M) {
    return json(
      { ok: false, error: "Routes over 500 km are not supported in-app." },
      400,
    );
  }

  if (straightM <= 5) {
    return json(
      {
        ok: true,
        mode,
        provider: "valhalla",
        attribution: "Directions via OpenStreetMap",
        routes: [
          {
            id: "arrived",
            summary: "You are already here",
            distanceM: Math.round(straightM),
            durationS: 0,
            geometry: [from, to],
            steps: [
              {
                instruction: "Arrive at your destination",
                street: "",
                distanceM: 0,
                durationS: 0,
                maneuver: "arrive",
                location: to,
                beginIndex: 0,
                endIndex: 1,
              },
            ],
            bbox: [
              Math.min(from[0], to[0]),
              Math.min(from[1], to[1]),
              Math.max(from[0], to[0]),
              Math.max(from[1], to[1]),
            ],
          },
        ],
      },
      200,
    );
  }

  const edgeCache = (globalThis.caches as unknown as { default?: Cache } | undefined)?.default;
  const cacheKeyUrl = new URL(url.origin);
  cacheKeyUrl.pathname = "/route";
  cacheKeyUrl.search = `?from=${round4(from[0])},${round4(from[1])}&to=${round4(to[0])},${round4(to[1])}&mode=${mode}`;
  const cacheReq = new Request(cacheKeyUrl.toString(), { method: "GET" });

  if (edgeCache) {
    try {
      const hit = await edgeCache.match(cacheReq);
      if (hit) {
        const cloned = new Response(hit.body, hit);
        cloned.headers.set("x-pampered-cache", "HIT");
        return cloned;
      }
    } catch {
      /* Cache API unavailable locally */
    }
  }

  let result: RouteResponse | null = null;
  try {
    result = await fetchValhalla(from, to, mode);
  } catch {
    result = null;
  }

  if (!result) {
    try {
      result = await fetchOsrm(from, to, mode);
    } catch {
      result = null;
    }
  }

  if (!result) {
    return json(
      {
        ok: false,
        error: "Routing servers are busy right now. Showing straight-line direction — try again in a moment.",
      },
      502,
      { "cache-control": "no-store" },
    );
  }

  const response = json(result, 200, {
    "cache-control": `public, max-age=${CACHE_TTL_S}`,
    "x-pampered-cache": "MISS",
  });

  if (edgeCache) {
    try {
      await edgeCache.put(cacheReq, response.clone());
    } catch {
      /* ignore cache write failures */
    }
  }

  return response;
}
