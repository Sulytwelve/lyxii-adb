import {
  decodeVulkanVersion,
  deriveWifiChannelFromMhz,
  isPermissionDeniedOutput,
  isUnsupportedOutput,
  parseBatteryDetailed,
  parseCameraDump,
  parseCpuFreqBatch,
  parseCpuInfo,
  parseDfAll,
  parseDisplayDump,
  parseGetPropDump,
  parseGsfQueryOutput,
  parseIpAddr,
  parseMemInfoDetailed,
  parsePmFeatures,
  parseProcMounts,
  parseSensorService,
  parseSurfaceFlingerGles,
  parseThermalService,
  parseThermalZonesBatch,
  parseUptimeSeconds,
  parseWifiDump,
  parseWmSize,
  type CameraEntryRaw,
  type CpuClusterRaw,
  type CpuFreqClusterSummary,
  type MountEntry,
  type SensorEntryRaw,
  type ThermalZoneEntry,
} from '../parsers/inspector-parsers';
import { assertValidUserId, sanitizeUntrustedText } from '../shell-escape';
import type { DeviceClient, ShellResult } from '../types';
import { convertIdentifier } from '../../utils/id-converter';
import { formatBytes, formatHexId } from '../../utils/format';

export const GOOGLE_UNCERTIFIED_URL = 'https://www.google.com/android/uncertified/';

export type InspectorGroupId =
  | 'identifiers'
  | 'system'
  | 'chip_screen'
  | 'memory_mounts'
  | 'battery_thermal'
  | 'network'
  | 'camera_sensors'
  | 'converter';

export type InspectorFieldState =
  | 'raw'
  | 'derived'
  | 'restricted'
  | 'unsupported'
  | 'error';

export interface InspectorField {
  id: string;
  group: InspectorGroupId;
  section: string;
  labelKey: string;
  labelFallback?: string;
  state: InspectorFieldState;
  value: string | null;
  copyValue?: string;
  detail?: string;
  sourceCommand: string;
  rawOutputId?: string;
  sensitive?: boolean;
  converterPreset?: {
    value: string;
    mode: '64' | '128';
    hint: 'hex' | 'decimal' | 'auto';
  };
  externalLink?: {
    url: string;
    labelKey: string;
  };
  deviceAction?: {
    kind: 'open-bluetooth-settings';
    commandPreview: string;
  };
}

export interface RawCommandCapture {
  id: string;
  group: InspectorGroupId;
  command: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  capturedAt: number;
  containsSensitive?: boolean;
}

export interface InspectorGroupSnapshot {
  group: InspectorGroupId;
  loadedAt: number;
  fields: InspectorField[];
  rawCaptures: RawCommandCapture[];
  // Structured supplementary lists for specialized rich tables inside specific groups
  cpuClusters?: CpuClusterRaw[];
  cpuFreqs?: CpuFreqClusterSummary[];
  mounts?: MountEntry[];
  ramPercent?: number | null;
  storagePercent?: number | null;
  thermalZones?: ThermalZoneEntry[];
  cameras?: CameraEntryRaw[];
  sensors?: SensorEntryRaw[];
  sensorFeatureBadges?: Array<{ id: string; present: boolean }>;
}

const MAX_CAPTURE_CHARS = 120_000;

