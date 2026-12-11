import { useRouter } from '@void/react';
import { fbs } from 'fbtee';
import { LocateFixed } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useFateClient } from 'react-fate';
import type { CampaignKind } from '../db/schema.ts';
import {
  campaignFormBlocked,
  deadlineTimestamp,
  goalAboveMax,
  maxDeadlineDate,
  roundCoordinate,
} from '../src/campaign/createForm.ts';
import { signProof, uploadPhoto } from '../src/campaign/proof.ts';
import { proofName } from '../src/campaign/proofName.ts';
import { unsaved } from '../src/fate/client.tsx';
import type { Prefecture } from '../src/lib/prefectures.ts';
import { blockedText, lookupFailedText } from '../src/lib/useLocation.ts';
import useOnline from '../src/lib/useOnline.ts';
import useTask from '../src/lib/useTask.ts';
import { preparePhoto, type Photo } from '../src/social/photo.ts';
import { Button } from '../src/ui/Button.tsx';
import { CampaignCardView } from '../src/ui/CampaignCard.tsx';
import Card from '../src/ui/Card.tsx';
import ErrorText from '../src/ui/ErrorText.tsx';
import Input, { TextArea } from '../src/ui/Input.tsx';
import PrefectureSelect from '../src/ui/PrefectureSelect.tsx';
import Section from '../src/ui/Section.tsx';
import WalletRequired from '../src/ui/WalletRequired.tsx';
import XrpInput from '../src/ui/XrpInput.tsx';
import { BASE_RESERVE_DROPS, OWNER_RESERVE_DROPS } from '../src/xrpl/account.ts';
import { formatXrp, parseXrp } from '../src/xrpl/network.ts';
import { useWallet } from '../src/xrpl/walletStore.ts';

const KindChoice = ({
  kind,
  setKind,
}: {
  kind: CampaignKind;
  setKind: (kind: CampaignKind) => void;
}) => (
  <fieldset className="fieldset">
    <legend className="fieldset-legend">
      <fbt desc="New campaign: kind label">Kind</fbt>
    </legend>
    <div className="grid gap-2 sm:grid-cols-2">
      <label className="flex cursor-pointer items-start gap-3 rounded-field border border-base-300 p-3 text-sm has-checked:border-primary has-checked:bg-primary/5">
        <input
          checked={kind === 'RELIEF'}
          className="radio"
          name="kind"
          onChange={() => setKind('RELIEF')}
          type="radio"
        />
        <fbt desc="New campaign: relief kind">Relief: donations arrive right away.</fbt>
      </label>
      <label className="flex cursor-pointer items-start gap-3 rounded-field border border-base-300 p-3 text-sm has-checked:border-primary has-checked:bg-primary/5">
        <input
          checked={kind === 'SONAE'}
          className="radio"
          name="kind"
          onChange={() => setKind('SONAE')}
          type="radio"
        />
        <fbt desc="New campaign: disaster fund kind">
          Pledge box: donations stay locked on the ledger until a quake of intensity 6- or more hits
          the prefecture.
        </fbt>
      </label>
    </div>
  </fieldset>
);

const LocationField = ({
  locate,
  place,
  point,
  setPlace,
  setPoint,
}: {
  locate: () => void;
  place: string;
  point: { lat: number; lng: number } | null;
  setPlace: (place: string) => void;
  setPoint: (point: { lat: number; lng: number } | null) => void;
}) => (
  <fieldset className="fieldset">
    <legend className="fieldset-legend">
      <fbt desc="New campaign: place label">Place (optional)</fbt>
    </legend>
    <Input
      aria-label={fbs('Place name', 'New campaign: place aria label')}
      maxLength={60}
      onChange={(e) => setPlace(e.target.value)}
      placeholder={fbs('e.g. Mashiki, Kumamoto', 'New campaign: place placeholder')}
      value={place}
    />
    <div className="flex flex-wrap items-center gap-2">
      <Button onClick={locate} size="sm" type="button" variant="outline">
        <LocateFixed aria-hidden className="size-4" />
        <fbt desc="New campaign: pin location button">Pin my current location</fbt>
      </Button>
      {point ? (
        <span className="text-xs text-base-content/70 tabular-nums">
          {point.lat}, {point.lng}{' '}
          <button className="link" onClick={() => setPoint(null)} type="button">
            <fbt desc="New campaign: clear location">Clear</fbt>
          </button>
        </span>
      ) : null}
    </div>
    <p className="label whitespace-normal">
      <fbt desc="New campaign: location precision note">
        Rounded to about 100 m and shown publicly.
      </fbt>
    </p>
  </fieldset>
);

