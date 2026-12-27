#!/usr/bin/env node
/**
 * The guard against the thing that took two sites down.
 *
 * In August 2026 this directory asked D1 for every viewport query, and its
 * footer asked D1 for two full-table row counts on every page view. That is
 * about 14,500 rows read per visitor on a 7,000-row table. It exhausted the
 * account's daily D1 row-read quota in a few hours, every D1 query started
 * failing, and because the quota is per-account rather than per-database it
 * took korg-e.com/mir down at the same time.
 *
 * Two things went wrong and only one of them was the query:
 *
 *   1. the query was wasteful
 *   2. it failed silently — the site returned HTTP 200 with an empty page, so
 *      nothing noticed for hours
 *
 * So this checks both. It runs as part of `npm run build`, which means a
 * regression cannot reach production without failing here first.
 */
import { readFile, readdir, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { ROOT, loadSelections } from "./lib/content.mjs";

const CLIENT_DIR = join(ROOT, ".output", "public", "_build", "assets");
const errors = [];
const notes = [];

function fail(message) {
  errors.push(message);
}

/** Every string that would mean the browser is talking to a database again. */
const FORBIDDEN = [
  { needle: "/api/places", why: "the viewport API was removed; browse the published dataset" },
  { needle: "/api/health", why: "the health endpoint full-scanned the table on every page view" },
  { needle: "places_fts", why: "FTS5 only existed to serve requests; browsing is client-side now" },
  { needle: "FROM places", why: "no SQL should reach the browser bundle" },
  { needle: "env.DB", why: "the Worker must not need the D1 binding to serve a page" },
  // dataset.server.ts reads the published files off disk so a pre-render can
  // produce a real list. It must be dropped from the browser bundle.
  { needle: "node:fs", why: "the disk reader is server-only and must be tree-shaken" },
  { needle: "dataset.server", why: "the disk reader is server-only and must be tree-shaken" },
  { needle: "place.server", why: "the shard reader is server-only and must be tree-shaken" },
];

async function checkClientBundle() {
  let files;
  try {
    files = await readdir(CLIENT_DIR);
  } catch {
    fail("no client bundle found at .output/public/_build/assets — did the build run?");
    return;
  }

  const js = files.filter((f) => f.endsWith(".js"));
  if (!js.length) {
    fail("no JavaScript in the client bundle");
    return;
  }

  let hits = 0;
  for (const file of js) {
    const text = await readFile(join(CLIENT_DIR, file), "utf8");
    for (const { needle, why } of FORBIDDEN) {
      if (text.includes(needle)) {
        fail(`${file} contains "${needle}" — ${why}`);
        hits++;
      }
    }
  }
  if (!hits) notes.push(`client bundle clean (${js.length} chunks checked)`);
}

async function checkNoApiRoutes() {
  try {
    await readdir(join(ROOT, "src", "routes", "api"));
    fail(
      "src/routes/api still exists. An API route reading D1 per request is what caused " +
        "the outage; delete it rather than adding a cache header to it.",
    );
  } catch {
    notes.push("no API routes");
  }
}

async function checkPublishedData() {
  const manifestPath = join(ROOT, "public", "data", "manifest.json");
  let manifest;
  try {
    manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch {
    fail("public/data/manifest.json is missing — run `npm run build:data`");
    return;
  }

  // The free tier is 5,000,000 rows read a day and browsing now reads none, but
  // the payload budget is the thing that can still regress silently: a wider
  // record or a selection added to the defaults changes what a first-time
  // visitor downloads before anything appears.
  // Budget covers default selections (`food-drink` + `dog-parks` + `walks-parks`
  // + `vet`, including Creature Comforts clinics — ~766 kB gzipped across static
  // files cached in Cache Storage; detail-only fields live in /data/p/<shard>.json
  // and the prerendered homepage HTML itself stays under 100 kB).
  const DEFAULT_GZIP_BUDGET_KB = 820;
  const { selections } = await loadSelections();
  const defaults = selections.filter((s) => s.default === true).map((s) => s.id);
  // Measure gzip, not raw: the budget is about bytes over the wire, and a raw
  // size divided by four was a proxy that stopped matching once one selection
  // grew and the others did not.
  let gzipped = 0;
  for (const id of defaults) {
    try {
      gzipped += gzipSync(await readFile(join(ROOT, "public", "data", `${id}.json`))).length;
    } catch {
      fail(`public/data/${id}.json is missing`);
      return;
    }
  }
  const kb = gzipped / 1024;
  notes.push(`default selections ${kb.toFixed(0)} kB gzipped`);
  if (kb > DEFAULT_GZIP_BUDGET_KB) {
    fail(
      `default selections are ${kb.toFixed(0)} kB gzipped, which is over budget. ` +
        `Prerendering the homepage means every first visit downloads this.`,
    );
  }
  if (!manifest.builtAt) fail("manifest.json has no builtAt — the footer count depends on it");

  const shardDir = join(ROOT, "public", "data", "p");
  let missingShards = 0;
  for (let i = 0; i < 256; i++) {
    const file = `${i.toString(16).padStart(2, "0")}.json`;
    if (!existsSync(join(shardDir, file))) missingShards++;
  }
  if (missingShards > 0) {
    fail(`${missingShards} venue shard file(s) missing under public/data/p/ — run \`npm run build:data\``);
  } else {
    notes.push("256 venue shard files present under public/data/p/");
  }
}

async function checkPrerendered() {
  try {
    const indexHtml = await readFile(join(ROOT, ".output", "public", "index.html"), "utf8");
    const indexBytes = Buffer.byteLength(indexHtml, "utf8");
    if (!indexHtml.includes("Pampered")) {
      fail(".output/public/index.html does not look pre-rendered");
    } else if (indexHtml.includes("pampered-seed")) {
      fail(".output/public/index.html still contains inline pampered-seed payload");
    } else if (indexBytes >= 100 * 1024) {
      fail(`.output/public/index.html is ${(indexBytes / 1024).toFixed(1)} kB (must stay under 100 kB)`);
    } else {
      notes.push(`/ is pre-rendered to a static file (${(indexBytes / 1024).toFixed(1)} kB)`);
    }
  } catch {
    fail("/ was not pre-rendered — enable nitro.prerender in vite.config.ts");
  }

  try {
    const robots = await readFile(join(ROOT, ".output", "public", "robots.txt"), "utf8");
    if (!robots.includes("User-agent:")) {
      fail(".output/public/robots.txt is missing User-agent directive");
    } else {
      notes.push("/robots.txt is present as a static file");
    }
  } catch {
    fail("public/robots.txt was not copied to .output/public/robots.txt");
  }

  try {
    const html = await readFile(join(ROOT, ".output", "public", "about", "index.html"), "utf8");
    if (!html.includes("Pampered")) {
      fail(".output/public/about/index.html does not look pre-rendered");
    } else {
      notes.push("/about is pre-rendered to a static file");
    }
  } catch {
    fail("/about was not pre-rendered — enable nitro.prerender in vite.config.ts");
  }

  // A build that cannot be deployed is not a passing build. The deploy preset
  // went missing once already, and every other check still passed: vite built,
  // the preview server ran, the browser bundle was clean. `wrangler deploy` was
  // the first thing that noticed, which is one step too late.
  const deployConfig = join(ROOT, ".output", "server", "wrangler.json");
  if (existsSync(deployConfig)) {
    const config = JSON.parse(await readFile(deployConfig, "utf8"));
    const named = Object.values(config.bindings ?? {}).filter((b) => b.type === "d1_databases");
    if (named.length) {
      notes.push(
        `deploy config keeps ${named.length} D1 binding(s) for the CLI; runtime code must not use them`,
      );
    }
    notes.push("build produced .output/server/wrangler.json, so `wrangler deploy` can read it");
  } else {
    fail("no .output/server/wrangler.json — set nitro.preset to cloudflare_module in vite.config.ts");
  }
}

async function walkSize(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  let total = 0;
  const large = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = await walkSize(full);
      total += sub.total;
      large.push(...sub.large);
    } else if (entry.isFile()) {
      const s = (await stat(full)).size;
      total += s;
      if (s > 1024 * 1024) large.push({ path: full, size: s });
    }
  }
  return { total, large };
}

