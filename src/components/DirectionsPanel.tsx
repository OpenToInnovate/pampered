/**
 * Route overview & planner UI: origin selector (My location / Pick on map /
 * search Tube station, city, or loaded place), Walk / Cycle / Drive mode tabs,
 * alternate route switch, dog pit-stops along the route, expandable turn steps,
 * and Start button to enter live navigation.
 */
import { createMemo, createSignal, For, Show } from "solid-js";
import { regions } from "~/content/selections";
import { formatDistance } from "~/lib/format";
import type { LonLat } from "~/lib/geo";
import type { RoutePitStop } from "~/lib/navigation";
import {
  formatArrivalTime,
  formatDuration,
  MODE_LABELS,
  type ManeuverType,
  type RouteOption,
  type RouteStep,
  type TravelMode,
} from "~/lib/routing";
import type { PlaceRecord } from "~/lib/search";
import type { TubeData } from "~/map/tube";

export function ManeuverIcon(props: { type: ManeuverType; size?: number }) {
  const s = () => props.size ?? 22;
  const path = () => {
    switch (props.type) {
      case "left":
      case "sharp-left":
        return "M17 20V10a3 3 0 0 0-3-3H6 M10 3l-4 4 4 4";
      case "slight-left":
      case "keep-left":
        return "M15 20v-7L7 5 M7 11V5h6";
      case "right":
      case "sharp-right":
        return "M7 20V10a3 3 0 0 1 3-3h8 M14 3l4 4-4 4";
      case "slight-right":
      case "keep-right":
        return "M9 20v-7l8-8 M17 11V5h-6";
      case "uturn":
        return "M16 20V9a4 4 0 0 0-8 0v8 M4 13l4 4 4-4";
      case "roundabout":
        return "M12 16v5 M12 10a3.5 3.5 0 1 0 .1 0 M14.5 7.5L19 4 M15 4h4v4";
      case "arrive":
        return "M12 21s7-6.2 7-11.5a7 7 0 1 0-14 0C5 14.8 12 21 12 21z M12 9.5a2 2 0 1 0 .01 0";
      default:
        return "M12 20V4 M7 9l5-5 5 5";
    }
  };
  return (
    <svg
      width={s()}
      height={s()}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2.2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={path()} />
    </svg>
  );
}

interface OriginChoice {
  label: string;
  sublabel: string;
  coords: LonLat;
}

