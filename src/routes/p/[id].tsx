/**
 * The venue page.
 *
 * Served from sharded static JSON (`public/data/p/<shard>.json`), never from
 * a database or a monolithic Worker bundle. Curated and verified places are
 * pre-rendered to static HTML; everything else is server-rendered via a single
 * Workers Assets shard lookup.
 */
import { Meta, Title } from "@solidjs/meta";
import { A, useLocation, useParams } from "@solidjs/router";
import { createResource, createSignal, For, Match, Show, Switch } from "solid-js";
import FurryPaw from "~/components/FurryPaw";
import Stars from "~/components/Stars";
import ReportSheet from "~/components/ReportSheet";
import { SourceBadge } from "~/components/PlaceCard";
import { colourOf, dogPolicyLabel, dogPolicyTone, selection } from "~/content/selections";
import {
  displayPlaceName,
  formatAddress,
  formatCheckedDate,
  formatOpeningHoursSchedule,
  joinList,
  openState,
} from "~/lib/format";
import { placeShard } from "~/lib/place-shard";
import type { PlaceRecord } from "~/lib/search";
import { sourceLabel, sourceLinksFor } from "~/lib/sources";
import { SelectionIcon } from "~/map/icons";

const clientShardCache = new Map<string, Record<string, PlaceRecord>>();

async function loadPlace(id: string): Promise<PlaceRecord | null> {
  if (!id) return null;
  const shard = placeShard(id);
  if (import.meta.env.SSR) {
    const server = await import("~/lib/place.server");
    return server.findPlaceInShard(id, shard);
  }
  const cached = clientShardCache.get(shard);
  if (cached) return cached[id] ?? null;
  const res = await fetch(`/data/p/${shard}.json`, { cache: "force-cache" });
  if (!res.ok) return null;
  const bucket = (await res.json()) as Record<string, PlaceRecord>;
  if (clientShardCache.size >= 8) {
    const first = clientShardCache.keys().next().value;
    if (first !== undefined) clientShardCache.delete(first);
  }
  clientShardCache.set(shard, bucket);
  return bucket[id] ?? null;
}

function toneClass(tone: string): string {
  return tone === "good"
    ? "pill-good"
    : tone === "warn"
      ? "pill-warn"
      : tone === "bad"
        ? "pill-bad"
        : "pill-unknown";
}

function yesLabel(v: string | undefined): string | null {
  if (!v) return null;
  if (v === "yes") return "Yes";
  if (v === "no") return "No";
  if (v === "limited") return "Limited";
  return v.replace(/_/g, " ");
}

function photoCaption(imageUrl: string): string {
  if (imageUrl.includes("commons.wikimedia.org")) {
    return "Photo via Wikimedia Commons; its licence is set by the photographer.";
  }
  if (imageUrl.includes("panoramax")) {
    return "Street photo via Panoramax; open-licence community imagery.";
  }
  return "Photo linked from OpenStreetMap; its licence is set by the photographer.";
}

