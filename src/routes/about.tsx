/**
 * About, every live data source, categories, and how to get a place listed.
 */
import { Title } from "@solidjs/meta";
import { A } from "@solidjs/router";
import { createResource, For, Show } from "solid-js";
import { selections } from "~/content/selections";
import { loadManifest } from "~/lib/dataset";
import { SOURCE_CATALOG } from "~/lib/sources";

export default function About() {
  const [manifest] = createResource(loadManifest);

  const sourceCount = (id: string) => {
    const counts = manifest()?.sourceCounts;
    if (!counts) return null;
    return counts[id] ?? 0;
  };

  const selCount = (id: string) => {
    const counts = manifest()?.counts;
    if (!counts) return null;
    return counts[id] ?? 0;
  };

  return (
    <main class="page">
      <Title>About & Sources — Pampered</Title>
      <h1>About Pampered</h1>
      <p>
        Pampered is a dog-friendly map and route planner for Great Britain: pubs, cafés, parks,
        walks, groomers, vets, pet shops, dog-friendly stays, boarding, water bowls and dog bins.
        Every pin traces cleanly to an open source or a human check, and directions work right inside
        the map without handing you off to Google Maps.
      </p>

      <h2 id="sources">Every data source</h2>
      <p>
        We combine multiple open datasets at build time (never touching a database on page views).
        You can filter the map to any source below or inspect the exact upstream record on any place card.
      </p>
      <Show when={manifest()?.builtAt}>
        {(builtAt) => (
          <p class="tiny muted">
            Current published index: <strong>{manifest()?.total.toLocaleString("en-GB")}</strong>{" "}
            places · built {builtAt().slice(0, 10)}.
          </p>
        )}
      </Show>

      <div class="about-sources-grid">
        <For each={SOURCE_CATALOG}>
          {(src) => (
            <article class="about-source-card">
              <div class="row">
                <strong>{src.label}</strong>
                <span class="spacer" />
                <span class="pill pill-unknown">{src.licence}</span>
              </div>
              <p class="tiny muted">{src.description}</p>
              <div class="row about-source-actions">
                <Show when={sourceCount(src.id) != null}>
                  <span class="tiny">
                    <strong>{sourceCount(src.id)!.toLocaleString("en-GB")}</strong> places
                  </span>
                </Show>
                <span class="spacer" />
                <Show when={src.url.startsWith("http")}>
                  <a href={src.url} rel="noopener noreferrer" target="_blank" class="tiny">
                    Upstream ↗
                  </a>
                </Show>
                <A href={`/?src=${encodeURIComponent(src.id)}`} class="btn btn-quiet tiny">
                  Filter map →
                </A>
              </div>
            </article>
          )}
        </For>
      </div>

      <h2>Map categories</h2>
      <div class="about-sources-grid">
        <For each={selections}>
          {(sel) => (
            <article class="about-source-card">
              <div class="row">
                <span
                  class="about-colour-dot"
                  style={{ background: sel.colour }}
                  aria-hidden="true"
                />
                <strong>{sel.short}</strong>
                <span class="spacer" />
                <Show when={selCount(sel.id) != null}>
                  <span class="tiny muted">{selCount(sel.id)!.toLocaleString("en-GB")}</span>
                </Show>
              </div>
              <p class="tiny muted">{sel.blurb}</p>
              <div class="row">
                <A href={`/?sel=${encodeURIComponent(sel.id)}`} class="btn btn-quiet tiny">
                  Show on map →
                </A>
              </div>
            </article>
          )}
        </For>
      </div>

      <h2>Built-in directions</h2>
      <p>
        Walk, cycle and drive directions run directly on the map via open{" "}
        <a href="https://valhalla.openstreetmap.de" rel="noopener noreferrer" target="_blank">
          Valhalla
        </a>{" "}
        and{" "}
        <a href="https://routing.openstreetmap.de" rel="noopener noreferrer" target="_blank">
          OSRM
        </a>{" "}
        routing servers hosted by FOSSGIS e.V. using OpenStreetMap road and footpath geometry. Your
        live GPS position stays in your browser and is never stored or logged.
      </p>

      <h2>Add a place</h2>
      <p>
        Know somewhere dogs are welcome that is not on the map? Tap any place on the map and press{" "}
        <strong>Add a detail</strong>, or add <code>dog=yes</code> on OpenStreetMap so every map
        consumer benefits. You can also email{" "}
        <a href="mailto:hello@korg-e.com">hello@korg-e.com</a>.
      </p>

      <h2 id="sponsorship">Sponsorship and your vet</h2>
      <p>
        You can tell Pampered which veterinary provider you are registered with. It filters the vet
        layer to that provider's practices and shows their health-plan or booking link. The choice
        is saved in your browser only — it is not a cookie, it never leaves your device, and there
        is no account.
      </p>
      <p>
        Where a provider sponsors Pampered, the card says so. Sponsorship never changes the map, the
        chips or the order of results: a sponsor's practices are never ranked above anyone else's,
        and a rating shown on a practice is built only from the details we can verify, never from
        reviews or from whether the provider pays.
      </p>
    </main>
  );
}
