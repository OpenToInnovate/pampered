/**
 * London railway stations as realistic, interactive game-world landmark badges:
 * two-tone TfL roundels (network ring + TfL corporate blue bar + network name),
 * the interlocking National Rail double-arrow plaque, and paired interchange
 * capsules for multi-network hubs.
 */
import type { GeoJSONSource, Map as MLMap, SymbolLayerSpecification } from "maplibre-gl";
import { svgToImage } from "./raster";

export interface TubeLine {
  id: string;
  name: string;
  colour: string;
}

export interface TubeStation {
  id: string;
  name: string;
  lat: number;
  lon: number;
  lines: string[];
  primary: string;
}

export interface TubeData {
  builtAt?: string;
  source?: string;
  lines: TubeLine[];
  stations: TubeStation[];
}

export type NetworkType = "tube" | "overground" | "elizabeth" | "dlr" | "rail";

const SOURCE = "pampered-tube";
const PEDESTAL = "pampered-tube-pedestal";
export const TUBE_ICONS_LAYER = "pampered-tube-icons";
export const TUBE_LABELS_LAYER = "pampered-tube-labels";
const UNKNOWN_BADGE = "tube-badge-unknown";

const HEX = /^#[0-9a-f]{6}$/i;
const INK = "#2C2018";
const TFL_BLUE = "#0019A8";
const NR_RED = "#DC241F";

export const SINGLE_BADGE_W = 88;
export const SINGLE_BADGE_H = 74;
export const INTERCHANGE_BADGE_W = 136;
export const INTERCHANGE_BADGE_H = 74;

const UNDERGROUND_LINES = new Set([
  "bakerloo",
  "central",
  "circle",
  "district",
  "hammersmith-city",
  "jubilee",
  "metropolitan",
  "northern",
  "piccadilly",
  "victoria",
  "waterloo-city",
]);

const NETWORK_PRIORITY: NetworkType[] = ["tube", "elizabeth", "overground", "dlr", "rail"];

const ROUNDEL_SPEC: Record<Exclude<NetworkType, "rail">, { ring: string; label: string; fontSize: number }> = {
  tube: { ring: "#DC241F", label: "UNDERGROUND", fontSize: 6.4 },
  overground: { ring: "#EF7B10", label: "OVERGROUND", fontSize: 6.5 },
  elizabeth: { ring: "#6950A1", label: "ELIZABETH", fontSize: 7.4 },
  dlr: { ring: "#00AFAD", label: "DLR", fontSize: 9.2 },
};

const COLOUR_TO_NETWORK: Record<string, Exclude<NetworkType, "rail">> = {
  "#DC241F": "tube",
  "#EE7C0E": "overground",
  "#EF7B10": "overground",
  "#6950A1": "elizabeth",
  "#00AFAD": "dlr",
};

/** Collapse a line id to the network whose mark it shares. */
export function typeOf(lineId: string): string {
  return UNDERGROUND_LINES.has(lineId) ? "tube" : lineId;
}

/** Deduplicated ordered network list for a station (max 2 emblems in capsule). */
export function stationNetworks(station: Pick<TubeStation, "lines" | "primary">): NetworkType[] {
  const seen = new Set<NetworkType>();
  const raw = station.lines?.length ? station.lines : [station.primary];
  for (const line of raw) {
    const t = typeOf(line);
    if (
      t === "tube" ||
      t === "overground" ||
      t === "elizabeth" ||
      t === "dlr" ||
      t === "rail"
    ) {
      seen.add(t);
    }
  }
  if (!seen.size) seen.add("tube");
  return NETWORK_PRIORITY.filter((n) => seen.has(n)).slice(0, 2);
}

/** Draw an authentic two-tone TfL roundel centered at (0, 0) in a ~66x50 local box. */
function roundelInner(ringColour: string, barLabel: string, fontSize: number): string {
  const safeRing = HEX.test(ringColour) ? ringColour : "#6B7280";
  const textEl = barLabel
    ? `<text x="0" y="3.2" text-anchor="middle" fill="#FFFFFF" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-weight="800" font-size="${fontSize}" letter-spacing="0.35">${barLabel}</text>`
    : "";
  return `<circle cx="0" cy="0" r="22" fill="#FFFFFF"/>
  <circle cx="0" cy="0" r="17.5" fill="none" stroke="${safeRing}" stroke-width="8"/>
  <rect x="-29" y="-6.2" width="58" height="12.4" rx="1.6" fill="${TFL_BLUE}"/>
  ${textEl}`;
}

