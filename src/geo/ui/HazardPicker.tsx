import { fbs } from 'fbtee';
import { HAZARDS, type Hazard } from '../../geo/geo.ts';

const hazardLabels: Record<Hazard['key'], () => string> = {
  earthquake: () => fbs('Earthquake', 'Disaster map: hazard type'),
  fire: () => fbs('Large fire', 'Disaster map: hazard type'),
  flood: () => fbs('Flood', 'Disaster map: hazard type'),
  inlandFlood: () => fbs('Inland flooding', 'Disaster map: hazard type'),
  landslide: () => fbs('Landslide', 'Disaster map: hazard type'),
  stormSurge: () => fbs('Storm surge', 'Disaster map: hazard type'),
  tsunami: () => fbs('Tsunami', 'Disaster map: hazard type'),
  volcano: () => fbs('Volcano', 'Disaster map: hazard type'),
};

export default function HazardPicker({
  hazard,
  onChange,
}: {
  hazard: Hazard['id'];
  onChange: (id: Hazard['id']) => void;
}) {
  return (
    <div
      className="join flex-wrap"
      role="radiogroup"
      aria-label={fbs('Hazard', 'Disaster map: hazard picker label')}
    >
      {HAZARDS.map(({ id, key }) => (
        <input
          aria-label={hazardLabels[key]()}
          checked={hazard === id}
          className="btn join-item btn-sm"
          key={id}
          name="hazard"
          onChange={() => onChange(id)}
          type="radio"
        />
      ))}
    </div>
  );
}
