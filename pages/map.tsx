import { fbs } from 'fbtee';
import { parseAsFloat, parseAsNumberLiteral, useQueryState, useQueryStates } from 'nuqs';
import { useEffect, useRef, useState } from 'react';
import * as v from 'valibot';
import type { Quake } from '../src/disaster/disaster.ts';
import { readQuakes } from '../src/disaster/disasterFeed.ts';
import { campaignPins } from '../src/geo/campaignPins.ts';
import {
  HAZARDS,
  nearest,
  PREFECTURE_CENTERS,
  tilesAround,
  type LatLng,
  type Shelter,
} from '../src/geo/geo.ts';
import { SHELTER_CACHE, shelterTileUrl } from '../src/geo/offlineShelters.ts';
import { inJapanRange } from '../src/geo/place.ts';
import { shelterList } from '../src/geo/shelterTile.ts';
import HazardPicker from '../src/geo/ui/HazardPicker.tsx';
import NearestShelters from '../src/geo/ui/NearestShelters.tsx';
import type { Prefecture } from '../src/lib/prefectures.ts';
import useLocation, { blockedText } from '../src/lib/useLocation.ts';
import usePrefecture from '../src/lib/usePrefecture.ts';
import ErrorText from '../src/ui/ErrorText.tsx';
import PrefectureSelect, { PlaceName } from '../src/ui/PrefectureSelect.tsx';
import Section from '../src/ui/Section.tsx';
import ShelterMap from '../src/ui/ShelterMap.tsx';
import type { Props } from './map.server.ts';

const TOKYO_STATION: LatLng = { lat: 35.681236, lng: 139.767125 };
const SEARCH_RADIUS_KM = 5;
const hazardParser = parseAsNumberLiteral(HAZARDS.map(({ id }) => id)).withDefault(4);

// Network first; a tile seen once stays in the browser cache so the map still finds shelters offline.
const fetchTile = async (path: string) => {
  const url = shelterTileUrl(path);

  const cache =
    typeof caches === 'undefined' ? null : await caches.open(SHELTER_CACHE).catch(() => null);

  const response = await fetch(url).catch(() => null);

  if (response?.ok) {
    void cache?.put(url, response.clone()).catch(() => {});

    return response;
  }

  const saved = await cache?.match(url).catch(() => undefined);

  if (!saved) {
    throw new Error(`HTTP ${response?.status ?? 'offline'}`);
  }

  return saved;
};

