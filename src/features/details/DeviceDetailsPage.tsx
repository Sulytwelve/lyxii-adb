import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { normalizeAdbError } from '../../adb/errors';
import {
  buildInspectorExport,
  GOOGLE_UNCERTIFIED_URL,
  openBluetoothSettingsOnDevice,
  queryInspectorGroup,
  type InspectorField,
  type InspectorFieldState,
  type InspectorGroupId,
  type InspectorGroupSnapshot,
  type RawCommandCapture,
} from '../../adb/services/inspector';
import type { AppSection } from '../../adb/types';
import { Button, IconButton } from '../../components/Button';
import { CommandPreview } from '../../components/CommandPreview';
import { Dialog } from '../../components/Dialog';
import { Icon } from '../../components/Icon';
import { ExpressiveLoader, LinearProgress } from '../../components/Progress';
import { useI18n } from '../../i18n';
import { useAdb } from '../../state/adb-context';
import { useSnackbar } from '../../state/snackbar-context';
import { formatBytes } from '../../utils/format';
import { IdConverterCard, type ConverterPresetInput } from './IdConverterCard';

interface DeviceDetailsPageProps {
  onNavigate: (section: AppSection) => void;
}

const INSPECTOR_GROUPS: ReadonlyArray<{
  id: InspectorGroupId;
  icon: string;
}> = [
  { id: 'identifiers', icon: 'badge' },
  { id: 'system', icon: 'smartphone' },
  { id: 'chip_screen', icon: 'developer_board' },
  { id: 'memory_mounts', icon: 'storage' },
  { id: 'battery_thermal', icon: 'thermostat' },
  { id: 'network', icon: 'wifi' },
  { id: 'camera_sensors', icon: 'sensors' },
  { id: 'converter', icon: 'calculate' },
];

function maskSensitiveValue(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= 4) return '••••';
  const tail = trimmed.slice(-4);
  return `•••• •••• ${tail}`;
}

