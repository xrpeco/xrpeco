import * as v from 'valibot';
import type { JsonValue } from 'xrp-dev/x402';
import { campaignMeta, facts, guideSummary, href } from './factText.ts';

type Output<K extends keyof typeof facts> = v.InferOutput<(typeof facts)[K]>;

const GuideFact = ({ output }: { output: Output<'app_guide'> }) => (
  <div className="flex flex-col gap-2 text-sm">
    <p>{guideSummary(output.topic) ?? output.how}</p>
    <a className="btn self-start btn-outline btn-sm" href={output.url}>
      <fbt desc="Agent facts: button that opens the page a guide is about">Open this page</fbt>
    </a>
  </div>
);

const TxFact = ({ output }: { output: Output<'explain_tx'> }) => (
  <div className="flex flex-col gap-1 text-sm">
    <p>{output.what}</p>
    {output.amount ? <p>{output.amount}</p> : null}
    <p className="font-mono text-xs break-all">
      {output.from}
      {output.to ? ` → ${output.to}` : ''}
    </p>
  </div>
);

const CampaignFact = ({ output }: { output: Output<'get_campaign'> }) => (
  <div className="flex flex-col gap-1 text-sm">
    <a className="link font-semibold break-words" href={output.url}>
      {output.title}
    </a>
    <p className="text-xs text-base-content/70">{campaignMeta(output)}</p>
  </div>
);

const AlertsFact = ({ output }: { output: Output<'latest_alerts'> }) =>
  output.alerts.length === 0 ? (
    <p className="text-sm">
      <fbt desc="Agent facts: no official alerts are stored">No alerts right now.</fbt>
    </p>
  ) : (
    <ul className="list divide-y divide-base-300/60 text-sm">
      {output.alerts.map((alert) => (
        <li className="list-row block px-0 py-1.5" key={`${alert.publishedJst}${alert.title}`}>
          {v.is(href, alert.url) ? (
            <a className="link link-hover" href={alert.url} rel="noreferrer" target="_blank">
              {alert.title}
            </a>
          ) : (
            alert.title
          )}
          <span className="text-xs text-base-content/75">
            {' '}
            {alert.publishedJst ?? ''} ({alert.severity})
          </span>
        </li>
      ))}
    </ul>
  );

// Two currencies, two kinds of line: never summed.
const GiftsFact = ({ output }: { output: Output<'my_gifts'> }) => {
  const { gifts: xrpGifts, rlusdGifts } = output;

  return xrpGifts.length === 0 && rlusdGifts.length === 0 ? (
    <p className="text-sm">
      <fbt desc="Agent facts: no gifts to xrpeco boxes found for the address">
        No gifts to xrpeco donation boxes were found for this address.
      </fbt>
    </p>
  ) : (
    <ul className="list divide-y divide-base-300/60 text-sm">
      {xrpGifts.map((gift) => (
        <li className="list-row block px-0 py-1.5" key={gift.receipt}>
          <a className="link link-hover" href={gift.receipt}>
            {gift.box}
          </a>
          <span className="text-xs text-base-content/75 tabular-nums">
            {' '}
            {gift.xrp} XRP {gift.date ?? ''}
          </span>
        </li>
      ))}
      {rlusdGifts.map((gift) => (
        <li className="list-row block px-0 py-1.5" key={gift.receipt}>
          <a className="link link-hover" href={gift.receipt}>
            {gift.box}
          </a>
          <span className="text-xs text-base-content/75 tabular-nums">
            {' '}
            {gift.rlusd} RLUSD {gift.date ?? ''}
          </span>
        </li>
      ))}
    </ul>
  );
};

const SheltersFact = ({ output }: { output: Output<'shelters_near'> }) => (
  <div className="flex flex-col gap-1 text-sm">
    <ul className="list divide-y divide-base-300/60">
      {output.shelters.map((shelter) => (
        <li className="list-row block px-0 py-1.5" key={`${shelter.name}${shelter.address}`}>
          {shelter.name}
          <span className="text-xs text-base-content/75 tabular-nums">
            {' '}
            {shelter.km} km · {shelter.address}
          </span>
        </li>
      ))}
    </ul>
    <a className="link self-start" href={output.map}>
      {output.map}
    </a>
  </div>
);

// Only when no model wrote an answer: otherwise the tool result is for the model to put in words.
export const ToolFacts = ({ name, value }: { name: string; value: JsonValue }) => {
  switch (name) {
    case 'app_guide': {
      const parsed = v.safeParse(facts.app_guide, value);
      return parsed.success ? <GuideFact output={parsed.output} /> : null;
    }
    case 'explain_tx': {
      const parsed = v.safeParse(facts.explain_tx, value);
      return parsed.success ? <TxFact output={parsed.output} /> : null;
    }
    case 'get_campaign': {
      const parsed = v.safeParse(facts.get_campaign, value);
      return parsed.success ? <CampaignFact output={parsed.output} /> : null;
    }
    case 'latest_alerts': {
      const parsed = v.safeParse(facts.latest_alerts, value);
      return parsed.success ? <AlertsFact output={parsed.output} /> : null;
    }
    case 'my_gifts': {
      const parsed = v.safeParse(facts.my_gifts, value);
      return parsed.success ? <GiftsFact output={parsed.output} /> : null;
    }
    case 'shelters_near': {
      const parsed = v.safeParse(facts.shelters_near, value);
      return parsed.success ? <SheltersFact output={parsed.output} /> : null;
    }
    default:
      return null;
  }
};
