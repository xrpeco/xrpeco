import { fbs } from 'fbtee';
import { useState } from 'react';
import { fetch as fetchRoute } from 'void/client';
import { MUNICIPALITY_NAMES } from '../identity/residence.ts';
import useTask from '../lib/useTask.ts';
import { Button } from '../ui/Button.tsx';
import ErrorText from '../ui/ErrorText.tsx';
import Input from '../ui/Input.tsx';
import { explainedResidence } from '../ui/ResidencePanel.tsx';

const EMPTY = { address: '', birth: '', issuedOn: '', municipality: '13107', name: '', since: '' };

/**
 * The counter path for a resident without a My Number card: staff check a 住民票の写し against photo ID and issue
 * residence to the wallet address the resident shows. The resident then accepts it on /wallet.
 */
export default function CounterResidence() {
  const { error, pending, run } = useTask();
  const [form, setForm] = useState(EMPTY);
  const [issued, setIssued] = useState<string | null>(null);

  const field = (key: keyof typeof EMPTY) => ({
    onChange: (event: { target: { value: string } }) =>
      setForm((current) => ({ ...current, [key]: event.target.value })),
    value: form[key],
  });

  const submit = () =>
    run(async () => {
      setIssued(null);
      await explainedResidence(() => fetchRoute('/api/authority', { body: form, method: 'PUT' }));
      setIssued(form.address);
      setForm(EMPTY);
    });

  return (
    <details className="collapse-arrow collapse border border-base-300 bg-base-100 shadow-sm">
      <summary className="collapse-title">
        <h2 className="font-display text-base font-semibold">
          <fbt desc="Counter residence: heading">Counter: residence from a 住民票 (staff)</fbt>
        </h2>
      </summary>
      <div className="collapse-content flex flex-col gap-4">
        <p className="text-sm text-base-content/75">
          <fbt desc="Counter residence: what staff check before issuing">
            For a resident without a My Number card. Check that the residence certificate was issued
            within three months and matches their photo ID, then type its details. Nothing but the
            ward, the kind of check and the move-in date goes on the ledger.
          </fbt>
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          <Input
            aria-label={fbs('Resident’s wallet address', 'Counter residence: address input')}
            placeholder={fbs('Wallet address (r…)', 'Counter residence: address placeholder')}
            {...field('address')}
          />
          <Input
            aria-label={fbs('Name (kana)', 'Counter residence: name input')}
            placeholder={fbs('Name (kana)', 'Counter residence: name placeholder')}
            {...field('name')}
          />
          <label className="flex flex-col gap-1 text-xs">
            <fbt desc="Counter residence: birth date label">Birth date</fbt>
            <Input type="date" {...field('birth')} />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <fbt desc="Counter residence: municipality label">Municipality</fbt>
            <select className="select w-full" {...field('municipality')}>
              {[...MUNICIPALITY_NAMES].map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <fbt desc="Counter residence: move-in date label (住所を定めた日)">
              Living at this address since
            </fbt>
            <Input type="date" {...field('since')} />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <fbt desc="Counter residence: certificate issue date label">Certificate issued on</fbt>
            <Input type="date" {...field('issuedOn')} />
          </label>
        </div>
        <Button
          disabled={pending || Object.values(form).some((value) => value === '')}
          onClick={submit}
          variant="outline"
        >
          <fbt desc="Counter residence: issue button">Issue residence to this wallet</fbt>
        </Button>
        {issued ? (
          <p className="text-sm text-success">
            <fbt desc="Counter residence: success, the resident accepts it on their wallet page">
              Issued. Ask the resident to open their wallet and accept it.
            </fbt>
          </p>
        ) : null}
        <ErrorText error={error} />
      </div>
    </details>
  );
}