export default function NewCampaignPage() {
  const online = useOnline();
  const fate = useFateClient();
  const router = useRouter();
  const wallet = useWallet();
  const { error, pending, run } = useTask();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [kind, setKind] = useState<CampaignKind>('RELIEF');
  const [prefecture, setPrefecture] = useState<Prefecture | ''>('');
  const [beneficiary, setBeneficiary] = useState('');
  const [goal, setGoal] = useState('');
  const [deadline, setDeadline] = useState('');
  const [url, setUrl] = useState('');
  const [place, setPlace] = useState('');
  const [point, setPoint] = useState<{ lat: number; lng: number } | null>(null);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const goalDrops = goal ? parseXrp(goal) : null;
  // Local date: the deadline below is read as local 23:59, and UTC is a day behind before 9:00 in Japan.
  const [today] = useState(() => new Date().toLocaleDateString('sv-SE'));
  const [maxDeadline] = useState(() => maxDeadlineDate(Date.now()));

  // The preview is an object URL: release it when the photo changes or the page goes.
  useEffect(() => (photo ? () => URL.revokeObjectURL(photo.url) : undefined), [photo]);

  if (!wallet) {
    return (
      <Section title={<fbt desc="New campaign: heading">Open a donation box</fbt>}>
        <WalletRequired>
          <fbt desc="New campaign: wallet required">
            A donation box receives XRP at your wallet address. Create a wallet first.
          </fbt>
        </WalletRequired>
      </Section>
    );
  }

  const locate = () =>
    run(
      () =>
        new Promise<void>((resolve, reject) =>
          navigator.geolocation.getCurrentPosition(
            ({ coords }) => {
              setPoint({
                lat: roundCoordinate(coords.latitude),
                lng: roundCoordinate(coords.longitude),
              });
              resolve();
            },
            (failure) =>
              reject(
                new Error(
                  failure.code === failure.PERMISSION_DENIED ? blockedText() : lookupFailedText(),
                ),
              ),
            { maximumAge: 600_000, timeout: 15_000 },
          ),
        ),
    );

  const submit = () =>
    run(async () => {
      const photoHash = photo ? await uploadPhoto(photo) : undefined;
      const proof = await signProof(proofName('create'));

      // Not saved for replay: the wallet proof is a one-time challenge, and the server has no idempotency receipts.
      const result = await unsaved(fate.mutations.campaign.create)({
        input: {
          account: wallet.address,
          deadline: deadline ? deadlineTimestamp(deadline) : undefined,
          description,
          goalDrops: goalDrops ? Number(goalDrops) : undefined,
          kind,
          lat: point?.lat,
          lng: point?.lng,
          photo: photoHash,
          place: place || undefined,
          prefecture: prefecture || undefined,
          beneficiary: beneficiary || undefined,
          title,
          url: url || undefined,
          ...proof,
        },
        view: CampaignCardView,
      });

      if (result.error) {
        throw new Error(result.error.message);
      }

      void router.visit(`/c/${result.result.id}`);
    });

  return (
    <Section title={<fbt desc="New campaign: heading">Open a donation box</fbt>}>
      <div className="w-full max-w-3xl">
        <Card>
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <KindChoice kind={kind} setKind={setKind} />
            <fieldset className="fieldset">
              <legend className="fieldset-legend">
                <fbt desc="New campaign: title label">Title</fbt>
              </legend>
              <Input
                aria-label={fbs('Title', 'New campaign: title label')}
                maxLength={60}
                onChange={(e) => setTitle(e.target.value)}
                required
                value={title}
              />
              <p className="label justify-end tabular-nums">{title.length} / 60</p>
            </fieldset>
            <fieldset className="fieldset">
              <legend className="fieldset-legend">
                <fbt desc="New campaign: description label">What the money is for</fbt>
              </legend>
              <TextArea
                aria-label={fbs('What the money is for', 'New campaign: description label')}
                maxLength={1000}
                onChange={(e) => setDescription(e.target.value)}
                value={description}
              />
              <p className="label justify-end tabular-nums">{description.length} / 1000</p>
            </fieldset>
            <fieldset className="fieldset">
              <legend className="fieldset-legend">
                <fbt desc="New campaign: purpose label">Who it helps (optional)</fbt>
              </legend>
              <TextArea
                aria-label={fbs('Who it helps', 'New campaign: purpose aria label')}
                maxLength={300}
                onChange={(e) => setBeneficiary(e.target.value)}
                placeholder={fbs(
                  'e.g. Evacuees at the Mashiki town gym: water, food and blankets',
                  'New campaign: purpose placeholder',
                )}
                value={beneficiary}
              />
              <p className="label justify-end tabular-nums">{beneficiary.length} / 300</p>
            </fieldset>
            <div className="grid gap-4 sm:grid-cols-2">
              <fieldset className="fieldset">
                <legend className="fieldset-legend">
                  <fbt desc="New campaign: goal label">Goal in XRP (optional)</fbt>
                </legend>
                <XrpInput
                  className="w-full"
                  label={fbs('Goal in XRP', 'New campaign: goal aria label')}
                  onChange={setGoal}
                  placeholder="1000"
                  value={goal}
                />
                {goalAboveMax(goalDrops) ? (
                  <p className="label whitespace-normal text-error" role="alert">
                    <fbt desc="New campaign: goal above the maximum">
                      The goal can be at most 1,000,000,000 XRP.
                    </fbt>
                  </p>
                ) : null}
              </fieldset>
              <fieldset className="fieldset">
                <legend className="fieldset-legend">
                  <fbt desc="New campaign: deadline label">Deadline (optional)</fbt>
                </legend>
                <Input
                  aria-label={fbs('Deadline', 'New campaign: deadline aria label')}
                  max={maxDeadline}
                  min={today}
                  onChange={(e) => setDeadline(e.target.value)}
                  type="date"
                  value={deadline}
                />
              </fieldset>
            </div>
            <fieldset className="fieldset">
              <legend className="fieldset-legend">
                <fbt desc="New campaign: url label">Website (optional, https)</fbt>
              </legend>
              <Input
                aria-label={fbs('Website', 'New campaign: url aria label')}
                maxLength={300}
                onChange={(e) => setUrl(e.target.value)}
                pattern="https://.*"
                placeholder="https://"
                type="url"
                value={url}
              />
            </fieldset>
            <fieldset className="fieldset">
              <legend className="fieldset-legend">
                <fbt desc="New campaign: cover photo label">Cover photo (optional)</fbt>
              </legend>
              <input
                accept="image/*"
                aria-label={fbs('Cover photo', 'New campaign: cover photo aria label')}
                className="file-input w-full"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  setPhoto(null);

                  if (file) {
                    run(async () => setPhoto(await preparePhoto(file)));
                  }
                }}
                type="file"
              />
              {photo ? (
                <img
                  alt=""
                  className="mt-2 max-h-40 w-fit max-w-full rounded-box object-contain"
                  src={photo.url}
                />
              ) : null}
            </fieldset>
            <fieldset className="fieldset">
              <legend className="fieldset-legend">
                <fbt desc="New campaign: prefecture label">Prefecture</fbt>
              </legend>
              <PrefectureSelect
                empty={
                  kind === 'SONAE'
                    ? fbs('Choose a prefecture', 'New campaign: prefecture required placeholder')
                    : fbs('Not tied to one prefecture', 'New campaign: prefecture optional option')
                }
                label={fbs('Prefecture', 'New campaign: prefecture label')}
                onChange={setPrefecture}
                value={prefecture}
              />
            </fieldset>
            <LocationField
              locate={locate}
              place={place}
              point={point}
              setPlace={setPlace}
              setPoint={setPoint}
            />
            <p className="text-sm text-base-content/70">
              <fbt desc="New campaign: receiving address">
                Donations go to{' '}
                <fbt:param name="address">
                  <span className="break-all">{wallet.address}</span>
                </fbt:param>. Your passkey signs to prove this wallet is yours.
              </fbt>
            </p>
            <p className="text-xs text-base-content/70">
              <fbt desc="New campaign: XRP reserve the receiving wallet must keep on the ledger">
                The ledger keeps <fbt:param name="base">{formatXrp(BASE_RESERVE_DROPS)}</fbt:param>{' '}
                XRP of this wallet aside (the base reserve), plus{' '}
                <fbt:param name="owner">{formatXrp(OWNER_RESERVE_DROPS)}</fbt:param> XRP for each
                object it owns, such as a trust line or an escrow. Until the wallet is on the
                ledger, only a first gift of at least{' '}
                <fbt:param name="first">{formatXrp(BASE_RESERVE_DROPS)}</fbt:param> XRP can reach
                it.
              </fbt>
            </p>
            <Button
              className="w-full sm:w-fit"
              disabled={campaignFormBlocked({
                title,
                kind,
                prefecture,
                goal,
                goalDrops,
                url,
                pending,
                online,
              })}
              type="submit"
            >
              <fbt desc="New campaign: submit">Open</fbt>
            </Button>
            {online ? null : (
              <p className="text-xs text-base-content/70">
                <fbt desc="Offline: opening a box needs a connection">
                  You are offline. Opening a donation box needs a connection.
                </fbt>
              </p>
            )}
            <ErrorText error={error} />
          </form>
        </Card>
      </div>
    </Section>
  );
}
