/**
 * Every source Pampered draws from, its licence, and how to link straight to
 * the upstream record for any venue.
 */
import type { PlaceRecord } from "./search";

export interface SourceMeta {
  id: string;
  label: string;
  short: string;
  licence: string;
  url: string;
  description: string;
}

export const SOURCE_CATALOG: readonly SourceMeta[] = [
  {
    id: "osm",
    label: "OpenStreetMap",
    short: "OpenStreetMap",
    licence: "ODbL",
    url: "https://www.openstreetmap.org/copyright",
    description: "Community-mapped venues, parks, water bowls, dog bins and dog policies.",
  },
  {
    id: "fhrs",
    label: "UK Food Standards Agency (FHRS)",
    short: "FSA Hygiene",
    licence: "OGL v3.0",
    url: "https://ratings.food.gov.uk/",
    description: "Official UK food hygiene ratings and verified addresses matched via fhrs:id.",
  },
  {
    id: "natural-england",
    label: "Natural England & Planning Data",
    short: "Natural England",
    licence: "OGL v3.0",
    url: "https://naturalengland-defra.opendata.arcgis.com/",
    description: "Country Parks, National & Local Nature Reserves across England.",
  },
  {
    id: "forestry-england",
    label: "Forestry England",
    short: "Forestry England",
    licence: "OGL v3.0",
    url: "https://data-forestry.opendata.arcgis.com/",
    description: "Publicly accessible woods, forest trails and recreation sites.",
  },
  {
    id: "naturescot",
    label: "NatureScot",
    short: "NatureScot",
    licence: "OGL v3.0",
    url: "https://opendata.nature.scot/",
    description: "National & Local Nature Reserves and green spaces across Scotland.",
  },
  {
    id: "nrw",
    label: "Natural Resources Wales",
    short: "NRW Wales",
    licence: "OGL v3.0",
    url: "https://datamap.gov.wales/",
    description: "Country Parks, National & Local Nature Reserves across Wales.",
  },
  {
    id: "overture",
    label: "Overture Maps Places",
    short: "Overture Maps",
    licence: "CC-BY 4.0",
    url: "https://overturemaps.org/",
    description: "Open global places dataset filling UK gaps in groomers, pet shops, vets and boarding.",
  },
  {
    id: "curated",
    label: "Checked by Pampered",
    short: "Checked by us",
    licence: "Pampered",
    url: "/about",
    description: "Places directly verified by hand with notes on bowls, treats and seating.",
  },
  {
    id: "venue-website",
    label: "Venue Official Website",
    short: "Venue website",
    licence: "Public website",
    url: "/about#sources",
    description: "Dog-friendly policy confirmed directly on the venue's own public website with a quoted snippet.",
  },
  {
    id: "manual",
    label: "Visitor reports (pending check)",
    short: "Not checked yet",
    licence: "Pampered",
    url: "/about",
    description: "Reported by visitors and published transparently while awaiting verification.",
  },
] as const;

export const KNOWN_SOURCE_IDS = new Set(SOURCE_CATALOG.map((s) => s.id));

const BY_ID = new Map(SOURCE_CATALOG.map((s) => [s.id, s]));

export function sourceMeta(id: string): SourceMeta | undefined {
  return BY_ID.get(id);
}

export function sourceLabel(id: string): string {
  return BY_ID.get(id)?.label ?? id;
}

export function sourceShort(id: string): string {
  return BY_ID.get(id)?.short ?? id;
}

export function placeHasSource(place: PlaceRecord, sourceId: string): boolean {
  return place.source === sourceId || (place.extraSources?.includes(sourceId) ?? false);
}

export interface SourceLink {
  id: string;
  label: string;
  sublabel?: string;
  href: string;
  licence?: string;
  kind: "primary" | "enrichment" | "reference";
}

function normaliseSocialUrl(raw: string, host: string): string {
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const handle = trimmed.replace(/^@/, "");
  return `https://${host}/${encodeURIComponent(handle)}`;
}

/**
 * Every inspectable upstream URL for a venue so a visitor or mapper can jump
 * straight to the original record across every source attached to this place.
 */
