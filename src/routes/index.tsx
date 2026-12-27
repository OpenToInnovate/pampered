/**
 * The finder. Full-bleed map, map-top category chips, right-side results drawer,
 * clickable multi-source details, and built-in turn-by-turn directions.
 *
 * Zero request-time database reads: all place filtering runs in the browser over
 * static precomputed JSON files, and `/route` is a stateless routing proxy.
 */
import { useLocation, useNavigate } from "@solidjs/router";
import {
  createEffect,
  createMemo,
  createResource,
  createSignal,
  For,
  on,
  onCleanup,
  onMount,
  Show,
} from "solid-js";
import DirectionsPanel from "~/components/DirectionsPanel";
import EventsTodaySheet from "~/components/EventsTodaySheet";
import FilterSheet from "~/components/FilterSheet";
import MiniCard from "~/components/MiniCard";
import NavigationHud from "~/components/NavigationHud";
import PlaceCard, { EmptyList } from "~/components/PlaceCard";
import ReportSheet, { type ReportPlace } from "~/components/ReportSheet";
import SearchBar from "~/components/SearchBar";
import SearchOverlay from "~/components/SearchOverlay";
import SelectionChips from "~/components/SelectionChips";
import type { ChipSelection } from "~/components/SelectionChips";
import SideDrawer from "~/components/SideDrawer";
import SiteFooter from "~/components/SiteFooter";
import SponsorCard from "~/components/SponsorCard";
import StationCard from "~/components/StationCard";
import VetPicker, { createVetRegistry } from "~/components/VetPicker";
import { selections } from "~/content/selections";
import { hydrateMyVet, myVet, providerById, setMyVet } from "~/content/vets";
import { loadSelections } from "~/lib/dataset";
import { eventToPlace, type DogEvent } from "~/lib/events";
import { distMetres, type Bbox, type LonLat } from "~/lib/geo";
import { findPitStopsAlongRoute, isOffRoute, projectOntoRoute } from "~/lib/navigation";
import {
  straightLineFallback,
  type RouteOption,
  type RouteResponse,
  type RouteStep,
  type TravelMode,
} from "~/lib/routing";
import { searchPlaces, type PlaceRecord, type PolicyFilter } from "~/lib/search";
import {
  bboxForCamera,
  cameraForCommit,
  FALLBACK_CENTRE,
  FALLBACK_ZOOM,
  parseView,
  serialiseView,
  toggleSelection,
  type ViewState,
} from "~/lib/url-state";
import MapView from "~/map/MapView";
import type { Camera, MapPlace, RouteMapState, SelectionStyle, UserLocationState } from "~/map/MapView";
import SvgFallback from "~/map/SvgFallback";
import type { TubeData, TubeStation } from "~/map/tube";

const KNOWN_IDS = new Set(selections.map((s) => s.id));
const STYLES: SelectionStyle[] = selections.map((s) => ({ id: s.id, colour: s.colour, icon: s.icon }));

