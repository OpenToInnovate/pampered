/**
 * Compact "Fast-Travel Hub" card shown when a visitor taps a Tube, Overground,
 * Elizabeth line, DLR, or National Rail station on the map.
 */
import { createMemo, For, Show } from "solid-js";
import { stationNetworks, type NetworkType, type TubeLine, type TubeStation } from "~/map/tube";

interface Props {
  station: TubeStation;
  lines: TubeLine[];
  nearbyCount: number;
  onExplore: (station: TubeStation) => void;
  onClose: () => void;
}

const LIGHT_LINE_IDS = new Set(["circle", "hammersmith-city", "waterloo-city", "jubilee"]);

const ROUNDEL_RING: Record<Exclude<NetworkType, "rail">, { ring: string; label: string; size: number }> = {
  tube: { ring: "#DC241F", label: "UNDERGROUND", size: 6.2 },
  overground: { ring: "#EF7B10", label: "OVERGROUND", size: 6.3 },
  elizabeth: { ring: "#6950A1", label: "ELIZABETH", size: 7.2 },
  dlr: { ring: "#00AFAD", label: "DLR", size: 9 },
};

function StationEmblem(props: { network: NetworkType }) {
  if (props.network === "rail") {
    return (
      <svg width="42" height="36" viewBox="0 0 64 50" aria-hidden="true">
        <rect x="2" y="4" width="60" height="42" rx="9" fill="#DC241F" stroke="#2C2018" stroke-width="2.4" />
        <g stroke="#FFFFFF" stroke-width="4" fill="none" stroke-linecap="butt" stroke-linejoin="bevel">
          <path d="M11 20 H53" />
          <path d="M11 30 H53" />
          <path d="M21 12 L38 20 L26 30 L43 38" />
        </g>
      </svg>
    );
  }
  const spec = ROUNDEL_RING[props.network];
  return (
    <svg width="44" height="36" viewBox="0 0 66 54" aria-hidden="true">
      <circle cx="33" cy="27" r="22" fill="#FFFFFF" stroke="#2C2018" stroke-width="2" />
      <circle cx="33" cy="27" r="17" fill="none" stroke={spec.ring} stroke-width="7.8" />
      <rect x="3" y="20.5" width="60" height="13" rx="1.8" fill="#0019A8" />
      <text
        x="33"
        y="29.8"
        text-anchor="middle"
        fill="#FFFFFF"
        font-family="system-ui,-apple-system,sans-serif"
        font-weight="800"
        font-size={String(spec.size)}
        letter-spacing="0.3"
      >
        {spec.label}
      </text>
    </svg>
  );
}

export default function StationCard(props: Props) {
  const networks = createMemo(() => stationNetworks(props.station));
  const lineById = createMemo(() => {
    const m = new Map<string, TubeLine>();
    for (const l of props.lines) m.set(l.id, l);
    return m;
  });

  const resolvedLines = createMemo(() =>
    props.station.lines.map((id) => lineById().get(id) ?? { id, name: id, colour: "#6B7280" }),
  );

  const subtitle = createMemo(() =>
    props.station.lines.length > 1 ? "Interchange station · London" : "Station hub · London",
  );

  return (
    <section class="mini-card station-card" aria-label={props.station.name}>
      <div class="row mini-card-top">
        <div class="station-card-logos">
          <For each={networks()}>{(net) => <StationEmblem network={net} />}</For>
        </div>
        <div class="mini-card-title">
          <span class="mini-card-name">{props.station.name}</span>
          <span class="mini-card-sub muted tiny">{subtitle()}</span>
        </div>
        <button
          type="button"
          class="btn-ghost mini-card-close"
          aria-label="Close station card"
          onClick={props.onClose}
        >
          ×
        </button>
      </div>

      <div class="station-lines" aria-label="Transit lines">
        <For each={resolvedLines()}>
          {(line) => {
            const darkText = LIGHT_LINE_IDS.has(line.id);
            return (
              <span
                class="station-line-pill"
                style={{
                  background: line.colour,
                  color: darkText ? "#1C1A17" : "#FFFFFF",
                }}
              >
                {line.name}
              </span>
            );
          }}
        </For>
      </div>

      <p class="station-nearby tiny">
        <Show
          when={props.nearbyCount > 0}
          fallback={<span>Zoom in here to uncover dog-friendly stops nearby</span>}
        >
          <span>
            <strong>{props.nearbyCount}</strong>{" "}
            {props.nearbyCount === 1 ? "dog-friendly spot" : "dog-friendly spots"} within a 10 min walk
          </span>
        </Show>
      </p>

      <div class="row mini-card-actions">
        <button
          type="button"
          class="btn btn-primary"
          onClick={() => props.onExplore(props.station)}
        >
          Explore nearby
        </button>
      </div>
    </section>
  );
}
