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
import { dogPolicyLabel, dogPolicyTone, selection } from "~/content/selections";
import { formatAddress, formatCheckedDate, joinList, openState } from "~/lib/format";
import { placeShard } from "~/lib/place-shard";
import type { PlaceRecord } from "~/lib/search";
import { sourceLabel, sourceLinksFor } from "~/lib/sources";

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
    if (p.name) return p.name;
    const primary = p.primary ?? p.selections[0];
    return selection(primary ?? "")?.short ?? selection(primary ?? "")?.label ?? "Place";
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
      <nav aria-label="Back">
        <A href={backHref()} class="btn btn-quiet">
          ← Back to the map
        </A>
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
            const shownAs = () =>
              p()
                .selections.map((id) => selection(id)?.short)
                .filter(Boolean) as string[];
            const primarySel = () => p().primary ?? p().selections[0] ?? "food-drink";
            const directionsHref = () =>
              `/?to=${encodeURIComponent(p().id)}&sel=${encodeURIComponent(primarySel())}&at=${p().lon.toFixed(5)},${p().lat.toFixed(5)},15&mode=walk`;
            const sourceLinks = () => sourceLinksFor(p());
            const highlights = () => {
              const items: { label: string; tone?: "good" | "warn" | "unknown"; href?: string }[] = [];
              if (p().dogWater === "yes") items.push({ label: "Water bowl", tone: "good" });
              if (p().dogTreats === "yes") items.push({ label: "Dog treats", tone: "good" });
              if (p().dogMenu === "yes") items.push({ label: "Dog menu", tone: "good" });
              if (p().outdoorSeating === "yes") items.push({ label: "Outdoor seating", tone: "good" });
              if (p().fenced === "yes") items.push({ label: "Fenced", tone: "good" });
              if (p().lit === "yes") items.push({ label: "Lit at night" });
              if (p().wheelchair === "yes") items.push({ label: "Step-free access", tone: "good" });
              if (p().emergency === "yes") items.push({ label: "24h emergency", tone: "warn" });
              if (p().internetAccess && p().internetAccess !== "no") items.push({ label: "Wi-Fi" });
              if (p().dietVegan === "yes" || p().dietVegan === "only") items.push({ label: "Vegan options" });
              if (p().fhrsId && p().fhrsRating) {
                items.push({
                  label: `Hygiene ${p().fhrsRating}/5`,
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

                <header class="stack">
                  <h1>{displayName()}</h1>
                  <div class="row place-card-pills">
                    <span class={`pill ${toneClass(dogPolicyTone(p().dogPolicy))}`}>
                      {dogPolicyLabel(p().dogPolicy)}
                    </span>
                    {open() && <span class={`pill ${toneClass(open()!.tone)}`}>{open()!.label}</span>}
                    {p().selections.includes("vet") && p().rating != null && (
                      <Stars value={p().rating!} basis={p().ratingBasis} />
                    )}
                    <SourceBadge source={p().source} verified={p().verified === 1} />
                  </div>
                  {(p().street || p().city || p().postcode) && (
                    <p class="muted">
                      {formatAddress({ street: p().street, city: p().city, postcode: p().postcode })}
                    </p>
                  )}

                  <div class="row place-actions">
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
                    <button type="button" class="btn" onClick={() => sharePlace(displayName())}>
                      {copied() ? "Link copied" : "Share"}
                    </button>
                  </div>
                </header>

                <Show when={highlights().length > 0}>
                  <section aria-label="Highlights">
                    <div class="row place-card-pills place-highlights">
                      <For each={highlights()}>
                        {(h) => (
                          <Show
                            when={h.href}
                            fallback={
                              <span class={`pill ${h.tone === "good" ? "pill-good" : h.tone === "warn" ? "pill-warn" : "pill-unknown"}`}>
                                {h.label}
                              </span>
                            }
                          >
                            {(href) => (
                              <a
                                href={href()}
                                target="_blank"
                                rel="noopener noreferrer"
                                class={`pill pill-link ${h.tone === "good" ? "pill-good" : "pill-unknown"}`}
                              >
                                {h.label} ↗
                              </a>
                            )}
                          </Show>
                        )}
                      </For>
                    </div>
                  </section>
                </Show>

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
                      Photo linked from OpenStreetMap; its licence is set by the photographer.{" "}
                      <a href={p().image} rel="noopener noreferrer" target="_blank">
                        See the original
                      </a>
                      .
                    </figcaption>
                  </figure>
                )}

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

                <section aria-label="Details">
                  <h2>Details</h2>
                  <dl class="facts">
                    {p().openingHours && (
                      <>
                        <dt>Hours</dt>
                        <dd>{p().openingHours}</dd>
                      </>
                    )}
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
                        <dt>Details</dt>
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
                    {p().outdoorSeating && (
                      <>
                        <dt>Outside seating</dt>
                        <dd>{yesLabel(p().outdoorSeating)}</dd>
                      </>
                    )}
                    {p().indoorSeating && (
                      <>
                        <dt>Indoor seating</dt>
                        <dd>{yesLabel(p().indoorSeating)}</dd>
                      </>
                    )}
                    {p().wheelchair && (
                      <>
                        <dt>Step-free</dt>
                        <dd>{yesLabel(p().wheelchair)}</dd>
                      </>
                    )}
                    {p().fenced && (
                      <>
                        <dt>Fenced</dt>
                        <dd>{yesLabel(p().fenced)}</dd>
                      </>
                    )}
                    {p().surface && (
                      <>
                        <dt>Surface</dt>
                        <dd>{p().surface?.replace(/_/g, " ")}</dd>
                      </>
                    )}
                    {p().lit && (
                      <>
                        <dt>Lighting</dt>
                        <dd>{yesLabel(p().lit)}</dd>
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
                    {p().fhrsId && (
                      <>
                        <dt>Food hygiene</dt>
                        <dd>
                          <a
                            href={`https://ratings.food.gov.uk/business/${encodeURIComponent(p().fhrsId!)}`}
                            rel="noopener noreferrer"
                            target="_blank"
                          >
                            {p().fhrsRating ? `Rating ${p().fhrsRating}/5` : `FHRS #${p().fhrsId}`}
                            {p().fhrsDate ? ` (${formatCheckedDate(p().fhrsDate) ?? p().fhrsDate})` : ""} ↗
                          </a>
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

                <section aria-label="Improve this place">
                  <button type="button" class="btn report-open" onClick={() => setReporting(true)}>
                    <FurryPaw size={16} />
                    Add a detail / report change
                  </button>
                  <p class="tiny muted">
                    Two minutes, no account. Reports reach OpenStreetMap volunteers and our
                    inbox; checked facts are published for everyone.
                  </p>
                </section>

                {p().bookingUrl && (
                  <section aria-label="Booking">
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
                  <p class="tiny muted">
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
                    <p class="tiny muted">Record: <code>{p().provenance}</code></p>
                  </Show>
                  <Show when={p().source === "osm"}>
                    <p class="tiny muted">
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
