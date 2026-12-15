/**
 * Minimalistic storybook game-world map styling, applied on top of OpenFreeMap `liberty`.
 *
 * Strips away competing basemap noise (generic shop/ATM/office POIs, patchwork
 * landuse tiles, one-way arrows, road shields, service-track spaghetti, minor
 * boundaries, and 3D buildings) so the canvas reads as a joyful, low-noise game
 * board where dog-friendly shop badges and realistic London transit hubs shine.
 */
import type { Map as MLMap } from "maplibre-gl";

/** Smooth zoom ramp from city overview to close street detail. */
const ramp = (low: string, high: string, z0 = 10.5, z1 = 15): unknown => [
  "interpolate",
  ["linear"],
  ["zoom"],
  z0,
  low,
  z1,
  high,
];

type Paints = Record<string, unknown>;

/** Clutter layers removed completely so our game pins & stations own the map. */
const HIDDEN_LAYERS: string[] = [
  "natural_earth",
  "poi_r20",
  "poi_r7",
  "poi_r1",
  "landuse_residential",
  "landuse_cemetery",
  "landuse_hospital",
  "landuse_school",
  "landuse_track",
  "landuse_pitch",
  "landcover_wetland",
  "road_area_pattern",
  "road_one_way_arrow",
  "road_one_way_arrow_opposite",
  "highway-shield-non-us",
  "highway-shield-us-interstate",
  "road_shield_us",
  "highway-name-path",
  "road_service_track",
  "road_service_track_casing",
  "tunnel_service_track",
  "tunnel_service_track_casing",
  "bridge_service_track",
  "bridge_service_track_casing",
  "boundary_3",
  "boundary_disputed",
  "building-3d",
];

/** Bright, warm butter-cream ground, bouncy storybook greens, and sparkling sky-blue water. */
const FILLS: Record<string, Paints> = {
  background: { "background-color": ramp("#F8F4E8", "#FBF8EE") },
  park: {
    "fill-color": ramp("#9AE672", "#84DB5B"),
    "fill-outline-color": "#55B339",
  },
  park_outline: {
    "line-color": "#55B339",
    "line-width": 1.4,
  },
  landcover_grass: { "fill-color": ramp("#B4EE8D", "#9CE670") },
  landcover_wood: { "fill-color": ramp("#7AD862", "#5FC94A") },
  landcover_sand: { "fill-color": "#FFE79E" },
  landcover_ice: { "fill-color": "#E6F6FF" },
  water: { "fill-color": ramp("#C4ECFF", "#ADE3FF") },
  waterway_river: { "line-color": ramp("#C4ECFF", "#ADE3FF") },
  waterway_other: { "line-color": ramp("#C4ECFF", "#ADE3FF") },
  waterway_tunnel: { "line-color": "#D9F3FF" },
  building: {
    "fill-color": "#EFE6D2",
    "fill-outline-color": "#DCCEB2",
    "fill-opacity": 0.85,
  },
  aeroway_fill: { "fill-color": "#F2EBDA" },
  aeroway_runway: { "line-color": "#E4DAC2" },
  aeroway_taxiway: { "line-color": "#EBE2CC" },
};

