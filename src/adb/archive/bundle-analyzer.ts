import { AdbAppError } from '../errors';
import { isValidPackageName, sanitizeUntrustedText, validateEntryName } from '../shell-escape';
import { parseBinaryAndroidManifest, type ParsedApkManifest } from './axml-parser';
import {
  StreamingZipReader,
  ZIP_METHOD_STORE,
  ZipArchiveError,
  type ZipEntryInfo,
} from './zip-reader';

export type PackageBundleFormat =
  | 'apk'
  | 'split-apks-multi'
  | 'apks'
  | 'xapk'
  | 'apkm';

export type SplitRole = 'base' | 'abi' | 'density' | 'locale' | 'feature' | 'unknown';

export type SplitSelectionReason =
  | 'required_base'
  | 'abi_matched'
  | 'abi_mismatch'
  | 'abi_lower_priority'
  | 'density_matched'
  | 'density_fallback'
  | 'density_mismatch'
  | 'locale_matched'
  | 'locale_fallback_en'
  | 'locale_not_needed'
  | 'feature_module'
  | 'unknown_split';

export interface DeviceInstallProfile {
  apiLevel: number | null;
  supportedAbis: readonly string[];
  densityDpi: number | null;
  locales: readonly string[];
}

export interface BundleApkSource {
  kind: 'file' | 'zip-entry';
  /** Original File object (for bare .apk or outer archive) */
  file: File;
  /** Entry info when kind === 'zip-entry' */
  zipEntry?: ZipEntryInfo;
  /** Shared reader when kind === 'zip-entry' */
  zipReader?: StreamingZipReader;
}

export interface AnalyzedApkEntry {
  id: string;
  displayName: string;
  /** Safe synthetic filename for pm install-write */
  safeSplitFileName: string;
  sizeBytes: number;
  source: BundleApkSource;
  manifest: ParsedApkManifest | null;
  metadataSource: 'axml' | 'container-json' | 'filename';
  nativeAbis: string[];
  role: SplitRole;
  /** Normalized ABI / density bucket / locale tag / feature name */
  qualifier: string | null;
  /** Non-null when this config split belongs to a dynamic feature split */
  forFeature: string | null;
  selectedByDefault: boolean;
  reason: SplitSelectionReason;
}

export interface AnalyzedObbEntry {
  id: string;
  archivePath: string;
  packageName: string;
  fileName: string;
  deviceTargetPath: string;
  sizeBytes: number;
  zipEntry: ZipEntryInfo;
  zipReader: StreamingZipReader;
}

export interface BundleCompatibilityIssue {
  severity: 'error' | 'warning';
  code:
    | 'MIN_SDK_TOO_HIGH'
    | 'LOW_TARGET_SDK_ANDROID_14'
    | 'NO_MATCHING_ABI'
    | 'UNKNOWN_SPLIT_PRESENT'
    | 'DEFLATED_BASE_METADATA_FALLBACK'
    | 'PACKAGE_MISMATCH'
    | 'MISSING_BASE_APK';
  message: string;
  params?: Record<string, string | number>;
}

export interface AnalyzedPackageBundle {
  format: PackageBundleFormat;
  sourceName: string;
  packageName: string;
  appLabel: string | null;
  versionName: string | null;
  versionCode: string | null;
  minSdkVersion: number | null;
  targetSdkVersion: number | null;
  splits: AnalyzedApkEntry[];
  obbs: AnalyzedObbEntry[];
  issues: BundleCompatibilityIssue[];
  hasBlockingError: boolean;
}

const MAX_BUNDLE_ENTRIES = 1024;
const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const MAX_INNER_DEFLATED_PEEK_BYTES = 16 * 1024 * 1024;

const KNOWN_ABIS: Record<string, string> = {
  arm64_v8a: 'arm64-v8a',
  'arm64-v8a': 'arm64-v8a',
  armeabi_v7a: 'armeabi-v7a',
  'armeabi-v7a': 'armeabi-v7a',
  armeabi: 'armeabi',
  x86_64: 'x86_64',
  'x86-64': 'x86_64',
  x86: 'x86',
  mips64: 'mips64',
  mips: 'mips',
};

const DENSITY_BUCKETS: ReadonlyArray<{ name: string; dpi: number }> = [
  { name: 'ldpi', dpi: 120 },
  { name: 'mdpi', dpi: 160 },
  { name: 'tvdpi', dpi: 213 },
  { name: 'hdpi', dpi: 240 },
  { name: 'xhdpi', dpi: 320 },
  { name: 'xxhdpi', dpi: 480 },
  { name: 'xxxhdpi', dpi: 640 },
];

const DENSITY_NAME_SET = new Set([
  ...DENSITY_BUCKETS.map((b) => b.name),
  'nodpi',
  'anydpi',
]);

