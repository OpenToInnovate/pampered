/**
 * Server-side manifest reader for build-time pre-rendering and SSR.
 *
 * Imports the tiny build-time `public/data/manifest.json` (~1.4 KB) instead of
 * bundling the full `published.json` directory into the Worker.
 */
import manifest from "../../public/data/manifest.json";

export function readManifest(): unknown {
  return manifest;
}
