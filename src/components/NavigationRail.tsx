import { useRef } from 'react';
import type { AppSection } from '../adb/types';
import { useI18n } from '../i18n';
import { useTransfers } from '../state/transfer-context';
import { IconButton } from './Button';
import { Icon } from './Icon';
import { usePhoneNavigation } from './usePhoneNavigation';

interface NavigationRailProps {
  activeSection: AppSection;
  onSelectSection: (section: AppSection) => void;
  expanded: boolean;
  shellRunning: boolean;
  onToggleExpand: () => void;
}

const NAV_ITEMS: ReadonlyArray<{ id: AppSection; icon: string; desktopOnly?: boolean }> = [
  { id: 'overview', icon: 'smartphone' },
  { id: 'files', icon: 'folder_open' },
  { id: 'telemetry', icon: 'shield' },
  { id: 'shizuku', icon: 'bolt' },
  { id: 'apps', icon: 'apps' },
  { id: 'details', icon: 'developer_board', desktopOnly: true },
  { id: 'terminal', icon: 'terminal', desktopOnly: true },
];

export function NavigationRail({
  activeSection,
  onSelectSection,
  expanded,
  shellRunning,
  onToggleExpand,
}: NavigationRailProps) {
  const { t, fmt } = useI18n();
  const { activeCount, drawerOpen, toggleDrawer } = useTransfers();

  const overflow = useRef<HTMLDivElement>(null);
  const mobileItems = NAV_ITEMS.filter((item) => !item.desktopOnly);
  const { handlers, preview } = usePhoneNavigation(mobileItems.length, index => {
    const item = mobileItems[index];
    if (item) onSelectSection(item.id);
  });
  const currentIndex = Math.max(0, mobileItems.findIndex(item => item.id === activeSection));
  const hint = preview && mobileItems[preview.index];
  const extra = mobileItems.length > 5 ? mobileItems.slice(4) : [];
  const inExtra = extra.some(item => item.id === activeSection);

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

      <div className="nav-rail__items" {...handlers} data-preview={preview ? '' : undefined}>
        <span aria-hidden="true" className="phone-indicator"
          style={{ transform: `translateX(${(preview?.position ?? currentIndex) * 100}%)` }} />
        {hint && <span aria-hidden="true" className="phone-nav-hint"
          style={{ left: `clamp(46px, ${(preview.index + 0.5) / mobileItems.length * 100}%, 100% - 46px)` }}>
          {t.nav[hint.id]}
        </span>}
        {NAV_ITEMS.map((item, index) => {
          const active = activeSection === item.id;
          const mobileParentActive = item.id === 'overview' && (activeSection === 'details' || activeSection === 'terminal');
          return (
            <button
              key={item.id}
              data-highlight={preview?.index === index || undefined}
              data-overflow={extra.length > 0 && !item.desktopOnly && index >= 4 || undefined}
              type="button"
              className={`nav-rail__item ${active ? 'nav-rail__item--active' : ''} ${
                item.desktopOnly ? 'nav-rail__item--desktop-only' : ''
              } ${mobileParentActive ? 'nav-rail__item--mobile-active' : ''}`}
              aria-label={t.nav[item.id]}
              title={t.nav[item.id]}
              aria-current={active ? 'page' : undefined}
              onClick={() => onSelectSection(item.id)}
            >
              <span className="nav-rail__item-pill" data-running={item.id === 'terminal' && shellRunning || undefined}>
                <Icon name={item.icon} size={22} filled={preview ? preview.index === index : active || mobileParentActive} />
              </span>
              <span className="nav-rail__label">{t.nav[item.id]}</span>
            </button>
          );
        })}
        {extra.length > 0 && <>
          <button
            type="button"
            className={`nav-rail__item nav-rail__more ${inExtra ? 'nav-rail__item--active' : ''}`}
            popoverTarget="nav-more"
            aria-label={t.nav.more}
          >
            <span className="nav-rail__item-pill"><Icon name="more_horiz" filled={inExtra} /></span>
            <span className="nav-rail__label">{t.nav.more}</span>
          </button>
          <div id="nav-more" className="options-sheet nav-overflow" popover="auto" ref={overflow}
            role="group" aria-label={t.nav.more}>
            {extra.map(item => (
              <button key={item.id} type="button"
                aria-current={item.id === activeSection ? 'page' : undefined}
                onClick={() => { overflow.current?.hidePopover(); onSelectSection(item.id); }}>
                <Icon name={item.icon} filled={item.id === activeSection} />
                {t.nav[item.id]}
              </button>
            ))}
          </div>
        </>}
      </div>

      <div className="nav-rail__footer">
        <button
          type="button"
          className={`nav-rail__item ${drawerOpen ? 'nav-rail__item--active' : ''}`}
          aria-expanded={drawerOpen}
          aria-label={activeCount > 0 ? fmt(t.transfers.activeBadge, { count: activeCount }) : t.nav.transfers}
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