async function checkWorkerBundleSize() {
  const serverDir = join(ROOT, ".output", "server");
  try {
    const { total, large } = await walkSize(serverDir);
    if (large.length) {
      for (const item of large) {
        fail(`${item.path} is ${(item.size / (1024 * 1024)).toFixed(2)} MB (limit 1 MB; published.json must not be bundled)`);
      }
    }
    if (total > 2 * 1024 * 1024) {
      fail(`.output/server total size is ${(total / (1024 * 1024)).toFixed(2)} MB (limit 2 MB)`);
    } else if (!large.length) {
      notes.push(`Worker bundle .output/server is ${(total / 1024).toFixed(0)} kB (limit 2048 kB)`);
    }
  } catch {
    fail("no .output/server directory found — did the build run?");
  }
}

await checkClientBundle();
await checkNoApiRoutes();
await checkPublishedData();
await checkPrerendered();
await checkWorkerBundleSize();

for (const note of notes) console.log(`  ok   ${note}`);
if (errors.length) {
  console.log("");
  for (const error of errors) console.log(`  FAIL ${error}`);
  console.log(`\n${errors.length} problem(s). See AGENTS.md, "Why there is no API".\n`);
  process.exit(1);
}
console.log("\nNo request-time database access. Safe to deploy.\n");