async function runCapturedReadOnly(
  client: DeviceClient,
  group: InspectorGroupId,
  id: string,
  argv: readonly string[] | null,
  containsSensitive = false,
): Promise<{ result: ShellResult | null; capture: RawCommandCapture; error?: string }> {
  if (!argv) {
    const error = 'Android user unknown. Query skipped.';
    return {
      result: null, error,
      capture: { id, group, command: error, exitCode: null, stdout: '', stderr: '', capturedAt: Date.now(), containsSensitive },
    };
  }
  // Unfiltered dumps can include identifiers even when the parsed field is public.
  containsSensitive ||= argv[0] === 'dumpsys' || (argv[0] === 'getprop' && argv.length === 1);
  try {
    const result = await client.exec(argv);
    const stdout = sanitizeUntrustedText(result.stdout);
    const stderr = sanitizeUntrustedText(result.stderr);
    const truncatedOut =
      stdout.length > MAX_CAPTURE_CHARS
        ? `${stdout.slice(0, MAX_CAPTURE_CHARS)}\n… [truncated ${stdout.length - MAX_CAPTURE_CHARS} chars]`
        : stdout;
    return {
      result,
      capture: {
        id,
        group,
        command: result.commandPreview,
        exitCode: result.exitCode,
        stdout: truncatedOut,
        stderr,
        capturedAt: Date.now(),
        containsSensitive,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      result: null,
      error: msg,
      capture: {
        id,
        group,
        command: `adb shell ${argv.join(' ')}`,
        exitCode: null,
        stdout: '',
        stderr: sanitizeUntrustedText(msg),
        capturedAt: Date.now(),
        containsSensitive,
      },
    };
  }
}

/**
 * Explicit user-triggered device action (NOT part of read-only queries) to open
 * Android Bluetooth settings when Android 8.0+ hides Bluetooth MAC from shell.
 */
export async function openBluetoothSettingsOnDevice(client: DeviceClient): Promise<ShellResult> {
  return client.exec(['am', 'start', '-a', 'android.settings.BLUETOOTH_SETTINGS']);
}

function propField(
  props: Map<string, string>,
  key: string,
  meta: Omit<InspectorField, 'state' | 'value' | 'copyValue' | 'sourceCommand'>,
  rawOutputId: string,
): InspectorField {
  const val = props.get(key)?.trim();
  if (val) {
    return {
      ...meta,
      state: 'raw',
      value: val,
      copyValue: val,
      sourceCommand: `getprop ${key}`,
      rawOutputId,
    };
  }
  return {
    ...meta,
    state: 'unsupported',
    value: null,
    sourceCommand: `getprop ${key}`,
    rawOutputId,
  };
}

// Batched read-only probes (static literal scripts, zero external/user interpolation)
const CPUFREQ_BATCH_SCRIPT =
  'for c in /sys/devices/system/cpu/cpu[0-9]*; do ' +
  'n=${c##*/cpu}; ' +
  'r(){ if [ ! -e "$1" ]; then printf NA; elif [ ! -r "$1" ]; then printf DENIED; else v=$(cat "$1" 2>/dev/null); [ -n "$v" ] && printf "%s" "$v" || printf DENIED; fi; }; ' +
  'printf "CPU%s\\t%s\\t%s\\t%s\\t%s\\n" "$n" "$(r "$c/cpufreq/cpuinfo_min_freq")" "$(r "$c/cpufreq/cpuinfo_max_freq")" "$(r "$c/cpufreq/scaling_cur_freq")" "$(r "$c/cpufreq/scaling_governor")"; ' +
  'done';

const BATTERY_SYSFS_BATCH_SCRIPT =
  'for k in current_now charge_full_design charge_full cycle_count time_to_full_now; do ' +
  'p="/sys/class/power_supply/battery/$k"; ' +
  'if [ ! -e "$p" ]; then printf "%s\\tNA\\n" "$k"; ' +
  'elif [ ! -r "$p" ]; then printf "%s\\tDENIED\\n" "$k"; ' +
  'else v=$(cat "$p" 2>/dev/null); [ -n "$v" ] && printf "%s\\t%s\\n" "$k" "$v" || printf "%s\\tDENIED\\n" "$k"; fi; ' +
  'done';

const THERMAL_SYSFS_BATCH_SCRIPT =
  'for z in /sys/class/thermal/thermal_zone*; do ' +
  '[ -d "$z" ] || continue; ' +
  'id=${z##*/}; ' +
  'r(){ if [ ! -e "$1" ]; then printf NA; elif [ ! -r "$1" ]; then printf DENIED; else v=$(cat "$1" 2>/dev/null); [ -n "$v" ] && printf "%s" "$v" || printf DENIED; fi; }; ' +
  'printf "%s\\t%s\\t%s\\n" "$id" "$(r "$z/type")" "$(r "$z/temp")"; ' +
  'done';

const STORAGE_BLOCK_PROBE_SCRIPT =
  'for p in /sys/block/sda/device/vendor /sys/block/sda/device/model /sys/block/mmcblk0/device/name; do ' +
  'if [ -r "$p" ]; then printf "%s=%s\\n" "$p" "$(cat "$p" 2>/dev/null)"; ' +
  'elif [ -e "$p" ]; then printf "%s=DENIED\\n" "$p"; fi; ' +
  'done';

export async function queryInspectorGroup(
  client: DeviceClient,
  group: InspectorGroupId,
  options: { userId: number | null },
): Promise<InspectorGroupSnapshot> {
  const uid = options.userId === null ? null : String(assertValidUserId(options.userId));
  const secureSetting = (key: string) => uid === null ? null : ['settings', '--user', uid, 'get', 'secure', key];
  const loadedAt = Date.now();

  if (group === 'converter') {
    return { group, loadedAt, fields: [], rawCaptures: [] };
  }

  if (group === 'identifiers') {
    const [androidIdCap, gsfCap, serialPropCap, phoneSubCap, drmCap] = await Promise.all([
      runCapturedReadOnly(client, group, 'id-android-id', secureSetting('android_id'), true),
      runCapturedReadOnly(
        client,
        group,
        'id-gsf',
        uid === null ? null : [
          'content', 'query', '--uri', 'content://com.google.android.gsf.gservices', '--user', uid, '--where', "name='android_id'",
        ],
        true,
      ),
      runCapturedReadOnly(client, group, 'id-serial', ['getprop', 'ro.serialno'], true),
      runCapturedReadOnly(client, group, 'id-imei', ['dumpsys', 'iphonesubinfo'], true),
      runCapturedReadOnly(client, group, 'id-drm', ['dumpsys', 'media.drm'], false),
    ]);

    const rawCaptures = [
      androidIdCap.capture,
      gsfCap.capture,
      serialPropCap.capture,
      phoneSubCap.capture,
      drmCap.capture,
    ];
    const fields: InspectorField[] = [];

    // 1. Android ID (SSAID)
    const aidOut = androidIdCap.result?.stdout.trim() ?? '';
    const aidErr = androidIdCap.result?.stderr ?? '';
    if (androidIdCap.error) {
      fields.push({
        id: 'android_id',
        group,
        section: 'identifiers',
        labelKey: 'details.fieldAndroidId',
        state: 'error',
        value: null,
        detail: androidIdCap.error,
        sourceCommand: androidIdCap.capture.command,
        rawOutputId: androidIdCap.capture.id,
        sensitive: true,
      });
    } else if (isPermissionDeniedOutput(aidOut, aidErr, androidIdCap.result?.exitCode ?? null)) {
      fields.push({
        id: 'android_id',
        group,
        section: 'identifiers',
        labelKey: 'details.fieldAndroidId',
        state: 'restricted',
        value: null,
        sourceCommand: androidIdCap.capture.command,
        rawOutputId: androidIdCap.capture.id,
        sensitive: true,
      });
    } else if (/^[0-9a-f]{8,16}$/i.test(aidOut)) {
      const normalized = aidOut.toLowerCase();
      fields.push({
        id: 'android_id',
        group,
        section: 'identifiers',
        labelKey: 'details.fieldAndroidId',
        state: 'raw',
        value: normalized,
        copyValue: normalized,
        detail: 'details.scopeAndroidId',
        sourceCommand: androidIdCap.capture.command,
        rawOutputId: androidIdCap.capture.id,
        sensitive: true,
        converterPreset: { value: normalized, mode: '64', hint: 'hex' },
      });
    } else {
      fields.push({
        id: 'android_id',
        group,
        section: 'identifiers',
        labelKey: 'details.fieldAndroidId',
        state: 'unsupported',
        value: null,
        detail: 'details.scopeAndroidId',
        sourceCommand: androidIdCap.capture.command,
        rawOutputId: androidIdCap.capture.id,
        sensitive: true,
      });
    }

    // 2. GSF ID (Decimal + deterministic derived 16-char Hex + Google Uncertified Registration link)
    const gsfParsed = gsfCap.error
      ? { status: 'error' as const, decimalValue: null, detail: gsfCap.error }
      : parseGsfQueryOutput(
          gsfCap.result?.stdout ?? '',
          gsfCap.result?.stderr ?? '',
          gsfCap.result?.exitCode ?? null,
        );

    if (gsfParsed.status === 'raw' && gsfParsed.decimalValue) {
      const conv = convertIdentifier(gsfParsed.decimalValue, { mode: '64', inputHint: 'decimal' });
      const hexValue = conv.ok && conv.value.bitWidth === 64 ? conv.value.hexLower : null;
      fields.push({
        id: 'gsf_id_decimal',
        group,
        section: 'identifiers',
        labelKey: 'details.fieldGsfIdDec',
        state: 'raw',
        value: gsfParsed.decimalValue,
        copyValue: gsfParsed.decimalValue,
        detail: 'details.scopeGsfId',
        sourceCommand: gsfCap.capture.command,
        rawOutputId: gsfCap.capture.id,
        sensitive: true,
        converterPreset: { value: gsfParsed.decimalValue, mode: '64', hint: 'decimal' },
        externalLink: {
          url: GOOGLE_UNCERTIFIED_URL,
          labelKey: 'details.googleUncertifiedLink',
        },
      });
      if (hexValue) {
        fields.push({
          id: 'gsf_id_hex',
          group,
          section: 'identifiers',
          labelKey: 'details.fieldGsfIdHex',
          state: 'derived',
          value: hexValue,
          copyValue: hexValue,
          detail: 'BigInt(gsf_decimal) -> 16-char zero-padded HEX',
          sourceCommand: gsfCap.capture.command,
          rawOutputId: gsfCap.capture.id,
          sensitive: true,
          converterPreset: { value: hexValue, mode: '64', hint: 'hex' },
        });
      }
    } else {
      fields.push({
        id: 'gsf_id_decimal',
        group,
        section: 'identifiers',
        labelKey: 'details.fieldGsfIdDec',
        state: gsfParsed.status,
        value: null,
        detail: gsfParsed.status === 'unsupported' ? 'details.scopeGsfMissing' : 'details.scopeGsfRestricted',
        sourceCommand: gsfCap.capture.command,
        rawOutputId: gsfCap.capture.id,
        sensitive: true,
        externalLink: {
          url: GOOGLE_UNCERTIFIED_URL,
          labelKey: 'details.googleUncertifiedLink',
        },
      });
    }

    // 3. GAID (Honest boundary: requires GMS Binder API / private storage, unavailable via pure read-only ADB)
    fields.push({
      id: 'gaid',
      group,
      section: 'identifiers',
      labelKey: 'details.fieldGaid',
      state: 'restricted',
      value: null,
      detail: 'details.scopeGaidUnavailable',
      sourceCommand: 'GMS AdvertisingIdClient API (unavailable via pure non-root ADB)',
      sensitive: true,
    });

    // 4. Device Serial
    const propSerial = serialPropCap.result?.stdout.trim() ?? '';
    const transportSerial = client.transportInfo.serial;
    const serialVal = propSerial || transportSerial || null;
    fields.push({
      id: 'device_serial',
      group,
      section: 'identifiers',
      labelKey: 'details.fieldSerial',
      state: serialVal ? 'raw' : 'unsupported',
      value: serialVal,
      copyValue: serialVal ?? undefined,
      sourceCommand: propSerial ? 'getprop ro.serialno' : 'WebUSB ADB transport descriptor',
      rawOutputId: serialPropCap.capture.id,
      sensitive: true,
    });

    // 5. IMEI / MEID (Safe check only; never invoke brittle undocumented service call transaction numbers)
    const phoneOut = phoneSubCap.result?.stdout ?? '';
    const phoneErr = phoneSubCap.result?.stderr ?? '';
    const imeiMatch = phoneOut.match(/\bDevice ID\s*=\s*([0-9A-Fa-f]{14,16})\b/);
    if (imeiMatch?.[1]) {
      fields.push({
        id: 'imei',
        group,
        section: 'identifiers',
        labelKey: 'details.fieldImei',
        state: 'raw',
        value: imeiMatch[1],
        copyValue: imeiMatch[1],
        detail: 'details.scopeImeiNote',
        sourceCommand: phoneSubCap.capture.command,
        rawOutputId: phoneSubCap.capture.id,
        sensitive: true,
      });
    } else {
      const denied =
        isPermissionDeniedOutput(phoneOut, phoneErr, phoneSubCap.result?.exitCode ?? null) ||
        phoneOut.trim().length > 0;
      fields.push({
        id: 'imei',
        group,
        section: 'identifiers',
        labelKey: 'details.fieldImei',
        state: denied ? 'restricted' : 'unsupported',
        value: null,
        detail: 'details.scopeImeiNote',
        sourceCommand: phoneSubCap.capture.command,
        rawOutputId: phoneSubCap.capture.id,
        sensitive: true,
      });
    }

    // 6. Widevine / MediaDRM level (non-sensitive capability metadata)
    const drmOut = drmCap.result?.stdout ?? '';
    const wvSecMatch = drmOut.match(/securityLevel[^A-Za-z0-9]*(L[123])\b/i);
    const wvVerMatch = drmOut.match(/Widevine[\s\S]{0,200}?version[:=\s]+([^\s,\n]+)/i);
    fields.push({
      id: 'widevine_level',
      group,
      section: 'identifiers',
      labelKey: 'details.fieldWidevine',
      state: wvSecMatch?.[1] ? 'raw' : drmCap.error ? 'error' : 'unsupported',
      value: wvSecMatch?.[1]
        ? `${wvSecMatch[1]}${wvVerMatch?.[1] ? ` · v${wvVerMatch[1]}` : ''}`
        : null,
      copyValue: wvSecMatch?.[1] ?? undefined,
      sourceCommand: drmCap.capture.command,
      rawOutputId: drmCap.capture.id,
    });

    // 7. USB VID / PID
    const { vendorId, productId } = client.transportInfo;
    fields.push({
      id: 'usb_vid_pid',
      group,
      section: 'identifiers',
      labelKey: 'details.fieldUsbVidPid',
      state: vendorId !== null && productId !== null ? 'raw' : 'unsupported',
      value:
        vendorId !== null && productId !== null
          ? `${formatHexId(vendorId)} / ${formatHexId(productId)}`
          : null,
      copyValue:
        vendorId !== null && productId !== null
          ? `${formatHexId(vendorId)}:${formatHexId(productId)}`
          : undefined,
      sourceCommand: 'WebUSB USBDevice.vendorId / productId',
    });

    return { group, loadedAt, fields, rawCaptures };
  }

  if (group === 'system') {
    const [propsCap, kernelCap, uptimeCap, selinuxCap] = await Promise.all([
      runCapturedReadOnly(client, group, 'sys-getprop', ['getprop']),
      runCapturedReadOnly(client, group, 'sys-kernel', ['cat', '/proc/version']),
      runCapturedReadOnly(client, group, 'sys-uptime', ['cat', '/proc/uptime']),
      runCapturedReadOnly(client, group, 'sys-selinux', ['getenforce']),
    ]);

    const rawCaptures = [propsCap.capture, kernelCap.capture, uptimeCap.capture, selinuxCap.capture];
    const props = parseGetPropDump(propsCap.result?.stdout ?? '');
    const pid = propsCap.capture.id;
    const fields: InspectorField[] = [
      propField(props, 'ro.product.manufacturer', { id: 'manufacturer', group, section: 'device', labelKey: 'overview.manufacturer' }, pid),
      propField(props, 'ro.product.brand', { id: 'brand', group, section: 'device', labelKey: 'overview.brand' }, pid),
      propField(props, 'ro.product.model', { id: 'model', group, section: 'device', labelKey: 'overview.model' }, pid),
      propField(props, 'ro.product.name', { id: 'product_name', group, section: 'device', labelKey: 'details.fieldProductName' }, pid),
      propField(props, 'ro.product.device', { id: 'device_codename', group, section: 'device', labelKey: 'overview.codename' }, pid),
      propField(props, 'ro.product.board', { id: 'board', group, section: 'device', labelKey: 'details.fieldBoard' }, pid),
      propField(props, 'ro.soc.manufacturer', { id: 'soc_manufacturer', group, section: 'platform', labelKey: 'details.fieldSocManufacturer' }, pid),
      propField(props, 'ro.soc.model', { id: 'soc_model', group, section: 'platform', labelKey: 'details.fieldSocModel' }, pid),
      propField(props, 'ro.board.platform', { id: 'board_platform', group, section: 'platform', labelKey: 'details.fieldBoardPlatform' }, pid),
      propField(props, 'ro.hardware', { id: 'ro_hardware', group, section: 'platform', labelKey: 'details.fieldRoHardware' }, pid),
      propField(props, 'ro.build.version.release', { id: 'android_release', group, section: 'os', labelKey: 'overview.androidVersion' }, pid),
      propField(props, 'ro.build.version.sdk', { id: 'api_level', group, section: 'os', labelKey: 'overview.apiLevel' }, pid),
      propField(props, 'ro.product.first_api_level', { id: 'first_api_level', group, section: 'os', labelKey: 'details.fieldFirstApiLevel' }, pid),
      propField(props, 'ro.build.display.id', { id: 'build_display_id', group, section: 'os', labelKey: 'overview.buildId' }, pid),
      propField(props, 'ro.build.version.incremental', { id: 'build_incremental', group, section: 'os', labelKey: 'details.fieldBuildIncremental' }, pid),
      propField(props, 'ro.build.type', { id: 'build_type', group, section: 'os', labelKey: 'details.fieldBuildType' }, pid),
      propField(props, 'ro.build.tags', { id: 'build_tags', group, section: 'os', labelKey: 'details.fieldBuildTags' }, pid),
      propField(props, 'ro.build.version.security_patch', { id: 'security_patch', group, section: 'os', labelKey: 'overview.securityPatch' }, pid),
      propField(props, 'ro.vendor.build.security_patch', { id: 'vendor_patch', group, section: 'os', labelKey: 'details.fieldVendorPatch' }, pid),
      propField(props, 'gsm.version.baseband', { id: 'baseband', group, section: 'os', labelKey: 'details.fieldBaseband' }, pid),
      propField(props, 'ro.build.fingerprint', { id: 'fingerprint', group, section: 'os', labelKey: 'details.fieldFingerprint' }, pid),
      propField(props, 'ro.treble.enabled', { id: 'treble', group, section: 'security', labelKey: 'details.fieldTreble' }, pid),
      propField(props, 'ro.vndk.version', { id: 'vndk', group, section: 'security', labelKey: 'details.fieldVndk' }, pid),
      propField(props, 'ro.boot.slot_suffix', { id: 'ab_slot', group, section: 'security', labelKey: 'details.fieldAbSlot' }, pid),
      propField(props, 'ro.boot.dynamic_partitions', { id: 'dynamic_partitions', group, section: 'security', labelKey: 'details.fieldDynamicPartitions' }, pid),
      propField(props, 'ro.crypto.state', { id: 'crypto_state', group, section: 'security', labelKey: 'details.fieldCryptoState' }, pid),
      propField(props, 'ro.boot.verifiedbootstate', { id: 'verified_boot', group, section: 'security', labelKey: 'details.fieldVerifiedBoot' }, pid),
      propField(props, 'ro.boot.flash.locked', { id: 'bootloader_locked', group, section: 'security', labelKey: 'details.fieldBootloaderLocked' }, pid),
      propField(props, 'persist.sys.dalvik.vm.lib.2', { id: 'art_runtime', group, section: 'runtime', labelKey: 'details.fieldArtRuntime' }, pid),
      propField(props, 'dalvik.vm.heapsize', { id: 'vm_heapsize', group, section: 'runtime', labelKey: 'details.fieldVmHeapSize' }, pid),
      propField(props, 'dalvik.vm.isa.arm64.variant', { id: 'vm_isa_variant', group, section: 'runtime', labelKey: 'details.fieldVmIsaVariant' }, pid),
    ];

    const kernelText = kernelCap.result?.stdout.trim() ?? '';
    fields.push({
      id: 'kernel_version',
      group,
      section: 'os',
      labelKey: 'details.fieldKernelVersion',
      state: kernelText ? 'raw' : kernelCap.error ? 'error' : 'restricted',
      value: kernelText || null,
      copyValue: kernelText || undefined,
      sourceCommand: kernelCap.capture.command,
      rawOutputId: kernelCap.capture.id,
    });

    const uptimeParsed = parseUptimeSeconds(uptimeCap.result?.stdout ?? '');
    fields.push({
      id: 'uptime',
      group,
      section: 'os',
      labelKey: 'details.fieldUptime',
      state: uptimeParsed ? 'derived' : 'restricted',
      value: uptimeParsed ? `${uptimeParsed.formatted} (${Math.floor(uptimeParsed.rawSeconds)} s)` : null,
      copyValue: uptimeParsed ? String(Math.floor(uptimeParsed.rawSeconds)) : undefined,
      detail: uptimeParsed ? '/proc/uptime seconds -> d/h/m/s' : undefined,
      sourceCommand: uptimeCap.capture.command,
      rawOutputId: uptimeCap.capture.id,
    });

    const seOut = selinuxCap.result?.stdout.trim() ?? '';
    const seErr = selinuxCap.result?.stderr ?? '';
    fields.push({
      id: 'selinux',
      group,
      section: 'security',
      labelKey: 'details.fieldSelinux',
      state: seOut && !isPermissionDeniedOutput(seOut, seErr, selinuxCap.result?.exitCode ?? null)
        ? 'raw'
        : isPermissionDeniedOutput(seOut, seErr, selinuxCap.result?.exitCode ?? null)
          ? 'restricted'
          : 'unsupported',
      value: seOut && !/denied/i.test(seOut) ? seOut : null,
      copyValue: seOut || undefined,
      sourceCommand: selinuxCap.capture.command,
      rawOutputId: selinuxCap.capture.id,
    });

    return { group, loadedAt, fields, rawCaptures };
  }

  if (group === 'chip_screen') {
    const [
      nprocCap,
      unameCap,
      cpuInfoCap,
      cpuFreqCap,
      sfCap,
      wmSizeCap,
      wmDensityCap,
      displayCap,
      featuresCap,
      abiPropsCap,
    ] = await Promise.all([
      runCapturedReadOnly(client, group, 'chip-nproc', ['nproc']),
      runCapturedReadOnly(client, group, 'chip-uname', ['uname', '-m']),
      runCapturedReadOnly(client, group, 'chip-cpuinfo', ['cat', '/proc/cpuinfo'], true),
      runCapturedReadOnly(client, group, 'chip-cpufreq', ['sh', '-c', CPUFREQ_BATCH_SCRIPT]),
      runCapturedReadOnly(client, group, 'chip-sf', ['dumpsys', 'SurfaceFlinger']),
      runCapturedReadOnly(client, group, 'screen-size', ['wm', 'size']),
      runCapturedReadOnly(client, group, 'screen-density', ['wm', 'density']),
      runCapturedReadOnly(client, group, 'screen-display', ['dumpsys', 'display']),
      runCapturedReadOnly(client, group, 'chip-features', ['pm', 'list', 'features']),
      runCapturedReadOnly(client, group, 'chip-props', ['getprop']),
    ]);

    const rawCaptures = [
      nprocCap.capture,
      unameCap.capture,
      cpuInfoCap.capture,
      cpuFreqCap.capture,
      sfCap.capture,
      wmSizeCap.capture,
      wmDensityCap.capture,
      displayCap.capture,
      featuresCap.capture,
      abiPropsCap.capture,
    ];

    const props = parseGetPropDump(abiPropsCap.result?.stdout ?? '');
    const cpuInfo = parseCpuInfo(cpuInfoCap.result?.stdout ?? '');
    const cpuFreqs = parseCpuFreqBatch(cpuFreqCap.result?.stdout ?? '');
    const gles = parseSurfaceFlingerGles(sfCap.result?.stdout ?? '');
    const wmSize = parseWmSize(wmSizeCap.result?.stdout ?? '');
    const display = parseDisplayDump(
      displayCap.result?.stdout ?? '',
      wmSize.overrideWidth ?? wmSize.physicalWidth,
      wmSize.overrideHeight ?? wmSize.physicalHeight,
    );
    const features = parsePmFeatures(featuresCap.result?.stdout ?? '');

    const nprocVal = nprocCap.result?.stdout.trim();
    const coreCount =
      nprocVal && /^\d+$/.test(nprocVal)
        ? nprocVal
        : cpuInfo.coreCount > 0
          ? String(cpuInfo.coreCount)
          : null;

    const vulkanRaw = features.get('android.hardware.vulkan.version');
    const vulkanDecoded = typeof vulkanRaw === 'string' ? decodeVulkanVersion(vulkanRaw) : null;

    const fields: InspectorField[] = [
      {
        id: 'cpu_cores',
        group,
        section: 'cpu',
        labelKey: 'details.fieldCpuCores',
        state: coreCount ? 'raw' : 'unsupported',
        value: coreCount,
        copyValue: coreCount ?? undefined,
        sourceCommand: nprocCap.capture.command,
        rawOutputId: nprocCap.capture.id,
      },
      {
        id: 'cpu_arch',
        group,
        section: 'cpu',
        labelKey: 'details.fieldCpuArch',
        state: unameCap.result?.stdout.trim() ? 'raw' : 'unsupported',
        value: unameCap.result?.stdout.trim() || null,
        copyValue: unameCap.result?.stdout.trim() || undefined,
        sourceCommand: unameCap.capture.command,
        rawOutputId: unameCap.capture.id,
      },
      propField(props, 'ro.product.cpu.abilist', { id: 'cpu_abilist', group, section: 'cpu', labelKey: 'overview.supportedAbis' }, abiPropsCap.capture.id),
      propField(props, 'ro.product.cpu.abilist64', { id: 'cpu_abilist64', group, section: 'cpu', labelKey: 'details.fieldAbi64' }, abiPropsCap.capture.id),
      propField(props, 'ro.product.cpu.abilist32', { id: 'cpu_abilist32', group, section: 'cpu', labelKey: 'details.fieldAbi32' }, abiPropsCap.capture.id),
      {
        id: 'cpu_hardware_raw',
        group,
        section: 'cpu',
        labelKey: 'details.fieldCpuHardwareRaw',
        state: cpuInfo.hardware ? 'raw' : 'unsupported',
        value: cpuInfo.hardware,
        copyValue: cpuInfo.hardware ?? undefined,
        sourceCommand: cpuInfoCap.capture.command,
        rawOutputId: cpuInfoCap.capture.id,
      },
      {
        id: 'cpu_features',
        group,
        section: 'cpu',
        labelKey: 'details.fieldCpuFeatures',
        state: cpuInfo.features ? 'raw' : 'unsupported',
        value: cpuInfo.features,
        copyValue: cpuInfo.features ?? undefined,
        sourceCommand: cpuInfoCap.capture.command,
        rawOutputId: cpuInfoCap.capture.id,
      },
      // GPU (strictly raw driver strings)
      {
        id: 'gpu_vendor',
        group,
        section: 'gpu',
        labelKey: 'details.fieldGpuVendor',
        state: gles.vendor ? 'raw' : 'unsupported',
        value: gles.vendor,
        copyValue: gles.vendor ?? undefined,
        sourceCommand: sfCap.capture.command,
        rawOutputId: sfCap.capture.id,
      },
      {
        id: 'gpu_renderer',
        group,
        section: 'gpu',
        labelKey: 'details.fieldGpuRenderer',
        state: gles.renderer ? 'raw' : 'unsupported',
        value: gles.renderer,
        copyValue: gles.renderer ?? undefined,
        sourceCommand: sfCap.capture.command,
        rawOutputId: sfCap.capture.id,
      },
      {
        id: 'gpu_gles',
        group,
        section: 'gpu',
        labelKey: 'details.fieldGpuGles',
        state: gles.version ? 'raw' : 'unsupported',
        value: gles.version,
        copyValue: gles.version ?? undefined,
        sourceCommand: sfCap.capture.command,
        rawOutputId: sfCap.capture.id,
      },
      {
        id: 'gpu_vulkan',
        group,
        section: 'gpu',
        labelKey: 'details.fieldGpuVulkan',
        state: vulkanDecoded ? 'derived' : vulkanRaw === true ? 'raw' : 'unsupported',
        value: vulkanDecoded ? `${vulkanDecoded} (raw ${String(vulkanRaw)})` : vulkanRaw === true ? 'Supported' : null,
        copyValue: vulkanDecoded ?? undefined,
        detail: vulkanDecoded ? 'VK_MAKE_VERSION bitfield decode' : undefined,
        sourceCommand: featuresCap.capture.command,
        rawOutputId: featuresCap.capture.id,
      },
      propField(props, 'ro.hardware.egl', { id: 'gpu_egl_prop', group, section: 'gpu', labelKey: 'details.fieldEglDriver' }, abiPropsCap.capture.id),
      // Screen
      {
        id: 'screen_resolution',
        group,
        section: 'screen',
        labelKey: 'details.fieldResolution',
        state: wmSize.physicalWidth && wmSize.physicalHeight ? 'raw' : 'unsupported',
        value:
          wmSize.physicalWidth && wmSize.physicalHeight
            ? `${wmSize.physicalWidth} × ${wmSize.physicalHeight}${
                wmSize.overrideWidth && wmSize.overrideHeight
                  ? ` (override ${wmSize.overrideWidth} × ${wmSize.overrideHeight})`
                  : ''
              }`
            : null,
        copyValue:
          wmSize.physicalWidth && wmSize.physicalHeight
            ? `${wmSize.physicalWidth}x${wmSize.physicalHeight}`
            : undefined,
        sourceCommand: wmSizeCap.capture.command,
        rawOutputId: wmSizeCap.capture.id,
      },
      {
        id: 'screen_aspect',
        group,
        section: 'screen',
        labelKey: 'details.fieldAspectRatio',
        state: wmSize.aspectRatio ? 'derived' : 'unsupported',
        value: wmSize.aspectRatio,
        copyValue: wmSize.aspectRatio ?? undefined,
        detail: 'gcd(width, height)',
        sourceCommand: wmSizeCap.capture.command,
        rawOutputId: wmSizeCap.capture.id,
      },
      {
        id: 'screen_density',
        group,
        section: 'screen',
        labelKey: 'details.fieldDensityDpi',
        state: wmDensityCap.result?.stdout.trim() ? 'raw' : 'unsupported',
        value: wmDensityCap.result?.stdout.trim().replace(/\r?\n/g, ' · ') || null,
        copyValue: wmDensityCap.result?.stdout.trim() || undefined,
        sourceCommand: wmDensityCap.capture.command,
        rawOutputId: wmDensityCap.capture.id,
      },
      {
        id: 'screen_xy_dpi',
        group,
        section: 'screen',
        labelKey: 'details.fieldXyDpi',
        state: display.xDpi && display.yDpi ? 'raw' : 'unsupported',
        value: display.xDpi && display.yDpi ? `${display.xDpi.toFixed(1)} × ${display.yDpi.toFixed(1)} dpi` : null,
        copyValue: display.xDpi && display.yDpi ? `${display.xDpi}x${display.yDpi}` : undefined,
        sourceCommand: displayCap.capture.command,
        rawOutputId: displayCap.capture.id,
      },
      {
        id: 'screen_diagonal',
        group,
        section: 'screen',
        labelKey: 'details.fieldDiagonalSize',
        state: display.diagonalInchesDerived ? 'derived' : 'unsupported',
        value: display.diagonalInchesDerived
          ? `${display.diagonalInchesDerived.toFixed(2)}" (~${display.ppiDerived ?? '?'} PPI)`
          : null,
        copyValue: display.diagonalInchesDerived ? `${display.diagonalInchesDerived}"` : undefined,
        detail: display.diagonalInchesDerived
          ? 'hypot(width/xDpi, height/yDpi) from raw display descriptor'
          : undefined,
        sourceCommand: displayCap.capture.command,
        rawOutputId: displayCap.capture.id,
      },
      {
        id: 'screen_refresh',
        group,
        section: 'screen',
        labelKey: 'details.fieldRefreshRate',
        state: display.refreshRateFps ? 'raw' : 'unsupported',
        value: display.refreshRateFps
          ? `${display.refreshRateFps.toFixed(2)} Hz${
              display.supportedFps.length > 1 ? ` (modes: ${display.supportedFps.join(', ')} Hz)` : ''
            }`
          : null,
        copyValue: display.refreshRateFps ? `${display.refreshRateFps} Hz` : undefined,
        sourceCommand: displayCap.capture.command,
        rawOutputId: displayCap.capture.id,
      },
      {
        id: 'screen_hdr',
        group,
        section: 'screen',
        labelKey: 'details.fieldHdr',
        state: display.hdrTypes.length > 0 ? 'raw' : 'unsupported',
        value: display.hdrTypes.length > 0 ? display.hdrTypes.join(', ') : null,
        copyValue: display.hdrTypes.length > 0 ? display.hdrTypes.join(', ') : undefined,
        sourceCommand: displayCap.capture.command,
        rawOutputId: displayCap.capture.id,
      },
      {
        id: 'screen_color_mode',
        group,
        section: 'screen',
        labelKey: 'details.fieldColorMode',
        state: display.colorMode ? 'raw' : 'unsupported',
        value: display.colorMode,
        copyValue: display.colorMode ?? undefined,
        sourceCommand: displayCap.capture.command,
        rawOutputId: displayCap.capture.id,
      },
      {
        id: 'screen_panel_type',
        group,
        section: 'screen',
        labelKey: 'details.fieldPanelType',
        state: props.get('ro.display.type') ? 'raw' : 'unsupported',
        value: props.get('ro.display.type') ?? null,
        sourceCommand: 'getprop ro.display.type (not standardized across Android)',
        rawOutputId: abiPropsCap.capture.id,
      },
    ];

    return {
      group,
      loadedAt,
      fields,
      rawCaptures,
      cpuClusters: cpuInfo.clusters,
      cpuFreqs,
    };
  }

  if (group === 'memory_mounts') {
    const [memCap, dfCap, mountsCap, bootDevCap, blockProbeCap] = await Promise.all([
      runCapturedReadOnly(client, group, 'mem-meminfo', ['cat', '/proc/meminfo']),
      runCapturedReadOnly(client, group, 'mem-df', ['df', '-k']),
      runCapturedReadOnly(client, group, 'mem-mounts', ['cat', '/proc/mounts']),
      runCapturedReadOnly(client, group, 'mem-bootdev', ['getprop', 'ro.boot.bootdevice']),
      runCapturedReadOnly(client, group, 'mem-block', ['sh', '-c', STORAGE_BLOCK_PROBE_SCRIPT]),
    ]);

    const rawCaptures = [
      memCap.capture,
      dfCap.capture,
      mountsCap.capture,
      bootDevCap.capture,
      blockProbeCap.capture,
    ];

    const mem = parseMemInfoDetailed(memCap.result?.stdout ?? '');
    const dfMap = parseDfAll(dfCap.result?.stdout ?? '');
    const mounts = parseProcMounts(mountsCap.result?.stdout ?? '', dfMap);

    const ramUsedBytes =
      mem.totalBytes !== null && mem.availableBytes !== null
        ? Math.max(0, mem.totalBytes - mem.availableBytes)
        : null;
    const ramPercent =
      mem.totalBytes && ramUsedBytes !== null ? (ramUsedBytes / mem.totalBytes) * 100 : null;

    const storageRow = dfMap.get('/storage/emulated') ?? dfMap.get('/data') ?? null;
    const storagePercent =
      storageRow && storageRow.totalBytes > 0
        ? (storageRow.usedBytes / storageRow.totalBytes) * 100
        : null;

    const bootDev = bootDevCap.result?.stdout.trim() || null;
    const blockLines = (blockProbeCap.result?.stdout ?? '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const blockReadable = blockLines.filter((l) => !l.endsWith('=DENIED'));
    const blockDenied = blockLines.some((l) => l.endsWith('=DENIED'));

    const fields: InspectorField[] = [
      {
        id: 'ram_total',
        group,
        section: 'memory',
        labelKey: 'details.fieldRamTotal',
        state: mem.totalBytes !== null ? 'derived' : 'error',
        value: mem.totalBytes !== null ? `${formatBytes(mem.totalBytes)} (${Math.round(mem.totalBytes / 1024)} kB)` : null,
        copyValue: mem.totalBytes !== null ? String(mem.totalBytes) : undefined,
        detail: '/proc/meminfo MemTotal kB -> GiB',
        sourceCommand: memCap.capture.command,
        rawOutputId: memCap.capture.id,
      },
      {
        id: 'ram_available',
        group,
        section: 'memory',
        labelKey: 'details.fieldRamAvailable',
        state: mem.availableBytes !== null ? 'derived' : 'unsupported',
        value:
          mem.availableBytes !== null && ramUsedBytes !== null
            ? `${formatBytes(mem.availableBytes)} free · ${formatBytes(ramUsedBytes)} used (${Math.round(ramPercent ?? 0)}%)`
            : mem.availableBytes !== null
              ? formatBytes(mem.availableBytes)
              : null,
        sourceCommand: memCap.capture.command,
        rawOutputId: memCap.capture.id,
      },
      {
        id: 'ram_swap',
        group,
        section: 'memory',
        labelKey: 'details.fieldSwap',
        state: mem.swapTotalBytes !== null ? 'derived' : 'unsupported',
        value:
          mem.swapTotalBytes !== null
            ? `${formatBytes(mem.swapTotalBytes)}${
                mem.swapFreeBytes !== null ? ` (${formatBytes(mem.swapFreeBytes)} free)` : ''
              }`
            : null,
        sourceCommand: memCap.capture.command,
        rawOutputId: memCap.capture.id,
      },
      {
        id: 'ram_type',
        group,
        section: 'memory',
        labelKey: 'details.fieldRamType',
        state: 'unsupported',
        value: null,
        detail: 'details.noteNoStandardDramProp',
        sourceCommand: 'No standard non-root Android userspace DRAM type interface',
      },
      {
        id: 'storage_internal',
        group,
        section: 'storage',
        labelKey: 'details.fieldStorageInternal',
        state: storageRow ? 'derived' : 'error',
        value: storageRow
          ? `${formatBytes(storageRow.usedBytes)} / ${formatBytes(storageRow.totalBytes)} (${formatBytes(storageRow.availableBytes)} free · ${storageRow.mountPoint})`
          : null,
        sourceCommand: dfCap.capture.command,
        rawOutputId: dfCap.capture.id,
      },
      {
        id: 'storage_boot_device',
        group,
        section: 'storage',
        labelKey: 'details.fieldBootDeviceRaw',
        state: bootDev ? 'raw' : blockReadable.length > 0 ? 'raw' : blockDenied ? 'restricted' : 'unsupported',
        value: bootDev ?? (blockReadable.length > 0 ? blockReadable.join(' · ') : null),
        copyValue: bootDev ?? (blockReadable.length > 0 ? blockReadable.join(' ') : undefined),
        sourceCommand: `${bootDevCap.capture.command} & /sys/block/*/device/*`,
        rawOutputId: bootDev ? bootDevCap.capture.id : blockProbeCap.capture.id,
      },
    ];

    return {
      group,
      loadedAt,
      fields,
      rawCaptures,
      mounts,
      ramPercent,
      storagePercent,
    };
  }

  if (group === 'battery_thermal') {
    const [battCap, battSysfsCap, thermalSvcCap, thermalSysfsCap] = await Promise.all([
      runCapturedReadOnly(client, group, 'bat-dumpsys', ['dumpsys', 'battery']),
      runCapturedReadOnly(client, group, 'bat-sysfs', ['sh', '-c', BATTERY_SYSFS_BATCH_SCRIPT]),
      runCapturedReadOnly(client, group, 'therm-service', ['dumpsys', 'thermalservice']),
      runCapturedReadOnly(client, group, 'therm-sysfs', ['sh', '-c', THERMAL_SYSFS_BATCH_SCRIPT]),
    ]);

    const rawCaptures = [
      battCap.capture,
      battSysfsCap.capture,
      thermalSvcCap.capture,
      thermalSysfsCap.capture,
    ];

    const bat = parseBatteryDetailed(battCap.result?.stdout ?? '', battSysfsCap.result?.stdout ?? '');
    const thermalHal = parseThermalService(thermalSvcCap.result?.stdout ?? '');
    const thermalSysfs = parseThermalZonesBatch(thermalSysfsCap.result?.stdout ?? '');
    const thermalZones = [...thermalHal.zones, ...thermalSysfs];

    const fields: InspectorField[] = [
      {
        id: 'bat_level',
        group,
        section: 'battery',
        labelKey: 'overview.batteryLevel',
        state: bat.level !== null ? 'raw' : 'error',
        value: bat.level !== null ? `${bat.level}% (scale ${bat.scale ?? 100})` : null,
        copyValue: bat.level !== null ? `${bat.level}%` : undefined,
        sourceCommand: battCap.capture.command,
        rawOutputId: battCap.capture.id,
      },
      {
        id: 'bat_status',
        group,
        section: 'battery',
        labelKey: 'overview.batteryStatus',
        state: bat.status ? 'raw' : 'unsupported',
        value: bat.status ? `${bat.status}${bat.plugged ? ` · ${bat.plugged}` : ''}` : null,
        sourceCommand: battCap.capture.command,
        rawOutputId: battCap.capture.id,
      },
      {
        id: 'bat_health',
        group,
        section: 'battery',
        labelKey: 'details.fieldBatteryHealth',
        state: bat.health ? 'raw' : 'unsupported',
        value: bat.health,
        sourceCommand: battCap.capture.command,
        rawOutputId: battCap.capture.id,
      },
      {
        id: 'bat_tech',
        group,
        section: 'battery',
        labelKey: 'details.fieldBatteryTech',
        state: bat.technology ? 'raw' : 'unsupported',
        value: bat.technology,
        sourceCommand: battCap.capture.command,
        rawOutputId: battCap.capture.id,
      },
      {
        id: 'bat_temp',
        group,
        section: 'battery',
        labelKey: 'overview.batteryTemp',
        state: bat.temperatureC !== null ? 'derived' : 'unsupported',
        value:
          bat.temperatureC !== null
            ? `${bat.temperatureC.toFixed(1)} °C (raw ${bat.temperatureRaw})`
            : null,
        copyValue: bat.temperatureC !== null ? `${bat.temperatureC.toFixed(1)} °C` : undefined,
        detail: 'raw tenths of °C ÷ 10',
        sourceCommand: battCap.capture.command,
        rawOutputId: battCap.capture.id,
      },
      {
        id: 'bat_voltage',
        group,
        section: 'battery',
        labelKey: 'overview.batteryVoltage',
        state: bat.voltageMv !== null ? 'raw' : 'unsupported',
        value: bat.voltageMv !== null ? `${bat.voltageMv} mV (${(bat.voltageMv / 1000).toFixed(3)} V)` : null,
        copyValue: bat.voltageMv !== null ? `${bat.voltageMv} mV` : undefined,
        sourceCommand: battCap.capture.command,
        rawOutputId: battCap.capture.id,
      },
      {
        id: 'bat_max_charge',
        group,
        section: 'battery',
        labelKey: 'details.fieldMaxChargeSpec',
        state: bat.maxChargingCurrentUa !== null || bat.maxChargingVoltageUv !== null ? 'derived' : 'unsupported',
        value:
          bat.maxChargingCurrentUa !== null || bat.maxChargingVoltageUv !== null
            ? [
                bat.maxChargingCurrentUa !== null ? `${Math.round(bat.maxChargingCurrentUa / 1000)} mA` : null,
                bat.maxChargingVoltageUv !== null ? `${(bat.maxChargingVoltageUv / 1_000_000).toFixed(2)} V` : null,
              ]
                .filter(Boolean)
                .join(' @ ')
            : null,
        sourceCommand: battCap.capture.command,
        rawOutputId: battCap.capture.id,
      },
      {
        id: 'bat_current_now',
        group,
        section: 'battery',
        labelKey: 'details.fieldCurrentNow',
        state: bat.sysfsCurrentNow.value
          ? 'raw'
          : bat.sysfsCurrentNow.restricted
            ? 'restricted'
            : 'unsupported',
        value: bat.sysfsCurrentNow.value,
        copyValue: bat.sysfsCurrentNow.value ?? undefined,
        detail: 'Raw kernel integer (unit µA/mA varies by OEM driver)',
        sourceCommand: '/sys/class/power_supply/battery/current_now',
        rawOutputId: battSysfsCap.capture.id,
      },
      {
        id: 'bat_design_cap',
        group,
        section: 'battery',
        labelKey: 'details.fieldChargeFullDesign',
        state: bat.sysfsChargeFullDesign.value
          ? 'raw'
          : bat.sysfsChargeFullDesign.restricted
            ? 'restricted'
            : 'unsupported',
        value: bat.sysfsChargeFullDesign.value,
        copyValue: bat.sysfsChargeFullDesign.value ?? undefined,
        sourceCommand: '/sys/class/power_supply/battery/charge_full_design',
        rawOutputId: battSysfsCap.capture.id,
      },
      {
        id: 'bat_full_cap',
        group,
        section: 'battery',
        labelKey: 'details.fieldChargeFull',
        state: bat.sysfsChargeFull.value
          ? 'raw'
          : bat.sysfsChargeFull.restricted
            ? 'restricted'
            : 'unsupported',
        value: bat.sysfsChargeFull.value,
        copyValue: bat.sysfsChargeFull.value ?? undefined,
        sourceCommand: '/sys/class/power_supply/battery/charge_full',
        rawOutputId: battSysfsCap.capture.id,
      },
      {
        id: 'bat_time_to_full',
        group,
        section: 'battery',
        labelKey: 'details.fieldTimeToFull',
        state: bat.sysfsTimeToFull.value
          ? 'raw'
          : bat.sysfsTimeToFull.restricted
            ? 'restricted'
            : 'unsupported',
        value: bat.sysfsTimeToFull.value,
        sourceCommand: '/sys/class/power_supply/battery/time_to_full_now',
        rawOutputId: battSysfsCap.capture.id,
      },
      {
        id: 'thermal_throttling',
        group,
        section: 'thermal',
        labelKey: 'details.fieldThermalStatus',
        state: thermalHal.throttlingStatus
          ? 'raw'
          : isUnsupportedOutput(thermalSvcCap.result?.stdout ?? '', thermalSvcCap.result?.stderr ?? '')
            ? 'unsupported'
            : 'unsupported',
        value: thermalHal.throttlingStatus,
        sourceCommand: thermalSvcCap.capture.command,
        rawOutputId: thermalSvcCap.capture.id,
      },
    ];

    return {
      group,
      loadedAt,
      fields,
      rawCaptures,
      thermalZones,
    };
  }

  if (group === 'network') {
    const [ipCap, wifiCap, btAddrCap, btOnCap, btMgrCap, featuresCap] = await Promise.all([
      runCapturedReadOnly(client, group, 'net-ip', ['ip', '-o', 'addr', 'show'], true),
      runCapturedReadOnly(client, group, 'net-wifi', ['dumpsys', 'wifi'], true),
      runCapturedReadOnly(client, group, 'net-bt-mac', secureSetting('bluetooth_address'), true),
      runCapturedReadOnly(client, group, 'net-bt-on', ['settings', 'get', 'global', 'bluetooth_on']),
      runCapturedReadOnly(client, group, 'net-bt-mgr', ['dumpsys', 'bluetooth_manager'], true),
      runCapturedReadOnly(client, group, 'net-features', ['pm', 'list', 'features']),
    ]);

    const rawCaptures = [
      ipCap.capture,
      wifiCap.capture,
      btAddrCap.capture,
      btOnCap.capture,
      btMgrCap.capture,
      featuresCap.capture,
    ];

    const ifaces = parseIpAddr(ipCap.result?.stdout ?? '');
    const wifi = parseWifiDump(wifiCap.result?.stdout ?? '');
    const features = parsePmFeatures(featuresCap.result?.stdout ?? '');

    const wlanIface = ifaces.find((i) => /^wlan\d+$/i.test(i.name));
    const wifiMac = wlanIface?.mac ?? wifi.mac;
    const isPlaceholderMac = (mac: string | null) =>
      !mac || mac === '02:00:00:00:00:00' || mac === '00:00:00:00:00:00';

    const btRaw = btAddrCap.result?.stdout.trim() ?? '';
    const btMgrAddr = btMgrCap.result?.stdout.match(/\baddress:\s*([0-9a-f]{2}(?::[0-9a-f]{2}){5})/i)?.[1] ?? null;
    const btMacCandidate =
      /^(?:[\da-f]{2}:){5}[\da-f]{2}$/i.test(btRaw) ? btRaw.toLowerCase() : btMgrAddr?.toLowerCase() ?? null;
    const btHidden = isPlaceholderMac(btMacCandidate);

    const ipLines = ifaces
      .filter((i) => i.name !== 'lo' && (i.ipv4.length > 0 || i.ipv6.length > 0))
      .map((i) => `${i.name}: ${[...i.ipv4, ...i.ipv6].join(', ')}`);

    const channelInfo =
      wifi.frequencyMhz !== null ? deriveWifiChannelFromMhz(wifi.frequencyMhz) : null;

    const btEnabledRaw = btOnCap.result?.stdout.trim() ?? '';
    const btStateVal =
      btEnabledRaw === '1'
        ? 'ON (1)'
        : btEnabledRaw === '0'
          ? 'OFF (0)'
          : btMgrCap.result?.stdout.match(/enabled:\s*(true|false)/i)?.[1] ?? null;

    const { vendorId, productId } = client.transportInfo;

    const fields: InspectorField[] = [
      {
        id: 'wifi_mac',
        group,
        section: 'wifi',
        labelKey: 'details.fieldWifiMac',
        state: !isPlaceholderMac(wifiMac) ? 'raw' : 'restricted',
        value: !isPlaceholderMac(wifiMac) ? wifiMac : null,
        copyValue: !isPlaceholderMac(wifiMac) ? wifiMac ?? undefined : undefined,
        detail: 'details.scopeWifiMacNote',
        sourceCommand: `${ipCap.capture.command} / ${wifiCap.capture.command}`,
        rawOutputId: ipCap.capture.id,
        sensitive: true,
      },
      {
        id: 'bt_mac',
        group,
        section: 'bluetooth',
        labelKey: 'details.fieldBluetoothMac',
        state: !btHidden ? 'raw' : 'restricted',
        value: !btHidden ? btMacCandidate : null,
        copyValue: !btHidden ? btMacCandidate ?? undefined : undefined,
        detail: btHidden ? 'details.btHiddenHint' : undefined,
        sourceCommand: btAddrCap.capture.command,
        rawOutputId: btAddrCap.capture.id,
        sensitive: true,
        deviceAction: btHidden
          ? {
              kind: 'open-bluetooth-settings',
              commandPreview: 'adb shell am start -a android.settings.BLUETOOTH_SETTINGS',
            }
          : undefined,
      },
      {
        id: 'local_ips',
        sensitive: true,
        group,
        section: 'network',
        labelKey: 'details.fieldLocalIp',
        state: ipLines.length > 0 ? 'raw' : 'unsupported',
        value: ipLines.length > 0 ? ipLines.join('\n') : null,
        copyValue: ipLines.length > 0 ? ipLines.join('\n') : undefined,
        sourceCommand: ipCap.capture.command,
        rawOutputId: ipCap.capture.id,
      },
      {
        id: 'wifi_link_speed',
        group,
        section: 'wifi',
        labelKey: 'details.fieldWifiSpeed',
        state: wifi.linkSpeedMbps !== null ? 'raw' : 'unsupported',
        value: wifi.linkSpeedMbps !== null ? `${wifi.linkSpeedMbps} Mbps` : null,
        copyValue: wifi.linkSpeedMbps !== null ? `${wifi.linkSpeedMbps} Mbps` : undefined,
        sourceCommand: wifiCap.capture.command,
        rawOutputId: wifiCap.capture.id,
      },
      {
        id: 'wifi_standard',
        group,
        section: 'wifi',
        labelKey: 'details.fieldWifiStandard',
        state: wifi.standard ? 'raw' : 'unsupported',
        value: wifi.standard,
        sourceCommand: wifiCap.capture.command,
        rawOutputId: wifiCap.capture.id,
      },
      {
        id: 'wifi_freq',
        group,
        section: 'wifi',
        labelKey: 'details.fieldWifiFreq',
        state: wifi.frequencyMhz !== null ? 'raw' : 'unsupported',
        value: wifi.frequencyMhz !== null ? `${wifi.frequencyMhz} MHz` : null,
        sourceCommand: wifiCap.capture.command,
        rawOutputId: wifiCap.capture.id,
      },
      {
        id: 'wifi_channel',
        group,
        section: 'wifi',
        labelKey: 'details.fieldWifiChannel',
        state: channelInfo ? 'derived' : 'unsupported',
        value: channelInfo ? `Ch ${channelInfo.channel} (${channelInfo.band})` : null,
        detail: channelInfo ? `IEEE 802.11 channel formula from ${wifi.frequencyMhz} MHz` : undefined,
        sourceCommand: wifiCap.capture.command,
        rawOutputId: wifiCap.capture.id,
      },
      {
        id: 'wifi_rssi',
        group,
        section: 'wifi',
        labelKey: 'details.fieldWifiRssi',
        state: wifi.rssiDbm !== null ? 'raw' : 'unsupported',
        value: wifi.rssiDbm !== null ? `${wifi.rssiDbm} dBm` : null,
        sourceCommand: wifiCap.capture.command,
        rawOutputId: wifiCap.capture.id,
      },
      {
        id: 'wifi_caps',
        group,
        section: 'wifi',
        labelKey: 'details.fieldWifiCaps',
        state:
          wifi.supports5Ghz !== null || wifi.supports6Ghz !== null || wifi.supportsWpa3 !== null
            ? 'raw'
            : 'unsupported',
        value:
          wifi.supports5Ghz !== null || wifi.supports6Ghz !== null || wifi.supportsWpa3 !== null
            ? [
                wifi.supports5Ghz !== null ? `5GHz: ${wifi.supports5Ghz ? 'Yes' : 'No'}` : null,
                wifi.supports6Ghz !== null ? `6GHz: ${wifi.supports6Ghz ? 'Yes' : 'No'}` : null,
                wifi.supportsWpa3 !== null ? `WPA3-SAE: ${wifi.supportsWpa3 ? 'Yes' : 'No'}` : null,
              ]
                .filter(Boolean)
                .join(' · ')
            : null,
        sourceCommand: wifiCap.capture.command,
        rawOutputId: wifiCap.capture.id,
      },
      {
        id: 'bt_state',
        group,
        section: 'bluetooth',
        labelKey: 'details.fieldBluetoothState',
        state: btStateVal ? 'raw' : 'unsupported',
        value: btStateVal,
        sourceCommand: `${btOnCap.capture.command} / ${btMgrCap.capture.command}`,
        rawOutputId: btMgrCap.capture.id,
      },
      {
        id: 'bt_ble',
        group,
        section: 'bluetooth',
        labelKey: 'details.fieldBluetoothLe',
        state: features.size > 0 ? 'raw' : 'unsupported',
        value: features.size > 0 ? (features.has('android.hardware.bluetooth_le') ? 'Supported' : 'Not reported') : null,
        sourceCommand: featuresCap.capture.command,
        rawOutputId: featuresCap.capture.id,
      },
      {
        id: 'net_usb_ids',
        group,
        section: 'usb',
        labelKey: 'details.fieldUsbVidPid',
        state: vendorId !== null && productId !== null ? 'raw' : 'unsupported',
        value:
          vendorId !== null && productId !== null
            ? `${formatHexId(vendorId)} / ${formatHexId(productId)}`
            : null,
        copyValue:
          vendorId !== null && productId !== null
            ? `${formatHexId(vendorId)}:${formatHexId(productId)}`
            : undefined,
        sourceCommand: 'WebUSB USBDevice.vendorId / productId',
      },
    ];

    return { group, loadedAt, fields, rawCaptures };
  }

  // camera_sensors (lazy loaded because dumpsys media.camera & sensorservice can be large)
  const [camCap, sensorCap, featuresCap] = await Promise.all([
    runCapturedReadOnly(client, group, 'hw-camera', ['dumpsys', 'media.camera']),
    runCapturedReadOnly(client, group, 'hw-sensors', ['dumpsys', 'sensorservice']),
    runCapturedReadOnly(client, group, 'hw-features', ['pm', 'list', 'features']),
  ]);

  const rawCaptures = [camCap.capture, sensorCap.capture, featuresCap.capture];
  const cameras = parseCameraDump(camCap.result?.stdout ?? '');
  const sensors = parseSensorService(sensorCap.result?.stdout ?? '');
  const features = parsePmFeatures(featuresCap.result?.stdout ?? '');

  const hasSensorType = (needle: string) =>
    sensors.some((s) => s.type.toLowerCase().includes(needle));

  const sensorFeatureBadges = [
    { id: 'accelerometer', present: hasSensorType('accelerometer') },
    { id: 'gyroscope', present: hasSensorType('gyroscope') },
    { id: 'magnetometer', present: hasSensorType('magnetic_field') },
    { id: 'light', present: hasSensorType('sensor.light') },
    { id: 'proximity', present: hasSensorType('proximity') },
    { id: 'pressure', present: hasSensorType('pressure') },
    { id: 'fingerprint', present: features.has('android.hardware.fingerprint') },
    { id: 'nfc', present: features.has('android.hardware.nfc') },
  ];

  const fields: InspectorField[] = [
    {
      id: 'camera_count',
      group,
      section: 'camera',
      labelKey: 'details.fieldCameraCount',
      state: cameras.length > 0 ? 'raw' : camCap.error ? 'error' : 'unsupported',
      value:
        cameras.length > 0
          ? `${cameras.length} (${cameras.map((c) => `#${c.id}${c.facing ? ` ${c.facing}` : ''}`).join(', ')})`
          : null,
      sourceCommand: camCap.capture.command,
      rawOutputId: camCap.capture.id,
    },
    {
      id: 'sensor_count',
      group,
      section: 'sensors',
      labelKey: 'details.fieldSensorCount',
      state: sensors.length > 0 ? 'raw' : sensorCap.error ? 'error' : 'unsupported',
      value: sensors.length > 0 ? String(sensors.length) : null,
      sourceCommand: sensorCap.capture.command,
      rawOutputId: sensorCap.capture.id,
    },
  ];

  return {
    group,
    loadedAt,
    fields,
    rawCaptures,
    cameras,
    sensors,
    sensorFeatureBadges,
  };
}

export function buildInspectorExport(
  snapshots: Partial<Record<InspectorGroupId, InspectorGroupSnapshot>>,
  options: { includeSensitive: boolean },
): { json: string; text: string } {
  const groupsOut: Record<string, unknown> = {};
  const textLines: string[] = [
    `# Lyxii ADB Raw Device Inspector Snapshot`,
    `# Sensitive identifiers: ${options.includeSensitive ? 'INCLUDED (user-selected)' : 'REDACTED'}`,
    '',
  ];

  for (const [groupId, snap] of Object.entries(snapshots)) {
    if (!snap || groupId === 'converter') continue;
    textLines.push(`## ${groupId}`);
    const sanitizedFields = snap.fields.map((f) => {
      const redact = f.sensitive && !options.includeSensitive;
      const val = redact && f.value ? '[REDACTED]' : f.value;
      textLines.push(
        `- ${f.id} [${f.state}]: ${val ?? 'N/A'}  (source: ${f.sourceCommand})`,
      );
      return {
        id: f.id,
        state: f.state,
        value: val,
        sourceCommand: f.sourceCommand,
      };
    });
    groupsOut[groupId] = {
      loadedAt: snap.loadedAt,
      fields: sanitizedFields,
      ...(snap.cpuClusters ? { cpuClusters: snap.cpuClusters } : {}),
      ...(snap.cpuFreqs ? { cpuFreqs: snap.cpuFreqs } : {}),
      ...(snap.mounts ? { mounts: snap.mounts } : {}),
      ...(snap.thermalZones ? { thermalZones: snap.thermalZones } : {}),
      ...(snap.cameras ? { cameras: snap.cameras } : {}),
      ...(snap.sensors ? { sensors: snap.sensors } : {}),
    };
    textLines.push('');
  }

  return {
    json: JSON.stringify(
      {
        generator: 'Lyxii ADB Raw Device Inspector',
        exportedAt: new Date().toISOString(),
        sensitiveIncluded: options.includeSensitive,
        groups: groupsOut,
      },
      null,
      2,
    ),
    text: textLines.join('\n'),
  };
}
