/**
 * Verify dog/pet groomer websites cleanly from visible HTML text.
 * Reuses HTML extraction & bot-challenge detection from `./website-dog-check.mjs`.
 */
import { extractVisibleText, isBotChallengeHtml } from "./website-dog-check.mjs";

export { extractVisibleText, isBotChallengeHtml };

const PARKED_OR_CLOSED_RE =
  /\b(?:domain (?:is )?for sale|buy this domain|this domain has expired|parked free|sedoparking|afternic|godaddy\.com\/domainsearch|permanently closed|has now closed|business has closed|sadly closed)\b/i;

const GROOM_SERVICE_RES = [
  { tag: "dog-grooming", re: /\b(?:dog|puppy|canine|pooch)\s+groom(?:ing|er|ers)\b/i },
  { tag: "pet-grooming", re: /\bpet\s+groom(?:ing|er|ers)\b/i },
  { tag: "full-groom", re: /\b(?:full\s+groom|puppy\s+groom|hand\s+stripping|deshedding|de-shedding)\b/i },
  { tag: "bath-brush", re: /\b(?:bath\s*(?:&|and)\s*brush|blueberry\s+facial|ultrasonic\s+teeth)\b/i },
  { tag: "nail-clip", re: /\b(?:nail\s+(?:clipping|trimming|trim)|ear\s+cleaning)\b/i },
  { tag: "groom-salon", re: /\bgrooming\s+(?:salon|parlour|parlor|studio|boutique|spa)\b/i },
  { tag: "dog-spa", re: /\b(?:dog|pet|canine)\s+(?:spa|wash|stylist)\b/i },
];

const DOG_CONTEXT_RE = /\b(?:dog|dogs|puppy|puppies|canine|pooch|pet|pets)\b/i;
const HUMAN_HAIR_ONLY_RE = /\b(?:hairdresser|barber\s*shop|balayage|highlights|keratin|extensions|manicure|pedicure|acrylics)\b/i;

function splitSentences(text) {
  return String(text ?? "")
    .split(/(?<=[.!?|])\s+|\s*\|\s*|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 10 && s.length <= 360);
}

function trimSnippet(s, max = 140) {
  const clean = s.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}

/**
 * Inspect extracted visible text from a business website and determine whether
 * it is an active dog/pet grooming business.
 */
export function classifyGroomerText(text, _venueName = "") {
  const normalized = String(text ?? "").replace(/\s+/g, " ").trim();
  if (normalized.length < 25) {
    return { matched: false, reason: "empty", services: [], snippet: null };
  }

  if (PARKED_OR_CLOSED_RE.test(normalized.slice(0, 1200))) {
    return { matched: false, reason: "parked-or-closed", services: [], snippet: null };
  }

  const services = [];
  for (const { tag, re } of GROOM_SERVICE_RES) {
    if (re.test(normalized)) services.push(tag);
  }

  if (!services.length) {
    if (HUMAN_HAIR_ONLY_RE.test(normalized) && !DOG_CONTEXT_RE.test(normalized)) {
      return { matched: false, reason: "human-salon", services: [], snippet: null };
    }
    return { matched: false, reason: "no-grooming-match", services: [], snippet: null };
  }

  // Pick a concise, informative sentence mentioning grooming
  let bestSentence = null;
  for (const sent of splitSentences(text)) {
    if (GROOM_SERVICE_RES.some(({ re }) => re.test(sent))) {
      bestSentence = sent;
      if (sent.length >= 30) break;
    }
  }

  const snippet = bestSentence ? trimSnippet(bestSentence) : trimSnippet(normalized);
  return {
    matched: true,
    reason: "matched",
    services,
    snippet,
  };
}
