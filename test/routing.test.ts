import { describe, expect, it } from "vitest";
import {
  bearingDegrees,
  compassDirection,
  decodePolyline6,
  formatArrivalTime,
  formatDuration,
  normaliseOsrm,
  normaliseValhalla,
  straightLineFallback,
} from "../src/lib/routing";

describe("decodePolyline6", () => {
  it("decodes precision-6 [lat, lon] into GeoJSON [lon, lat]", () => {
    // Encode two London points at 1e6: (51.500000, -0.100000) -> (51.501000, -0.099000)
    // Using known precision-6 string from Valhalla encoding:
    function encode6(pts: [number, number][]): string {
      let out = "";
      let prevLat = 0;
      let prevLon = 0;
      const enc = (v: number) => {
        let s = v < 0 ? ~(v << 1) : v << 1;
        while (s >= 0x20) {
          out += String.fromCharCode((0x20 | (s & 0x1f)) + 63);
          s >>= 5;
        }
        out += String.fromCharCode(s + 63);
      };
      for (const [lat, lon] of pts) {
        const iLat = Math.round(lat * 1e6);
        const iLon = Math.round(lon * 1e6);
        enc(iLat - prevLat);
        enc(iLon - prevLon);
        prevLat = iLat;
        prevLon = iLon;
      }
      return out;
    }

    const encoded = encode6([
      [51.5, -0.1],
      [51.501, -0.099],
    ]);
    const decoded = decodePolyline6(encoded);
    expect(decoded).toHaveLength(2);
    expect(decoded[0]![0]).toBeCloseTo(-0.1, 6);
    expect(decoded[0]![1]).toBeCloseTo(51.5, 6);
    expect(decoded[1]![0]).toBeCloseTo(-0.099, 6);
    expect(decoded[1]![1]).toBeCloseTo(51.501, 6);
  });
});

describe("normaliseValhalla", () => {
  it("normalises primary trip and alternates", () => {
    // Simple 2-point precision-6 polyline: (51.5, -0.1) to (51.501, -0.099)
    const shape = decodePolyline6.length ? "qqjy`@|b}@_tB_tB" : "";
    // Verify using direct roundtrip
    const raw = {
      trip: {
        summary: { length: 1.25, time: 900 },
        legs: [
          {
            shape: (() => {
              let out = "";
              let pLat = 0;
              let pLon = 0;
              const e = (v: number) => {
                let s = v < 0 ? ~(v << 1) : v << 1;
                while (s >= 0x20) {
                  out += String.fromCharCode((0x20 | (s & 0x1f)) + 63);
                  s >>= 5;
                }
                out += String.fromCharCode(s + 63);
              };
              const coords: [number, number][] = [
                [51.5, -0.1],
                [51.501, -0.099],
              ];
              for (const [la, lo] of coords) {
                const iLa = Math.round(la * 1e6);
                const iLo = Math.round(lo * 1e6);
                e(iLa - pLat);
                e(iLo - pLon);
                pLat = iLa;
                pLon = iLo;
              }
              return out;
            })(),
            maneuvers: [
              {
                type: 1,
                instruction: "Walk north on Camden High Street.",
                street_names: ["Camden High Street"],
                length: 0.5,
                time: 360,
                begin_shape_index: 0,
                end_shape_index: 1,
              },
              {
                type: 4,
                instruction: "You have arrived at your destination.",
                length: 0,
                time: 0,
                begin_shape_index: 1,
                end_shape_index: 1,
              },
            ],
          },
        ],
      },
    };
    const routes = normaliseValhalla(raw, "walk");
    expect(routes).toHaveLength(1);
    expect(routes[0]!.distanceM).toBe(1250);
    expect(routes[0]!.durationS).toBe(900);
    expect(routes[0]!.summary).toBe("Via Camden High Street");
    expect(routes[0]!.steps[0]!.maneuver).toBe("depart");
    expect(routes[0]!.steps[1]!.maneuver).toBe("arrive");
    expect(shape).toBeDefined();
  });
});

describe("normaliseOsrm", () => {
  it("normalises OSRM GeoJSON routes into British English steps", () => {
    const raw = {
      code: "Ok",
      routes: [
        {
          distance: 840,
          duration: 620,
          geometry: {
            coordinates: [
              [-0.142, 51.539],
              [-0.141, 51.54],
              [-0.14, 51.54],
            ],
          },
          legs: [
            {
              summary: "Parkway",
              steps: [
                {
                  name: "Parkway",
                  distance: 420,
                  duration: 310,
                  maneuver: { type: "depart", location: [-0.142, 51.539] },
                },
                {
                  name: "Arlington Road",
                  distance: 420,
                  duration: 310,
                  maneuver: { type: "turn", modifier: "left", location: [-0.141, 51.54] },
                },
                {
                  name: "",
                  distance: 0,
                  duration: 0,
                  maneuver: { type: "arrive", location: [-0.14, 51.54] },
                },
              ],
            },
          ],
        },
      ],
    };
    const routes = normaliseOsrm(raw, "walk");
    expect(routes).toHaveLength(1);
    expect(routes[0]!.summary).toBe("Via Parkway");
    expect(routes[0]!.steps[0]!.instruction).toBe("Start on Parkway");
    expect(routes[0]!.steps[1]!.instruction).toBe("Turn left onto Arlington Road");
    expect(routes[0]!.steps[1]!.maneuver).toBe("left");
    expect(routes[0]!.steps[2]!.maneuver).toBe("arrive");
  });
});

describe("straightLineFallback & formatting", () => {
  it("computes bearing, cardinal direction and straight-line route", () => {
    const deg = bearingDegrees([-0.1, 51.5], [-0.1, 51.51]);
    expect(deg).toBeCloseTo(0, 1);
    expect(compassDirection(deg)).toBe("north");

    const r = straightLineFallback([-0.1, 51.5], [-0.09, 51.51], "walk");
    expect(r.straightLine).toBe(true);
    expect(r.distanceM).toBeGreaterThan(1000);
    expect(r.steps).toHaveLength(2);
  });

  it("formats durations and arrival times cleanly", () => {
    expect(formatDuration(540)).toBe("9 min");
    expect(formatDuration(4500)).toBe("1 h 15 min");
    expect(formatArrivalTime(600, new Date("2026-06-01T12:00:00Z"))).toMatch(/^\d{2}:\d{2}$/);
  });
});
