import { fbs } from 'fbtee';
import { ShieldCheck, TriangleAlert } from 'lucide-react';
import published from '../public/audit/report.json.sha256?raw';
import cx from '../src/lib/cx.tsx';
import { SOURCE_NAME, SOURCE_URL } from '../src/lib/source.ts';
import { uptimePercent } from '../src/ops/status.ts';
import Section from '../src/ui/Section.tsx';
import type { Props } from './status.server.ts';

// tools/audit.ts writes it next to the report as `<sha256>  report.json`.
const publishedHash = published.split(/\s/)[0];

const Command = ({ children }: { children: string }) => (
  <pre className="overflow-x-auto rounded-box bg-base-200 p-3 text-sm">
    <code>{children}</code>
  </pre>
);

// A fixed +9 h offset rather than toLocaleString, so the server render and hydration agree on the text. JST like
// the rest of the site.
const jst = (at: number) =>
  `${new Date(at + 9 * 60 * 60 * 1000).toISOString().slice(0, 16).replace('T', ' ')} JST`;

const statusLabels = {
  degraded: () => fbs('Degraded', 'Status: health state, some checks failed'),
  down: () => fbs('Down', 'Status: health state, the service is not working'),
  up: () => fbs('Up', 'Status: health state, everything works'),
} as const;

const CheckYourself = ({ audit }: { audit: Props['audit'] }) => (
  <section
    aria-labelledby="check-yourself"
    className="card max-w-3xl border-base-300 bg-base-100 shadow-sm card-border"
  >
    <div className="card-body gap-3">
      <h2 className="card-title text-xl" id="check-yourself">
        <fbt desc="Status: heading of the independent audit section">Check it yourself</fbt>
      </h2>
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <span
          className={cx(
            'badge badge-lg font-semibold',
            audit.verdict === 'CLEAN'
              ? 'badge-success'
              : audit.findings === 0
                ? 'badge-warning'
                : 'badge-error',
          )}
        >
          {audit.verdict === 'CLEAN' ? (
            <ShieldCheck aria-hidden className="size-4" />
          ) : (
            <TriangleAlert aria-hidden className="size-4" />
          )}
          {audit.verdict}
        </span>
        <fbt desc="Status: what the published audit report recounted and found; the params are three counts and a JST time">
          Last published check: <fbt:param name="boxes">{audit.boxes}</fbt:param> donation boxes and{' '}
          <fbt:param name="grants">{audit.grants}</fbt:param> relief grants recounted,{' '}
          <fbt:param name="findings">{audit.findings}</fbt:param> mismatches (<fbt:param name="at">
            {jst(audit.at)}
          </fbt:param>).
        </fbt>
      </p>
      <p className="text-sm">
        <fbt desc="Status: what the independent audit does">
          Every relief grant and every donation box total can be recounted from the XRP Ledger
          alone, without our database, and compared with what this site shows. In a copy of the
          source code, run:
        </fbt>
      </p>
      <Command>vpx tools/audit.ts --url https://xrp.eco --out audit.json</Command>
      <p className="text-sm">
        <fbt desc="Status: label before the source code repository address">Source code:</fbt>{' '}
        <a className="link" href={SOURCE_URL} rel="noreferrer" target="_blank">
          {SOURCE_NAME}
        </a>
      </p>
      <p className="text-sm">
        <fbt desc="Status: how to check the published audit report">
          The report is hashed and the hash signed with an XRPL key. Check the published one:
        </fbt>
      </p>
      <Command>vpx tools/audit.ts --check report.json</Command>
      <p className="text-sm break-all">
        <a className="link" href="/audit/report.json">
          report.json
        </a>{' '}
        ·{' '}
        <a className="link" href="/audit/report.json.sig.json">
          <fbt desc="Status: link to the audit report's signature">signature</fbt>
        </a>{' '}
        · sha256 <code className="font-mono">{publishedHash}</code>
      </p>
    </div>
  </section>
);

const COLOR = { degraded: 'bg-warning', down: 'bg-error', up: 'bg-success' } as const;
const TEXT = { degraded: 'text-warning', down: 'text-error', up: 'text-success' } as const;

export default function StatusPage({ audit, history, turnUsageReadAt }: Props) {
  const latest = history.at(-1);
  const uptime = uptimePercent(history);

  return (
    <Section title={<fbt desc="Status page title">Status</fbt>}>
      {latest ? (
        <>
          <div className="stats w-full stats-vertical border border-base-300 bg-base-100 shadow-sm sm:w-auto sm:stats-horizontal">
            <div className="stat">
              <div className="stat-title">
                <fbt desc="Status: latest check label">Latest check</fbt>
              </div>
              <div className={cx('stat-value text-2xl tabular-nums', TEXT[latest.status])}>
                {statusLabels[latest.status]()}
              </div>
              <div className="stat-desc">{jst(latest.checkedAtMs)}</div>
            </div>
            <div className="stat">
              <div className="stat-title">
                <fbt desc="Status: uptime label">Last 24 hours</fbt>
              </div>
              <div className="stat-value text-2xl tabular-nums">{uptime}%</div>
              <div className="stat-desc">
                <fbt desc="Status: check count">
                  <fbt:plural count={history.length} many="checks" showCount="yes">
                    check
                  </fbt:plural>, every 10 minutes
                </fbt>
              </div>
            </div>
          </div>
          {latest.problems.length + latest.warnings.length > 0 ? (
            <div className="alert alert-soft alert-warning">
              {[...latest.problems, ...latest.warnings].join(', ')}
            </div>
          ) : null}
          <div
            aria-label={fbs('Health history, oldest first', 'Status: history bar label')}
            className="flex h-8 w-full gap-px"
            role="img"
          >
            {history.map(({ checkedAtMs, status }, index) => (
              <div
                className={cx('flex-1 rounded-xs', COLOR[status])}
                // Two checks can share a time (a cron fired twice for one scheduled minute), so the place is in the key.
                key={`${checkedAtMs}-${index}`}
                title={`${jst(checkedAtMs)} ${statusLabels[status]()}`}
              />
            ))}
          </div>
        </>
      ) : (
        <p className="text-sm text-base-content/70">
          <fbt desc="Status: no data yet">No health checks recorded yet.</fbt>
        </p>
      )}
      <p className="text-sm text-base-content/70">
        <fbt desc="Status: live endpoint note">
          Live check:{' '}
          <a className="link" href="/api/health">
            /api/health
          </a>
        </fbt>
      </p>
      <p className="text-sm text-base-content/70">
        {turnUsageReadAt === null ? (
          <fbt desc="Status: the TURN relay's usage has never been read from Cloudflare analytics">
            TURN relay usage: not read yet.
          </fbt>
        ) : (
          <fbt desc="Status: when the TURN relay's usage was last read from Cloudflare analytics">
            TURN relay usage last read: <fbt:param name="at">{jst(turnUsageReadAt)}</fbt:param>
          </fbt>
        )}
      </p>
      <CheckYourself audit={audit} />
    </Section>
  );
}
