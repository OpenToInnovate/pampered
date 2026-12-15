/**
 * The signature right-side results drawer. On a phone it slides in from the
 * right behind a thumb-reachable edge tab; on desktop it is the permanent
 * right panel.
 *
 * Kept intentionally uncluttered: one clean header (with a Filters button),
 * optional collapsed VetPicker, optional SponsorCard, and immediately the list.
 */
import { A } from "@solidjs/router";
import { createEffect, createSignal, on, onCleanup, onMount, Show } from "solid-js";
import type { JSX } from "solid-js";
import FurryPaw from "~/components/FurryPaw";

export default function SideDrawer(props: {
  title: string;
  count: string;
  /** A short number for the edge tab, not the full "1,234 places in view". */
  tabCount: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: JSX.Element;
  /** Number of active secondary filters, shown on the drawer's Filters button. */
  filterCount?: number;
  onOpenFilters?: () => void;
  onSuggestPlace?: () => void;
  /** "Which vet are you with?" Shown compactly above results. */
  vetPicker?: JSX.Element;
  /** True when a place card opened; the drawer gets out of the map's way. */
  closeWhen?: boolean;
}) {
  let panel: HTMLDivElement | undefined;
  let tab: HTMLButtonElement | undefined;
  let closeButton: HTMLButtonElement | undefined;
  let grip: HTMLDivElement | undefined;

  const [isDesktop, setIsDesktop] = createSignal(false);
  let startX = 0;
  let dragging = false;

  onMount(() => {
    const mq = window.matchMedia("(min-width: 900px)");
    const update = () => setIsDesktop(mq.matches);
    update();
    mq.addEventListener("change", update);
    onCleanup(() => mq.removeEventListener("change", update));
  });

  createEffect(
    on(
      () => !!props.closeWhen,
      (selected) => {
        if (selected) props.onOpenChange(false);
      },
    ),
  );

  createEffect(
    on(
      () => props.open,
      (open, previous) => {
        if (isDesktop()) return;
        if (open) queueMicrotask(() => closeButton?.focus());
        else if (previous) tab?.focus();
      },
    ),
  );

  onMount(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isDesktop()) return;
      if (e.key === "Escape" && props.open) {
        e.preventDefault();
        props.onOpenChange(false);
        return;
      }
      if (e.key !== "Tab" || !props.open || !panel) return;
      const focusable = [
        ...panel.querySelectorAll<HTMLElement>(
          'a[href],button:not([disabled]),input:not([disabled]),select,textarea,[tabindex]:not([tabindex="-1"])',
        ),
      ].filter((el) => el.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    onCleanup(() => window.removeEventListener("keydown", onKey));
  });

  // Drag the left edge rightwards to dismiss the right-docked drawer.
  const onGripDown = (e: PointerEvent) => {
    if (isDesktop()) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    dragging = true;
    startX = e.clientX;
    grip?.setPointerCapture(e.pointerId);
  };
  const onGripMove = (e: PointerEvent) => {
    if (!dragging || !panel) return;
    const dx = Math.max(0, e.clientX - startX);
    panel.style.transition = "none";
    panel.style.transform = `translateX(${dx}px)`;
  };
  const onGripUp = (e: PointerEvent) => {
    if (!dragging || !panel) return;
    dragging = false;
    panel.style.transition = "";
    panel.style.transform = "";
    if (e.clientX - startX > 70) props.onOpenChange(false);
  };

  const tabLabel = () => {
    const n = props.tabCount;
    return `Open results: ${n.toLocaleString("en-GB")} ${n === 1 ? "place" : "places"} in view`;
  };

  return (
    <>
      <div
        class="drawer-scrim"
        data-open={props.open ? "true" : "false"}
        aria-hidden="true"
        onClick={() => props.onOpenChange(false)}
      />
      <button
        ref={tab}
        type="button"
        class="drawer-tab"
        aria-controls="results-drawer"
        aria-expanded={props.open}
        aria-label={tabLabel()}
        onClick={() => props.onOpenChange(true)}
      >
        <FurryPaw size={20} class="drawer-tab-paw" />
        <span class="drawer-tab-count">
          {props.tabCount > 999 ? `${Math.round(props.tabCount / 100) / 10}k` : props.tabCount}
        </span>
      </button>
      <aside
        ref={panel}
        id="results-drawer"
        class="drawer"
        data-open={props.open ? "true" : "false"}
        role={isDesktop() ? "region" : "dialog"}
        aria-modal={!isDesktop() && props.open ? "true" : undefined}
        aria-label={`${props.title}. ${props.count}`}
        inert={!isDesktop() && !props.open ? true : undefined}
      >
        <div
          ref={grip}
          class="drawer-grip"
          aria-hidden="true"
          onPointerDown={onGripDown}
          onPointerMove={onGripMove}
          onPointerUp={onGripUp}
          onPointerCancel={onGripUp}
        >
          <span class="drawer-grip-pill" />
        </div>
        <div class="drawer-head">
          <FurryPaw size={84} class="drawer-ghost" />
          <div class="drawer-head-copy">
            <span class="drawer-title">
              <FurryPaw size={16} class="drawer-paw" />
              <strong>{props.title}</strong>
            </span>
            <span class="drawer-count muted tiny">{props.count}</span>
          </div>
          <span class="spacer" />
          <Show when={props.onOpenFilters}>
            <button
              type="button"
              class="btn btn-quiet drawer-filter-trigger"
              aria-label={props.filterCount ? `Filters (${props.filterCount} active)` : "Filters"}
              onClick={props.onOpenFilters}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                <line x1="4" y1="6" x2="20" y2="6" />
                <line x1="7" y1="12" x2="17" y2="12" />
                <line x1="10" y1="18" x2="14" y2="18" />
              </svg>
              <span>Filters</span>
              <Show when={(props.filterCount ?? 0) > 0}>
                <span class="pill pill-good drawer-filter-count">{props.filterCount}</span>
              </Show>
            </button>
          </Show>
          <button
            ref={closeButton}
            type="button"
            class="drawer-close"
            aria-label="Close results"
            onClick={() => props.onOpenChange(false)}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
        <Show when={props.vetPicker}>
          <div class="drawer-vet">{props.vetPicker}</div>
        </Show>
        <div class="drawer-body">
          {props.children}
          <div class="drawer-sources-foot stack">
            <Show when={props.onSuggestPlace}>
              <button type="button" class="btn btn-quiet tiny drawer-suggest-btn" onClick={props.onSuggestPlace}>
                <FurryPaw size={14} />
                Missing a dog-friendly place? Suggest one
              </button>
            </Show>
            <p class="tiny muted" style={{ margin: 0 }}>
              <A href="/about#sources">All data sources & licences →</A>
            </p>
          </div>
        </div>
      </aside>
    </>
  );
}
