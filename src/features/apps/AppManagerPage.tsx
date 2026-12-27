import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { normalizeAdbError } from '../../adb/errors';
import {
  downloadEntriesToDirectory,
  downloadSingleFile,
  supportsStreamingDirectorySave,
  supportsStreamingFileSave,
} from '../../adb/services/files';
import {
  executeVerifiedPackageAction,
  inspectSinglePackage,
  installApkFiles,
  listPackageInventory,
  previewPackageActionCommand,
  type ApkInstallProgress,
  type PackageActionKind,
  type PackageInventory,
  type PackageInventoryEntry,
  type VerifiedPackageActionResult,
} from '../../adb/services/packages';
import { baseNameDevicePath } from '../../adb/shell-escape';
import type { FileEntry, PackageMetadata } from '../../adb/types';
import { Button } from '../../components/Button';
import { CommandPreview } from '../../components/CommandPreview';
import { Dialog } from '../../components/Dialog';
import { Icon } from '../../components/Icon';
import { ShapeEmblem } from '../../components/M3Shapes';
import { ExpressiveLoader, LinearProgress } from '../../components/Progress';
import { SegmentedButton } from '../../components/SegmentedButton';
import { useI18n } from '../../i18n';
import { useAdb } from '../../state/adb-context';
import { useSnackbar } from '../../state/snackbar-context';
import { useTransfers } from '../../state/transfer-context';
import { formatBytes } from '../../utils/format';

type AppCategoryTab = 'user' | 'system' | 'disabled' | 'uninstalled';

