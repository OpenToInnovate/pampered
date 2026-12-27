/**
 * Cartoon game-location shop pins and cluster medallions, generated as crisp
 * 2x SVG sprites from `selections.yaml` colours and `src/map/icons.tsx`.
 */
import { getIconDef } from "./icon-paths";

export const PIN_WIDTH = 76;
export const PIN_HEIGHT = 92;
export const CLUSTER_SIZE = 84;

const HEX = /^#[0-9a-f]{6}$/i;
const INK = "#2C2018";
const GOLD = "#FFD23F";

export type ClusterTier = "sm" | "md" | "lg";

const CLUSTER_COLOURS: Record<ClusterTier, { fill: string; rim: string }> = {
  sm: { fill: "#FF8A34", rim: "#FFB26B" },
  md: { fill: "#F25449", rim: "#FF8A80" },
  lg: { fill: "#8247E5", rim: "#B185FF" },
};

/** Sub-icons available for refining `food-drink` pins by venue type. */
export const FOOD_DRINK_GLYPHS = ["pint", "cup", "glass", "cone", "fork"] as const;
export type FoodDrinkGlyph = (typeof FOOD_DRINK_GLYPHS)[number];

/**
 * Picks a more specific marker glyph for food-drink venues (pint for pubs,
 * cup for cafés/bakeries, glass for wine/cocktail bars, cone for ice cream,
 * fork for restaurants) so pins tell you what a place is at a glance.
 */
export function inferFoodDrinkGlyph(place: {
  name?: string | null;
  cuisine?: string | null;
  description?: string | null;
}): FoodDrinkGlyph {
  const hay = `${place.name ?? ""} ${place.cuisine ?? ""} ${place.description ?? ""}`.toLowerCase();
  if (/ice[\s-]?cream|gelato|sorbet|froyo/.test(hay)) return "cone";
  if (
    /\b(coffee|cafe|café|espresso|roaster|roastery|matcha|tea\s*room|tea\s*house|teahouse|patisserie|bakery|bakehouse|boulangerie|sourdough|croissant)\b/.test(
      hay,
    )
  ) {
    return "cup";
  }
  if (
    /\b(brewery|taproom|brewpub|pub|tavern|inn|arms|alehouse|freehouse|public house|beer garden|cider)\b/.test(
      hay,
    )
  ) {
    return "pint";
  }
  if (/\b(wine\s*bar|cocktail|speakeasy|gin\s*bar|prosecco|champagne|vermouth)\b/.test(hay)) {
    return "glass";
  }
  if (/\bbar\b/.test(hay) && !/\b(coffee|salad|juice|sushi|snack|breakfast)\s*bar\b/.test(hay)) {
    return "glass";
  }
  return "fork";
}

function renderGlyphSvg(iconName: string, iconColour = "#FFFFFF"): string {
  const def = getIconDef(iconName);
  const safeColour = HEX.test(iconColour) ? iconColour : "#FFFFFF";
  const fillPath = def.fill ? `<path d="${def.fill}" fill="${safeColour}" stroke="none"/>` : "";
  const strokePath = def.stroke
    ? `<path d="${def.stroke}" fill="none" stroke="${safeColour}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>`
    : "";
  // 24x24 icon box scaled 1.12x -> 26.88x26.88 centered inside the inner medallion at (38, 36)
  return `<g transform="translate(24.56, 22.56) scale(1.12)">${fillPath}${strokePath}</g>`;
}

/**
 * Chunky sticker-style game drop-pin anchored at the bottom tip (38, 86).
 * Includes a ground shadow, white sticker border, dark comic outline,
 * high-contrast inner medallion with coloured category glyph, and optional
 * perk/hero stars.
 */
export function gamePinSvg(
  colour: string,
  iconName: string,
  opts?: { selected?: boolean; starred?: boolean; iconColour?: string; outlineColour?: string },
): string {
  const fill = HEX.test(colour) ? colour : "#21768B";
  const outline = opts?.outlineColour && HEX.test(opts.outlineColour) ? opts.outlineColour : INK;
  const iconColour = opts?.iconColour && HEX.test(opts.iconColour) ? opts.iconColour : fill;
  const selected = !!opts?.selected;
  const starred = !!opts?.starred;
  const bodyPath = "M38 82 C38 82 14 58 14 36 A24 24 0 1 1 62 36 C62 58 38 82 38 82 Z";

  const aura = selected
    ? `<path d="${bodyPath}" fill="none" stroke="${GOLD}" stroke-width="14" stroke-linejoin="round" opacity="0.92"/>`
    : "";

  const starBadge = starred
    ? `<g transform="translate(59, 17)">
        <circle cx="0" cy="0" r="10.5" fill="${GOLD}" stroke="${outline}" stroke-width="2.4"/>
        <path d="M0-5.6 L1.7-1.7 L5.8 0 L1.7 1.7 L0 5.6 L-1.7 1.7 L-5.8 0 L-1.7-1.7 Z" fill="#FFFFFF"/>
      </g>`
    : "";

  const crownStar = selected
    ? `<g transform="translate(38, 9)">
        <path d="M0-7.5 L2.2-2.2 L7.8-1.7 L3.4 2 L4.8 7.5 L0 4.4 L-4.8 7.5 L-3.4 2 L-7.8-1.7 L-2.2-2.2 Z" fill="${GOLD}" stroke="${outline}" stroke-width="2" stroke-linejoin="round"/>
      </g>`
    : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${PIN_WIDTH}" height="${PIN_HEIGHT}" viewBox="0 0 ${PIN_WIDTH} ${PIN_HEIGHT}">
  <ellipse cx="38" cy="86" rx="${selected ? 18 : 14}" ry="${selected ? 5 : 4}" fill="rgba(44,32,24,0.26)"/>
  ${aura}
  <path d="${bodyPath}" fill="#FFFFFF" stroke="#FFFFFF" stroke-width="8" stroke-linejoin="round"/>
  <path d="${bodyPath}" fill="${fill}" stroke="${outline}" stroke-width="3.2" stroke-linejoin="round"/>
  <circle cx="38" cy="36" r="16.5" fill="#FFFFFF" stroke="${outline}" stroke-width="1.8" opacity="0.97"/>
  <path d="M22 25 A18 18 0 0 1 46 17.5" fill="none" stroke="rgba(255,255,255,0.42)" stroke-width="2.8" stroke-linecap="round"/>
  ${renderGlyphSvg(iconName, iconColour)}
  ${starBadge}
  ${crownStar}
</svg>`;
}

/** Playful comic-bordered sticker medallion for clustered shop packs. */
export function clusterBadgeSvg(tier: ClusterTier): string {
  const palette = CLUSTER_COLOURS[tier] ?? CLUSTER_COLOURS.sm;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CLUSTER_SIZE}" height="${CLUSTER_SIZE}" viewBox="0 0 ${CLUSTER_SIZE} ${CLUSTER_SIZE}">
  <ellipse cx="42" cy="76" rx="22" ry="5" fill="rgba(44,32,24,0.24)"/>
  <circle cx="42" cy="42" r="34" fill="#FFFFFF" stroke="#FFFFFF" stroke-width="2"/>
  <circle cx="42" cy="42" r="30.5" fill="${palette.fill}" stroke="${INK}" stroke-width="3.4"/>
  <circle cx="42" cy="42" r="26" fill="none" stroke="${palette.rim}" stroke-width="2" opacity="0.7"/>
  <path d="M24 27 A22 22 0 0 1 56 23" fill="none" stroke="rgba(255,255,255,0.36)" stroke-width="4" stroke-linecap="round"/>
</svg>`;
}
