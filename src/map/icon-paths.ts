/**
 * Raw SVG stroke/fill path definitions shared cleanly between `icons.tsx`
 * (Solid components) and `game-pins.ts` (headless SVG sprite builder & tests).
 */
export interface IconDef {
  /** Stroked paths, drawn with currentColor. */
  stroke?: string;
  /** Filled shapes, drawn with currentColor. Paw and paw-off only. */
  fill?: string;
}

export const RAW_ICON_PATHS = {
  fork: {
    stroke:
      "M7 3v7 M12 3v9 M17 3v7 M7 10c0 2 2.2 3 5 3s5-1 5-3 M12 13v8",
  },
  cup: {
    stroke: "M5 9h14l-1.4 10.4a1 1 0 0 1-1 .6H7.4a1 1 0 0 1-1-.6L5 9z M19 10.5h.8a2.6 2.6 0 0 1 0 5.2H19",
  },
  pint: {
    stroke: "M6.5 3h11L16.4 19.7a1 1 0 0 1-1 .8H8.6a1 1 0 0 1-1-.8L6.5 3z M6.8 6.5h10.4",
  },
  glass: {
    stroke: "M4 4.5h16c0 4.2-3.6 7-8 7s-8-2.8-8-7z M12 11.5V19 M8.5 21h7",
  },
  cone: {
    stroke: "M7 10.5h10L12 20.5 7 10.5z M7 10.5a5 5 0 0 1 10 0",
  },
  scissors: {
    stroke:
      "M6 6.5a2.6 2.6 0 1 0 .1 0 M6 17.5a2.6 2.6 0 1 0 .1 0 M8.2 8.1L20 19 M8.2 15.9L20 5",
  },
  cross: {
    stroke: "M12 5.5v13 M5.5 12h13",
  },
  hotel: {
    stroke:
      "M4 20V9.5 M20 20V9.5 M4 14.5h16 M6.5 11.5h4.2a1.6 1.6 0 0 1 0 3H6.5z",
  },
  bag: {
    stroke: "M6 8.5h12l-.9 11a1 1 0 0 1-1 .9H7.9a1 1 0 0 1-1-.9L6 8.5z M9 8.5V6.8a3 3 0 0 1 6 0v1.7",
  },
  paw: {
    fill:
      "M12 13.2c-2.6 0-4.6 2-4.6 4 0 1.5 1.1 2.5 2.6 2.5.9 0 1.4-.3 2-.3s1.1.3 2 .3c1.5 0 2.6-1 2.6-2.5 0-2-2-4-4.6-4z" +
      "M6.4 9.4m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0 M9.7 6m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0" +
      "M14.3 6m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0 M17.6 9.4m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0",
  },
  "paw-off": {
    fill:
      "M12 13.2c-2.6 0-4.6 2-4.6 4 0 1.5 1.1 2.5 2.6 2.5.9 0 1.4-.3 2-.3s1.1.3 2 .3c1.5 0 2.6-1 2.6-2.5 0-2-2-4-4.6-4z" +
      "M6.4 9.4m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0 M9.7 6m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0" +
      "M14.3 6m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0 M17.6 9.4m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0",
    stroke: "M4.5 4.5l15 15",
  },
  drop: {
    stroke: "M12 3.5c3.4 4.4 5.8 7.7 5.8 11a5.8 5.8 0 0 1-11.6 0c0-3.3 2.4-6.6 5.8-11z",
  },
  tree: {
    stroke: "M12 3l-5.5 7.5h3.2L6 16h12l-3.7-5.5h3.2L12 3z M12 16v5",
  },
  kennel: {
    stroke: "M3.5 11.5L12 4.5l8.5 7 M5.5 10.5V20h13v-9.5 M9.5 20v-4.5a2.5 2.5 0 0 1 5 0V20",
  },
  bin: {
    stroke: "M4.5 7h15 M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2 M6.5 7l1 13a1 1 0 0 0 1 .9h7a1 1 0 0 0 1-.9l1-13 M10 11v6 M14 11v6",
  },
} as const satisfies Record<string, IconDef>;

export type RawIconName = keyof typeof RAW_ICON_PATHS;

export function getIconDef(name: string): IconDef {
  return name in RAW_ICON_PATHS
    ? RAW_ICON_PATHS[name as RawIconName]
    : RAW_ICON_PATHS.paw;
}
