/**
 * Pure, deterministic HTML text extraction and dog-friendly policy classifier
 * for official venue websites.
 *
 * Conservative by design: rejects pages stating "no dogs", "assistance dogs
 * only", "guide dogs only", or "no pets", and scrubs pub names ("The Dog &
 * Duck", "BrewDog") and food idioms ("hot dog") before matching explicit
 * welcoming phrases.
 */

const ENTITY_MAP = new Map([
  ["&amp;", "&"],
  ["&lt;", "<"],
  ["&gt;", ">"],
  ["&quot;", '"'],
  ["&#39;", "'"],
  ["&apos;", "'"],
  ["&nbsp;", " "],
  ["&rsquo;", "'"],
  ["&lsquo;", "'"],
  ["&rdquo;", '"'],
  ["&ldquo;", '"'],
  ["&ndash;", "-"],
  ["&mdash;", "-"],
]);

function decodeEntities(str) {
  return str
    .replace(/&(?:amp|lt|gt|quot|#39|apos|nbsp|rsquo|lsquo|rdquo|ldquo|ndash|mdash);/gi, (m) =>
      ENTITY_MAP.get(m.toLowerCase()) ?? " ",
    )
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 31 && code < 65535 ? String.fromCharCode(code) : " ";
    });
}

function collectJsonLdStrings(node, out) {
  if (!node) return;
  if (typeof node === "string") {
    if (node.length > 3 && node.length < 2000) out.push(node);
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdStrings(item, out);
    return;
  }
  if (typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      if (k === "description" || k === "amenityFeature" || k === "slogan" || k === "name" || k === "value") {
        collectJsonLdStrings(v, out);
      }
    }
  }
}

