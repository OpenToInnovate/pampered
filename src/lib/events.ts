/**
 * Loading and filtering curated + recurring dog-friendly events ("Events today")
 * alongside live walks and open-today venues from the in-memory directory.
 *
 * Zero database calls: `events.json` is generated at build time from
 * `content/events.yaml` and fetched lazily only when the Events sheet opens.
 */
import { distMetres, type LonLat } from "./geo";
import { openState } from "./format";
import type { PlaceRecord } from "./search";

export type EventKind = "walk" | "activity" | "event" | "run";
export type EventTab = "today" | "week" | "walks" | "open";

export interface DogEvent {
  id: string;
  title: string;
  kind: EventKind;
  /** Specific date `YYYY-MM-DD` for one-off events. */
  date?: string;
  /** Lowercase weekday names for weekly recurring events. */
  days?: string[];
  /** True for daily activities / walks. */
  daily?: boolean;
  startTime?: string;
  endTime?: string;
  location: string;
  city?: string;
  lat: number;
  lon: number;
  summary: string;
  sourceLabel?: string;
  sourceUrl?: string;
  verified?: boolean;
  dogPolicy?: string;
}

export interface EventsRegistry {
  builtAt: string;
  events: DogEvent[];
}

export interface ResolvedEvent extends DogEvent {
  /** Human label for when it runs (e.g. "Today · 10:00–12:00" or "Sat · 09:00"). */
  whenLabel: string;
  isToday: boolean;
  distanceM: number | null;
}

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
const SHORT_DAY: Record<string, string> = {
  sunday: "Sun",
  monday: "Mon",
  tuesday: "Tue",
  wednesday: "Wed",
  thursday: "Thu",
  friday: "Fri",
  saturday: "Sat",
};

let cachedRegistry: EventsRegistry | null = null;
let inflight: Promise<EventsRegistry> | null = null;

export function londonDateParts(at: Date = new Date()): { dateStr: string; weekday: string } {
  try {
    const fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/London",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      weekday: "long",
    });
    const parts = Object.fromEntries(fmt.formatToParts(at).map((p) => [p.type, p.value]));
    return {
      dateStr: `${parts.year}-${parts.month}-${parts.day}`,
      weekday: String(parts.weekday ?? "").toLowerCase(),
    };
  } catch {
    return {
      dateStr: at.toISOString().slice(0, 10),
      weekday: WEEKDAYS[at.getDay()] ?? "sunday",
    };
  }
}

export function formatLondonDate(at: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London",
      weekday: "long",
      day: "numeric",
      month: "long",
    }).format(at);
  } catch {
    return at.toDateString();
  }
}

function formatTimeRange(ev: DogEvent): string {
  if (ev.startTime && ev.endTime) return `${ev.startTime}–${ev.endTime}`;
  if (ev.startTime) return ev.startTime;
  return "All day";
}

export function isEventOnDate(ev: DogEvent, dateStr: string, weekday: string): boolean {
  if (ev.daily) return true;
  if (ev.date) return ev.date === dateStr;
  if (ev.days?.length) return ev.days.some((d) => d.toLowerCase() === weekday);
  return false;
}

export function eventsForDate(
  events: readonly DogEvent[],
  centre: LonLat | null,
  at: Date = new Date(),
): ResolvedEvent[] {
  const { dateStr, weekday } = londonDateParts(at);
  const out: ResolvedEvent[] = [];
  for (const ev of events) {
    if (!isEventOnDate(ev, dateStr, weekday)) continue;
    const distanceM = centre ? distMetres(centre[1], centre[0], ev.lat, ev.lon) : null;
    out.push({
      ...ev,
      isToday: true,
      whenLabel: `Today · ${formatTimeRange(ev)}`,
      distanceM,
    });
  }
  return out.sort((a, b) => {
    const tA = a.startTime ?? "99:99";
    const tB = b.startTime ?? "99:99";
    if (a.verified !== b.verified) return a.verified ? -1 : 1;
    if (tA !== tB) return tA.localeCompare(tB);
    return (a.distanceM ?? Infinity) - (b.distanceM ?? Infinity);
  });
}

