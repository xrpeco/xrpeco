import { expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser/context';
import { browserRender } from '../../test/browserRender.tsx';
import LocaleSwitcher from '../LocaleSwitcher.tsx';
import WalletBackup, {
  clearBackupUnconfirmed,
  useBackupUnconfirmed,
  useNewBackup,
} from '../WalletBackup.tsx';

const BACKUP = '123456 234567 345678 456789 567890 678901 789012 890123';

const NewWallet = () => {
  const [backup, setBackup] = useNewBackup();

  return (
    <>
      <LocaleSwitcher />
      {backup ? (
        <WalletBackup backup={backup} onDone={() => setBackup(null)} />
      ) : (
        <button onClick={() => setBackup(BACKUP)} type="button">
          Make a wallet
        </button>
      )}
    </>
  );
};

const render = browserRender();

test('a new wallet backup stays on screen when the language changes, until it is confirmed', async () => {
  localStorage.setItem('fbtee:locale', 'en-US');
  render(<NewWallet />);

  await page.getByRole('button', { name: 'Make a wallet' }).click();
  await expect.element(page.getByText('Write this down')).toBeVisible();

  await page.getByRole('combobox', { name: 'Change language' }).selectOptions('ja-JP');
  await expect.element(page.getByText('これを書き留めてください')).toBeVisible();

  // One stray tap must not close the only screen with the backup: the button waits for the tick.
  await expect.element(page.getByRole('button', { name: '書き留めました' })).toBeDisabled();
  await page.getByRole('checkbox').click();
  await page.getByRole('button', { name: '書き留めました' }).click();
  await expect.element(page.getByText('これを書き留めてください')).not.toBeInTheDocument();
});

function ReloadGuard() {
  const unconfirmed = useBackupUnconfirmed('rReloaded');

  return unconfirmed ? (
    <button onClick={clearBackupUnconfirmed} type="button">
      Confirm
    </button>
  ) : (
    <span>Done</span>
  );
}

test('reloading before confirming the backup leaves the address marked unconfirmed until cleared', async () => {
  sessionStorage.setItem('eco:backup-pending', 'rReloaded');

  render(<ReloadGuard />);
  await expect.element(page.getByRole('button', { name: 'Confirm' })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect.element(page.getByText('Done')).toBeVisible();
});
