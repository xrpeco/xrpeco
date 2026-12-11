import type { Shelter } from '../../geo/geo.ts';
import Card from '../../ui/Card.tsx';
import { directionsUrl } from '../../ui/ShelterMap.tsx';

export default function NearestShelters({
  closest,
  incomplete,
}: {
  closest: ReadonlyArray<Shelter & { km: number }>;
  // Some tiles failed (offline and never saved): an empty list then means "unknown", not "none nearby".
  incomplete: boolean;
}) {
  return (
    <Card title={<fbt desc="Disaster map: nearest shelters heading">Nearest shelters</fbt>}>
      {incomplete ? (
        <p className="text-sm text-warning" role="status">
          {closest.length === 0 ? (
            <fbt desc="Disaster map: shelters could not be loaded, e.g. offline with no saved data">
              Could not load shelters for this area. Offline, only areas you opened before are
              saved.
            </fbt>
          ) : (
            <fbt desc="Disaster map: part of the area's shelters could not be loaded">
              Part of this area could not be loaded, so a nearer shelter may be missing.
            </fbt>
          )}
        </p>
      ) : null}
      {closest.length === 0 ? (
        incomplete ? null : (
          <p className="text-sm text-base-content/70">
            <fbt desc="Disaster map: no shelters nearby">No shelters found in this area.</fbt>
          </p>
        )
      ) : (
        <ul className="list -mx-4">
          {closest.map((shelter) => (
            <li
              className="list-row items-center"
              key={`${shelter.lat},${shelter.lng},${shelter.n}`}
            >
              <div className="list-col-grow min-w-0">
                <div className="font-medium">{shelter.n}</div>
                <div className="text-xs text-base-content/70">{shelter.a}</div>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <span className="text-xs tabular-nums">{shelter.km.toFixed(1)} km</span>
                <a
                  className="btn btn-outline btn-sm"
                  href={directionsUrl(shelter)}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  <fbt desc="Disaster map: link to route directions to a shelter">Directions</fbt>
                </a>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
