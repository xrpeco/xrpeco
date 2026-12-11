import { expect, test } from 'vite-plus/test';
import { uptimePercent } from '../status.ts';

// Degraded still moves money, so it counts as up; a percent is floored so 99.9 never shows as 100.
test('uptime counts degraded as up and floors the percent', () => {
  expect(uptimePercent([])).toBeNull();
  expect(uptimePercent([{ status: 'up' }, { status: 'degraded' }])).toBe(100);

  const oneDown = [
    ...Array.from({ length: 999 }, () => ({ status: 'up' as const })),
    { status: 'down' as const },
  ];

  expect(uptimePercent(oneDown)).toBe(99);
});