export default function Home() {
  const location = useLocation();
  const navigate = useNavigate();

  const [hydrated, setHydrated] = createSignal(false);
  const [view, setView] = createSignal<ViewState>(parseView("", KNOWN_IDS));
  createEffect(() => {
    if (hydrated()) setView(parseView(location.search, KNOWN_IDS));
  });

  const [bbox, setBbox] = createSignal<Bbox | null>(null);
  const [mapFailed, setMapFailed] = createSignal<string | null>(null);
  const [locating, setLocating] = createSignal(false);
  const [locateError, setLocateError] = createSignal<string | null>(null);
  const [tubeData, setTubeData] = createSignal<TubeData | null>(null);
  const [selectedStation, setSelectedStation] = createSignal<TubeStation | null>(null);

  const commit = (v: ViewState, replace: boolean) => {
    navigate(`/${serialiseView(v)}`, { replace, scroll: false });
  };

  let live: { centre: LonLat; zoom: number; bearing: number } | null = null;
  let camTimer: ReturnType<typeof setTimeout> | undefined;
  let alive = true;
  onCleanup(() => {
    alive = false;
    clearTimeout(camTimer);
  });

  // Directions & live navigation state
  const [navigating, setNavigating] = createSignal(false);
  const [followUser, setFollowUser] = createSignal(true);
  const [pickPointMode, setPickPointMode] = createSignal(false);
  const [originLabel, setOriginLabel] = createSignal("My location");
  const [userLoc, setUserLoc] = createSignal<UserLocationState | null>(null);
  const [routes, setRoutes] = createSignal<RouteOption[]>([]);
  const [activeRouteIndex, setActiveRouteIndex] = createSignal(0);
  const [routeLoading, setRouteLoading] = createSignal(false);
  const [routeError, setRouteError] = createSignal<string | null>(null);
  const [routeAttribution, setRouteAttribution] = createSignal<string | null>(null);
  const [recalculating, setRecalculating] = createSignal(false);
  const [routeReqSeq, setRouteReqSeq] = createSignal(0);

  const commitCamera = () => {
    if (navigating()) return;
    clearTimeout(camTimer);
    camTimer = setTimeout(() => {
      if (alive && !navigating()) commit(cameraForCommit(view(), live), true);
    }, 700);
  };

  const currentView = () => cameraForCommit(view(), live);

  const [settledBbox, setSettledBbox] = createSignal<Bbox | null>(null);
  let bboxTimer: ReturnType<typeof setTimeout> | undefined;
  createEffect(
    on(bbox, (b) => {
      clearTimeout(bboxTimer);
      if (!b) {
        setSettledBbox(null);
        return;
      }
      bboxTimer = setTimeout(() => setSettledBbox(b), 300);
    }),
  );
  onCleanup(() => clearTimeout(bboxTimer));

  const activeSelections = createMemo<string[]>(
    () => [...view().sel].sort(),
    [],
    { equals: (a, b) => a.length === b.length && a.every((id, i) => id === b[i]) },
  );

  const fetchSelections = createMemo<string[] | false>(() =>
    hydrated() ? activeSelections() : false,
  );
  const [records, { refetch }] = createResource(fetchSelections, loadSelections);

  onMount(() => {
    setHydrated(true);
    hydrateMyVet();
  });

  const loadFailed = () => hydrated() && !!records.error;

  const result = createMemo(() => {
    const v = view();
    const b = settledBbox() ?? bbox() ?? bboxForCamera(v.at ?? FALLBACK_CENTRE, v.zoom);
    return searchPlaces(records() ?? [], {
      bbox: b,
      selections: v.sel,
      sources: v.src,
      q: v.q,
      near: v.near,
      radius: v.radius,
      openNow: v.openNow,
      policy: v.policy,
      vetProvider: myVet(),
      order: v.order,
      limit: 200,
    });
  });

  const places = createMemo<PlaceRecord[]>(() => result().places);
  const allMatched = createMemo<PlaceRecord[]>(() => result().allPlaces);
  const counts = createMemo<Record<string, number>>(() => result().counts);

  const mapPlaces = createMemo<MapPlace[]>(() => {
    const base = allMatched().map((p) => ({
      id: p.id,
      name: p.name,
      lat: p.lat,
      lon: p.lon,
      primary: p.primary,
      selections: p.selections,
      featured: Boolean(p.dogWater || p.dogTreats || p.dogMenu || p.verified),
      vetProvider: p.vetProvider ?? null,
      cuisine: p.cuisine ?? null,
      description: p.description ?? null,
    }));
    const ev = pinnedEvent();
    if (ev) {
      const ep = eventToPlace(ev);
      if (!base.some((x) => x.id === ep.id)) {
        base.push({
          id: ep.id,
          name: ep.name,
          lat: ep.lat,
          lon: ep.lon,
          primary: ep.primary,
          selections: ep.selections,
          featured: true,
          vetProvider: null,
          cuisine: null,
          description: ep.notes ?? null,
        });
      }
    }
    return base;
  });

  const stationNearbyCount = createMemo(() => {
    const st = selectedStation();
    const recs = records();
    if (!st || !recs?.length) return 0;
    const active = new Set(view().sel);
    let count = 0;
    for (const p of recs) {
      if (active.size && !p.selections.some((s) => active.has(s))) continue;
      if (distMetres(st.lat, st.lon, p.lat, p.lon) <= 800) count++;
    }
    return count;
  });

  const camera = createMemo<Camera>(() => {
    const v = view();
    return {
      centre: v.at ?? FALLBACK_CENTRE,
      zoom: v.zoom || FALLBACK_ZOOM,
      bearing: v.bearing,
      pitch: 0,
    };
  });

  const chips = createMemo<ChipSelection[]>(() => {
    const active = new Set(view().sel);
    const c = counts();
    return selections.map((s) => ({
      id: s.id,
      short: s.short,
      icon: s.icon,
      colour: s.colour,
      count: active.has(s.id) || c[s.id] ? (c[s.id] ?? 0) : null,
      active: active.has(s.id),
    }));
  });

  const selectedId = createMemo(() => view().place);
  const selectedPlace = createMemo<PlaceRecord | null>(() => {
    const id = selectedId();
    if (!id) return null;
    const ev = pinnedEvent();
    if (ev && `event:${ev.id}` === id) return eventToPlace(ev);
    return allMatched().find((p) => p.id === id) ?? null;
  });

  const directionsTarget = createMemo<PlaceRecord | null>(() => {
    const toId = view().to;
    if (!toId) return null;
    const ev = pinnedEvent();
    if (ev && `event:${ev.id}` === toId) return eventToPlace(ev);
    return (records() ?? []).find((p) => p.id === toId) ?? null;
  });

  const directionsActive = createMemo(() => !!view().to && !!directionsTarget());

  const originCoords = createMemo<LonLat | null>(() => {
    return view().from ?? userLoc()?.coords ?? null;
  });

  const [reportPlace, setReportPlace] = createSignal<ReportPlace | null>(null);
  const [drawerOpen, setDrawerOpen] = createSignal(false);
  const [searchOpen, setSearchOpen] = createSignal(false);
  const [filterOpen, setFilterOpen] = createSignal(false);
  const [eventsOpen, setEventsOpen] = createSignal(false);
  const [pinnedEvent, setPinnedEvent] = createSignal<DogEvent | null>(null);

  const openSuggestPlace = () => {
    const centre = currentView().at ?? FALLBACK_CENTRE;
    setDrawerOpen(false);
    setReportPlace({ lat: centre[1], lon: centre[0], initialKind: "new" });
  };

  createEffect(() => {
    const onSearchEvt = () => setSearchOpen(true);
    const onFilterEvt = () => setFilterOpen(true);
    window.addEventListener("pampered:search", onSearchEvt);
    window.addEventListener("pampered:filters", onFilterEvt);
    onCleanup(() => {
      window.removeEventListener("pampered:search", onSearchEvt);
      window.removeEventListener("pampered:filters", onFilterEvt);
    });
  });

  const detailHref = createMemo(() => {
    const id = selectedId();
    if (!id) return "";
    return `/p/${encodeURIComponent(id)}${location.search}`;
  });

  const handlePinpointEvent = (ev: DogEvent) => {
    setEventsOpen(false);
    setSelectedStation(null);
    setPinnedEvent(ev);
    const ep = eventToPlace(ev);
    const sel = view().sel.includes(ep.primary ?? "walks-parks")
      ? view().sel
      : [...view().sel, ep.primary ?? "walks-parks"];
    commit(
      {
        ...currentView(),
        at: [ev.lon, ev.lat],
        zoom: 14.5,
        sel,
        place: ep.id,
        to: null,
      },
      false,
    );
  };

  const handleRouteEvent = (ev: DogEvent) => {
    setEventsOpen(false);
    setPinnedEvent(ev);
    startDirectionsTo(eventToPlace(ev));
  };

  const handlePinpointPlace = (p: PlaceRecord) => {
    setEventsOpen(false);
    setSelectedStation(null);
    commit(
      {
        ...currentView(),
        at: [p.lon, p.lat],
        zoom: 15,
        place: p.id,
        to: null,
      },
      false,
    );
  };

  const handleRoutePlace = (p: PlaceRecord) => {
    setEventsOpen(false);
    startDirectionsTo(p);
  };

  const onViewport = (b: Bbox, cam: Camera) => {
    if (!alive) return;
    setBbox(b);
    live = { centre: cam.centre, zoom: cam.zoom, bearing: cam.bearing };
    commitCamera();
  };

  const onSelect = (id: string | null) => {
    if (directionsActive()) return;
    if (id) setSelectedStation(null);
    commit({ ...currentView(), place: id }, false);
  };

  const vetRegistry = createVetRegistry(() => !!myVet());
  const vetProvider = createMemo(() => providerById(vetRegistry.registry(), myVet()));

  const chooseVet = (id: string | null) => {
    setMyVet(id);
    if (id && !view().sel.includes("vet")) {
      commit({ ...currentView(), sel: toggleSelection(view().sel, "vet", KNOWN_IDS), place: null }, false);
    }
  };

  const onToggle = (id: string) => {
    const sel = toggleSelection(view().sel, id, KNOWN_IDS);
    commit({ ...currentView(), sel, place: null }, false);
  };

  const onTogglePolicy = (p: Exclude<PolicyFilter, null>) => {
    commit({ ...currentView(), policy: view().policy === p ? null : p, place: null }, false);
  };

  const onSearch = (q: string) => {
    commit({ ...currentView(), q, place: null }, false);
  };

  const onJump = (lon: number, lat: number, zoom: number) => {
    commit({ ...currentView(), at: [lon, lat], zoom, place: null, near: null, radius: null }, false);
  };

  createEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ lon: number; lat: number; zoom: number }>).detail;
      if (detail) onJump(detail.lon, detail.lat, detail.zoom);
    };
    window.addEventListener("pampered:jump", handler);
    onCleanup(() => window.removeEventListener("pampered:jump", handler));
  });

  const locateOnce = (onLocated?: (coords: LonLat) => void) => {
    if (!("geolocation" in navigator)) {
      const msg = "This browser does not offer location.";
      setLocateError(msg);
      if (directionsActive()) setRouteError(`${msg} Choose "Pick on map" or search a station to set your start.`);
      return;
    }
    setLocating(true);
    setLocateError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const coords: LonLat = [pos.coords.longitude, pos.coords.latitude];
        setUserLoc({
          coords,
          accuracyM: pos.coords.accuracy || 15,
          heading: pos.coords.heading,
        });
        if (onLocated) onLocated(coords);
      },
      (err) => {
        setLocating(false);
        const msg =
          err.code === err.PERMISSION_DENIED
            ? "Location is blocked. Allow it in the browser, or pick a start on the map."
            : "Could not find your location. Pick a start on the map or try again.";
        setLocateError(msg);
        if (directionsActive() && !originCoords()) setRouteError(msg);
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  };

  const onNearMe = () => {
    locateOnce(([lon, lat]) => {
      commit(
        {
          ...currentView(),
          at: [lon, lat],
          zoom: 13,
          near: [lon, lat],
          radius: 10_000,
          order: "near",
          place: null,
        },
        false,
      );
    });
  };

  const clearNear = () => {
    setLocateError(null);
    commit({ ...currentView(), near: null, radius: null }, false);
  };

  const onToggleOpen = () => {
    commit({ ...currentView(), openNow: !view().openNow, place: null }, false);
  };

  const onOrder = (order: "near" | "name") => {
    commit({ ...currentView(), order, place: null }, false);
  };

  // ---- Directions & Live Navigation logic ----
  const startDirectionsTo = (place: PlaceRecord) => {
    setSelectedStation(null);
    setDrawerOpen(false);
    setNavigating(false);
    setPickPointMode(false);
    setRouteError(null);
    if (!view().from && !userLoc()) {
      setOriginLabel("My location");
      locateOnce();
    }
    commit(
      {
        ...currentView(),
        to: place.id,
        place: null,
        mode: view().mode || "walk",
      },
      false,
    );
  };

  const closeDirections = () => {
    setNavigating(false);
    setPickPointMode(false);
    setRoutes([]);
    setRouteError(null);
    setRouteAttribution(null);
    setRecalculating(false);
    commit({ ...currentView(), to: null, from: null }, false);
  };

  // Auto-locate when entering via deep link `/?to=...` with no `from`
  createEffect(() => {
    if (hydrated() && directionsActive() && !originCoords() && !locating() && !routeError()) {
      locateOnce();
    }
  });

  // Fetch route from stateless `/route` Worker proxy whenever origin, target, mode, or retry changes
  let routeAbort: AbortController | null = null;
  createEffect(() => {
    const dest = directionsTarget();
    const origin = originCoords();
    const mode = view().mode;
    const _seq = routeReqSeq();
    if (!hydrated() || !dest || !origin) return;

    routeAbort?.abort();
    const ac = new AbortController();
    routeAbort = ac;

    setRouteLoading(true);
    setRouteError(null);

    const url =
      `/route?from=${origin[0].toFixed(5)},${origin[1].toFixed(5)}` +
      `&to=${dest.lon.toFixed(5)},${dest.lat.toFixed(5)}&mode=${mode}`;

    void fetch(url, { signal: ac.signal })
      .then(async (res) => {
        const body = (await res.json()) as RouteResponse;
        if (ac.signal.aborted) return;
        if (!res.ok || !body.ok) {
          const msg = !body.ok ? body.error : `Routing failed (${res.status})`;
          setRouteError(msg);
          setRoutes([straightLineFallback(origin, [dest.lon, dest.lat], mode)]);
          setActiveRouteIndex(0);
          setRouteAttribution("Direct line fallback");
          return;
        }
        setRoutes(body.routes);
        setActiveRouteIndex(0);
        setRouteAttribution(body.attribution);
      })
      .catch((err) => {
        if (ac.signal.aborted) return;
        setRouteError(
          err instanceof Error
            ? `Could not reach routing server (${err.message}). Showing direct line.`
            : "Could not reach routing server. Showing direct line.",
        );
        setRoutes([straightLineFallback(origin, [dest.lon, dest.lat], mode)]);
        setActiveRouteIndex(0);
        setRouteAttribution("Direct line fallback");
      })
      .finally(() => {
        if (!ac.signal.aborted) {
          setRouteLoading(false);
          setRecalculating(false);
        }
      });

    onCleanup(() => ac.abort());
  });

  const activeRoute = createMemo(() => routes()[activeRouteIndex()] ?? routes()[0] ?? null);

  const pitStops = createMemo(() => {
    const route = activeRoute();
    if (!route || view().mode === "drive") return [];
    return findPitStopsAlongRoute(route.geometry, records() ?? [], 150);
  });

  const hasPitStopLayers = createMemo(
    () => view().sel.includes("water-bowls") && view().sel.includes("dog-bins"),
  );

  const loadPitStopLayers = () => {
    const next = [...new Set([...view().sel, "water-bowls", "dog-bins"])];
    commit({ ...currentView(), sel: next }, false);
  };

  const routeMapState = createMemo<RouteMapState | null>(() => {
    const dest = directionsTarget();
    const origin = originCoords();
    const list = routes();
    if (!dest || !origin || !list.length) return null;
    return {
      routes: list,
      activeIndex: activeRouteIndex(),
      mode: view().mode,
      origin,
      destination: [dest.lon, dest.lat],
      pitStops: pitStops().map((ps) => ({
        id: ps.place.id,
        lat: ps.place.lat,
        lon: ps.place.lon,
        name: ps.place.name,
      })),
    };
  });

  const routeFitKey = createMemo(() => {
    const dest = directionsTarget();
    const origin = originCoords();
    const r = activeRoute();
    if (!dest || !origin || !r) return null;
    return `${dest.id}:${origin[0].toFixed(4)},${origin[1].toFixed(4)}:${view().mode}:${activeRouteIndex()}`;
  });

  // Watch live GPS during active navigation + auto-recalculate if off-route
  let lastRecalcAt = 0;
  createEffect(() => {
    if (!navigating() || typeof navigator === "undefined" || !("geolocation" in navigator)) return;
    setFollowUser(true);
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const coords: LonLat = [pos.coords.longitude, pos.coords.latitude];
        setUserLoc({
          coords,
          accuracyM: pos.coords.accuracy || 12,
          heading: pos.coords.heading,
        });
        const r = activeRoute();
        if (r && !r.straightLine) {
          const prog = projectOntoRoute(coords, r.geometry);
          if (isOffRoute(prog.distanceFromRouteM, view().mode)) {
            const now = Date.now();
            if (now - lastRecalcAt > 10_000) {
              lastRecalcAt = now;
              setRecalculating(true);
              commit({ ...currentView(), from: null }, true);
              setRouteReqSeq((n) => n + 1);
            }
          }
        }
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 10_000 },
    );
    onCleanup(() => navigator.geolocation.clearWatch(watchId));
  });

  const activeFilterCount = createMemo(() => {
    const v = view();
    return (
      (v.openNow ? 1 : 0) +
      (v.policy ? 1 : 0) +
      (v.order === "near" ? 1 : 0) +
      (myVet() ? 1 : 0)
    );
  });

  const resetFilters = () => {
    setLocateError(null);
    setMyVet(null);
    commit(
      { ...currentView(), openNow: false, policy: null, near: null, radius: null, src: [], order: "name", place: null },
      false,
    );
  };

  onMount(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
      if (e.key === "/" && !typing) {
        e.preventDefault();
        document.getElementById("site-search")?.focus();
      }
      if (e.key === "Escape" && document.activeElement instanceof HTMLElement) {
        if (typing) document.activeElement.blur();
        else if (pickPointMode()) setPickPointMode(false);
        else if (selectedId() && !drawerOpen()) onSelect(null);
        else if (selectedStation() && !drawerOpen()) setSelectedStation(null);
      }
    };
    window.addEventListener("keydown", onKey);
    onCleanup(() => window.removeEventListener("keydown", onKey));
  });

  const title = createMemo(() => {
    const v = view();
    if (v.q) return `“${v.q}”`;
    if (v.near) return "Near you";
    return "Dog-friendly places";
  });

  const countText = createMemo(() => {
    if (!hydrated() || records.loading) return "Loading the directory…";
    if (loadFailed()) return "Could not load the directory";
    const total = result().total;
    const extra = result().truncated ? "+" : "";
    return `${total.toLocaleString("en-GB")}${extra} ${total === 1 ? "place" : "places"} in view`;
  });

  return (
    <main
      class="finder"
      classList={{
        "finder--card-open": (!!selectedPlace() || !!selectedStation()) && !directionsActive(),
        "finder--directions": directionsActive() && !navigating(),
        "finder--navigating": navigating(),
      }}
    >
      <div class="finder-body">
        <div class="finder-map">
          <Show
            when={!mapFailed()}
            fallback={
              <SvgFallback
                places={mapPlaces()}
                selectedId={selectedId()}
                onSelect={onSelect}
              />
            }
          >
            <MapView
              camera={camera()}
              places={mapPlaces()}
              activeSelections={activeSelections()}
              selectedId={selectedId()}
              styles={STYLES}
              route={routeMapState()}
              routeFitKey={routeFitKey()}
              userLocation={userLoc()}
              followUser={navigating() && followUser()}
              pickPointMode={pickPointMode()}
              onViewport={onViewport}
              onSelect={onSelect}
              onSelectStation={(st) => {
                if (directionsActive()) return;
                if (st) {
                  if (selectedId()) commit({ ...currentView(), place: null }, false);
                  setSelectedStation(st);
                } else {
                  setSelectedStation(null);
                }
              }}
              onPickPoint={(coords) => {
                setPickPointMode(false);
                setOriginLabel("Pinned start");
                commit({ ...currentView(), from: coords }, false);
              }}
              onSelectAltRoute={(idx) => setActiveRouteIndex(idx)}
              onUserDrag={() => {
                if (navigating()) setFollowUser(false);
              }}
              onFailed={setMapFailed}
              onTubeLoaded={setTubeData}
            />
          </Show>
        </div>

        <Show when={!directionsActive()}>
          <div class="finder-overlay">
            <SearchBar value={view().q} onSearch={onSearch} />
            <SelectionChips chips={chips()} onToggle={onToggle} />
            <div class="row finder-tools" role="group" aria-label="Quick filters">
              <button
                type="button"
                class="btn quick-pill events-today-pill"
                aria-haspopup="dialog"
                aria-expanded={eventsOpen()}
                onClick={() => setEventsOpen(true)}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
                  <rect x="3" y="4.5" width="18" height="16.5" rx="2.5" />
                  <line x1="16" y1="2.5" x2="16" y2="6.5" />
                  <line x1="8" y1="2.5" x2="8" y2="6.5" />
                  <line x1="3" y1="10" x2="21" y2="10" />
                </svg>
                Events today
              </button>
              <button
                type="button"
                class="btn quick-pill"
                aria-pressed={view().openNow}
                onClick={onToggleOpen}
              >
                <span class="filter-dot" classList={{ "filter-dot-good": view().openNow }} aria-hidden="true" />
                Open now
              </button>
              <button
                type="button"
                class="btn quick-pill"
                aria-pressed={view().policy === "inside"}
                onClick={() => onTogglePolicy("inside")}
              >
                Dogs inside
              </button>
              <button
                type="button"
                class="btn quick-pill"
                aria-pressed={view().policy === "off_leash"}
                onClick={() => onTogglePolicy("off_leash")}
              >
                Off-lead
              </button>
              <button
                type="button"
                class="btn quick-pill open-toggle desktop-only-filter"
                aria-pressed={activeFilterCount() > 0}
                onClick={() => setFilterOpen(true)}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                  <line x1="4" y1="6" x2="20" y2="6" />
                  <line x1="7" y1="12" x2="17" y2="12" />
                  <line x1="10" y1="18" x2="14" y2="18" />
                </svg>
                <span>Filters</span>
                <Show when={activeFilterCount() > 0}>
                  <span class="pill pill-good">{activeFilterCount()}</span>
                </Show>
              </button>
            </div>
          </div>
        </Show>

        <Show when={locateError() && !directionsActive()}>
          {(msg) => (
            <p class="tiny finder-error" role="alert">
              {msg()}
            </p>
          )}
        </Show>

        <Show when={!directionsActive() && selectedPlace()}>
          {(place) => (
            <MiniCard
              place={place()}
              detailHref={detailHref()}
              onClose={() => onSelect(null)}
              onDirections={startDirectionsTo}
              onReport={() => setReportPlace(place())}
            />
          )}
        </Show>

        <Show when={!directionsActive() && !selectedPlace() ? selectedStation() : null}>
          {(st) => (
            <StationCard
              station={st()}
              lines={tubeData()?.lines ?? []}
              nearbyCount={stationNearbyCount()}
              onClose={() => setSelectedStation(null)}
              onExplore={(station) => {
                setSelectedStation(null);
                setDrawerOpen(true);
                commit(
                  {
                    ...currentView(),
                    at: [station.lon, station.lat],
                    zoom: 15.5,
                    place: null,
                    near: null,
                    radius: null,
                  },
                  false,
                );
              }}
            />
          )}
        </Show>

        <Show when={directionsActive() && !navigating() ? directionsTarget() : null}>
          {(dest) => (
            <DirectionsPanel
              destination={dest()}
              originLabel={originLabel()}
              originCoords={originCoords()}
              mode={view().mode}
              routes={routes()}
              activeRouteIndex={activeRouteIndex()}
              loading={routeLoading()}
              error={routeError()}
              attribution={routeAttribution()}
              pickPointMode={pickPointMode()}
              pitStops={pitStops()}
              hasPitStopLayers={hasPitStopLayers()}
              places={records() ?? []}
              tube={tubeData()}
              onClose={closeDirections}
              onChangeMode={(m: TravelMode) => commit({ ...currentView(), mode: m }, false)}
              onUseMyLocation={() => {
                setPickPointMode(false);
                setOriginLabel("My location");
                commit({ ...currentView(), from: null }, false);
                locateOnce();
              }}
              onPickOnMap={() => setPickPointMode(!pickPointMode())}
              onSetOrigin={(coords, label) => {
                setPickPointMode(false);
                setOriginLabel(label);
                commit({ ...currentView(), from: coords }, false);
              }}
              onSelectRoute={(idx) => setActiveRouteIndex(idx)}
              onSelectStep={(step: RouteStep) => {
                setFollowUser(false);
                commit(
                  { ...currentView(), at: step.location, zoom: 16.5 },
                  true,
                );
              }}
              onStartNav={() => {
                setPickPointMode(false);
                setNavigating(true);
                setFollowUser(true);
              }}
              onRetry={() => setRouteReqSeq((n) => n + 1)}
              onLoadPitStops={loadPitStopLayers}
            />
          )}
        </Show>

        <Show when={directionsActive() && navigating() && activeRoute() ? directionsTarget() : null}>
          {(dest) => (
            <NavigationHud
              route={activeRoute()!}
              destinationName={dest().name ?? "Destination"}
              userPos={userLoc()?.coords ?? originCoords() ?? [dest().lon, dest().lat]}
              followUser={followUser()}
              recalculating={recalculating()}
              onRecentre={() => setFollowUser(true)}
              onEnd={() => setNavigating(false)}
            />
          )}
        </Show>

        <Show when={reportPlace()}>
          {(pl) => (
            <ReportSheet
              place={pl()}
              onClose={() => setReportPlace(null)}
            />
          )}
        </Show>
      </div>

      <SideDrawer
        title={title()}
        count={countText()}
        tabCount={result().total}
        open={drawerOpen()}
        onOpenChange={setDrawerOpen}
        filterCount={activeFilterCount()}
        onOpenFilters={() => setFilterOpen(true)}
        onSuggestPlace={openSuggestPlace}
        vetPicker={
          <VetPicker
            registry={vetRegistry.registry()}
            loading={vetRegistry.registry.loading}
            failed={!!vetRegistry.registry.error}
            selected={myVet()}
            onChoose={chooseVet}
            onOpen={vetRegistry.open}
          />
        }
        closeWhen={!!selectedPlace() || directionsActive()}
      >
        <Show
          when={!loadFailed()}
          fallback={
            <div class="empty-list" role="alert">
              <p>
                <strong>The directory could not be loaded.</strong>
              </p>
              <p class="muted tiny">
                This is a problem on our side, not yours. The map below still works, and the
                listing is on{" "}
                <a href="https://www.openstreetmap.org/copyright" rel="noopener noreferrer" target="_blank">
                  OpenStreetMap
                </a>
                .
              </p>
              <button type="button" class="btn" onClick={() => refetch()}>
                Try again
              </button>
            </div>
          }
        >
          <Show when={hydrated() && vetProvider()}>
            {(p) => (
              <SponsorCard
                provider={p()}
                policy={vetRegistry.registry()?.policy}
                onClear={() => setMyVet(null)}
                placeWebsite={places().find((x) => x.vetProvider === p().id)?.website ?? null}
              />
            )}
          </Show>
          <Show
            when={places().length > 0 || !hydrated() || records.loading}
            fallback={
              <EmptyList
                q={view().q}
                selectionCount={view().sel.length}
                openNow={view().openNow}
                onSuggestPlace={openSuggestPlace}
              />
            }
          >
            <ul id="results" class="result-list" aria-label={title()}>
              <For each={places()}>
                {(p) => (
                  <PlaceCard
                    place={p}
                    selected={p.id === selectedId()}
                    href={`/p/${encodeURIComponent(p.id)}${location.search}`}
                    onSelect={onSelect}
                    onDirections={startDirectionsTo}
                  />
                )}
              </For>
            </ul>
          </Show>
        </Show>
      </SideDrawer>
      <FilterSheet
        open={filterOpen()}
        totalCount={result().total}
        openNow={view().openNow}
        policy={view().policy}
        order={view().order}
        hasVet={!!myVet()}
        vetPicker={
          <VetPicker
            registry={vetRegistry.registry()}
            loading={vetRegistry.registry.loading}
            failed={!!vetRegistry.registry.error}
            selected={myVet()}
            onChoose={chooseVet}
            onOpen={vetRegistry.open}
          />
        }
        onClose={() => setFilterOpen(false)}
        onToggleOpen={onToggleOpen}
        onTogglePolicy={onTogglePolicy}
        onOrder={onOrder}
        onResetAll={resetFilters}
      />
      <EventsTodaySheet
        open={eventsOpen()}
        centre={currentView().at ?? FALLBACK_CENTRE}
        records={records() ?? []}
        onClose={() => setEventsOpen(false)}
        onPinpointEvent={handlePinpointEvent}
        onRouteEvent={handleRouteEvent}
        onPinpointPlace={handlePinpointPlace}
        onRoutePlace={handleRoutePlace}
      />
      <SearchOverlay
        open={searchOpen()}
        query={view().q}
        chips={chips()}
        places={records() ?? []}
        near={!!view().near}
        locating={locating()}
        onClose={() => setSearchOpen(false)}
        onToggle={(id) => onToggle(id)}
        onSearch={(q) => onSearch(q)}
        onSelectPlace={(id) => onSelect(id)}
        onNear={() => (view().near ? clearNear() : onNearMe())}
        onSuggestPlace={openSuggestPlace}
      />
    </main>
  );
}