// Curated ISO 639-1 + standard Android locale language codes so feature modules are never mistaken for locales.
const KNOWN_ANDROID_LANGS = new Set([
  'af', 'am', 'ar', 'as', 'az', 'be', 'bg', 'bn', 'bs', 'ca', 'cs', 'da', 'de', 'el', 'en',
  'es', 'et', 'eu', 'fa', 'fi', 'fil', 'fr', 'gl', 'gu', 'he', 'hi', 'hr', 'hu', 'hy', 'id',
  'in', 'is', 'it', 'iw', 'ja', 'ji', 'ka', 'kk', 'km', 'kn', 'ko', 'ky', 'lo', 'lt', 'lv',
  'mk', 'ml', 'mn', 'mr', 'ms', 'my', 'nb', 'ne', 'nl', 'no', 'or', 'pa', 'pl', 'pt', 'ro',
  'ru', 'si', 'sk', 'sl', 'sq', 'sr', 'sv', 'sw', 'ta', 'te', 'th', 'tl', 'tr', 'uk', 'ur',
  'uz', 'vi', 'yi', 'zh', 'zu',
]);

function normalizeLanguageCode(raw: string): string {
  const lower = raw.toLowerCase().replace(/_/g, '-');
  const [langRaw, regionRaw] = lower.split('-');
  let lang = langRaw ?? '';
  if (lang === 'in') lang = 'id';
  if (lang === 'iw') lang = 'he';
  if (lang === 'ji') lang = 'yi';
  if (lang === 'tl') lang = 'fil';
  if (!regionRaw) return lang;
  return `${lang}-${regionRaw.replace(/^r(?=[a-z]{2}$)/, '')}`;
}

function parseLocaleQualifier(token: string): string | null {
  const cleaned = token.toLowerCase();
  if (KNOWN_ANDROID_LANGS.has(cleaned)) {
    return normalizeLanguageCode(cleaned);
  }
  const m = cleaned.match(/^([a-z]{2,3})(?:[_-](?:r)?([a-z]{2}|[a-z]{4}|419))$/);
  if (m && m[1] && KNOWN_ANDROID_LANGS.has(m[1])) {
    return normalizeLanguageCode(`${m[1]}-${m[2]}`);
  }
  return null;
}

function parseAbiQualifier(token: string): string | null {
  return KNOWN_ABIS[token.toLowerCase()] ?? null;
}

function parseDensityQualifier(token: string): string | null {
  const lower = token.toLowerCase();
  return DENSITY_NAME_SET.has(lower) ? lower : null;
}

function extractConfigTokenFromSplitName(splitName: string): {
  forFeature: string | null;
  configToken: string | null;
} {
  // Standard Play / bundletool forms:
  // "config.arm64_v8a", "config.xxhdpi", "config.zh", "feature_a.config.arm64_v8a"
  const dotConfig = splitName.match(/^(?:(.+)\.)?config\.([A-Za-z0-9_-]+)$/);
  if (dotConfig) {
    return { forFeature: dotConfig[1] ?? null, configToken: dotConfig[2] ?? null };
  }
  return { forFeature: null, configToken: null };
}

function extractConfigTokenFromFileName(fileName: string): {
  looksBase: boolean;
  forFeature: string | null;
  configToken: string | null;
  featureName: string | null;
} {
  const baseName = fileName.split('/').pop() ?? fileName;
  const stem = baseName.replace(/\.apk$/i, '');
  const lower = stem.toLowerCase();

  if (lower === 'base' || lower === 'base-master' || lower === 'base-master_2' || lower === 'master') {
    return { looksBase: true, forFeature: null, configToken: null, featureName: null };
  }

  // split_config.<token>.apk or split_<feature>.config.<token>.apk or config.<token>.apk
  const splitConfigMatch = stem.match(/^(?:split_)?(?:([A-Za-z0-9_]+)\.)?config\.([A-Za-z0-9_-]+)$/i);
  if (splitConfigMatch) {
    const feat = splitConfigMatch[1] && splitConfigMatch[1].toLowerCase() !== 'base' ? splitConfigMatch[1] : null;
    return { looksBase: false, forFeature: feat, configToken: splitConfigMatch[2] ?? null, featureName: null };
  }

  // bundletool APKS forms: base-arm64_v8a.apk, base-xxhdpi.apk, base-zh.apk, base-zh_cn.apk, feature-arm64_v8a.apk
  const dashMatch = stem.match(/^([A-Za-z0-9_]+)-([A-Za-z0-9_]+)$/);
  if (dashMatch && dashMatch[1] && dashMatch[2]) {
    const prefix = dashMatch[1].toLowerCase();
    const suffix = dashMatch[2];
    if (suffix.toLowerCase() === 'master') {
      return {
        looksBase: prefix === 'base',
        forFeature: null,
        configToken: null,
        featureName: prefix === 'base' ? null : dashMatch[1],
      };
    }
    const isKnownConfig =
      parseAbiQualifier(suffix) !== null ||
      parseDensityQualifier(suffix) !== null ||
      parseLocaleQualifier(suffix) !== null;
    if (isKnownConfig) {
      return {
        looksBase: false,
        forFeature: prefix === 'base' ? null : dashMatch[1],
        configToken: suffix,
        featureName: null,
      };
    }
  }

  if (lower.startsWith('split_')) {
    return { looksBase: false, forFeature: null, configToken: null, featureName: stem.slice(6) };
  }

  return { looksBase: false, forFeature: null, configToken: null, featureName: null };
}

