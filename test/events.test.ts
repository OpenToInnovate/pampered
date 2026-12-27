import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import {
  buildLiveOpenToday,
  buildLiveWalksToday,
  eventToPlace,
  eventsForDate,
  eventsThisWeek,
  isEventOnDate,
  type DogEvent,
} from "../src/lib/events";
import type { PlaceRecord } from "../src/lib/search";

const SAMPLE_EVENTS: DogEvent[] = [
  {
    id: "sun-walk",
    title: "Sunday Sighthound Walk",
    kind: "walk",
    days: ["sunday"],
    startTime: "10:00",
    endTime: "12:00",
    location: "Beckenham Place Park",
    city: "London",
    lat: 51.4187,
    lon: -0.0131,
    summary: "Weekly Sunday walk.",
    verified: true,
    dogPolicy: "off_leash",
  },
  {
    id: "sat-run",
    title: "Saturday Parkrun",
    kind: "run",
    days: ["saturday"],
    startTime: "09:00",
    endTime: "10:00",
    location: "Greenwich Park",
    city: "London",
    lat: 51.4772,
    lon: 0.0011,
    summary: "Weekly 5k run.",
    verified: true,
    dogPolicy: "leashed",
  },
  {
    id: "daily-stroll",
    title: "Daily Hyde Park Stroll",
    kind: "walk",
    daily: true,
    startTime: "05:00",
    endTime: "00:00",
    location: "Hyde Park",
    city: "London",
    lat: 51.50273,
    lon: -0.15432,
    summary: "Open daily.",
    verified: true,
    dogPolicy: "yes",
  },
  {
    id: "one-off",
    title: "Winter Dog Market",
    kind: "event",
    date: "2026-12-27",
    startTime: "11:00",
    endTime: "16:00",
    location: "London",
    lat: 51.515,
    lon: -0.08,
    summary: "One-off festive event.",
    verified: false,
  },
];

describe("events filtering", () => {
  it("matches daily, dated, and weekly recurring events accurately", () => {
    expect(isEventOnDate(SAMPLE_EVENTS[0]!, "2026-12-27", "sunday")).toBe(true);
    expect(isEventOnDate(SAMPLE_EVENTS[0]!, "2026-12-26", "saturday")).toBe(false);
    expect(isEventOnDate(SAMPLE_EVENTS[1]!, "2026-12-26", "saturday")).toBe(true);
    expect(isEventOnDate(SAMPLE_EVENTS[2]!, "2026-12-24", "thursday")).toBe(true);
    expect(isEventOnDate(SAMPLE_EVENTS[3]!, "2026-12-27", "sunday")).toBe(true);
    expect(isEventOnDate(SAMPLE_EVENTS[3]!, "2026-12-28", "monday")).toBe(false);
  });

  it("returns today's events sorted by verified status then time", () => {
    // 2026-12-27T10:00:00Z is Sunday in Europe/London
    const sunday = new Date("2026-12-27T10:00:00Z");
    const today = eventsForDate(SAMPLE_EVENTS, [-0.1276, 51.5074], sunday);
    expect(today.map((e) => e.id)).toEqual(["daily-stroll", "sun-walk", "one-off"]);
    expect(today[0]?.whenLabel).toBe("Today · 05:00–00:00");
    expect(today[1]?.distanceM).toBeGreaterThan(0);
  });

  it("labels upcoming weekly events clearly in eventsThisWeek", () => {
    const sunday = new Date("2026-12-27T10:00:00Z");
    const week = eventsThisWeek(SAMPLE_EVENTS, [-0.1276, 51.5074], sunday);
    const sat = week.find((e) => e.id === "sat-run");
    expect(sat?.isToday).toBe(false);
    expect(sat?.whenLabel).toBe("Sat · 09:00–10:00");
  });

  it("converts a curated event into a PlaceRecord for built-in Directions", () => {
    const p = eventToPlace(SAMPLE_EVENTS[0]!);
    expect(p.id).toBe("event:sun-walk");
    expect(p.name).toBe("Sunday Sighthound Walk");
    expect(p.lat).toBe(51.4187);
    expect(p.lon).toBe(-0.0131);
    expect(p.selections).toEqual(["walks-parks"]);
    expect(p.verified).toBe(1);
  });
});

