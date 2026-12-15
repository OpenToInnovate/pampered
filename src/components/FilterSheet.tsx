/**
 * The calm, on-demand filter sheet. Moves secondary controls (Open now,
 * Dogs inside, Off-lead, Sort, Data sources, Your vet) out of the drawer's
 * permanent header stack so the map and place cards breathe.
 */
import { createEffect, For, onCleanup, Show } from "solid-js";
import type { JSX } from "solid-js";
import type { PolicyFilter } from "~/lib/search";
import { SOURCE_CATALOG } from "~/lib/sources";

export default function FilterSheet(props: {
  open: boolean;
  totalCount: number;
  openNow: boolean;
  policy: PolicyFilter;
  order: "near" | "name";
  near: boolean;
  locating: boolean;
  activeSources: readonly string[];
  sourceCounts: Record<string, number>;
  vetPicker?: JSX.Element;
  shared: boolean;
  onClose: () => void;
  onToggleOpen: () => void;
  onTogglePolicy: (p: Exclude<PolicyFilter, null>) => void;
  onOrder: (order: "near" | "name") => void;
  onNear: () => void;
  onToggleSource: (id: string) => void;
  onClearSources: () => void;
  onResetAll: () => void;
  onShare: () => void;
}) {
  let closeBtn: HTMLButtonElement | undefined;

  createEffect(() => {
    if (props.open) queueMicrotask(() => closeBtn?.focus({ preventScroll: true }));
  });

  createEffect(() => {
    if (!props.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose();
    };
    window.addEventListener("keydown", onKey);
    onCleanup(() => window.removeEventListener("keydown", onKey));
  });

  const activeCount = () =>
    (props.openNow ? 1 : 0) +
    (props.policy ? 1 : 0) +
    (props.near ? 1 : 0) +
    (props.order === "near" && !props.near ? 1 : 0) +
    props.activeSources.length;

  return (
    <Show when={props.open}>
      <div
        class="filter-backdrop"
        onClick={(e) => {
          if (e.target === e.currentTarget) props.onClose();
        }}
      >
        <section class="filter-sheet" role="dialog" aria-modal="true" aria-label="Filters">
          <div class="row filter-sheet-head">
            <strong>Filters</strong>
            <Show when={activeCount() > 0}>
              <button type="button" class="btn btn-quiet tiny filter-reset" onClick={props.onResetAll}>
                Reset ({activeCount()})
              </button>
            </Show>
            <span class="spacer" />
            <button
              ref={closeBtn}
              type="button"
              class="btn btn-quiet btn-icon"
              aria-label="Close filters"
              onClick={props.onClose}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>

          <div class="filter-sheet-body stack">
            <div>
              <h3 class="filter-section-title">Quick filters</h3>
              <div class="filter-pills">
                <button
                  type="button"
                  class="btn filter-pill"
                  aria-pressed={props.openNow}
                  onClick={props.onToggleOpen}
                >
                  <span class="filter-dot" classList={{ "filter-dot-good": props.openNow }} aria-hidden="true" />
                  Open now
                </button>
                <button
                  type="button"
                  class="btn filter-pill"
                  aria-pressed={props.policy === "inside"}
                  onClick={() => props.onTogglePolicy("inside")}
                >
                  Dogs inside
                </button>
                <button
                  type="button"
                  class="btn filter-pill"
                  aria-pressed={props.policy === "off_leash"}
                  onClick={() => props.onTogglePolicy("off_leash")}
                >
                  Off-lead
                </button>
                <button
                  type="button"
                  class="btn filter-pill"
                  aria-pressed={props.near}
                  disabled={props.locating}
                  onClick={props.onNear}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
                    <circle cx="12" cy="12" r="3" />
                    <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
                  </svg>
                  {props.locating ? "Locating…" : props.near ? "Near me ✓" : "Near me"}
                </button>
              </div>
            </div>

            <div>
              <h3 class="filter-section-title">Sort results</h3>
              <div class="order-switch" role="group" aria-label="Sort the list">
                <button
                  type="button"
                  class="btn btn-quiet order-btn"
                  aria-pressed={props.order === "near"}
                  onClick={() => props.onOrder("near")}
                >
                  Nearest
                </button>
                <button
                  type="button"
                  class="btn btn-quiet order-btn"
                  aria-pressed={props.order === "name"}
                  onClick={() => props.onOrder("name")}
                >
                  A–Z
                </button>
              </div>
            </div>

            <Show when={props.vetPicker}>
              <div>
                <h3 class="filter-section-title">Your vet</h3>
                {props.vetPicker}
              </div>
            </Show>

            <details class="filter-sources-details" open={props.activeSources.length > 0}>
              <summary class="filter-section-title filter-sources-summary">
                <span>Data sources</span>
                <Show when={props.activeSources.length > 0}>
                  <span class="pill pill-good">{props.activeSources.length} active</span>
                </Show>
              </summary>
              <div class="filter-pills" role="group" aria-label="Filter by data source">
                <button
                  type="button"
                  class="chip chip-sm"
                  classList={{ "chip-active": props.activeSources.length === 0 }}
                  aria-pressed={props.activeSources.length === 0}
                  onClick={props.onClearSources}
                >
                  All sources
                </button>
                <For each={SOURCE_CATALOG}>
                  {(src) => {
                    const active = () => props.activeSources.includes(src.id);
                    const cnt = () => props.sourceCounts[src.id];
                    return (
                      <Show when={active() || cnt() == null || cnt()! > 0 || src.id === "natural-england"}>
                        <button
                          type="button"
                          class="chip chip-sm"
                          classList={{ "chip-active": active() }}
                          aria-pressed={active()}
                          onClick={() => props.onToggleSource(src.id)}
                        >
                          <span>{src.short}</span>
                          <Show when={cnt() != null && cnt()! > 0}>
                            <span class="chip-count">{cnt()}</span>
                          </Show>
                        </button>
                      </Show>
                    );
                  }}
                </For>
              </div>
            </details>
          </div>

          <div class="row filter-sheet-foot">
            <button type="button" class="btn" onClick={props.onShare}>
              {props.shared ? "Link copied ✓" : "Copy link"}
            </button>
            <button type="button" class="btn btn-primary filter-apply" onClick={props.onClose}>
              Show {props.totalCount.toLocaleString("en-GB")} {props.totalCount === 1 ? "place" : "places"}
            </button>
          </div>
        </section>
      </div>
    </Show>
  );
}
