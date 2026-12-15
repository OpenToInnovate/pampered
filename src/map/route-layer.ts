/**
 * MapLibre route, alternate route, endpoint, pit-stop and live GPS puck layers.
 */
import type { Map as MLMap } from "maplibre-gl";
import type { LonLat } from "~/lib/geo";
import type { RouteOption, TravelMode } from "~/lib/routing";

export interface RouteMapState {
  routes: RouteOption[];
  activeIndex: number;
  mode: TravelMode;
  origin: LonLat;
  destination: LonLat;
  pitStops?: { id: string; lat: number; lon: number; name: string | null }[];
}

export interface UserLocationState {
  coords: LonLat;
  accuracyM: number;
  heading?: number | null;
}

const ROUTE_SRC = "pampered-route";
const ALT_SRC = "pampered-route-alt";
const ENDPOINTS_SRC = "pampered-route-endpoints";
const PITSTOPS_SRC = "pampered-route-pitstops";
const USER_SRC = "pampered-user-loc";

const MODE_COLOURS: Record<TravelMode, string> = {
  walk: "#a85630",
  cycle: "#1d7a5e",
  drive: "#1d5fa8",
};

const EMPTY_FC = { type: "FeatureCollection" as const, features: [] };

export function addRouteLayers(map: MLMap, beforeLayer?: string): void {
  const addSource = (id: string) => {
    if (!map.getSource(id)) {
      map.addSource(id, { type: "geojson", data: EMPTY_FC });
    }
  };
  addSource(ALT_SRC);
  addSource(ROUTE_SRC);
  addSource(PITSTOPS_SRC);
  addSource(ENDPOINTS_SRC);
  addSource(USER_SRC);

  const add = (layer: Parameters<MLMap["addLayer"]>[0]) => {
    if (map.getLayer(layer.id)) return;
    if (beforeLayer && map.getLayer(beforeLayer)) map.addLayer(layer, beforeLayer);
    else map.addLayer(layer);
  };

  add({
    id: "pampered-route-alt-line",
    type: "line",
    source: ALT_SRC,
    layout: { "line-join": "round", "line-cap": "round" },
    paint: {
      "line-color": "#78716c",
      "line-width": 4.5,
      "line-opacity": 0.65,
      "line-dasharray": [2, 1.5],
    },
  });

  add({
    id: "pampered-route-casing",
    type: "line",
    source: ROUTE_SRC,
    layout: { "line-join": "round", "line-cap": "round" },
    paint: {
      "line-color": "#ffffff",
      "line-width": 9,
      "line-opacity": 0.95,
    },
  });

  add({
    id: "pampered-route-line",
    type: "line",
    source: ROUTE_SRC,
    layout: { "line-join": "round", "line-cap": "round" },
    paint: {
      "line-color": ["coalesce", ["get", "colour"], "#a85630"],
      "line-width": 5.5,
      "line-opacity": 0.95,
    },
  });

  add({
    id: "pampered-route-pitstops-ring",
    type: "circle",
    source: PITSTOPS_SRC,
    paint: {
      "circle-radius": 11,
      "circle-color": "transparent",
      "circle-stroke-color": "#2E6BC5",
      "circle-stroke-width": 2.5,
    },
  });

  add({
    id: "pampered-route-endpoints-circle",
    type: "circle",
    source: ENDPOINTS_SRC,
    paint: {
      "circle-radius": ["match", ["get", "role"], "origin", 7, 9],
      "circle-color": ["match", ["get", "role"], "origin", "#2e7d5b", "#a85630"],
      "circle-stroke-color": "#ffffff",
      "circle-stroke-width": 2.5,
    },
  });

  add({
    id: "pampered-user-accuracy",
    type: "circle",
    source: USER_SRC,
    paint: {
      "circle-radius": ["coalesce", ["get", "radiusPx"], 18],
      "circle-color": "#1d5fa8",
      "circle-opacity": 0.16,
      "circle-stroke-color": "#1d5fa8",
      "circle-stroke-opacity": 0.35,
      "circle-stroke-width": 1,
    },
  });

  add({
    id: "pampered-user-dot",
    type: "circle",
    source: USER_SRC,
    paint: {
      "circle-radius": 8,
      "circle-color": "#1d5fa8",
      "circle-stroke-color": "#ffffff",
      "circle-stroke-width": 2.5,
    },
  });
}

export function updateRouteLayers(map: MLMap, state: RouteMapState | null): void {
  const routeSrc = map.getSource(ROUTE_SRC) as import("maplibre-gl").GeoJSONSource | undefined;
  const altSrc = map.getSource(ALT_SRC) as import("maplibre-gl").GeoJSONSource | undefined;
  const endSrc = map.getSource(ENDPOINTS_SRC) as import("maplibre-gl").GeoJSONSource | undefined;
  const pitSrc = map.getSource(PITSTOPS_SRC) as import("maplibre-gl").GeoJSONSource | undefined;

  if (!routeSrc || !altSrc || !endSrc || !pitSrc) return;

  if (!state || !state.routes.length) {
    routeSrc.setData(EMPTY_FC);
    altSrc.setData(EMPTY_FC);
    endSrc.setData(EMPTY_FC);
    pitSrc.setData(EMPTY_FC);
    return;
  }

  const active = state.routes[state.activeIndex] ?? state.routes[0]!;
  const colour = MODE_COLOURS[state.mode] ?? "#a85630";

  if (map.getLayer("pampered-route-line")) {
    map.setPaintProperty(
      "pampered-route-line",
      "line-dasharray",
      active.straightLine ? [2, 2] : [1, 0],
    );
  }

  routeSrc.setData({
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { colour },
        geometry: { type: "LineString", coordinates: active.geometry },
      },
    ],
  });

  altSrc.setData({
    type: "FeatureCollection",
    features: state.routes
      .map((r, index) => ({ r, index }))
      .filter(({ index }) => index !== state.activeIndex)
      .map(({ r, index }) => ({
        type: "Feature" as const,
        properties: { index },
        geometry: { type: "LineString" as const, coordinates: r.geometry },
      })),
  });

  endSrc.setData({
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { role: "origin" },
        geometry: { type: "Point", coordinates: state.origin },
      },
      {
        type: "Feature",
        properties: { role: "destination" },
        geometry: { type: "Point", coordinates: state.destination },
      },
    ],
  });

  pitSrc.setData({
    type: "FeatureCollection",
    features: (state.pitStops ?? []).map((p) => ({
      type: "Feature" as const,
      properties: { id: p.id, name: p.name ?? "" },
      geometry: { type: "Point" as const, coordinates: [p.lon, p.lat] },
    })),
  });
}

export function updateUserLocationLayer(map: MLMap, loc: UserLocationState | null): void {
  const src = map.getSource(USER_SRC) as import("maplibre-gl").GeoJSONSource | undefined;
  if (!src) return;
  if (!loc) {
    src.setData(EMPTY_FC);
    return;
  }
  const zoom = map.getZoom();
  const mPerPx = (156543.03392 * Math.cos((loc.coords[1] * Math.PI) / 180)) / 2 ** zoom;
  const radiusPx = Math.max(12, Math.min(48, (loc.accuracyM || 15) / Math.max(0.5, mPerPx)));
  src.setData({
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { radiusPx, heading: loc.heading ?? null },
        geometry: { type: "Point", coordinates: loc.coords },
      },
    ],
  });
}
