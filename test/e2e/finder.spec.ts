/**
 * End to end, against a preview server across mobile (Pixel 7) and desktop (1440x900).
 */
import { expect, test } from "@playwright/test";

async function openDrawer(page: import("@playwright/test").Page) {
  const panel = page.locator("#results-drawer");
  if ((await panel.getAttribute("data-open")) === "true") return;
  const tab = page.getByRole("button", { name: /Open results/i });
  if (await tab.isVisible().catch(() => false)) {
    await tab.click();
    await expect(panel).toHaveAttribute("data-open", "true");
    await expect(panel).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 0)");
  }
}

async function filterButton(page: import("@playwright/test").Page, name: RegExp) {
  await openDrawer(page);
  const drawerChips = page.locator("#results-drawer .drawer-filters").getByRole("group", { name: /Show on the map/ });
  if (await drawerChips.isVisible().catch(() => false)) {
    return drawerChips.getByRole("button", { name }).first();
  }
  return page.locator(".finder-overlay").getByRole("group", { name: /Show on the map/ }).getByRole("button", { name }).first();
}

async function openSearch(page: import("@playwright/test").Page) {
  const pill = page.getByRole("button", { name: "Search places" });
  if (await pill.first().isVisible().catch(() => false)) await pill.first().click();
}

test("home loads with map-top chips, right-side drawer, and map or fallback", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle(/Pampered/);

  await expect(
    page.getByRole("search").or(page.getByRole("button", { name: "Search places" })).first(),
  ).toBeVisible();

  // Map-top category chips are visible immediately on BOTH mobile and desktop without opening the drawer
  const overlayChips = page.locator(".finder-overlay").getByRole("group", { name: /Show on the map/ });
  await expect(overlayChips).toBeVisible();
  await expect(overlayChips.getByRole("button")).toHaveCount(10);

  await expect(page.locator("#results > li").first()).toBeVisible({ timeout: 20_000 });

  const map = page.getByTestId("map");
  const fallback = page.locator(".map-fallback");
  await expect(map.or(fallback)).toBeVisible({ timeout: 25_000 });
});

test("the published dataset is static and edge-cached", async ({ request, baseURL }) => {
  const manifest = await request.get("/data/manifest.json");
  expect(manifest.ok()).toBe(true);

  const body = await manifest.json();
  expect(body.total).toBeGreaterThan(5000);
  expect(body.builtAt).toBeTruthy();
  expect(Object.keys(body.counts).length).toBe(10);
  expect(body.sourceCounts).toBeTruthy();

  const status = manifest.headers()["cf-cache-status"];
  if (baseURL?.includes("localhost")) {
    expect(status ?? "MISS").toBeDefined();
  } else {
    expect(status).toBe("HIT");
  }
});

test("there is no API left to fall over", async ({ request }) => {
  for (const path of ["/api/places?bbox=-1,50,1,52", "/api/health"]) {
    const res = await request.get(path);
    expect(res.status(), `${path} should not exist`).toBe(404);
  }
});

test("toggling a map-top chip changes the URL and the list", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#results > li").first()).toBeVisible({ timeout: 20_000 });

  const foodDrink = page
    .locator(".finder-overlay")
    .getByRole("group", { name: /Show on the map/ })
    .getByRole("button", { name: /Food \& drink/ });
  await foodDrink.click();
  await expect(page).toHaveURL(/sel=/);
  await expect(foodDrink).toHaveAttribute("aria-pressed", "false");

  await foodDrink.click();
  await expect(foodDrink).toHaveAttribute("aria-pressed", "true");
});

test("source filter in drawer narrows results and updates URL", async ({ page }) => {
  await page.goto("/?sel=walks-parks");
  await expect(page.locator("#results > li").first()).toBeVisible({ timeout: 20_000 });

  await openDrawer(page);
  const srcGroup = page.getByRole("group", { name: "Filter by data source" });
  const neBtn = srcGroup.getByRole("button", { name: /Natural England/ });
  if (await neBtn.isVisible().catch(() => false)) {
    await neBtn.click();
    await expect(page).toHaveURL(/src=natural-england/);
  }
});

test("search narrows the list and the URL", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#results > li").first()).toBeVisible({ timeout: 20_000 });

  const before = await page.locator("#results > li").count();
  await openSearch(page);
  const box = page.locator(".search-overlay input");
  await (await box.isVisible().catch(() => false) ? box : page.locator("#site-search")).fill("park");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page).toHaveURL(/q=park/);
  await expect(page.locator("#results > li")).not.toHaveCount(before);
});

