import { expect, test, vi } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser/context';
import { browserRender } from '../../test/browserRender.tsx';
import PrefectureSelect from '../PrefectureSelect.tsx';

const render = browserRender();

test('an English reader picks a prefecture by its English name and the stored value stays Japanese', async () => {
  localStorage.setItem('fbtee:locale', 'en-US');
  const onChange = vi.fn();

  render(<PrefectureSelect empty="All" label="Prefecture" onChange={onChange} value="" />);
  await vi.waitFor(() => expect(document.documentElement.lang).toBe('en-US'));

  await userEvent.selectOptions(page.getByRole('combobox', { name: 'Prefecture' }), 'Tokyo');

  expect(onChange).toHaveBeenCalledWith('東京都');
});