export function sourceLinksFor(place: PlaceRecord): SourceLink[] {
  const links: SourceLink[] = [];

  const osmMatch = /\bosm:(node|way|relation)\/(\d+)\b/.exec(place.id) ??
    /\bosm:(node|way|relation)\/(\d+)\b/.exec(place.provenance ?? "");
  if (osmMatch) {
    links.push({
      id: "osm",
      label: "OpenStreetMap",
      sublabel: `${osmMatch[1]}/${osmMatch[2]}`,
      href: `https://www.openstreetmap.org/${osmMatch[1]}/${osmMatch[2]}`,
      licence: "ODbL",
      kind: place.source === "osm" ? "primary" : "enrichment",
    });
  }

  if (place.fhrsId) {
    links.push({
      id: "fhrs",
      label: "FSA Food Hygiene",
      sublabel: place.fhrsRating ? `Rating ${place.fhrsRating}/5` : `FHRS #${place.fhrsId}`,
      href: `https://ratings.food.gov.uk/business/${encodeURIComponent(place.fhrsId)}`,
      licence: "OGL v3.0",
      kind: "enrichment",
    });
  }

  if (
    place.source === "natural-england" ||
    place.neEntity ||
    place.extraSources?.includes("natural-england")
  ) {
    const href = place.neEntity
      ? `https://www.planning.data.gov.uk/entity/${encodeURIComponent(place.neEntity)}`
      : place.sourceUrl ?? "https://naturalengland-defra.opendata.arcgis.com/datasets/country-parks-england";
    links.push({
      id: "natural-england",
      label: place.neEntity ? "Planning Data (LNR)" : "Natural England",
      sublabel: place.designation ?? "OGL v3.0",
      href,
      licence: "OGL v3.0",
      kind: place.source === "natural-england" ? "primary" : "enrichment",
    });
  }

  for (const ukSrc of ["forestry-england", "naturescot", "nrw"] as const) {
    if (place.source === ukSrc || place.extraSources?.includes(ukSrc)) {
      const meta = BY_ID.get(ukSrc)!;
      links.push({
        id: ukSrc,
        label: meta.label,
        sublabel: place.designation ?? "OGL v3.0",
        href: place.sourceUrl ?? meta.url,
        licence: meta.licence,
        kind: place.source === ukSrc ? "primary" : "enrichment",
      });
    }
  }

  if (place.overtureId || place.source === "overture") {
    const ovId = place.overtureId ?? place.id.replace(/^ov:/, "");
    links.push({
      id: "overture",
      label: "Overture Maps",
      sublabel: ovId ? `${ovId.slice(0, 10)}…` : "Places",
      href: `https://explore.overturemaps.org/#16/${place.lat.toFixed(5)}/${place.lon.toFixed(5)}`,
      licence: "CC-BY 4.0",
      kind: place.source === "overture" ? "primary" : "enrichment",
    });
  }

  if (place.sourceUrl && place.extraSources?.includes("venue-website")) {
    links.push({
      id: "venue-website",
      label: "Venue dog policy",
      sublabel: "Confirmed on official site",
      href: place.sourceUrl,
      kind: "enrichment",
    });
  }

  if (place.wikipedia) {
    const slug = place.wikipedia.replace(/^[a-z-]+:/i, "").replace(/ /g, "_");
    links.push({
      id: "wikipedia",
      label: "Wikipedia",
      sublabel: place.wikipedia.replace(/^[a-z-]+:/i, ""),
      href: `https://en.wikipedia.org/wiki/${encodeURIComponent(slug)}`,
      kind: "reference",
    });
  }

  if (place.wikidata) {
    links.push({
      id: "wikidata",
      label: "Wikidata",
      sublabel: place.wikidata,
      href: `https://www.wikidata.org/wiki/${encodeURIComponent(place.wikidata)}`,
      kind: "reference",
    });
  }

  if (place.mapillary) {
    links.push({
      id: "mapillary",
      label: "Mapillary street view",
      href: `https://www.mapillary.com/app/?pKey=${encodeURIComponent(place.mapillary)}`,
      kind: "reference",
    });
  }

  if (place.panoramax) {
    links.push({
      id: "panoramax",
      label: "Panoramax street photo",
      href: `https://api.panoramax.xyz/#focus=pic&pic=${encodeURIComponent(place.panoramax)}`,
      kind: "reference",
    });
  }

  if (place.instagram) {
    links.push({
      id: "instagram",
      label: "Instagram",
      href: normaliseSocialUrl(place.instagram, "www.instagram.com"),
      kind: "reference",
    });
  }

  if (place.facebook) {
    links.push({
      id: "facebook",
      label: "Facebook",
      href: normaliseSocialUrl(place.facebook, "www.facebook.com"),
      kind: "reference",
    });
  }

  return links;
}