export default function PlacePage() {
  const params = useParams();
  const location = useLocation();
  const [place] = createResource(() => decodeURIComponent(params["id"] ?? ""), loadPlace);
  const [reporting, setReporting] = createSignal(false);
  const [photoBroken, setPhotoBroken] = createSignal(false);
  const [copied, setCopied] = createSignal(false);

  const backHref = () => `/${location.search}`;
  const displayName = () => {
    const p = place();
    if (!p) return "Place";
    const primary = p.primary ?? p.selections[0];
    return displayPlaceName(p, selection(primary ?? "")?.short ?? selection(primary ?? "")?.label ?? "Place");
  };

  const sharePlace = async (name: string) => {
    const url = window.location.href;
    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({ title: `${name} — Pampered`, url });
        return;
      } catch {
        /* user cancelled or fallback */
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copy this link:", url);
    }
  };

  return (
    <main class="page place-page">
      <nav class="row place-nav" aria-label="Back">
        <A href={backHref()} class="btn btn-quiet">
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="m15 18-6-6 6-6" />
          </svg>
          Back to the map
        </A>
        <span class="spacer" />
        <Show when={place()}>
          <button type="button" class="btn btn-quiet" onClick={() => sharePlace(displayName())}>
            {copied() ? "Link copied ✓" : "Share"}
          </button>
        </Show>
      </nav>

      <Switch>
        <Match when={place() === undefined}>
          <p class="muted">Loading…</p>
        </Match>
        <Match when={place() === null}>
          <h1>Not found</h1>
          <p class="muted">
            This place is not in the directory. It may have been removed, or the link is old.
          </p>
        </Match>
        <Match when={place()}>
          {(p) => {
            const open = () => openState(p().openingHours);
            const schedule = () => formatOpeningHoursSchedule(p().openingHours);
            const shownAs = () =>
              p()
                .selections.map((id) => selection(id)?.short)
                .filter(Boolean) as string[];
            const primarySel = () => p().primary ?? p().selections[0] ?? "food-drink";
            const primaryMeta = () => selection(primarySel());
            const directionsHref = () =>
              `/?to=${encodeURIComponent(p().id)}&sel=${encodeURIComponent(primarySel())}&at=${p().lon.toFixed(5)},${p().lat.toFixed(5)},15&mode=walk`;
            const sourceLinks = () => sourceLinksFor(p());

            const needsFreshnessCheck = () => {
              if (p().verified === 1 || p().checkedOn) return false;
              if (p().osmUpdated && p().osmUpdated! < "2024-01-01") return true;
              return p().source !== "osm";
            };
            const staleYear = () => (p().osmUpdated ? p().osmUpdated!.slice(0, 4) : null);

            const highlights = () => {
              const items: { label: string; value: string; tone?: "good" | "warn" | "unknown"; href?: string }[] = [];
              items.push({
                label: "Dog access",
                value: dogPolicyLabel(p().dogPolicy),
                tone: dogPolicyTone(p().dogPolicy) === "good" ? "good" : "warn",
              });
              if (p().dogConditional) items.push({ label: "Seasonal rules", value: p().dogConditional!, tone: "warn" });
              if (p().dogWater === "yes") items.push({ label: "Water bowl", value: "Available", tone: "good" });
              if (p().dogTreats === "yes") items.push({ label: "Dog treats", value: "Available", tone: "good" });
              if (p().dogMenu === "yes") items.push({ label: "Dog menu", value: "Available", tone: "good" });
              if (p().outdoorSeating === "yes") items.push({ label: "Outdoor seating", value: "Yes", tone: "good" });
              if (p().indoorSeating === "yes") items.push({ label: "Indoor seating", value: "Yes", tone: "good" });
              if (p().fenced === "yes") items.push({ label: "Enclosure", value: "Fenced", tone: "good" });
              if (p().lit === "yes") items.push({ label: "Lighting", value: "Lit at night" });
              if (p().wheelchair === "yes") items.push({ label: "Access", value: "Step-free", tone: "good" });
              if (p().emergency === "yes") items.push({ label: "Out of hours", value: "24h emergency", tone: "warn" });
              if (p().fhrsId && p().fhrsRating) {
                items.push({
                  label: "Food hygiene",
                  value: `FSA ${p().fhrsRating}/5`,
                  tone: Number(p().fhrsRating) >= 4 ? "good" : "unknown",
                  href: `https://ratings.food.gov.uk/business/${encodeURIComponent(p().fhrsId!)}`,
                });
              }
              return items;
            };

            return (
              <>
                <Title>{`${displayName()} — Pampered`}</Title>
                <Meta
                  name="description"
                  content={`${displayName()}: ${dogPolicyLabel(p().dogPolicy)}. ${formatAddress({ street: p().street, city: p().city, postcode: p().postcode })}`}
                />

                <header class="stack place-hero">
                  <div class="row place-hero-kicker">
                    <span class="place-card-icon" style={{ "--chip-colour": colourOf(primarySel()) }}>
                      <SelectionIcon name={primaryMeta()?.icon ?? "paw"} size={16} />
                    </span>
                    <span class="tiny muted" style={{ "font-weight": 700 }}>
                      {primaryMeta()?.short ?? "Place"}
                    </span>
                    <SourceBadge source={p().source} verified={p().verified === 1} />
                  </div>
                  <h1>{displayName()}</h1>
                  <div class="row place-card-pills">
                    <span class={`pill ${toneClass(dogPolicyTone(p().dogPolicy))}`}>
                      {dogPolicyLabel(p().dogPolicy)}
                    </span>
                    {open() && <span class={`pill ${toneClass(open()!.tone)}`}>{open()!.label}</span>}
                    {p().selections.includes("vet") && p().rating != null && (
                      <Stars value={p().rating!} basis={p().ratingBasis} />
                    )}
                  </div>
                  {(p().street || p().city || p().postcode || p().areaHint) && (
                    <p class="muted" style={{ margin: 0 }}>
                      {formatAddress({ street: p().street, city: p().city ?? p().areaHint, postcode: p().postcode })}
                    </p>
                  )}

                  <div class="row place-actions place-actions-desktop">
                    <A href={directionsHref()} class="btn btn-primary">
                      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                        <polygon points="3 11 22 2 13 21 11 13 3 11" />
                      </svg>
                      Directions
                    </A>
                    <Show when={p().phone}>
                      <a href={`tel:${(p().phone ?? "").replace(/\s+/g, "")}`} class="btn">
                        Call
                      </a>
                    </Show>
                    <Show when={p().website}>
                      <a href={p().website} class="btn" rel="noopener noreferrer" target="_blank">
                        Website ↗
                      </a>
                    </Show>
                  </div>
                </header>

                {p().image && !photoBroken() && (
                  <figure class="place-photo">
                    <img
                      src={p().image}
                      alt={`${displayName()}, photographed`}
                      loading="lazy"
                      decoding="async"
                      onError={() => setPhotoBroken(true)}
                    />
                    <figcaption class="tiny muted">
                      {photoCaption(p().image!)}{" "}
                      <a href={p().image} rel="noopener noreferrer" target="_blank">
                        See the original
                      </a>
                      .
                    </figcaption>
                  </figure>
                )}

                <section aria-label="Dog-friendly summary">
                  <h2>At a glance</h2>
                  <div class="place-glance-grid">
                    <For each={highlights()}>
                      {(h) => (
                        <Show
                          when={h.href}
                          fallback={
                            <div class="place-glance-item">
                              <span class="tiny muted">{h.label}</span>
                              <strong class={h.tone === "good" ? "tone-good" : h.tone === "warn" ? "tone-warn" : ""}>
                                {h.value}
                              </strong>
                            </div>
                          }
                        >
                          {(href) => (
                            <a href={href()} target="_blank" rel="noopener noreferrer" class="place-glance-item place-glance-link">
                              <span class="tiny muted">{h.label}</span>
                              <strong class={h.tone === "good" ? "tone-good" : ""}>{h.value} ↗</strong>
                            </a>
                          )}
                        </Show>
                      )}
                    </For>
                  </div>
                </section>

                {p().description && (
                  <section aria-label="About">
                    <h2>About</h2>
                    <p>{p().description}</p>
                  </section>
                )}

                {p().notes && (
                  <section aria-label="What to know">
                    <h2>What to know</h2>
                    <p>{p().notes}</p>
                  </section>
                )}

                <Show when={p().openingHours}>
                  <section aria-label="Opening hours">
                    <h2>Opening hours</h2>
                    <Show
                      when={schedule()}
                      fallback={<p class="muted">{p().openingHours}</p>}
                    >
                      {(rows) => (
                        <ul class="schedule-list">
                          <For each={rows()}>
                            {(r) => (
                              <li class="schedule-row" classList={{ "schedule-today": r.isToday }}>
                                <span>{r.days}</span>
                                <span>{r.hours}</span>
                              </li>
                            )}
                          </For>
                        </ul>
                      )}
                    </Show>
                  </section>
                </Show>

                <section aria-label="Details">
                  <h2>Details</h2>
                  <dl class="facts">
                    {p().phone && (
                      <>
                        <dt>Phone</dt>
                        <dd>
                          <a href={`tel:${(p().phone ?? "").replace(/\s+/g, "")}`}>{p().phone}</a>
                        </dd>
                      </>
                    )}
                    {p().website && (
                      <>
                        <dt>Website</dt>
                        <dd>
                          <a href={p().website} rel="noopener noreferrer" target="_blank">
                            {(p().website ?? "").replace(/^https?:\/\//, "").replace(/\/$/, "")}
                          </a>
                        </dd>
                      </>
                    )}
                    {p().selections.includes("vet") && p().rating != null && (
                      <>
                        <dt>Details score</dt>
                        <dd>
                          <Stars value={p().rating!} basis={p().ratingBasis} />{" "}
                          <span class="tiny muted">
                            {p().ratingBasis === "pampered"
                              ? "Rated by the Pampered team — the vet we use ourselves."
                              : "Built from the verified details we hold — not a review score."}
                          </span>
                        </dd>
                      </>
                    )}
                    <dt>Last checked</dt>
                    <dd>{formatCheckedDate(p().checkedOn) ?? "No check date recorded"}</dd>
                    {p().cuisine && (
                      <>
                        <dt>Food</dt>
                        <dd>{p().cuisine?.replace(/;/g, ", ")}</dd>
                      </>
                    )}
                    {p().surface && (
                      <>
                        <dt>Surface</dt>
                        <dd>{p().surface?.replace(/_/g, " ")}</dd>
                      </>
                    )}
                    {p().fee && (
                      <>
                        <dt>Fee</dt>
                        <dd>{yesLabel(p().fee)}</dd>
                      </>
                    )}
                    {p().designation && (
                      <>
                        <dt>Designation</dt>
                        <dd>{p().designation}</dd>
                      </>
                    )}
                    {p().areaHa != null && (
                      <>
                        <dt>Area</dt>
                        <dd>{p().areaHa} hectares</dd>
                      </>
                    )}
                    {p().brand && (
                      <>
                        <dt>Brand</dt>
                        <dd>{p().brand}</dd>
                      </>
                    )}
                    {p().operator && (
                      <>
                        <dt>Run by</dt>
                        <dd>{p().operator}</dd>
                      </>
                    )}
                    {p().toilets && (
                      <>
                        <dt>Toilets</dt>
                        <dd>{yesLabel(p().toilets)}</dd>
                      </>
                    )}
                    {p().email && (
                      <>
                        <dt>Email</dt>
                        <dd>
                          <a href={`mailto:${p().email}`}>{p().email}</a>
                        </dd>
                      </>
                    )}
                    {shownAs().length > 0 && (
                      <>
                        <dt>Shown as</dt>
                        <dd>{joinList(shownAs())}</dd>
                      </>
                    )}
                  </dl>
                </section>

                <Show when={needsFreshnessCheck()}>
                  <section class="freshness-card" aria-label="Freshness check">
                    <div class="stack" style={{ gap: "6px" }}>
                      <strong>
                        {staleYear()
                          ? `Last updated in OpenStreetMap in ${staleYear()} — visited recently?`
                          : "Details come from an open dataset — visited recently?"}
                      </strong>
                      <p class="tiny muted" style={{ margin: 0 }}>
                        Confirm dog policy, water bowls, or opening status in two taps. Nothing changes
                        until a human checks it.
                      </p>
                      <div>
                        <button type="button" class="btn report-open" onClick={() => setReporting(true)}>
                          <FurryPaw size={16} />
                          Confirm or update details
                        </button>
                      </div>
                    </div>
                  </section>
                </Show>

                <Show when={!needsFreshnessCheck()}>
                  <section aria-label="Improve this place" style={{ "margin-top": "20px" }}>
                    <button type="button" class="btn report-open" onClick={() => setReporting(true)}>
                      <FurryPaw size={16} />
                      Add a detail / report change
                    </button>
                    <p class="tiny muted">
                      Two minutes, no account. Reports reach OpenStreetMap volunteers and our
                      inbox; checked facts are published for everyone.
                    </p>
                  </section>
                </Show>

                {p().bookingUrl && (
                  <section aria-label="Booking" style={{ "margin-top": "16px" }}>
                    <a href={p().bookingUrl} class="btn btn-primary" rel="noopener noreferrer" target="_blank">
                      {p().bookingLabel ?? "Book"} ↗
                    </a>
                    <p class="tiny muted">
                      Booking happens on the venue's own site. Pampered never takes a booking or
                      holds a payment.
                    </p>
                  </section>
                )}

                <section aria-label="Data sources" class="stack">
                  <h2>Data sources</h2>
                  <p class="tiny muted" style={{ margin: 0 }}>
                    Primary source: <strong>{sourceLabel(p().source)}</strong>. Every upstream record
                    for this venue is linked directly below.
                  </p>
                  <Show when={sourceLinks().length > 0}>
                    <div class="source-link-grid">
                      <For each={sourceLinks()}>
                        {(link) => (
                          <a
                            href={link.href}
                            rel="noopener noreferrer"
                            target="_blank"
                            class="source-link-card"
                          >
                            <span class="source-link-label">
                              {link.label} ↗
                            </span>
                            <span class="tiny muted">
                              {[link.sublabel, link.licence].filter(Boolean).join(" · ")}
                            </span>
                          </a>
                        )}
                      </For>
                    </div>
                  </Show>
                  <Show when={p().provenance}>
                    <p class="tiny muted" style={{ margin: 0 }}>Record: <code>{p().provenance}</code></p>
                  </Show>
                  <Show when={p().source === "osm"}>
                    <p class="tiny muted" style={{ margin: 0 }}>
                      Something wrong?{" "}
                      <a
                        href={
                          sourceLinks().find((l) => l.id === "osm")?.href ??
                          "https://www.openstreetmap.org/"
                        }
                        rel="noopener noreferrer"
                        target="_blank"
                      >
                        Edit this venue on OpenStreetMap ↗
                      </a>{" "}
                      and it will flow through on the next refresh.
                    </p>
                  </Show>
                </section>

                <div class="place-sticky-bar" role="region" aria-label="Quick actions">
                  <A href={directionsHref()} class="btn btn-primary">
                    <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                      <polygon points="3 11 22 2 13 21 11 13 3 11" />
                    </svg>
                    Directions
                  </A>
                  <Show when={p().phone}>
                    <a href={`tel:${(p().phone ?? "").replace(/\s+/g, "")}`} class="btn">
                      Call
                    </a>
                  </Show>
                  <Show when={p().website}>
                    <a href={p().website} class="btn" rel="noopener noreferrer" target="_blank">
                      Website ↗
                    </a>
                  </Show>
                </div>
              </>
            );
          }}
        </Match>
      </Switch>
      <Show when={reporting() && place()}>
        {(p) => (
          <ReportSheet
            place={{ id: p().id, name: p().name, lat: p().lat, lon: p().lon }}
            onClose={() => setReporting(false)}
          />
        )}
      </Show>
    </main>
  );
}
