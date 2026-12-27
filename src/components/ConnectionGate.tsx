import { useState } from 'react';
import { useI18n } from '../i18n';
import { useAdb } from '../state/adb-context';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { Icon } from './Icon';
import { ShapeEmblem } from './M3Shapes';
import { ExpressiveLoader } from './Progress';
import { SegmentedButton } from './SegmentedButton';

export function ConnectionGate() {
  const { t } = useI18n();
  const adb = useAdb();
  const {
    capability,
    phase,
    error,
    keyStatus,
    connectUsbDevice,
    disconnectDevice,
    setKeyPersistenceMode,
    clearLocalKeys,
  } = adb;
  const connectMockDevice = __LYXII_ENABLE_MOCK__ ? adb.connectMockDevice : undefined;

  const [confirmClearKey, setConfirmClearKey] = useState(false);

  const isBusy = phase === 'selecting' || phase === 'connecting' || phase === 'authorizing';

  const errorExplanation = (() => {
    if (!error) return null;
    if (error.code === 'DEVICE_BUSY') {
      return {
        title: t.connection.deviceBusyTitle,
        body: t.connection.deviceBusyHint,
      };
    }
    if (error.code === 'AUTH_FAILED') {
      return {
        title: t.connection.errorTitle,
        body: t.connection.authFailedHint,
      };
    }
    return {
      title: t.connection.errorTitle,
      body: error.detail || error.message,
    };
  })();

  const troubleshootItems = [
    { icon: 'smartphone', text: t.connection.troubleshootAndroid },
    { icon: 'usb_off', text: t.connection.troubleshootLocalAdb },
    { icon: 'desktop_windows', text: t.connection.troubleshootWindows },
    { icon: 'terminal', text: t.connection.troubleshootLinux },
  ];

  return (
    <div className="page-container" data-testid="connection-gate">
      {/* Expressive Hero Connection Tile */}
      <section className="m3-tile m3-tile--primary m3-tile--hero conn-hero">
        <div className="conn-hero__layout">
          <div className="conn-hero__content">
            <div className="conn-hero__eyebrow-row">
              <span
                className="chip chip--pill conn-hero__privacy-chip"
                style={{
                  background: 'color-mix(in srgb, var(--md-sys-color-primary) 16%, transparent)',
                  color: 'inherit',
                }}
              >
                <Icon name="verified_user" size={15} filled />
                <span>{t.app.privacyBadge}</span>
              </span>

              {/* Compact inline emblem on mobile (< 760px), keeping Hero tight and expressive */}
              {!isBusy ? (
                <div className="conn-hero__emblem-compact">
                  <ShapeEmblem
                    shape={phase === 'error' ? 'softBurst' : 'cookie12'}
                    size={52}
                    fill={
                      phase === 'error'
                        ? 'var(--md-sys-color-error-container)'
                        : 'var(--md-sys-color-primary)'
                    }
                    color={
                      phase === 'error'
                        ? 'var(--md-sys-color-on-error-container)'
                        : 'var(--md-sys-color-on-primary)'
                    }
                  >
                    <Icon
                      name={
                        phase === 'unsupported'
                          ? 'browser_not_supported'
                          : phase === 'error'
                            ? 'usb_off'
                            : 'cable'
                      }
                      size={22}
                      filled
                    />
                  </ShapeEmblem>
                </div>
              ) : null}
            </div>

            {phase === 'unsupported' ? (
              <>
                <h2 className="md-display-sm conn-hero__title" style={{ color: 'inherit' }}>
                  {t.connection.unsupportedTitle}
                </h2>
                <p className="md-body-medium conn-hero__desc" style={{ margin: 0, color: 'inherit', opacity: 0.85 }}>
                  {capability.reason === 'insecure-context'
                    ? t.connection.insecureContextDesc
                    : t.connection.unsupportedDesc}
                </p>
              </>
            ) : isBusy ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '16px', paddingBlock: '4px' }}>
                <ExpressiveLoader label={t.topbar.connecting} />
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <h2 className="md-headline-medium conn-hero__title" style={{ color: 'inherit' }}>
                    {phase === 'selecting'
                      ? t.connection.selectingTitle
                      : phase === 'authorizing'
                        ? t.connection.authorizingTitle
                        : t.connection.connectingTitle}
                  </h2>
                  <p className="md-body-medium conn-hero__desc" style={{ margin: 0, color: 'inherit', opacity: 0.86 }}>
                    {phase === 'selecting'
                      ? t.connection.selectingDesc
                      : phase === 'authorizing'
                        ? t.connection.authorizingDesc
                        : t.connection.connectingDesc}
                  </p>
                </div>
              </div>
            ) : (
              <>
                <h2 className="md-display-hero conn-hero__title" style={{ color: 'inherit' }}>
                  {t.connection.titleDisconnected}
                </h2>
                <p className="md-body-medium conn-hero__desc" style={{ margin: 0, color: 'inherit', opacity: 0.85 }}>
                  {t.connection.subtitleDisconnected}
                </p>
              </>
            )}

            {phase === 'error' && errorExplanation ? (
              <div className="notice-banner notice-banner--error" role="alert">
                <Icon name="error" size={20} filled />
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <strong className="md-title-small">{errorExplanation.title}</strong>
                  <span className="md-body-small" style={{ color: 'inherit' }}>
                    {errorExplanation.body}
                  </span>
                </div>
              </div>
            ) : null}

            <div className="conn-hero__actions">
              {isBusy && phase !== 'selecting' ? (
                <Button variant="tonal" onClick={() => void disconnectDevice()}>
                  {t.common.cancel}
                </Button>
              ) : capability.supported ? (
                <Button
                  variant="filled"
                  size="lg"
                  icon="usb"
                  disabled={isBusy}
                  onClick={() => void connectUsbDevice()}
                  data-testid="connect-usb-btn"
                  className="conn-hero__cta"
                >
                  {t.connection.connectBtn}
                </Button>
              ) : null}

              {__LYXII_ENABLE_MOCK__ && connectMockDevice ? (
                <Button
                  variant="tonal"
                  size="lg"
                  icon="science"
                  disabled={isBusy}
                  onClick={() => void connectMockDevice()}
                  data-testid="connect-mock-btn"
                  className="conn-hero__cta"
                >
                  {t.connection.connectMockBtn}
                </Button>
              ) : null}
            </div>
          </div>

          {/* Desktop Expressive Emblem (hidden below 760px where inline compact badge is used) */}
          {!isBusy ? (
            <div className="conn-hero__emblem-desktop">
              <ShapeEmblem
                shape={phase === 'error' ? 'softBurst' : 'cookie12'}
                size={136}
                fill={
                  phase === 'error'
                    ? 'var(--md-sys-color-error-container)'
                    : 'var(--md-sys-color-primary)'
                }
                color={
                  phase === 'error'
                    ? 'var(--md-sys-color-on-error-container)'
                    : 'var(--md-sys-color-on-primary)'
                }
              >
                <Icon
                  name={
                    phase === 'unsupported'
                      ? 'browser_not_supported'
                      : phase === 'error'
                        ? 'usb_off'
                        : 'cable'
                  }
                  size={46}
                  filled
                />
              </ShapeEmblem>
            </div>
          ) : null}
        </div>
      </section>

      {/* Asymmetric Lower Bento: RSA Key Management + Android 16 Grouped Troubleshooting */}
      <div className="bento-grid">
        <section className="m3-tile m3-tile--surface-high col-span-5" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '18px' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <Icon name="key" size={22} filled />
              <h3 className="md-title-large">{t.connection.keySectionTitle}</h3>
            </div>

            <SegmentedButton
              ariaLabel={t.connection.keySectionTitle}
              disabled={isBusy}
              value={keyStatus.mode}
              tone="tonal"
              onChange={(mode) => void setKeyPersistenceMode(mode)}
              options={[
                { value: 'session', label: t.connection.keyModeSession, icon: 'timer' },
                { value: 'persistent', label: t.connection.keyModePersistent, icon: 'save' },
              ]}
            />

            <p className="md-body-small" style={{ margin: 0 }}>
              {keyStatus.mode === 'session'
                ? t.connection.keyModeSessionDesc
                : t.connection.keyModePersistentDesc}
            </p>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div
              style={{
                padding: '12px 14px',
                borderRadius: 'var(--md-sys-shape-corner-large)',
                background: 'var(--md-sys-color-surface-container-low)',
              }}
            >
              <div className="spec-item">
                <span className="spec-item__label">{t.connection.keyFingerprint}</span>
                <span className="spec-item__value mono" style={{ fontSize: '0.82rem' }}>
                  {keyStatus.storageError ? t.connection.storageError : keyStatus.fingerprint ?? t.connection.keyNoneGenerated}
                </span>
              </div>
            </div>

            <div>
              <Button
                variant="outlined"
                size="sm"
                icon="delete_outline"
                disabled={isBusy || (!keyStatus.storageError && !keyStatus.hasActiveKey && !keyStatus.hasPersistedKey)}
                onClick={() => setConfirmClearKey(true)}
              >
                {t.connection.clearKeyBtn}
              </Button>
            </div>
          </div>
        </section>

        <section className="col-span-7" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', paddingInline: '6px' }}>
            <Icon name="help" size={20} />
            <h3 className="md-title-large">{t.connection.troubleshootTitle}</h3>
          </div>
          <div className="m3-group-list">
            {troubleshootItems.map((item) => (
              <div key={item.icon} className="m3-group-item" style={{ display: 'flex', alignItems: 'flex-start', gap: '14px' }}>
                <span
                  style={{
                    width: '34px',
                    height: '34px',
                    borderRadius: 'var(--md-sys-shape-corner-medium)',
                    background: 'var(--md-sys-color-surface-container-high)',
                    color: 'var(--md-sys-color-primary)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <Icon name={item.icon} size={19} />
                </span>
                <span className="md-body-small" style={{ color: 'var(--md-sys-color-on-surface)', paddingTop: '2px' }}>
                  {item.text}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      <Dialog
        open={confirmClearKey}
        title={t.connection.clearKeyConfirmTitle}
        icon="key_off"
        onClose={() => setConfirmClearKey(false)}
        footer={
          <>
            <Button variant="text" onClick={() => setConfirmClearKey(false)}>
              {t.common.cancel}
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirmClearKey(false);
                void clearLocalKeys();
              }}
            >
              {t.connection.clearKeyBtn}
            </Button>
          </>
        }
      >
        <p className="md-body-medium" style={{ margin: 0 }}>
          {t.connection.clearKeyConfirmBody}
        </p>
      </Dialog>
    </div>
  );
}
