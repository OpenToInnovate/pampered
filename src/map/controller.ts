/**
 * The MapLibre controller. No framework, no JSX, no Solid.
 *
 * Renders the minimalistic storybook basemap (`cartoony.ts`), cartoon
 * game-location shop pins (`game-pins.ts`), realistic London transit station
 * badges (`tube.ts`), and storybook walking trails (`route-layer.ts`).
 */
import type { Bbox, LonLat } from "~/lib/geo";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import type { ExpressionSpecification } from "maplibre-gl";
import { applyCartoonyStyle } from "./cartoony";
import {
  CLUSTER_SIZE,
  FOOD_DRINK_GLYPHS,
  PIN_HEIGHT,
  PIN_WIDTH,
  clusterBadgeSvg,
  gamePinSvg,
  inferFoodDrinkGlyph,
} from "./game-pins";
import { isIconName } from "./icons";
import { svgToImage } from "./raster";
import {
  addTubeLayers,
  TUBE_ICONS_LAYER,
  TUBE_LABELS_LAYER,
  type TubeData,
  type TubeStation,
} from "./tube";
import {
  addRouteLayers,
  updateRouteLayers,
  updateUserLocationLayer,
  type RouteMapState,
  type UserLocationState,
} from "./route-layer";

// Liberty carries the OpenMapTiles `poi` layer for airports cleanly.
export const MAP_STYLE = "https://tiles.openfreemap.org/styles/liberty";

export interface Camera {
  centre: LonLat;
  zoom: number;
  bearing: number;
  pitch: number;
}

export interface PinFeature {
  type: "Feature";
  properties: {
    id: string;
    /** Selection id. Drives the pin colour & category glyph. */
    primary: string;
    /** Optional sub-glyph for food-drink venues (`pint`, `cup`, `glass`, `cone`, `fork`). */
    glyph?: string;
    name: string | null;
    /** True when the venue has confirmed perks (water bowl, treats, dog menu, verified). */
    featured?: boolean;
    /** Vet provider brand id when present (e.g. `creature-comforts`). */
    vetProvider?: string | null;
  };
  geometry: { type: "Point"; coordinates: LonLat };
}

export interface SelectionStyle {
  id: string;
  colour: string;
  icon: string;
}

export interface ControllerEvents {
  onMoveEnd: (bbox: Bbox, camera: Camera) => void;
  onSelect: (id: string | null) => void;
  onSelectStation?: (station: TubeStation | null) => void;
  onFailed: (reason: string) => void;
  onReady: () => void;
  onPickPoint?: (coords: LonLat) => void;
  onSelectAltRoute?: (index: number) => void;
  onUserDrag?: () => void;
}

type Maplibre = typeof import("maplibre-gl");
type MLMap = import("maplibre-gl").Map;

const CLUSTER_SOURCE_ID = "pampered";
const SELECTED_SOURCE_ID = "pampered-selected";

/** WebGL2 specifically; fallback SVG map serves devices without it. */
export function webgl2Ok(): boolean {
  try {
    const canvas = document.createElement("canvas");
    return !!canvas.getContext("webgl2");
  } catch {
    return false;
  }
}

function cameraOf(map: MLMap): Camera {
  const c = map.getCenter();
  return {
    centre: [c.lng, c.lat],
    zoom: map.getZoom(),
    bearing: map.getBearing(),
    pitch: map.getPitch(),
  };
}

function bboxOf(map: MLMap): Bbox {
  const b = map.getBounds();
  return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
}

const DOG_LAYER_ORDER = [
  "pampered-clusters",
  "pampered-cluster-count",
  "pampered-pins",
  "pampered-pin-labels",
  "pampered-selected-pulse",
  "pampered-selected-pin",
] as const;

function raiseDogLayers(map: MLMap): void {
  for (const id of DOG_LAYER_ORDER) {
    if (map.getLayer(id)) map.moveLayer(id);
  }
}

function foodDrinkSpriteExpr(suffix: "" | "-star" | "-sel"): unknown[] {
  const expr: unknown[] = ["match", ["get", "glyph"]];
  for (const g of FOOD_DRINK_GLYPHS) {
    expr.push(g, `pampered-pin-food-drink-${g}${suffix}`);
  }
  expr.push(`pampered-pin-food-drink${suffix}`);
  return expr;
}