interface InnerApkProbe {
  manifest: ParsedApkManifest | null;
  nativeAbis: string[];
  hasDex: boolean;
}

async function inspectApkBlob(apkBlob: Blob): Promise<InnerApkProbe> {
  const apkZip = await StreamingZipReader.open(apkBlob, {
    maxEntries: 65536,
    rejectUnsafePaths: false, // inner APK entries are never extracted to host/device paths
  });
  const nativeAbiSet = new Set<string>();
  let hasDex = false;
  for (const entry of apkZip.entries) {
    const libMatch = entry.name.match(/^lib\/([^/]+)\/[^/]+\.so$/);
    if (libMatch?.[1]) {
      const normalized = parseAbiQualifier(libMatch[1]) ?? libMatch[1];
      nativeAbiSet.add(normalized);
    }
    if (/^classes\d*\.dex$/.test(entry.name)) {
      hasDex = true;
    }
  }

  const manifestEntry = apkZip.getEntry('AndroidManifest.xml');
  if (!manifestEntry) {
    return { manifest: null, nativeAbis: Array.from(nativeAbiSet), hasDex };
  }
  const manifestBytes = await apkZip.readEntryBytes(manifestEntry, MAX_MANIFEST_BYTES, {
    verifyCrc: true,
  });
  const manifest = parseBinaryAndroidManifest(manifestBytes);
  return {
    manifest,
    nativeAbis: Array.from(nativeAbiSet),
    hasDex,
  };
}

interface ContainerManifestInfo {
  packageName: string | null;
  appLabel: string | null;
  versionName: string | null;
  versionCode: string | null;
  minSdkVersion: number | null;
  baseApkHintNames: Set<string>;
}

function parseContainerJson(rawText: string): ContainerManifestInfo {
  const result: ContainerManifestInfo = {
    packageName: null,
    appLabel: null,
    versionName: null,
    versionCode: null,
    minSdkVersion: null,
    baseApkHintNames: new Set(),
  };
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return result;
  }
  if (!parsed || typeof parsed !== 'object') {
    return result;
  }
  const obj = parsed as Record<string, unknown>;

  // XAPK manifest.json & APKM info.json field conventions
  const pkg = obj.package_name ?? obj.pname;
  if (typeof pkg === 'string' && isValidPackageName(pkg.trim())) {
    result.packageName = pkg.trim();
  }
  const label = obj.name ?? obj.app_name ?? obj.release_title;
  if (typeof label === 'string' && label.trim()) {
    result.appLabel = sanitizeUntrustedText(label.trim());
  }
  const vName = obj.version_name ?? obj.release_version;
  if (typeof vName === 'string' && vName.trim()) {
    result.versionName = sanitizeUntrustedText(vName.trim());
  }
  const vCode = obj.version_code ?? obj.versioncode;
  if (typeof vCode === 'number' && Number.isFinite(vCode)) {
    result.versionCode = String(Math.trunc(vCode));
  } else if (typeof vCode === 'string' && /^\d+$/.test(vCode.trim())) {
    result.versionCode = vCode.trim();
  }
  const minSdk = obj.min_sdk_version ?? obj.min_api;
  if (typeof minSdk === 'number' && Number.isFinite(minSdk)) {
    result.minSdkVersion = Math.trunc(minSdk);
  } else if (typeof minSdk === 'string' && /^\d+$/.test(minSdk.trim())) {
    result.minSdkVersion = Number.parseInt(minSdk.trim(), 10);
  }

  if (Array.isArray(obj.split_apks)) {
    for (const item of obj.split_apks) {
      if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        if (rec.id === 'base' && typeof rec.file === 'string') {
          result.baseApkHintNames.add(rec.file);
        }
      }
    }
  }
  return result;
}

