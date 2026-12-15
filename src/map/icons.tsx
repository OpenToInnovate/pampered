/**
 * The glyphs for the selections, drawn to survive at sixteen pixels.
 *
 * Every icon is a couple of primitives in a 24x24 box, stroked at 1.9 with
 * round caps, except the paw which is filled circles and an ellipse because a
 * stroked paw reads as a flower. No icon carries meaning on its own: the chip
 * next to it always has the word. That is deliberate; a glyph that only ever
 * appears beside its label is allowed to be simple.
 *
 * `paths` is exported separately so the map can turn the same drawings into
 * MapLibre images without mounting a component. Same strokes, no second source
 * of truth.
 */
import type { JSX } from "solid-js";
import { RAW_ICON_PATHS, type IconDef } from "./icon-paths";

export const ICON_NAMES = [
  "fork",
  "cup",
  "pint",
  "glass",
  "cone",
  "scissors",
  "cross",
  "hotel",
  "bag",
  "paw",
  "paw-off",
  "drop",
  "tree",
  "kennel",
  "bin",
] as const;

export type IconName = (typeof ICON_NAMES)[number];

export const ICON_PATHS: Record<IconName, IconDef> = RAW_ICON_PATHS;

export function isIconName(value: string): value is IconName {
  return (ICON_NAMES as readonly string[]).includes(value);
}

/** An SVG string, for MapLibre `addImage` and anywhere a component cannot go. */
export function iconSvg(name: IconName, stroke = "currentColor", size = 24): string {
  const def = ICON_PATHS[name];
  const inner = [
    def.fill ? `<path d="${def.fill}" fill="${stroke}" stroke="none"/>` : "",
    def.stroke
      ? `<path d="${def.stroke}" fill="none" stroke="${stroke}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>`
      : "",
  ].join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${size}" height="${size}">${inner}</svg>`;
}

export function Icon(props: { name: IconName; size?: number; class?: string; title?: string }) {
  const size = () => props.size ?? 20;
  const def = () => ICON_PATHS[props.name];
  return (
    <svg
      class={props.class}
      width={size()}
      height={size()}
      viewBox="0 0 24 24"
      role="img"
      aria-label={props.title ?? props.name}
    >
      {def().fill && <path d={def().fill} fill="currentColor" stroke="none" />}
      {def().stroke && (
        <path
          d={def().stroke}
          fill="none"
          stroke="currentColor"
          stroke-width="1.9"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      )}
    </svg>
  );
}

/** The component, behind a name lookup so a chip can render an icon from a string. */
export function SelectionIcon(props: { name: string; size?: number; class?: string }) {
  if (!isIconName(props.name)) return null;
  return <Icon name={props.name} size={props.size} class={props.class} title={props.name} />;
}

// Re-export the JSX type for callers that build icon lists.
export type { JSX };
