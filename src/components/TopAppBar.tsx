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
          <h1 className="top-app-bar__title">{sectionTitle[activeSection]}</h1>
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
                  onClick={() => void connectUsbDevice()}
                >
                  <Icon name="swap_horiz" size={18} />
                  <span>{t.topbar.switchDevice}</span>
                </button>
                <button
                  type="button"
                  className="device-cluster__btn"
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
          <IconButton
            icon="swap_vert"
            label={t.nav.transfers}
            tonal
            active={drawerOpen || activeCount > 0}
            onClick={toggleDrawer}
            className="top-app-bar__mobile-transfer"
          />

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
            data-testid="theme-toggle"
          />
        </div>
      </div>

      {/* Compact Mobile Connected Device Strip (dedicated second row, never crowds page title) */}
      {phase === 'connected' ? (
        <div className="top-app-bar__mobile-device" data-testid="mobile-device-strip">
          <div className="device-status-pill device-status-pill--connected" style={{ flex: 1, maxWidth: 'none', height: '36px' }}>
            <span className="device-status-pill__dot" aria-hidden="true" />
            <span className="device-status-pill__text">{deviceLabel}</span>
          </div>
          <div className="top-app-bar__mobile-device-actions">
            <IconButton
              icon="swap_horiz"
              label={t.topbar.switchDevice}
              tonal
              size={19}
              onClick={() => void connectUsbDevice()}
              style={{ width: '36px', height: '36px' }}
            />
            <IconButton
              icon="link_off"
              label={t.topbar.disconnect}
              tonal
              size={18}
              onClick={() => void disconnectDevice()}
              style={{ width: '36px', height: '36px' }}
            />
          </div>
        </div>
      ) : null}
    </header>
  );
}
