import { useShared } from '@void/react';
import { fbs } from 'fbtee';
import { useRef, useState } from 'react';
import { preconnect } from 'react-dom';
import * as v from 'valibot';
import type { SharedData } from '../lib/shared.ts';
import { TURNSTILE_ORIGIN, TURNSTILE_TOKEN_HEADER } from '../lib/turnstile.ts';
import { getTurnstileToken } from '../lib/turnstileClient.ts';
import useTask from '../lib/useTask.ts';
import { humanCheckFailure } from '../user/HumanCheck.tsx';
import { useNetwork } from '../xrpl/network.ts';
import { Button } from './Button.tsx';
import ErrorText from './ErrorText.tsx';
import Toast from './Toast.tsx';

const faucetError = (status: number, code: string | undefined) => {
  switch (code) {
    case 'already_granted':
      return fbs('This wallet already received test XRP.', 'Wallet: faucet error');
    case 'already_funded':
      return fbs('This wallet already has enough test XRP.', 'Wallet: faucet error');
    case 'daily_cap':
      return fbs(
        "Today's test XRP has run out. Try again tomorrow. Until then, features that need no money, such as safety reports and the board, still work.",
        'Wallet: faucet error, the daily total ran out; what still works meanwhile',
      );
    case 'ip_cap':
      return fbs(
        "This network has reached today's limit for test XRP. Try again tomorrow. Until then, features that need no money, such as safety reports and the board, still work.",
        'Wallet: faucet error, this network reached its daily limit; what still works meanwhile',
      );
  }

  if (code?.startsWith('turnstile_')) {
    return humanCheckFailure();
  }

  return status === 503
    ? fbs('The test XRP pool is refilling. Try again in a minute.', 'Wallet: faucet error')
    : fbs('Test XRP is not available right now.', 'Wallet: faucet error');
};

const faucetReply = v.object({ error: v.optional(v.string()) });

type ActivationState = 'loading' | 'error' | 'unactivated' | 'activated';

// xrpeco pays from its own testnet account and waits until the ledger validates it, so the balance is final.
// Only strictly unactivated wallets (`account.data.status === 'missing'`) can request test XRP.
export default function Faucet({
  activation,
  address,
  onFunded,
}: {
  activation: ActivationState;
  address: string;
  onFunded: () => void;
}) {
  const { faucet } = useNetwork();
  const { error, pending, run } = useTask();
  const { turnstileSiteKey } = useShared<SharedData>();
  const [funded, setFunded] = useState(false);
  // Where Cloudflare shows the human check when it wants a click: right under the button that asked for it.
  const humanCheckBox = useRef<HTMLDivElement>(null);

  if (!faucet) {
    return null;
  }

  // Never render a Faucet button while checking, on RPC error, or once the account is already activated.
  if (activation !== 'unactivated') {
    return funded ? (
      <Toast onClose={() => setFunded(false)}>
        <fbt desc="Wallet: faucet success toast">Test XRP arrived in your wallet.</fbt>
      </Toast>
    ) : null;
  }

  preconnect(TURNSTILE_ORIGIN);

  return (
    <div className="flex flex-col gap-0.5">
      <Button
        disabled={pending}
        onClick={() =>
          run(async () => {
            // Asked for per click: a token works once, and the server checks it before it spends anything.
            const token = await getTurnstileToken(
              turnstileSiteKey,
              'faucet',
              humanCheckBox.current!,
            ).catch((error: unknown) => {
              throw new Error(humanCheckFailure(error));
            });

            const response = await fetch('/api/faucet', {
              body: JSON.stringify({ address }),
              headers: { 'content-type': 'application/json', [TURNSTILE_TOKEN_HEADER]: token },
              method: 'POST',
              // Generous: the server may refill its distributor and wait for validation first.
              signal: AbortSignal.timeout(45_000),
            });

            if (!response.ok) {
              const reply = v.safeParse(faucetReply, await response.json().catch(() => null));

              throw new Error(
                faucetError(response.status, reply.success ? reply.output.error : undefined),
              );
            }

            onFunded();
            setFunded(true);
          })
        }
      >
        <fbt desc="Wallet: testnet faucet button">Get test XRP</fbt>
      </Button>
      <div ref={humanCheckBox} />
      <ErrorText error={error} />
    </div>
  );
}
