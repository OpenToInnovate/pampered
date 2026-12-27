/**
 * "Events today" modal/sheet — curated & recurring dog-friendly walks,
 * activities and events, plus nearby walks and open-today spots straight from
 * the static directory.
 *
 * Every row gives two clear one-tap actions:
 *   - Pinpoint: fly straight to it on the map and select it
 *   - Plan route: open built-in turn-by-turn directions to get there
 */
import { createEffect, createMemo, createResource, createSignal, For, onCleanup, Show } from "solid-js";
import {
  buildLiveOpenToday,
  buildLiveWalksToday,
  eventsForDate,
  eventsThisWeek,
  formatLondonDate,
  loadEvents,
  type DogEvent,
  type EventTab,
} from "~/lib/events";
import { dogPolicyLabel } from "~/content/selections";
import { displayPlaceName, formatDistance, formatWalkTime } from "~/lib/format";
import type { LonLat } from "~/lib/geo";
import type { PlaceRecord } from "~/lib/search";

const KIND_LABELS: Record<DogEvent["kind"], string> = {
  walk: "Walk",
  run: "5k run",
  activity: "Activity",
  event: "Event",
};

export default function EventsTodaySheet(props: {
  open: boolean;
  centre: LonLat;
  records: readonly PlaceRecord[];
  onClose: () => void;
  onPinpointEvent: (event: DogEvent) => void;
  onRouteEvent: (event: DogEvent) => void;
  onPinpointPlace: (place: PlaceRecord) => void;
  onRoutePlace: (place: PlaceRecord) => void;
}) {
  const [tab, setTab] = createSignal<EventTab>("today");
  let closeBtn: HTMLButtonElement | undefined;

  const [registry, { refetch }] = createResource(
    () => (props.open ? "events" : undefined),
    () => loadEvents(),
  );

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

  const now = () => new Date();
  const todayLabel = createMemo(() => formatLondonDate(now()));

  const todayEvents = createMemo(() => eventsForDate(registry()?.events ?? [], props.centre, now()));
  const weekEvents = createMemo(() => eventsThisWeek(registry()?.events ?? [], props.centre, now()));
  const liveWalks = createMemo(() => buildLiveWalksToday(props.records, props.centre, 14));
  const liveOpen = createMemo(() => buildLiveOpenToday(props.records, props.centre, now(), 14));

  return (
    <Show when={props.open}>
      <div
        class="filter-backdrop events-backdrop"
        onClick={(e) => {
          if (e.target === e.currentTarget) props.onClose();
        }}
      >
        <section
          class="filter-sheet events-sheet"
          role="dialog"
          aria-modal="true"
          aria-label="Events today"
        >
          <div class="row filter-sheet-head">
            <div class="events-head-text">
              <strong>Events today</strong>
              <span class="tiny muted">{todayLabel()}</span>
            </div>
            <span class="spacer" />
            <button
              ref={closeBtn}
              type="button"
              class="btn btn-quiet btn-icon"
              aria-label="Close events today"
              onClick={props.onClose}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>

          <div class="events-tabs" role="tablist" aria-label="Events view">
            <button
              type="button"
              role="tab"
              class="events-tab"
              classList={{ "events-tab-active": tab() === "today" }}
              aria-selected={tab() === "today"}
              onClick={() => setTab("today")}
            >
              Today ({todayEvents().length})
            </button>
            <button
              type="button"
              role="tab"
              class="events-tab"
              classList={{ "events-tab-active": tab() === "week" }}
              aria-selected={tab() === "week"}
              onClick={() => setTab("week")}
            >
              This week ({weekEvents().length})
            </button>
            <button
              type="button"
              role="tab"
              class="events-tab"
              classList={{ "events-tab-active": tab() === "walks" }}
              aria-selected={tab() === "walks"}
              onClick={() => setTab("walks")}
            >
              Walks nearby
            </button>
            <button
              type="button"
              role="tab"
              class="events-tab"
              classList={{ "events-tab-active": tab() === "open" }}
              aria-selected={tab() === "open"}
              onClick={() => setTab("open")}
            >
              Open today
            </button>
          </div>

          <div class="filter-sheet-body events-body">
            <Show when={tab() === "today" || tab() === "week"}>
              <Show
                when={!registry.error}
                fallback={
                  <div class="events-empty" role="alert">
                    <p><strong>Could not load events.</strong></p>
                    <p class="tiny muted">
                      This is on our side — you can still browse nearby walks and open venues in the other tabs.
                    </p>
                    <button type="button" class="btn" onClick={() => refetch()}>
                      Try again
                    </button>
                  </div>
                }
              >
                <Show
                  when={!registry.loading}
                  fallback={<p class="tiny muted events-loading">Loading dog-friendly events…</p>}
                >
                  <Show
                    when={(tab() === "today" ? todayEvents() : weekEvents()).length > 0}
                    fallback={
                      <div class="events-empty">
                        <p><strong>No scheduled events listed for today.</strong></p>
                        <p class="tiny muted">
                          Check “This week” for recurring walks, or try “Walks nearby” and “Open today”.
                        </p>
                      </div>
                    }
                  >
                    <ul class="events-list">
                      <For each={tab() === "today" ? todayEvents() : weekEvents()}>
                        {(ev) => (
                          <li class="event-card">
                            <div class="row event-card-top">
                              <span class={`pill event-kind event-kind-${ev.kind}`}>
                                {KIND_LABELS[ev.kind]}
                              </span>
                              <span class="pill pill-unknown">{ev.whenLabel}</span>
                              <Show when={!ev.verified}>
                                <span class="pill pill-warn">Check organiser</span>
                              </Show>
                            </div>
                            <h3 class="event-card-title">{ev.title}</h3>
                            <p class="tiny muted event-card-loc">
                              {ev.location}
                              <Show when={ev.distanceM != null}>
                                {" · "}
                                {formatDistance(ev.distanceM!)}
                                {" · "}
                                {formatWalkTime(ev.distanceM!)}
                              </Show>
                            </p>
                            <p class="tiny event-card-summary">{ev.summary}</p>
                            <div class="row event-card-actions">
                              <button
                                type="button"
                                class="btn event-btn"
                                onClick={() => props.onPinpointEvent(ev)}
                              >
                                <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                                  <path d="M12 21s-7-5.6-7-11a7 7 0 1 1 14 0c0 5.4-7 11-7 11z" />
                                  <circle cx="12" cy="10" r="2.6" />
                                </svg>
                                Pinpoint
                              </button>
                              <button
                                type="button"
                                class="btn btn-primary event-btn"
                                onClick={() => props.onRouteEvent(ev)}
                              >
                                <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                                  <polygon points="3 11 22 2 13 21 11 13 3 11" />
                                </svg>
                                Plan route
                              </button>
                              <Show when={ev.sourceUrl}>
                                <a
                                  href={ev.sourceUrl}
                                  class="tiny event-source-link"
                                  rel="noopener noreferrer"
                                  target="_blank"
                                >
                                  {ev.sourceLabel ?? "Source"} ↗
                                </a>
                              </Show>
                            </div>
                          </li>
                        )}
                      </For>
                    </ul>
                  </Show>
                </Show>
              </Show>
            </Show>

            <Show when={tab() === "walks"}>
              <Show
                when={liveWalks().length > 0}
                fallback={
                  <div class="events-empty">
                    <p><strong>No walks loaded in view.</strong></p>
                    <p class="tiny muted">Turn on the Dog parks or Walks chips to explore nearby routes.</p>
                  </div>
                }
              >
                <ul class="events-list">
                  <For each={liveWalks()}>
                    {(p) => (
                      <li class="event-card">
                        <div class="row event-card-top">
                          <span class="pill event-kind event-kind-walk">
                            {p.selections.includes("dog-parks") ? "Dog park" : "Walk"}
                          </span>
                          <span class="pill pill-good">{dogPolicyLabel(p.dogPolicy)}</span>
                        </div>
                        <h3 class="event-card-title">{displayPlaceName(p, "Dog-friendly walk")}</h3>
                        <p class="tiny muted event-card-loc">
                          {[
                            p.street ?? p.city,
                            p.distance != null ? formatDistance(p.distance) : null,
                            p.distance != null ? formatWalkTime(p.distance) : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                        <div class="row event-card-actions">
                          <button
                            type="button"
                            class="btn event-btn"
                            onClick={() => props.onPinpointPlace(p)}
                          >
                            Pinpoint
                          </button>
                          <button
                            type="button"
                            class="btn btn-primary event-btn"
                            onClick={() => props.onRoutePlace(p)}
                          >
                            Plan route
                          </button>
                        </div>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </Show>

            <Show when={tab() === "open"}>
              <Show
                when={liveOpen().length > 0}
                fallback={
                  <div class="events-empty">
                    <p><strong>No venues confirmed open right now in view.</strong></p>
                    <p class="tiny muted">Try zooming out or checking “Walks nearby” for all-day outdoor spots.</p>
                  </div>
                }
              >
                <ul class="events-list">
                  <For each={liveOpen()}>
                    {(item) => (
                      <li class="event-card">
                        <div class="row event-card-top">
                          <span class="pill pill-good">{item.label}</span>
                          <span class="pill pill-unknown">{dogPolicyLabel(item.place.dogPolicy)}</span>
                        </div>
                        <h3 class="event-card-title">
                          {displayPlaceName(item.place, "Dog-friendly spot")}
                        </h3>
                        <p class="tiny muted event-card-loc">
                          {[
                            item.place.street ?? item.place.city,
                            item.place.distance != null ? formatDistance(item.place.distance) : null,
                            item.place.distance != null ? formatWalkTime(item.place.distance) : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                        <div class="row event-card-actions">
                          <button
                            type="button"
                            class="btn event-btn"
                            onClick={() => props.onPinpointPlace(item.place)}
                          >
                            Pinpoint
                          </button>
                          <button
                            type="button"
                            class="btn btn-primary event-btn"
                            onClick={() => props.onRoutePlace(item.place)}
                          >
                            Plan route
                          </button>
                        </div>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </Show>
          </div>
          <Show when={registry()?.builtAt}>
            <div class="events-foot tiny muted">
              London feed · {registry()!.events.length} listings · Updated{" "}
              {registry()!.builtAt.slice(0, 10)}
            </div>
          </Show>
        </section>
      </div>
    </Show>
  );
}
