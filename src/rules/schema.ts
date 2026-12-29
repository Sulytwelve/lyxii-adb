import type { PackageActionKind } from '../adb/services/packages';

export interface BilingualText {
  'zh-CN': string;
  en: string;
}

export type TelemetryVendorFamily =
  | 'cross_vendor'
  | 'color_os'
  | 'xiaomi'
  | 'vivo'
  | 'huawei'
  | 'honor'
  | 'flyme'
  | 'motorola'
  | 'nubia';

export type CarrierId = 'china_mobile' | 'china_telecom' | 'china_unicom';

export type VerificationStatus =
  | 'method_dependent'
  | 'verified_adb'
  | 'verified_protected_rom'
  | 'verified_disable_only'
  | 'unverified';

export interface RuleSourceRef {
  label: BilingualText;
  url: string;
}

export interface TelemetryRule {
  readonly id: string;
  readonly family: TelemetryVendorFamily;
  readonly crossVendor: boolean;
  /** Case-insensitive manufacturer / brand identifiers used to group relevant device rules. */
  readonly vendorBrands: readonly string[];
  readonly vendorLabel: BilingualText;
  /** Exact Android package name. Matching is strictly exact; no wildcard or heuristic rules exist. */
  readonly packageName: string;
  readonly componentName: BilingualText;
  readonly carriers: readonly CarrierId[];
  readonly purpose: BilingualText;
  readonly sources: readonly RuleSourceRef[];
  readonly verifiedScope: BilingualText;
  readonly verificationStatus: VerificationStatus;
  readonly knownLimitations: BilingualText;
  readonly possibleImpact: BilingualText;
  readonly supportedActions: readonly PackageActionKind[];
  readonly recoveryConditions: BilingualText;
  readonly protectedByRom: boolean;
}

export interface TelemetryRuleCatalog {
  readonly schemaVersion: 1;
  readonly catalogVersion: string;
  readonly updatedAt: string;
  readonly attribution: {
    readonly projectName: string;
    readonly repositoryUrl: string;
    readonly license: string;
    readonly copyrightHolder: string;
  };
  readonly rules: readonly TelemetryRule[];
}
