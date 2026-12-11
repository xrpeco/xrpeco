import { useLocaleContext } from 'fbtee';
import DeleteItem from '../../src/social/DeleteItem.tsx';
import AnpiBadge from '../../src/ui/AnpiStatus.tsx';
import Card from '../../src/ui/Card.tsx';
import Section from '../../src/ui/Section.tsx';
import { ANPI_STATUSES } from '../../src/xrpl/anpi.ts';
import type { Props } from './[address].server.ts';

export default function AnpiPersonPage({ address, report }: Props) {
  const { locale } = useLocaleContext();
  const status = ANPI_STATUSES.find((value) => value === report?.status);

  return (
    <Section title={<fbt desc="Safety person: heading">Safety check</fbt>}>
      <div className="flex w-full max-w-2xl flex-col gap-4">
        {report && status ? (
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <AnpiBadge status={status} />
              <time
                className="text-sm text-base-content/70"
                dateTime={new Date(report.at * 1000).toISOString()}
              >
                {new Date(report.at * 1000).toLocaleString(locale, { timeZone: 'Asia/Tokyo' })} JST
              </time>
            </div>
            {report.note ? <p className="text-lg wrap-break-word">{report.note}</p> : null}
            <p className="font-mono text-xs break-all text-base-content/70">{address}</p>
            <details className="collapse-arrow collapse border border-base-300 text-xs">
              <summary className="collapse-title text-sm">
                <fbt desc="Safety person: verification details">Verify it yourself</fbt>
              </summary>
              <dl className="collapse-content grid gap-1 font-mono break-all">
                <dt className="font-semibold">message</dt>
                <dd className="whitespace-pre-wrap">{report.message}</dd>
                <dt className="font-semibold">signature</dt>
                <dd>{report.signature}</dd>
                <dt className="font-semibold">publicKey</dt>
                <dd>{report.publicKey}</dd>
              </dl>
            </details>
            <DeleteItem
              id={address}
              kind="anpi"
              onDeleted={() => window.location.reload()}
              owner={address}
            />
          </Card>
        ) : (
          <Card>
            <p className="font-mono text-xs break-all text-base-content/70">{address}</p>
            <p className="text-sm text-base-content/70">
              <fbt desc="Safety person: no report">No report from this address yet.</fbt>
            </p>
          </Card>
        )}
      </div>
    </Section>
  );
}
