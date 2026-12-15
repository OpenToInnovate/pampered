/**
 * The full-screen search overlay for mobile. Syncs with active query, shows
 * instant matching venues as you type, all category tiles, cities, and a
 * direct "Suggest a missing place" option.
 */
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import FurryPaw from "~/components/FurryPaw";
import { SelectionIcon } from "~/map/icons";
import { colourOf, dogPolicyLabel, regions, selection } from "~/content/selections";
import { displayPlaceName } from "~/lib/format";
import type { ChipSelection } from "~/components/SelectionChips";
import type { PlaceRecord } from "~/lib/search";
import { SOURCE_CATALOG } from "~/lib/sources";

export default function SearchOverlay(props: {
  open: boolean;
  query: string;
  chips: ChipSelection[];
  places: PlaceRecord[];
  activeSources: readonly string[];
  sourceCounts: Record<string, number>;
  near: boolean;
  locating: boolean;
  onClose: () => void;
  onToggle: (id: string) => void;
  onToggleSource: (id: string) => void;
  onSearch: (q: string) => void;
  onSelectPlace: (id: string) => void;
  onNear: () => void;
  onSuggestPlace?: () => void;
}) {
  let input: HTMLInputElement | undefined;
  const [text, setText] = createSignal(props.query);

  createEffect(() => {
    if (props.open) {
      setText(props.query);
      requestAnimationFrame(() => input?.focus());
    }
  });

  const instantMatches = createMemo(() => {
    const q = text().trim().toLowerCase();
    if (q.length < 2) return [];
    const out: PlaceRecord[] = [];
    for (const p of props.places) {
      const hay = `${p.name ?? ""} ${p.city ?? ""} ${p.areaHint ?? ""} ${p.street ?? ""} ${p.postcode ?? ""}`.toLowerCase();
      if (hay.includes(q)) {
        out.push(p);
        if (out.length >= 6) break;
      }
    }
    return out;
  });

  const jump = (id: string) => {
    const region = regions.find((r) => r.id === id);
    if (!region) return;
    window.dispatchEvent(
      new CustomEvent("pampered:jump", {
        detail: { lon: region.centre[0], lat: region.centre[1], zoom: region.zoom },
      }),
    );
    props.onClose();
  };

  return (
    <Show when={props.open}>
      <div class="search-overlay" role="dialog" aria-modal="true" aria-label="Search and filter">
        <form
          class="overlay-search"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            props.onSearch(text().trim());
            props.onClose();
          }}
        >
          <button
            type="button"
            class="btn btn-quiet btn-icon"
            aria-label="Close search"
            onClick={props.onClose}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <path d="m15 18-6-6 6-6" />
            </svg>
          </button>
          <label class="sr-only" for="overlay-search-input">
            Search dog-friendly places
          </label>
          <input
            ref={input}
            id="overlay-search-input"
            type="search"
            autocomplete="off"
            placeholder="Search pubs, cafés, parks, vets…"
            value={text()}
            onInput={(e) => setText(e.currentTarget.value)}
          />
          <Show when={text()}>
            <button
              type="button"
              class="btn btn-quiet btn-icon"
              aria-label="Clear search text"
              onClick={() => {
                setText("");
                props.onSearch("");
                input?.focus();
              }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </Show>
          <button type="submit" class="btn btn-primary">
            Search
          </button>
        </form>

        <div class="overlay-scroll">
          <Show when={instantMatches().length > 0}>
            <h2 class="overlay-title">Quick matches</h2>
            <ul class="overlay-matches">
              <For each={instantMatches()}>
                {(m) => {
                  const primaryId = m.primary ?? m.selections[0] ?? "dog-parks";
                  const sel = selection(primaryId);
                  return (
                    <li>
                      <button
                        type="button"
                        class="overlay-match-btn"
                        onClick={() => {
                          props.onSelectPlace(m.id);
                          props.onClose();
                        }}
                      >
                        <div class="row" style={{ gap: "8px" }}>
                          <span class="place-card-icon" style={{ "--chip-colour": colourOf(primaryId) }}>
                            <SelectionIcon name={sel?.icon ?? "paw"} size={15} />
                          </span>
                          <strong>{displayPlaceName(m, sel?.short ?? "Place")}</strong>
                        </div>
                        <span class="tiny muted">
                          {[dogPolicyLabel(m.dogPolicy), m.street, m.city ?? m.areaHint, m.postcode].filter(Boolean).join(" · ")}
                        </span>
                      </button>
                    </li>
                  );
                }}
              </For>
            </ul>
          </Show>

          <h2 class="overlay-title">
            <FurryPaw size={16} class="drawer-paw" />
            Categories
          </h2>
          <div class="overlay-grid" role="group" aria-label="Show on the map">
            <For each={props.chips}>
              {(c) => (
                <button
                  type="button"
                  class="overlay-tile"
                  classList={{ "overlay-tile-on": c.active }}
                  aria-pressed={c.active}
                  style={{ "--chip-colour": c.colour }}
                  onClick={() => props.onToggle(c.id)}
                >
                  <SelectionIcon name={c.icon} size={20} />
                  <span class="overlay-tile-label">{c.short}</span>
                  <Show when={c.count != null}>
                    <span class="overlay-tile-count">{c.count}</span>
                  </Show>
                </button>
              )}
            </For>
          </div>

          <h2 class="overlay-title">Near you</h2>
          <button
            type="button"
            class="btn overlay-near"
            aria-pressed={props.near}
            disabled={props.locating}
            onClick={() => {
              props.onNear();
              props.onClose();
            }}
          >
            <FurryPaw size={18} />
            {props.locating ? "Locating…" : props.near ? "Clear nearby search" : "Use my location"}
          </button>

          <h2 class="overlay-title">Jump to a city</h2>
          <div class="overlay-cities">
            <For each={regions}>
              {(r) => (
                <button type="button" class="chip" onClick={() => jump(r.id)}>
                  {r.label}
                </button>
              )}
            </For>
          </div>

          <details class="filter-sources-details" style={{ "margin-top": "18px" }}>
            <summary class="overlay-title" style={{ margin: 0, cursor: "pointer" }}>
              Filter by data source
            </summary>
            <div class="overlay-cities" style={{ "margin-top": "8px" }}>
              <For each={SOURCE_CATALOG}>
                {(src) => {
                  const active = () => props.activeSources.includes(src.id);
                  const count = () => props.sourceCounts[src.id];
                  return (
                    <Show when={active() || count() == null || count()! > 0 || src.id === "natural-england"}>
                      <button
                        type="button"
                        class="chip chip-sm"
                        classList={{ "chip-active": active() }}
                        aria-pressed={active()}
                        onClick={() => props.onToggleSource(src.id)}
                      >
                        <span>{src.short}</span>
                        <Show when={count() != null && count()! > 0}>
                          <span class="chip-count">{count()}</span>
                        </Show>
                      </button>
                    </Show>
                  );
                }}
              </For>
            </div>
          </details>

          <Show when={props.onSuggestPlace}>
            <div style={{ "margin-top": "18px" }}>
              <button
                type="button"
                class="btn"
                style={{ width: "100%" }}
                onClick={() => {
                  props.onClose();
                  props.onSuggestPlace?.();
                }}
              >
                <FurryPaw size={16} />
                Suggest a missing dog-friendly place
              </button>
            </div>
          </Show>

          <p class="tiny muted overlay-note">
            Every source is inspectable and linked directly on each place card.
          </p>
        </div>
      </div>
    </Show>
  );
}
