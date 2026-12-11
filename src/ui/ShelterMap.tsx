import { fbs } from 'fbtee';
import type { LayerGroup, Map as LeafletMap } from 'leaflet';
// Imported with the component, not on demand: Vite's manifest does not list a dynamically imported stylesheet, so the
// precache plan (src/lib/precachePlan.ts) could not find it and the offline map would load without its styles.
import 'leaflet/dist/leaflet.css';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { intensityLabel, type Quake } from '../disaster/disaster.ts';
import { distanceKm, type LatLng, type Shelter } from '../geo/geo.ts';

type Leaflet = typeof import('leaflet');

type Loaded = { L: Leaflet; layer: LayerGroup; map: LeafletMap };

type CampaignPin = LatLng & { campaigns: Array<{ id: string; title: string }> };

// Below this zoom, shelters in one screen cell merge into a count; at street level every one shows.
const CLUSTER_UNTIL_ZOOM = 15;
const CLUSTER_CELL_PX = 56;

export const directionsUrl = ({ lat, lng }: LatLng) =>
  `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;

const themeColor = (name: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(`--color-${name}`).trim();

const element = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]>,
) => Object.assign(document.createElement(tag), props);

// Built from DOM nodes, not an HTML string: names and addresses come from outside data sources.
const popup = (shelter: Shelter, origin: LatLng) => {
  const root = document.createElement('div');
  root.replaceChildren(
    element('strong', { textContent: shelter.n }),
    element('div', { textContent: shelter.a }),
    element('div', { textContent: `${distanceKm(origin, shelter).toFixed(1)} km` }),
    element('a', {
      href: directionsUrl(shelter),
      rel: 'noopener noreferrer',
      target: '_blank',
      textContent: fbs('Directions', 'Disaster map: link to route directions to a shelter'),
    }),
  );

  return root;
};

const campaignPopup = ({ campaigns }: CampaignPin) => {
  const root = document.createElement('ul');
  root.replaceChildren(
    ...campaigns.map(({ id, title }) => {
      const item = document.createElement('li');
      item.replaceChildren(element('a', { href: `/c/${id}`, textContent: title }));

      return item;
    }),
  );

  return root;
};

const quakeText = (quake: Quake) =>
  [
    quake.hypocenter ?? '',
    `${fbs('Intensity', 'Disaster map: seismic intensity before the value')} ${intensityLabel(quake.maxScale)}`,
    quake.magnitude === null ? '' : `M${quake.magnitude.toFixed(1)}`,
    quake.time,
  ]
    .filter(Boolean)
    .join(' · ');

// Leaflet touches `window` on import, so it loads only in the browser, and only on pages with a map. Outside the
// component: the React Compiler cannot compile a component that holds an `import()`.
const loadLeaflet = () => import('leaflet').then(({ default: L }) => L);
export default function ShelterMap({
  campaigns = [],
  center,
  me,
  onMove,
  quakes = [],
  shelters,
}: {
  campaigns?: ReadonlyArray<CampaignPin>;
  center: LatLng;
  me?: LatLng | null;
  onMove: (center: LatLng) => void;
  quakes?: ReadonlyArray<Quake>;
  shelters: ReadonlyArray<Shelter>;
}) {
  const root = useRef<HTMLDivElement>(null);
  const initialCenter = useRef(center);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState(0);

  useEffect(() => {
    let map: LeafletMap | null = null;
    let disposed = false;

    loadLeaflet().then(
      (L) => {
        if (disposed || !root.current) {
          return;
        }

        const { lat, lng } = initialCenter.current;
        // Canvas markers are 12 px wide; the tolerance makes them a finger-sized tap target on phones.
        map = L.map(root.current, {
          renderer: L.canvas({ tolerance: 12 }),
          zoomControl: false,
        }).setView([lat, lng], 14);
        // Leaflet's own control titles its buttons in English.
        L.control
          .zoom({
            zoomInTitle: fbs('Zoom in', 'Disaster map: zoom in button'),
            zoomOutTitle: fbs('Zoom out', 'Disaster map: zoom out button'),
          })
          .addTo(map);
        // `crossOrigin`: GSI sends CORS headers, so tiles cache as real 200 responses for offline use
        // instead of opaque ones the browser pads to megabytes each.
        L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png', {
          attribution: `${fbs('Source:', 'Disaster map: attribution label before the map tile provider')} <a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener noreferrer">${fbs('GSI Tiles (Geospatial Information Authority of Japan)', 'Disaster map: name of the map tile provider in the attribution')}</a>`,
          crossOrigin: true,
          maxZoom: 18,
          minZoom: 5,
        }).addTo(map);
        setLoaded({ L, layer: L.layerGroup().addTo(map), map });
      },
      () => {
        if (!disposed) {
          setFailed(true);
        }
      },
    );

    return () => {
      disposed = true;
      map?.remove();
    };
  }, []);

  useEffect(() => {
    loaded?.map.setView([center.lat, center.lng]);
  }, [loaded, center.lat, center.lng]);

  // The latest `onMove` without re-attaching the listener each render.
  const moved = useEffectEvent(onMove);

  useEffect(() => {
    if (!loaded) {
      return;
    }

    const handler = () => {
      const { lat, lng } = loaded.map.getCenter();
      setView((count) => count + 1);
      moved({ lat, lng });
    };

    loaded.map.on('moveend', handler);

    return () => {
      loaded.map.off('moveend', handler);
    };
  }, [loaded]);

  // The click listeners sit on markers in `layer`; the cleanup's clearLayers drops them with the markers.
  // react-doctor-disable-next-line react-doctor/effect-needs-cleanup
  useEffect(() => {
    if (!loaded) {
      return;
    }

    const { L, layer, map } = loaded;
    const zoom = map.getZoom();
    const bounds = map.getBounds().pad(0.2);
    const origin = me ?? center;

    for (const quake of quakes) {
      if (quake.lat === null || quake.lng === null) {
        continue;
      }

      const color = themeColor(
        quake.maxScale >= 55 ? 'error' : quake.maxScale >= 45 ? 'warning' : 'info',
      );

      L.circleMarker([quake.lat, quake.lng], {
        color,
        fillOpacity: 0.25,
        radius: 6 + 2 * (quake.magnitude ?? 1),
        weight: 2,
      })
        .bindPopup(() => element('div', { textContent: quakeText(quake) }))
        .addTo(layer);
    }

    const shelterColor = themeColor('primary');
    const visible = shelters.filter(({ lat, lng }) => bounds.contains([lat, lng]));
    // Not `Map.groupBy`: it is missing before iOS 17.4, and old phones matter most in a disaster.
    const cells = new Map<string, Array<Shelter>>();

    for (const [index, shelter] of visible.entries()) {
      const { x, y } = map.project([shelter.lat, shelter.lng], zoom);

      const key =
        zoom >= CLUSTER_UNTIL_ZOOM
          ? String(index)
          : `${Math.floor(x / CLUSTER_CELL_PX)}:${Math.floor(y / CLUSTER_CELL_PX)}`;

      const cell = cells.get(key) ?? [];
      cell.push(shelter);
      cells.set(key, cell);
    }

    // One shelter in a cell stays a plain marker, never a "1" bubble.
    for (const cell of cells.values()) {
      const [first] = cell;

      if (cell.length === 1 && first) {
        L.circleMarker([first.lat, first.lng], {
          color: shelterColor,
          fillOpacity: 0.6,
          radius: 6,
        })
          .bindPopup(() => popup(first, origin))
          .addTo(layer);
        continue;
      }

      const lat = cell.reduce((sum, shelter) => sum + shelter.lat, 0) / cell.length;
      const lng = cell.reduce((sum, shelter) => sum + shelter.lng, 0) / cell.length;

      L.marker([lat, lng], {
        icon: L.divIcon({
          className: '',
          html: `<span class="badge shadow">${cell.length}</span>`,
          iconSize: [40, 24],
        }),
        keyboard: false,
        title: fbs('Shelters here: zoom in', 'Disaster map: a bubble counting several shelters'),
      })
        .on('click', () => map.setView([lat, lng], Math.min(zoom + 2, CLUSTER_UNTIL_ZOOM)))
        .addTo(layer);
    }

    const campaignColor = themeColor('accent');

    for (const pin of campaigns) {
      L.circleMarker([pin.lat, pin.lng], {
        color: campaignColor,
        fillColor: campaignColor,
        fillOpacity: 0.8,
        radius: 10,
      })
        .bindPopup(() => campaignPopup(pin))
        .addTo(layer);
    }

    if (me) {
      const meColor = themeColor('secondary');
      L.circleMarker([me.lat, me.lng], {
        color: meColor,
        fillColor: meColor,
        fillOpacity: 1,
        radius: 8,
      })
        .bindTooltip(fbs('You are here', 'Disaster map: marker for the user location'))
        .addTo(layer);
    }

    // The markers, and the listeners on them, belong to this run.
    return () => {
      layer.clearLayers();
    };
  }, [loaded, shelters, me, center, campaigns, quakes, view]);

  if (failed) {
    return (
      <p className="alert alert-warning" role="alert">
        <fbt desc="Disaster map: the map library could not be loaded">
          The map could not load. Check your connection and reload the page.
        </fbt>
      </p>
    );
  }

  return (
    <div
      aria-label={fbs('Map of shelters', 'Disaster map: map region label')}
      className="z-0 h-[60vh] w-full rounded-box"
      ref={root}
      role="region"
    />
  );
}
