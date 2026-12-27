import { useRef, useState, type DragEvent } from 'react';
import {
  extractDroppedUploadItems,
  extractInputFiles,
  QUICK_UPLOAD_DIR,
  uploadItemsToDevice,
  type ConflictDecision,
  type LocalUploadItem,
} from '../../adb/services/files';
import { Button, IconButton } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { Icon } from '../../components/Icon';
import { ShapeEmblem } from '../../components/M3Shapes';
import { CircularGauge, ExpressiveLoader, LinearProgress } from '../../components/Progress';
import { SegmentedButton } from '../../components/SegmentedButton';
import { useI18n } from '../../i18n';
import { useAdb } from '../../state/adb-context';
import { useSnackbar } from '../../state/snackbar-context';
import { useTransfers } from '../../state/transfer-context';
import { formatBytes, formatHexId } from '../../utils/format';
import { ConflictDialog, type PendingConflict } from '../files/ConflictDialog';

export function OverviewPage() {
  const { t } = useI18n();
  const {
    client,
    overview,
    overviewLoading,
    keyStatus,
    refreshOverview,
    setKeyPersistenceMode,
    clearLocalKeys,
  } = useAdb();
  const { runTransfer } = useTransfers();
  const { showSnackbar } = useSnackbar();

  const [dragActive, setDragActive] = useState(false);
  const [confirmClearKey, setConfirmClearKey] = useState(false);
  const [pendingConflict, setPendingConflict] = useState<PendingConflict | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  if (!client) {
    return null;
  }

  const startQuickUpload = async (items: LocalUploadItem[]) => {
    if (items.length === 0) return;
    const totalBytes = items.reduce((sum, item) => sum + item.file.size, 0);
    const label = items.length === 1 ? (items[0]?.file.name ?? 'Upload') : `${items.length} items`;

    await runTransfer({
      direction: 'upload',
      label,
      destination: QUICK_UPLOAD_DIR,
      totalFiles: items.length,
      totalBytes,
      retryable: true,
      runner: async ({ signal, reportProgress }) => {
        await uploadItemsToDevice(
          client,
          QUICK_UPLOAD_DIR,
          items,
          (info) =>
            new Promise<ConflictDecision>((resolve) => {
              setPendingConflict({
                fileName: info.fileName,
                targetPath: info.targetPath,
                remainingCount: info.remainingCount,
                resolve: (decision) => {
                  setPendingConflict(null);
                  resolve(decision);
                },
              });
            }),
          { signal, onProgress: reportProgress },
        );
      },
    });
  };

  const handleDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    try {
      const items = await extractDroppedUploadItems(event.dataTransfer);
      if (items.length > 0) {
        await startQuickUpload(items);
      }
    } catch (err) {
      showSnackbar(err instanceof Error ? err.message : t.common.unknownError, 'error');
    }
  };

  const unavailable = t.common.unavailable;
  const battery = overview?.battery ?? null;
  const memory = overview?.memory ?? null;
  const storage = overview?.storage ?? null;

  const batteryStatusLabel = (() => {
    if (!battery) return unavailable;
    switch (battery.status) {
      case 'charging':
        return t.overview.batteryCharging;
      case 'discharging':
        return t.overview.batteryDischarging;
      case 'full':
        return t.overview.batteryFull;
      case 'not_charging':
        return t.overview.batteryNotCharging;
      default:
        return t.overview.batteryUnknown;
    }
  })();

  const pluggedLabel = (() => {
    if (!battery) return '';
    switch (battery.plugged) {
      case 'ac':
        return t.overview.pluggedAc;
      case 'usb':
        return t.overview.pluggedUsb;
      case 'wireless':
        return t.overview.pluggedWireless;
      case 'none':
        return t.overview.pluggedNone;
      default:
        return '';
    }
  })();

  const ramUsedPct =
    memory && memory.totalBytes > 0 && memory.availableBytes !== null
      ? ((memory.totalBytes - memory.availableBytes) / memory.totalBytes) * 100
      : null;

  const storageUsedPct =
    storage && storage.totalBytes > 0 ? (storage.usedBytes / storage.totalBytes) * 100 : null;

  const transport = client.transportInfo;
  const isCharging = battery?.status === 'charging';
  const brandLine = [overview?.manufacturer, overview?.brand]
    .filter((v, i, arr): v is string => Boolean(v) && arr.indexOf(v) === i)
    .join(' · ');

  return (
    <div className="page-container" data-testid="overview-page">
      {overviewLoading && !overview ? (
        <div
          className="m3-tile m3-tile--hero"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '18px',
            padding: '64px',
          }}
        >
          <ExpressiveLoader label={t.common.loading} />
          <span className="md-title-large">{t.common.loading}</span>
        </div>
      ) : (
        <div className="bento-grid">
          {/* 1. Expressive Hero Device Identity Tile (Primary Tonal Container) */}
          <section className="m3-tile m3-tile--primary m3-tile--hero col-span-7" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '20px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
              <span
                className="chip chip--pill"
                style={{
                  background: 'color-mix(in srgb, var(--md-sys-color-primary) 16%, transparent)',
                  color: 'inherit',
                }}
              >
                <Icon name="verified_user" size={15} filled />
                {t.overview.readOnlyHint}
              </span>
              <IconButton
                icon="refresh"
                label={t.common.refresh}
                disabled={overviewLoading}
                onClick={() => void refreshOverview()}
                style={{
                  background: 'color-mix(in srgb, var(--md-sys-color-primary) 14%, transparent)',
                  color: 'inherit',
                }}
              />
            </div>

            <div className="overview-hero__main">
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0, flex: '1 1 180px' }}>
                <span className="md-label-large" style={{ opacity: 0.82, letterSpacing: '0.06em', textTransform: 'uppercase' }}>
                  {brandLine || unavailable}
                </span>
                <h2 className="md-display-hero" style={{ color: 'inherit', overflowWrap: 'anywhere' }}>
                  {overview?.model ?? transport.usbProductName ?? unavailable}
                </h2>
              </div>

              {/* Expressive 12-sided Cookie Emblem for Android Release & API */}
              <div className="overview-hero__emblem">
                <ShapeEmblem
                  shape="cookie12"
                  size={108}
                  fill="var(--md-sys-color-primary)"
                  color="var(--md-sys-color-on-primary)"
                >
                  <span className="md-label-small" style={{ opacity: 0.88 }}>
                    Android
                  </span>
                  <span
                    style={{
                      fontFamily: 'var(--md-ref-typeface-brand)',
                      fontSize: '1.85rem',
                      fontWeight: 780,
                      lineHeight: 1.05,
                      letterSpacing: '-0.03em',
                    }}
                  >
                    {overview?.androidVersion ?? '—'}
                  </span>
                  {overview?.apiLevel ? (
                    <span className="md-label-small tabular" style={{ opacity: 0.86 }}>
                      API {overview.apiLevel}
                    </span>
                  ) : null}
                </ShapeEmblem>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              {overview?.deviceCodename ? (
                <span
                  className="chip chip--pill mono"
                  style={{
                    background: 'color-mix(in srgb, var(--md-sys-color-on-primary-container) 11%, transparent)',
                    color: 'inherit',
                  }}
                >
                  {overview.deviceCodename}
                </span>
              ) : null}
              {overview?.primaryAbi ? (
                <span
                  className="chip chip--pill mono"
                  style={{
                    background: 'color-mix(in srgb, var(--md-sys-color-on-primary-container) 11%, transparent)',
                    color: 'inherit',
                  }}
                >
                  {overview.primaryAbi}
                </span>
              ) : null}
              {overview?.securityPatch ? (
                <span
                  className="chip chip--pill tabular"
                  style={{
                    background: 'color-mix(in srgb, var(--md-sys-color-on-primary-container) 11%, transparent)',
                    color: 'inherit',
                  }}
                >
                  <Icon name="security" size={14} />
                  {overview.securityPatch}
                </span>
              ) : null}
            </div>
          </section>

          {/* 2. Expressive Battery & Power Tile (Warm Tertiary Container + Circular Gauge) */}
          <section className="m3-tile m3-tile--tertiary m3-tile--hero col-span-5" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '18px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
              <span className="md-label-large" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                <Icon name={isCharging ? 'bolt' : 'battery_std'} size={20} filled />
                {t.overview.batteryLevel}
              </span>
              <span
                className="chip chip--pill"
                style={{
                  background: 'color-mix(in srgb, var(--md-sys-color-tertiary) 18%, transparent)',
                  color: 'inherit',
                }}
              >
                {pluggedLabel ? `${batteryStatusLabel} · ${pluggedLabel}` : batteryStatusLabel}
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div className="md-display-hero tabular" style={{ color: 'inherit' }}>
                  {battery?.percent !== null && battery?.percent !== undefined
                    ? `${battery.percent}%`
                    : unavailable}
                </div>
                <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1px' }}>
                    <span className="md-label-small" style={{ opacity: 0.78 }}>{t.overview.batteryTemp}</span>
                    <span className="md-title-medium tabular">
                      {battery?.temperatureC !== null && battery?.temperatureC !== undefined
                        ? `${battery.temperatureC.toFixed(1)} °C`
                        : unavailable}
                    </span>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1px' }}>
                    <span className="md-label-small" style={{ opacity: 0.78 }}>{t.overview.batteryVoltage}</span>
                    <span className="md-title-medium tabular">
                      {battery?.voltageMv ? `${(battery.voltageMv / 1000).toFixed(2)} V` : unavailable}
                    </span>
                  </div>
                </div>
              </div>

              {battery?.percent !== null && battery?.percent !== undefined ? (
                <CircularGauge
                  value={battery.percent}
                  size={104}
                  strokeWidth={11}
                  color="var(--md-sys-color-tertiary)"
                  trackColor="color-mix(in srgb, var(--md-sys-color-on-tertiary-container) 16%, transparent)"
                  ariaLabel={t.overview.batteryLevel}
                >
                  <Icon
                    name={isCharging ? 'bolt' : 'battery_horiz_075'}
                    size={30}
                    filled
                  />
                </CircularGauge>
              ) : null}
            </div>

            {battery?.percent !== null && battery?.percent !== undefined ? (
              <LinearProgress
                value={battery.percent}
                wavy={isCharging}
                color="var(--md-sys-color-tertiary)"
                trackColor="color-mix(in srgb, var(--md-sys-color-on-tertiary-container) 16%, transparent)"
                ariaLabel={t.overview.batteryLevel}
              />
            ) : null}
          </section>

          {/* 3. Shared Storage Asymmetric Tile (Surface Container High + Expressive Display Metric) */}
          <section className="m3-tile m3-tile--surface-high col-span-7" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Icon name="hard_drive" size={21} />
                <span className="md-title-medium">{t.overview.storage}</span>
              </div>
              {storage ? (
                <span className="md-body-small mono">{storage.mountPoint}</span>
              ) : null}
            </div>

            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '16px', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: '10px' }}>
                <span className="md-display-metric">
                  {storage ? formatBytes(storage.availableBytes) : unavailable}
                </span>
                {storage ? (
                  <span className="md-label-large" style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
                    {t.overview.storageAvailable}
                  </span>
                ) : null}
              </div>
              {storage ? (
                <span className="md-title-small tabular" style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
                  {formatBytes(storage.usedBytes)} / {formatBytes(storage.totalBytes)}
                  {storageUsedPct !== null ? ` (${Math.round(storageUsedPct)}%)` : ''}
                </span>
              ) : null}
            </div>

            {storageUsedPct !== null ? (
              <LinearProgress value={storageUsedPct} ariaLabel={t.overview.storage} />
            ) : null}
          </section>

          {/* 4. Memory / RAM Tile (Secondary Eucalyptus-Teal Container) */}
          <section className="m3-tile m3-tile--secondary col-span-5" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
              <span className="md-title-medium" style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                <Icon name="memory" size={21} />
                {t.overview.ram}
              </span>
              {ramUsedPct !== null ? (
                <span
                  className="chip chip--pill tabular"
                  style={{
                    background: 'color-mix(in srgb, var(--md-sys-color-secondary) 18%, transparent)',
                    color: 'inherit',
                  }}
                >
                  {Math.round(ramUsedPct)}%
                </span>
              ) : null}
            </div>

            <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', flexWrap: 'wrap' }}>
              <span className="md-display-metric" style={{ color: 'inherit' }}>
                {memory?.availableBytes !== null && memory?.availableBytes !== undefined
                  ? formatBytes(memory.availableBytes)
                  : unavailable}
              </span>
              {memory ? (
                <span className="md-label-large tabular" style={{ opacity: 0.8 }}>
                  / {formatBytes(memory.totalBytes)}
                </span>
              ) : null}
            </div>

            {ramUsedPct !== null ? (
              <LinearProgress
                value={ramUsedPct}
                color="var(--md-sys-color-secondary)"
                trackColor="color-mix(in srgb, var(--md-sys-color-on-secondary-container) 16%, transparent)"
                ariaLabel={t.overview.ram}
              />
            ) : null}
          </section>

          {/* 5. Quick Drop Upload Capsule (col-span-5) */}
          <div
            className={`quick-drop-zone col-span-5 ${dragActive ? 'quick-drop-zone--active' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={(e) => {
              if (e.currentTarget === e.target) {
                setDragActive(false);
              }
            }}
            onDrop={(e) => void handleDrop(e)}
            data-testid="overview-drop-zone"
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '16px' }}>
              <ShapeEmblem
                shape="clover4"
                size={56}
                fill="var(--md-sys-color-primary-container)"
                color="var(--md-sys-color-on-primary-container)"
              >
                <Icon name="upload_file" size={24} filled />
              </ShapeEmblem>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <h3 className="md-title-large">
                  {dragActive ? t.overview.quickDropActive : t.overview.quickDropTitle}
                </h3>
                <p className="md-body-small" style={{ margin: 0, color: dragActive ? 'inherit' : undefined }}>
                  {t.overview.quickDropDesc}
                </p>
              </div>
            </div>

            <div
              style={{
                flex: 1,
                minHeight: '72px',
                borderRadius: 'var(--md-sys-shape-corner-large-increased)',
                background: 'var(--md-sys-color-surface-container)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                padding: '14px 16px',
                color: 'var(--md-sys-color-on-surface-variant)',
              }}
            >
              <Icon name="cloud_upload" size={26} />
              <span className="mono md-label-small" style={{ wordBreak: 'break-all', textAlign: 'center' }}>
                {QUICK_UPLOAD_DIR}/
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                hidden
                onChange={(e) => {
                  const items = extractInputFiles(e.target.files);
                  e.target.value = '';
                  void startQuickUpload(items);
                }}
              />
              <input
                ref={folderInputRef}
                type="file"
                multiple
                hidden
                {...({ webkitdirectory: '' } as Record<string, string>)}
                onChange={(e) => {
                  const items = extractInputFiles(e.target.files);
                  e.target.value = '';
                  void startQuickUpload(items);
                }}
              />
              <div className="md-split-btn">
                <Button
                  variant="filled"
                  size="sm"
                  icon="upload"
                  className="md-split-btn__primary"
                  onClick={() => fileInputRef.current?.click()}
                >
                  {t.overview.quickDropBtn}
                </Button>
                <Button
                  variant="tonal"
                  size="sm"
                  icon="drive_folder_upload"
                  className="md-split-btn__secondary"
                  onClick={() => folderInputRef.current?.click()}
                >
                  {t.overview.quickDropFolderBtn}
                </Button>
              </div>
            </div>
          </div>

          {/* 6. Android 16 Expressive Grouped Details: System Build + USB/ADB Session + RSA Keys (col-span-7) */}
          <section className="col-span-7 m3-group-list" aria-label={t.overview.connectionSession}>
            <div className="m3-group-item">
              <div className="kv-row">
                <span className="kv-row__label">{t.overview.buildId}</span>
                <span className="kv-row__value mono" style={{ fontSize: '0.84rem' }}>
                  {overview?.buildDisplayId ?? unavailable}
                </span>
              </div>
            </div>

            <div className="m3-group-item">
              <div className="kv-row">
                <span className="kv-row__label">{t.overview.supportedAbis}</span>
                <span className="kv-row__value mono" style={{ fontSize: '0.84rem' }}>
                  {overview && overview.supportedAbis.length > 0
                    ? overview.supportedAbis.join(', ')
                    : unavailable}
                </span>
              </div>
            </div>

            <div className="m3-group-item">
              <div className="kv-row">
                <span className="kv-row__label">{t.overview.serial} · {t.overview.usbIds}</span>
                <span className="kv-row__value mono tabular" style={{ fontSize: '0.84rem' }}>
                  {transport.serial || unavailable}
                  {transport.vendorId !== null
                    ? ` · ${formatHexId(transport.vendorId)} / ${formatHexId(transport.productId)}`
                    : ''}
                </span>
              </div>
            </div>

            <div className="m3-group-item">
              <div className="kv-row">
                <span className="kv-row__label">{t.overview.protocol}</span>
                <span className="kv-row__value mono tabular" style={{ fontSize: '0.84rem' }}>
                  0x{transport.protocolVersion.toString(16)} · {formatBytes(transport.maxPayloadSize)}
                </span>
              </div>
            </div>

            <div className="m3-group-item" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div className="kv-row">
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <span className="md-title-small">{t.connection.keySectionTitle}</span>
                  <span className="md-body-small mono">
                    {keyStatus.fingerprint ?? unavailable}
                  </span>
                </div>
                <Button
                  variant="surface"
                  size="sm"
                  icon="delete_outline"
                  disabled={!keyStatus.hasActiveKey && !keyStatus.hasPersistedKey}
                  onClick={() => setConfirmClearKey(true)}
                >
                  {t.connection.clearKeyBtn}
                </Button>
              </div>

              <SegmentedButton
                ariaLabel={t.connection.keySectionTitle}
                value={keyStatus.mode}
                tone="tonal"
                onChange={(mode) => void setKeyPersistenceMode(mode)}
                options={[
                  { value: 'session', label: t.connection.keyModeSession, icon: 'timer' },
                  { value: 'persistent', label: t.connection.keyModePersistent, icon: 'save' },
                ]}
              />
            </div>
          </section>
        </div>
      )}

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

      <ConflictDialog conflict={pendingConflict} />
    </div>
  );
}