function classifyApkEntry(params: {
  displayName: string;
  manifest: ParsedApkManifest | null;
  nativeAbis: readonly string[];
  containerBaseHint: boolean;
  isSingleApk: boolean;
  packageName: string | null;
}): { role: SplitRole; qualifier: string | null; forFeature: string | null } {
  const { displayName, manifest, nativeAbis, containerBaseHint, isSingleApk, packageName } = params;

  if (isSingleApk) {
    return { role: 'base', qualifier: null, forFeature: null };
  }

  // Priority 1: AXML split / configForSplit attributes
  if (manifest) {
    if (!manifest.splitName) {
      return { role: 'base', qualifier: null, forFeature: null };
    }
    const splitName = manifest.splitName;
    const fromSplit = extractConfigTokenFromSplitName(splitName);
    const forFeature = manifest.configForSplit || fromSplit.forFeature;
    const token = fromSplit.configToken;

    if (token) {
      const abi = parseAbiQualifier(token);
      if (abi) return { role: 'abi', qualifier: abi, forFeature };
      const density = parseDensityQualifier(token);
      if (density) return { role: 'density', qualifier: density, forFeature };
      const locale = parseLocaleQualifier(token);
      if (locale) return { role: 'locale', qualifier: locale, forFeature };
    }

    if (manifest.isFeatureSplit || (!fromSplit.configToken && !manifest.configForSplit)) {
      // Some splits omit "config." prefix but only ship native libs for a single ABI
      if (!manifest.isFeatureSplit && nativeAbis.length === 1 && parseAbiQualifier(nativeAbis[0]!)) {
        const abiFromName = parseAbiQualifier(splitName);
        if (abiFromName) {
          return { role: 'abi', qualifier: abiFromName, forFeature };
        }
      }
      return { role: 'feature', qualifier: splitName, forFeature: null };
    }

    return { role: 'unknown', qualifier: splitName, forFeature };
  }

  // Priority 2: Container JSON hint or base filename match (e.g. XAPK <pkg>.apk)
  const fileBase = displayName.split('/').pop() ?? displayName;
  if (containerBaseHint || (packageName && fileBase === `${packageName}.apk`)) {
    return { role: 'base', qualifier: null, forFeature: null };
  }

  // Priority 3: Standard bundletool / Play Store filename patterns
  const fn = extractConfigTokenFromFileName(displayName);
  if (fn.looksBase) {
    return { role: 'base', qualifier: null, forFeature: null };
  }
  if (fn.configToken) {
    const abi = parseAbiQualifier(fn.configToken);
    if (abi) return { role: 'abi', qualifier: abi, forFeature: fn.forFeature };
    const density = parseDensityQualifier(fn.configToken);
    if (density) return { role: 'density', qualifier: density, forFeature: fn.forFeature };
    const locale = parseLocaleQualifier(fn.configToken);
    if (locale) return { role: 'locale', qualifier: locale, forFeature: fn.forFeature };
  }
  if (fn.featureName) {
    return { role: 'feature', qualifier: fn.featureName, forFeature: null };
  }
  if (nativeAbis.length === 1 && parseAbiQualifier(nativeAbis[0]!)) {
    return { role: 'abi', qualifier: parseAbiQualifier(nativeAbis[0]!)!, forFeature: null };
  }

  return { role: 'unknown', qualifier: fileBase, forFeature: null };
}

function chooseBestDensityBucket(
  availableBuckets: readonly string[],
  deviceDpi: number | null,
): { chosen: string; fallback: boolean } | null {
  if (availableBuckets.length === 0) return null;
  if (availableBuckets.includes('anydpi')) return { chosen: 'anydpi', fallback: false };
  if (availableBuckets.includes('nodpi') && availableBuckets.length === 1) {
    return { chosen: 'nodpi', fallback: false };
  }

  const numericCandidates = availableBuckets
    .map((name) => {
      const found = DENSITY_BUCKETS.find((b) => b.name === name);
      return found ? { name: found.name, dpi: found.dpi } : null;
    })
    .filter((x): x is { name: string; dpi: number } => x !== null)
    .sort((a, b) => a.dpi - b.dpi);

  if (numericCandidates.length === 0) {
    return { chosen: availableBuckets[0]!, fallback: true };
  }

  if (deviceDpi === null || !Number.isFinite(deviceDpi) || deviceDpi <= 0) {
    // Prefer xxhdpi / xhdpi when device density cannot be read
    const pref =
      numericCandidates.find((c) => c.name === 'xxhdpi') ??
      numericCandidates.find((c) => c.name === 'xhdpi') ??
      numericCandidates[numericCandidates.length - 1]!;
    return { chosen: pref.name, fallback: true };
  }

  // Exact match or nearest higher bucket (Android scales down cleanly rather than upscaling blurry assets)
  const exactOrHigher = numericCandidates.find((c) => c.dpi >= deviceDpi);
  if (exactOrHigher) {
    return { chosen: exactOrHigher.name, fallback: false };
  }
  return { chosen: numericCandidates[numericCandidates.length - 1]!.name, fallback: false };
}