export function eventsThisWeek(
  events: readonly DogEvent[],
  centre: LonLat | null,
  at: Date = new Date(),
): ResolvedEvent[] {
  const { dateStr: todayStr, weekday: todayWd } = londonDateParts(at);
  const out: ResolvedEvent[] = [];
  for (const ev of events) {
    const isToday = isEventOnDate(ev, todayStr, todayWd);
    let whenLabel: string;
    if (isToday) {
      whenLabel = `Today · ${formatTimeRange(ev)}`;
    } else if (ev.days?.length) {
      const dayLabels = ev.days.map((d) => SHORT_DAY[d.toLowerCase()] ?? d).join(", ");
      whenLabel = `${dayLabels} · ${formatTimeRange(ev)}`;
    } else if (ev.date) {
      whenLabel = `${ev.date} · ${formatTimeRange(ev)}`;
    } else {
      whenLabel = formatTimeRange(ev);
    }
    const distanceM = centre ? distMetres(centre[1], centre[0], ev.lat, ev.lon) : null;
    out.push({ ...ev, isToday, whenLabel, distanceM });
  }
  return out.sort((a, b) => {
    if (a.isToday !== b.isToday) return a.isToday ? -1 : 1;
    if (a.verified !== b.verified) return a.verified ? -1 : 1;
    return (a.distanceM ?? Infinity) - (b.distanceM ?? Infinity);
  });
}

/** Converts a curated event into a PlaceRecord so built-in Directions can route to it. */
export function eventToPlace(ev: DogEvent): PlaceRecord {
  return {
    id: `event:${ev.id}`,
    name: ev.title,
    lat: ev.lat,
    lon: ev.lon,
    primary: ev.kind === "run" || ev.kind === "walk" ? "walks-parks" : "dog-parks",
    selections: [ev.kind === "run" || ev.kind === "walk" ? "walks-parks" : "dog-parks"],
    dogPolicy: ev.dogPolicy ?? "yes",
    source: ev.verified ? "curated" : "manual",
    verified: ev.verified ? 1 : 0,
    city: ev.city,
    street: ev.location,
    notes: ev.summary,
    website: ev.sourceUrl,
  };
}

/** Nearby walks & dog parks from the already-loaded static directory. */
export function buildLiveWalksToday(
  records: readonly PlaceRecord[],
  centre: LonLat,
  limit = 16,
): PlaceRecord[] {
  return records
    .filter((r) => r.selections.includes("dog-parks") || r.selections.includes("walks-parks"))
    .map((r) => ({ ...r, distance: distMetres(centre[1], centre[0], r.lat, r.lon) }))
    .sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity))
    .slice(0, limit);
}

/** Nearby dog-friendly food & drink venues currently open today. */
export function buildLiveOpenToday(
  records: readonly PlaceRecord[],
  centre: LonLat,
  at: Date = new Date(),
  limit = 16,
): { place: PlaceRecord; label: string }[] {
  const out: { place: PlaceRecord; label: string; dist: number }[] = [];
  for (const r of records) {
    if (!r.selections.includes("food-drink")) continue;
    const state = openState(r.openingHours, at);
    if (!state || state.tone !== "good") continue;
    const dist = distMetres(centre[1], centre[0], r.lat, r.lon);
    out.push({ place: { ...r, distance: dist }, label: state.label, dist });
  }
  return out
    .sort((a, b) => a.dist - b.dist)
    .slice(0, limit)
    .map(({ place, label }) => ({ place, label }));
}

export async function loadEvents(): Promise<EventsRegistry> {
  if (cachedRegistry) return cachedRegistry;
  if (inflight) return inflight;
  inflight = fetch("/data/events.json", { cache: "no-cache" })
    .then(async (res) => {
      if (!res.ok) throw new Error(`/data/events.json responded ${res.status}`);
      const body = (await res.json()) as EventsRegistry;
      const registry: EventsRegistry = {
        builtAt: body.builtAt ?? "",
        events: Array.isArray(body.events) ? body.events : [],
      };
      cachedRegistry = registry;
      return registry;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export function clearEventsCacheForTest(): void {
  cachedRegistry = null;
  inflight = null;
}
