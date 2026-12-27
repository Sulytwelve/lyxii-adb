import { useState } from 'react';
import { useI18n } from '../i18n';
import { useAdb } from '../state/adb-context';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { Icon } from './Icon';
import { ExpressiveLoader } from './Progress';
import { SegmentedButton } from './SegmentedButton';

export function ConnectionGate() {
  const { t } = useI18n();
  const {
    capability,
    phase,
    error,
    keyStatus,
    connectUsbDevice,
    connectMockDevice,
    setKeyPersistenceMode,
    clearLocalKeys,
  } = useAdb();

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

  return (
    <div className="page-container" data-testid="connection-gate">
      {/* Main Connection Surface */}
      <section className="surface-section" style={{ padding: '28px 30px' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '760px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <span className="chip chip--primary">
              <Icon name="verified_user" size={15} filled />
              {t.app.privacyBadge}
            </span>
          </div>

          {phase === 'unsupported' ? (
            <>
              <h2 className="md-headline-medium">{t.connection.unsupportedTitle}</h2>
              <p className="md-body-medium" style={{ margin: 0, color: 'var(--md-sys-color-on-surface-variant)' }}>
                {capability.reason === 'insecure-context'
                  ? t.connection.insecureContextDesc
                  : t.connection.unsupportedDesc}
              </p>
            </>
          ) : isBusy ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '20px', paddingBlock: '8px' }}>
              <ExpressiveLoader label={t.topbar.connecting} />
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <h2 className="md-headline-small">
                  {phase === 'selecting'
                    ? t.connection.selectingTitle
                    : phase === 'authorizing'
                      ? t.connection.authorizingTitle
                      : t.connection.connectingTitle}
                </h2>
                <p className="md-body-medium" style={{ margin: 0, color: 'var(--md-sys-color-on-surface-variant)' }}>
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
              <h2 className="md-headline-medium">{t.connection.titleDisconnected}</h2>
              <p className="md-body-medium" style={{ margin: 0, color: 'var(--md-sys-color-on-surface-variant)' }}>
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

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', paddingTop: '4px' }}>
            {capability.supported ? (
              <Button
                variant="filled"
                size="lg"
                icon="usb"
                disabled={isBusy}
                onClick={() => void connectUsbDevice()}
                data-testid="connect-usb-btn"
              >
                {t.connection.connectBtn}
              </Button>
            ) : null}

            {connectMockDevice ? (
              <Button
                variant="tonal"
                size="lg"
                icon="science"
                disabled={isBusy}
                onClick={() => void connectMockDevice()}
                data-testid="connect-mock-btn"
              >
                {t.connection.connectMockBtn}
              </Button>
            ) : null}
          </div>
        </div>
      </section>

      {/* ADB RSA Key Storage & Platform Troubleshooting */}
      <div className="overview-grid">
        <section className="surface-section col-span-6">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <Icon name="key" size={22} />
              <h3 className="md-title-large">{t.connection.keySectionTitle}</h3>
            </div>

            <SegmentedButton
              ariaLabel={t.connection.keySectionTitle}
              value={keyStatus.mode}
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

            <div className="spec-item">
              <span className="spec-item__label">{t.connection.keyFingerprint}</span>
              <span className="spec-item__value mono" style={{ fontSize: '0.84rem' }}>
                {keyStatus.fingerprint ?? t.connection.keyNoneGenerated}
              </span>
            </div>

            <div>
              <Button
                variant="outlined"
                size="sm"
                icon="delete_outline"
                disabled={!keyStatus.hasActiveKey && !keyStatus.hasPersistedKey}
                onClick={() => setConfirmClearKey(true)}
              >
                {t.connection.clearKeyBtn}
              </Button>
            </div>
          </div>
        </section>

        <section className="surface-section col-span-6">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <Icon name="help_outline" size={22} />
              <h3 className="md-title-large">{t.connection.troubleshootTitle}</h3>
            </div>
            <ul
              className="md-body-small"
              style={{ margin: 0, paddingLeft: '18px', display: 'flex', flexDirection: 'column', gap: '8px' }}
            >
              <li>{t.connection.troubleshootAndroid}</li>
              <li>{t.connection.troubleshootLocalAdb}</li>
              <li>{t.connection.troubleshootWindows}</li>
              <li>{t.connection.troubleshootLinux}</li>
            </ul>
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