export function extractVisibleText(html) {
  if (!html || typeof html !== "string") return "";
  const extra = [];

  // Extract meta descriptions
  const metaRe = /<meta\b[^>]*(?:name=["'](?:description|twitter:description)["']|property=["']og:description["'])[^>]*content=["']([^"']+)["'][^>]*>/gi;
  for (const m of html.matchAll(metaRe)) {
    extra.push(decodeEntities(m[1]));
  }
  const metaRevRe = /<meta\b[^>]*content=["']([^"']+)["'][^>]*(?:name=["'](?:description|twitter:description)["']|property=["']og:description["'])[^>]*>/gi;
  for (const m of html.matchAll(metaRevRe)) {
    extra.push(decodeEntities(m[1]));
  }

  // Extract JSON-LD descriptions / amenityFeature strings
  const jsonLdRe = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(jsonLdRe)) {
    try {
      const parsed = JSON.parse(m[1]);
      collectJsonLdStrings(parsed, extra);
    } catch {
      /* ignore malformed JSON-LD */
    }
  }

  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/?(?:p|div|li|br|hr|h[1-6]|section|article|tr|td|th|dd|dt|blockquote)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");

  const bodyText = decodeEntities(cleaned)
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");

  const metaText = extra.map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
  return metaText ? `${metaText}\n${bodyText}` : bodyText;
}

const SUBPAGE_KEYWORD_RE = /\b(?:dog|dogs|doggy|puppy|puppies|pooch|pet|pets|faq|faqs|about|visit|info|facilities|features|garden|terrace|policies|policy)\b/i;
const SKIP_EXT_RE = /\.(?:pdf|jpg|jpeg|png|gif|webp|svg|css|js|xml|zip|mp4|mp3)$/i;

export function findSubpageCandidates(html, baseUrl) {
  if (!html || !baseUrl) return [];
  let origin;
  let baseHref;
  try {
    const u = new URL(baseUrl);
    origin = u.origin;
    baseHref = u.href;
  } catch {
    return [];
  }

  const scored = new Map();
  const linkRe = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (const m of html.matchAll(linkRe)) {
    const rawHref = m[1].trim();
    if (!rawHref || /^(?:mailto:|tel:|javascript:)/i.test(rawHref)) continue;
    const anchorText = decodeEntities(m[2].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

    let resolved;
    try {
      const u = new URL(rawHref, baseHref);
      if (u.origin !== origin) continue;
      if (SKIP_EXT_RE.test(u.pathname)) continue;
      u.hash = "";
      resolved = u.href;
    } catch {
      continue;
    }

    if (resolved === baseHref) continue;
    const combined = `${resolved} ${anchorText}`;
    if (!SUBPAGE_KEYWORD_RE.test(combined)) continue;

    let score = 1;
    if (/\b(?:dog|dogs|doggy|pooch|pet|pets)\b/i.test(resolved)) score += 10;
    if (/\b(?:dog|dogs|doggy|pooch|pet|pets)\b/i.test(anchorText)) score += 8;
    if (/\bfaq|faqs\b/i.test(combined)) score += 5;
    if (/\babout|visit|policy|policies\b/i.test(combined)) score += 2;

    const prev = scored.get(resolved) ?? 0;
    if (score > prev) scored.set(resolved, score);
  }

  return [...scored.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([url]) => url);
}

const IDIOM_SCRUB_RE =
  /\b(?:hot\s+dogs?|corn\s+dogs?|chilli\s+dogs?|chili\s+dogs?|salty\s+dogs?|hair\s+of\s+the\s+dog|dog\s+days|top\s+dog|underdogs?|lucky\s+dogs?|doghouse|brewdog|dog\s+(?:and|&)\s+duck|black\s+dog|red\s+dog|spotted\s+dog|mad\s+dog|wild\s+dog|lazy\s+dog|yellow\s+dog|sheep\s+dog|gun\s+dog|sea\s+dog)\b/gi;

const HARD_NEGATIVE_RE =
  /\b(?:no\s+dogs(?:\s+allowed|\s+permitted|\s+please)?|sorry,?\s+no\s+dogs|dogs?\s+(?:are\s+)?not\s+(?:allowed|permitted|admitted|welcome[d]?)|not\s+dog[- ]friendly|aren['’]t\s+dog[- ]friendly|unable\s+to\s+(?:allow|welcome|accommodate)\s+dogs?|cannot\s+(?:allow|welcome|accommodate)\s+dogs?|do\s+not\s+allow\s+dogs?|don['’]t\s+allow\s+dogs?|assistance\s+dogs?\s+only|guide\s+dogs?\s+only|service\s+dogs?\s+only|only\s+(?:assistance|guide|service)\s+dogs?|except\s+(?:for\s+)?(?:assistance|guide|service)\s+dogs?|no\s+pets(?:\s+allowed|\s+permitted)?|pets?\s+(?:are\s+)?not\s+(?:allowed|permitted))\b/i;

const AREA_QUALIFIED_NEG_RE =
  /\b(?:no\s+dogs|dogs?\s+(?:are\s+)?not\s+(?:allowed|permitted)|(?:other\s+)?dogs?\s+(?:cannot|can['’]t)\s+(?:join|come|enter)(?:\s+us)?)\s+(?:in\s+the\s+(?:restaurant|dining\s+room|main\s+dining|indoor|inside|upstairs|kitchen)|inside|indoors)\b/i;

const ASSISTANCE_SENTENCE_RE = /\b(?:guide|assistance|support|service)\s+(?:and\s+(?:guide|assistance|support|service)\s+)?dogs?\b/i;

const POSITIVE_PATTERNS = [
  /\bdog[- ]friendly\b/i,
  /\bdogs?\s+(?:are\s+)?(?:very\s+|always\s+|warmly\s+|more\s+than\s+)?welcome[d]?\b/i,
  /\bwell[- ]behaved\s+dogs?\b/i,
  /\bdogs?\s+(?:are\s+)?(?:allowed|permitted)\b/i,
  /\bdogs?\b[^.!?\n]{0,70}\b(?:more\s+than\s+)?welcome[d]?\s+(?:in|on|at)\s+(?:our|the)\s+(?:outdoor|outside|garden|terrace|patio|courtyard|bar|pub)\b/i,
  /\bfour[- ]legged\s+friends?\b/i,
  /\bpooches?\s+(?:are\s+)?(?:always\s+|very\s+)?welcome[d]?\b/i,
  /\bpaws?\s+(?:are\s+)?(?:always\s+|very\s+)?welcome[d]?\b/i,
  /\bbring\s+your\s+(?:dog|pup|pooch|four[- ]legged)\b/i,
  /\bdog(?:gy)?\s+menu\b|\bpuppucc?ino\b/i,
  /\b(?:fresh\s+)?water\s+bowls?\s+for\s+(?:your\s+)?dogs?\b|\bdog\s+water\s+bowls?\b|\b(?:free\s+)?dog\s+treats?\b/i,
];

const LOCAL_NEG_RE =
  /\b(?:not\s+dog[- ]friendly|aren['’]t\s+dog[- ]friendly|no\s+dogs|dogs?\s+(?:are\s+)?not\s+(?:allowed|permitted|welcome[d]?)|unfortunately\s+we\s+(?:cannot|can['’]t)|sorry,?\s+no\s+dogs|assistance\s+dogs?\s+only|guide\s+dogs?\s+only|service\s+dogs?\s+only|except\s+(?:for\s+)?(?:assistance|guide|service)\s+dogs?)\b/i;

const INSIDE_HINT_RE = /\b(?:inside|indoors|throughout|bar\s+area|main\s+bar|taproom|caf[eé]\s+area|dining\s+room)\b/i;
const OUTSIDE_HINT_RE = /\b(?:outside|outdoor|outdoors|beer\s+garden|garden|terrace|patio|courtyard|al\s+fresco|pavement)\b/i;

const WATER_RE = /\b(?:water\s+bowls?|fresh\s+water|drinking\s+water|dog\s+bowls?|pup\s+bowls?)\b/i;
const TREATS_RE = /\b(?:dog\s+treats?|free\s+treats?|biscuits?\s+for\s+dogs?|puppucc?ino|dog\s+ice\s+cream)\b/i;
const MENU_RE = /\b(?:dog(?:gy)?\s+menu|paws?\s+menu|barkery)\b/i;
const CHAIN_WIDE_RE =
  /\b(?:all\s+(?:of\s+)?our\s+(?:pubs|cafes|caf[eé]s|restaurants|venues|sites|locations|bakeries|bars|taprooms)|every\s+(?:pub|venue|location|branch|site))\b/i;

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function scrubText(text, venueName) {
  let out = text;
  if (venueName && typeof venueName === "string") {
    const cleanName = venueName.trim();
    if (cleanName.length >= 3 && /\bdog|pup|pooch|paw\b/i.test(cleanName)) {
      out = out.replace(new RegExp(escapeRegex(cleanName), "gi"), " [VENUE] ");
    }
  }
  return out.replace(IDIOM_SCRUB_RE, " [ITEM] ");
}

function extractSnippet(text, matchIndex, matchLength) {
  const lineStart = Math.max(0, text.lastIndexOf("\n", matchIndex) + 1);
  const lineEndRaw = text.indexOf("\n", matchIndex + matchLength);
  const lineEnd = lineEndRaw === -1 ? text.length : lineEndRaw;

  let start = Math.max(lineStart, matchIndex - 70);
  // Don't bleed backward across a sentence boundary like "...?" into an FAQ question
  for (let i = matchIndex - 1; i >= start; i--) {
    if (text[i] === "?" || text[i] === "!" || (text[i] === "." && text[i + 1] === " ")) {
      start = i + 1;
      break;
    }
  }
  while (start < matchIndex && text[start] === " ") start++;

  let end = Math.min(lineEnd, matchIndex + matchLength + 95);

  // Align to word boundaries if sliced inside line
  if (start > lineStart) {
    const sp = text.indexOf(" ", start);
    if (sp !== -1 && sp < matchIndex) start = sp + 1;
  }
  if (end < lineEnd) {
    const sp = text.lastIndexOf(" ", end);
    if (sp > matchIndex + matchLength) end = sp;
  }

  let snippet = text.slice(start, end).replace(/\s+/g, " ").trim();
  if (snippet.length > 180) snippet = snippet.slice(0, 177).trimEnd() + "…";
  return snippet;
}

export function isBotChallengeHtml(html) {
  if (!html || typeof html !== "string") return false;
  if (html.length < 15_000 && /Just a moment\.\.\.|Attention Required!\s*\|\s*Cloudflare|cf-browser-verification|chk_jschl/i.test(html)) {
    return true;
  }
  return false;
}

function sentenceAt(text, idx, len) {
  let start = idx;
  while (start > 0 && !/[.!?\n]/.test(text[start - 1])) start--;
  let end = idx + len;
  while (end < text.length && !/[.!?\n]/.test(text[end])) end++;
  const punct = end < text.length ? text[end] : "";
  return { sentence: text.slice(start, end + (punct ? 1 : 0)).trim(), punct };
}

export function classifyDogFriendlyText(text, venueName = "") {
  if (!text || typeof text !== "string") {
    return { matched: false, reason: "empty" };
  }

  const scrubbed = scrubText(text, venueName);
  const hasHardNegative = HARD_NEGATIVE_RE.test(scrubbed);
  const hasAreaQualifiedNeg = AREA_QUALIFIED_NEG_RE.test(scrubbed);

  if (hasHardNegative && !hasAreaQualifiedNeg) {
    return { matched: false, reason: "negative-policy" };
  }

  for (const pat of POSITIVE_PATTERNS) {
    const flags = pat.flags.includes("g") ? pat.flags : pat.flags + "g";
    const re = new RegExp(pat.source, flags);
    for (const m of scrubbed.matchAll(re)) {
      const idx = m.index ?? 0;
      const { sentence, punct } = sentenceAt(scrubbed, idx, m[0].length);

      // Never treat an unanswered FAQ question ("Are you dog friendly?") or an
      // assistance-dogs-only sentence as a general pet-friendly endorsement.
      if (punct === "?") continue;
      if (ASSISTANCE_SENTENCE_RE.test(sentence)) continue;

      const winStart = Math.max(0, idx - 80);
      const winEnd = Math.min(scrubbed.length, idx + m[0].length + 80);
      const windowText = scrubbed.slice(winStart, winEnd);

      // Ignore match if its immediate window has an unqualified negative
      if (LOCAL_NEG_RE.test(windowText) && !AREA_QUALIFIED_NEG_RE.test(windowText)) {
        continue;
      }

      const snippet = extractSnippet(scrubbed, idx, m[0].length);
      const wideStart = Math.max(0, idx - 180);
      const wideEnd = Math.min(scrubbed.length, idx + m[0].length + 180);
      const wideContext = scrubbed.slice(wideStart, wideEnd);

      const wideAreaNeg = AREA_QUALIFIED_NEG_RE.test(wideContext);
      const mentionsOutside = OUTSIDE_HINT_RE.test(wideContext) || wideAreaNeg;
      const mentionsInside = INSIDE_HINT_RE.test(wideContext) && !wideAreaNeg;

      let dogPolicy = "yes";
      if (wideAreaNeg) dogPolicy = "outside";
      else if (mentionsOutside && !mentionsInside) dogPolicy = "outside";
      else if (mentionsInside) dogPolicy = "inside";

      return {
        matched: true,
        dogPolicy,
        snippet,
        dogWater: WATER_RE.test(wideContext) ? "yes" : null,
        dogTreats: TREATS_RE.test(wideContext) ? "yes" : null,
        dogMenu: MENU_RE.test(wideContext) ? "yes" : null,
        chainWide: CHAIN_WIDE_RE.test(wideContext),
      };
    }
  }

  if (hasHardNegative) return { matched: false, reason: "negative-policy" };
  return { matched: false, reason: "no-match" };
}