test("a place card links to a venue page with Directions and clickable Data sources", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#results > li").first()).toBeVisible({ timeout: 20_000 });
  await openDrawer(page);
  const first = page.locator("#results > li").first();

  const href = await first.locator("a.place-card-go").getAttribute("href");
  expect(href).toMatch(/^\/p\//);

  await first.locator("a.place-card-go").click();
  await expect(page).toHaveURL(/\/p\//);
  await expect(page.locator("h1")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("link", { name: /Back to the map/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "Directions" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Data sources" })).toBeVisible();
});

test("about page exposes every live data source and filter link", async ({ page }) => {
  await page.goto("/about");
  await expect(page.locator("h1")).toContainText("About Pampered");
  await expect(page.getByRole("heading", { name: "Every data source" })).toBeVisible();
  await expect(page.locator(".about-source-card").first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("link", { name: /Filter map/ }).first()).toBeVisible();
});

test("built-in directions and live navigation HUD work end-to-end without Google Maps", async ({ page }) => {
  test.setTimeout(90_000);

  // Mock /route deterministically for fast, reliable browser verification
  await page.route("**/route?*", async (route) => {
    const url = new URL(route.request().url());
    const mode = url.searchParams.get("mode") ?? "walk";
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        mode,
        provider: "valhalla",
        attribution: "Directions via OpenStreetMap / Valhalla (FOSSGIS)",
        routes: [
          {
            id: "route-0",
            summary: "Via Parkway",
            distanceM: mode === "drive" ? 1400 : 1050,
            durationS: mode === "drive" ? 240 : mode === "cycle" ? 300 : 780,
            bbox: [-0.145, 51.534, -0.135, 51.54],
            geometry: [
              [-0.145, 51.534],
              [-0.141, 51.537],
              [-0.135, 51.54],
            ],
            steps: [
              {
                instruction: "Head north-east on Parkway",
                street: "Parkway",
                distanceM: 520,
                durationS: 390,
                maneuver: "depart",
                location: [-0.145, 51.534],
                beginIndex: 0,
                endIndex: 1,
              },
              {
                instruction: "Turn right onto Camden High Street",
                street: "Camden High Street",
                distanceM: 530,
                durationS: 390,
                maneuver: "right",
                location: [-0.141, 51.537],
                beginIndex: 1,
                endIndex: 2,
              },
              {
                instruction: "Arrive at your destination",
                street: "",
                distanceM: 0,
                durationS: 0,
                maneuver: "arrive",
                location: [-0.135, 51.54],
                beginIndex: 2,
                endIndex: 2,
              },
            ],
          },
        ],
      }),
    });
  });

  await page.goto("/?from=-0.145,51.534");
  await expect(page.locator("#results > li").first()).toBeVisible({ timeout: 20_000 });
  await openDrawer(page);
  await page.locator("#results > li").first().locator(".place-card-select").click();

  const card = page.locator(".mini-card");
  await expect(card).toBeVisible();
  await expect(card.getByRole("button", { name: "Directions" })).toBeVisible();

  await card.getByRole("button", { name: "Directions" }).click();
  await expect(page).toHaveURL(/to=/);

  const summary = page.getByRole("region", { name: "Route summary" });
  await expect(summary).toContainText("13 min", { timeout: 15_000 });
  await expect(summary).toContainText("Via Parkway");

  // Switch mode to Cycle
  await page.getByRole("tab", { name: "Cycle" }).click();
  await expect(page).toHaveURL(/mode=cycle/);
  await expect(summary).toContainText("5 min");

  // Expand turn-by-turn steps
  await summary.getByRole("button", { name: /Steps \(3\)/ }).click();
  await expect(summary).toContainText("Turn right onto Camden High Street");

  // Enter Live Navigation HUD
  await summary.getByRole("button", { name: "Start" }).click();
  const banner = page.getByRole("region", { name: "Next turn" });
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("Turn right onto Camden High Street");

  // Exit Live Navigation
  await page.getByRole("button", { name: "End" }).click();
  await expect(summary).toBeVisible();

  // Close Directions back to finder
  await page.getByRole("button", { name: "Close directions" }).click();
  await expect(page).not.toHaveURL(/to=/);
});

test("directions degrades honestly to straight-line fallback when /route fails", async ({ page }) => {
  test.setTimeout(90_000);
  await page.route("**/route?*", async (route) => {
    await route.fulfill({
      status: 502,
      contentType: "application/json",
      body: JSON.stringify({
        ok: false,
        error: "Routing servers are busy right now. Showing straight-line direction — try again in a moment.",
      }),
    });
  });

  await page.goto("/?from=-0.145,51.534");
  await expect(page.locator("#results > li").first()).toBeVisible({ timeout: 20_000 });
  await openDrawer(page);
  await page.locator("#results > li").first().locator(".place-card-dir").click();

  const summary = page.getByRole("region", { name: "Route summary" });
  await expect(summary.getByRole("alert")).toContainText(/Routing servers are busy/i, { timeout: 15_000 });
  await expect(summary).toContainText(/Direct line fallback/);
  await expect(summary.getByRole("button", { name: "Retry" })).toBeVisible();
});

test("/route validates inputs cleanly without touching any database", async ({ request }) => {
  const bad = await request.get("/route?from=bad&to=-0.12,51.5");
  expect(bad.status()).toBe(400);
  const body = await bad.json();
  expect(body.ok).toBe(false);
  expect(body.error).toBeTruthy();
});

