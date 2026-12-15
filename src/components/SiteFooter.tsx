/**
 * The footer. Attributes every open dataset legally and honestly (ODbL,
 * OGL v3.0, CC-BY 4.0, OpenFreeMap) using the static build manifest.
 */
import { A } from "@solidjs/router";
import { createResource } from "solid-js";
import { loadManifest } from "~/lib/dataset";

export default function SiteFooter() {
  const [manifest] = createResource(loadManifest);
  const total = () => {
    const value = manifest()?.total;
    return typeof value === "number" ? value.toLocaleString("en-GB") : null;
  };

  return (
    <footer class="site-footer">
      <p>
        <strong>Pampered</strong>
        {total() && <> — {total()} dog-friendly places</>}
      </p>
      <p class="tiny muted">
        Data ©{" "}
        <a href="https://www.openstreetmap.org/copyright" rel="noopener noreferrer" target="_blank">
          OpenStreetMap
        </a>{" "}
        (ODbL) ·{" "}
        <a href="https://overturemaps.org/" rel="noopener noreferrer" target="_blank">
          Overture Maps
        </a>{" "}
        (CC-BY 4.0) ·{" "}
        <a href="https://ratings.food.gov.uk/" rel="noopener noreferrer" target="_blank">
          FSA
        </a>{" "}
        &{" "}
        <a href="https://naturalengland-defra.opendata.arcgis.com/" rel="noopener noreferrer" target="_blank">
          Natural England
        </a>
        ,{" "}
        <a href="https://opendata.nature.scot/" rel="noopener noreferrer" target="_blank">
          NatureScot
        </a>{" "}
        &{" "}
        <a href="https://datamap.gov.wales/" rel="noopener noreferrer" target="_blank">
          NRW
        </a>{" "}
        (OGL v3.0) · Tiles{" "}
        <a href="https://openfreemap.org" rel="noopener noreferrer" target="_blank">
          OpenFreeMap
        </a>{" "}
        · <A href="/about#sources">All sources & licences</A>
      </p>
    </footer>
  );
}
