/**
 * The header. On a phone it floats cleanly over the map with the search pill
 * (displaying the active search query if set) and About link; on desktop it
 * hosts the city jump dropdown and About link.
 */
import { A, useLocation } from "@solidjs/router";
import { createMemo } from "solid-js";
import FurryPaw from "~/components/FurryPaw";
import { regions } from "~/content/selections";

export default function SiteHeader() {
  const location = useLocation();
  const activeQuery = createMemo(() => {
    const q = new URLSearchParams(location.search).get("q") ?? "";
    return q.trim();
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
        <FurryPaw size={26} class="brand-mark" circle="#9a4a16" paw="#faf8f5" />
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
        ?
      </A>
    </header>
  );
}