export default function DirectionsPanel(props: {
  destination: PlaceRecord;
  originLabel: string;
  originCoords: LonLat | null;
  mode: TravelMode;
  routes: RouteOption[];
  activeRouteIndex: number;
  loading: boolean;
  error: string | null;
  attribution: string | null;
  pickPointMode: boolean;
  pitStops: RoutePitStop[];
  hasPitStopLayers: boolean;
  places: PlaceRecord[];
  tube: TubeData | null;
  onClose: () => void;
  onChangeMode: (mode: TravelMode) => void;
  onUseMyLocation: () => void;
  onPickOnMap: () => void;
  onSetOrigin: (coords: LonLat, label: string) => void;
  onSelectRoute: (index: number) => void;
  onSelectStep: (step: RouteStep) => void;
  onStartNav: () => void;
  onRetry: () => void;
  onLoadPitStops: () => void;
}) {
  const [stepsOpen, setStepsOpen] = createSignal(false);
  const [pickingOrigin, setPickingOrigin] = createSignal(false);
  const [originQuery, setOriginQuery] = createSignal("");

  const activeRoute = () => props.routes[props.activeRouteIndex] ?? props.routes[0] ?? null;

  const originMatches = createMemo<OriginChoice[]>(() => {
    const q = originQuery().trim().toLowerCase();
    if (q.length < 2) return [];
    const out: OriginChoice[] = [];
    for (const r of regions) {
      if (r.label.toLowerCase().includes(q)) {
        out.push({ label: r.label, sublabel: "City centre", coords: r.centre });
      }
    }
    for (const st of props.tube?.stations ?? []) {
      if (st.name.toLowerCase().includes(q)) {
        out.push({ label: `${st.name} station`, sublabel: "Station", coords: [st.lon, st.lat] });
        if (out.length >= 7) break;
      }
    }
    for (const p of props.places) {
      if (p.id === props.destination.id) continue;
      if ((p.name ?? "").toLowerCase().includes(q)) {
        out.push({ label: p.name!, sublabel: p.city ?? "Place", coords: [p.lon, p.lat] });
        if (out.length >= 10) break;
      }
    }
    return out.slice(0, 8);
  });

  const destName = () => props.destination.name ?? "Destination";

  return (
    <>
      <div class="dir-top" role="region" aria-label="Directions planner">
        <div class="row dir-header">
          <button
            type="button"
            class="btn btn-quiet btn-icon"
            aria-label="Close directions"
            onClick={props.onClose}
          >
            ←
          </button>
          <div class="dir-endpoints">
            <button
              type="button"
              class="dir-field"
              aria-expanded={pickingOrigin()}
              onClick={() => setPickingOrigin(!pickingOrigin())}
            >
              <span class="dir-dot dir-dot-from" aria-hidden="true" />
              <span class="dir-field-label">
                {props.pickPointMode ? "Tap anywhere on the map…" : props.originLabel}
              </span>
              <span class="tiny muted">Change</span>
            </button>
            <div class="dir-field dir-field-to">
              <span class="dir-dot dir-dot-to" aria-hidden="true" />
              <span class="dir-field-label">{destName()}</span>
            </div>
          </div>
        </div>

        <Show when={pickingOrigin()}>
          <div class="dir-origin-picker">
            <div class="row dir-origin-actions">
              <button
                type="button"
                class="btn"
                onClick={() => {
                  setPickingOrigin(false);
                  props.onUseMyLocation();
                }}
              >
                ◎ My location
              </button>
              <button
                type="button"
                class="btn"
                aria-pressed={props.pickPointMode}
                onClick={() => {
                  setPickingOrigin(false);
                  props.onPickOnMap();
                }}
              >
                ⌖ Pick on map
              </button>
            </div>
            <label class="sr-only" for="dir-origin-input">
              Search start station, city or place
            </label>
            <input
              id="dir-origin-input"
              type="search"
              placeholder="Or type a station, city or place…"
              value={originQuery()}
              onInput={(e) => setOriginQuery(e.currentTarget.value)}
            />
            <Show when={originMatches().length > 0}>
              <ul class="dir-origin-list">
                <For each={originMatches()}>
                  {(choice) => (
                    <li>
                      <button
                        type="button"
                        class="dir-origin-item"
                        onClick={() => {
                          props.onSetOrigin(choice.coords, choice.label);
                          setPickingOrigin(false);
                          setOriginQuery("");
                        }}
                      >
                        <strong>{choice.label}</strong>
                        <span class="tiny muted">{choice.sublabel}</span>
                      </button>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </div>
        </Show>

        <div class="dir-modes" role="tablist" aria-label="Travel mode">
          {(["walk", "cycle", "drive"] as TravelMode[]).map((m) => (
            <button
              type="button"
              role="tab"
              aria-selected={props.mode === m}
              class="dir-mode-btn"
              classList={{ "dir-mode-active": props.mode === m }}
              onClick={() => props.onChangeMode(m)}
            >
              {MODE_LABELS[m]}
            </button>
          ))}
        </div>
      </div>

      <div class="dir-sheet" role="region" aria-label="Route summary">
        <Show when={props.pickPointMode}>
          <p class="tiny dir-banner">Tap anywhere on the map to set your starting point.</p>
        </Show>

        <Show when={props.error}>
          {(msg) => (
            <div class="dir-error" role="alert">
              <p class="tiny">{msg()}</p>
              <Show when={props.originCoords}>
                <button type="button" class="btn tiny" onClick={props.onRetry}>
                  Retry
                </button>
              </Show>
            </div>
          )}
        </Show>

        <Show when={props.loading}>
          <p class="muted">Calculating {MODE_LABELS[props.mode].toLowerCase()} route…</p>
        </Show>

        <Show when={!props.loading && activeRoute()}>
          {(route) => (
            <>
              <div class="row dir-summary-row">
                <div class="dir-eta">
                  <strong>{formatDuration(route().durationS)}</strong>
                  <span class="muted">
                    {" "}
                    · {formatDistance(route().distanceM)}
                    {!route().straightLine && ` · Arrive ${formatArrivalTime(route().durationS)}`}
                  </span>
                </div>
                <span class="spacer" />
                <button
                  type="button"
                  class="btn btn-primary"
                  onClick={props.onStartNav}
                >
                  Start
                </button>
              </div>

              <Show when={props.routes.length > 1}>
                <div class="row dir-alts" role="group" aria-label="Route options">
                  <For each={props.routes}>
                    {(r, i) => (
                      <button
                        type="button"
                        class="chip"
                        classList={{ "chip-active": i() === props.activeRouteIndex }}
                        aria-pressed={i() === props.activeRouteIndex}
                        onClick={() => props.onSelectRoute(i())}
                      >
                        {r.summary} · {formatDuration(r.durationS)}
                      </button>
                    )}
                  </For>
                </div>
              </Show>

              <Show when={props.mode !== "drive"}>
                <div class="row dir-pitstops">
                  <Show
                    when={props.pitStops.length > 0}
                    fallback={
                      <Show when={!props.hasPitStopLayers}>
                        <button type="button" class="btn btn-quiet tiny" onClick={props.onLoadPitStops}>
                          Show water bowls & dog bins along route
                        </button>
                      </Show>
                    }
                  >
                    <span class="pill pill-good">
                      {props.pitStops.length} dog pit-stop{props.pitStops.length === 1 ? "" : "s"} along this route
                    </span>
                  </Show>
                </div>
              </Show>

              <div class="row dir-sheet-actions">
                <button
                  type="button"
                  class="btn"
                  aria-expanded={stepsOpen()}
                  onClick={() => setStepsOpen(!stepsOpen())}
                >
                  {stepsOpen() ? "Hide steps" : `Steps (${route().steps.length})`}
                </button>
                <span class="spacer" />
                <Show when={props.attribution}>
                  <span class="tiny muted dir-attrib">{props.attribution}</span>
                </Show>
              </div>

              <Show when={stepsOpen()}>
                <ol class="dir-steps-list">
                  <For each={route().steps}>
                    {(step) => (
                      <li>
                        <button
                          type="button"
                          class="dir-step-row"
                          onClick={() => props.onSelectStep(step)}
                        >
                          <span class="dir-step-icon">
                            <ManeuverIcon type={step.maneuver} size={18} />
                          </span>
                          <span class="dir-step-text">
                            <strong>{step.instruction}</strong>
                            {step.distanceM > 0 && (
                              <span class="tiny muted"> · {formatDistance(step.distanceM)}</span>
                            )}
                          </span>
                        </button>
                      </li>
                    )}
                  </For>
                </ol>
              </Show>
            </>
          )}
        </Show>
      </div>
    </>
  );
}
