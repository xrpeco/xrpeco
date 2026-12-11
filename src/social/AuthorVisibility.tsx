import { Link } from '@void/react';
import { fbs } from 'fbtee';
import { useState } from 'react';
import * as v from 'valibot';
import { httpStatusText } from '../lib/formatError.ts';
import useOnline from '../lib/useOnline.ts';
import useTask from '../lib/useTask.ts';
import ErrorText from '../ui/ErrorText.tsx';
import { utf8 } from '../xrpl/hex.ts';
import useLedger from '../xrpl/useLedger.ts';
import { withWallet } from '../xrpl/wallet.ts';
import { authorMessage } from './author.ts';

const authorState = v.object({ public: v.boolean() });

const readPublic = async (address: string) => {
  const response = await fetch(`/api/post-authors?address=${encodeURIComponent(address)}`);

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  return v.parse(authorState, await response.json()).public;
};

/**
 * The wallet owner's switch for /board/author/<address>. Off until they turn it on: gathering one person's posts
 * (places, family, who is home) on one page is theirs to allow. Signed, so nobody else can flip it.
 */
export default function AuthorVisibility({ address }: { address: string }) {
  const state = useLedger(() => readPublic(address), `author:${address}`);
  // What this tab last saved; rereading the server would show "off" while it loads.
  const [saved, setSaved] = useState<boolean | null>(null);
  const online = useOnline();
  const { error, pending, run } = useTask();
  const open = saved ?? (state.status === 'ready' && state.data);

  // The switch moves at once; if the passkey or the server refuses, it goes back.
  const save = (next: boolean) => {
    const before = open;
    setSaved(next);

    // The rollback is a rejection handler, not a catch around a throw: the React Compiler cannot compile that.
    run(() =>
      publish(next).catch((error_: unknown) => {
        setSaved(before);
        throw error_;
      }),
    );
  };

  const publish = async (next: boolean) => {
    const message = authorMessage({ address, at: Math.floor(Date.now() / 1000), public: next });

    const body = await withWallet((signer) => ({
      k: signer.publicKey,
      m: message,
      s: signer.signMessage(utf8(message)),
    }));

    const response = await fetch('/api/post-authors', {
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    });

    if (!response.ok) {
      throw new Error(
        fbs(
          [
            'Could not save the setting. ',
            fbs.param('reason', httpStatusText(response.status, { signed: true })),
          ],
          'Author page: the server refused the public/private choice; the param says why and what to do',
        ),
      );
    }
  };

  return (
    <div className="flex flex-col gap-2 text-sm">
      <label className="flex items-start gap-3">
        <input
          checked={open}
          className="toggle mt-0.5 toggle-sm"
          disabled={pending || !online || state.status !== 'ready'}
          onChange={(event) => save(event.target.checked)}
          type="checkbox"
        />
        <span>
          <fbt desc="Author page: switch that shows all of my board posts together on one public page">
            Show all my posts together on one page (anyone with the link can see it)
          </fbt>
        </span>
      </label>
      {open ? (
        <Link className="w-fit link" href={`/board/author/${address}`}>
          <fbt desc="Author page: link to my public page of posts">My posts page</fbt>
        </Link>
      ) : null}
      <ErrorText error={error} />
    </div>
  );
}
