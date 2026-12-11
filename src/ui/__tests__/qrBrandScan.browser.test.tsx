import { expect, test, vi } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser/context';
import { browserRender } from '../../test/browserRender.tsx';
import QrCode from '../QrCode.tsx';

const render = browserRender();
const text = 'xrp.eco/voucher/v1/13108/6f1e';

test('a scanner still reads the branded code with the 回 tile in the centre', async () => {
  render(<QrCode brand label="Branded QR" text={text} />);

  await expect.element(page.getByAltText('Branded QR')).toBeVisible();
  const image = await vi.waitFor(() => {
    const found = document.querySelector<HTMLImageElement>('img[alt="Branded QR"]');

    if (!found?.complete) {
      throw new Error('the QR image has not loaded yet');
    }

    return found;
  });
  await image.decode().catch(() => undefined);

  const { default: Scanner } = await import('qr-scanner');
  const result = await Scanner.scanImage(image, {
    qrEngine: null,
    returnDetailedScanResult: true,
  });

  expect(result.data).toBe(text);
});
