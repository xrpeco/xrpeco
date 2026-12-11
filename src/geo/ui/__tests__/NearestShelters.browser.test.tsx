import { expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser/context';
import { browserRender } from '../../../test/browserRender.tsx';
import NearestShelters from '../NearestShelters.tsx';

const render = browserRender();

// Offline, a tile that was never saved fails: the list is then unknown, and "none found" would send people away.
test('a failed tile says the shelters could not be loaded instead of none found', async () => {
  localStorage.setItem('fbtee:locale', 'en-US');
  render(<NearestShelters closest={[]} incomplete />);

  await expect
    .element(page.getByText('Could not load shelters for this area.', { exact: false }))
    .toBeVisible();
  await expect.element(page.getByText('No shelters found in this area.')).not.toBeInTheDocument();
});
