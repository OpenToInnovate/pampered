import { describe, expect, it } from "vitest";
import { placeHasSource, sourceLabel, sourceLinksFor } from "../src/lib/sources";
import type { PlaceRecord } from "../src/lib/search";

function makePlace(extra: Partial<PlaceRecord> = {}): PlaceRecord {
  return {
    id: "osm:node/123456",
    name: "The Dog & Duck",
    lat: 51.51,
    lon: -0.12,
    primary: "food-drink",
    selections: ["food-drink"],
    dogPolicy: "yes",
    source: "osm",
    verified: 0,
    ...extra,
  };
}

describe("sourceLinksFor", () => {
  it("builds direct clickable links for OSM, FHRS, Wikidata and Instagram", () => {
    const p = makePlace({
      fhrsId: "998877",
      fhrsRating: "5",
      wikidata: "Q12345",
      instagram: "@dogandduck",
      extraSources: ["fhrs"],
    });
    const links = sourceLinksFor(p);
    expect(links.map((l) => l.id)).toEqual(["osm", "fhrs", "wikidata", "instagram"]);
    expect(links[0]!.href).toBe("https://www.openstreetmap.org/node/123456");
    expect(links[1]!.href).toBe("https://ratings.food.gov.uk/business/998877");
    expect(links[1]!.sublabel).toBe("Rating 5/5");
    expect(links[3]!.href).toBe("https://www.instagram.com/dogandduck");
  });

  it("links Natural England and Overture Maps records directly", () => {
    const ne = makePlace({
      id: "ne:lnr/45253035",
      source: "natural-england",
      neEntity: "45253035",
      designation: "Local Nature Reserve",
    });
    expect(sourceLinksFor(ne)[0]!.href).toBe("https://www.planning.data.gov.uk/entity/45253035");

    const ov = makePlace({
      id: "ov:abc-def-123",
      source: "overture",
      overtureId: "abc-def-123",
    });
    expect(sourceLinksFor(ov)[0]!.href).toContain("explore.overturemaps.org");
  });

  it("matches primary and enrichment sources", () => {
    const p = makePlace({ extraSources: ["fhrs", "overture"] });
    expect(placeHasSource(p, "osm")).toBe(true);
    expect(placeHasSource(p, "fhrs")).toBe(true);
    expect(placeHasSource(p, "overture")).toBe(true);
    expect(placeHasSource(p, "natural-england")).toBe(false);
    expect(sourceLabel("natural-england")).toBe("Natural England & Planning Data");
  });
});
