import { useRef, useState } from 'react';
import { Dialog } from './Dialog';
import type { AppSection } from '../adb/types';
import { useI18n } from '../i18n';
import { useAdb } from '../state/adb-context';
import { useTheme } from '../state/theme';
import { useTransfers } from '../state/transfer-context';
import { Button, IconButton } from './Button';
import { Icon } from './Icon';

interface TopAppBarProps {
  activeSection: AppSection;
}

export function TopAppBar({ activeSection }: TopAppBarProps) {
  const { locale, t, toggleLocale } = useI18n();
  const { preference, cyclePreference } = useTheme();
  const { phase, client, overview, connectUsbDevice, disconnectDevice } = useAdb();
  const { activeCount, drawerOpen, toggleDrawer } = useTransfers();

  const [about, setAbout] = useState(false);
  const options = useRef<HTMLDivElement>(null);
  const closeOptions = () => options.current?.hidePopover();
  const sectionTitle: Record<AppSection, string> = {
    overview: t.overview.heading,
    files: t.files.heading,
    telemetry: t.telemetry.heading,
    shizuku: t.shizuku.heading,
    apps: t.apps.heading,
  };

  const deviceLabel =
    overview?.model
      ? [overview.brand, overview.model].filter(Boolean).join(' ')
      : client?.transportInfo.usbProductName || client?.transportInfo.serial || t.topbar.connected;

  const themeIcon =
    preference === 'system' ? 'contrast' : preference === 'dark' ? 'dark_mode' : 'light_mode';
  const themeLabel =
    preference === 'system'
      ? t.topbar.themeSystem
      : preference === 'dark'
        ? t.topbar.themeDark
        : t.topbar.themeLight;

  const isBusyPhase = phase === 'selecting' || phase === 'connecting' || phase === 'authorizing';

  return (
    <header className="top-app-bar">
      <div className="top-app-bar__row">
        <div className="top-app-bar__left">
          <h1 className="top-app-bar__title">
            {client ? <>
              <span className="top-app-bar__long">{sectionTitle[activeSection]}</span>
              <span className="top-app-bar__short">{t.nav[activeSection]}</span>
            </> : <><img src="/favicon.svg" alt="" width="30" height="30" />{t.app.name}</>}
          </h1>
          {__LYXII_ENABLE_MOCK__ && client?.transportInfo.isMock ? (
            <span className="chip chip--pill chip--tertiary top-app-bar__mock-chip">
              <Icon name="science" size={14} />
              {t.topbar.mockBadge}
            </span>
          ) : null}
        </div>

        <div className="top-app-bar__actions">
          {/* Desktop Device Cluster (hidden on narrow mobile where ConnectionGate or compact sub-bar handles it) */}
          <div className="top-app-bar__desktop-device">
            {phase === 'connected' ? (
              <div className="device-cluster device-cluster--connected">
                <div
                  className="device-status-pill device-status-pill--connected"
                  data-testid="device-status-pill"
                >
                  <span className="device-status-pill__dot" aria-hidden="true" />
                  <span className="device-status-pill__text">{deviceLabel}</span>
                </div>
                <button
                  type="button"
                  className="device-cluster__btn"
                  aria-label={t.topbar.switchDevice} title={t.topbar.switchDevice}
                  onClick={() => void connectUsbDevice()}
                >
                  <Icon name="swap_horiz" size={18} />
                  <span>{t.topbar.switchDevice}</span>
                </button>
                <button
                  type="button"
                  className="device-cluster__btn"
                  aria-label={t.topbar.disconnect} title={t.topbar.disconnect}
                  onClick={() => void disconnectDevice()}
                >
                  <Icon name="link_off" size={17} />
                  <span>{t.topbar.disconnect}</span>
                </button>
              </div>
            ) : (
              <div className="device-cluster">
                <div
                  className={`device-status-pill ${isBusyPhase ? 'device-status-pill--busy' : ''}`}
                  data-testid="device-status-pill"
                >
                  <span className="device-status-pill__dot" aria-hidden="true" />
                  <span className="device-status-pill__text">
                    {phase === 'authorizing'
                      ? t.topbar.authorizing
                      : isBusyPhase
                        ? t.topbar.connecting
                        : t.topbar.disconnected}
                  </span>
                </div>
                {phase !== 'unsupported' ? (
                  <Button
                    variant="filled"
                    size="sm"
                    icon="usb"
                    disabled={isBusyPhase}
                    onClick={() => void connectUsbDevice()}
                    style={{ height: '40px', marginLeft: '6px' }}
                  >
                    {t.topbar.connectDevice}
                  </Button>
                ) : null}
              </div>
            )}
          </div>

          {/* Mobile-only Transfer Center trigger (since bottom nav omits rail footer) */}
          {client && (
            <IconButton
              icon="swap_vert"
              label={t.nav.transfers}
              tonal
              active={drawerOpen || activeCount > 0}
              onClick={toggleDrawer}
              className="top-app-bar__mobile-transfer"
            />
          )}

          <Button
            variant="surface"
            size="sm"
            icon="translate"
            aria-label={t.topbar.switchLang}
            onClick={toggleLocale}
            data-testid="lang-toggle"
            className="top-app-bar__lang-btn"
          >
            {locale === 'zh-CN' ? 'EN' : '中文'}
          </Button>

          <IconButton
            icon={themeIcon}
            label={themeLabel}
            tonal
            onClick={cyclePreference}
            className="top-app-bar__theme"
            data-testid="theme-toggle"
          />
          <IconButton
            icon="more_vert"
            label={t.topbar.options}
            popoverTarget="workspace-options"
            className={client ? 'options-trigger options-trigger--connected' : 'options-trigger'}
            data-testid="options-trigger"
          />
        </div>
      </div>
      <div id="workspace-options" className="options-sheet" popover="auto" ref={options}
        role="group" aria-label={t.topbar.options}>
        {client && <div className="options-sheet__device" data-testid="mobile-device-strip">
          <strong><span className="device-status-pill__dot" />{deviceLabel}</strong>
          <button type="button" onClick={() => { closeOptions(); void connectUsbDevice(); }}>
            <Icon name="swap_horiz" />{t.topbar.switchDevice}
          </button>
          <button type="button" onClick={() => { closeOptions(); void disconnectDevice(); }}>
            <Icon name="link_off" />{t.topbar.disconnect}
          </button>
        </div>}
        <div className="options-sheet__preferences">
          <button type="button" onClick={toggleLocale} data-testid="compact-lang-toggle">
            <Icon name="translate" />{locale === 'zh-CN' ? 'English' : '简体中文'}
          </button>
          <button type="button" onClick={cyclePreference} data-testid="compact-theme-toggle">
            <Icon name={themeIcon} />{themeLabel}
          </button>
        </div>
        <button type="button" onClick={() => { closeOptions(); setAbout(true); }}>
          <Icon name="info" />{t.topbar.about}
        </button>
      </div>
      <Dialog title={t.topbar.about} open={about} onClose={() => setAbout(false)} icon="info"
        footer={<Button onClick={() => setAbout(false)}>{t.common.close}</Button>}>
        <div className="about-brand">
          <img src="/favicon.svg" alt="" width="44" height="44" />
          <div><strong>Lyxii ADB</strong><br />{t.app.tagline}</div>
        </div>
        <p>{t.app.privacy}</p>
        <p>{t.app.keyNotice}</p>
        <a href={locale === 'zh-CN' ? 'https://lyxii.dev/zh/' : 'https://lyxii.dev/'}
          target="_blank" rel="noopener noreferrer">sulytwelve · Lyxii ↗</a>
        <a href="/notices.txt" target="_blank" rel="noopener noreferrer">{t.app.notices} ↗</a>
      </Dialog>
    </header>
  );
}