function applyCompatibilitySelection(
  entries: AnalyzedApkEntry[],
  device: DeviceInstallProfile,
  issues: BundleCompatibilityIssue[],
): void {
  // Group config splits by owning module ('' for base, or feature split name)
  const ownerKeys = new Set<string>(['']);
  for (const entry of entries) {
    if (entry.role === 'feature' && entry.qualifier) {
      ownerKeys.add(entry.qualifier);
    }
    if (entry.forFeature) {
      ownerKeys.add(entry.forFeature);
    }
  }

  const deviceAbis = device.supportedAbis.map((a) => parseAbiQualifier(a) ?? a.toLowerCase());
  const normalizedDeviceLocales = device.locales
    .map((loc) => normalizeLanguageCode(loc))
    .filter((loc) => loc.length > 0);
  const devicePrimaryLangs = new Set(normalizedDeviceLocales.map((l) => l.split('-')[0]!));

  for (const entry of entries) {
    if (entry.role === 'base') {
      entry.selectedByDefault = true;
      entry.reason = 'required_base';
    } else if (entry.role === 'feature') {
      entry.selectedByDefault = true;
      entry.reason = 'feature_module';
    } else if (entry.role === 'unknown') {
      entry.selectedByDefault = false;
      entry.reason = 'unknown_split';
    }
  }

  for (const owner of ownerKeys) {
    const scopeEntries = entries.filter((e) => (e.forFeature ?? '') === owner);

    // 1. ABI splits
    const abiSplits = scopeEntries.filter((e) => e.role === 'abi' && e.qualifier);
    if (abiSplits.length > 0) {
      let chosenAbi: string | null = null;
      if (deviceAbis.length > 0) {
        for (const devAbi of deviceAbis) {
          if (abiSplits.some((s) => s.qualifier === devAbi)) {
            chosenAbi = devAbi;
            break;
          }
        }
      } else {
        // Fallback when device ABI list unavailable: prefer arm64-v8a
        chosenAbi =
          abiSplits.find((s) => s.qualifier === 'arm64-v8a')?.qualifier ??
          abiSplits[0]?.qualifier ??
          null;
      }

      if (!chosenAbi) {
        for (const s of abiSplits) {
          s.selectedByDefault = false;
          s.reason = 'abi_mismatch';
        }
        if (owner === '') {
          issues.push({
            severity: 'error',
            code: 'NO_MATCHING_ABI',
            message: `Package ABI splits (${abiSplits.map((s) => s.qualifier).join(', ')}) do not match device ABIs (${deviceAbis.join(', ')}).`,
            params: {
              packageAbis: abiSplits.map((s) => s.qualifier).join(', '),
              deviceAbis: deviceAbis.join(', '),
            },
          });
        }
      } else {
        for (const s of abiSplits) {
          if (s.qualifier === chosenAbi) {
            s.selectedByDefault = true;
            s.reason = 'abi_matched';
          } else if (deviceAbis.includes(s.qualifier!)) {
            s.selectedByDefault = false;
            s.reason = 'abi_lower_priority';
          } else {
            s.selectedByDefault = false;
            s.reason = 'abi_mismatch';
          }
        }
      }
    }

    // 2. Density splits
    const densitySplits = scopeEntries.filter((e) => e.role === 'density' && e.qualifier);
    if (densitySplits.length > 0) {
      const chosen = chooseBestDensityBucket(
        densitySplits.map((s) => s.qualifier!),
        device.densityDpi,
      );
      for (const s of densitySplits) {
        if (chosen && s.qualifier === chosen.chosen) {
          s.selectedByDefault = true;
          s.reason = chosen.fallback ? 'density_fallback' : 'density_matched';
        } else {
          s.selectedByDefault = false;
          s.reason = 'density_mismatch';
        }
      }
    }

    // 3. Locale splits
    const localeSplits = scopeEntries.filter((e) => e.role === 'locale' && e.qualifier);
    if (localeSplits.length > 0) {
      let matchedAny = false;
      for (const s of localeSplits) {
        const q = s.qualifier!;
        const qLang = q.split('-')[0]!;
        const exactMatch = normalizedDeviceLocales.includes(q);
        const langMatch = !q.includes('-') && devicePrimaryLangs.has(qLang);
        // Region-specific split matches if exact locale matches OR device uses same primary lang and no plain lang split exists
        const regionalMatch =
          q.includes('-') &&
          (exactMatch ||
            (devicePrimaryLangs.has(qLang) && !localeSplits.some((other) => other.qualifier === qLang)));
        if (exactMatch || langMatch || regionalMatch) {
          s.selectedByDefault = true;
          s.reason = 'locale_matched';
          matchedAny = true;
        } else {
          s.selectedByDefault = false;
          s.reason = 'locale_not_needed';
        }
      }
      if (!matchedAny) {
        const enFallback = localeSplits.find((s) => s.qualifier === 'en' || s.qualifier?.startsWith('en-'));
        if (enFallback) {
          enFallback.selectedByDefault = true;
          enFallback.reason = 'locale_fallback_en';
        }
      }
    }
  }

  // If no ABI splits exist, verify base APK native libs against device ABIs
  const baseEntry = entries.find((e) => e.role === 'base');
  const hasBaseAbiSplits = entries.some((e) => e.role === 'abi' && !e.forFeature);
  if (
    baseEntry &&
    !hasBaseAbiSplits &&
    baseEntry.nativeAbis.length > 0 &&
    deviceAbis.length > 0 &&
    !baseEntry.nativeAbis.some((abi) => deviceAbis.includes(abi))
  ) {
    issues.push({
      severity: 'error',
      code: 'NO_MATCHING_ABI',
      message: `APK native libraries (${baseEntry.nativeAbis.join(', ')}) are incompatible with device ABIs (${deviceAbis.join(', ')}).`,
      params: {
        packageAbis: baseEntry.nativeAbis.join(', '),
        deviceAbis: deviceAbis.join(', '),
      },
    });
  }

  if (entries.some((e) => e.role === 'unknown')) {
    issues.push({
      severity: 'warning',
      code: 'UNKNOWN_SPLIT_PRESENT',
      message: 'Some splits could not be automatically classified and were left unchecked. Review them before installing.',
    });
  }
}

function getFileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot).toLowerCase() : '';
}

/**
 * Analyzes user-selected APK / multi-APK / APKS / XAPK / APKM files without loading large archives
 * into memory, parses metadata, validates safety, and selects device-compatible splits.
 */
export async function analyzePackageFiles(
  files: readonly File[],
  device: DeviceInstallProfile,
): Promise<AnalyzedPackageBundle> {
  if (files.length === 0) {
    throw new AdbAppError('INVALID_ARGUMENT', 'Select at least one package file.');
  }

  const first = files[0]!;
  const firstExt = getFileExtension(first.name);

  if (files.some((f) => getFileExtension(f.name) === '.aab')) {
    throw new AdbAppError(
      'INVALID_ARGUMENT',
      'Android App Bundle (.aab) is not supported. Convert it to .apks first or select .apk/.apks/.xapk/.apkm.',
    );
  }

  const archiveExts = new Set(['.apks', '.xapk', '.apkm']);
  const allBareApks = files.every((f) => getFileExtension(f.name) === '.apk');

  if (!allBareApks && (files.length > 1 || !archiveExts.has(firstExt))) {
    throw new AdbAppError(
      'INVALID_ARGUMENT',
      'Select either one or more .apk files, or a single .apks / .xapk / .apkm bundle archive.',
    );
  }

  const issues: BundleCompatibilityIssue[] = [];
  const analyzedSplits: AnalyzedApkEntry[] = [];
  const obbs: AnalyzedObbEntry[] = [];
  let containerInfo: ContainerManifestInfo | null = null;
  let format: PackageBundleFormat;
  let sourceName: string;

  if (allBareApks) {
    format = files.length === 1 ? 'apk' : 'split-apks-multi';
    sourceName = files.length === 1 ? first.name : `${files.length} APK files`;

    for (let i = 0; i < files.length; i += 1) {
      const file = files[i]!;
      if (file.size <= 0) {
        throw new AdbAppError('INVALID_ARGUMENT', `Empty APK file: "${file.name}".`);
      }
      const probe = await inspectApkBlob(file);
      if (!probe.manifest) {
        throw new AdbAppError(
          'INVALID_ARGUMENT',
          `Could not parse AndroidManifest.xml inside "${file.name}".`,
        );
      }
      const cls = classifyApkEntry({
        displayName: file.name,
        manifest: probe.manifest,
        nativeAbis: probe.nativeAbis,
        containerBaseHint: false,
        isSingleApk: files.length === 1,
        packageName: probe.manifest.packageName,
      });
      analyzedSplits.push({
        id: `file-${i}`,
        displayName: sanitizeUntrustedText(file.name),
        safeSplitFileName: cls.role === 'base' ? 'base.apk' : `split_${i}.apk`,
        sizeBytes: file.size,
        source: { kind: 'file', file },
        manifest: probe.manifest,
        metadataSource: 'axml',
        nativeAbis: probe.nativeAbis,
        role: cls.role,
        qualifier: cls.qualifier,
        forFeature: cls.forFeature,
        selectedByDefault: false,
        reason: 'unknown_split',
      });
    }
  } else {
    format = firstExt.slice(1) as 'apks' | 'xapk' | 'apkm';
    sourceName = sanitizeUntrustedText(first.name);

    let outerZip: StreamingZipReader;
    try {
      outerZip = await StreamingZipReader.open(first, {
        maxEntries: MAX_BUNDLE_ENTRIES,
        rejectUnsafePaths: true,
      });
    } catch (err) {
      if (err instanceof ZipArchiveError && err.zipCode === 'NOT_A_ZIP' && format === 'apkm') {
        throw new AdbAppError(
          'INVALID_ARGUMENT',
          'This .apkm file is not a standard ZIP archive (older encrypted APKMirror .apkm files are not supported).',
        );
      }
      throw err;
    }

    // Read container metadata JSON if present (XAPK manifest.json or APKM info.json)
    const metaEntry = outerZip.getEntry('manifest.json') ?? outerZip.getEntry('info.json');
    if (metaEntry && !metaEntry.isDirectory && !metaEntry.encrypted) {
      try {
        const jsonBytes = await outerZip.readEntryBytes(metaEntry, MAX_JSON_BYTES);
        containerInfo = parseContainerJson(new TextDecoder('utf-8').decode(jsonBytes));
      } catch {
        // Container metadata is optional; continue with AXML inspection
      }
    }

    const apkZipEntries = outerZip.entries.filter(
      (e) => !e.isDirectory && e.name.toLowerCase().endsWith('.apk') && e.uncompressedSize > 0,
    );

    if (apkZipEntries.length === 0) {
      throw new AdbAppError(
        'INVALID_ARGUMENT',
        `No .apk files found inside "${sourceName}". This archive cannot be installed.`,
      );
    }

    let usedDeflatedFallback = false;

    for (let i = 0; i < apkZipEntries.length; i += 1) {
      const entry = apkZipEntries[i]!;
      if (entry.encrypted) {
        throw new ZipArchiveError(
          'ENCRYPTED_ENTRY',
          `Archive entry "${entry.name}" is encrypted and cannot be installed.`,
        );
      }

      let probe: InnerApkProbe | null = null;
      let metadataSource: 'axml' | 'container-json' | 'filename' = 'filename';

      // Zero-copy random-access inspection for STORE-packed APKs (handles 2 GiB base APKs in ~2ms!)
      if (entry.compressionMethod === ZIP_METHOD_STORE) {
        const storedBlob = await outerZip.openStoredEntryBlob(entry);
        if (storedBlob) {
          probe = await inspectApkBlob(storedBlob);
          if (probe.manifest) {
            metadataSource = 'axml';
          }
        }
      } else if (entry.uncompressedSize <= MAX_INNER_DEFLATED_PEEK_BYTES) {
        // Small deflated split APK (e.g. config splits or small base APK): safe bounded peek
        const bytes = await outerZip.readEntryBytes(entry, MAX_INNER_DEFLATED_PEEK_BYTES);
        const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
        copy.set(bytes);
        probe = await inspectApkBlob(new Blob([copy]));
        if (probe.manifest) {
          metadataSource = 'axml';
        }
      } else {
        // Large DEFLATE-compressed APK inside bundle: never inflate hundreds of MiB just to preview
        usedDeflatedFallback = true;
        metadataSource = containerInfo?.packageName ? 'container-json' : 'filename';
      }

      const fileBase = entry.name.split('/').pop() ?? entry.name;
      const cls = classifyApkEntry({
        displayName: entry.name,
        manifest: probe?.manifest ?? null,
        nativeAbis: probe?.nativeAbis ?? [],
        containerBaseHint: Boolean(
          containerInfo?.baseApkHintNames.has(entry.name) ||
            containerInfo?.baseApkHintNames.has(fileBase),
        ),
        isSingleApk: apkZipEntries.length === 1,
        packageName: probe?.manifest?.packageName ?? containerInfo?.packageName ?? null,
      });

      analyzedSplits.push({
        id: `zip-${i}`,
        displayName: sanitizeUntrustedText(entry.name),
        safeSplitFileName: cls.role === 'base' ? 'base.apk' : `split_${i}.apk`,
        sizeBytes: entry.uncompressedSize,
        source: { kind: 'zip-entry', file: first, zipEntry: entry, zipReader: outerZip },
        manifest: probe?.manifest ?? null,
        metadataSource,
        nativeAbis: probe?.nativeAbis ?? [],
        role: cls.role,
        qualifier: cls.qualifier,
        forFeature: cls.forFeature,
        selectedByDefault: false,
        reason: 'unknown_split',
      });
    }

    if (usedDeflatedFallback) {
      issues.push({
        severity: 'warning',
        code: 'DEFLATED_BASE_METADATA_FALLBACK',
        message:
          'A large compressed APK inside this bundle was not fully decompressed during preview to protect memory; metadata fell back to archive info/filename.',
      });
    }

    // Collect XAPK OBB entries strictly under Android/obb/<pkg>/<valid-file>.obb
    if (format === 'xapk') {
      for (let i = 0; i < outerZip.entries.length; i += 1) {
        const entry = outerZip.entries[i]!;
        if (entry.isDirectory || entry.uncompressedSize <= 0) continue;
        const obbMatch = entry.name.match(/^Android\/obb\/([^/]+)\/([^/]+\.obb)$/i);
        if (!obbMatch?.[1] || !obbMatch[2]) continue;
        const obbPkg = obbMatch[1];
        const obbFileName = obbMatch[2];
        if (!isValidPackageName(obbPkg) || !validateEntryName(obbFileName).valid) {
          throw new ZipArchiveError(
            'ZIP_SLIP',
            `Invalid OBB entry path in XAPK: "${entry.name}".`,
          );
        }
        obbs.push({
          id: `obb-${i}`,
          archivePath: sanitizeUntrustedText(entry.name),
          packageName: obbPkg,
          fileName: sanitizeUntrustedText(obbFileName),
          deviceTargetPath: `/sdcard/Android/obb/${obbPkg}/${obbFileName}`,
          sizeBytes: entry.uncompressedSize,
          zipEntry: entry,
          zipReader: outerZip,
        });
      }
    }
  }

  // Validate package identity consistency across all parsed manifests
  const discoveredPackages = new Set<string>();
  for (const s of analyzedSplits) {
    if (s.manifest?.packageName) {
      discoveredPackages.add(s.manifest.packageName);
    }
  }
  if (discoveredPackages.size > 1) {
    issues.push({
      severity: 'error',
      code: 'PACKAGE_MISMATCH',
      message: `Selected APKs belong to different packages (${Array.from(discoveredPackages).join(', ')}).`,
      params: { packages: Array.from(discoveredPackages).join(', ') },
    });
  }

  const baseSplits = analyzedSplits.filter((s) => s.role === 'base');
  if (baseSplits.length !== 1) {
    issues.push({
      severity: 'error',
      code: 'MISSING_BASE_APK',
      message:
        baseSplits.length === 0
          ? 'Could not reliably identify a base APK in this bundle. Installation is blocked.'
          : `Found ${baseSplits.length} conflicting base APKs. Select a single app bundle or base APK.`,
    });
  }

  const primaryBase = baseSplits[0] ?? null;
  const packageName =
    primaryBase?.manifest?.packageName ??
    Array.from(discoveredPackages)[0] ??
    containerInfo?.packageName ??
    '';

  if (!packageName || !isValidPackageName(packageName)) {
    throw new AdbAppError(
      'INVALID_ARGUMENT',
      'Could not determine a valid Android package name from this bundle.',
    );
  }

  // Ensure any XAPK OBB files match the bundle package name
  for (const obb of obbs) {
    if (obb.packageName !== packageName) {
      throw new ZipArchiveError(
        'ZIP_SLIP',
        `OBB package directory "${obb.packageName}" does not match app package "${packageName}".`,
      );
    }
  }

  const versionName = primaryBase?.manifest?.versionName ?? containerInfo?.versionName ?? null;
  const versionCode = primaryBase?.manifest?.versionCodeLong ?? containerInfo?.versionCode ?? null;
  const appLabel = primaryBase?.manifest?.applicationLabel ?? containerInfo?.appLabel ?? null;
  const minSdkVersion = primaryBase?.manifest?.minSdkVersion ?? containerInfo?.minSdkVersion ?? null;
  const targetSdkVersion = primaryBase?.manifest?.targetSdkVersion ?? null;

  if (minSdkVersion !== null && device.apiLevel !== null && minSdkVersion > device.apiLevel) {
    issues.push({
      severity: 'error',
      code: 'MIN_SDK_TOO_HIGH',
      message: `Requires Android API ${minSdkVersion}+, but connected device runs API ${device.apiLevel}.`,
      params: { minSdk: minSdkVersion, deviceApi: device.apiLevel },
    });
  }

  const minimumTarget = (device.apiLevel ?? 0) >= 35 ? 24 : 23;
  if (
    device.apiLevel !== null &&
    device.apiLevel >= 34 &&
    targetSdkVersion !== null &&
    targetSdkVersion < minimumTarget
  ) {
    issues.push({
      severity: 'warning',
      code: 'LOW_TARGET_SDK_ANDROID_14',
      message: `App targets API ${targetSdkVersion}. Android API ${device.apiLevel} requires target API ${minimumTarget} or later.`,
      params: { targetSdk: targetSdkVersion },
    });
  }

  applyCompatibilitySelection(analyzedSplits, device, issues);

  // Assign deterministic safe names (`base.apk`, `split_1.apk`, ...) in stable order (base first)
  analyzedSplits.sort((a, b) => {
    if (a.role === 'base' && b.role !== 'base') return -1;
    if (b.role === 'base' && a.role !== 'base') return 1;
    if (a.selectedByDefault !== b.selectedByDefault) return a.selectedByDefault ? -1 : 1;
    return a.displayName.localeCompare(b.displayName);
  });
  for (let i = 0; i < analyzedSplits.length; i += 1) {
    const item = analyzedSplits[i]!;
    item.safeSplitFileName = item.role === 'base' ? 'base.apk' : `split_${i}.apk`;
  }

  return {
    format,
    sourceName,
    packageName,
    appLabel,
    versionName,
    versionCode,
    minSdkVersion,
    targetSdkVersion,
    splits: analyzedSplits,
    obbs,
    issues,
    hasBlockingError: issues.some((i) => i.severity === 'error'),
  };
}
