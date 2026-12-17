#!/usr/bin/env node
/**
 * Sync open Creature Comforts Vets clinics from official JSON-LD schemas on
 * https://www.creaturecomforts.co.uk/locations/<slug> into
 * `content/places/creature-comforts.yaml`.
 *
 * Refines rounded coordinates (e.g. 2 d.p. JSON-LD points) via postcodes.io so
 * pins land accurately on the building rather than town-centre fallbacks.
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import YAML from "yaml";
import { ROOT, USER_AGENT, isoNow } from "./lib/content.mjs";

const BASE = "https://www.creaturecomforts.co.uk";
const OUT_FILE = join(ROOT, "content", "places", "creature-comforts.yaml");

const KNOWN_SLUGS = [
  "balham",
  "barnet",
  "beaconsfield",
  "beckenham",
  "blackheath",
  "chelsea",
  "chiswick",
  "clapham-junction",
  "cobham",
  "east-dulwich",
  "kentish-town",
  "mill-hill",
  "muswell-hill",
  "notting-hill",
  "putney",
  "reigate",
  "ruislip",
  "st-albans",
  "st-johns-wood",
  "tunbridge-wells",
  "twickenham",
  "west-hampstead",
];

const DAY_ABBR = {
  monday: "Mo",
  tuesday: "Tu",
  wednesday: "We",
  thursday: "Th",
  friday: "Fr",
  saturday: "Sa",
  sunday: "Su",
};

function toOsmOpeningHours(specs) {
  if (!Array.isArray(specs) || !specs.length) return null;
  const parts = [];
  for (const s of specs) {
    const days = (Array.isArray(s.dayOfWeek) ? s.dayOfWeek : [s.dayOfWeek])
      .filter(Boolean)
      .map((d) => DAY_ABBR[String(d).toLowerCase()])
      .filter(Boolean);
    const opens = String(s.opens ?? "").slice(0, 5);
    const closes = String(s.closes ?? "").slice(0, 5);
    if (!days.length || !/^\d\d:\d\d$/.test(opens) || !/^\d\d:\d\d$/.test(closes)) continue;
    const dayStr =
      days.length === 5 && days.join(",") === "Mo,Tu,We,Th,Fr"
        ? "Mo-Fr"
        : days.length === 2 && days.join(",") === "Sa,Su"
          ? "Sa-Su"
          : days.length === 7
            ? "Mo-Su"
            : days.join(",");
    parts.push(`${dayStr} ${opens}-${closes}`);
  }
  return parts.length ? parts.join("; ") : null;
}

function isLowPrecision(lat, lon) {
  const decimals = (n) => (String(n).split(".")[1] ?? "").length;
  return decimals(lat) <= 2 || decimals(lon) <= 2;
}

async function lookupPostcode(postcode) {
  if (!postcode) return null;
  const clean = postcode.replace(/\s+/g, "").toUpperCase();
  try {
    const r = await fetch(`https://api.postcodes.io/postcodes/${encodeURIComponent(clean)}`, {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return null;
    const body = await r.json();
    const res = body?.result;
    if (typeof res?.latitude === "number" && typeof res?.longitude === "number") {
      return { lat: res.latitude, lon: res.longitude };
    }
  } catch {
    /* ignore */
  }
  return null;
}

async function discoverSlugs() {
  try {
    const r = await fetch(`${BASE}/sitemap.xml`, {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) return KNOWN_SLUGS;
    const xml = await r.text();
    const found = new Set(KNOWN_SLUGS);
    for (const m of xml.matchAll(/https:\/\/www\.creaturecomforts\.co\.uk\/locations\/([a-z0-9-]+)/gi)) {
      const slug = m[1].toLowerCase();
      if (!slug.endsWith("-waitlist") && slug !== "clapham" && slug !== "battersea-clapham") {
        found.add(slug);
      }
    }
    return [...found].sort();
  } catch {
    return KNOWN_SLUGS;
  }
}

async function fetchClinic(slug) {
  const url = `${BASE}/locations/${slug}`;
  const r = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; PamperedBot/1.0; +https://pampered.korg-e.com/)" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!r.ok) return { slug, skip: `http-${r.status}` };
  const html = await r.text();
  const lds = [...html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)]
    .map((m) => {
      try {
        return JSON.parse(m[1]);
      } catch {
        return null;
      }
    })
    .filter(Boolean);

  const vet = lds.find(
    (x) =>
      x["@type"] === "VeterinaryCare" ||
      x["@type"] === "LocalBusiness" ||
      (x.address && x.geo),
  );
  if (!vet || !vet.address?.streetAddress || !vet.geo?.latitude || !vet.geo?.longitude) {
    return { slug, skip: "no-published-address" };
  }

  let lat = Number(vet.geo.latitude);
  let lon = Number(vet.geo.longitude);
  const postcode = String(vet.address.postalCode ?? "").trim() || undefined;
  if (isLowPrecision(lat, lon) && postcode) {
    const refined = await lookupPostcode(postcode);
    if (refined) {
      lat = refined.lat;
      lon = refined.lon;
    }
  }

  const rawName = String(vet.name ?? `Creature Comforts Vets ${slug}`).replace(/\s+[–—-]\s+/g, " ");
  const openingHours = toOsmOpeningHours(vet.openingHoursSpecification);
  const phone = String(vet.telephone ?? "").trim() || undefined;
  const street = String(vet.address.streetAddress).trim();
  const city = String(vet.address.addressLocality ?? "").trim() || "London";

  return {
    slug,
    place: {
      id: `creature-comforts-${slug}`,
      name: rawName,
      source: "curated",
      verified: true,
      selections: ["vet"],
      lat: Math.round(lat * 1_000_000) / 1_000_000,
      lon: Math.round(lon * 1_000_000) / 1_000_000,
      street,
      city,
      ...(postcode ? { postcode } : {}),
      ...(phone ? { phone } : {}),
      website: `${BASE}/locations/${slug}`,
      operator: "Creature Comforts",
      brand: "Creature Comforts",
      ...(openingHours ? { opening_hours: openingHours } : {}),
      dog_policy: "yes",
      checked_on: isoNow().slice(0, 10),
      notes: "Creature Comforts Vets clinic. Membership plans and online booking available on creaturecomforts.co.uk.",
    },
  };
}

async function main() {
  const slugs = await discoverSlugs();
  const results = await Promise.all(slugs.map(fetchClinic));
  const seenAddr = new Set();
  const places = [];
  for (const r of results) {
    if (!r.place) continue;
    const key = `${r.place.street.toLowerCase()}|${(r.place.postcode ?? "").toLowerCase()}`;
    if (seenAddr.has(key)) continue;
    seenAddr.add(key);
    places.push(r.place);
  }
  const skipped = results.filter((r) => r.skip);

  const header =
    "# Open Creature Comforts Vets clinics imported from official location JSON-LD schemas.\n" +
    "# Regenerate with `npm run refresh:cc`. Upcoming waitlist-only towns are omitted until an address is published.\n\n";

  await writeFile(OUT_FILE, header + YAML.stringify({ version: 1, places }), "utf8");
  console.log(`Wrote ${places.length} open Creature Comforts clinics to content/places/creature-comforts.yaml`);
  if (skipped.length) {
    console.log("Skipped:", skipped.map((s) => `${s.slug} (${s.skip})`).join(", "));
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
