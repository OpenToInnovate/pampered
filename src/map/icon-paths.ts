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
      "M6 3v6 M9 3v6 M7.5 9v12 M16.5 3c-1.8 1.5-2.5 4.2-2.5 7.2h2.5V21 M16.5 3v7.2",
  },
  cup: {
    fill: "M4.5 9h12.2v6.6a4 4 0 0 1-4 4H8.5a4 4 0 0 1-4-4V9z",
    stroke: "M16.7 10.6h1.2a2.6 2.6 0 0 1 0 5.2h-1.2 M8.2 4.6c-.8 1-.8 2 0 2.8 M12.2 4.6c-.8 1-.8 2 0 2.8",
  },
  pint: {
    fill: "M6.8 8.2h10.4L15.9 19.6a1.1 1.1 0 0 1-1.1 1H9.2a1.1 1.1 0 0 1-1.1-1L6.8 8.2z",
    stroke: "M6.3 5.2a2.6 2.6 0 0 1 3.6-1.3 2.8 2.8 0 0 1 4.2 0 2.6 2.6 0 0 1 3.6 1.3 M6.8 8.2h10.4",
  },
  glass: {
    fill: "M5.5 4.5h13c0 3.7-2.9 6.3-6.5 6.3S5.5 8.2 5.5 4.5z",
    stroke: "M12 10.8V19 M8.5 20.5h7",
  },
  cone: {
    fill: "M7.4 10.6a4.6 4.6 0 0 1 9.2 0z",
    stroke: "M7.6 10.8h8.8L12 20.6 7.6 10.8z",
  },
  scissors: {
    stroke:
      "M6.2 6.8a2.6 2.6 0 1 0 .1 0 M6.2 17.2a2.6 2.6 0 1 0 .1 0 M8.5 8.4L19.6 18.6 M8.5 15.6L19.6 5.4",
  },
  cross: {
    fill: "M9.4 4.5h5.2v4.9h4.9v5.2h-4.9v4.9H9.4v-4.9H4.5V9.4h4.9V4.5z",
  },
  hotel: {
    fill: "M5.8 11.4h4.6a1.7 1.7 0 0 1 0 3.4H5.8z",
    stroke:
      "M4 19.5V8.5 M20 19.5V12.5 M4 15.2h16 M12.2 12.2H18a2 2 0 0 1 2 2v1",
  },
  bag: {
    fill: "M6 8.8h12l-.9 10.4a1.2 1.2 0 0 1-1.2 1H8.1a1.2 1.2 0 0 1-1.2-1L6 8.8z",
    stroke: "M9 8.8V7a3 3 0 0 1 6 0v1.8",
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
    fill: "M12 3.5c3.4 4.4 5.8 7.7 5.8 11a5.8 5.8 0 0 1-11.6 0c0-3.3 2.4-6.6 5.8-11z",
  },
  tree: {
    fill: "M12 3l-5.6 7.4h3L5.6 16.2h12.8l-3.8-5.8h3L12 3z",
    stroke: "M12 16.2v4.6",
  },
  kennel: {
    fill: "M5.4 10.6L12 5.2l6.6 5.4V20h-4.1v-4.2a2.5 2.5 0 0 0-5 0V20H5.4v-9.4z",
    stroke: "M3.4 11.4L12 4.3l8.6 7.1",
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
