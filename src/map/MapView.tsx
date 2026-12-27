/**
 * The map on the page. A thin Solid shell around `controller.ts`.
 */
import { createEffect, on, onCleanup, onMount } from "solid-js";
import { primarySelectionId } from "~/content/selections";
import type { Bbox, LonLat } from "~/lib/geo";
import { createMap, toPinFeatures } from "./controller";
import type { Camera, MapHandle, PinFeature, SelectionStyle } from "./controller";
import type { RouteMapState, UserLocationState } from "./route-layer";
import type { TubeData, TubeStation } from "./tube";
import { sameCamera } from "./camera";
import type { CameraLike } from "./camera";

const primarySelectionFallback = (ids: readonly string[]): string | null =>
  primarySelectionId(ids);

export interface MapPlace {
  id: string;
  name: string | null;
  lat: number;
  lon: number;
  primary: string | null;
  selections: string[];
  featured?: boolean;
  vetProvider?: string | null;
  cuisine?: string | null;
  description?: string | null;
}

interface Props {
  camera: Camera;
  places: MapPlace[];
  activeSelections: readonly string[];
  selectedId: string | null;
  styles: SelectionStyle[];
  route?: RouteMapState | null;
  routeFitKey?: string | null;
  userLocation?: UserLocationState | null;
  followUser?: boolean;
  pickPointMode?: boolean;
  onViewport: (bbox: Bbox, camera: Camera) => void;
  onSelect: (id: string | null) => void;
  onSelectStation?: (station: TubeStation | null) => void;
  onPickPoint?: (coords: LonLat) => void;
  onSelectAltRoute?: (index: number) => void;
  onUserDrag?: () => void;
  onFailed: (reason: string) => void;
  onTubeLoaded?: (data: TubeData) => void;
}

export default function MapView(props: Props) {
  let container: HTMLDivElement | undefined;
  let handle: MapHandle | null = null;
  let lastEmitted: CameraLike | null = null;
  let ro: ResizeObserver | undefined;

  const fitPadding = () => {
    const mobile = typeof window !== "undefined" && window.innerWidth < 720;
    return mobile
      ? { top: 150, bottom: 250, left: 36, right: 36 }
      : { top: 160, bottom: 260, left: 60, right: 60 };
  };

  onMount(() => {
    if (!container) {
      props.onFailed("no container");
      return;
    }
    let cancelled = false;

    void createMap(container, props.camera, props.styles, {
      onMoveEnd: (bbox, camera) => {
        lastEmitted = { centre: camera.centre, zoom: camera.zoom, bearing: 0, pitch: 0 };
        props.onViewport(bbox, camera);
      },
      onSelect: (id) => props.onSelect(id),
      onSelectStation: (station) => props.onSelectStation?.(station),
      onPickPoint: (coords) => props.onPickPoint?.(coords),
      onSelectAltRoute: (idx) => props.onSelectAltRoute?.(idx),
      onUserDrag: () => props.onUserDrag?.(),
      onFailed: (reason) => {
        if (!cancelled) props.onFailed(reason);
      },
      onReady: () => {
        if (cancelled || !handle) return;
        const bbox = handle.getBbox();
        const camera = handle.getCamera();
        if (bbox && camera) {
          lastEmitted = { centre: camera.centre, zoom: camera.zoom, bearing: 0, pitch: 0 };
          props.onViewport(bbox, camera);
        }
      },
    }).then((h) => {
      if (cancelled) {
        h?.destroy();
        return;
      }
      handle = h;
      if (!h) return;
      lastEmitted = { centre: props.camera.centre, zoom: props.camera.zoom, bearing: 0, pitch: 0 };
      h.setAllFeatures(toPinFeatures(props.places, primarySelectionFallback));
      h.setActiveSelections(props.activeSelections);
      h.setSelected(props.selectedId);
      h.setPickPointMode(!!props.pickPointMode);
      if (props.route) {
        h.setRoute(props.route, { padding: fitPadding() });
      }
      if (props.userLocation) {
        h.setUserLocation(props.userLocation, props.followUser);
      }

      void fetch("/data/tube.json", { cache: "force-cache" })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          const tube = data as TubeData | null;
          if (!cancelled && tube && Array.isArray(tube.stations)) {
            h.setTube(tube);
            props.onTubeLoaded?.(tube);
          }
        })
        .catch(() => {});
    });

    ro = new ResizeObserver(() => handle?.resize());
    if (container) ro.observe(container);

    onCleanup(() => {
      cancelled = true;
      ro?.disconnect();
      handle?.destroy();
      handle = null;
    });
  });

  createEffect(() => {
    const places = props.places;
    if (handle) handle.setAllFeatures(toPinFeatures(places, primarySelectionFallback));
  });

  createEffect(() => {
    if (handle) handle.setActiveSelections(props.activeSelections);
  });

  createEffect(() => {
    const id = props.selectedId;
    if (!handle) return;
    handle.setSelected(id);
    if (!id || props.route) return;
    const pin = props.places.find((p) => p.id === id);
    if (!pin) return;
    const bbox = handle.getBbox();
    const camera = handle.getCamera();
    if (!bbox || !camera) return;
    const [minLon, minLat, maxLon, maxLat] = bbox;
    const inside =
      pin.lon >= minLon && pin.lon <= maxLon && pin.lat >= minLat && pin.lat <= maxLat;
    if (!inside) {
      handle.flyToCamera({ centre: [pin.lon, pin.lat], zoom: Math.max(camera.zoom, 14), bearing: 0, pitch: 0 });
    }
  });

  let lastFitKey: string | null = null;
  createEffect(() => {
    const route = props.route ?? null;
    const fitKey = props.routeFitKey ?? null;
    if (!handle) return;
    const shouldFit = !!(route && fitKey && fitKey !== lastFitKey && !props.followUser);
    if (shouldFit) lastFitKey = fitKey;
    if (!route) lastFitKey = null;
    handle.setRoute(route, shouldFit ? { padding: fitPadding() } : undefined);
  });

  createEffect(() => {
    const loc = props.userLocation ?? null;
    const follow = !!props.followUser;
    if (handle) handle.setUserLocation(loc, follow);
  });

  createEffect(
    on(
      () => !!props.pickPointMode,
      (active) => {
        if (handle) handle.setPickPointMode(active);
      },
    ),
  );

  createEffect(() => {
    const wanted = props.camera;
    if (!handle || props.followUser) return;
    if (sameCamera(lastEmitted, wanted)) return;
    lastEmitted = wanted;
    handle.flyToCamera(wanted);
  });

  return (
    <div
      ref={container}
      class="map-container"
      aria-hidden="true"
      data-testid="map"
    />
  );
}

export type { Bbox, Camera, SelectionStyle };
export type { PinFeature, RouteMapState, UserLocationState };