/** Chunky, clean cartoon road ribbons + soft lavender rail tracks connecting stations. */
const LINES: Record<string, Paints> = {
  road_minor_casing: { "line-color": "#DED3BA" },
  road_minor: { "line-color": "#FFFFFF" },
  road_link_casing: { "line-color": "#D6C7A8" },
  road_link: { "line-color": "#FFFFFF" },
  road_secondary_tertiary_casing: { "line-color": "#D6C7A8" },
  road_secondary_tertiary: { "line-color": "#FFFFFF" },
  road_trunk_primary_casing: { "line-color": "#DEC58A" },
  road_trunk_primary: { "line-color": "#FFF8DD" },
  road_motorway_casing: { "line-color": "#D9AE54" },
  road_motorway: { "line-color": "#FFE69B" },
  road_motorway_link_casing: { "line-color": "#D9AE54" },
  road_motorway_link: { "line-color": "#FFE69B" },
  road_path_pedestrian: { "line-color": "#EDE2C8" },
  // Soft violet tracks visually link Tube/Overground/Elizabeth/DLR stations cleanly.
  road_major_rail: { "line-color": ramp("#C6B3EC", "#9E82D8"), "line-opacity": 0.55 },
  road_major_rail_hatching: { "line-color": ramp("#B49CE2", "#8B6EC8"), "line-opacity": 0.45 },
  road_transit_rail: { "line-color": ramp("#C6B3EC", "#9E82D8"), "line-opacity": 0.55 },
  road_transit_rail_hatching: { "line-color": ramp("#B49CE2", "#8B6EC8"), "line-opacity": 0.45 },
  tunnel_major_rail: { "line-color": ramp("#C6B3EC", "#9E82D8"), "line-opacity": 0.45 },
  tunnel_major_rail_hatching: { "line-color": ramp("#B49CE2", "#8B6EC8"), "line-opacity": 0.35 },
  tunnel_transit_rail: { "line-color": ramp("#C6B3EC", "#9E82D8"), "line-opacity": 0.45 },
  tunnel_transit_rail_hatching: { "line-color": ramp("#B49CE2", "#8B6EC8"), "line-opacity": 0.35 },
  bridge_major_rail: { "line-color": ramp("#C6B3EC", "#9E82D8"), "line-opacity": 0.6 },
  bridge_major_rail_hatching: { "line-color": ramp("#B49CE2", "#8B6EC8"), "line-opacity": 0.5 },
  bridge_transit_rail: { "line-color": ramp("#C6B3EC", "#9E82D8"), "line-opacity": 0.6 },
  bridge_transit_rail_hatching: { "line-color": ramp("#B49CE2", "#8B6EC8"), "line-opacity": 0.5 },
  tunnel_motorway_casing: { "line-color": "#D9AE54" },
  tunnel_motorway: { "line-color": "#FFEAB0" },
  tunnel_motorway_link_casing: { "line-color": "#D9AE54" },
  tunnel_motorway_link: { "line-color": "#FFEAB0" },
  tunnel_trunk_primary_casing: { "line-color": "#DEC58A" },
  tunnel_trunk_primary: { "line-color": "#FFF6D6" },
  tunnel_secondary_tertiary_casing: { "line-color": "#D6C7A8" },
  tunnel_secondary_tertiary: { "line-color": "#FAF6EC" },
  tunnel_street_casing: { "line-color": "#DED3BA" },
  tunnel_minor: { "line-color": "#F7F3E9" },
  tunnel_link_casing: { "line-color": "#D6C7A8" },
  tunnel_link: { "line-color": "#FAF6EC" },
  tunnel_path_pedestrian: { "line-color": "#EDE2C8" },
  bridge_motorway_casing: { "line-color": "#D9AE54" },
  bridge_motorway: { "line-color": "#FFE69B" },
  bridge_motorway_link_casing: { "line-color": "#D9AE54" },
  bridge_motorway_link: { "line-color": "#FFE69B" },
  bridge_trunk_primary_casing: { "line-color": "#DEC58A" },
  bridge_trunk_primary: { "line-color": "#FFF8DD" },
  bridge_secondary_tertiary_casing: { "line-color": "#D6C7A8" },
  bridge_secondary_tertiary: { "line-color": "#FFFFFF" },
  bridge_street_casing: { "line-color": "#DED3BA" },
  bridge_street: { "line-color": "#FFFFFF" },
  bridge_link_casing: { "line-color": "#D6C7A8" },
  bridge_link: { "line-color": "#FFFFFF" },
  bridge_path_pedestrian_casing: { "line-color": "#D6C7A8" },
  bridge_path_pedestrian: { "line-color": "#EDE2C8" },
  boundary_2: { "line-color": "#C9BA98", "line-opacity": 0.55 },
};