function pinImageExpression(
  styles: SelectionStyle[],
  selectedOnly = false,
): ExpressionSpecification {
  if (!styles.length) {
    return (selectedOnly
      ? "pampered-pin-unknown-sel"
      : "pampered-pin-unknown") as unknown as ExpressionSpecification;
  }
  const hasFoodDrink = styles.some((s) => s.id === "food-drink");
  if (selectedOnly) {
    const expr: unknown[] = ["match", ["get", "primary"]];
    for (const s of styles) {
      expr.push(
        s.id,
        s.id === "food-drink" && hasFoodDrink
          ? foodDrinkSpriteExpr("-sel")
          : `pampered-pin-${s.id}-sel`,
      );
    }
    expr.push("pampered-pin-unknown-sel");
    return [
      "case",
      ["==", ["get", "vetProvider"], "creature-comforts"],
      "pampered-pin-cc-sel",
      expr,
    ] as unknown as ExpressionSpecification;
  }
  const regular: unknown[] = ["match", ["get", "primary"]];
  const starred: unknown[] = ["match", ["get", "primary"]];
  for (const s of styles) {
    regular.push(
      s.id,
      s.id === "food-drink" && hasFoodDrink ? foodDrinkSpriteExpr("") : `pampered-pin-${s.id}`,
    );
    starred.push(
      s.id,
      s.id === "food-drink" && hasFoodDrink
        ? foodDrinkSpriteExpr("-star")
        : `pampered-pin-${s.id}-star`,
    );
  }
  regular.push("pampered-pin-unknown");
  starred.push("pampered-pin-unknown-star");
  return [
    "case",
    ["==", ["get", "vetProvider"], "creature-comforts"],
    "pampered-pin-cc",
    ["boolean", ["get", "featured"], false],
    starred,
    regular,
  ] as unknown as ExpressionSpecification;
}

export interface MapHandle {
  setAllFeatures: (features: PinFeature[]) => void;
  setActiveSelections: (ids: readonly string[]) => void;
  setSelected: (id: string | null) => void;
  setTube: (data: TubeData) => void;
  setRoute: (
    state: RouteMapState | null,
    fit?: { padding: { top: number; bottom: number; left: number; right: number } },
  ) => void;
  setUserLocation: (loc: UserLocationState | null, follow?: boolean) => void;
  setPickPointMode: (active: boolean) => void;
  flyToCamera: (camera: Camera, opts?: { duration?: number }) => void;
  getCamera: () => Camera | null;
  getBbox: () => Bbox | null;
  resize: () => void;
  destroy: () => void;
}

