/**
 * Calm, clutter-free filter sheet: quick dog-friendly filters, list sort order,
 * and registered veterinary provider picker.
 */
import { createEffect, onCleanup, Show } from "solid-js";
import type { JSX } from "solid-js";
import type { PolicyFilter } from "~/lib/search";

export default function FilterSheet(props: {
  open: boolean;
  totalCount: number;
  openNow: boolean;
  policy: PolicyFilter;
  order: "near" | "name";
  vetPicker?: JSX.Element;
  hasVet?: boolean;
  onClose: () => void;
  onToggleOpen: () => void;
  onTogglePolicy: (p: Exclude<PolicyFilter, null>) => void;
  onOrder: (order: "near" | "name") => void;
  onResetAll: () => void;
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
    (props.order === "near" ? 1 : 0) +
    (props.hasVet ? 1 : 0);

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
              <h3 class="filter-section-title">Show only</h3>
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
              </div>
            </div>

            <div>
              <h3 class="filter-section-title">Sort list</h3>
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
          </div>

          <div class="row filter-sheet-foot">
            <button type="button" class="btn btn-primary filter-apply" onClick={props.onClose}>
              Show {props.totalCount.toLocaleString("en-GB")} {props.totalCount === 1 ? "place" : "places"}
            </button>
          </div>
        </section>
      </div>
    </Show>
  );
}
