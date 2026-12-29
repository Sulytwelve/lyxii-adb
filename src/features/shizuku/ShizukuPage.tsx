import { useCallback, useEffect, useRef, useState } from 'react';
import { normalizeAdbError } from '../../adb/errors';
import {
  inspectShizuku,
  starters,
  startShizukuService,
} from '../../adb/services/shizuku';
import type {
  StarterId,
  ShizukuInspection,
  ShizukuMethodKind,
  ShizukuStartResult,
} from '../../adb/types';
import { Button, IconButton } from '../../components/Button';
import { CommandPreview } from '../../components/CommandPreview';
import { Dialog } from '../../components/Dialog';
import { Icon } from '../../components/Icon';
import { ShapeEmblem } from '../../components/M3Shapes';
import { ExpressiveLoader } from '../../components/Progress';
import { useI18n } from '../../i18n';
import { useAdb } from '../../state/adb-context';
import { useSnackbar } from '../../state/snackbar-context';

export function ShizukuPage() {
  const { t, fmt } = useI18n();
  const [project, setProject] = useState<StarterId>('shizuku');
  const target = starters[project];
  const labels = { name: target.name, pkg: target.packageName, binary: target.binary };
  const { client, overview } = useAdb();
  const { showSnackbar } = useSnackbar();

  const [inspection, setInspection] = useState<ShizukuInspection | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedMethod, setSelectedMethod] = useState<ShizukuMethodKind | null>(null);
  const [starting, setStarting] = useState(false);
  const [startResult, setStartResult] = useState<ShizukuStartResult | null>(null);

  const sequence = useRef(0);
  const [confirmScript, setConfirmScript] = useState(false);
  const runInspect = useCallback(async () => {
    if (!client) return;
    const seq = ++sequence.current;
    setLoading(true);
    try {
      const result = await inspectShizuku(client, project);
      if (seq !== sequence.current) return;
      setInspection(result);
      setSelectedMethod((prev) => {
        if (prev && result.candidates.some((c) => c.kind === prev && c.available)) {
          return prev;
        }
        return result.recommendedMethod;
      });
    } catch (err) {
      if (seq !== sequence.current) return;
      setInspection(null);
      showSnackbar(normalizeAdbError(err).message, 'error');
    } finally {
      if (seq === sequence.current) setLoading(false);
    }
  }, [client, project, showSnackbar]);

  const sessionId = client?.transportInfo.sessionId ?? null;
  useEffect(() => {
    if (!sessionId) return;
    setStartResult(null);
    void runInspect();
    return () => { sequence.current++; };
  }, [sessionId, runInspect]);

  if (!client) {
    return null;
  }

  const activeCandidate =
    inspection?.candidates.find((c) => c.kind === selectedMethod && c.available) ?? null;

  const handleStart = async () => {
    if (!activeCandidate || starting || loading || activeCandidate.project !== project) return;
    const seq = sequence.current;
    setConfirmScript(false);
    setStartResult(null);
    setStarting(true);
    try {
      const res = await startShizukuService(client, activeCandidate);
      if (seq !== sequence.current) return;
      setStartResult(res);
      await runInspect();
    } catch (err) {
      if (seq !== sequence.current) return;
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

  const isRunning = inspection?.serviceRunning === true;

  return (
    <div className="page-container" data-testid="shizuku-page">
      <section className="starter-picker">
        <div role="group" aria-label={t.shizuku.choose}>
          {(Object.keys(starters) as StarterId[]).map(id => (
            <button type="button" key={id} data-testid={'starter-' + id}
              aria-pressed={id === project} disabled={starting}
              onClick={() => {
                if (id === project) return;
                sequence.current++;
                setInspection(null);
                setStartResult(null);
                setSelectedMethod(null);
                setLoading(true);
                setProject(id);
              }}>
              {id === project && <Icon name="check" size={18} />}
              {starters[id].name}
            </button>
          ))}
        </div>
        <p className="md-body-small">
          {project === 'shizuku' || project === 'next'
            ? t.shizuku.sharedPackage
            : fmt(t.shizuku.usbGuide, labels)}
        </p>
      </section>
      <Dialog open={confirmScript} title={t.shizuku.methodScriptTitle} onClose={() => setConfirmScript(false)}
        footer={<>
          <Button variant="text" onClick={() => setConfirmScript(false)}>{t.common.cancel}</Button>
          <Button variant="danger" onClick={() => void handleStart()}>{t.common.confirm}</Button>
        </>}>
        <p>{t.shizuku.scriptWarning}</p>
        <p>{overview?.model ?? client.transportInfo.usbProductName} · User 0</p>
        {activeCandidate && <CommandPreview command={activeCandidate.commandPreview} />}
      </Dialog>
      {!inspection && !loading ? (
        <div role="alert" className="notice-banner notice-banner--error">
          <Icon name="error" size={20} />{t.common.loadFailed}
          <Button variant="text" size="sm" onClick={() => void runInspect()}>{t.common.retry}</Button>
        </div>
      ) : loading && !inspection ? (
        <div
          className="m3-tile m3-tile--hero"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '16px', padding: '56px' }}
        >
          <ExpressiveLoader label={t.common.loading} />
          <span className="md-title-large">{t.common.loading}</span>
        </div>
      ) : inspection && !inspection.installed ? (
        <section className="m3-tile m3-tile--surface-high m3-tile--hero" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
            <h2 className="md-headline-medium">{fmt(t.shizuku.notInstalledTitle, labels)}</h2>
            <IconButton icon="refresh" label={t.common.refresh} tonal onClick={() => void runInspect()} />
          </div>
          <p className="md-body-medium" style={{ margin: 0 }}>
            {fmt(t.shizuku.notInstalledDesc, labels)}
          </p>
        </section>
      ) : inspection ? (
        <>
          {/* Step 1: Expressive Hero Service Status Tile */}
          <section
            className={`m3-tile m3-tile--hero ${isRunning ? 'm3-tile--secondary' : 'm3-tile--surface-high'}`}
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '24px', flexWrap: 'wrap' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '20px', flex: '1 1 360px' }}>
              <ShapeEmblem
                shape={isRunning ? 'cookie12' : 'clover4'}
                size={84}
                fill={
                  isRunning
                    ? 'var(--md-sys-color-secondary)'
                    : 'var(--md-sys-color-surface-container-highest)'
                }
                color={
                  isRunning
                    ? 'var(--md-sys-color-on-secondary)'
                    : 'var(--md-sys-color-on-surface-variant)'
                }
              >
                <Icon name="bolt" size={38} filled={isRunning} />
              </ShapeEmblem>

              <div className="shizuku-hero__info">
                <div className="shizuku-hero__title-row">
                  <h2 className="md-display-sm" style={{ color: 'inherit' }}>
                    {target.name}
                  </h2>
                  <span
                    className={`chip chip--pill ${
                      isRunning
                        ? ''
                        : inspection.serviceRunning === false
                          ? 'chip--neutral'
                          : 'chip--warning'
                    }`}
                    style={
                      isRunning
                        ? {
                            background: 'var(--md-sys-color-secondary)',
                            color: 'var(--md-sys-color-on-secondary)',
                          }
                        : undefined
                    }
                    data-testid="shizuku-service-badge"
                  >
                    {serviceStatusLabel}
                  </span>
                </div>
                {inspection.versionName || inspection.versionCode ? (
                  <div className="shizuku-hero__version-row" data-testid="shizuku-version-row">
                    {inspection.versionName ? (
                      <span
                        className={`shizuku-hero__version-pill mono ${isRunning ? 'shizuku-hero__version-pill--running' : ''}`}
                        data-testid="shizuku-version"
                      >
                        v{inspection.versionName}
                      </span>
                    ) : null}
                    {inspection.versionCode ? (
                      <span className="shizuku-hero__version-code mono">
                        Build {inspection.versionCode}
                      </span>
                    ) : null}
                  </div>
                ) : null}
                <div className="shizuku-hero__meta mono md-body-small" data-testid="shizuku-package">
                  <span>{inspection.packageName}</span>
                  <span aria-hidden="true">·</span>
                  <span>User 0</span>
                </div>
                <div className="shizuku-hero__meta md-body-small">
                  <code>{target.process}</code>
                  {target.process === 'shizuku_server' && <span>{t.shizuku.sharedProcess}</span>}
                </div>
                {inspection.apkPath ? (
                  <div className="shizuku-hero__path mono md-label-small">
                    {inspection.apkPath}
                  </div>
                ) : null}
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <IconButton
                icon="refresh"
                label={t.common.refresh}
                disabled={loading || starting}
                onClick={() => void runInspect()}
                style={{
                  background: 'color-mix(in srgb, currentColor 10%, transparent)',
                  color: 'inherit',
                }}
              />
              <Button
                variant="filled"
                size="lg"
                icon="play_arrow"
                disabled={!activeCandidate || starting || loading}
                onClick={() => activeCandidate?.kind === 'start-sh' ? setConfirmScript(true) : void handleStart()}
                data-testid="shizuku-start-btn"
              >
                {starting ? t.shizuku.startingBtn : fmt(t.shizuku.startBtn, labels)}
              </Button>
            </div>
          </section>

          {/* Step 2: Grouped Method Selector + Transparent Command Preview */}
          <div className="bento-grid">
            <section className="col-span-6" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <h3 className="md-title-large" style={{ paddingInline: '6px' }}>
                {t.shizuku.methodTitle}
              </h3>

              <div className="m3-group-list">
                {inspection.candidates.map((cand) => {
                  const isSelected = selectedMethod === cand.kind && cand.available;
                  return (
                    <label
                      key={cand.kind}
                      className={`m3-group-item ${cand.available ? 'm3-group-item--interactive' : ''} ${
                        isSelected ? 'm3-group-item--selected' : ''
                      }`}
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: '12px',
                        opacity: cand.available ? 1 : 0.48,
                        cursor: cand.available ? 'pointer' : 'not-allowed',
                      }}
                    >
                      <input
                        type="radio"
                        name="shizuku-method"
                        disabled={!cand.available || starting || loading}
                        checked={isSelected}
                        onChange={() => setSelectedMethod(cand.kind)}
                        style={{ marginTop: '4px' }}
                      />
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        <strong className="md-title-small">
                          {cand.kind === 'native'
                            ? fmt(t.shizuku.methodNativeTitle, labels)
                            : t.shizuku.methodScriptTitle}
                        </strong>
                        <span className="md-body-small" style={{ color: 'inherit', opacity: 0.86 }}>
                          {cand.available
                            ? cand.kind === 'native'
                              ? fmt(t.shizuku.methodNativeDesc, labels)
                              : t.shizuku.methodScriptDesc
                            : t.shizuku.methodUnavailable}
                        </span>
                      </div>
                    </label>
                  );
                })}
              </div>
            </section>

            {/* Step 3: Command Preview & Live Output Console */}
            <section className="col-span-6" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {activeCandidate ? <CommandPreview command={activeCandidate.commandPreview} /> : null}

              {startResult ? (
                <div className="m3-tile" style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
                    <strong className="md-title-small">{t.shizuku.outputTitle}</strong>
                    {startResult.exitCode !== null ? (
                      <span
                        className={`chip chip--pill ${
                          startResult.verifiedSuccess ? 'chip--success' : 'chip--error'
                        }`}
                      >
                        {t.shizuku.exitCode}: {startResult.exitCode}
                      </span>
                    ) : null}
                  </div>
                  <span role="status">{startResult.verifiedSuccess ? t.shizuku.startVerified : t.shizuku.startUnconfirmed}</span>
                  <pre className="terminal-output" data-testid="shizuku-output">
                    {[startResult.stdout.trim(), startResult.stderr.trim()]
                      .filter(Boolean)
                      .join('\n') || '(no output)'}
                  </pre>
                </div>
              ) : (
                <div className="m3-tile" style={{ padding: '18px 20px' }}>
                  <p className="md-body-small" style={{ margin: 0 }}>
                    {fmt(t.shizuku.subtitle, labels)}
                  </p>
                </div>
              )}
            </section>
          </div>
        </>
      ) : null}

      {/* Reboot Reminder & Official Resource Pills */}
      <div className="m3-group-list">
        <div className="m3-group-item" style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <Icon name="restart_alt" size={20} />
          <span className="md-body-small" style={{ color: 'var(--md-sys-color-on-surface)' }}>
            {t.shizuku.rebootReminder}
          </span>
        </div>
        <div
          className="m3-group-item"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}
        >
          <span className="md-title-small">{t.shizuku.officialLinksTitle}</span>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <a
              href={target.repo + '/releases'}
              target="_blank"
              rel="noopener noreferrer"
              className="md-btn md-btn--tonal md-btn--sm"
            >
              <Icon name="download" size={16} />
              {fmt(t.shizuku.linkReleases, labels)}
            </a>
            {project === 'shizuku' && <a
              href="https://shizuku.rikka.app/guide/setup/"
              target="_blank"
              rel="noopener noreferrer"
              className="md-btn md-btn--surface md-btn--sm"
            >
              <Icon name="menu_book" size={16} />
              {t.shizuku.linkGuide}
            </a>}
            <a
              href={target.repo}
              target="_blank"
              rel="noopener noreferrer"
              className="md-btn md-btn--surface md-btn--sm"
            >
              <Icon name="code" size={16} />
              {fmt(t.shizuku.linkRepo, labels)}
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
