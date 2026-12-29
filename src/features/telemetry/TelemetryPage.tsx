import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { normalizeAdbError } from '../../adb/errors';
import {
  readPackageVersion,
  previewPackageActionCommand,
  type PackageActionKind,
} from '../../adb/services/packages';
import {
  actionError, diagnosticReport, runTelemetryAction, type TelemetryOutcome, type TelemetryRequest,
} from '../../adb/services/telemetry-action';
import {
  scanTelemetryComponents,
  type TelemetryMatchRecord,
  type TelemetryScanResult,
} from '../../adb/services/telemetry';
import type { AppSection, PackageInstallState } from '../../adb/types';
import { Button } from '../../components/Button';
import { CommandPreview } from '../../components/CommandPreview';
import { Dialog } from '../../components/Dialog';
import { Icon } from '../../components/Icon';
import { ExpressiveLoader } from '../../components/Progress';
import { SegmentedButton } from '../../components/SegmentedButton';
import { useI18n } from '../../i18n';
import type { CarrierId, VerificationStatus } from '../../rules/schema';
import { useAdb } from '../../state/adb-context';
import { useSnackbar } from '../../state/snackbar-context';

interface TelemetryPageProps {
  onNavigate?: (section: AppSection) => void;
}

export function TelemetryPage({ onNavigate }: TelemetryPageProps) {
  const { locale, t, fmt } = useI18n();
  const { client, overview, selectedUserId, setSelectedUserId } = useAdb();
  const { showSnackbar } = useSnackbar();

  const [scanResult, setScanResult] = useState<TelemetryScanResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'matched' | 'all'>('matched');
  const [expandedRuleIds, setExpandedRuleIds] = useState<Set<string>>(new Set());

  const [pendingAction, setPendingAction] = useState<TelemetryRequest | null>(null);
  const [executing, setExecuting] = useState(false);
  const [lastResult, setLastResult] = useState<TelemetryOutcome | null>(null);
  const operation = useRef(0);

  const sequence = useRef(0);
  const runScan = useCallback(async () => {
    if (!client) return;
    const seq = ++sequence.current;
    setLoading(true);
    try {
      const result = await scanTelemetryComponents(client, overview, selectedUserId);
      if (seq !== sequence.current) return;
      setScanResult(result);
    } catch (err) {
      if (seq !== sequence.current) return;
      setScanResult(null);
      showSnackbar(normalizeAdbError(err).message, 'error');
    } finally {
      if (seq === sequence.current) setLoading(false);
    }
  }, [client, overview, selectedUserId, showSnackbar]);

  const sessionId = client?.transportInfo.sessionId ?? null;
  useEffect(() => {
    if (!sessionId) return;
    void runScan();
    return () => { sequence.current++; };
  }, [sessionId, selectedUserId, runScan]);

  useEffect(() => {
    setPendingAction(null);
    setLastResult(null);
    setExecuting(false);
    return () => { operation.current++; };
  }, [sessionId, selectedUserId]);

  const stats = useMemo(() => {
    const matched = scanResult?.matchedRecords ?? [];
    return {
      installed: matched.filter((r) => r.state === 'installed').length,
      disabled: matched.filter((r) => r.state === 'disabled').length,
      uninstalled: matched.filter((r) => r.state === 'uninstalled_for_user').length,
      protectedCount: matched.filter((r) => r.rule.protectedByRom && r.state !== 'not_installed')
        .length,
    };
  }, [scanResult]);

  if (!client) {
    return null;
  }

  const stateLabel = (state: PackageInstallState): string => {
    switch (state) {
      case 'installed':
        return t.telemetry.stateInstalled;
      case 'disabled':
        return t.telemetry.stateDisabled;
      case 'uninstalled_for_user':
        return t.telemetry.stateUninstalled;
      case 'not_installed':
        return t.telemetry.stateNotInstalled;
    }
  };

  const stateChipClass = (state: PackageInstallState): string => {
    switch (state) {
      case 'installed':
        return 'chip--tertiary';
      case 'disabled':
        return 'chip--secondary';
      case 'uninstalled_for_user':
        return 'chip--success';
      case 'not_installed':
        return 'chip--neutral';
    }
  };

  const verificationLabel = (status: VerificationStatus): string => {
    switch (status) {
      case 'method_dependent':
        return t.telemetry.methodDependent;
      case 'verified_adb':
        return t.telemetry.verificationVerified;
      case 'verified_protected_rom':
        return t.telemetry.verificationProtected;
      case 'verified_disable_only':
        return t.telemetry.verificationDisableOnly;
      case 'unverified':
        return t.telemetry.verificationUnverified;
    }
  };

  const carrierLabel = (carrier: CarrierId): string => {
    switch (carrier) {
      case 'china_mobile':
        return t.telemetry.carrierMobile;
      case 'china_telecom':
        return t.telemetry.carrierTelecom;
      case 'china_unicom':
        return t.telemetry.carrierUnicom;
    }
  };

  const actionLabel = (action: PackageActionKind): string => {
    switch (action) {
      case 'uninstall_user':
        return t.telemetry.actionUninstall;
      case 'disable_user':
        return t.telemetry.actionDisable;
      case 'enable_user':
        return t.telemetry.actionEnable;
      case 'restore_existing':
        return t.telemetry.actionRestore;
    }
  };

  const toggleDetails = (ruleId: string) => {
    setExpandedRuleIds((prev) => {
      const next = new Set(prev);
      if (next.has(ruleId)) {
        next.delete(ruleId);
      } else {
        next.add(ruleId);
      }
      return next;
    });
  };

  const beginAction = async (record: TelemetryMatchRecord, action: PackageActionKind) => {
    if (executing || scanResult?.userId !== selectedUserId) return;
    const id = ++operation.current;
    const request = { record, action, userId: selectedUserId };
    setLastResult(null);
    setPendingAction(request);
    if (action !== 'uninstall_user') return;
    try {
      const versionCode = await readPackageVersion(client, record.rule.packageName, selectedUserId);
      if (id !== operation.current) return;
      if (versionCode) {
        setPendingAction({ ...request, versionCode });
        return;
      }
      setPendingAction(null);
      setLastResult({ ...request, issue: 'versionUnknown', stage: 'precheck', stateAfter: null });
    } catch (err) {
      if (id !== operation.current) return;
      setPendingAction(null);
      setLastResult({ ...request, issue: actionError(err, 'versionUnknown'), stage: 'precheck', stateAfter: null });
    }
  };
  const cancelAction = () => {
    if (executing) return;
    operation.current++;
    setPendingAction(null);
  };
  const readingVersion = pendingAction?.action === 'uninstall_user' && !pendingAction.versionCode;
  const confirmAndRunAction = async () => {
    if (!pendingAction || executing || readingVersion || pendingAction.userId !== selectedUserId) return;
    const id = ++operation.current;
    setExecuting(true);
    const result = await runTelemetryAction(client, pendingAction);
    if (id !== operation.current) return;
    setPendingAction(null);
    setLastResult(result);
    await runScan();
    if (id === operation.current) setExecuting(false);
  };

  const disableTarget = lastResult?.action === 'uninstall_user' && lastResult.issue &&
    lastResult.stateAfter === 'installed' && !loading && !executing &&
    scanResult?.userId === lastResult.userId && scanResult.allCatalogRecords.find(r =>
      r.rule.id === lastResult.record.rule.id && r.state === 'installed' &&
      r.rule.supportedActions.includes('disable_user'));

  const records =
    tab === 'matched' ? (scanResult?.matchedRecords ?? []) : (scanResult?.allCatalogRecords ?? []);
  const deviceSummary =
    [overview?.brand, overview?.model].filter(Boolean).join(' ') || client.transportInfo.serial;
  const users = overview?.users ?? [
    { id: selectedUserId, name: `User ${selectedUserId}`, running: true },
  ];

  return (
    <div className="page-container" data-testid="telemetry-page">
      {/* Expressive At-a-Glance Summary Strip */}
      <div className="telemetry-stats-strip">
        <div
          className="telemetry-stat-pill"
          style={{
            background: 'var(--md-sys-color-tertiary-container)',
            color: 'var(--md-sys-color-on-tertiary-container)',
          }}
        >
          <span className="md-label-medium" style={{ opacity: 0.84 }}>
            {t.telemetry.stateInstalled}
          </span>
          <span className="md-display-sm tabular">{stats.installed}</span>
        </div>
        <div
          className="telemetry-stat-pill"
          style={{
            background: 'var(--md-sys-color-secondary-container)',
            color: 'var(--md-sys-color-on-secondary-container)',
          }}
        >
          <span className="md-label-medium" style={{ opacity: 0.84 }}>
            {t.telemetry.stateDisabled}
          </span>
          <span className="md-display-sm tabular">{stats.disabled}</span>
        </div>
        <div
          className="telemetry-stat-pill"
          style={{
            background: 'var(--lyxii-color-success-container)',
            color: 'var(--lyxii-color-on-success-container)',
          }}
        >
          <span className="md-label-medium" style={{ opacity: 0.84 }}>
            {t.telemetry.stateUninstalled}
          </span>
          <span className="md-display-sm tabular">{stats.uninstalled}</span>
        </div>
        <div
          className="telemetry-stat-pill"
          style={{
            background: 'var(--md-sys-color-surface-container-high)',
            color: 'var(--md-sys-color-on-surface)',
          }}
        >
          <span className="md-label-medium" style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
            {t.telemetry.verificationProtected}
          </span>
          <span className="md-display-sm tabular">{stats.protectedCount}</span>
        </div>
      </div>

      {/* Targeted OEM Protection Callout — restrained tonal surface, no visual overload */}
      {scanResult?.hasProtectedOemNotice ? (
        <details className="protection-note" data-testid="oem-protection-notice">
          <summary><Icon name="shield" size={18} filled />{t.telemetry.protectedOemBannerTitle}
            <Icon name="expand_more" size={20} /></summary>
          <p className="md-body-small" style={{ margin: 0, color: 'var(--md-sys-color-on-surface)' }}>
            {t.telemetry.protectedOemBannerBody}
          </p>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', paddingTop: '2px' }}>
            {onNavigate ? (
              <Button variant="tonal" size="sm" icon="bolt" onClick={() => onNavigate('shizuku')}>
                {t.nav.shizuku}
              </Button>
            ) : null}
            <a
              href="https://github.com/Eynnzerr/TelemetryCleaner"
              target="_blank"
              rel="noopener noreferrer"
              className="md-btn md-btn--surface md-btn--sm"
            >
              TelemetryCleaner
            </a>
            <a
              href="https://github.com/iamr0s/Dhizuku"
              target="_blank"
              rel="noopener noreferrer"
              className="md-btn md-btn--surface md-btn--sm"
            >
              Dhizuku
            </a>
          </div>
        </details>
      ) : null}

      {/* Controls Row: Connected Button Group + User Selector + Refresh */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        <SegmentedButton
          ariaLabel="Telemetry scope"
          value={tab}
          onChange={setTab}
          options={[
            {
              value: 'matched',
              label: `${t.telemetry.tabMatched} (${scanResult?.matchedRecords.length ?? 0})`,
              icon: 'filter_list',
            },
            {
              value: 'all',
              label: `${t.telemetry.tabAll} (${scanResult?.allCatalogRecords.length ?? 0})`,
              icon: 'menu_book',
            },
          ]}
        />

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <select
            className="md-select-pill"
            aria-label={t.common.targetUser}
            value={selectedUserId}
            onChange={(e) => setSelectedUserId(Number.parseInt(e.target.value, 10))}
          >
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                User {u.id} ({u.name})
              </option>
            ))}
          </select>
          <Button
            variant="surface"
            size="sm"
            icon="refresh"
            disabled={loading}
            onClick={() => void runScan()}
            style={{ height: '38px' }}
          >
            {t.common.refresh}
          </Button>
        </div>
      </div>

      {/* Rules in Android 16 Expressive Grouped List */}
      {loading && !scanResult ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '14px',
            padding: '56px',
          }}
        >
          <ExpressiveLoader label={t.common.loading} />
          <span className="md-title-medium">{t.common.loading}</span>
        </div>
      ) : !scanResult ? (
        <div role="alert" className="notice-banner notice-banner--error">
          <Icon name="error" size={20} />{t.common.loadFailed}
          <Button variant="text" size="sm" onClick={() => void runScan()}>{t.common.retry}</Button>
        </div>
      ) : records.length === 0 ? (
        <p role="status">{t.common.noResults}</p>
      ) : (
        <div className="m3-group-list">
          {records.map((record) => {
            const { rule, state } = record;
            const expanded = expandedRuleIds.has(rule.id);

            const canUninstall =
              (state === 'installed' || state === 'disabled') &&
              rule.supportedActions.includes('uninstall_user');
            const canDisable =
              state === 'installed' && rule.supportedActions.includes('disable_user');
            const canEnable =
              state === 'disabled' && rule.supportedActions.includes('enable_user');
            const canRestore =
              record.isSystem === true && state === 'uninstalled_for_user' &&
              rule.supportedActions.includes('restore_existing');

            return (
              <article
                key={rule.id}
                className="m3-group-item m3-group-item--interactive"
                data-testid={`telemetry-rule-${rule.id}`}
              >
                <div className="list-entry">
                  <div className="list-entry__main">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <h3 className="md-title-large">{rule.componentName[locale]}</h3>
                      <span className={`chip chip--pill ${stateChipClass(state)}`}>
                        {stateLabel(state)}
                      </span>
                      {rule.protectedByRom ? (
                        <span className="chip chip--pill chip--error">
                          {verificationLabel(rule.verificationStatus)}
                        </span>
                      ) : (
                        <span className="chip chip--neutral">
                          {verificationLabel(rule.verificationStatus)}
                        </span>
                      )}
                      <span className="chip chip--neutral">{rule.vendorLabel[locale]}</span>
                      {rule.carriers.map((c) => (
                        <span key={c} className="chip chip--primary">
                          {carrierLabel(c)}
                        </span>
                      ))}
                      {record.matchReason === 'cross_vendor' ? (
                        <span className="chip chip--secondary">{t.telemetry.reasonCrossVendor}</span>
                      ) : null}
                    </div>

                    <div className="mono md-body-small" style={{ color: 'var(--md-sys-color-primary)', fontWeight: 560 }}>
                      {rule.packageName}
                    </div>

                    <p className="md-body-small" style={{ margin: 0 }}>
                      {rule.purpose[locale]}
                    </p>

                    {expanded ? (
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '8px',
                          marginTop: '10px',
                          padding: '14px 16px',
                          borderRadius: 'var(--md-sys-shape-corner-large)',
                          background: 'var(--md-sys-color-surface-container-lowest)',
                        }}
                      >
                        <RuleDetailLine
                          label={t.telemetry.labelVerifiedScope}
                          text={rule.verifiedScope[locale]}
                        />
                        <RuleDetailLine
                          label={t.telemetry.labelImpact}
                          text={rule.possibleImpact[locale]}
                        />
                        <RuleDetailLine
                          label={t.telemetry.labelLimitations}
                          text={rule.knownLimitations[locale]}
                        />
                        <RuleDetailLine
                          label={t.telemetry.labelRecovery}
                          text={rule.recoveryConditions[locale]}
                        />
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                          <span className="md-label-small">{t.telemetry.labelSources}:</span>
                          {rule.sources.map((src) => (
                            <a
                              key={src.url}
                              href={src.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="md-body-small"
                            >
                              {src.label[locale]}
                            </a>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>

                  <div className="list-entry__actions">
                    <Button
                      variant="text"
                      size="sm"
                      icon={expanded ? 'expand_less' : 'expand_more'}
                      onClick={() => toggleDetails(rule.id)}
                    >
                      {t.apps.inspectBtn}
                    </Button>
                    {canDisable ? (
                      <Button
                        variant="tonal"
                        size="sm"
                        icon="block"
                        onClick={() => void beginAction(record, 'disable_user')}
                      >
                        {t.telemetry.actionDisable}
                      </Button>
                    ) : null}
                    {canEnable ? (
                      <Button
                        variant="tonal"
                        size="sm"
                        icon="check_circle"
                        onClick={() => void beginAction(record, 'enable_user')}
                      >
                        {t.telemetry.actionEnable}
                      </Button>
                    ) : null}
                    {canUninstall ? (
                      <Button
                        variant="danger-tonal"
                        size="sm"
                        icon="delete"
                        onClick={() => void beginAction(record, 'uninstall_user')}
                      >
                        {t.telemetry.actionUninstall}
                      </Button>
                    ) : null}
                    {canRestore ? (
                      <Button
                        variant="filled"
                        size="sm"
                        icon="restore"
                        onClick={() => void beginAction(record, 'restore_existing')}
                      >
                        {t.telemetry.actionRestore}
                      </Button>
                    ) : null}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Calm Audit & Recovery Footer Notes (clear without cluttering above the fold) */}
      <div className="m3-group-list">
        <div className="m3-group-item" style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
          <Icon name="policy" size={19} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <span className="md-body-small" style={{ color: 'var(--md-sys-color-on-surface)' }}>
              {t.telemetry.disclaimer}
            </span>
            {scanResult ? (
              <span data-testid="scan-version" className="md-label-small mono" style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
                {t.telemetry.catalogVersion}: {scanResult.catalogVersion} · {scanResult.deviceVendorHint}
              </span>
            ) : null}
          </div>
        </div>
        <div className="m3-group-item" style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
          <Icon name="info" size={19} />
          <span className="md-body-small">{t.telemetry.recoveryDistinction}</span>
        </div>
      </div>

      {/* Confirmation Dialog */}
      <Dialog
        open={Boolean(pendingAction)}
        title={t.telemetry.confirmTitle}
        icon="verified_user"
        onClose={cancelAction}
        footer={
          <>
            <Button variant="text" disabled={executing} onClick={cancelAction}>
              {t.common.cancel}
            </Button>
            <Button
              variant={pendingAction?.action === 'uninstall_user' ? 'danger' : 'filled'}
              disabled={executing || readingVersion}
              onClick={() => void confirmAndRunAction()}
            >
              {executing ? t.telemetry.checking : pendingAction ? actionLabel(pendingAction.action) : t.common.confirm}
            </Button>
          </>
        }
      >
        {pendingAction ? (
          <>
            <p className="md-body-medium" style={{ margin: 0 }}>
              {t.telemetry.confirmSubtitle}
            </p>
            <p className="md-body-small">{pendingAction.record.rule.possibleImpact[locale]}</p>
            {pendingAction.action === 'uninstall_user' && <p className="notice-banner notice-banner--error">{t.telemetry.recoveryDistinction}</p>}
            {pendingAction.action === 'disable_user' && <p className="md-body-small">{t.telemetry.disableHint}</p>}
            {pendingAction.action === 'uninstall_user' && (overview?.apiLevel ?? 0) >= 37 &&
              <p className="notice-banner notice-banner--warning">{t.telemetry.android17}</p>}
            {pendingAction.record.rule.protectedByRom ? (
              <div className="notice-banner notice-banner--warning">
                <Icon name="warning" size={18} filled />
                <span>{pendingAction.record.rule.knownLimitations[locale]}</span>
              </div>
            ) : null}
            <div className="spec-list">
              <div className="spec-item">
                <span className="spec-item__label">{t.common.targetDevice}</span>
                <span className="spec-item__value">{deviceSummary}</span>
              </div>
              <div className="spec-item">
                <span className="spec-item__label">{t.common.targetUser}</span>
                <span className="spec-item__value mono">User {selectedUserId}</span>
              </div>
              <div className="spec-item">
                <span className="spec-item__label">Package</span>
                <span className="spec-item__value mono">{pendingAction.record.rule.packageName}</span>
              </div>
            </div>
            {readingVersion ? <p role="status">{t.telemetry.readVersion}</p> : <CommandPreview
              command={previewPackageActionCommand(
                pendingAction.action,
                pendingAction.record.rule.packageName,
                pendingAction.userId,
                pendingAction.versionCode,
              )}
            />}
          </>
        ) : null}
      </Dialog>

      {/* Post-Action Verification Dialog */}
      <Dialog
        open={Boolean(lastResult)}
        title={t.telemetry.resultTitle}
        icon={lastResult?.issue ? 'error' : 'check_circle'}
        onClose={() => setLastResult(null)}
        footer={
          <Button variant="filled" onClick={() => setLastResult(null)}>
            {t.common.close}
          </Button>
        }
      >
        {lastResult ? (
          <>
            <div className={`notice-banner ${lastResult.issue ? 'notice-banner--error' : 'notice-banner--success'}`}>
              <Icon name={lastResult.issue ? 'error' : 'check_circle'} size={20} filled />
              <span>{lastResult.issue ? t.telemetry.issues[lastResult.issue] : t.telemetry.verified}</span>
            </div>
            <p className="md-body-medium">
              {lastResult.stage === 'precheck' ? t.telemetry.notSent :
                lastResult.stateAfter ? fmt(t.telemetry.readBack, { state: stateLabel(lastResult.stateAfter) })
                  : t.telemetry.unknownState}
            </p>
            {disableTarget && (
              <div className="telemetry-alternative">
                <p className="md-body-small">{t.telemetry.disableHint}</p>
                <Button variant="tonal" onClick={() => void beginAction(disableTarget, 'disable_user')}>
                  {t.telemetry.reviewDisable}
                </Button>
              </div>
            )}
            {lastResult.stage !== 'precheck' && (
              <CommandPreview label={t.telemetry.commandSent} command={previewPackageActionCommand(
                lastResult.action, lastResult.record.rule.packageName, lastResult.userId, lastResult.versionCode,
              )} />
            )}
            {lastResult.response && <pre className="terminal-output">
              {[lastResult.response.stdout.trim(), lastResult.response.stderr.trim()].filter(Boolean).join('\n') || '(no output)'}
            </pre>}
            <details className="telemetry-report" data-testid="telemetry-report">
              <summary>{t.telemetry.report}</summary>
              <p className="md-body-small">{t.telemetry.localOnly}</p>
              <CommandPreview label={t.telemetry.reportPreview} command={diagnosticReport(lastResult, overview)} />
            </details>
          </>
        ) : null}
      </Dialog>
    </div>
  );
}

function RuleDetailLine({ label, text }: { label: string; text: string }) {
  return (
    <div className="md-body-small">
      <strong style={{ color: 'var(--md-sys-color-on-surface)' }}>{label}: </strong>
      <span>{text}</span>
    </div>
  );
}
