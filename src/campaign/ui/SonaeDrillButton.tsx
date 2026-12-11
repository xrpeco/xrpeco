import { Button } from '../../ui/Button.tsx';

export default function SonaeDrillButton({
  onDrill,
  pending,
}: {
  onDrill: () => void;
  pending: boolean;
}) {
  return (
    <Button disabled={pending} onClick={onDrill} variant="outline">
      <fbt desc="Disaster fund: demo release button">Release as a demo (testnet only)</fbt>
    </Button>
  );
}