/** Draw the iconic National Rail plaque + white interlocking double-arrow centered at (0, 0). */
function railInner(colour = NR_RED): string {
  const fill = HEX.test(colour) ? colour : NR_RED;
  return `<rect x="-27" y="-19" width="54" height="38" rx="8.5" fill="${fill}"/>
  <g stroke="#FFFFFF" stroke-width="3.8" fill="none" stroke-linecap="butt" stroke-linejoin="bevel">
    <path d="M-20 -5 H20"/>
    <path d="M-20 5 H20"/>
    <path d="M-11 -13 L6 -5 L-6 5 L11 13"/>
  </g>`;
}

/**
 * Authentic TfL roundel sticker badge. Accepts either a network id
 * (`"tube"`, `"overground"`, `"elizabeth"`, `"dlr"`) or a hex colour string.
 */
export function roundelSvg(typeOrColour: string): string {
  const spec =
    typeOrColour in ROUNDEL_SPEC
      ? ROUNDEL_SPEC[typeOrColour as Exclude<NetworkType, "rail">]
      : COLOUR_TO_NETWORK[typeOrColour.toUpperCase()]
        ? ROUNDEL_SPEC[COLOUR_TO_NETWORK[typeOrColour.toUpperCase()]!]
        : { ring: HEX.test(typeOrColour) ? typeOrColour : "#6B7280", label: "", fontSize: 7 };

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SINGLE_BADGE_W}" height="${SINGLE_BADGE_H}" viewBox="0 0 ${SINGLE_BADGE_W} ${SINGLE_BADGE_H}">
  <ellipse cx="44" cy="67.5" rx="22" ry="4.5" fill="rgba(44,32,24,0.24)"/>
  <rect x="8" y="6" width="72" height="58" rx="29" fill="#FFFFFF" stroke="${INK}" stroke-width="3"/>
  <g transform="translate(44, 35)">
    ${roundelInner(spec.ring, spec.label, spec.fontSize)}
  </g>
</svg>`;
}

/** Authentic National Rail double-arrow sticker badge. */
export function railIconSvg(colour = NR_RED): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SINGLE_BADGE_W}" height="${SINGLE_BADGE_H}" viewBox="0 0 ${SINGLE_BADGE_W} ${SINGLE_BADGE_H}">
  <ellipse cx="44" cy="67.5" rx="23" ry="4.5" fill="rgba(44,32,24,0.24)"/>
  <rect x="9" y="8" width="70" height="54" rx="14" fill="#FFFFFF" stroke="${INK}" stroke-width="3"/>
  <g transform="translate(44, 35)">
    ${railInner(colour)}
  </g>
</svg>`;
}

