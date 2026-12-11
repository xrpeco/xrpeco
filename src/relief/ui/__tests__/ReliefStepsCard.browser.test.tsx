import { expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser/context';
import { MOCK_HOUSEHOLDS } from '../../../demo/scenario.ts';
import { browserRender } from '../../../test/browserRender.tsx';
import { evaluateEligibility, findZone } from '../../engine.ts';
import type { LedgerGrant } from '../../engine.ts';
import { ActionButtons, EligibilityBox, hasClaimed } from '../ReliefStepsCard.tsx';
import type { LedgerView } from '../reliefView.ts';

const household = MOCK_HOUSEHOLDS[0]!;
const evaluation = evaluateEligibility(household, findZone(household.zoneId)!);

const signedIn = (staff: boolean) => ({
  user: { email: 'a@example.com', emailVerified: true, id: 'u1', name: 'A', staff },
});

const render = browserRender();

const renderFor = (auth: { user: ReturnType<typeof signedIn>['user'] | null }) =>
  render(
    <ActionButtons
      auth={auth}
      createEscrowsForSelected={() => {}}
      createTopUp={() => {}}
      evaluation={evaluation}
      issueAftershock={() => {}}
      issueCredential={() => {}}
      issuedCredentials={{}}
      sending={false}
      selectedHousehold={household}
      submitRlusdTrustLine={() => {}}
      wallet={null}
    />,
  );

test('relief staff get the four signing steps', async () => {
  renderFor(signedIn(true));

  await expect.poll(() => page.getByRole('button').all().length).toBe(4);
});

test('an account without staff rights, signed in or not, gets no signing step and no sign-in link to one', async () => {
  renderFor(signedIn(false));

  await expect.poll(() => page.getByRole('paragraph').all().length).toBe(1);
  expect(page.getByRole('button').all()).toHaveLength(0);
  expect(page.getByRole('link').all()).toHaveLength(0);

  renderFor({ user: null });

  await expect.poll(() => page.getByRole('paragraph').all().length).toBe(1);
  expect(page.getByRole('button').all()).toHaveLength(0);
  expect(page.getByRole('link').all()).toHaveLength(0);
});

test('the eligibility box states the household ceiling: three quarters of 3,000,000 yen for one person', async () => {
  // Household A lives alone.
  render(<EligibilityBox evaluation={evaluation} rlusdScale={10_000} yenPerRlusd={158} />);

  await expect.element(page.getByText(/¥2,250,000/)).toBeVisible();
});

const ledgerOf = (...grants: Array<Partial<LedgerGrant>>) =>
  ({ grants: grants as Array<LedgerGrant> }) as LedgerView;

test('"pay again" applies only to a household that claimed an ordinary grant', () => {
  expect(hasClaimed(null, 'hh-d')).toBe(false);
  // Returned, still open, or another household's: the server would not refuse, so nothing to override.
  expect(
    hasClaimed(
      ledgerOf(
        { householdId: 'hh-d', memo: null, status: 'reclaimed' },
        { householdId: 'hh-d', memo: null, status: 'escrowed' },
        { householdId: 'hh-a', memo: null, status: 'claimed' },
      ),
      'hh-d',
    ),
  ).toBe(false);
  // An aftershock top-up claimed is not the disaster's grant.
  expect(
    hasClaimed(
      ledgerOf({ householdId: 'hh-d', memo: '{"event":"x","topup":"1"}', status: 'claimed' }),
      'hh-d',
    ),
  ).toBe(false);
  expect(hasClaimed(ledgerOf({ householdId: 'hh-d', memo: null, status: 'claimed' }), 'hh-d')).toBe(
    true,
  );
});
