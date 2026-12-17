/**
 * One row in the result list, with category-tinted icon, distance + walk time,
 * high-signal dog policy & open-now pills, and quick Directions / Details actions.
 */
import { A } from "@solidjs/router";
import { Show } from "solid-js";
import FurryPaw from "~/components/FurryPaw";
import Stars from "~/components/Stars";
import { SelectionIcon } from "~/map/icons";
import { colourOf, dogPolicyLabel, dogPolicyTone, selection } from "~/content/selections";
import { displayPlaceName, formatDistance, formatWalkTime, openState } from "~/lib/format";
import type { PlaceRecord as SlimPlace } from "~/lib/search";
import { sourceShort } from "~/lib/sources";

function toneClass(tone: string): string {
  return tone === "good" ? "pill-good" : tone === "warn" ? "pill-warn" : tone === "bad" ? "pill-bad" : "pill-unknown";
}

export function SourceBadge(props: { source: string; verified: boolean | number }) {
  if (props.source === "curated" && props.verified) {
    return <span class="pill pill-good">Checked by us</span>;
  }
  if (props.source === "curated") {
    return <span class="pill pill-unknown">Curated</span>;
  }
  if (props.source === "manual") {
    return <span class="pill pill-unknown">Not checked yet</span>;
  }
  if (props.source === "overture" || props.source === "natural-england" || props.source === "naturescot" || props.source === "nrw") {
    return <span class="pill pill-unknown">{sourceShort(props.source)}</span>;
  }
  return null;
}

export default function PlaceCard(props: {
  place: SlimPlace;
  selected: boolean;
  href: string;
  onSelect: (id: string) => void;
  onDirections?: (place: SlimPlace) => void;
}) {
  const p = () => props.place;
  const primaryId = () => p().primary ?? p().selections[0] ?? "dog-parks";
  const primarySel = () => selection(primaryId());
  const displayName = () => displayPlaceName(p(), primarySel()?.short ?? primarySel()?.label ?? "Place");
  const open = () => openState(p().openingHours);
  const policy = () => p().dogPolicy ?? "unknown";
  const icon = (): string => primarySel()?.icon ?? "paw";
  const colour = () => colourOf(primaryId());

  const subtitleParts = () => {
    const addr = [p().street, p().city].filter(Boolean).join(", ") + (p().postcode ? ` ${p().postcode}` : "");
    const parts: string[] = [];
    if (p().fhrsRating) parts.push(`Hygiene ${p().fhrsRating}/5`);
    if (p().source === "curated" && p().verified) parts.push("Checked by us");
    else if (p().source === "manual") parts.push("Not checked yet");
    if (addr) parts.push(addr);
    else if (p().areaHint && p().name) parts.push(p().areaHint!);
    return parts.join(" · ");
  };

  return (
    <li>
      <div
        class="place-card"
        classList={{ "place-card-selected": props.selected }}
        role="group"
        aria-label={displayName()}
      >
        <button
          type="button"
          class="place-card-main place-card-select"
          aria-pressed={props.selected}
          onClick={() => props.onSelect(p().id)}
        >
          <span class="row place-card-top">
            <span
              class="place-card-icon"
              classList={{ "cc-brand-badge": p().vetProvider === "creature-comforts" }}
              style={{ "--chip-colour": colour() }}
            >
              <SelectionIcon name={icon()} size={16} />
            </span>
            <strong class="place-card-name">{displayName()}</strong>
            <span class="spacer" />
            {p().distance != null && (
              <span class="place-card-distance muted">
                {formatDistance(p().distance)}
                <span class="place-card-walk"> · {formatWalkTime(p().distance)}</span>
              </span>
            )}
          </span>
          <span class="row place-card-pills">
            <span class={`pill ${toneClass(dogPolicyTone(policy()))}`}>
              {dogPolicyLabel(policy())}
            </span>
            {open() && <span class={`pill ${toneClass(open()!.tone)}`}>{open()!.label}</span>}
            {p().selections.includes("vet") && p().rating != null && <Stars value={p().rating!} basis={p().ratingBasis} />}
          </span>
          {subtitleParts() && (
            <span class="place-card-address muted tiny">{subtitleParts()}</span>
          )}
        </button>
        {props.onDirections && (
          <button
            type="button"
            class="place-card-dir"
            aria-label={`Directions to ${displayName()}`}
            title={`Directions to ${displayName()}`}
            onClick={() => props.onDirections?.(p())}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
              <polygon points="3 11 22 2 13 21 11 13 3 11" />
            </svg>
          </button>
        )}
        <A href={props.href} class="place-card-go" aria-label={`Details for ${displayName()}`}>
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="m9 18 6-6-6-6" />
          </svg>
        </A>
      </div>
    </li>
  );
}

/** The empty list. Says what is empty and what would fill it, not just "nothing found". */
export function EmptyList(props: {
  q: string;
  selectionCount: number;
  openNow: boolean;
  onSuggestPlace?: () => void;
}) {
  return (
    <div class="empty-list">
      <FurryPaw size={30} class="empty-paw" />
      <p>
        <strong>Nothing here{props.q ? ` for “${props.q}”` : ""}.</strong>
      </p>
      <p class="muted tiny">
        {props.selectionCount === 0
          ? "Every selection is switched off. Switch one back on to see its places."
          : props.openNow
            ? "Nothing provably open right now is in view. Switch Open now off, or zoom out."
            : "Try zooming out, clearing the search or source filter, or switching on another category."}
      </p>
      <Show when={props.onSuggestPlace}>
        <button type="button" class="btn" style={{ "margin-top": "10px" }} onClick={props.onSuggestPlace}>
          <FurryPaw size={15} />
          Suggest a missing place
        </button>
      </Show>
    </div>
  );
}
