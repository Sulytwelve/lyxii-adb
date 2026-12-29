import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  analyzePackageFiles,
  type AnalyzedApkEntry,
  type AnalyzedPackageBundle,
  type DeviceInstallProfile,
  type SplitRole,
  type SplitSelectionReason,
} from '../../adb/archive/bundle-analyzer';
import { normalizeAdbError } from '../../adb/errors';
import {
  canTransferBundleObbs,
  installPackageBundle,
  parseInstallFailure,
  previewBundleInstallCommands,
  queryDeviceInstallProfile,
  transferBundleObbs,
  type BundleInstallProgress,
  type BundleInstallResult,
  type InstallFailureReasonCode,
  type ObbConflictAction,
  type ObbConflictDecision,
  type ParsedInstallFailure,
} from '../../adb/services/installer';
import type { DeviceClient, DeviceOverview } from '../../adb/types';
import { Button } from '../../components/Button';
import { CommandPreview } from '../../components/CommandPreview';
import { Dialog } from '../../components/Dialog';
import { Icon } from '../../components/Icon';
import { ExpressiveLoader, LinearProgress } from '../../components/Progress';
import { useI18n } from '../../i18n';
import { useSnackbar } from '../../state/snackbar-context';
import { formatBytes } from '../../utils/format';

interface InstallBundleDialogProps {
  open: boolean;
  client: DeviceClient;
  overview: DeviceOverview | null;
  userId: number;
  deviceSummary: string;
  initialFiles: File[] | null;
  onClose: () => void;
  onInstalled: () => void;
}

interface PendingObbConflict {
  fileName: string;
  targetPath: string;
  remainingCount: number;
  resolve: (decision: ObbConflictDecision) => void;
}