export function AppManagerPage() {
  const { t, fmt } = useI18n();
  const { client, overview, selectedUserId, setSelectedUserId } = useAdb();
  const { runTransfer } = useTransfers();
  const { showSnackbar } = useSnackbar();

  const [inventory, setInventory] = useState<PackageInventory | null>(null);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState<AppCategoryTab>('user');
  const [searchQuery, setSearchQuery] = useState('');

  const [detailLoading, setDetailLoading] = useState(false);
  const [detailData, setDetailData] = useState<PackageMetadata | null>(null);

  const [pendingAction, setPendingAction] = useState<{
    entry: PackageInventoryEntry;
    action: PackageActionKind;
  } | null>(null);
  const [executing, setExecuting] = useState(false);
  const [lastResult, setLastResult] = useState<VerifiedPackageActionResult | null>(null);

  const [installOpen, setInstallOpen] = useState(false);
  const [installFiles, setInstallFiles] = useState<File[]>([]);
  const [allowDowngrade, setAllowDowngrade] = useState(false);
  const [installProgress, setInstallProgress] = useState<ApkInstallProgress | null>(null);
  const [installing, setInstalling] = useState(false);
  const apkInputRef = useRef<HTMLInputElement | null>(null);
  const installAbortRef = useRef<AbortController | null>(null);

  const sequence = useRef(0);
  const detailSeq = useRef(0);
  useEffect(() => () => { installAbortRef.current?.abort(); detailSeq.current++; }, []);
  const loadInventory = useCallback(async () => {
    if (!client) return;
    const seq = ++sequence.current;
    setLoading(true);
    try {
      const next = await listPackageInventory(client, selectedUserId);
      if (seq !== sequence.current) return;
      setInventory(next);
    } catch (err) {
      if (seq !== sequence.current) return;
      setInventory(null);
      showSnackbar(normalizeAdbError(err).message, 'error');
    } finally {
      if (seq === sequence.current) setLoading(false);
    }
  }, [client, selectedUserId, showSnackbar]);

  const sessionId = client?.transportInfo.sessionId ?? null;
  useEffect(() => {
    if (!sessionId) return;
    void loadInventory();
    return () => { sequence.current++; };
  }, [sessionId, selectedUserId, loadInventory]);

  const filteredEntries = useMemo(() => {
    const entries = inventory?.entries ?? [];
    const q = searchQuery.trim().toLowerCase();
    return entries.filter((entry) => {
      if (q && !entry.packageName.toLowerCase().includes(q)) {
        return false;
      }
      switch (category) {
        case 'user':
          return !entry.isSystem && entry.state !== 'uninstalled_for_user';
        case 'system':
          return entry.isSystem && entry.state !== 'uninstalled_for_user';
        case 'disabled':
          return entry.state === 'disabled';
        case 'uninstalled':
          return entry.state === 'uninstalled_for_user';
      }
    });
  }, [inventory, category, searchQuery]);

  if (!client) {
    return null;
  }

  const handleInspect = async (pkgName: string) => {
    const seq = ++detailSeq.current;
    setDetailLoading(true);
    setDetailData(null);
    try {
      const meta = await inspectSinglePackage(client, pkgName, selectedUserId);
      if (seq === detailSeq.current) setDetailData(meta);
    } catch (err) {
      showSnackbar(normalizeAdbError(err).message, 'error');
    } finally {
      if (seq === detailSeq.current) setDetailLoading(false);
    }
  };

  const handleExtractApk = async (pkgName: string) => {
    try {
      const meta = await inspectSinglePackage(client, pkgName, selectedUserId);
      if (meta.apkPaths.length === 0) {
        showSnackbar(t.common.unavailable, 'error');
        return;
      }

      const fileEntries: FileEntry[] = [];
      for (const apkPath of meta.apkPaths) {
        const stat = await client.stat(apkPath);
        if (!stat || stat.type !== 'file') throw new Error(t.common.unavailable);
        fileEntries.push({
          name:
            meta.apkPaths.length === 1
              ? `${pkgName}.apk`
              : `${pkgName}_${baseNameDevicePath(apkPath)}`,
          path: apkPath,
          type: 'file',
          size: stat?.size ?? 0,
          mtime: stat?.mtime ?? 0,
          permission: stat?.permission ?? 0o644,
        });
      }

      if (fileEntries.length === 1 && fileEntries[0]) {
        const target = fileEntries[0];
        let saveHandle: FileSystemFileHandle | null = null;
        if (supportsStreamingFileSave()) {
          try {
            saveHandle = await window.showSaveFilePicker!({ suggestedName: target.name });
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') return;
            throw err;
          }
        }
        const saved = await runTransfer({
          direction: 'download',
          label: target.name,
          destination: saveHandle ? saveHandle.name : target.name,
          totalFiles: 1,
          totalBytes: target.size,
          runner: async ({ signal, reportProgress }) => {
            await downloadSingleFile(client, target, saveHandle, {
              signal,
              onProgress: reportProgress,
            });
          },
        });
        if (saved) showSnackbar(t.apps.extractSuccess);
        return;
      }

      if (!supportsStreamingDirectorySave()) {
        showSnackbar(t.files.streamDirUnsupported, 'error');
        return;
      }
      const dirHandle = await window.showDirectoryPicker!({ mode: 'readwrite' });
      const saved = await runTransfer({
        direction: 'download',
        label: `${pkgName} (${fileEntries.length} APKs)`,
        destination: dirHandle.name,
        totalFiles: fileEntries.length,
        totalBytes: fileEntries.reduce((s, f) => s + f.size, 0),
        runner: async ({ signal, reportProgress, resolveConflict }) => {
          return downloadEntriesToDirectory(client, fileEntries, dirHandle, {
            signal,
            onProgress: reportProgress,
          }, resolveConflict);
        },
      });
      if (saved) showSnackbar(t.apps.extractSuccess);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      showSnackbar(normalizeAdbError(err).message, 'error');
    }
  };

  const confirmAction = async () => {
    if (!pendingAction || executing) return;
    setExecuting(true);
    try {
      const result = await executeVerifiedPackageAction(
        client,
        pendingAction.action,
        pendingAction.entry.packageName,
        selectedUserId,
      );
      setPendingAction(null);
      setLastResult(result);
    } catch (err) {
      setPendingAction(null);
      showSnackbar(normalizeAdbError(err).message, 'error');
    } finally {
      await loadInventory();
      setExecuting(false);
    }
  };

  const startApkInstall = async () => {
    if (installing || installFiles.length === 0) return;
    const controller = new AbortController();
    installAbortRef.current = controller;
    setInstalling(true);
    setInstallProgress(null);

    try {
      await installApkFiles(client, installFiles, {
        userId: selectedUserId,
        allowDowngrade,
        signal: controller.signal,
        onProgress: setInstallProgress,
      });
      showSnackbar(t.apps.installSuccess);
      setInstallOpen(false);
      setInstallFiles([]);
      setAllowDowngrade(false);
      setInstallProgress(null);
      await loadInventory();
    } catch (err) {
      showSnackbar(normalizeAdbError(err).message, 'error');
    } finally {
      setInstalling(false);
      installAbortRef.current = null;
    }
  };

  const users = overview?.users ?? [
    { id: selectedUserId, name: `User ${selectedUserId}`, running: true },
  ];
  const deviceSummary =
    [overview?.brand, overview?.model].filter(Boolean).join(' ') || client.transportInfo.serial;

  return (
    <div className="page-container" data-testid="apps-page">
      {/* Primary Category Connected Group + Install Action */}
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
          ariaLabel="App category"
          value={category}
          onChange={setCategory}
          options={[
            { value: 'user', label: t.apps.tabUser, icon: 'person' },
            { value: 'system', label: t.apps.tabSystem, icon: 'settings_applications' },
            { value: 'disabled', label: t.apps.tabDisabled, icon: 'block' },
            { value: 'uninstalled', label: t.apps.tabUninstalled, icon: 'restore' },
          ]}
        />

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <Button
            variant="filled"
            size="sm"
            icon="install_mobile"
            onClick={() => {
              setInstallFiles([]);
              setAllowDowngrade(false);
              setInstallProgress(null);
              setInstallOpen(true);
            }}
            data-testid="apps-install-btn"
            style={{ height: '38px' }}
          >
            {t.apps.installApkBtn}
          </Button>
          <Button
            variant="surface"
            size="sm"
            icon="refresh"
            disabled={loading}
            onClick={() => void loadInventory()}
            style={{ height: '38px' }}
          >
            {t.common.refresh}
          </Button>
        </div>
      </div>

      {/* Filter & User Row */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        <div className="search-field" style={{ flex: '1 1 260px', maxWidth: '440px' }}>
          <Icon name="search" size={18} className="search-field__icon" />
          <input
            type="text"
            className="search-field__input"
            placeholder={t.apps.searchPlaceholder}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label={t.apps.searchPlaceholder}
          />
          {searchQuery ? (
            <button
              type="button"
              className="search-field__clear"
              aria-label={t.common.clear}
              onClick={() => setSearchQuery('')}
            >
              <Icon name="close" size={16} />
            </button>
          ) : null}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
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
          <span className="chip chip--pill chip--neutral tabular">
            {fmt(t.apps.countShown, { count: filteredEntries.length })}
          </span>
        </div>
      </div>

      {/* Packages in Android 16 Grouped List */}
      {loading && !inventory ? (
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
      ) : !inventory ? (
        <div role="alert" className="notice-banner notice-banner--error">
          <Icon name="error" size={20} />{t.common.loadFailed}
          <Button variant="text" size="sm" onClick={() => void loadInventory()}>{t.common.retry}</Button>
        </div>
      ) : filteredEntries.length === 0 ? (
        <div
          className="m3-tile"
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '12px',
            padding: '56px 24px',
          }}
        >
          <ShapeEmblem
            shape="clover4"
            size={64}
            fill="var(--md-sys-color-surface-container-highest)"
            color="var(--md-sys-color-on-surface-variant)"
          >
            <Icon name="apps" size={28} />
          </ShapeEmblem>
          <span className="md-body-medium">{t.common.noResults}</span>
        </div>
      ) : (
        <div className="m3-group-list">
          {filteredEntries.map((entry) => (
            <div key={entry.packageName} className="m3-group-item m3-group-item--interactive">
              <div className="list-entry">
                <div className="list-entry__main">
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <span
                      className={`fm-icon-badge ${
                        entry.isSystem ? 'fm-icon-badge--media' : 'fm-icon-badge--apk'
                      }`}
                    >
                      <Icon name={entry.isSystem ? 'settings_applications' : 'android'} size={18} />
                    </span>
                    <span className="mono md-title-small">{entry.packageName}</span>
                    <span className={`chip ${entry.isSystem ? 'chip--tertiary' : 'chip--neutral'}`}>
                      {entry.isSystem ? t.apps.tabSystem : t.apps.tabUser}
                    </span>
                    {entry.state === 'disabled' ? (
                      <span className="chip chip--pill chip--warning">{t.apps.tabDisabled}</span>
                    ) : entry.state === 'uninstalled_for_user' ? (
                      <span className="chip chip--pill chip--neutral">
                        {t.telemetry.stateUninstalled}
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="list-entry__actions">
                  <Button
                    variant="text"
                    size="sm"
                    icon="info"
                    onClick={() => void handleInspect(entry.packageName)}
                  >
                    {t.apps.inspectBtn}
                  </Button>
                  {entry.state !== 'uninstalled_for_user' ? (
                    <Button
                      variant="surface"
                      size="sm"
                      icon="download"
                      onClick={() => void handleExtractApk(entry.packageName)}
                    >
                      {t.apps.extractBtn}
                    </Button>
                  ) : null}
                  {entry.state === 'installed' ? (
                    <Button
                      variant="tonal"
                      size="sm"
                      icon="block"
                      onClick={() => setPendingAction({ entry, action: 'disable_user' })}
                    >
                      {t.apps.disableBtn}
                    </Button>
                  ) : null}
                  {entry.state === 'disabled' ? (
                    <Button
                      variant="tonal"
                      size="sm"
                      icon="check_circle"
                      onClick={() => setPendingAction({ entry, action: 'enable_user' })}
                    >
                      {t.apps.enableBtn}
                    </Button>
                  ) : null}
                  {entry.state === 'uninstalled_for_user' ? entry.isSystem && (
                    <Button
                      variant="filled"
                      size="sm"
                      icon="restore"
                      onClick={() => setPendingAction({ entry, action: 'restore_existing' })}
                    >
                      {t.apps.restoreBtn}
                    </Button>
                  ) : (
                    <Button
                      variant="danger-tonal"
                      size="sm"
                      icon="delete"
                      onClick={() => setPendingAction({ entry, action: 'uninstall_user' })}
                    >
                      {t.apps.uninstallBtn}
                    </Button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Package Details Dialog */}
      <Dialog
        open={detailLoading || Boolean(detailData)}
        title={t.apps.detailsTitle}
        icon="android"
        onClose={() => {
          detailSeq.current++;
          setDetailLoading(false);
          setDetailData(null);
        }}
        footer={
          <Button
            variant="filled"
            onClick={() => {
              detailSeq.current++;
              setDetailLoading(false);
              setDetailData(null);
            }}
          >
            {t.common.close}
          </Button>
        }
      >
        {detailLoading ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '14px', padding: '28px' }}>
            <ExpressiveLoader label={t.common.loading} />
            <span>{t.common.loading}</span>
          </div>
        ) : detailData ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div className="spec-item">
              <span className="spec-item__label">Package</span>
              <span className="spec-item__value mono">{detailData.packageName}</span>
            </div>
            <div className="spec-item">
              <span className="spec-item__label">{t.apps.versionLabel}</span>
              <span className="spec-item__value mono">
                {detailData.versionName ?? t.common.unavailable}
                {detailData.versionCode ? ` (code ${detailData.versionCode})` : ''}
              </span>
            </div>
            <div className="spec-item">
              <span className="spec-item__label">{t.apps.abiLabel}</span>
              <span className="spec-item__value mono">
                {detailData.primaryCpuAbi ?? t.common.unavailable}
              </span>
            </div>
            <div className="spec-item">
              <span className="spec-item__label">{t.apps.apkPathsLabel}</span>
              <pre className="terminal-output" style={{ maxHeight: '140px' }}>
                {detailData.apkPaths.length > 0
                  ? detailData.apkPaths.join('\n')
                  : t.common.unavailable}
              </pre>
            </div>
          </div>
        ) : null}
      </Dialog>

      {/* Action Confirmation Dialog */}
      <Dialog
        open={Boolean(pendingAction)}
        title={t.telemetry.confirmTitle}
        icon={pendingAction?.entry.isSystem ? 'warning' : 'verified_user'}
        onClose={() => !executing && setPendingAction(null)}
        footer={
          <>
            <Button variant="text" disabled={executing} onClick={() => setPendingAction(null)}>
              {t.common.cancel}
            </Button>
            <Button
              variant={pendingAction?.action === 'uninstall_user' ? 'danger' : 'filled'}
              disabled={executing}
              onClick={() => void confirmAction()}
            >
              {t.common.confirm}
            </Button>
          </>
        }
      >
        {pendingAction ? (
          <>
            {pendingAction.entry.isSystem ? (
              <div className="notice-banner notice-banner--error">
                <Icon name="warning" size={20} filled />
                <span>{t.apps.systemConfirmWarning}</span>
              </div>
            ) : (
              <p className="md-body-medium" style={{ margin: 0 }}>
                {t.apps.normalConfirmNote}
              </p>
            )}
            <div className="spec-list">
              <div className="spec-item">
                <span className="spec-item__label">{t.common.targetDevice}</span>
                <span className="spec-item__value">{deviceSummary}</span>
              </div>
              <div className="spec-item">
                <span className="spec-item__label">{t.common.targetUser}</span>
                <span className="spec-item__value mono">User {selectedUserId}</span>
              </div>
            </div>
            <CommandPreview
              command={previewPackageActionCommand(
                pendingAction.action,
                pendingAction.entry.packageName,
                selectedUserId,
              )}
            />
          </>
        ) : null}
      </Dialog>

      {/* Post-action Verification Dialog */}
      <Dialog
        open={Boolean(lastResult)}
        title={t.telemetry.resultTitle}
        icon={lastResult?.verifiedSuccess ? 'check_circle' : 'error'}
        onClose={() => setLastResult(null)}
        footer={
          <Button variant="filled" onClick={() => setLastResult(null)}>
            {t.common.close}
          </Button>
        }
      >
        {lastResult ? (
          <>
            <div
              className={`notice-banner ${
                lastResult.verifiedSuccess ? 'notice-banner--success' : 'notice-banner--error'
              }`}
            >
              <Icon name={lastResult.verifiedSuccess ? 'check_circle' : 'error'} size={20} filled />
              <span>
                {fmt(
                  lastResult.verifiedSuccess
                    ? t.telemetry.resultVerifiedOk
                    : t.telemetry.resultVerifiedFail,
                  { state: lastResult.stateAfter },
                )}
              </span>
            </div>
            <CommandPreview command={lastResult.commandPreview} />
            <pre className="terminal-output">
              {[lastResult.shellResult.stdout.trim(), lastResult.shellResult.stderr.trim()]
                .filter(Boolean)
                .join('\n') || '(no output)'}
            </pre>
          </>
        ) : null}
      </Dialog>

      {/* Install APK / Split APK Dialog with Wavy Linear Progress */}
      <Dialog
        open={installOpen}
        title={t.apps.installModalTitle}
        icon="install_mobile"
        onClose={() => !installing && setInstallOpen(false)}
        footer={
          <>
            <Button
              variant="text"
              disabled={installing && installProgress?.stage === 'committing'}
              onClick={() => {
                if (installing) {
                  installAbortRef.current?.abort();
                } else {
                  setInstallOpen(false);
                }
              }}
            >
              {t.common.cancel}
            </Button>
            <Button
              variant="filled"
              disabled={installing || installFiles.length === 0}
              onClick={() => void startApkInstall()}
            >
              {t.apps.installStartBtn}
            </Button>
          </>
        }
      >
        <p className="md-body-small" style={{ margin: 0 }}>
          {t.apps.installModalDesc}
        </p>

        <input
          ref={apkInputRef}
          type="file"
          accept=".apk"
          multiple
          hidden
          onChange={(e) => {
            const list = e.target.files ? Array.from(e.target.files) : [];
            setInstallFiles(list);
            e.target.value = '';
          }}
        />

        <div>
          <Button
            variant="tonal"
            size="sm"
            icon="upload_file"
            disabled={installing}
            onClick={() => apkInputRef.current?.click()}
          >
            {t.apps.installChooseFiles}
          </Button>
        </div>

        <div className="spec-list">
          <strong>{t.common.targetDevice} · {deviceSummary}</strong>
          <span>{t.common.targetUser} · User {selectedUserId}</span>
        </div>
        {installFiles.length > 0 ? (
          <div className="cmd-preview">
            <pre className="cmd-preview__code">
              {installFiles.map((f) => `${f.name} (${formatBytes(f.size)})`).join('\n')}
            </pre>
          </div>
        ) : null}

        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '0.875rem' }}>
          <input
            type="checkbox"
            checked={allowDowngrade}
            disabled={installing}
            onChange={(e) => setAllowDowngrade(e.target.checked)}
          />
          <span>{t.apps.installAllowDowngrade}</span>
        </label>

        {installProgress ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <span className="md-body-small tabular">
              {fmt(t.apps.installingStage, {
                done: Math.min(installProgress.totalFiles, installProgress.fileIndex + 1),
                total: installProgress.totalFiles,
              })}{' '}
              {installProgress.currentFileName} ({formatBytes(installProgress.transferredBytes)} /{' '}
              {formatBytes(installProgress.totalBytes)})
            </span>
            <LinearProgress
              wavy
              value={
                installProgress.totalBytes > 0
                  ? (installProgress.transferredBytes / installProgress.totalBytes) * 100
                  : null
              }
            />
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}
