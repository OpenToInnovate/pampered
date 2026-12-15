import { describe, expect, it } from "vitest";
import {
  cleanNameTokens,
  findDuplicateMatch,
  mergeEnrichment,
  namesSimilar,
  normalisePhone,
  normalisePostcode,
} from "../scripts/lib/dedupe.mjs";

describe("normalisePhone & normalisePostcode", () => {
  it("normalises UK +44 and spaced phone numbers", () => {
    expect(normalisePhone("+44 20 7946 0958")).toBe("02079460958");
    expect(normalisePhone("0044 1208 812345")).toBe("01208812345");
    expect(normalisePhone("123")).toBeNull();
  });

  it("normalises UK postcodes", () => {
    expect(normalisePostcode("sw1a 1aa")).toBe("SW1A1AA");
    expect(normalisePostcode("NW1-3DT")).toBe("NW13DT");
    expect(normalisePostcode("")).toBeNull();
  });
});

describe("cleanNameTokens & namesSimilar", () => {
  it("strips branch location suffixes and generic venue words", () => {
    expect([...cleanNameTokens("Churchend Vets - St. Austell")]).toEqual(["churchend"]);
    expect([...cleanNameTokens("Penbode Vets, Camelford (farm animal and pet care)")]).toEqual(["penbode"]);
  });

  it("recognises real OSM vs Overture vet/park variants", () => {
    expect(namesSimilar("Churchend Vets - St. Austell", "Churchend Veterinary Centre")).toBe(true);
    expect(namesSimilar("Fenton Vets - Haverfordwest", "The Fenton Veterinary Practice")).toBe(true);
    expect(namesSimilar("Penbode Vets, Camelford (farm animal and pet care)", "Penbode Vets")).toBe(true);
    expect(namesSimilar("Merrins Meadow", "Merrins Meadow")).toBe(true);
  });

  it("does not conflate distinct businesses sharing generic words", () => {
    expect(namesSimilar("The Pet Market", "DinnerTime Pet Food")).toBe(false);
    expect(namesSimilar("Vets for Pets Penzance", "Pets at Home")).toBe(false);
  });
});

describe("findDuplicateMatch", () => {
  it("matches same-postcode variants within 150m", () => {
    const osm = [
      {
        id: "osm:node/1",
        name: "Churchend Veterinary Centre",
        lat: 50.338,
        lon: -4.791,
        postcode: "PL25 4AB",
      },
    ];
    const overture = {
      name: "Churchend Vets - St. Austell",
      lat: 50.33802,
      lon: -4.79102,
      postcode: "PL254AB",
    };
    expect(findDuplicateMatch(overture, osm)?.id).toBe("osm:node/1");
  });

  it("matches by UK phone within 500m even when names differ", () => {
    const osm = [
      {
        id: "osm:way/2",
        name: "St Ives Veterinary Surgery",
        lat: 50.211,
        lon: -5.48,
        phone: "01736 798333",
      },
    ];
    const overture = {
      name: "Medivet St Ives - Cornwall",
      lat: 50.212,
      lon: -5.481,
      phone: "+44 1736 798333",
    };
    expect(findDuplicateMatch(overture, osm)?.id).toBe("osm:way/2");
  });

  it("refuses false positive at the same postcode without shared distinctive tokens", () => {
    const osm = [
      {
        id: "osm:node/3",
        name: "DinnerTime Pet Food",
        lat: 51.5,
        lon: -0.1,
        postcode: "E1 1AA",
      },
    ];
    const overture = {
      name: "The Pet Market",
      lat: 51.50003,
      lon: -0.10003,
      postcode: "E1 1AA",
    };
    expect(findDuplicateMatch(overture, osm)).toBeNull();
  });

  it("matches parks up to 250m in parkMode", () => {
    const osm = [
      {
        id: "osm:way/4",
        name: "Merrins Meadow",
        lat: 51.4,
        lon: -0.2,
      },
    ];
    const ne = {
      name: "Merrins Meadow",
      lat: 51.4015,
      lon: -0.2,
    };
    expect(findDuplicateMatch(ne, osm, { parkMode: true })?.id).toBe("osm:way/4");
  });
});

describe("mergeEnrichment", () => {
  it("backfills missing fields without clobbering existing ones", () => {
    const target: {
      id: string;
      lat: number;
      lon: number;
      selections: string[];
      phone: string;
      website: string | null;
      postcode: string | null;
      overture_id?: string | null;
      extra_sources: string[];
    } = {
      id: "osm:node/1",
      lat: 51.5,
      lon: -0.1,
      selections: ["food-drink"],
      phone: "020 7946 0000",
      website: null,
      postcode: null,
      extra_sources: [],
    };
    mergeEnrichment(
      target,
      {
        selection: "food-drink",
        phone: "020 9999 9999",
        website: "https://example.co.uk",
        postcode: "NW1 1AA",
        overture_id: "ov-123",
      },
      "overture",
    );
    expect(target.phone).toBe("020 7946 0000");
    expect(target.website).toBe("https://example.co.uk");
    expect(target.postcode).toBe("NW1 1AA");
    expect(target.overture_id).toBe("ov-123");
    expect(target.extra_sources).toEqual(["overture"]);
  });
});