export function InstallBundleDialog({
  open,
  client,
  overview,
  userId,
  deviceSummary,
  initialFiles,
  onClose,
  onInstalled,
}: InstallBundleDialogProps) {
  const { t, fmt } = useI18n();
  const { showSnackbar } = useSnackbar();

  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [deviceProfile, setDeviceProfile] = useState<DeviceInstallProfile | null>(null);
  const [bundle, setBundle] = useState<AnalyzedPackageBundle | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  const [replaceExisting, setReplaceExisting] = useState(true);
  const [allowDowngrade, setAllowDowngrade] = useState(false);
  const [allowTestPackages, setAllowTestPackages] = useState(false);
  const [bypassLowTargetSdk, setBypassLowTargetSdk] = useState(false);
  const [installObbs, setInstallObbs] = useState(true);

  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<BundleInstallProgress | null>(null);
  const [installFailure, setInstallFailure] = useState<ParsedInstallFailure | null>(null);
  const [partialResult, setPartialResult] = useState<BundleInstallResult | null>(null);
  const [pendingObbConflict, setPendingObbConflict] = useState<PendingObbConflict | null>(null);
  const [obbApplyAll, setObbApplyAll] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const analyzeSeqRef = useRef(0);
  const conflictRef = useRef<PendingObbConflict | null>(null);

  const cancelInstall = useCallback(() => {
    abortRef.current?.abort();
    const conflict = conflictRef.current;
    conflictRef.current = null;
    conflict?.resolve({ action: 'cancel', applyToAll: false });
  }, []);

  const resetAll = useCallback(() => {
    analyzeSeqRef.current += 1;
    cancelInstall();
    abortRef.current = null;
    setPendingObbConflict(null);
    setAnalyzing(false);
    setAnalyzeError(null);
    setBundle(null);
    setSelectedIds(new Set());
    setReplaceExisting(true);
    setAllowDowngrade(false);
    setAllowTestPackages(false);
    setBypassLowTargetSdk(false);
    setInstallObbs(true);
    setInstalling(false);
    setProgress(null);
    setInstallFailure(null);
    setPartialResult(null);
    setObbApplyAll(false);
    setDragOver(false);
  }, [cancelInstall]);

  useEffect(() => {
    if (!open) {
      resetAll();
      return;
    }
    const unsub = client.onDisconnect(() => {
      cancelInstall();
      setPendingObbConflict(null);
    });
    return () => {
      unsub();
      analyzeSeqRef.current += 1;
      cancelInstall();
      abortRef.current = null;
    };
  }, [open, client, resetAll, cancelInstall]);

  const handleAnalyzeFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0 || abortRef.current) return;
      setAllowDowngrade(false);
      setAllowTestPackages(false);
      setBypassLowTargetSdk(false);
      const seq = ++analyzeSeqRef.current;
      setAnalyzing(true);
      setAnalyzeError(null);
      setBundle(null);
      setInstallFailure(null);
      setPartialResult(null);
      setProgress(null);

      try {
        const profile = await queryDeviceInstallProfile(client, overview, userId);
        if (seq !== analyzeSeqRef.current) return;
        setDeviceProfile(profile);

        const analyzed = await analyzePackageFiles(files, profile);
        if (seq !== analyzeSeqRef.current) return;
        setBundle(analyzed);
        setSelectedIds(
          new Set(analyzed.splits.filter((s) => s.selectedByDefault).map((s) => s.id)),
        );
        setInstallObbs(analyzed.obbs.length > 0);
      } catch (err) {
        if (seq !== analyzeSeqRef.current) return;
        setAnalyzeError(normalizeAdbError(err).message);
      } finally {
        if (seq === analyzeSeqRef.current) {
          setAnalyzing(false);
        }
      }
    },
    [client, overview, userId],
  );

  useEffect(() => {
    if (open && initialFiles && initialFiles.length > 0) {
      void handleAnalyzeFiles(initialFiles);
    }
  }, [open, initialFiles, handleAnalyzeFiles]);

  const selectedSplits = useMemo(
    () => (bundle ? bundle.splits.filter((s) => selectedIds.has(s.id)) : []),
    [bundle, selectedIds],
  );

  const skippedSplits = useMemo(
    () => (bundle ? bundle.splits.filter((s) => !selectedIds.has(s.id)) : []),
    [bundle, selectedIds],
  );

  const selectedTotalBytes = useMemo(
    () => selectedSplits.reduce((sum, s) => sum + s.sizeBytes, 0),
    [selectedSplits],
  );

  const totalObbBytes = useMemo(
    () => (bundle ? bundle.obbs.reduce((sum, o) => sum + o.sizeBytes, 0) : 0),
    [bundle],
  );
  const obbAvailable = bundle !== null && canTransferBundleObbs(bundle, userId);

  const commandPreviewText = useMemo(() => {
    if (!bundle || selectedSplits.length === 0) return '';
    return previewBundleInstallCommands({
      userId,
      selectedSplits,
      obbs: bundle.obbs,
      installObbs: installObbs && obbAvailable,
      replaceExisting,
      allowDowngrade,
      allowTestPackages,
      bypassLowTargetSdkBlock: bypassLowTargetSdk,
    });
  }, [
    bundle,
    selectedSplits,
    userId,
    installObbs,
    obbAvailable,
    replaceExisting,
    allowDowngrade,
    allowTestPackages,
    bypassLowTargetSdk,
  ]);

  const resolveObbConflict = useCallback(
    (info: { fileName: string; targetPath: string; remainingCount: number }) =>
      new Promise<ObbConflictDecision>((resolve) => {
        if (!abortRef.current || abortRef.current.signal.aborted) {
          resolve({ action: 'cancel', applyToAll: false });
          return;
        }
        const conflict = { ...info, resolve };
        conflictRef.current = conflict;
        setObbApplyAll(false);
        setPendingObbConflict(conflict);
      }),
    [],
  );

  const respondObbConflict = (action: ObbConflictAction) => {
    const current = conflictRef.current;
    if (!current) return;
    conflictRef.current = null;
    setPendingObbConflict(null);
    current.resolve({ action, applyToAll: obbApplyAll });
  };

  const roleLabel = (role: SplitRole): string => {
    switch (role) {
      case 'base':
        return t.apps.installRoleBase;
      case 'abi':
        return t.apps.installRoleAbi;
      case 'density':
        return t.apps.installRoleDensity;
      case 'locale':
        return t.apps.installRoleLocale;
      case 'feature':
        return t.apps.installRoleFeature;
      default:
        return t.apps.installRoleUnknown;
    }
  };

  const reasonLabel = (reason: SplitSelectionReason): string => {
    switch (reason) {
      case 'required_base':
        return t.apps.installReasonRequiredBase;
      case 'abi_matched':
        return t.apps.installReasonAbiMatched;
      case 'abi_lower_priority':
        return t.apps.installReasonAbiLower;
      case 'abi_mismatch':
        return t.apps.installReasonAbiMismatch;
      case 'density_matched':
        return t.apps.installReasonDensityMatched;
      case 'density_fallback':
        return t.apps.installReasonDensityFallback;
      case 'density_mismatch':
        return t.apps.installReasonDensityMismatch;
      case 'locale_matched':
        return t.apps.installReasonLocaleMatched;
      case 'locale_fallback_en':
        return t.apps.installReasonLocaleFallbackEn;
      case 'locale_not_needed':
        return t.apps.installReasonLocaleNotNeeded;
      case 'feature_module':
        return t.apps.installReasonFeatureModule;
      default:
        return t.apps.installReasonUnknown;
    }
  };

  const failureExplanation = (code: InstallFailureReasonCode): string => {
    switch (code) {
      case 'VERSION_DOWNGRADE':
        return t.apps.installFailVersionDowngrade;
      case 'UPDATE_INCOMPATIBLE':
        return t.apps.installFailUpdateIncompatible;
      case 'NO_MATCHING_ABIS':
        return t.apps.installFailNoMatchingAbis;
      case 'INSUFFICIENT_STORAGE':
        return t.apps.installFailInsufficientStorage;
      case 'DEPRECATED_SDK_VERSION':
        return t.apps.installFailDeprecatedSdk;
      case 'OLDER_SDK':
        return t.apps.installFailOlderSdk;
      case 'MISSING_SPLIT':
        return t.apps.installFailMissingSplit;
      case 'USER_RESTRICTED':
        return t.apps.installFailUserRestricted;
      case 'TEST_ONLY':
        return t.apps.installFailTestOnly;
      case 'INVALID_APK':
        return t.apps.installFailInvalidApk;
      case 'VERIFICATION_FAILURE':
        return t.apps.installFailVerification;
      case 'INSTALL_COMMIT_UNKNOWN':
        return t.apps.installCommitUnknown;
      case 'ABORTED':
        return t.apps.installFailAborted;
      default:
        return t.apps.installFailUnknown;
    }
  };

  const toggleSplitSelection = (split: AnalyzedApkEntry) => {
    if (split.role === 'base' || installing) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(split.id)) next.delete(split.id);
      else next.add(split.id);
      return next;
    });
  };

  const handleStartInstall = async () => {
    if (installFailure?.code === 'INSTALL_COMMIT_UNKNOWN') return;
    if (!bundle || abortRef.current || selectedSplits.length === 0 || bundle.hasBlockingError) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setInstalling(true);
    setInstallFailure(null);
    setPartialResult(null);
    setProgress(null);

    try {
      const result = await installPackageBundle(client, bundle, {
        userId,
        selectedSplitIds: selectedIds,
        replaceExisting,
        allowDowngrade,
        allowTestPackages,
        bypassLowTargetSdkBlock: bypassLowTargetSdk,
        installObbs: installObbs && obbAvailable,
        resolveObbConflict,
        signal: controller.signal,
        onProgress: setProgress,
      });
      if (abortRef.current !== controller) return;

      onInstalled();

      const obb = result.obbSummary;
      const obbClean =
        !obb.attempted || (!obb.cancelled && !obb.errorMessage && obb.skipped === 0);

      if (obbClean) {
        showSnackbar(
          obb.attempted && obb.written > 0
            ? fmt(t.apps.installSuccessWithObb, { written: obb.written })
            : t.apps.installSuccess,
        );
        onClose();
      } else {
        // Keep dialog open with clear partial-success diagnostics & Retry OBB option
        setPartialResult(result);
      }
    } catch (err) {
      const norm = normalizeAdbError(err);
      if (norm.code === 'INSTALL_COMMIT_UNKNOWN') {
        // Disconnect may already have unmounted this dialog.
        showSnackbar(t.apps.installCommitUnknown, 'error');
        if (abortRef.current === controller) {
          setInstallFailure({ code: norm.code, rawCode: null, rawOutput: norm.detail ?? '' });
        }
        return;
      }
      if (abortRef.current !== controller) return;
      if (norm.code === 'ABORTED') {
        setInstallFailure({ code: 'ABORTED', rawCode: null, rawOutput: norm.message });
      } else {
        setInstallFailure(parseInstallFailure(norm.detail || norm.message));
      }
    } finally {
      if (abortRef.current === controller) {
        setInstalling(false);
        abortRef.current = null;
      }
    }
  };

  const handleRetryObbsOnly = async () => {
    if (!bundle || !partialResult || abortRef.current || !obbAvailable) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setInstalling(true);
    setProgress(null);

    try {
      const obbSummary = await transferBundleObbs(client, bundle, {
        userId,
        resolveConflict: resolveObbConflict,
        signal: controller.signal,
        onProgress: setProgress,
      });
      if (abortRef.current !== controller) return;
      const obbClean = !obbSummary.cancelled && !obbSummary.errorMessage && obbSummary.skipped === 0;
      if (obbClean) {
        showSnackbar(fmt(t.apps.installSuccessWithObb, { written: obbSummary.written }));
        onClose();
      } else {
        setPartialResult((prev) =>
          prev ? { ...prev, obbSummary } : null,
        );
      }
    } finally {
      if (abortRef.current === controller) {
        setInstalling(false);
        abortRef.current = null;
      }
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOver(false);
    if (installing) return;
    const dropped = Array.from(event.dataTransfer.files);
    if (dropped.length > 0) {
      void handleAnalyzeFiles(dropped);
    }
  };

  const progressText = (() => {
    if (!progress) return '';
    switch (progress.stage) {
      case 'creating':
        return t.apps.installStageCreating;
      case 'streaming_apk':
        return `${fmt(t.apps.installStageStreamingApk, {
          done: Math.min(progress.totalItems, progress.currentIndex + 1),
          total: progress.totalItems,
        })} ${progress.currentName}`;
      case 'committing':
        return t.apps.installStageCommitting;
      case 'transferring_obb':
        return `${fmt(t.apps.installStageObb, {
          done: Math.min(progress.totalItems, progress.currentIndex + 1),
          total: progress.totalItems,
        })} ${progress.currentName}`;
    }
  })();

  const canClose = !installing;
  const canSubmit =
    Boolean(bundle) &&
    !analyzing &&
    !installing &&
    !bundle?.hasBlockingError &&
    selectedSplits.length > 0 &&
    !partialResult && installFailure?.code !== 'INSTALL_COMMIT_UNKNOWN';

  return (
    <>
      <Dialog
        open={open}
        wide={Boolean(bundle)}
        title={t.apps.installModalTitle}
        icon="install_mobile"
        onClose={() => canClose && onClose()}
        footer={
          <>
            <Button
              variant="text"
              disabled={installing && progress?.stage === 'committing'}
              onClick={() => {
                if (installing) {
                  cancelInstall();
                  setPendingObbConflict(null);
                } else {
                  onClose();
                }
              }}
            >
              {!installing && (partialResult || installFailure?.code === 'INSTALL_COMMIT_UNKNOWN') ? t.common.close : t.common.cancel}
            </Button>
            {partialResult && obbAvailable ? (
              <Button
                variant="filled"
                icon="refresh"
                disabled={installing}
                onClick={() => void handleRetryObbsOnly()}
                data-testid="install-retry-obb-btn"
              >
                {t.apps.installRetryObbBtn}
              </Button>
            ) : (
              <Button
                variant="filled"
                icon="install_mobile"
                disabled={!canSubmit}
                onClick={() => void handleStartInstall()}
                data-testid="install-submit-btn"
              >
                {t.apps.installStartBtn}
              </Button>
            )}
          </>
        }
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".apk,.apks,.xapk,.apkm"
          multiple
          hidden
          data-testid="bundle-file-input"
          onChange={(e) => {
            const list = e.target.files ? Array.from(e.target.files) : [];
            e.target.value = '';
            if (list.length > 0) {
              void handleAnalyzeFiles(list);
            }
          }}
        />

        {/* Dropzone / Picker Header */}
        <div
          className={`install-dropzone ${dragOver ? 'install-dropzone--active' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            if (!installing) setDragOver(true);
          }}
          onDragLeave={(e) => {
            if (e.currentTarget === e.target) setDragOver(false);
          }}
          onDrop={handleDrop}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 }}>
            <span className="md-title-small">{t.apps.installDropHint}</span>
            <span className="md-body-small">{t.apps.installModalDesc}</span>
          </div>
          <Button
            variant="tonal"
            size="sm"
            icon="upload_file"
            disabled={installing || analyzing}
            onClick={() => fileInputRef.current?.click()}
            data-testid="install-choose-files-btn"
          >
            {bundle ? t.apps.installChangeFiles : t.apps.installChooseFiles}
          </Button>
        </div>

        {/* Target Device & Profile Strip */}
        <div className="install-meta-strip">
          <span className="chip chip--neutral">
            <Icon name="smartphone" size={15} />
            {deviceSummary} · User {userId}
          </span>
          {deviceProfile?.supportedAbis[0] ? (
            <span className="chip chip--secondary mono">{deviceProfile.supportedAbis[0]}</span>
          ) : null}
          {deviceProfile?.densityDpi ? (
            <span className="chip chip--neutral mono tabular">{deviceProfile.densityDpi} dpi</span>
          ) : null}
          {deviceProfile?.locales[0] ? (
            <span className="chip chip--neutral mono">{deviceProfile.locales[0]}</span>
          ) : null}
          {deviceProfile?.apiLevel ? (
            <span className="chip chip--neutral mono tabular">API {deviceProfile.apiLevel}</span>
          ) : null}
        </div>

        {/* Analyzing Spinner */}
        {analyzing ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px', padding: '16px 8px' }}>
            <ExpressiveLoader label={t.apps.installAnalyzing} />
            <span className="md-body-medium">{t.apps.installAnalyzing}</span>
          </div>
        ) : null}

        {/* Parse / Validation Error */}
        {analyzeError ? (
          <div className="notice-banner notice-banner--error" role="alert" data-testid="install-analyze-error">
            <Icon name="error" size={20} filled />
            <span>{analyzeError}</span>
          </div>
        ) : null}

        {/* Analyzed Bundle Overview */}
        {bundle ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }} data-testid="install-bundle-review">
            <div className="m3-tile m3-tile--surface-high" style={{ padding: '16px 18px', borderRadius: '20px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span className="chip chip--primary mono">{bundle.format.toUpperCase()}</span>
                    {bundle.appLabel ? (
                      <strong className="md-title-medium">{bundle.appLabel}</strong>
                    ) : null}
                  </div>
                  <span className="mono md-body-small" style={{ color: 'var(--md-sys-color-on-surface)' }}>
                    {bundle.packageName}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  {bundle.versionName || bundle.versionCode ? (
                    <span className="chip chip--neutral mono tabular">
                      v{bundle.versionName ?? '?'}
                      {bundle.versionCode ? ` (${bundle.versionCode})` : ''}
                    </span>
                  ) : null}
                  {bundle.minSdkVersion !== null ? (
                    <span className="chip chip--neutral mono tabular">minSdk {bundle.minSdkVersion}</span>
                  ) : null}
                  {bundle.targetSdkVersion !== null ? (
                    <span className="chip chip--neutral mono tabular">targetSdk {bundle.targetSdkVersion}</span>
                  ) : null}
                </div>
              </div>
            </div>

            {/* Compatibility Issues */}
            {bundle.issues.map((issue, idx) => (
              <div
                key={`${issue.code}-${idx}`}
                className={`notice-banner ${
                  issue.severity === 'error' ? 'notice-banner--error' : 'notice-banner--warning'
                }`}
                role={issue.severity === 'error' ? 'alert' : 'status'}
              >
                <Icon name={issue.severity === 'error' ? 'error' : 'warning'} size={20} filled />
                <span>{issue.message}</span>
              </div>
            ))}

            {/* Selected Compatible Splits */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                <strong className="md-title-small">
                  {fmt(t.apps.installSelectedSplits, {
                    count: selectedSplits.length,
                    size: formatBytes(selectedTotalBytes),
                  })}
                </strong>
                <span className="md-body-small">{t.apps.installManualOverrideHint}</span>
              </div>
              <div className="m3-group-list">
                {selectedSplits.map((split) => (
                  <label
                    key={split.id}
                    className="m3-group-item install-split-row"
                    data-testid={`install-split-${split.id}`}
                  >
                    <input
                      type="checkbox"
                      checked
                      disabled={installing || split.role === 'base'}
                      onChange={() => toggleSplitSelection(split)}
                    />
                    <div className="install-split-row__info">
                      <span className="mono md-body-small" style={{ color: 'var(--md-sys-color-on-surface)' }}>
                        {split.displayName}
                      </span>
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                        <span className={`chip ${split.role === 'base' ? 'chip--primary' : 'chip--secondary'}`}>
                          {roleLabel(split.role)}
                          {split.qualifier ? ` · ${split.qualifier}` : ''}
                        </span>
                        <span className="md-label-small" style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
                          {reasonLabel(split.reason)}
                        </span>
                      </div>
                    </div>
                    <span className="mono md-label-small tabular">{formatBytes(split.sizeBytes)}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* Skipped Incompatible Splits (collapsible, manually overridable) */}
            {skippedSplits.length > 0 ? (
              <details className="protection-note">
                <summary>
                  <Icon name="info" size={18} />
                  <span>{fmt(t.apps.installSkippedSplits, { count: skippedSplits.length })}</span>
                  <Icon name="expand_more" size={20} />
                </summary>
                <div className="m3-group-list">
                  {skippedSplits.map((split) => (
                    <label key={split.id} className="m3-group-item install-split-row">
                      <input
                        type="checkbox"
                        checked={false}
                        disabled={installing}
                        onChange={() => toggleSplitSelection(split)}
                      />
                      <div className="install-split-row__info">
                        <span className="mono md-body-small" style={{ color: 'var(--md-sys-color-on-surface)' }}>
                          {split.displayName}
                        </span>
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                          <span className="chip chip--neutral">
                            {roleLabel(split.role)}
                            {split.qualifier ? ` · ${split.qualifier}` : ''}
                          </span>
                          <span className="md-label-small" style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
                            {reasonLabel(split.reason)}
                          </span>
                        </div>
                      </div>
                      <span className="mono md-label-small tabular">{formatBytes(split.sizeBytes)}</span>
                    </label>
                  ))}
                </div>
              </details>
            ) : null}

            {/* XAPK OBB Section */}
            {bundle.obbs.length > 0 ? (
              <div
                className="m3-tile m3-tile--surface-high"
                style={{ padding: '14px 16px', borderRadius: '18px', display: 'flex', flexDirection: 'column', gap: '10px' }}
                data-testid="install-obb-section"
              >
                <strong className="md-title-small">
                  {fmt(t.apps.installObbSectionTitle, {
                    count: bundle.obbs.length,
                    size: formatBytes(totalObbBytes),
                  })}
                </strong>
                <label className="install-checkbox-row">
                  <input
                    type="checkbox"
                    checked={installObbs && obbAvailable}
                    disabled={installing || !obbAvailable}
                    onChange={(e) => setInstallObbs(e.target.checked)}
                    data-testid="install-obb-toggle"
                  />
                  <span>{t.apps.installObbToggleLabel}</span>
                </label>
                {!obbAvailable ? (
                  <p className="md-body-small" role="status">
                    {userId !== 0 ? t.apps.installObbUserUnsupported : t.apps.installObbIdentityUnverified}
                  </p>
                ) : null}
                <div className="m3-group-list">
                  {bundle.obbs.map((obb) => (
                    <div key={obb.id} className="m3-group-item" style={{ padding: '10px 14px' }}>
                      <div className="kv-row">
                        <span className="mono md-body-small" style={{ color: 'var(--md-sys-color-on-surface)' }}>
                          {obb.deviceTargetPath}
                        </span>
                        <span className="mono md-label-small tabular">{formatBytes(obb.sizeBytes)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {/* Install Options */}
            <div className="install-options-grid">
              <label className="install-checkbox-row">
                <input
                  type="checkbox"
                  checked={replaceExisting}
                  disabled={installing}
                  onChange={(e) => setReplaceExisting(e.target.checked)}
                />
                <span>{t.apps.installAllowReplace}</span>
              </label>
              <label className="install-checkbox-row">
                <input
                  type="checkbox"
                  checked={allowDowngrade}
                  disabled={installing}
                  onChange={(e) => setAllowDowngrade(e.target.checked)}
                />
                <span>{t.apps.installAllowDowngrade}</span>
              </label>
              <label className="install-checkbox-row">
                <input
                  type="checkbox"
                  checked={allowTestPackages}
                  disabled={installing}
                  onChange={(e) => setAllowTestPackages(e.target.checked)}
                />
                <span>{t.apps.installAllowTest}</span>
              </label>
              {(deviceProfile?.apiLevel ?? 0) >= 34 ? (
                <label className="install-checkbox-row">
                  <input
                    type="checkbox"
                    checked={bypassLowTargetSdk}
                    disabled={installing}
                    onChange={(e) => setBypassLowTargetSdk(e.target.checked)}
                  />
                  <span>{t.apps.installBypassLowTargetSdk}</span>
                </label>
              ) : null}
            </div>

            {/* Collapsible Command Preview */}
            {commandPreviewText ? (
              <details className="protection-note">
                <summary>
                  <Icon name="code" size={18} />
                  <span>{t.common.commandPreview}</span>
                  <Icon name="expand_more" size={20} />
                </summary>
                <div>
                  <CommandPreview command={commandPreviewText} />
                </div>
              </details>
            ) : null}
          </div>
        ) : null}

        {/* Streaming Progress */}
        {progress ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }} data-testid="install-progress">
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
              <span className="md-body-small">{progressText}</span>
              <span className="md-body-small mono tabular">
                {formatBytes(progress.transferredBytes)} / {formatBytes(progress.totalBytes)}
              </span>
            </div>
            <LinearProgress
              wavy
              value={
                progress.stage === 'creating' || progress.stage === 'committing' || progress.totalBytes <= 0
                  ? null
                  : (progress.transferredBytes / progress.totalBytes) * 100
              }
            />
          </div>
        ) : null}

        {/* Partial Success (APK installed, OBB cancelled/skipped/failed) */}
        {partialResult ? (
          <div className="notice-banner notice-banner--warning" role="status" data-testid="install-partial-result">
            <Icon name="warning" size={20} filled />
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <strong className="md-title-small">{t.apps.installPartialObbTitle}</strong>
              <span className="md-body-small" style={{ color: 'inherit' }}>
                {partialResult.obbSummary.errorMessage
                  ? fmt(t.apps.installPartialObbFailed, {
                      file: partialResult.obbSummary.failedFile ?? 'OBB',
                      reason: partialResult.obbSummary.errorMessage,
                    })
                  : partialResult.obbSummary.cancelled
                    ? fmt(t.apps.installPartialObbCancelled, {
                        written: partialResult.obbSummary.written,
                        skipped: partialResult.obbSummary.skipped,
                        total: partialResult.obbSummary.total,
                      })
                    : fmt(t.apps.installPartialObbSkipped, {
                        written: partialResult.obbSummary.written,
                        skipped: partialResult.obbSummary.skipped,
                      })}
              </span>
            </div>
          </div>
        ) : null}

        {/* Structured Failure Diagnostics */}
        {installFailure ? (
          <div className="notice-banner notice-banner--error" role="alert" data-testid="install-failure-banner">
            <Icon name="error" size={20} filled />
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0, flex: 1 }}>
              <strong className="md-title-small">
                {installFailure.code === 'INSTALL_COMMIT_UNKNOWN' ? t.apps.installUnknownTitle : t.apps.installFailTitle}
                {installFailure.rawCode ? ` · ${installFailure.rawCode}` : ''}
              </strong>
              <span className="md-body-small" style={{ color: 'inherit' }}>
                {failureExplanation(installFailure.code)}
              </span>
              {installFailure.rawOutput ? (
                <pre className="terminal-output" style={{ maxHeight: '120px' }}>
                  {installFailure.rawOutput}
                </pre>
              ) : null}
            </div>
          </div>
        ) : null}
      </Dialog>

      {/* OBB Conflict Dialog: strictly Overwrite / Skip / Cancel (no keep-both rename!) */}
      <Dialog
        open={Boolean(pendingObbConflict)}
        title={t.apps.installObbConflictTitle}
        icon="warning"
        onClose={() => respondObbConflict('cancel')}
        footer={
          <>
            <Button variant="text" onClick={() => respondObbConflict('cancel')}>
              {t.apps.installObbConflictCancel}
            </Button>
            <Button variant="outlined" onClick={() => respondObbConflict('skip')}>
              {t.apps.installObbConflictSkip}
            </Button>
            <Button variant="danger" onClick={() => respondObbConflict('overwrite')}>
              {t.apps.installObbConflictOverwrite}
            </Button>
          </>
        }
      >
        {pendingObbConflict ? (
          <>
            <p className="md-body-medium" style={{ margin: 0 }}>
              {t.apps.installObbConflictDesc}
            </p>
            <div className="cmd-preview">
              <pre className="cmd-preview__code">{pendingObbConflict.targetPath}</pre>
            </div>
            {pendingObbConflict.remainingCount > 1 ? (
              <label className="install-checkbox-row">
                <input
                  type="checkbox"
                  checked={obbApplyAll}
                  onChange={(e) => setObbApplyAll(e.target.checked)}
                />
                <span>{t.apps.installObbConflictApplyAll}</span>
              </label>
            ) : null}
          </>
        ) : null}
      </Dialog>
    </>
  );
}