describe("live walks and open-today lists", () => {
  const records: PlaceRecord[] = [
    {
      id: "walk:near",
      name: "Near Park",
      lat: 51.51,
      lon: -0.13,
      primary: "walks-parks",
      selections: ["walks-parks"],
      dogPolicy: "yes",
      source: "osm",
      verified: 0,
    },
    {
      id: "walk:far",
      name: "Far Park",
      lat: 51.6,
      lon: -0.13,
      primary: "dog-parks",
      selections: ["dog-parks"],
      dogPolicy: "off_leash",
      source: "osm",
      verified: 0,
    },
    {
      id: "pub:open",
      name: "Open Pub",
      lat: 51.508,
      lon: -0.128,
      primary: "food-drink",
      selections: ["food-drink"],
      dogPolicy: "yes",
      source: "osm",
      verified: 0,
      openingHours: "Mo-Su 09:00-23:00",
    },
    {
      id: "pub:closed",
      name: "Closed Pub",
      lat: 51.508,
      lon: -0.128,
      primary: "food-drink",
      selections: ["food-drink"],
      dogPolicy: "yes",
      source: "osm",
      verified: 0,
      openingHours: "Mo-Sa 09:00-17:00",
    },
  ];

  it("sorts nearby walks closest first", () => {
    const walks = buildLiveWalksToday(records, [-0.1276, 51.5074]);
    expect(walks.map((w) => w.id)).toEqual(["walk:near", "walk:far"]);
  });

  it("lists only food-drink venues open at the requested time", () => {
    const sundayNoon = new Date("2026-12-27T12:00:00Z");
    const open = buildLiveOpenToday(records, [-0.1276, 51.5074], sundayNoon);
    expect(open.map((x) => x.place.id)).toEqual(["pub:open"]);
  });
});

describe("content/events.yaml integrity", () => {
  it("has valid London entries and reliable daily coverage every day of the week", () => {
    const raw = readFileSync(join(process.cwd(), "content", "events.yaml"), "utf8");
    const doc = parse(raw) as { events: Array<Record<string, unknown>> };
    expect(Array.isArray(doc.events)).toBe(true);
    expect(doc.events.length).toBeGreaterThanOrEqual(8);

    const ids = new Set<string>();
    const parsed: DogEvent[] = [];
    for (const e of doc.events) {
      const id = String(e.id ?? "");
      expect(id.length).toBeGreaterThan(0);
      expect(ids.has(id)).toBe(false);
      ids.add(id);
      expect(Number.isFinite(Number(e.lat))).toBe(true);
      expect(Number.isFinite(Number(e.lon))).toBe(true);
      expect(Number(e.lat)).toBeGreaterThan(51.2);
      expect(Number(e.lat)).toBeLessThan(51.8);
      expect(Number(e.lon)).toBeGreaterThan(-0.6);
      expect(Number(e.lon)).toBeLessThan(0.4);
      expect(String(e.source_url ?? "")).toMatch(/^https:\/\//);
      expect(e.daily === true || Array.isArray(e.days) || typeof e.date === "string").toBe(true);
      parsed.push({
        id,
        title: String(e.title),
        kind: e.kind as DogEvent["kind"],
        date: typeof e.date === "string" ? e.date : undefined,
        days: Array.isArray(e.days) ? e.days.map(String) : undefined,
        daily: e.daily === true,
        location: String(e.location),
        lat: Number(e.lat),
        lon: Number(e.lon),
        summary: String(e.summary),
        verified: e.verified === true,
      });
    }

    // 2026-12-21..2026-12-27 covers Monday through Sunday
    for (let day = 21; day <= 27; day++) {
      const d = new Date(`2026-12-${day}T10:00:00Z`);
      const list = eventsForDate(parsed, [-0.1276, 51.5074], d);
      expect(list.length).toBeGreaterThanOrEqual(5);
    }
  });
});
