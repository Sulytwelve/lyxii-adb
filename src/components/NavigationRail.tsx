import type { AppSection } from '../adb/types';
import { useI18n } from '../i18n';
import { useTransfers } from '../state/transfer-context';
import { IconButton } from './Button';
import { Icon } from './Icon';

interface NavigationRailProps {
  activeSection: AppSection;
  onSelectSection: (section: AppSection) => void;
  expanded: boolean;
  onToggleExpand: () => void;
}

const NAV_ITEMS: ReadonlyArray<{ id: AppSection; icon: string }> = [
  { id: 'overview', icon: 'smartphone' },
  { id: 'files', icon: 'folder_open' },
  { id: 'telemetry', icon: 'shield' },
  { id: 'shizuku', icon: 'bolt' },
  { id: 'apps', icon: 'apps' },
];

export function NavigationRail({
  activeSection,
  onSelectSection,
  expanded,
  onToggleExpand,
}: NavigationRailProps) {
  const { t, fmt } = useI18n();
  const { activeCount, drawerOpen, toggleDrawer } = useTransfers();

  const labelFor = (id: AppSection): string => {
    switch (id) {
      case 'overview':
        return t.nav.overview;
      case 'files':
        return t.nav.files;
      case 'telemetry':
        return t.nav.telemetry;
      case 'shizuku':
        return t.nav.shizuku;
      case 'apps':
        return t.nav.apps;
    }
  };

  return (
    <nav
      className={`nav-rail ${expanded ? 'nav-rail--expanded' : ''}`}
      aria-label="Primary navigation"
    >
      <div className="nav-rail__header">
        {expanded ? (
          <div className="nav-rail__brand">
            <span className="nav-rail__brand-mark" aria-hidden="true">
              <img src="/favicon.svg" alt="" width={28} height={28} />
            </span>
            <span>{t.app.name}</span>
          </div>
        ) : null}
        <IconButton
          icon={expanded ? 'menu_open' : 'menu'}
          label={expanded ? t.nav.collapseRail : t.nav.expandRail}
          onClick={onToggleExpand}
        />
      </div>

      <div className="nav-rail__items">
        {NAV_ITEMS.map((item) => {
          const active = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`nav-rail__item ${active ? 'nav-rail__item--active' : ''}`}
              aria-label={labelFor(item.id)}
              title={labelFor(item.id)}
              aria-current={active ? 'page' : undefined}
              onClick={() => onSelectSection(item.id)}
            >
              <span className="nav-rail__item-pill">
                <Icon name={item.icon} size={22} filled={active} />
              </span>
              <span className="nav-rail__label">{labelFor(item.id)}</span>
            </button>
          );
        })}
      </div>

      <div className="nav-rail__footer">
        <button
          type="button"
          className={`nav-rail__item ${drawerOpen ? 'nav-rail__item--active' : ''}`}
          aria-expanded={drawerOpen}
          onClick={toggleDrawer}
        >
          <span className="nav-rail__item-pill">
            <Icon name="swap_vert" size={22} filled={drawerOpen || activeCount > 0} />
          </span>
          <span className="nav-rail__label">
            {activeCount > 0 ? fmt(t.transfers.activeBadge, { count: activeCount }) : t.nav.transfers}
          </span>
        </button>
      </div>
    </nav>
  );
}
