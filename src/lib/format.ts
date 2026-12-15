/**
 * Formatting that a dog owner reads while standing on a pavement with one hand.
 * Every rule here was chosen to be short: a card shows three lines and a number
 * with a unit, never a paragraph.
 */

/** 340 m, 1.2 km, 14 km. Under a kilometre it is metres, because that is the useful unit. */
export function formatDistance(metres: number | null | undefined): string {
  if (metres == null || !Number.isFinite(metres)) return "";
  if (metres < 950) return `${Math.max(5, Math.round(metres / 5) * 5)} m`;
  if (metres < 10_000) return `${(metres / 1000).toFixed(1)} km`;
  if (metres < 100_000) return `${Math.round(metres / 1000)} km`;
  return "100 km+";
}

/**
 * Walking time at 4.8 km/h, which is a real unhurried adult pace on a pavement.
 * Rounded hard, because "7.42 minutes" is not a thing anybody says.
 */
export function formatWalkTime(metres: number | null | undefined): string {
  if (metres == null || !Number.isFinite(metres)) return "";
  const minutes = Math.max(1, Math.round(metres / 80));
  if (minutes < 60) return `${minutes} min walk`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min walk` : `${hours} h walk`;
}

/**
 * Display name for a venue or utility pin. Never leaves an unnamed dog park
 * as an indistinguishable bare "Dog parks" row when locality context exists.
 */
export function displayPlaceName(
  place: {
    name?: string | null;
    city?: string | null;
    areaHint?: string | null;
    street?: string | null;
    postcode?: string | null;
  },
  fallbackLabel = "Place",
): string {
  const named = place.name?.trim();
  if (named) return named;
  const locality = place.city ?? place.areaHint ?? place.street ?? place.postcode;
  return locality ? `${fallbackLabel} · ${locality}` : fallbackLabel;
}

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"] as const;
const DAY_FULL: Record<string, string> = {
  Mo: "Monday",
  Tu: "Tuesday",
  We: "Wednesday",
  Th: "Thursday",
  Fr: "Friday",
  Sa: "Saturday",
  Su: "Sunday",
};

/** Every venue this site lists is in Great Britain, so "open now" is British time. */
const BRITISH_CLOCK = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** The day (0 = Monday) and minute of the day in Britain at this instant, whatever the visitor's clock says. */
export function britishDayAndMinute(at: Date): { dayIdx: number; minutes: number } {
  const parts = Object.fromEntries(BRITISH_CLOCK.formatToParts(at).map((p) => [p.type, p.value]));
  const dayIdx = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(parts.weekday ?? "");
  return { dayIdx, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

/**
 * The single most useful line on the whole site: is it open, and until when.
 *
 * Supports single and comma-separated split shifts (`Mo-Fr 12:00-15:00, 17:30-23:00`),
 * `24/7`, `closed`, `Mo off`, `PH off`, and overnight bars (`18:00-02:00`), while
 * returning `null` for unparseable rules rather than guessing.
 */
export function openState(
  hours: string | null | undefined,
  at: Date = new Date(),
): { label: string; tone: "good" | "warn" | "bad" | "unknown" } | null {
  const text = hours?.trim();
  if (!text) return null;
  if (/^24\/7$/i.test(text)) return { label: "Open 24 hours", tone: "good" };
  if (/^closed\b/i.test(text)) return { label: "Closed", tone: "bad" };

  const { dayIdx, minutes: minutesNow } = britishDayAndMinute(at);

  for (const rawPart of text.split(";")) {
    const rule = rawPart.trim();
    if (!rule) continue;

    // Ignore standalone public holiday rules when matching regular weekdays
    if (/^PH\b/i.test(rule)) continue;

    const off = /^([A-Za-z,-]+)\s+off$/i.exec(rule);
    if (off) {
      const cleanedDays = stripPhTokens(off[1]!);
      if (cleanedDays && dayMatches(cleanedDays, dayIdx)) {
        return { label: "Closed today", tone: "bad" };
      }
      continue;
    }

    const headerMatch = /^(?:([A-Za-z,-]+(?:\s*,\s*PH)?)\s+)?(.+)$/.exec(rule);
    if (!headerMatch) continue;
    const rawDayPart = headerMatch[1]?.trim();
    const rest = headerMatch[2]!.trim();

    if (rawDayPart) {
      const cleanedDays = stripPhTokens(rawDayPart);
      if (!cleanedDays || !dayMatches(cleanedDays, dayIdx)) continue;
    }

    // Parse one or more comma-separated time spans (e.g. "12:00-14:30, 17:30-23:00")
    const spans: { from: number; to: number; opens: string; closes: string }[] = [];
    for (const seg of rest.split(",")) {
      const m = /^\s*([0-9]{1,2}:[0-9]{2})\s*[-–]\s*([0-9]{1,2}:[0-9]{2})(?:\s*"[^"]*")?\s*$/.exec(
        seg.trim(),
      );
      if (!m) {
        spans.length = 0;
        break;
      }
      const from = toMinutes(m[1]!);
      const to = toMinutes(m[2]!);
      if (from == null || to == null) {
        spans.length = 0;
        break;
      }
      spans.push({ from, to, opens: m[1]!, closes: m[2]! });
    }
    if (!spans.length) continue;

    for (const sp of spans) {
      const overnight = sp.to <= sp.from && sp.to !== 24 * 60;
      const openNow = overnight
        ? minutesNow >= sp.from || minutesNow <= sp.to
        : minutesNow >= sp.from && minutesNow <= sp.to;
      if (openNow) {
        const closeLabel = sp.closes === "24:00" ? "midnight" : sp.closes;
        return { label: `Open until ${closeLabel}`, tone: "good" };
      }
    }

    const nextSpan = spans.find((sp) => minutesNow < sp.from);
    if (nextSpan) {
      const soon = nextSpan.from - minutesNow <= 60;
      return {
        label: soon ? `Opens ${nextSpan.opens}` : `Closed · opens ${nextSpan.opens}`,
        tone: soon ? "warn" : "bad",
      };
    }

    return { label: `Closed · opens ${spans[0]!.opens}`, tone: "bad" };
  }
  return null;
}

export interface ScheduleRow {
  days: string;
  hours: string;
  isToday: boolean;
}

/**
 * Format OSM `opening_hours` into clean readable rows for the venue detail page.
 * Returns null when the string is too irregular so the page falls back honestly.
 */
export function formatOpeningHoursSchedule(
  hours: string | null | undefined,
  at: Date = new Date(),
): ScheduleRow[] | null {
  const text = hours?.trim();
  if (!text) return null;
  if (/^24\/7$/i.test(text)) {
    return [{ days: "Every day", hours: "Open 24 hours", isToday: true }];
  }

  const { dayIdx } = britishDayAndMinute(at);
  const rows: ScheduleRow[] = [];

  for (const rawPart of text.split(";")) {
    const rule = rawPart.trim();
    if (!rule) continue;

    const m = /^([A-Za-z,-]+(?:\s*,\s*PH)?)?\s*(.+)$/.exec(rule);
    if (!m) return null;
    const rawDays = m[1]?.trim() ?? "Mo-Su";
    const body = m[2]!.trim();

    if (/^PH$/i.test(rawDays)) {
      rows.push({
        days: "Bank holidays",
        hours: /^off$/i.test(body) ? "Closed" : body,
        isToday: false,
      });
      continue;
    }

    const cleanDays = stripPhTokens(rawDays);
    if (!cleanDays) return null;

    const dayLabel = formatDayExpression(cleanDays);
    if (!dayLabel) return null;

    const hoursLabel = /^off$/i.test(body)
      ? "Closed"
      : body.replace(/\s*-\s*/g, "–").replace(/\s*,\s*/g, ", ");

    rows.push({
      days: dayLabel,
      hours: hoursLabel,
      isToday: dayMatches(cleanDays, dayIdx),
    });
  }

  return rows.length ? rows : null;
}

function formatDayExpression(expr: string): string | null {
  const parts: string[] = [];
  for (const token of expr.split(",")) {
    const t = token.trim();
    if (!t) continue;
    if (t === "Mo-Su") return "Every day";
    if (t === "Mo-Fr") {
      parts.push("Mon–Fri");
      continue;
    }
    if (t === "Sa-Su") {
      parts.push("Sat–Sun");
      continue;
    }
    const range = t.split("-").map((s) => s.trim());
    if (range.length === 1) {
      if (!DAY_FULL[range[0]!]) return null;
      parts.push(DAY_FULL[range[0]!]!);
    } else if (range.length === 2) {
      if (!DAY_FULL[range[0]!] || !DAY_FULL[range[1]!]) return null;
      parts.push(`${range[0]!.replace("Mo", "Mon").replace("Tu", "Tue").replace("We", "Wed").replace("Th", "Thu").replace("Fr", "Fri").replace("Sa", "Sat").replace("Su", "Sun")}–${range[1]!.replace("Mo", "Mon").replace("Tu", "Tue").replace("We", "Wed").replace("Th", "Thu").replace("Fr", "Fri").replace("Sa", "Sat").replace("Su", "Sun")}`);
    } else {
      return null;
    }
  }
  return parts.length ? parts.join(", ") : null;
}

function stripPhTokens(part: string): string {
  return part
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s && !/^PH$/i.test(s))
    .join(",");
}

/** "Mo", "Mo-Fr" and "Mo,We,Fr" against a 0=Monday index. Anything unparseable
    is treated as not matching, because guessing a venue open is worse than silence. */
function dayMatches(part: string, dayIdx: number): boolean {
  for (const token of part.split(",")) {
    const range = token.trim().split("-").map((s) => s.trim());
    if (range.length === 1) {
      const idx = (WEEKDAYS as readonly string[]).indexOf(range[0]!);
      if (idx === dayIdx) return true;
    } else if (range.length === 2) {
      const a = (WEEKDAYS as readonly string[]).indexOf(range[0]!);
      const b = (WEEKDAYS as readonly string[]).indexOf(range[1]!);
      if (a === -1 || b === -1) continue;
      if (a <= b) {
        if (dayIdx >= a && dayIdx <= b) return true;
      } else if (dayIdx >= a || dayIdx <= b) {
        return true;
      }
    }
  }
  return false;
}

function toMinutes(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 24 || min > 59) return null;
  return h * 60 + min;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * "2023-10-16" -> "16 Oct 2023". Parsed as text, never through `Date`: a date-only
 * string read as UTC midnight is the previous day in the Americas, and this is
 * the one date on the site that must not move.
 */
export function formatCheckedDate(iso: string | null | undefined): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  if (!m) return null;
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  return `${Number(m[3])} ${MONTHS[month - 1]} ${m[1]}`;
}

/** A two-line address. Postcode is the useful half and goes second so it is never truncated. */
export function formatAddress(p: {
  street?: string | null;
  city?: string | null;
  postcode?: string | null;
}): string {
  return [p.street, p.city].filter(Boolean).join(", ") + (p.postcode ? ` ${p.postcode}` : "");
}

/** "3 selections" -> "Cafés, Pubs". Used on the venue page to explain what a pin means. */
export function joinList(items: readonly string[], conjunction = "and"): string {
  if (!items.length) return "";
  if (items.length === 1) return items[0]!;
  return `${items.slice(0, -1).join(", ")} ${conjunction} ${items[items.length - 1]}`;
}

export function pluralise(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;
}