export async function createMap(
  container: HTMLElement,
  initial: Camera,
  styles: SelectionStyle[],
  events: ControllerEvents,
): Promise<MapHandle | null> {
  if (!webgl2Ok()) {
    events.onFailed("no webgl2");
    return null;
  }

  let ml: Maplibre;
  try {
    ml = await import("maplibre-gl");
    ml.setWorkerUrl(workerUrl);
    await import("maplibre-gl/dist/maplibre-gl.css");
  } catch {
    events.onFailed("maplibre failed to load");
    return null;
  }

  const reducedMotion =
    typeof window !== "undefined" &&
    !!window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

  let map: MLMap;
  try {
    map = new ml.Map({
      container,
      style: MAP_STYLE,
      center: initial.centre,
      zoom: initial.zoom,
      bearing: initial.bearing,
      pitch: 0,
      minZoom: 3,
      maxZoom: 18,
      maxPitch: 0,
      attributionControl: { compact: true },
      cooperativeGestures: false,
      dragRotate: false,
      touchPitch: false,
      touchZoomRotate: true,
      fadeDuration: reducedMotion ? 0 : 280,
      crossSourceCollisions: true,
    });
  } catch {
    events.onFailed("map construction failed");
    return null;
  }

  map.addControl(
    new ml.NavigationControl({ visualizePitch: false, showCompass: false }),
    "bottom-right",
  );
  map.addControl(
    new ml.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, showUserLocation: true }),
    "bottom-right",
  );

  let destroyed = false;
  let styleReady = false;
  let allFeatures: PinFeature[] = [];
  let activeIds: readonly string[] = styles.map((s) => s.id);
  let selectedId: string | null = null;
  let pickPointActive = false;
  let pulseRaf = 0;
  const stationById = new Map<string, TubeStation>();

  const existingLayers = (...ids: string[]) => ids.filter((id) => Boolean(map.getLayer(id)));

  const stopPulse = () => {
    if (pulseRaf) {
      cancelAnimationFrame(pulseRaf);
      pulseRaf = 0;
    }
  };

  const syncPulse = () => {
    stopPulse();
    if (destroyed || !selectedId || !map.getLayer("pampered-selected-pulse")) return;
    if (reducedMotion) {
      map.setPaintProperty("pampered-selected-pulse", "circle-radius", 22);
      map.setPaintProperty("pampered-selected-pulse", "circle-opacity", 0.3);
      map.setPaintProperty("pampered-selected-pulse", "circle-stroke-opacity", 0.75);
      return;
    }
    const start = performance.now();
    const tick = (now: number) => {
      if (destroyed || !selectedId || !map.getLayer("pampered-selected-pulse")) {
        pulseRaf = 0;
        return;
      }
      const t = ((now - start) % 1500) / 1500;
      const ease = 1 - (1 - t) * (1 - t);
      map.setPaintProperty("pampered-selected-pulse", "circle-radius", 12 + ease * 20);
      map.setPaintProperty("pampered-selected-pulse", "circle-opacity", 0.42 * (1 - ease));
      map.setPaintProperty("pampered-selected-pulse", "circle-stroke-opacity", 0.9 * (1 - ease));
      pulseRaf = requestAnimationFrame(tick);
    };
    pulseRaf = requestAnimationFrame(tick);
  };

  const applyFeatures = () => {
    if (destroyed) return;
    const source = map.getSource(CLUSTER_SOURCE_ID) as import("maplibre-gl").GeoJSONSource | undefined;
    if (!source) return;
    const active = new Set(activeIds);
    const filtered = activeIds.length
      ? allFeatures.filter((f) => active.has(f.properties.primary))
      : [];
    source.setData({ type: "FeatureCollection", features: filtered });
  };

  const applySelected = () => {
    if (destroyed) return;
    const source = map.getSource(SELECTED_SOURCE_ID) as
      | import("maplibre-gl").GeoJSONSource
      | undefined;
    if (!source) return;
    const feature = selectedId ? allFeatures.find((f) => f.properties.id === selectedId) : undefined;
    source.setData({
      type: "FeatureCollection",
      features: feature ? [feature] : [],
    });
    syncPulse();
  };

  map.on("webglcontextlost", () => events.onFailed("webglcontextlost"));
  map.on("error", (e) => {
    const src = (e as { sourceId?: string }).sourceId ?? "";
    if (!styleReady && !src) events.onFailed("style failed");
  });

  map.on("dragstart", () => {
    if (!destroyed) events.onUserDrag?.();
  });

  map.on("moveend", () => {
    if (destroyed) return;
    events.onMoveEnd(bboxOf(map), cameraOf(map));
  });

  const handlePinClick = (e: import("maplibre-gl").MapLayerMouseEvent) => {
    if (pickPointActive) return;
    const feature = e.features?.[0];
    const id = feature?.properties?.["id"];
    events.onSelect(typeof id === "string" ? id : null);
  };
  map.on("click", "pampered-pins", handlePinClick);
  map.on("click", "pampered-selected-pin", handlePinClick);

  const handleStationClick = (e: import("maplibre-gl").MapLayerMouseEvent) => {
    if (pickPointActive) return;
    const shopLayers = existingLayers("pampered-pins", "pampered-selected-pin", "pampered-clusters");
    if (shopLayers.length && map.queryRenderedFeatures(e.point, { layers: shopLayers }).length) {
      return;
    }
    const rawId = e.features?.[0]?.properties?.["id"];
    const station = typeof rawId === "string" ? (stationById.get(rawId) ?? null) : null;
    if (station) events.onSelectStation?.(station);
  };
  map.on("click", TUBE_ICONS_LAYER, handleStationClick);
  map.on("click", TUBE_LABELS_LAYER, handleStationClick);

  map.on("click", "pampered-clusters", async (e) => {
    if (pickPointActive) return;
    const features = map.queryRenderedFeatures(e.point, { layers: ["pampered-clusters"] });
    const clusterId = features[0]?.properties?.["cluster_id"];
    const source = map.getSource(CLUSTER_SOURCE_ID) as
      | import("maplibre-gl").GeoJSONSource
      | undefined;
    if (clusterId == null || !source) return;
    try {
      const zoom = await source.getClusterExpansionZoom(Number(clusterId));
      const coords = (features[0]?.geometry as { coordinates?: LonLat } | undefined)?.coordinates;
      if (coords) map.easeTo({ center: coords, zoom, duration: reducedMotion ? 0 : 400 });
    } catch {
      // Unexpandable cluster stays silent; next tap handles it.
    }
  });

  map.on("click", "pampered-route-alt-line", (e) => {
    if (pickPointActive) return;
    const index = e.features?.[0]?.properties?.["index"];
    if (typeof index === "number") events.onSelectAltRoute?.(index);
  });

  map.on("click", (e) => {
    if (pickPointActive) {
      events.onPickPoint?.([e.lngLat.lng, e.lngLat.lat]);
      return;
    }
    const layers = existingLayers(
      "pampered-pins",
      "pampered-selected-pin",
      "pampered-clusters",
      "pampered-route-alt-line",
      TUBE_ICONS_LAYER,
      TUBE_LABELS_LAYER,
    );
    const hits = layers.length ? map.queryRenderedFeatures(e.point, { layers }) : [];
    if (!hits.length) {
      events.onSelect(null);
      events.onSelectStation?.(null);
    }
  });

  for (const interactiveLayer of [
    "pampered-pins",
    "pampered-selected-pin",
    "pampered-clusters",
    "pampered-route-alt-line",
    TUBE_ICONS_LAYER,
    TUBE_LABELS_LAYER,
  ]) {
    map.on("mouseenter", interactiveLayer, () => {
      if (!pickPointActive) map.getCanvas().style.cursor = "pointer";
    });
    map.on("mouseleave", interactiveLayer, () => {
      map.getCanvas().style.cursor = pickPointActive ? "crosshair" : "";
    });
  }

  const registerPinSprite = async (
    id: string,
    colour: string,
    icon: string,
    opts?: { selected?: boolean; starred?: boolean; iconColour?: string; outlineColour?: string },
  ) => {
    if (map.hasImage(id)) return;
    try {
      const bitmap = await svgToImage(gamePinSvg(colour, icon, opts), PIN_WIDTH, PIN_HEIGHT);
      if (!destroyed) map.addImage(id, bitmap, { pixelRatio: 2 });
    } catch {
      // Skip individual sprite if decode fails.
    }
  };

  const loaded = await new Promise<boolean>((resolve) => {
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    const timer = setTimeout(() => {
      events.onFailed("style timeout");
      done(false);
    }, 20_000);
    map.once("load", async () => {
      clearTimeout(timer);
      styleReady = true;
      try {
        applyCartoonyStyle(map);

        map.addSource(CLUSTER_SOURCE_ID, {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
          cluster: true,
          clusterMaxZoom: 13,
          clusterRadius: 38,
        });
        map.addSource(SELECTED_SOURCE_ID, {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        });

        addRouteLayers(map);

        // Register cluster medallions
        for (const tier of ["sm", "md", "lg"] as const) {
          const imgId = `pampered-cluster-${tier}`;
          if (!map.hasImage(imgId)) {
            const bitmap = await svgToImage(clusterBadgeSvg(tier), CLUSTER_SIZE, CLUSTER_SIZE);
            if (!destroyed) map.addImage(imgId, bitmap, { pixelRatio: 2 });
          }
        }

        // Register cartoon game pins + perk stars + selected hero pins + Creature Comforts brand pins
        await registerPinSprite("pampered-pin-unknown", "#6B7280", "paw");
        await registerPinSprite("pampered-pin-unknown-star", "#6B7280", "paw", { starred: true });
        await registerPinSprite("pampered-pin-unknown-sel", "#6B7280", "paw", { selected: true });
        await registerPinSprite("pampered-pin-cc", "#E8D5FF", "cross", {
          iconColour: "#4A1D7A",
          outlineColour: "#4A1D7A",
          starred: true,
        });
        await registerPinSprite("pampered-pin-cc-sel", "#E8D5FF", "cross", {
          iconColour: "#4A1D7A",
          outlineColour: "#4A1D7A",
          selected: true,
        });

        await Promise.all(
          styles.flatMap((s) => {
            const icon = s.icon && isIconName(s.icon) ? s.icon : "paw";
            const base = [
              registerPinSprite(`pampered-pin-${s.id}`, s.colour, icon),
              registerPinSprite(`pampered-pin-${s.id}-star`, s.colour, icon, { starred: true }),
              registerPinSprite(`pampered-pin-${s.id}-sel`, s.colour, icon, { selected: true }),
            ];
            if (s.id === "food-drink") {
              for (const g of FOOD_DRINK_GLYPHS) {
                base.push(
                  registerPinSprite(`pampered-pin-food-drink-${g}`, s.colour, g),
                  registerPinSprite(`pampered-pin-food-drink-${g}-star`, s.colour, g, {
                    starred: true,
                  }),
                  registerPinSprite(`pampered-pin-food-drink-${g}-sel`, s.colour, g, {
                    selected: true,
                  }),
                );
              }
            }
            return base;
          }),
        );

        map.addLayer({
          id: "pampered-clusters",
          type: "symbol",
          source: CLUSTER_SOURCE_ID,
          filter: ["has", "point_count"],
          layout: {
            "icon-image": [
              "step",
              ["get", "point_count"],
              "pampered-cluster-sm",
              20,
              "pampered-cluster-md",
              100,
              "pampered-cluster-lg",
            ],
            "icon-size": ["step", ["get", "point_count"], 0.84, 20, 0.96, 100, 1.08],
            "icon-allow-overlap": true,
            "icon-ignore-placement": true,
          },
        });

        map.addLayer({
          id: "pampered-cluster-count",
          type: "symbol",
          source: CLUSTER_SOURCE_ID,
          filter: ["has", "point_count"],
          layout: {
            "text-field": ["get", "point_count_abbreviated"],
            "text-font": ["Noto Sans Bold"],
            "text-size": 13,
            "text-allow-overlap": true,
            "text-ignore-placement": true,
          },
          paint: {
            "text-color": "#FFFFFF",
            "text-halo-color": "#2C2018",
            "text-halo-width": 1.4,
          },
        });

        map.addLayer({
          id: "pampered-pins",
          type: "symbol",
          source: CLUSTER_SOURCE_ID,
          filter: ["!", ["has", "point_count"]],
          layout: {
            "icon-image": pinImageExpression(styles, false),
            "icon-anchor": "bottom",
            "icon-size": ["interpolate", ["linear"], ["zoom"], 10, 0.68, 13.5, 0.88, 17, 1.08],
            "icon-allow-overlap": true,
            "icon-ignore-placement": true,
            "icon-padding": 1,
          },
        });

        map.addLayer({
          id: "pampered-pin-labels",
          type: "symbol",
          source: CLUSTER_SOURCE_ID,
          filter: ["!", ["has", "point_count"]],
          minzoom: 14.8,
          layout: {
            "text-field": ["get", "name"],
            "text-font": ["Noto Sans Bold"],
            "text-size": 11.5,
            "text-anchor": "top",
            "text-offset": [0, 0.28],
            "text-max-width": 9,
            "text-optional": true,
            "text-padding": 3,
          },
          paint: {
            "text-color": "#2E2218",
            "text-halo-color": "#FFFFFF",
            "text-halo-width": 2.6,
          },
        });

        // Selected hero layers sit on top of everything (basemap labels & transit hubs).
        map.addLayer({
          id: "pampered-selected-pulse",
          type: "circle",
          source: SELECTED_SOURCE_ID,
          paint: {
            "circle-radius": 16,
            "circle-color": "#FFD23F",
            "circle-opacity": 0.35,
            "circle-stroke-color": "#FF6B35",
            "circle-stroke-width": 3,
            "circle-stroke-opacity": 0.85,
          },
        });

        map.addLayer({
          id: "pampered-selected-pin",
          type: "symbol",
          source: SELECTED_SOURCE_ID,
          layout: {
            "icon-image": pinImageExpression(styles, true),
            "icon-anchor": "bottom",
            "icon-size": ["interpolate", ["linear"], ["zoom"], 10, 0.78, 14, 0.96, 17, 1.16],
            "icon-allow-overlap": true,
            "icon-ignore-placement": true,
          },
        });

        applyFeatures();
        done(true);
      } catch {
        events.onFailed("layer setup failed");
        done(false);
      }
    });
  });

  if (!loaded || destroyed) {
    if (!destroyed) map.remove();
    return null;
  }

  try {
    (window as unknown as { __pamperedMap?: MLMap }).__pamperedMap = map;
  } catch {
    // Debug handle only.
  }
  events.onReady();

  return {
    setAllFeatures: (features) => {
      allFeatures = features;
      applyFeatures();
      applySelected();
    },
    setActiveSelections: (ids) => {
      activeIds = ids;
      applyFeatures();
    },
    setSelected: (id) => {
      selectedId = id;
      applySelected();
    },
    setTube: (data) => {
      if (destroyed) return;
      stationById.clear();
      for (const s of data.stations) {
        if (s.id) stationById.set(s.id, s);
      }
      void addTubeLayers(map, data, "pampered-clusters")
        .then(() => {
          if (destroyed) return;
          raiseDogLayers(map);
        })
        .catch(() => undefined);
    },
    setRoute: (state, fit) => {
      if (destroyed) return;
      updateRouteLayers(map, state);
      if (state && fit && state.routes.length) {
        const active = state.routes[state.activeIndex] ?? state.routes[0]!;
        const [minLon, minLat, maxLon, maxLat] = active.bbox;
        map.fitBounds(
          [
            [minLon, minLat],
            [maxLon, maxLat],
          ],
          {
            padding: fit.padding,
            maxZoom: 16.5,
            duration: reducedMotion ? 0 : 600,
          },
        );
      }
    },
    setUserLocation: (loc, follow) => {
      if (destroyed) return;
      updateUserLocationLayer(map, loc);
      if (loc && follow) {
        map.easeTo({
          center: loc.coords,
          zoom: Math.max(map.getZoom(), 16),
          duration: reducedMotion ? 0 : 500,
        });
      }
    },
    setPickPointMode: (active) => {
      pickPointActive = active;
      if (!destroyed) map.getCanvas().style.cursor = active ? "crosshair" : "";
    },
    flyToCamera: (camera, opts) => {
      if (destroyed) return;
      map.flyTo({
        center: camera.centre,
        zoom: camera.zoom,
        bearing: camera.bearing,
        duration: opts?.duration ?? (reducedMotion ? 0 : 900),
      });
    },
    getCamera: () => (destroyed ? null : cameraOf(map)),
    getBbox: () => (destroyed ? null : bboxOf(map)),
    resize: () => {
      if (!destroyed) map.resize();
    },
    destroy: () => {
      destroyed = true;
      stopPulse();
      map.remove();
    },
  };
}

/** SlimPlace rows to the features the controller renders. */
export function toPinFeatures(
  places: {
    id: string;
    name: string | null;
    lat: number;
    lon: number;
    primary: string | null;
    selections: string[];
    featured?: boolean;
    vetProvider?: string | null;
    cuisine?: string | null;
    description?: string | null;
  }[],
  fallbackPrimary: (ids: readonly string[]) => string | null,
): PinFeature[] {
  return places
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon))
    .map((p) => {
      const primary = p.primary ?? fallbackPrimary(p.selections) ?? "unknown";
      const glyph = primary === "food-drink" ? inferFoodDrinkGlyph(p) : undefined;
      return {
        type: "Feature" as const,
        properties: {
          id: p.id,
          primary,
          ...(glyph ? { glyph } : {}),
          name: p.name,
          featured: !!p.featured,
          vetProvider: p.vetProvider ?? null,
        },
        geometry: { type: "Point" as const, coordinates: [p.lon, p.lat] as LonLat },
      };
    });
}