export function DeviceDetailsPage({ onNavigate }: DeviceDetailsPageProps) {
  const { t, fmt } = useI18n();
  const { client, overview, selectedUserId } = useAdb();
  const { showSnackbar } = useSnackbar();

  const [activeGroup, setActiveGroup] = useState<InspectorGroupId>('identifiers');
  const [snapshots, setSnapshots] = useState<Partial<Record<InspectorGroupId, InspectorGroupSnapshot>>>({});
  const [loadingGroups, setLoadingGroups] = useState<Partial<Record<InspectorGroupId, boolean>>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [revealSensitive, setRevealSensitive] = useState(false);
  const [revealedFieldIds, setRevealedFieldIds] = useState<Set<string>>(() => new Set());
  const [showAllMounts, setShowAllMounts] = useState(false);
  const [rawDialogCapture, setRawDialogCapture] = useState<RawCommandCapture | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportIncludeSensitive, setExportIncludeSensitive] = useState(false);
  const [converterPreset, setConverterPreset] = useState<ConverterPresetInput | null>(null);

  const seqRef = useRef(0);
  const tabsScrollRef = useRef<HTMLDivElement | null>(null);
  const [tabsCanScrollLeft, setTabsCanScrollLeft] = useState(false);
  const [tabsCanScrollRight, setTabsCanScrollRight] = useState(false);
  const sessionId = client?.transportInfo.sessionId ?? null;

  const syncTabsScrollState = useCallback(() => {
    const el = tabsScrollRef.current;
    if (!el) return;
    setTabsCanScrollLeft(el.scrollLeft > 2);
    setTabsCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }, []);

  useEffect(() => {
    syncTabsScrollState();
    const el = tabsScrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        const atStart = el.scrollLeft <= 0 && e.deltaY < 0;
        const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1 && e.deltaY > 0;
        if (!atStart && !atEnd) {
          e.preventDefault();
          el.scrollLeft += e.deltaY;
          syncTabsScrollState();
        }
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncTabsScrollState) : null;
    ro?.observe(el);
    window.addEventListener('resize', syncTabsScrollState);
    return () => {
      el.removeEventListener('wheel', onWheel);
      ro?.disconnect();
      window.removeEventListener('resize', syncTabsScrollState);
    };
  }, [syncTabsScrollState]);

  const scrollTabsBy = (delta: number) => {
    const el = tabsScrollRef.current;
    if (!el) return;
    el.scrollBy({ left: delta, behavior: 'smooth' });
  };

  // Clear all memory-only snapshots whenever device session changes or disconnects
  useEffect(() => {
    seqRef.current += 1;
    setSnapshots({});
    setLoadingGroups({});
    setRevealSensitive(false);
    setRevealedFieldIds(new Set());
    setRawDialogCapture(null);
    setExportOpen(false);
    setExportIncludeSensitive(false);
  }, [sessionId]);

  const loadGroup = useCallback(
    async (group: InspectorGroupId, force = false) => {
      if (!client || group === 'converter') return;
      if (!force && snapshots[group]) return;
      const runSeq = seqRef.current;
      setLoadingGroups((prev) => ({ ...prev, [group]: true }));
      try {
        const snap = await queryInspectorGroup(client, group, {
          userId: selectedUserId >= 0 ? selectedUserId : 0,
        });
        if (runSeq !== seqRef.current) return;
        setSnapshots((prev) => ({ ...prev, [group]: snap }));
      } catch (err) {
        if (runSeq !== seqRef.current) return;
        showSnackbar(normalizeAdbError(err).message, 'error');
      } finally {
        if (runSeq === seqRef.current) {
          setLoadingGroups((prev) => ({ ...prev, [group]: false }));
        }
      }
    },
    [client, snapshots, selectedUserId, showSnackbar],
  );

  useEffect(() => {
    if (!sessionId) return;
    if (activeGroup !== 'converter' && !snapshots[activeGroup] && !loadingGroups[activeGroup]) {
      void loadGroup(activeGroup);
    }
  }, [sessionId, activeGroup, snapshots, loadingGroups, loadGroup]);

  const handleRefreshAll = async () => {
    if (!client) return;
    const loadedKeys = Object.keys(snapshots) as InspectorGroupId[];
    const targets = new Set<InspectorGroupId>([
      ...loadedKeys,
      ...(activeGroup !== 'converter' ? [activeGroup] : []),
    ]);
    await Promise.all(Array.from(targets).map((g) => loadGroup(g, true)));
  };

  const handleLoadAllGroups = async () => {
    if (!client) return;
    const queryable = INSPECTOR_GROUPS.map((g) => g.id).filter((id) => id !== 'converter');
    await Promise.all(queryable.map((g) => loadGroup(g, false)));
  };

  const loadedQueryableCount = useMemo(
    () => INSPECTOR_GROUPS.filter((g) => g.id !== 'converter' && Boolean(snapshots[g.id])).length,
    [snapshots],
  );
  const totalQueryableCount = INSPECTOR_GROUPS.length - 1;

  const resolveI18nKey = useCallback(
    (key: string | undefined, fallback?: string): string => {
      if (!key) return fallback ?? '';
      const [ns, prop] = key.split('.');
      if (ns && prop) {
        const groupObj = (t as unknown as Record<string, Record<string, string>>)[ns];
        if (groupObj && typeof groupObj[prop] === 'string') {
          return groupObj[prop];
        }
      }
      return fallback ?? key;
    },
    [t],
  );

  const tabLabel = (id: InspectorGroupId): string => {
    switch (id) {
      case 'identifiers':
        return t.details.tabIdentifiers;
      case 'system':
        return t.details.tabSystem;
      case 'chip_screen':
        return t.details.tabChipScreen;
      case 'memory_mounts':
        return t.details.tabMemoryMounts;
      case 'battery_thermal':
        return t.details.tabBatteryThermal;
      case 'network':
        return t.details.tabNetwork;
      case 'camera_sensors':
        return t.details.tabCameraSensors;
      case 'converter':
        return t.details.tabConverter;
    }
  };

  const stateChip = (state: InspectorFieldState): { label: string; cls: string } => {
    switch (state) {
      case 'raw':
        return { label: t.details.stateRaw, cls: 'chip--neutral' };
      case 'derived':
        return { label: t.details.stateDerived, cls: 'chip--secondary' };
      case 'restricted':
        return { label: t.details.stateRestricted, cls: 'chip--error' };
      case 'unsupported':
        return { label: t.details.stateUnsupported, cls: 'chip--neutral' };
      case 'error':
        return { label: t.details.stateError, cls: 'chip--warning' };
    }
  };

  const allCapturesById = useMemo(() => {
    const map = new Map<string, RawCommandCapture>();
    for (const snap of Object.values(snapshots)) {
      if (!snap) continue;
      for (const cap of snap.rawCaptures) {
        map.set(cap.id, cap);
      }
    }
    return map;
  }, [snapshots]);

  const query = searchQuery.trim().toLowerCase();

  // When searching, search across all loaded groups simultaneously!
  const visibleFields = useMemo(() => {
    const sourceFields: InspectorField[] = query
      ? Object.values(snapshots).flatMap((s) => s?.fields ?? [])
      : snapshots[activeGroup]?.fields ?? [];

    if (!query) return sourceFields;
    return sourceFields.filter((f) => {
      const label = resolveI18nKey(f.labelKey, f.labelFallback).toLowerCase();
      const detail = resolveI18nKey(f.detail, f.detail).toLowerCase();
      const val = (f.sensitive && !revealSensitive ? '' : f.value ?? '').toLowerCase();
      return (
        label.includes(query) ||
        f.id.toLowerCase().includes(query) ||
        f.sourceCommand.toLowerCase().includes(query) ||
        detail.includes(query) ||
        val.includes(query)
      );
    });
  }, [query, snapshots, activeGroup, resolveI18nKey, revealSensitive]);

  const activeSnap = snapshots[activeGroup];
  const isCurrentLoading = Boolean(loadingGroups[activeGroup]);

  const filteredMounts = useMemo(() => {
    const list = activeSnap?.mounts ?? [];
    const base = showAllMounts ? list : list.filter((m) => m.isPrimary);
    if (!query) return base;
    return list.filter(
      (m) =>
        m.mountPoint.toLowerCase().includes(query) ||
        m.device.toLowerCase().includes(query) ||
        m.fsType.toLowerCase().includes(query),
    );
  }, [activeSnap?.mounts, showAllMounts, query]);

  const filteredThermal = useMemo(() => {
    const list = activeSnap?.thermalZones ?? [];
    if (!query) return list;
    return list.filter(
      (z) =>
        z.name.toLowerCase().includes(query) ||
        (z.category ?? '').toLowerCase().includes(query),
    );
  }, [activeSnap?.thermalZones, query]);

  const filteredSensors = useMemo(() => {
    const list = activeSnap?.sensors ?? [];
    if (!query) return list;
    return list.filter(
      (s) =>
        s.name.toLowerCase().includes(query) ||
        s.vendor.toLowerCase().includes(query) ||
        s.type.toLowerCase().includes(query),
    );
  }, [activeSnap?.sensors, query]);

  const exportPreview = useMemo(
    () =>
      exportOpen
        ? buildInspectorExport(snapshots, { includeSensitive: exportIncludeSensitive })
        : null,
    [exportOpen, snapshots, exportIncludeSensitive],
  );

  if (!client) return null;

  const handleCopyText = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      showSnackbar(t.common.copied);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleOpenBluetoothSettings = async () => {
    try {
      await openBluetoothSettingsOnDevice(client);
      showSnackbar(t.details.btSettingsOpened);
    } catch (err) {
      showSnackbar(normalizeAdbError(err).message, 'error');
    }
  };

  const handleSendToConverter = (preset: NonNullable<InspectorField['converterPreset']>) => {
    setConverterPreset({ ...preset, nonce: Date.now() });
    setActiveGroup('converter');
    setSearchQuery('');
  };

  const handleDownloadJson = () => {
    if (!exportPreview) return;
    const blob = new Blob([exportPreview.json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lyxii-adb-device-details-${Date.now()}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const sensorCapLabel = (id: string): string => {
    switch (id) {
      case 'accelerometer':
        return t.details.capAccelerometer;
      case 'gyroscope':
        return t.details.capGyroscope;
      case 'magnetometer':
        return t.details.capMagnetometer;
      case 'light':
        return t.details.capLight;
      case 'proximity':
        return t.details.capProximity;
      case 'pressure':
        return t.details.capPressure;
      case 'fingerprint':
        return t.details.capFingerprint;
      case 'nfc':
        return t.details.capNfc;
      default:
        return id;
    }
  };

  const matchesConverterKeyword =
    query.length > 0 && /转换|进制|hex|dec|uuid|gsf|64|128|convert|uncertified|自定义/.test(query);

  const renderFieldRow = (field: InspectorField) => {
    const label = resolveI18nKey(field.labelKey, field.labelFallback);
    const detailText = field.detail ? resolveI18nKey(field.detail, field.detail) : null;
    const isFieldRevealed = !field.sensitive || revealSensitive || revealedFieldIds.has(field.id);
    const displayValue = field.value
      ? isFieldRevealed
        ? field.value
        : maskSensitiveValue(field.value)
      : null;
    const chip = stateChip(field.state);
    const rawCap = field.rawOutputId ? allCapturesById.get(field.rawOutputId) : undefined;

    return (
      <div
        key={`${field.group}-${field.id}`}
        className="m3-group-item inspector-row"
        data-testid={`inspector-field-${field.id}`}
      >
        <div className="inspector-row__main">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span className="md-title-small">{label}</span>
            <span className={`chip ${chip.cls}`}>{chip.label}</span>
          </div>

          {displayValue ? (
            <span className="mono inspector-row__value">{displayValue}</span>
          ) : (
            <span className="md-body-small" style={{ color: field.state === 'restricted' ? 'var(--md-sys-color-error)' : undefined }}>
              {field.state === 'restricted'
                ? t.details.stateRestricted
                : field.state === 'error'
                  ? t.details.stateError
                  : t.common.unavailable}
            </span>
          )}

          {detailText ? (
            <span
              className="md-body-small"
              style={{
                color:
                  field.id === 'bt_mac' && field.state === 'restricted'
                    ? 'var(--md-sys-color-error)'
                    : undefined,
              }}
            >
              {detailText}
            </span>
          ) : null}

          <span className="md-label-small mono" style={{ opacity: 0.68 }}>
            {field.sourceCommand}
          </span>

          {/* Inline quick actions (Converter / Google Uncertified Link / User-triggered BT Settings) */}
          {(field.converterPreset || field.externalLink || field.deviceAction) ? (
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', paddingTop: '4px' }}>
              {field.converterPreset ? (
                <Button
                  variant="tonal"
                  size="sm"
                  icon="calculate"
                  onClick={() => handleSendToConverter(field.converterPreset!)}
                  data-testid={`send-converter-${field.id}`}
                >
                  {t.details.sendToConverter}
                </Button>
              ) : null}
              {field.externalLink ? (
                <a
                  href={field.externalLink.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="md-btn md-btn--outlined md-btn--sm"
                  style={{ textDecoration: 'none' }}
                  data-testid={`ext-link-${field.id}`}
                >
                  <Icon name="open_in_new" size={16} />
                  <span>{resolveI18nKey(field.externalLink.labelKey)}</span>
                </a>
              ) : null}
              {field.deviceAction?.kind === 'open-bluetooth-settings' ? (
                <Button
                  variant="danger-tonal"
                  size="sm"
                  icon="bluetooth"
                  title={t.details.btSettingsActionNote}
                  onClick={() => void handleOpenBluetoothSettings()}
                  data-testid="open-bt-settings-btn"
                >
                  {t.details.openBtSettingsBtn}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="inspector-row__actions">
          {field.sensitive && field.value ? (
            <IconButton
              icon={isFieldRevealed ? 'visibility_off' : 'visibility'}
              label={isFieldRevealed ? t.details.hideSensitive : t.details.revealSensitive}
              onClick={() => {
                setRevealedFieldIds((prev) => {
                  const next = new Set(prev);
                  if (next.has(field.id)) next.delete(field.id);
                  else next.add(field.id);
                  return next;
                });
              }}
              data-testid={`reveal-${field.id}`}
            />
          ) : null}
          {field.copyValue ? (
            <IconButton
              icon="content_copy"
              label={`${t.common.copy} ${label}`}
              onClick={() => void handleCopyText(field.copyValue!)}
              data-testid={`copy-${field.id}`}
            />
          ) : null}
          {rawCap ? (
            <IconButton
              icon="code"
              label={t.details.inspectRawBtn}
              onClick={() => setRawDialogCapture(rawCap)}
              data-testid={`raw-${field.id}`}
            />
          ) : null}
        </div>
      </div>
    );
  };

  return (
    <div className="page-container" data-testid="details-page">
      {/* Mobile Return Strip (desktop uses the 6th Navigation Rail item directly) */}
      <div className="details-mobile-back">
        <Button
          variant="surface"
          size="sm"
          icon="arrow_back"
          onClick={() => onNavigate('overview')}
          data-testid="details-mobile-back-btn"
        >
          {t.details.backToOverview}
        </Button>
      </div>

      {/* Compact Expressive Hardware Summary Strip + Global Actions */}
      <section className="m3-tile m3-tile--surface-high" style={{ padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span className="chip chip--primary mono">
              Android {overview?.androidVersion ?? '—'}
              {overview?.apiLevel ? ` (API ${overview.apiLevel})` : ''}
            </span>
            {overview?.memory ? (
              <span className="chip chip--secondary mono tabular">
                RAM {formatBytes(overview.memory.totalBytes)}
              </span>
            ) : null}
            {overview?.storage ? (
              <span className="chip chip--neutral mono tabular">
                Storage {formatBytes(overview.storage.totalBytes)}
              </span>
            ) : null}
            {overview?.primaryAbi ? (
              <span className="chip chip--neutral mono">{overview.primaryAbi}</span>
            ) : null}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <Button
              variant="surface"
              size="sm"
              icon={revealSensitive ? 'visibility_off' : 'visibility'}
              onClick={() => setRevealSensitive((v) => !v)}
              data-testid="details-toggle-sensitive"
            >
              {revealSensitive ? t.details.hideSensitive : t.details.revealSensitive}
            </Button>
            <Button
              variant="surface"
              size="sm"
              icon="download"
              onClick={() => {
                setExportIncludeSensitive(false);
                setExportOpen(true);
              }}
              data-testid="details-export-btn"
            >
              {t.details.exportBtn}
            </Button>
            <Button
              variant="tonal"
              size="sm"
              icon="refresh"
              disabled={isCurrentLoading}
              onClick={() => void handleRefreshAll()}
              data-testid="details-refresh-btn"
            >
              {t.details.refreshAll}
            </Button>
          </div>
        </div>

        <p className="md-body-small" style={{ margin: 0 }}>
          {t.details.rawNotice}
        </p>

        {/* Search + Google Uncertified Quick Link */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <div className="search-field" style={{ flex: '1 1 280px' }}>
            <Icon name="search" size={18} className="search-field__icon" />
            <input
              type="text"
              className="search-field__input"
              placeholder={t.details.searchPlaceholder}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label={t.details.searchPlaceholder}
              data-testid="details-search-input"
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

          <a
            href={GOOGLE_UNCERTIFIED_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="md-btn md-btn--outlined md-btn--sm"
            style={{ textDecoration: 'none' }}
            data-testid="details-google-uncertified-btn"
          >
            <Icon name="open_in_new" size={16} />
            <span>{t.details.googleUncertifiedLink}</span>
          </a>
        </div>
      </section>

      {/* 8-Group Horizontally Scrollable M3E Connected Tab Strip */}
      <div className="details-tabs-shell">
        {tabsCanScrollLeft ? (
          <IconButton
            icon="chevron_left"
            label="Scroll tabs left"
            tonal
            className="details-tabs-arrow details-tabs-arrow--left"
            onClick={() => scrollTabsBy(-220)}
            data-testid="details-tabs-scroll-left"
          />
        ) : null}
        <div
          ref={tabsScrollRef}
          className="details-tabs-scroll"
          role="tablist"
          aria-label={t.details.heading}
          onScroll={syncTabsScrollState}
        >
          <div className="md-connected-group details-tabs-group">
            {INSPECTOR_GROUPS.map((g) => {
              const active = activeGroup === g.id;
              return (
                <button
                  key={g.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`md-connected-group__item ${active ? 'md-connected-group__item--active' : ''}`}
                  onClick={(e) => {
                    setActiveGroup(g.id);
                    setSearchQuery('');
                    e.currentTarget.scrollIntoView({
                      behavior: 'smooth',
                      block: 'nearest',
                      inline: 'center',
                    });
                  }}
                  data-testid={`details-tab-${g.id}`}
                >
                  <Icon name={g.icon} size={17} filled={active} />
                  <span>{tabLabel(g.id)}</span>
                </button>
              );
            })}
          </div>
        </div>
        {tabsCanScrollRight ? (
          <IconButton
            icon="chevron_right"
            label="Scroll tabs right"
            tonal
            className="details-tabs-arrow details-tabs-arrow--right"
            onClick={() => scrollTabsBy(220)}
            data-testid="details-tabs-scroll-right"
          />
        ) : null}
      </div>

      {/* Sensitive ID Privacy Reminder on Identifiers / Network */}
      {(activeGroup === 'identifiers' || activeGroup === 'network') && !query ? (
        <div className="notice-banner notice-banner--info">
          <Icon name="verified_user" size={20} filled />
          <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
            <span>{t.details.sensitiveNotice}</span>
            {activeGroup === 'identifiers' ? (
              <span className="md-body-small">{t.details.googleUncertifiedDesc}</span>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Converter Tab or Search-Matched Converter Shortcut */}
      {activeGroup === 'converter' && !query ? (
        <IdConverterCard preset={converterPreset} />
      ) : (
        <>
          {query && loadedQueryableCount < totalQueryableCount ? (
            <div className="notice-banner notice-banner--info">
              <Icon name="search" size={18} />
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flex: 1, flexWrap: 'wrap' }}>
                <span className="md-body-small" style={{ color: 'inherit' }}>
                  {fmt(t.details.searchLoadedCount, {
                    loaded: loadedQueryableCount,
                    total: totalQueryableCount,
                  })}
                </span>
                <Button
                  variant="tonal"
                  size="sm"
                  icon="refresh"
                  onClick={() => void handleLoadAllGroups()}
                  data-testid="details-load-all-search-btn"
                >
                  {t.details.loadAllForSearch}
                </Button>
              </div>
            </div>
          ) : null}

          {matchesConverterKeyword ? (
            <div className="notice-banner notice-banner--info">
              <Icon name="calculate" size={20} filled />
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flex: 1, flexWrap: 'wrap' }}>
                <span>{t.details.converterTitle}</span>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <Button
                    variant="tonal"
                    size="sm"
                    icon="calculate"
                    onClick={() => {
                      setActiveGroup('converter');
                      setSearchQuery('');
                    }}
                  >
                    {t.details.tabConverter}
                  </Button>
                  <a
                    href={GOOGLE_UNCERTIFIED_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="md-btn md-btn--outlined md-btn--sm"
                    style={{ textDecoration: 'none' }}
                  >
                    <Icon name="open_in_new" size={16} />
                    <span>{t.details.googleUncertifiedLink}</span>
                  </a>
                </div>
              </div>
            </div>
          ) : null}

          {isCurrentLoading && !activeSnap && !query ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '14px', padding: '52px' }}>
              <ExpressiveLoader label={t.common.loading} />
              <span className="md-title-medium">{t.common.loading}</span>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
              {/* Primary Field List */}
              {visibleFields.length > 0 ? (
                <div className="m3-group-list">
                  {visibleFields.map((field) => renderFieldRow(field))}
                </div>
              ) : !query ? null : (
                <p className="md-body-small" style={{ margin: '4px 6px' }}>
                  {t.common.noResults}
                </p>
              )}

              {/* Specialized Section: CPU Register Clusters & Frequencies */}
              {activeGroup === 'chip_screen' && activeSnap?.cpuClusters && activeSnap.cpuClusters.length > 0 && !query ? (
                <section style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <h3 className="md-title-medium" style={{ paddingInline: '6px' }}>{t.details.secCpuClusters}</h3>
                  <div className="m3-group-list">
                    {activeSnap.cpuClusters.map((c, idx) => (
                      <div key={c.signature} className="m3-group-item kv-row">
                        <span className="md-title-small mono">
                          Cluster #{idx} · CPU {c.cores.join(', ')} ({c.cores.length} cores)
                        </span>
                        <span className="mono md-body-small">
                          impl={c.implementer ?? '—'} · arch={c.architecture ?? '—'} · part={c.part ?? '—'} · var={c.variant ?? '—'} · rev={c.revision ?? '—'}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}

              {activeGroup === 'chip_screen' && activeSnap?.cpuFreqs && activeSnap.cpuFreqs.length > 0 && !query ? (
                <section style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <h3 className="md-title-medium" style={{ paddingInline: '6px' }}>{t.details.secCpuFreqs}</h3>
                  <div className="m3-group-list">
                    {activeSnap.cpuFreqs.map((f, idx) => (
                      <div key={idx} className="m3-group-item kv-row">
                        <span className="md-title-small mono">
                          CPU {f.cpus.join(', ')}
                        </span>
                        {f.restricted ? (
                          <span className="chip chip--error">{t.details.stateRestricted} (Permission denied)</span>
                        ) : (
                          <span className="mono md-body-small tabular">
                            {f.minKhz ? `${Math.round(f.minKhz / 1000)} MHz` : '—'} –{' '}
                            {f.maxKhz ? `${Math.round(f.maxKhz / 1000)} MHz` : '—'}
                            {f.curKhz ? ` · cur ${Math.round(f.curKhz / 1000)} MHz` : ''}
                            {f.governor ? ` · ${f.governor}` : ''}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}

              {/* Specialized Section: Memory & Storage Progress + Mounts */}
              {activeGroup === 'memory_mounts' && activeSnap ? (
                <>
                  {(activeSnap.ramPercent !== null && activeSnap.ramPercent !== undefined) ||
                  (activeSnap.storagePercent !== null && activeSnap.storagePercent !== undefined) ? (
                    <div className="bento-grid">
                      {activeSnap.ramPercent !== null && activeSnap.ramPercent !== undefined ? (
                        <div className="m3-tile m3-tile--secondary col-span-6" style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                          <div className="kv-row">
                            <span className="md-title-small">{t.overview.ram}</span>
                            <span className="chip chip--pill tabular">{Math.round(activeSnap.ramPercent)}%</span>
                          </div>
                          <LinearProgress
                            value={activeSnap.ramPercent}
                            color="var(--md-sys-color-secondary)"
                            trackColor="color-mix(in srgb, var(--md-sys-color-on-secondary-container) 16%, transparent)"
                          />
                        </div>
                      ) : null}
                      {activeSnap.storagePercent !== null && activeSnap.storagePercent !== undefined ? (
                        <div className="m3-tile m3-tile--surface-high col-span-6" style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                          <div className="kv-row">
                            <span className="md-title-small">{t.overview.storage}</span>
                            <span className="chip chip--pill tabular">{Math.round(activeSnap.storagePercent)}%</span>
                          </div>
                          <LinearProgress value={activeSnap.storagePercent} />
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {activeSnap.mounts && activeSnap.mounts.length > 0 ? (
                    <section style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap', paddingInline: '6px' }}>
                        <h3 className="md-title-medium">{t.details.secMounts}</h3>
                        <Button
                          variant="surface"
                          size="sm"
                          onClick={() => setShowAllMounts((v) => !v)}
                        >
                          {showAllMounts
                            ? t.details.mountsPrimaryOnly
                            : fmt(t.details.mountsShowAll, { count: activeSnap.mounts.length })}
                        </Button>
                      </div>
                      <div className="m3-group-list">
                        {filteredMounts.map((m, idx) => (
                          <div key={`${m.mountPoint}-${idx}`} className="m3-group-item" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                            <div className="kv-row">
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                <span className="mono md-title-small">{m.mountPoint}</span>
                                <span className="chip chip--secondary mono">{m.fsType}</span>
                                <span className={`chip ${m.readOnly ? 'chip--neutral' : 'chip--tertiary'} mono`}>
                                  {m.readOnly ? 'ro' : 'rw'}
                                </span>
                              </div>
                              {m.totalBytes !== null && m.usedBytes !== null ? (
                                <span className="mono md-body-small tabular">
                                  {formatBytes(m.usedBytes)} / {formatBytes(m.totalBytes)}
                                  {m.usePercent !== null ? ` (${m.usePercent}%)` : ''}
                                </span>
                              ) : null}
                            </div>
                            <span className="mono md-label-small" style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
                              {m.device}
                            </span>
                            {m.usePercent !== null ? <LinearProgress value={m.usePercent} /> : null}
                          </div>
                        ))}
                      </div>
                    </section>
                  ) : null}
                </>
              ) : null}

              {/* Specialized Section: Thermal Zones */}
              {activeGroup === 'battery_thermal' && filteredThermal.length > 0 ? (
                <section style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <h3 className="md-title-medium" style={{ paddingInline: '6px' }}>{t.details.secThermalZones}</h3>
                  <div className="m3-group-list">
                    {filteredThermal.map((z) => (
                      <div key={z.id} className="m3-group-item kv-row">
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          <span className="mono md-title-small">{z.name}</span>
                          {z.category ? <span className="chip chip--neutral mono">{z.category}</span> : null}
                          <span className="chip chip--secondary mono">{z.source}</span>
                        </div>
                        {z.restricted ? (
                          <span className="chip chip--error">Permission denied (raw)</span>
                        ) : (
                          <span className="mono md-title-small tabular">
                            {z.tempC !== null ? `${z.tempC.toFixed(1)} °C` : z.rawTemp ?? 'N/A'}
                            {z.scaleNote ? (
                              <span className="md-label-small" style={{ marginLeft: '8px', opacity: 0.72 }}>
                                ({z.scaleNote})
                              </span>
                            ) : null}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}

              {/* Specialized Section: Cameras & Sensors */}
              {activeGroup === 'camera_sensors' && activeSnap ? (
                <>
                  {activeSnap.cameras && activeSnap.cameras.length > 0 && !query ? (
                    <section style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      <h3 className="md-title-medium" style={{ paddingInline: '6px' }}>{t.details.secCameras}</h3>
                      <div className="m3-group-list">
                        {activeSnap.cameras.map((cam) => (
                          <div key={cam.id} className="m3-group-item" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                              <Icon name="camera_alt" size={18} />
                              <strong className="mono md-title-small">Camera #{cam.id}</strong>
                              {cam.facing ? <span className="chip chip--primary mono">{cam.facing}</span> : null}
                              {cam.isLogicalMultiCamera ? (
                                <span className="chip chip--tertiary">Logical Multi-Camera</span>
                              ) : null}
                              {cam.megapixelsDerived !== null ? (
                                <span className="chip chip--secondary mono tabular">
                                  ~{cam.megapixelsDerived} MP
                                </span>
                              ) : null}
                            </div>
                            <div className="spec-list">
                              <div className="spec-item">
                                <span className="spec-item__label">Pixel array (raw)</span>
                                <span className="spec-item__value mono">
                                  {cam.pixelWidth && cam.pixelHeight
                                    ? `${cam.pixelWidth} × ${cam.pixelHeight}`
                                    : 'N/A (raw unavailable)'}
                                </span>
                              </div>
                              <div className="spec-item">
                                <span className="spec-item__label">Aperture / Focal length</span>
                                <span className="spec-item__value mono">
                                  {[
                                    cam.apertures.join(', ') || null,
                                    cam.focalLengthsMm.length > 0
                                      ? `${cam.focalLengthsMm.join(', ')} mm`
                                      : null,
                                    cam.eqFocalLength35mmDerived
                                      ? `(~${cam.eqFocalLength35mmDerived} mm eq.)`
                                      : null,
                                  ]
                                    .filter(Boolean)
                                    .join(' · ') || 'N/A (raw unavailable)'}
                                </span>
                              </div>
                              <div className="spec-item">
                                <span className="spec-item__label">Sensor size / Pitch / FOV</span>
                                <span className="spec-item__value mono">
                                  {cam.sensorWidthMm && cam.sensorHeightMm
                                    ? `${cam.sensorWidthMm}×${cam.sensorHeightMm} mm${
                                        cam.pixelPitchUmDerived ? ` · ${cam.pixelPitchUmDerived} µm` : ''
                                      }${cam.fovHorizontalDegDerived ? ` · ${cam.fovHorizontalDegDerived}°` : ''}`
                                    : 'N/A (raw unavailable)'}
                                </span>
                              </div>
                              <div className="spec-item">
                                <span className="spec-item__label">ISO / Zoom / Flash / Orient</span>
                                <span className="spec-item__value mono">
                                  {[
                                    cam.isoRange ? `ISO ${cam.isoRange}` : null,
                                    cam.maxZoom ? `Zoom ${cam.maxZoom}` : null,
                                    cam.hasFlash !== null ? `Flash ${cam.hasFlash ? 'Yes' : 'No'}` : null,
                                    cam.orientationDeg !== null ? `${cam.orientationDeg}°` : null,
                                  ]
                                    .filter(Boolean)
                                    .join(' · ') || 'N/A (raw unavailable)'}
                                </span>
                              </div>
                              {cam.maxVideoDimension ? (
                                <div className="spec-item">
                                  <span className="spec-item__label">Max stream dim</span>
                                  <span className="spec-item__value mono">{cam.maxVideoDimension}</span>
                                </div>
                              ) : null}
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  ) : null}

                  {activeSnap.sensorFeatureBadges && activeSnap.sensorFeatureBadges.length > 0 && !query ? (
                    <section style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      <h3 className="md-title-medium" style={{ paddingInline: '6px' }}>{t.details.secSensorCaps}</h3>
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        {activeSnap.sensorFeatureBadges.map((b) => (
                          <span
                            key={b.id}
                            className={`chip chip--pill ${b.present ? 'chip--success' : 'chip--neutral'}`}
                          >
                            <Icon name={b.present ? 'check_circle' : 'close'} size={15} filled={b.present} />
                            <span>{sensorCapLabel(b.id)}</span>
                          </span>
                        ))}
                      </div>
                    </section>
                  ) : null}

                  {filteredSensors.length > 0 ? (
                    <section style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      <h3 className="md-title-medium" style={{ paddingInline: '6px' }}>{t.details.secSensorList}</h3>
                      <div className="m3-group-list">
                        {filteredSensors.map((s) => (
                          <div key={s.handle} className="m3-group-item inspector-row">
                            <div className="inspector-row__main">
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                <span className="mono md-title-small">{s.name}</span>
                                <span className="chip chip--neutral">{s.vendor}</span>
                              </div>
                              <span className="mono md-body-small">{s.type}</span>
                              <span className="mono md-label-small" style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
                                {[
                                  s.maxRange ? `maxRange=${s.maxRange}` : null,
                                  s.resolution ? `res=${s.resolution}` : null,
                                  s.powerMa ? `power=${s.powerMa}mA` : null,
                                  s.minDelayUs !== null ? `minDelay=${s.minDelayUs}µs` : null,
                                  s.maxRateHzDerived !== null ? `(~${s.maxRateHzDerived} Hz)` : null,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </span>
                            </div>
                            <IconButton
                              icon="content_copy"
                              label={`${t.common.copy} ${s.name}`}
                              onClick={() => void handleCopyText(`${s.name} (${s.vendor}) - ${s.type}`)}
                            />
                          </div>
                        ))}
                      </div>
                    </section>
                  ) : null}
                </>
              ) : null}
            </div>
          )}
        </>
      )}

      {/* Raw Command Output Provenance Dialog */}
      <Dialog
        open={Boolean(rawDialogCapture)}
        wide
        title={t.details.rawDialogTitle}
        icon="code"
        onClose={() => setRawDialogCapture(null)}
        footer={
          <Button variant="filled" onClick={() => setRawDialogCapture(null)}>
            {t.common.close}
          </Button>
        }
      >
        {rawDialogCapture ? (
          <>
            <CommandPreview command={rawDialogCapture.command} />
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <span className="chip chip--neutral mono">
                exitCode: {rawDialogCapture.exitCode ?? 'null'}
              </span>
            </div>
            <pre className="terminal-output" style={{ maxHeight: '420px' }}>
              {[rawDialogCapture.stdout.trim(), rawDialogCapture.stderr.trim()]
                .filter(Boolean)
                .join('\n\n--- stderr ---\n') || '(empty output)'}
            </pre>
          </>
        ) : null}
      </Dialog>

      {/* Redacted-by-Default Export Snapshot Dialog */}
      <Dialog
        open={exportOpen}
        wide
        title={t.details.exportTitle}
        icon="download"
        onClose={() => setExportOpen(false)}
        footer={
          <>
            <Button variant="text" onClick={() => setExportOpen(false)}>
              {t.common.close}
            </Button>
            <Button
              variant="outlined"
              icon="content_copy"
              onClick={() => exportPreview && void handleCopyText(exportPreview.text)}
            >
              {t.details.exportCopyText}
            </Button>
            <Button
              variant="tonal"
              icon="content_copy"
              onClick={() => exportPreview && void handleCopyText(exportPreview.json)}
            >
              {t.details.exportCopyJson}
            </Button>
            <Button variant="filled" icon="download" onClick={handleDownloadJson}>
              {t.details.exportDownloadJson}
            </Button>
          </>
        }
      >
        <p className="md-body-small" style={{ margin: 0 }}>
          {t.details.exportDesc}
        </p>
        <label className="install-checkbox-row">
          <input
            type="checkbox"
            checked={exportIncludeSensitive}
            onChange={(e) => setExportIncludeSensitive(e.target.checked)}
            data-testid="export-include-sensitive"
          />
          <span>{t.details.exportIncludeSensitive}</span>
        </label>
        {exportPreview ? (
          <pre className="terminal-output" style={{ maxHeight: '360px' }} data-testid="export-preview">
            {exportPreview.json}
          </pre>
        ) : null}
      </Dialog>
    </div>
  );
}
