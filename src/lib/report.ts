/**
 * The report contract, shared by the form and the inbox endpoint.
 *
 * One module, used on both sides of the POST, so the browser cannot submit
 * something the server will reject and the server cannot invent a rule the
 * form never showed. Pure functions only: no fetch, no DOM, no env.
 */

export const REPORT_KINDS = [
  { id: "policy", label: "Dogs policy changed" },
  { id: "closed", label: "It has closed" },
  { id: "bowl", label: "Water bowl" },
  { id: "new", label: "Suggest a new place" },
  { id: "other", label: "Something else" },
] as const;

export type ReportKind = (typeof REPORT_KINDS)[number]["id"];

export const REPORT_FACTS = [
  { id: "inside", label: "Dogs welcome inside" },
  { id: "outside", label: "Outside seating only" },
  { id: "off_leash", label: "Off-lead area" },
  { id: "no_dogs", label: "No dogs" },
  { id: "water_bowl", label: "Water bowl" },
  { id: "dog_treats", label: "Dog treats" },
  { id: "dog_menu", label: "Dog menu" },
  { id: "fenced", label: "Fenced" },
  { id: "confirmed_open", label: "Confirmed open" },
  { id: "closed", label: "Permanently closed" },
] as const;

export type ReportFact = (typeof REPORT_FACTS)[number]["id"];

const KNOWN_FACTS = new Set<string>(REPORT_FACTS.map((f) => f.id));

export const NOTE_MIN = 10;
export const NOTE_MAX = 500;

export interface ReportInput {
  kind: string;
  note: string;
  /** Optional structured quick-fact chips tapped by the visitor. */
  facts?: readonly string[];
  /** The honeypot. A filled honeypot is a bot; the error is deliberately vague. */
  website?: string;
  placeId?: string;
  placeName?: string;
  lat?: number;
  lon?: number;
}

export interface CleanReport {
  kind: ReportKind;
  note: string;
  facts?: ReportFact[];
  placeId?: string;
  placeName?: string;
  lat?: number;
  lon?: number;
}

export type Verdict = { ok: true; value: CleanReport } | { ok: false; error: string };

function kindIs(value: string): value is ReportKind {
  return (REPORT_KINDS as readonly { id: string }[]).some((k) => k.id === value);
}

export function validateReport(input: unknown): Verdict {
  if (typeof input !== "object" || input === null) {
    return { ok: false, error: "The report arrived empty. Try again." };
  }
  const raw = input as Record<string, unknown>;

  if (typeof raw.website === "string" && raw.website.trim() !== "") {
    return { ok: false, error: "The report could not be accepted." };
  }

  const kind = typeof raw.kind === "string" ? raw.kind : "";
  if (!kindIs(kind)) {
    return { ok: false, error: "Pick what kind of report this is." };
  }

  const note = typeof raw.note === "string" ? raw.note.trim() : "";
  if (note.length < NOTE_MIN) {
    return { ok: false, error: `Add a little detail — at least ${NOTE_MIN} characters.` };
  }
  if (note.length > NOTE_MAX) {
    return { ok: false, error: `Keep it under ${NOTE_MAX} characters — the essentials travel further.` };
  }

  const facts: ReportFact[] = [];
  if (Array.isArray(raw.facts)) {
    for (const f of raw.facts) {
      if (typeof f === "string" && KNOWN_FACTS.has(f) && !facts.includes(f as ReportFact)) {
        facts.push(f as ReportFact);
        if (facts.length >= 6) break;
      }
    }
  }

  const placeId =
    typeof raw.placeId === "string" && raw.placeId.trim() !== ""
      ? raw.placeId.trim().slice(0, 90)
      : undefined;
  const placeName =
    typeof raw.placeName === "string" && raw.placeName.trim() !== ""
      ? raw.placeName.trim().slice(0, 120)
      : undefined;

  const hasLat = raw.lat !== undefined && raw.lat !== null;
  const hasLon = raw.lon !== undefined && raw.lon !== null;
  if (hasLat !== hasLon) {
    return { ok: false, error: "The map position arrived incomplete. Submit without it and say where in the note." };
  }
  let lat: number | undefined;
  let lon: number | undefined;
  if (hasLat && hasLon) {
    lat = Number(raw.lat);
    lon = Number(raw.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      return { ok: false, error: "The map position does not look like a position. Submit without it and say where in the note." };
    }
    lat = Math.round(lat * 10_000) / 10_000;
    lon = Math.round(lon * 10_000) / 10_000;
  }

  const value: CleanReport = { kind, note, placeId, placeName, lat, lon };
  if (facts.length) value.facts = facts;
  return { ok: true, value };
}

/** The plain-text note that travels to OpenStreetMap and into the yaml draft. */
export function composeNote(value: ReportInput): string {
  const kindLabel = REPORT_KINDS.find((k) => k.id === value.kind)?.label ?? value.kind;
  const subject = value.placeName ? `“${value.placeName}”` : "A place";
  const ref = value.placeId ? ` (${value.placeId})` : "";
  const factLabels = (value.facts ?? [])
    .map((id) => REPORT_FACTS.find((f) => f.id === id)?.label)
    .filter(Boolean);
  const lines = [
    `[pampered.korg-e.com] ${kindLabel}`,
    `${subject}${ref}`,
  ];
  if (factLabels.length) lines.push(`Facts: ${factLabels.join(", ")}`);
  lines.push(value.note, "— visitor report from pampered.korg-e.com");
  return lines.join("\n");
}

/** A prefilled OpenStreetMap note, positioned on the place. Null without coords. */
export function osmNoteUrl(value: ReportInput): string | null {
  if (value.lat === undefined || value.lon === undefined) return null;
  const text = encodeURIComponent(composeNote(value));
  return `https://www.openstreetmap.org/note/new?lat=${value.lat}&lon=${value.lon}&text=${text}#map=18/${value.lat}/${value.lon}`;
}

/** The OSM editor at the spot, for "suggest a new place". Null without coords. */
export function osmEditUrl(value: ReportInput): string | null {
  if (value.lat === undefined || value.lon === undefined) return null;
  return `https://www.openstreetmap.org/edit?lat=${value.lat}&lon=${value.lon}&zoom=18#map=18/${value.lat}/${value.lon}`;
}
