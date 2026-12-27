import { describe, expect, it } from 'vitest';
import { MockDeviceClient } from '../../src/adb/mock-client';
import { queryDeviceOverview } from '../../src/adb/services/overview';
import { executeVerifiedPackageAction } from '../../src/adb/services/packages';
import {
  detectProtectedOemGroup,
  scanTelemetryComponents,
} from '../../src/adb/services/telemetry';
import { isValidPackageName } from '../../src/adb/shell-escape';
import { TELEMETRY_RULE_CATALOG } from '../../src/rules/telemetry-rules';

describe('Telemetry rules catalog and exact-match engine', () => {
  it('maintains a valid, unique, auditable catalog with exact package names', () => {
    const ids = new Set<string>();
    const packages = new Set<string>();

    expect(TELEMETRY_RULE_CATALOG.rules.length).toBeGreaterThanOrEqual(15);

    for (const rule of TELEMETRY_RULE_CATALOG.rules) {
      expect(ids.has(rule.id)).toBe(false);
      expect(packages.has(rule.packageName)).toBe(false);
      ids.add(rule.id);
      packages.add(rule.packageName);

      expect(isValidPackageName(rule.packageName)).toBe(true);
      expect(rule.sources.length).toBeGreaterThan(0);
      expect(rule.purpose['zh-CN'].length).toBeGreaterThan(10);
      expect(rule.purpose.en.length).toBeGreaterThan(10);
      expect(rule.recoveryConditions['zh-CN'].length).toBeGreaterThan(5);
      expect(rule.recoveryConditions.en.length).toBeGreaterThan(5);
    }
  });

  it('always includes cross-vendor rules and detects OEM protection notices accurately', async () => {
    const client = new MockDeviceClient({
      manufacturer: 'OnePlus',
      brand: 'OnePlus',
      model: 'TestPhone',
    });
    const overview = await queryDeviceOverview(client);
    const scan = await scanTelemetryComponents(client, overview, 0);

    expect(detectProtectedOemGroup(overview)).toBe('oplus');
    expect(scan.hasProtectedOemNotice).toBe(true);

    const matchedPkgs = scan.matchedRecords.map((r) => r.rule.packageName);
    expect(matchedPkgs).toContain('com.mobiletools.systemhelper');
    expect(matchedPkgs).toContain('com.coloros.regservice');
    expect(matchedPkgs).toContain('com.oplus.olc');
    expect(matchedPkgs).toContain('com.oppo.ctautoregist');
    // Non-matching OEM packages not present on device should not be in matchedRecords
    expect(matchedPkgs).not.toContain('com.miui.analytics');
    expect(matchedPkgs).not.toContain('com.vivo.devicereg');
  });

  it('checks cross-vendor components independently even for unrelated manufacturers', async () => {
    const client = new MockDeviceClient({
      manufacturer: 'Google',
      brand: 'google',
      model: 'Pixel 9',
    });
    const overview = await queryDeviceOverview(client);
    const scan = await scanTelemetryComponents(client, overview, 0);

    const helper = scan.matchedRecords.find(
      (r) => r.rule.packageName === 'com.mobiletools.systemhelper',
    );
    expect(helper).toBeDefined();
    expect(helper?.matchReason).toBe('cross_vendor');
  });

  it('re-queries package state after execution and detects ROM-protected refusal honestly', async () => {
    const client = new MockDeviceClient({ manufacturer: 'OPPO', brand: 'OPPO' });

    // Standard removable package -> verifiedSuccess true
    const okResult = await executeVerifiedPackageAction(
      client,
      'uninstall_user',
      'com.coloros.regservice',
      0,
    );
    expect(okResult.stateBefore).toBe('installed');
    expect(okResult.stateAfter).toBe('uninstalled_for_user');
    expect(okResult.verifiedSuccess).toBe(true);

    // ROM-protected package -> command refused, post-query state remains installed -> verifiedSuccess false
    const blockedResult = await executeVerifiedPackageAction(
      client,
      'uninstall_user',
      'com.oplus.olc',
      0,
    );
    expect(blockedResult.stateBefore).toBe('installed');
    expect(blockedResult.stateAfter).toBe('installed');
    expect(blockedResult.verifiedSuccess).toBe(false);

    // Restore uninstalled preinstalled package -> verifiedSuccess true
    const restored = await executeVerifiedPackageAction(
      client,
      'restore_existing',
      'com.coloros.regservice',
      0,
    );
    expect(restored.stateAfter).toBe('installed');
    expect(restored.verifiedSuccess).toBe(true);
  });
});
