import { TELEMETRY_RULE_CATALOG } from '../../rules/telemetry-rules';
import type { TelemetryRule } from '../../rules/schema';
import type { DeviceClient, DeviceOverview, PackageInstallState } from '../types';
import { listPackageInventory } from './packages';

export interface TelemetryMatchRecord {
  rule: TelemetryRule;
  /** Why this rule is included in the device view. */
  matchReason: 'cross_vendor' | 'vendor_brand' | 'package_present_other_vendor';
  state: PackageInstallState;
  isSystem: boolean | null;
}

export interface TelemetryScanResult {
  userId: number;
  catalogVersion: string;
  deviceVendorHint: string;
  hasProtectedOemNotice: boolean;
  protectedOemGroup: 'oplus' | 'vivo' | null;
  matchedRecords: TelemetryMatchRecord[];
  allCatalogRecords: TelemetryMatchRecord[];
  scannedAt: number;
}

const OPLUS_BRANDS = new Set(['oppo', 'oneplus', 'realme', 'oplus']);
const VIVO_BRANDS = new Set(['vivo', 'iqoo']);

function normalizeVendorTokens(overview: DeviceOverview | null): string[] {
  if (!overview) {
    return [];
  }
  const raw = [overview.manufacturer, overview.brand, overview.model]
    .filter((v): v is string => Boolean(v))
    .map((v) => v.toLowerCase().trim());

  const tokens = new Set<string>();
  for (const item of raw) {
    tokens.add(item);
    for (const part of item.split(/[\s/_-]+/)) {
      if (part) {
        tokens.add(part);
      }
    }
  }
  return Array.from(tokens);
}

export function detectProtectedOemGroup(
  overview: DeviceOverview | null,
): 'oplus' | 'vivo' | null {
  const tokens = normalizeVendorTokens(overview);
  if (tokens.some((t) => OPLUS_BRANDS.has(t))) {
    return 'oplus';
  }
  if (tokens.some((t) => VIVO_BRANDS.has(t))) {
    return 'vivo';
  }
  return null;
}

export function doesRuleMatchVendor(
  rule: TelemetryRule,
  overview: DeviceOverview | null,
): boolean {
  if (rule.crossVendor) {
    return true;
  }
  const tokens = normalizeVendorTokens(overview);
  if (tokens.length === 0) {
    return false;
  }
  return rule.vendorBrands.some((brand) => {
    const b = brand.toLowerCase();
    return tokens.some((t) => t === b || t.includes(b));
  });
}

/**
 * Performs strictly exact-package-name matching against the audited local ruleset.
 * Cross-vendor rules are always evaluated independently regardless of device manufacturer.
 */
export async function scanTelemetryComponents(
  client: DeviceClient,
  overview: DeviceOverview | null,
  userId: number,
): Promise<TelemetryScanResult> {
  const inventory = await listPackageInventory(client, userId);
  const protectedOemGroup = detectProtectedOemGroup(overview);

  const matchedRecords: TelemetryMatchRecord[] = [];
  const allCatalogRecords: TelemetryMatchRecord[] = [];

  for (const rule of TELEMETRY_RULE_CATALOG.rules) {
    const pkgEntry = inventory.byName.get(rule.packageName);
    const state: PackageInstallState = pkgEntry ? pkgEntry.state : 'not_installed';
    const isSystem = pkgEntry ? pkgEntry.isSystem : null;

    const vendorMatched = doesRuleMatchVendor(rule, overview);
    const presentOnDevice = state !== 'not_installed';

    let matchReason: TelemetryMatchRecord['matchReason'] | null = null;
    if (rule.crossVendor) {
      matchReason = 'cross_vendor';
    } else if (vendorMatched) {
      matchReason = 'vendor_brand';
    } else if (presentOnDevice) {
      // Exact package name found even if ro.product.brand differs (e.g., transitional Honor/Huawei)
      matchReason = 'package_present_other_vendor';
    }

    const record: TelemetryMatchRecord = {
      rule,
      matchReason: matchReason ?? 'vendor_brand',
      state,
      isSystem,
    };

    allCatalogRecords.push(record);
    if (matchReason !== null) {
      matchedRecords.push({ ...record, matchReason });
    }
  }

  const vendorHint = [overview?.manufacturer, overview?.brand, overview?.model]
    .filter((x): x is string => Boolean(x))
    .join(' / ');

  return {
    userId: inventory.userId,
    catalogVersion: TELEMETRY_RULE_CATALOG.catalogVersion,
    deviceVendorHint: vendorHint || 'Unknown',
    hasProtectedOemNotice:
      protectedOemGroup !== null ||
      matchedRecords.some((r) => r.rule.protectedByRom && r.state !== 'not_installed'),
    protectedOemGroup,
    matchedRecords,
    allCatalogRecords,
    scannedAt: Date.now(),
  };
}
