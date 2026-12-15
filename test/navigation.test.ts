import { describe, expect, it } from "vitest";
import {
  activeStepFor,
  findPitStopsAlongRoute,
  isOffRoute,
  projectOntoRoute,
} from "../src/lib/navigation";
import type { RouteOption } from "../src/lib/routing";
import type { PlaceRecord } from "../src/lib/search";

const ROUTE: RouteOption = {
  id: "r0",
  summary: "Via Regent's Park",
  distanceM: 1000,
  durationS: 750,
  bbox: [-0.15, 51.52, -0.14, 51.53],
  geometry: [
    [-0.15, 51.52],
    [-0.15, 51.525],
    [-0.145, 51.525],
  ],
  steps: [
    {
      instruction: "Head north",
      street: "Broad Walk",
      distanceM: 556,
      durationS: 417,
      maneuver: "depart",
      location: [-0.15, 51.52],
      beginIndex: 0,
      endIndex: 1,
    },
    {
      instruction: "Turn right",
      street: "Chester Road",
      distanceM: 346,
      durationS: 260,
      maneuver: "right",
      location: [-0.15, 51.525],
      beginIndex: 1,
      endIndex: 2,
    },
    {
      instruction: "Arrive at destination",
      street: "",
      distanceM: 0,
      durationS: 0,
      maneuver: "arrive",
      location: [-0.145, 51.525],
      beginIndex: 2,
      endIndex: 2,
    },
  ],
};

describe("projectOntoRoute & activeStepFor", () => {
  it("snaps position onto route and tracks remaining distance", () => {
    const p = projectOntoRoute([-0.1501, 51.5225], ROUTE.geometry);
    expect(p.segmentIndex).toBe(0);
    expect(p.distanceFromRouteM).toBeLessThan(15);
    expect(p.remainingM).toBeGreaterThan(400);

    const step = activeStepFor(p, ROUTE);
    expect(step.stepIndex).toBe(0);
    expect(step.arrived).toBe(false);
    expect(step.nextStep?.maneuver).toBe("right");
  });

  it("detects arrival within 25 m of destination", () => {
    const p = projectOntoRoute([-0.14505, 51.52502], ROUTE.geometry);
    const step = activeStepFor(p, ROUTE);
    expect(step.arrived).toBe(true);
    expect(step.distanceToNextManeuverM).toBe(0);
  });

  it("detects off-route beyond mode threshold", () => {
    expect(isOffRoute(20, "walk")).toBe(false);
    expect(isOffRoute(60, "walk")).toBe(true);
    expect(isOffRoute(60, "drive")).toBe(false);
    expect(isOffRoute(85, "drive")).toBe(true);
  });
});

describe("findPitStopsAlongRoute", () => {
  it("finds water bowls, dog bins, and parks near the route corridor", () => {
    const places: PlaceRecord[] = [
      {
        id: "w1",
        name: "Park Tap",
        lat: 51.5225,
        lon: -0.1502,
        primary: "water-bowls",
        selections: ["water-bowls"],
        dogPolicy: "yes",
        source: "osm",
        verified: 0,
      },
      {
        id: "b1",
        name: "Dog bin",
        lat: 51.5251,
        lon: -0.1475,
        primary: "dog-bins",
        selections: ["dog-bins"],
        dogPolicy: "yes",
        source: "osm",
        verified: 0,
      },
      {
        id: "far",
        name: "Far bowl",
        lat: 51.6,
        lon: -0.2,
        primary: "water-bowls",
        selections: ["water-bowls"],
        dogPolicy: "yes",
        source: "osm",
        verified: 0,
      },
    ];
    const stops = findPitStopsAlongRoute(ROUTE.geometry, places, 150);
    expect(stops.map((s) => s.place.id)).toEqual(["w1", "b1"]);
    expect(stops[0]!.kind).toBe("water");
    expect(stops[1]!.kind).toBe("bin");
  });
});