/** Warm bold cocoa ink with chunky white sticker halos. */
const LABELS: Record<string, Paints> = {
  label_country_1: { "text-color": "#7C6855", "text-halo-color": "#FFFFFF", "text-halo-width": 2.4 },
  label_country_2: { "text-color": "#7C6855", "text-halo-color": "#FFFFFF", "text-halo-width": 2.4 },
  label_country_3: { "text-color": "#7C6855", "text-halo-color": "#FFFFFF", "text-halo-width": 2.4 },
  label_state: { "text-color": "#7C6855", "text-halo-color": "#FFFFFF", "text-halo-width": 2.4 },
  label_city: { "text-color": "#3A2B1F", "text-halo-color": "#FFFFFF", "text-halo-width": 2.6 },
  label_city_capital: { "text-color": "#3A2B1F", "text-halo-color": "#FFFFFF", "text-halo-width": 2.8 },
  label_town: { "text-color": "#3A2B1F", "text-halo-color": "#FFFFFF", "text-halo-width": 2.6 },
  label_village: { "text-color": "#4A3828", "text-halo-color": "#FFFFFF", "text-halo-width": 2.4 },
  label_other: { "text-color": "#5C4938", "text-halo-color": "#FFFFFF", "text-halo-width": 2.4 },
  "highway-name-major": { "text-color": "#5C4938", "text-halo-color": "#FFFFFF", "text-halo-width": 2.2 },
  "highway-name-minor": { "text-color": "#6B5644", "text-halo-color": "#FFFFFF", "text-halo-width": 2.2 },
  water_name_point_label: { "text-color": "#3C89B5", "text-halo-color": "#FFFFFF", "text-halo-width": 2.4 },
  water_name_line_label: { "text-color": "#3C89B5", "text-halo-color": "#FFFFFF", "text-halo-width": 2.4 },
  waterway_line_label: { "text-color": "#3C89B5", "text-halo-color": "#FFFFFF", "text-halo-width": 2.4 },
  airport: { "text-color": "#1E3A5F", "text-halo-color": "#FFFFFF", "text-halo-width": 2.4 },
};

const TRANSIT = "poi_transit";
const GLOW = "pampered-transit-glow";

function apply(map: MLMap, id: string, paints: Paints): void {
  for (const [key, value] of Object.entries(paints)) {
    try {
      map.setPaintProperty(id, key as never, value as never);
    } catch {
      // Safe against upstream style variations.
    }
  }
}

function hideLayer(map: MLMap, id: string): void {
  try {
    if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", "none");
  } catch {
    // Ignore missing layers.
  }
}

export function applyCartoonyStyle(map: MLMap): void {
  for (const id of HIDDEN_LAYERS) hideLayer(map, id);

  for (const [id, paints] of Object.entries(FILLS)) apply(map, id, paints);
  for (const [id, paints] of Object.entries(LINES)) apply(map, id, paints);
  for (const [id, paints] of Object.entries(LABELS)) apply(map, id, paints);

  // Toy-block buildings only at street zoom; street names appear progressively.
  try {
    if (map.getLayer("building")) map.setLayerZoomRange("building", 15.2, 22);
    if (map.getLayer("highway-name-major")) map.setLayerZoomRange("highway-name-major", 13, 22);
    if (map.getLayer("highway-name-minor")) map.setLayerZoomRange("highway-name-minor", 15.5, 22);
  } catch {
    // Ignore if absent in a custom test style.
  }

  // Airports only: bus stops & generic rail icons stay hidden so London's custom
  // station emblems in `tube.ts` own transit cleanly.
  try {
    if (map.getLayer(TRANSIT)) {
      map.setFilter(TRANSIT, ["match", ["get", "class"], ["airport"], true, false]);
      map.setLayerZoomRange(TRANSIT, 10, 22);
      map.setLayoutProperty(TRANSIT, "icon-size", [
        "interpolate",
        ["linear"],
        ["zoom"],
        11,
        0.95,
        16,
        1.3,
      ]);
      map.setLayoutProperty(TRANSIT, "text-size", [
        "interpolate",
        ["linear"],
        ["zoom"],
        11,
        12,
        16,
        14.5,
      ]);
      apply(map, TRANSIT, {
        "text-color": "#1E3A5F",
        "text-halo-color": "#FFFFFF",
        "text-halo-width": 2.2,
      });
    }
  } catch {
    // No transit layer is harmless.
  }

  try {
    if (map.getLayer(TRANSIT) && !map.getLayer(GLOW)) {
      map.addLayer(
        {
          id: GLOW,
          type: "circle",
          source: "openmaptiles",
          "source-layer": "poi",
          filter: ["match", ["get", "class"], ["airport"], true, false],
          paint: {
            "circle-color": "#38BDF8",
            "circle-opacity": ["interpolate", ["linear"], ["zoom"], 10, 0.28, 16, 0.42],
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 8, 16, 16],
            "circle-stroke-color": "#FFFFFF",
            "circle-stroke-width": 2,
          },
        },
        TRANSIT,
      );
    }
  } catch {
    // Glow is decorative.
  }
}