/** Paired multi-network capsule badge (e.g. Tube + Elizabeth at Bond Street). */
export function interchangeSvg(networks: readonly NetworkType[]): string {
  const pair = networks.slice(0, 2);
  if (pair.length <= 1) return iconSvgFor(pair[0] ?? "tube");

  const renderSlot = (net: NetworkType) => {
    if (net === "rail") return railInner(NR_RED);
    const spec = ROUNDEL_SPEC[net];
    return roundelInner(spec.ring, spec.label, spec.fontSize);
  };

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${INTERCHANGE_BADGE_W}" height="${INTERCHANGE_BADGE_H}" viewBox="0 0 ${INTERCHANGE_BADGE_W} ${INTERCHANGE_BADGE_H}">
  <ellipse cx="68" cy="67.5" rx="44" ry="4.5" fill="rgba(44,32,24,0.24)"/>
  <rect x="6" y="7" width="124" height="56" rx="28" fill="#FFFFFF" stroke="${INK}" stroke-width="3"/>
  <g transform="translate(40, 35) scale(0.84)">
    ${renderSlot(pair[0]!)}
  </g>
  <g transform="translate(96, 35) scale(0.84)">
    ${renderSlot(pair[1]!)}
  </g>
</svg>`;
}

/** One realistic icon badge for a single network id. */
export function iconSvgFor(type: string): string {
  if (type === "rail") return railIconSvg(NR_RED);
  if (type in ROUNDEL_SPEC) return roundelSvg(type);
  return roundelSvg("#6B7280");
}

function badgeImageDims(badgeKey: string): { width: number; height: number } {
  return badgeKey.includes("+")
    ? { width: INTERCHANGE_BADGE_W, height: INTERCHANGE_BADGE_H }
    : { width: SINGLE_BADGE_W, height: SINGLE_BADGE_H };
}

function badgeSvgForKey(badgeKey: string): string {
  const parts = badgeKey.split("+").filter(Boolean) as NetworkType[];
  return parts.length > 1 ? interchangeSvg(parts) : iconSvgFor(parts[0] ?? "tube");
}

function placeLandmarks(map: MLMap, beforeLayer?: string): void {
  const before = beforeLayer && map.getLayer(beforeLayer) ? beforeLayer : undefined;
  for (const id of [PEDESTAL, TUBE_ICONS_LAYER, TUBE_LABELS_LAYER]) {
    if (!map.getLayer(id)) continue;
    if (before) map.moveLayer(id, before);
    else map.moveLayer(id);
  }
}

export async function addTubeLayers(
  map: MLMap,
  data: TubeData,
  beforeLayer?: string,
): Promise<void> {
  const stations = data.stations.filter(
    (s) => Number.isFinite(s.lat) && Number.isFinite(s.lon) && s.name,
  );
  if (!stations.length) return;

  const badgeKeys = new Set<string>();
  const collection = {
    type: "FeatureCollection" as const,
    features: stations.map((s) => {
      const nets = stationNetworks(s);
      const badgeKey = nets.join("+");
      badgeKeys.add(badgeKey);
      return {
        type: "Feature" as const,
        properties: {
          id: s.id,
          name: s.name,
          primary: s.primary,
          lines: s.lines.join(","),
          badgeKey,
          count: s.lines.length,
        },
        geometry: { type: "Point" as const, coordinates: [s.lon, s.lat] as [number, number] },
      };
    }),
  };

  for (const key of badgeKeys) {
    const imgId = `tube-badge-${key}`;
    if (map.hasImage(imgId)) continue;
    const dims = badgeImageDims(key);
    try {
      map.addImage(imgId, await svgToImage(badgeSvgForKey(key), dims.width, dims.height), {
        pixelRatio: 2,
      });
    } catch {
      // Falls back to grey roundel if decode fails.
    }
  }

  const existing = map.getSource(SOURCE) as GeoJSONSource | undefined;
  if (existing) {
    existing.setData(collection as never);
    placeLandmarks(map, beforeLayer);
    return;
  }

  if (!map.hasImage(UNKNOWN_BADGE)) {
    try {
      map.addImage(
        UNKNOWN_BADGE,
        await svgToImage(roundelSvg("#6B7280"), SINGLE_BADGE_W, SINGLE_BADGE_H),
        { pixelRatio: 2 },
      );
    } catch {
      return;
    }
  }

  map.addSource(SOURCE, { type: "geojson", data: collection });

  const iconImageExpr = (): unknown => {
    const expr: unknown[] = ["match", ["get", "badgeKey"]];
    for (const key of badgeKeys) {
      const imageId = `tube-badge-${key}`;
      if (map.hasImage(imageId)) expr.push(key, imageId);
    }
    if (expr.length === 2) return UNKNOWN_BADGE;
    expr.push(UNKNOWN_BADGE);
    return expr;
  };

  const insertBefore = beforeLayer && map.getLayer(beforeLayer) ? beforeLayer : undefined;

  map.addLayer(
    {
      id: PEDESTAL,
      type: "circle",
      source: SOURCE,
      minzoom: 14.2,
      paint: {
        "circle-color": "#FFE066",
        "circle-opacity": 0.22,
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 14.2, 8, 17, 15],
        "circle-stroke-color": TFL_BLUE,
        "circle-stroke-opacity": 0.2,
        "circle-stroke-width": 1.2,
      },
    },
    insertBefore,
  );

  const icons: SymbolLayerSpecification = {
    id: TUBE_ICONS_LAYER,
    type: "symbol",
    source: SOURCE,
    minzoom: 13.0,
    layout: {
      "icon-image": iconImageExpr() as never,
      "icon-size": ["interpolate", ["linear"], ["zoom"], 13, 0.36, 14.5, 0.54, 17, 0.78],
      "icon-allow-overlap": false,
      "icon-ignore-placement": false,
      "icon-padding": 6,
      "symbol-sort-key": ["*", -1, ["get", "count"]],
    },
    paint: {
      "icon-opacity": ["interpolate", ["linear"], ["zoom"], 13, 0.55, 14.2, 0.88, 15.5, 1.0],
    },
  };
  map.addLayer(icons, insertBefore);

  const labels: SymbolLayerSpecification = {
    id: TUBE_LABELS_LAYER,
    type: "symbol",
    source: SOURCE,
    minzoom: 14.4,
    layout: {
      "text-field": ["get", "name"],
      "text-font": ["Noto Sans Bold"],
      "text-size": ["interpolate", ["linear"], ["zoom"], 14.4, 11, 17, 13.5],
      "text-offset": [0, 1.25],
      "text-anchor": "top",
      "text-allow-overlap": false,
      "text-optional": true,
      "text-padding": 3,
    },
    paint: {
      "text-color": TFL_BLUE,
      "text-halo-color": "#FFFFFF",
      "text-halo-width": 2.6,
      "text-opacity": ["interpolate", ["linear"], ["zoom"], 14.4, 0.8, 15.5, 1.0],
    },
  };
  map.addLayer(labels, insertBefore);

  placeLandmarks(map, beforeLayer);
}
