/**
 * The header. On a phone map page it floats as a clean frosted search capsule
 * with an active-filter badge and About link; on desktop it hosts the brand,
 * city jump dropdown, and About link.
 */
import { A, useLocation } from "@solidjs/router";
import { createMemo, Show } from "solid-js";
import FurryPaw from "~/components/FurryPaw";
import { regions } from "~/content/selections";

export default function SiteHeader() {
  const location = useLocation();
  const params = createMemo(() => new URLSearchParams(location.search));
  const activeQuery = createMemo(() => (params().get("q") ?? "").trim());
  const activeFilterCount = createMemo(() => {
    const p = params();
    let count = 0;
    if (p.get("open") === "1") count++;
    if (p.get("policy")) count++;
    if (p.get("near")) count++;
    if (p.get("src")) count += p.get("src")!.split(",").filter(Boolean).length;
    return count;
  });

  const jump = (id: string) => {
    const region = regions.find((r) => r.id === id);
    if (!region) return;
    window.dispatchEvent(
      new CustomEvent("pampered:jump", {
        detail: { lon: region.centre[0], lat: region.centre[1], zoom: region.zoom },
      }),
    );
  };

  return (
    <header class="site-header">
      <A href="/" class="brand" aria-label="Pampered home">
        <FurryPaw size={26} class="brand-mark" circle="#a85630" paw="#faf8f5" />
        <span class="brand-word">Pampered</span>
      </A>
      <div class="spacer" />
      <button
        type="button"
        class="btn header-search"
        classList={{ "header-search-active": !!activeQuery() }}
        aria-label="Search places"
        onClick={() => window.dispatchEvent(new CustomEvent("pampered:search"))}
      >
        <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <circle cx="11" cy="11" r="7" />
          <path d="M16.5 16.5L21 21" />
        </svg>
        <span>{activeQuery() || "Search pubs, parks, vets…"}</span>
      </button>
      <button
        type="button"
        class="btn btn-quiet btn-icon header-filter-btn"
        classList={{ "header-filter-active": activeFilterCount() > 0 }}
        aria-label={activeFilterCount() > 0 ? `Filters (${activeFilterCount()} active)` : "Filters"}
        onClick={() => window.dispatchEvent(new CustomEvent("pampered:filters"))}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <line x1="4" y1="6" x2="20" y2="6" />
          <line x1="7" y1="12" x2="17" y2="12" />
          <line x1="10" y1="18" x2="14" y2="18" />
        </svg>
        <Show when={activeFilterCount() > 0}>
          <span class="filter-badge" aria-hidden="true">{activeFilterCount()}</span>
        </Show>
      </button>
      <label class="region-jump">
        <span class="sr-only">Jump to a city</span>
        <select
          aria-label="Jump to a city"
          onChange={(e) => {
            jump(e.currentTarget.value);
            e.currentTarget.value = "";
            e.currentTarget.blur();
          }}
        >
          <option value="">Cities…</option>
          {regions.map((r) => (
            <option value={r.id}>{r.label}</option>
          ))}
        </select>
      </label>
      <A href="/about" class="btn btn-quiet btn-icon about-link" aria-label="About Pampered & sources">
        <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 16v-4" />
          <circle cx="12" cy="8.2" r="0.6" fill="currentColor" stroke="none" />
        </svg>
      </A>
    </header>
  );
}