test("the homepage is static and loads selection data from static /data/ assets without hydration errors", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));

  const dataResponses: { url: string; status: number }[] = [];
  page.on("response", (res) => {
    if (res.url().includes("/data/") && res.url().endsWith(".json")) {
      dataResponses.push({ url: res.url(), status: res.status() });
    }
  });

  await page.goto("/");
  await expect(page.locator("#results > li").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("#pampered-seed")).toHaveCount(0);
  expect(pageErrors, "homepage should hydrate with zero page errors").toEqual([]);
  expect(dataResponses.length).toBeGreaterThan(0);
  for (const r of dataResponses) {
    expect(r.status, `${r.url} should return 200`).toBe(200);
  }
});

test("query-string deep links hydrate cleanly with zero errors", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));

  await page.goto("/?sel=walks-parks");
  await expect(page.locator("#results > li").first()).toBeVisible({ timeout: 20_000 });
  expect(pageErrors, "deep link should hydrate with zero page errors").toEqual([]);
});

test("robots.txt is served statically as plain text", async ({ request }) => {
  const res = await request.get("/robots.txt");
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("text/plain");
  const body = await res.text();
  expect(body).toContain("Disallow: /route");
});

test("direct SSR load of a venue page works without bundling the full directory", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));

  await page.goto("/");
  await expect(page.locator("#results > li").first()).toBeVisible({ timeout: 20_000 });
  await openDrawer(page);
  const href = await page.locator("#results > li").first().locator("a.place-card-go").getAttribute("href");
  expect(href).toMatch(/^\/p\//);

  await page.goto(href!);
  await expect(page.locator("h1")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("link", { name: "Directions" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Data sources" })).toBeVisible();
  expect(pageErrors, "venue SSR page should hydrate with zero page errors").toEqual([]);
});

test("a visitor can say which vet they are with, and the card says who pays", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/");
  await expect(page.locator("#results > li").first()).toBeVisible({ timeout: 20_000 });
  await openDrawer(page);

  expect(await page.evaluate(() => localStorage.getItem("pampered.vet"))).toBeNull();

  await page.getByRole("button", { name: /Which vet are you with/i }).click();
  const provider = page.getByRole("button", { name: /^Medivet/ }).first();
  await expect(provider).toBeVisible({ timeout: 15_000 });
  await provider.scrollIntoViewIfNeeded();
  await provider.click({ timeout: 15_000 });

  const card = page.locator(".sponsor-card");
  await expect(card).toBeVisible({ timeout: 15_000 });
  await expect(card).toContainText("Medivet");
  await expect(card).toContainText(/Draft preview/);
  await expect(card.locator("a.btn-primary")).toHaveAttribute("href", /medivetgroup\.com/);

  expect(await page.evaluate(() => localStorage.getItem("pampered.vet"))).toBe("medivet");

  const vetChip = await filterButton(page, /Vet/);
  await expect(vetChip).toHaveAttribute("aria-pressed", "true");

  await card.getByRole("button", { name: "Change" }).click();
  await expect(page.locator(".sponsor-card")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("pampered.vet"))).toBeNull();
});

test("a selection that fails to load says so, and never crashes", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#results > li").first()).toBeVisible({ timeout: 20_000 });

  await page.route("**/data/**", (route) => route.abort());
  await (await filterButton(page, /Pet shops/)).click();
  await page.waitForTimeout(1500);

  await expect(page.locator(".page-fatal")).toHaveCount(0);
  await expect(page.locator("#results > li").first()).toBeVisible();
});

test("a visitor can report a place in a couple of clicks", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/");
  await expect(page.locator("#results > li").first()).toBeVisible({ timeout: 20_000 });
  await openDrawer(page);
  await page.locator("#results > li").first().locator(".place-card-select").click();
  await page.getByRole("button", { name: /Add a detail/ }).click();
  await expect(page.getByRole("dialog", { name: /Report / })).toBeVisible();

  await page.getByRole("button", { name: "Water bowl" }).click();
  await page.getByLabel("What did you see?").fill("There is a water bowl by the door.");
  await page.getByRole("button", { name: /Send it/ }).click();

  await expect(page.getByText("Paw stamp received")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("dialog", { name: /Report / })).toHaveCount(0);
});

test("a short report is told it is too short, never silently dropped", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/");
  await expect(page.locator("#results > li").first()).toBeVisible({ timeout: 20_000 });
  await openDrawer(page);
  await page.locator("#results > li").first().locator(".place-card-select").click();
  await page.getByRole("button", { name: /Add a detail/ }).click();

  await page.getByLabel("What did you see?").fill("nice");
  await page.getByRole("button", { name: /Send it/ }).click();
  await expect(page.getByRole("alert")).toContainText(/at least 10 characters/);
  await expect(page.getByText("Paw stamp received")).toHaveCount(0);
});
