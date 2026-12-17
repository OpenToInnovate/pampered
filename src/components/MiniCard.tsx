/**
 * The card docked over the map when a pin or a list row is tapped.
 * Includes instant Directions CTA, key dog-friendly pills, distance/walk time,
 * Call/Details/Add-a-detail actions, and clickable source links.
 */
import { A } from "@solidjs/router";
import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import FurryPaw from "~/components/FurryPaw";
import Stars from "~/components/Stars";
import { colourOf, dogPolicyLabel, dogPolicyTone, selection } from "~/content/selections";
import { displayPlaceName, formatAddress, formatDistance, formatWalkTime, openState } from "~/lib/format";
import type { PlaceRecord as SlimPlace } from "~/lib/search";
import { sourceLinksFor } from "~/lib/sources";
import { SelectionIcon } from "~/map/icons";
import { SourceBadge } from "./PlaceCard";

export default function MiniCard(props: {
  place: SlimPlace;
  detailHref: string;
  onClose: () => void;
  onDirections: (place: SlimPlace) => void;
  onReport?: () => void;
  returnFocusTo?: HTMLElement | null;
}) {
  let card: HTMLDivElement | undefined;
  let closeBtn: HTMLButtonElement | undefined;
  const [photoBroken, setPhotoBroken] = createSignal(false);

  onMount(() => closeBtn?.focus({ preventScroll: true }));
  onCleanup(() => props.returnFocusTo?.focus({ preventScroll: true }));

  const p = () => props.place;
  const primaryId = () => p().primary ?? p().selections[0] ?? "dog-parks";
  const primarySel = () => selection(primaryId());
  const name = () => displayPlaceName(p(), primarySel()?.short ?? primarySel()?.label ?? "Place");
  const open = () => openState(p().openingHours);
  const sources = () => sourceLinksFor(p()).slice(0, 3);
  const quickAmenity = () => {
    if (p().dogWater === "yes") return "Water bowl";
    if (p().dogTreats === "yes") return "Dog treats";
    if (p().fenced === "yes") return "Fenced";
    if (p().outdoorSeating === "yes") return "Outside seating";
    if (p().wheelchair === "yes") return "Step-free";
    return null;
  };

  return (
    <div ref={card} class="mini-card" role="dialog" aria-label={name()}>
      <div class="row mini-card-top">
        <Show
          when={p().image && !photoBroken()}
          fallback={
            <span
              class="mini-card-cat"
              classList={{ "cc-brand-badge": p().vetProvider === "creature-comforts" }}
              style={{ "--chip-colour": colourOf(primaryId()) }}
              aria-hidden="true"
            >
              <SelectionIcon name={primarySel()?.icon ?? "paw"} size={18} />
            </span>
          }
        >
          <img
            class="mini-card-thumb"
            src={p().image}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setPhotoBroken(true)}
          />
        </Show>
        <div class="mini-card-title">
          <strong class="mini-card-name">{name()}</strong>
          <Show when={p().distance != null || primarySel()}>
            <span class="tiny muted mini-card-sub">
              {[
                primarySel()?.short,
                p().distance != null ? formatDistance(p().distance) : null,
                p().distance != null ? formatWalkTime(p().distance) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </Show>
        </div>
        <button
          ref={closeBtn}
          type="button"
          class="btn btn-quiet btn-icon"
          aria-label="Close place card"
          onClick={props.onClose}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </div>
      <div class="row mini-card-pills">
        <span
          class={`pill ${
            dogPolicyTone(p().dogPolicy ?? "unknown") === "good"
              ? "pill-good"
              : dogPolicyTone(p().dogPolicy ?? "unknown") === "warn"
                ? "pill-warn"
                : "pill-bad"
          }`}
        >
          {dogPolicyLabel(p().dogPolicy)}
        </span>
        {open() && (
          <span
            class={`pill ${
              open()!.tone === "good"
                ? "pill-good"
                : open()!.tone === "warn"
                  ? "pill-warn"
                  : "pill-bad"
            }`}
          >
            {open()!.label}
          </span>
        )}
        {p().fhrsRating && <span class="pill pill-good">FHRS {p().fhrsRating}/5</span>}
        {quickAmenity() && <span class="pill pill-unknown">{quickAmenity()}</span>}
        {p().selections.includes("vet") && p().rating != null && (
          <Stars value={p().rating!} basis={p().ratingBasis} />
        )}
        <SourceBadge source={p().source} verified={p().verified} />
      </div>
      {(p().street || p().city || p().postcode) && (
        <p class="muted tiny mini-card-address">
          {formatAddress({ street: p().street, city: p().city, postcode: p().postcode })}
        </p>
      )}
      <div class="row mini-card-actions">
        <button
          type="button"
          class="btn btn-primary"
          onClick={() => props.onDirections(p())}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <polygon points="3 11 22 2 13 21 11 13 3 11" />
          </svg>
          Directions
        </button>
        <A href={props.detailHref} class="btn">
          Details
        </A>
        {p().phone && (
          <a href={`tel:${(p().phone ?? "").replace(/\s+/g, "")}`} class="btn">
            Call
          </a>
        )}
        {props.onReport && (
          <button
            type="button"
            class="btn report-open"
            aria-label={`Add a detail about ${name()}`}
            onClick={props.onReport}
          >
            <FurryPaw size={16} />
            Add a detail
          </button>
        )}
        {p().website && !p().phone && (
          <a href={p().website!} class="btn" rel="noopener noreferrer" target="_blank">
            Website
          </a>
        )}
      </div>
      <Show when={sources().length > 0}>
        <div class="row mini-card-sources tiny muted">
          <span>Sources:</span>
          <For each={sources()}>
            {(s) => (
              <a href={s.href} rel="noopener noreferrer" target="_blank">
                {s.label} ↗
              </a>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
