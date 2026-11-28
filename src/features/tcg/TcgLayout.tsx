import { NavLink, Outlet } from 'react-router-dom';

const TABS: { to: string; label: string; soon?: boolean }[] = [
  { to: '/tcg/rules', label: 'Rules' },
  { to: '/tcg/cards', label: 'Cards' },
  { to: '/tcg/meta', label: 'Meta', soon: true },
  { to: '/tcg/decks', label: 'Decks', soon: true },
  { to: '/tcg/collection', label: 'Collection', soon: true },
  { to: '/tcg/prices', label: 'Prices', soon: true },
];

/** The Trading Card Game section: its own sub-navigation, separate from the video-game rulesets */
export function TcgLayout() {
  return (
    <div className="space-y-4">
      <nav className="-mx-3 flex gap-1 overflow-x-auto px-3 pb-1 md:mx-0 md:px-0" aria-label="Trading Card Game">
        <span className="mr-2 hidden shrink-0 self-center text-sm font-semibold text-slate-500 sm:inline">TCG</span>
        {TABS.map((t) =>
          t.soon ? (
            <span
              key={t.to}
              title="Coming in a later phase"
              className="shrink-0 cursor-not-allowed rounded px-3 py-1 text-sm text-slate-400 dark:text-slate-600"
            >
              {t.label}
            </span>
          ) : (
            <NavLink
              key={t.to}
              to={t.to}
              className={({ isActive }) =>
                `shrink-0 rounded px-3 py-1 text-sm font-medium ${
                  isActive ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                }`
              }
            >
              {t.label}
            </NavLink>
          ),
        )}
      </nav>
      <Outlet />
    </div>
  );
}
