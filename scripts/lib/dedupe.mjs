/**
 * Deterministic multi-signal deduplication and cross-source field enrichment.
 *
 * Used by `scripts/build-index.mjs` and `scripts/refresh-overture.mjs` so
 * OpenStreetMap, Overture Maps, UK Parks (OGL v3.0), FHRS, and curated places
 * merge without creating nearby duplicate pins or false-positive collisions.
 */

export function distMetres(lat1, lon1, lat2, lon2) {
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dphi = p2 - p1;
  const dl = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dphi / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function normalisePhone(raw) {
  if (!raw) return null;
  let digits = String(raw).replace(/[^\d+]/g, "");
  if (digits.startsWith("+44")) digits = "0" + digits.slice(3);
  else if (digits.startsWith("0044")) digits = "0" + digits.slice(4);
  digits = digits.replace(/\D/g, "");
  return digits.length >= 9 ? digits : null;
}

export function normalisePostcode(raw) {
  if (!raw) return null;
  const clean = String(raw).toUpperCase().replace(/[^A-Z0-9]/g, "");
  return clean.length >= 5 ? clean : null;
}

const GENERIC_WORDS = new Set([
  "the",
  "a",
  "an",
  "and",
  "of",
  "at",
  "in",
  "on",
  "ltd",
  "limited",
  "plc",
  "uk",
  "vet",
  "vets",
  "veterinary",
  "practice",
  "clinic",
  "centre",
  "center",
  "surgery",
  "hospital",
  "group",
  "care",
  "animal",
  "animals",
  "pet",
  "pets",
  "grooming",
  "groomer",
  "groomers",
  "salon",
  "dog",
  "dogs",
  "pub",
  "inn",
  "tavern",
  "cafe",
  "coffee",
  "house",
  "bar",
  "restaurant",
  "hotel",
  "kennels",
  "boarding",
  "park",
  "field",
  "secure",
  "walking",
  "country",
  "nature",
  "reserve",
  "local",
  "national",
]);

const BASIC_WORDS = new Set(["the", "a", "an", "and"]);

function rawTokens(name) {
  let s = String(name ?? "").trim();
  // Strip parenthetical descriptors like "(farm animal and pet care)"
  s = s.replace(/\([^)]*\)/g, " ");
  // Strip trailing location qualifiers after " - " or ", " when preceded by >= 2 words
  const dashSplit = s.split(/\s+[-–—]\s+/);
  if (dashSplit.length > 1 && dashSplit[0].trim().split(/\s+/).length >= 2) {
    s = dashSplit[0];
  }
  const commaSplit = s.split(/,\s+/);
  if (commaSplit.length > 1 && commaSplit[0].trim().split(/\s+/).length >= 2) {
    s = commaSplit[0];
  }
  return s
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9 ]/g, " ")
    .split(/\s+/)
    .filter((t) => t && !BASIC_WORDS.has(t));
}

export function cleanNameTokens(name) {
  const raw = rawTokens(name);
  const distinctive = raw.filter((t) => !GENERIC_WORDS.has(t));
  return new Set(distinctive.length ? distinctive : raw);
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let overlap = 0;
  for (const t of a) if (b.has(t)) overlap++;
  return overlap / (a.size + b.size - overlap);
}

function sharedCount(a, b) {
  let n = 0;
  for (const t of a) if (b.has(t)) n++;
  return n;
}

function isSubset(small, big) {
  if (!small.size || small.size > big.size) return false;
  for (const t of small) if (!big.has(t)) return false;
  return true;
}

export function namesSimilar(a, b) {
  const ta = cleanNameTokens(a);
  const tb = cleanNameTokens(b);
  if (!ta.size || !tb.size) return false;
  if (jaccard(ta, tb) >= 0.5) return true;
  const smaller = ta.size <= tb.size ? ta : tb;
  const larger = ta.size <= tb.size ? tb : ta;
  if (smaller.size >= 2 && isSubset(smaller, larger)) return true;

  const ra = new Set(rawTokens(a));
  const rb = new Set(rawTokens(b));
  return jaccard(ra, rb) >= 0.5;
}

/**
 * Find the closest duplicate in `nearby` using phone, postcode+token, or
 * normalised distinctive-token similarity.
 */
export function findDuplicateMatch(candidate, nearby, { radiusM = 120, parkMode = false } = {}) {
  const candPhone = normalisePhone(candidate.phone);
  const candPc = normalisePostcode(candidate.postcode);
  const candTokens = cleanNameTokens(candidate.name);
  const candRaw = new Set(rawTokens(candidate.name));
  const nameRadius = parkMode ? Math.max(radiusM, 250) : radiusM;

  let best = null;
  let bestScore = Infinity;

  for (const c of nearby) {
    const d = distMetres(candidate.lat, candidate.lon, c.lat, c.lon);

    // 1. Exact UK phone match within 500 m
    if (candPhone && d <= 500) {
      const cPhone = normalisePhone(c.phone);
      if (cPhone && cPhone === candPhone) {
        if (d < bestScore) {
          best = c;
          bestScore = d;
        }
        continue;
      }
    }

    if (!candidate.name || !c.name) continue;

    // 2. Exact postcode + at least 1 shared distinctive token within 150 m
    if (candPc && d <= 150) {
      const cPc = normalisePostcode(c.postcode);
      if (cPc && cPc === candPc) {
        const cTokens = cleanNameTokens(c.name);
        const cRaw = new Set(rawTokens(c.name));
        if (sharedCount(candTokens, cTokens) >= 1 || jaccard(candRaw, cRaw) >= 0.35) {
          if (d < bestScore) {
            best = c;
            bestScore = d;
          }
          continue;
        }
      }
    }

    // 3. Name similarity within spatial radius
    if (d <= nameRadius && namesSimilar(candidate.name, c.name)) {
      if (d < bestScore) {
        best = c;
        bestScore = d;
      }
    }
  }

  return best;
}

const BACKFILL_FIELDS = [
  "phone",
  "website",
  "street",
  "city",
  "postcode",
  "brand",
  "operator",
  "opening_hours",
  "image",
  "description",
  "designation",
  "area_ha",
  "ne_entity",
  "source_url",
  "overture_id",
  "fhrs_id",
  "fhrs_rating",
  "fhrs_date",
  "instagram",
  "facebook",
  "email",
  "dog_water",
  "dog_treats",
  "dog_menu",
  "notes",
];

/**
 * Merge incoming enrichment fields into `target` without overwriting existing
 * primary values, and record `sourceTag` in `target.extra_sources`.
 */
export function mergeEnrichment(target, incoming, sourceTag) {
  if (Array.isArray(incoming.selections)) {
    for (const s of incoming.selections) {
      if (!target.selections.includes(s)) target.selections.push(s);
    }
  } else if (incoming.selection && !target.selections.includes(incoming.selection)) {
    target.selections.push(incoming.selection);
  }

  for (const field of BACKFILL_FIELDS) {
    if ((target[field] == null || target[field] === "") && incoming[field] != null && incoming[field] !== "") {
      target[field] = incoming[field];
    }
  }

  if (sourceTag) {
    target.extra_sources = target.extra_sources ?? [];
    if (!target.extra_sources.includes(sourceTag)) target.extra_sources.push(sourceTag);
  }
  return target;
}
