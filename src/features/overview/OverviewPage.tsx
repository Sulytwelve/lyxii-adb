import { useRef, useState, type DragEvent } from 'react';
import {
  extractDroppedUploadItems,
  extractInputFiles,
  QUICK_UPLOAD_DIR,
  uploadItemsToDevice,
  type ConflictDecision,
  type LocalUploadItem,
} from '../../adb/services/files';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { Icon } from '../../components/Icon';
import { ExpressiveLoader, LinearProgress } from '../../components/Progress';
import { SegmentedButton } from '../../components/SegmentedButton';
import { ConflictDialog, type PendingConflict } from '../files/ConflictDialog';
import { useI18n } from '../../i18n';
import { useAdb } from '../../state/adb-context';
import { useSnackbar } from '../../state/snackbar-context';
import { useTransfers } from '../../state/transfer-context';
import { formatBytes, formatHexId } from '../../utils/format';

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

  return (
    <div className="page-container" data-testid="overview-page">
      {/* Header strip */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <span className="chip chip--success">
            <Icon name="visibility" size={14} filled />
            {t.overview.readOnlyHint}
          </span>
        </div>
        <Button
          variant="tonal"
          size="sm"
          icon="refresh"
          disabled={overviewLoading}
          onClick={() => void refreshOverview()}
        >
          {t.common.refresh}
        </Button>
      </div>

      {/* Quick drop target on Device Overview -> /sdcard/Download/Lyxii_ADB/ */}
      <div
        className={`quick-drop-zone ${dragActive ? 'quick-drop-zone--active' : ''}`}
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
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px', minWidth: 0 }}>
          <span
            style={{
              width: '44px',
              height: '44px',
              borderRadius: 'var(--md-sys-shape-corner-large)',
              background: 'var(--md-sys-color-primary-container)',
              color: 'var(--md-sys-color-on-primary-container)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Icon name="upload_file" size={24} />
          </span>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <h2 className="md-title-medium">
              {dragActive ? t.overview.quickDropActive : t.overview.quickDropTitle}
            </h2>
            <p className="md-body-small" style={{ margin: 0 }}>
              {t.overview.quickDropDesc}
            </p>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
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
          <Button
            variant="tonal"
            size="sm"
            icon="upload"
            onClick={() => fileInputRef.current?.click()}
          >
            {t.overview.quickDropBtn}
          </Button>
          <Button
            variant="outlined"
            size="sm"
            icon="drive_folder_upload"
            onClick={() => folderInputRef.current?.click()}
          >
            {t.overview.quickDropFolderBtn}
          </Button>
        </div>
      </div>

      {overviewLoading && !overview ? (
        <div
          className="surface-section"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '14px',
            padding: '48px',
          }}
        >
          <ExpressiveLoader label={t.common.loading} />
          <span className="md-body-medium">{t.common.loading}</span>
        </div>
      ) : (
        <div className="overview-grid">
          {/* Device & OS Specs */}
          <section className="surface-section col-span-8">
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <Icon name="smartphone" size={22} />
              <h2 className="md-title-large">{t.overview.deviceIdentity}</h2>
            </div>
            <div className="spec-list">
              <SpecItem label={t.overview.manufacturer} value={overview?.manufacturer ?? unavailable} />
              <SpecItem label={t.overview.brand} value={overview?.brand ?? unavailable} />
              <SpecItem label={t.overview.model} value={overview?.model ?? unavailable} />
              <SpecItem label={t.overview.codename} value={overview?.deviceCodename ?? unavailable} mono />
              <SpecItem
                label={t.overview.androidVersion}
                value={
                  overview?.androidVersion
                    ? `Android ${overview.androidVersion}${overview.apiLevel ? ` (API ${overview.apiLevel})` : ''}`
                    : unavailable
                }
              />
              <SpecItem label={t.overview.securityPatch} value={overview?.securityPatch ?? unavailable} mono />
              <SpecItem label={t.overview.buildId} value={overview?.buildDisplayId ?? unavailable} mono />
              <SpecItem label={t.overview.primaryAbi} value={overview?.primaryAbi ?? unavailable} mono />
              <SpecItem
                label={t.overview.supportedAbis}
                value={
                  overview && overview.supportedAbis.length > 0
                    ? overview.supportedAbis.join(', ')
                    : unavailable
                }
                mono
              />
            </div>
          </section>

          {/* Hardware Resources: RAM, Storage, Battery */}
          <section className="surface-section col-span-4" style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <Icon name="memory" size={22} />
              <h2 className="md-title-large">{t.overview.hardwareResources}</h2>
            </div>

            {/* RAM */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                <span className="spec-item__label">{t.overview.ram}</span>
                <span className="md-label-small tabular">
                  {memory
                    ? `${memory.availableBytes !== null ? formatBytes(memory.availableBytes) : unavailable} / ${formatBytes(memory.totalBytes)}`
                    : unavailable}
                </span>
              </div>
              {ramUsedPct !== null ? <LinearProgress value={ramUsedPct} ariaLabel={t.overview.ram} /> : null}
            </div>

            {/* Storage */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                <span className="spec-item__label">{t.overview.storage}</span>
                <span className="md-label-small tabular">
                  {storage
                    ? `${formatBytes(storage.usedBytes)} / ${formatBytes(storage.totalBytes)}`
                    : unavailable}
                </span>
              </div>
              {storageUsedPct !== null ? (
                <LinearProgress value={storageUsedPct} ariaLabel={t.overview.storage} />
              ) : null}
              {storage ? (
                <span className="md-body-small tabular">
                  {t.overview.storageAvailable}: {formatBytes(storage.availableBytes)} ({storage.mountPoint})
                </span>
              ) : null}
            </div>

            {/* Battery */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                gap: '12px',
                paddingTop: '6px',
                borderTop: '1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 50%, transparent)',
              }}
            >
              <SpecItem
                label={t.overview.batteryLevel}
                value={battery?.percent !== null && battery?.percent !== undefined ? `${battery.percent}%` : unavailable}
              />
              <SpecItem
                label={t.overview.batteryTemp}
                value={
                  battery?.temperatureC !== null && battery?.temperatureC !== undefined
                    ? `${battery.temperatureC.toFixed(1)} °C`
                    : unavailable
                }
              />
              <SpecItem
                label={t.overview.batteryStatus}
                value={pluggedLabel ? `${batteryStatusLabel} (${pluggedLabel})` : batteryStatusLabel}
              />
              <SpecItem
                label={t.overview.batteryVoltage}
                value={battery?.voltageMv ? `${(battery.voltageMv / 1000).toFixed(2)} V` : unavailable}
              />
            </div>
          </section>

          {/* USB / ADB Session & RSA Key Management */}
          <section className="surface-section col-span-12">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <Icon name="usb" size={22} />
                <h2 className="md-title-large">{t.overview.connectionSession}</h2>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <SegmentedButton
                  ariaLabel={t.connection.keySectionTitle}
                  value={keyStatus.mode}
                  onChange={(mode) => void setKeyPersistenceMode(mode)}
                  options={[
                    { value: 'session', label: t.connection.keyModeSession },
                    { value: 'persistent', label: t.connection.keyModePersistent },
                  ]}
                />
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

            <div className="spec-list">
              <SpecItem label={t.overview.serial} value={transport.serial || unavailable} mono />
              <SpecItem
                label={t.overview.usbIds}
                value={
                  transport.vendorId !== null
                    ? `${formatHexId(transport.vendorId)} / ${formatHexId(transport.productId)}`
                    : unavailable
                }
                mono
              />
              <SpecItem
                label={t.overview.protocol}
                value={`0x${transport.protocolVersion.toString(16)} · ${formatBytes(transport.maxPayloadSize)}`}
                mono
              />
              <SpecItem
                label={t.connection.keyFingerprint}
                value={keyStatus.fingerprint ?? unavailable}
                mono
              />
              <SpecItem
                label={t.overview.features}
                value={transport.features.length > 0 ? transport.features.join(', ') : unavailable}
                mono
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

function SpecItem({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="spec-item">
      <span className="spec-item__label">{label}</span>
      <span className={`spec-item__value tabular ${mono ? 'mono' : ''}`} style={mono ? { fontSize: '0.84rem' } : undefined}>
        {value}
      </span>
    </div>
  );
}