export default function MapPage({ campaigns }: Props) {
  const { prefecture: pref, save, settled } = usePrefecture();
  const geo = useLocation();
  const start = pref ? PREFECTURE_CENTERS[pref] : TOKYO_STATION;

  // `/map?hazard=5` from disaster mode opens the layer for the alert in force (tsunami, flood…).
  const [hazard, setHazard] = useQueryState('hazard', hazardParser);
  const [focus, setFocus] = useState(start);
  const [area, setArea] = useState(start);
  const [me, setMe] = useState<LatLng | null>(null);
  // Once a link or GPS has placed the map, a late prefecture (saved, guessed, reverse-geocoded) must not move it.
  const [pinned, setPinned] = useState(false);
  const [centredOn, setCentredOn] = useState(pref);
  const [shelters, setShelters] = useState<ReadonlyArray<Shelter>>([]);
  const [quakes, setQuakes] = useState<ReadonlyArray<Quake>>([]);
  const [error, setError] = useState<string | null>(null);
  const [incomplete, setIncomplete] = useState(false);
  const tileCache = useRef(new Map<string, ReadonlyArray<Shelter>>());

  const moveTo = (point: LatLng) => {
    setFocus(point);
    setArea(point);
  };

  // `/map?lat=&lng=` from a board post; anything outside Japan is ignored.
  const [{ lat, lng }] = useQueryStates({ lat: parseAsFloat, lng: parseAsFloat });
  const linked = lat !== null && lng !== null ? { lat, lng } : null;
  const link = linked && inJapanRange(linked) ? linked : null;
  const search = link ? `${link.lat},${link.lng}` : '';
  const [appliedSearch, setAppliedSearch] = useState('');

  if (search !== appliedSearch) {
    setAppliedSearch(search);

    if (link) {
      setPinned(true);
      moveTo(link);
    }
  }

  if (centredOn !== pref) {
    setCentredOn(pref);

    if (pref && !pinned && !link) {
      moveTo(PREFECTURE_CENTERS[pref]);
    }
  }

  const tilePaths = tilesAround(area.lat, area.lng, SEARCH_RADIUS_KM)
    .map(({ x, y }) => `${hazard}/${x}/${y}`)
    .join(' ');

  // Tiles are not fate records: this effect keeps a per-tile cache and drops an answer that arrives after the area
  // moved on (`cancelled`), which is what a query library would add here.
  // react-doctor-disable-next-line react-doctor/no-fetch-in-effect
  useEffect(() => {
    let cancelled = false;
    const cache = tileCache.current;

    // A tile not saved offline must not hide the ones that are: show what loaded and flag the rest.
    void Promise.allSettled(
      tilePaths.split(' ').map(async (path) => {
        const hit = cache.get(path);

        if (hit) {
          return hit;
        }

        const tile = v.parse(shelterList, await (await fetchTile(path)).json());
        cache.set(path, tile);

        return tile;
      }),
    ).then((results) => {
      if (cancelled) {
        return;
      }

      const failed = results.some(({ status }) => status === 'rejected');
      setIncomplete(failed);
      setShelters(results.flatMap((result) => (result.status === 'fulfilled' ? result.value : [])));
      setError(
        failed
          ? fbs('Could not load shelters. Check your connection.', 'Disaster map: load error')
          : null,
      );
    });

    return () => {
      cancelled = true;
    };
  }, [tilePaths]);

  useEffect(() => {
    let cancelled = false;

    void readQuakes().then(
      (next) => !cancelled && setQuakes(next),
      // The quake overlay is extra: shelters matter more than an error about it.
      () => {},
    );

    return () => {
      cancelled = true;
    };
  }, []);

  const choosePrefecture = (next: Prefecture | '') => {
    save(next);
    setCentredOn(next);

    if (next) {
      setPinned(false);
      moveTo(PREFECTURE_CENTERS[next]);
    }
  };

  const locate = () => {
    setError(null);
    void geo.locate().then(
      (here) => {
        setMe(here);
        setPinned(true);
        moveTo(here);
      },
      (error_: Error) => setError(error_.message),
    );
  };

  const pins = campaignPins(campaigns, pref);

  const closest = nearest(shelters, me ?? area, 10);

  return (
    <Section title={<fbt desc="Disaster map: page heading">Disaster map</fbt>}>
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-end gap-2">
          <fieldset className="fieldset">
            <legend className="fieldset-legend">
              <fbt desc="Disaster map: prefecture picker label">Prefecture</fbt>
            </legend>
            <PrefectureSelect
              className="select"
              empty={fbs('All of Japan', 'Disaster map: prefecture picker option for no filter')}
              label={fbs('Prefecture', 'Disaster map: prefecture picker accessible label')}
              onChange={choosePrefecture}
              value={pref}
            />
          </fieldset>
          {geo.blocked ? (
            <p className="text-sm text-warning">{blockedText()}</p>
          ) : (
            <button
              className="btn btn-primary"
              disabled={geo.pending}
              onClick={locate}
              type="button"
            >
              <fbt desc="Disaster map: button to center on the user location">Use my location</fbt>
            </button>
          )}
          {geo.place ? (
            <span className="badge badge-ghost">
              <fbt desc="Disaster map: the user's town from GPS, e.g. 'Near 熊本県球磨村'">
                Near{' '}
                <fbt:param name="place">
                  <PlaceName place={geo.place} />
                </fbt:param>
              </fbt>
            </span>
          ) : null}
        </div>
        <HazardPicker hazard={hazard} onChange={setHazard} />
        <p className="text-sm text-base-content/70">
          <fbt desc="Disaster map: privacy note">
            Your location stays on this device. Our server gets only map tile numbers and, to name
            your town, a point rounded to about 1 km.
          </fbt>
        </p>
        <ErrorText error={error} />
        <div className="grid gap-6 lg:grid-cols-3 lg:items-start">
          <div className="flex min-w-0 flex-col gap-3 lg:col-span-2">
            {/* Built once its place is known: built at a default and then moved, it cancelled its first tiles. */}
            {settled || link ? (
              <ShelterMap
                campaigns={pins}
                center={focus}
                me={me}
                onMove={setArea}
                quakes={quakes}
                shelters={shelters}
              />
            ) : (
              <div aria-hidden className="h-[60vh] w-full skeleton rounded-box" />
            )}
            <ul
              className="flex flex-wrap gap-2 text-xs"
              aria-label={fbs('Legend', 'Disaster map: legend label')}
            >
              <li className="badge gap-1.5 badge-outline">
                <span aria-hidden className="size-2 rounded-full bg-primary" />
                <fbt desc="Disaster map: legend entry for shelter markers">Shelter</fbt>
              </li>
              <li className="badge gap-1.5 badge-outline">
                <span aria-hidden className="size-2 rounded-full bg-accent" />
                <fbt desc="Disaster map: legend entry for fundraiser markers">
                  Fund in this prefecture
                </fbt>
              </li>
              <li className="badge gap-1.5 badge-outline">
                <span aria-hidden className="size-2 rounded-full bg-info" />
                <fbt desc="Disaster map: legend entry for recent earthquake epicentres">
                  Recent quake epicentre
                </fbt>
              </li>
            </ul>
          </div>
          <NearestShelters closest={closest} incomplete={incomplete} />
        </div>
      </div>
    </Section>
  );
}
