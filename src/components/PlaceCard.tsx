/**
 * One row in the result list, with category-tinted icon, distance + walk time,
 * source/hygiene badges, and a quick Directions button.
 */
import { A } from "@solidjs/router";
import FurryPaw from "~/components/FurryPaw";
import Stars from "~/components/Stars";
import { SelectionIcon } from "~/map/icons";
import { colourOf, dogPolicyLabel, dogPolicyTone, selection } from "~/content/selections";
import { formatDistance, formatWalkTime, openState } from "~/lib/format";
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
  if (props.source === "overture" || props.source === "natural-england") {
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
  const displayName = () => {
    const named = p().name;
    if (named) return named;
    return selection(primaryId())?.short ?? selection(primaryId())?.label ?? "Place";
  };
  const open = () => openState(p().openingHours);
  const policy = () => p().dogPolicy ?? "unknown";
  const icon = (): string => selection(primaryId())?.icon ?? "paw";
  const colour = () => colourOf(primaryId());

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
            <span class="place-card-icon" style={{ "--chip-colour": colour() }}>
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
            {p().fhrsRating && <span class="pill pill-good">FHRS {p().fhrsRating}/5</span>}
            {p().selections.includes("vet") && p().rating != null && <Stars value={p().rating!} basis={p().ratingBasis} />}
            <SourceBadge source={p().source} verified={p().verified} />
          </span>
          {(p().street || p().city || p().postcode) && (
            <span class="place-card-address muted tiny">
              {[p().street, p().city].filter(Boolean).join(", ")}
              {p().postcode ? ` ${p().postcode}` : ""}
            </span>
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
          <span aria-hidden="true">›</span>
        </A>
      </div>
    </li>
  );
}

/** The empty list. Says what is empty and what would fill it, not just "nothing found". */
export function EmptyList(props: { q: string; selectionCount: number; openNow: boolean }) {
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
    </div>
  );
}
