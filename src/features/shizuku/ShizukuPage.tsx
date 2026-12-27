import { useCallback, useEffect, useState } from 'react';
import { normalizeAdbError } from '../../adb/errors';
import {
  inspectShizuku,
  SHIZUKU_OFFICIAL_LINKS,
  startShizukuService,
} from '../../adb/services/shizuku';
import type {
  ShizukuInspection,
  ShizukuMethodKind,
  ShizukuStartResult,
} from '../../adb/types';
import { Button } from '../../components/Button';
import { CommandPreview } from '../../components/CommandPreview';
import { Icon } from '../../components/Icon';
import { ExpressiveLoader } from '../../components/Progress';
import { useI18n } from '../../i18n';
import { useAdb } from '../../state/adb-context';
import { useSnackbar } from '../../state/snackbar-context';

export function ShizukuPage() {
  const { t } = useI18n();
  const { client } = useAdb();
  const { showSnackbar } = useSnackbar();

  const [inspection, setInspection] = useState<ShizukuInspection | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedMethod, setSelectedMethod] = useState<ShizukuMethodKind | null>(null);
  const [starting, setStarting] = useState(false);
  const [startResult, setStartResult] = useState<ShizukuStartResult | null>(null);

  const runInspect = useCallback(async () => {
    if (!client) return;
    setLoading(true);
    try {
      const result = await inspectShizuku(client);
      setInspection(result);
      setSelectedMethod((prev) => {
        if (prev && result.candidates.some((c) => c.kind === prev && c.available)) {
          return prev;
        }
        return result.recommendedMethod;
      });
    } catch (err) {
      showSnackbar(normalizeAdbError(err).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [client, showSnackbar]);

  const sessionId = client?.transportInfo.sessionId ?? null;
  useEffect(() => {
    if (!sessionId) return;
    setStartResult(null);
    void runInspect();
  }, [sessionId, runInspect]);

  if (!client) {
    return null;
  }

  const activeCandidate =
    inspection?.candidates.find((c) => c.kind === selectedMethod && c.available) ?? null;

  const handleStart = async () => {
    if (!activeCandidate) return;
    setStarting(true);
    try {
      const res = await startShizukuService(client, activeCandidate);
      setStartResult(res);
      await runInspect();
    } catch (err) {
      showSnackbar(normalizeAdbError(err).message, 'error');
    } finally {
      setStarting(false);
    }
  };

  const serviceStatusLabel = (() => {
    if (!inspection) return t.common.unavailable;
    if (inspection.serviceRunning === true) {
      return inspection.servicePid
        ? `${t.shizuku.serviceRunning} (PID ${inspection.servicePid})`
        : t.shizuku.serviceRunning;
    }
    if (inspection.serviceRunning === false) {
      return t.shizuku.serviceStopped;
    }
    return t.shizuku.serviceUnknown;
  })();

  return (
    <div className="page-container" data-testid="shizuku-page">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        <p className="md-body-medium" style={{ margin: 0, color: 'var(--md-sys-color-on-surface-variant)' }}>
          {t.shizuku.subtitle}
        </p>
        <Button
          variant="tonal"
          size="sm"
          icon="refresh"
          disabled={loading || starting}
          onClick={() => void runInspect()}
        >
          {t.common.refresh}
        </Button>
      </div>

      {loading && !inspection ? (
        <div
          className="surface-section"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '14px', padding: '48px' }}
        >
          <ExpressiveLoader label={t.common.loading} />
          <span className="md-body-medium">{t.common.loading}</span>
        </div>
      ) : inspection && !inspection.installed ? (
        <section className="surface-section">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <Icon name="info" size={24} />
              <h2 className="md-title-large">{t.shizuku.notInstalledTitle}</h2>
            </div>
            <p className="md-body-medium" style={{ margin: 0 }}>
              {t.shizuku.notInstalledDesc}
            </p>
          </div>
        </section>
      ) : inspection ? (
        <>
          {/* Shizuku Status Summary */}
          <section className="surface-section">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <Icon name="bolt" size={24} filled />
                <h2 className="md-title-large">Shizuku ({inspection.packageName})</h2>
              </div>
              <span
                className={`chip ${
                  inspection.serviceRunning === true
                    ? 'chip--success'
                    : inspection.serviceRunning === false
                      ? 'chip--neutral'
                      : 'chip--warning'
                }`}
                data-testid="shizuku-service-badge"
              >
                {serviceStatusLabel}
              </span>
            </div>

            <div className="spec-list">
              <div className="spec-item">
                <span className="spec-item__label">{t.shizuku.installedLabel}</span>
                <span className="spec-item__value mono">
                  {inspection.versionName
                    ? `${inspection.versionName}${inspection.versionCode ? ` (${inspection.versionCode})` : ''}`
                    : t.common.unavailable}
                </span>
              </div>
              <div className="spec-item">
                <span className="spec-item__label">{t.shizuku.serviceStatusLabel}</span>
                <span className="spec-item__value">{serviceStatusLabel}</span>
              </div>
              <div className="spec-item" style={{ gridColumn: '1 / -1' }}>
                <span className="spec-item__label">{t.shizuku.apkPathLabel}</span>
                <span className="spec-item__value mono" style={{ fontSize: '0.82rem' }}>
                  {inspection.apkPath ?? t.common.unavailable}
                </span>
              </div>
            </div>
          </section>

          {/* Startup Method Selection & Execution */}
          <section className="surface-section" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <h3 className="md-title-large">{t.shizuku.methodTitle}</h3>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {inspection.candidates.map((cand) => {
                const isSelected = selectedMethod === cand.kind && cand.available;
                return (
                  <label
                    key={cand.kind}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '12px',
                      padding: '14px 16px',
                      borderRadius: 'var(--md-sys-shape-corner-large)',
                      background: isSelected
                        ? 'var(--md-sys-color-primary-container)'
                        : 'var(--md-sys-color-surface-container-lowest)',
                      color: isSelected
                        ? 'var(--md-sys-color-on-primary-container)'
                        : 'var(--md-sys-color-on-surface)',
                      border: `1px solid ${
                        isSelected
                          ? 'var(--md-sys-color-primary)'
                          : 'var(--md-sys-color-outline-variant)'
                      }`,
                      opacity: cand.available ? 1 : 0.55,
                      cursor: cand.available ? 'pointer' : 'not-allowed',
                    }}
                  >
                    <input
                      type="radio"
                      name="shizuku-method"
                      disabled={!cand.available}
                      checked={isSelected}
                      onChange={() => setSelectedMethod(cand.kind)}
                      style={{ marginTop: '3px' }}
                    />
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                      <strong className="md-title-small">
                        {cand.kind === 'libshizuku'
                          ? t.shizuku.methodNativeTitle
                          : t.shizuku.methodScriptTitle}
                      </strong>
                      <span className="md-body-small" style={{ color: 'inherit', opacity: 0.85 }}>
                        {cand.available
                          ? cand.kind === 'libshizuku'
                            ? t.shizuku.methodNativeDesc
                            : t.shizuku.methodScriptDesc
                          : `${t.shizuku.methodUnavailable}${cand.reason ? ` — ${cand.reason}` : ''}`}
                      </span>
                    </div>
                  </label>
                );
              })}
            </div>

            {activeCandidate ? <CommandPreview command={activeCandidate.commandPreview} /> : null}

            <div>
              <Button
                variant="filled"
                size="lg"
                icon="play_arrow"
                disabled={!activeCandidate || starting}
                onClick={() => void handleStart()}
                data-testid="shizuku-start-btn"
              >
                {starting ? t.shizuku.startingBtn : t.shizuku.startBtn}
              </Button>
            </div>

            {startResult ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <strong className="md-title-small">{t.shizuku.outputTitle}</strong>
                  {startResult.exitCode !== null ? (
                    <span
                      className={`chip ${
                        startResult.exitCode === 0 ? 'chip--success' : 'chip--error'
                      }`}
                    >
                      {t.shizuku.exitCode}: {startResult.exitCode}
                    </span>
                  ) : null}
                </div>
                <pre className="terminal-output" data-testid="shizuku-output">
                  {[startResult.stdout.trim(), startResult.stderr.trim()]
                    .filter(Boolean)
                    .join('\n') || '(no output)'}
                </pre>
              </div>
            ) : null}
          </section>
        </>
      ) : null}

      {/* Reboot Reminder & Official Resources */}
      <div className="notice-banner notice-banner--info">
        <Icon name="restart_alt" size={20} />
        <span>{t.shizuku.rebootReminder}</span>
      </div>

      <section className="surface-section">
        <h3 className="md-title-medium" style={{ marginBottom: '12px' }}>
          {t.shizuku.officialLinksTitle}
        </h3>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <a
            href={SHIZUKU_OFFICIAL_LINKS.releases}
            target="_blank"
            rel="noopener noreferrer"
            className="md-btn md-btn--tonal md-btn--sm"
          >
            <Icon name="download" size={17} />
            {t.shizuku.linkReleases}
          </a>
          <a
            href={SHIZUKU_OFFICIAL_LINKS.setupGuide}
            target="_blank"
            rel="noopener noreferrer"
            className="md-btn md-btn--outlined md-btn--sm"
          >
            <Icon name="menu_book" size={17} />
            {t.shizuku.linkGuide}
          </a>
          <a
            href={SHIZUKU_OFFICIAL_LINKS.repo}
            target="_blank"
            rel="noopener noreferrer"
            className="md-btn md-btn--outlined md-btn--sm"
          >
            <Icon name="code" size={17} />
            {t.shizuku.linkRepo}
          </a>
        </div>
      </section>
    </div>
  );
}
