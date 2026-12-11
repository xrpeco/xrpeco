import { fbs } from 'fbtee';
import { useId, useState } from 'react';
import Card from '../../ui/Card.tsx';
import { DelegatesEditor, PayOnBehalf } from '../../ui/Delegation.tsx';
import Input from '../../ui/Input.tsx';
import { delegateProblem } from '../../xrpl/delegate.ts';

export const FamilyDelegation = ({ address }: { address: string }) => {
  const hintId = useId();
  const [relative, setRelative] = useState('');
  const account = relative.trim();
  const problem = account ? delegateProblem({ address: account, owner: address }) : null;

  return (
    <>
      <Card title={<fbt desc="Proxy: family delegation heading">Let family pay for you</fbt>}>
        <p className="text-sm text-base-content/70">
          <fbt desc="Proxy: family delegation explanation">
            If you have a wallet but cannot always use it, allow a relative to send payments from
            your account: XRP and any token it holds (RLUSD, vouchers). They sign with their own key
            and pay the network fee; they cannot change your keys or settings, and you can revoke
            this at any time. Everyone can see it on the ledger.
          </fbt>
        </p>
        <DelegatesEditor
          account={address}
          title={<fbt desc="Proxy: my delegates heading">Who may pay from my account</fbt>}
        />
        <fieldset className="fieldset">
          <legend className="fieldset-legend">
            <fbt desc="Proxy: relative account legend">Pay for a relative who allowed you</fbt>
          </legend>
          <Input
            aria-describedby={hintId}
            aria-invalid={problem ? true : undefined}
            aria-label={fbs("Relative's address", 'Proxy: relative address label')}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            className="font-mono"
            onChange={(event) => setRelative(event.target.value)}
            placeholder="r…"
            spellCheck={false}
            value={relative}
          />
          <p
            className={problem ? 'label whitespace-normal text-error' : 'label whitespace-normal'}
            id={hintId}
          >
            {problem === 'self' ? (
              <fbt desc="Proxy: relative address is self">That is your own address.</fbt>
            ) : problem ? (
              <fbt desc="Proxy: relative address invalid">
                Not a valid XRP Ledger address (starts with r).
              </fbt>
            ) : (
              <fbt desc="Proxy: relative account hint">
                If they allowed your wallet, a payment form for their account appears.
              </fbt>
            )}
          </p>
        </fieldset>
      </Card>
      {account && !problem ? (
        <PayOnBehalf
          account={account}
          explain
          title={<fbt desc="Proxy: pay for relative heading">Pay from your relative’s account</fbt>}
        />
      ) : null}
    </>
  );
};
