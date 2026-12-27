import type { AppSection } from '../adb/types';
import { useI18n } from '../i18n';
import { useAdb } from '../state/adb-context';
import { useTheme } from '../state/theme';
import { Button, IconButton } from './Button';
import { Icon } from './Icon';

interface TopAppBarProps {
  activeSection: AppSection;
}

export function TopAppBar({ activeSection }: TopAppBarProps) {
  const { locale, t, toggleLocale } = useI18n();
  const { preference, cyclePreference } = useTheme();
  const { phase, client, overview, connectUsbDevice, disconnectDevice } = useAdb();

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
      <div className="top-app-bar__left">
        <h1 className="top-app-bar__title">{sectionTitle[activeSection]}</h1>
        {client?.transportInfo.isMock ? (
          <span className="chip chip--tertiary">
            <Icon name="science" size={14} />
            {t.topbar.mockBadge}
          </span>
        ) : null}
      </div>

      <div className="top-app-bar__actions">
        <div
          className={`device-status-pill ${
            phase === 'connected'
              ? 'device-status-pill--connected'
              : isBusyPhase
                ? 'device-status-pill--busy'
                : ''
          }`}
          data-testid="device-status-pill"
        >
          <span className="device-status-pill__dot" aria-hidden="true" />
          <span className="device-status-pill__text">
            {phase === 'connected'
              ? deviceLabel
              : phase === 'authorizing'
                ? t.topbar.authorizing
                : isBusyPhase
                  ? t.topbar.connecting
                  : t.topbar.disconnected}
          </span>
        </div>

        {phase === 'connected' ? (
          <>
            <Button
              variant="tonal"
              size="sm"
              icon="swap_horiz"
              onClick={() => void connectUsbDevice()}
            >
              {t.topbar.switchDevice}
            </Button>
            <Button
              variant="outlined"
              size="sm"
              icon="link_off"
              onClick={() => void disconnectDevice()}
            >
              {t.topbar.disconnect}
            </Button>
          </>
        ) : phase !== 'unsupported' ? (
          <Button
            variant="filled"
            size="sm"
            icon="usb"
            disabled={isBusyPhase}
            onClick={() => void connectUsbDevice()}
          >
            {t.topbar.connectDevice}
          </Button>
        ) : null}

        <Button
          variant="text"
          size="sm"
          icon="translate"
          aria-label={t.topbar.switchLang}
          onClick={toggleLocale}
          data-testid="lang-toggle"
        >
          {locale === 'zh-CN' ? 'EN' : '中文'}
        </Button>

        <IconButton
          icon={themeIcon}
          label={themeLabel}
          onClick={cyclePreference}
          data-testid="theme-toggle"
        />
      </div>
    </header>
  );
}
