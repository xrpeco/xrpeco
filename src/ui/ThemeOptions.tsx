import { Check, type LucideIcon, Monitor, Moon, Sun } from 'lucide-react';
import type { ReactNode } from 'react';
import cx from '../lib/cx.tsx';
import { type ThemeChoice, useTheme } from '../lib/theme.ts';

const choices: Array<{ icon: LucideIcon; id: ThemeChoice; label: () => ReactNode }> = [
  { icon: Sun, id: 'eco', label: () => <fbt desc="Theme option: light colors">Light</fbt> },
  { icon: Moon, id: 'eco-dark', label: () => <fbt desc="Theme option: dark colors">Dark</fbt> },
  {
    icon: Monitor,
    id: 'system',
    label: () => <fbt desc="Theme option: follow the system setting">System</fbt>,
  },
];

/** `<li>` entries for a daisyUI `menu`: light, dark, or follow the system. */
export default function ThemeOptions({ onChoose }: { onChoose?: () => void }) {
  const { setTheme, theme } = useTheme();

  return (
    <>
      {choices.map(({ icon: Icon, id, label }) => {
        const active = theme === id;

        return (
          <li key={id}>
            <button
              aria-pressed={active}
              className={cx('gap-2', active && 'menu-active font-medium')}
              onClick={() => {
                setTheme(id);
                onChoose?.();
              }}
              type="button"
            >
              <Icon aria-hidden className="size-4 opacity-70" />
              <span className="min-w-0 flex-1 truncate text-left">{label()}</span>
              {active ? (
                <Check aria-hidden className="size-3.5 shrink-0" strokeWidth={2.4} />
              ) : null}
            </button>
          </li>
        );
      })}
    </>
  );
}
