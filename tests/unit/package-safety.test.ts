import { describe, expect, it, vi } from 'vitest';
import { MockDeviceClient } from '../../src/adb/mock-client';
import { parsePackagePaths, parseShizukuProcessOutput } from '../../src/adb/parsers';
import { queryDeviceOverview } from '../../src/adb/services/overview';
import { executeVerifiedPackageAction, inspectSinglePackage, installApkFiles } from '../../src/adb/services/packages';
import { inspectShizuku, startShizukuService } from '../../src/adb/services/shizuku';
import { TELEMETRY_RULE_CATALOG } from '../../src/rules/telemetry-rules';

describe('Package and starter safety', () => {
  it('never turns a denied post-check into an uninstall success', async () => {
    const client = new MockDeviceClient();
    const exec = client.exec.bind(client);
    let changed = false;
    client.exec = async (args) => {
      const result = await exec(args);
      if (changed) return { ...result, stdout: 'SecurityException: user access denied' };
      changed = args.includes('uninstall');
      return result;
    };
    await expect(executeVerifiedPackageAction(client, 'uninstall_user', 'com.coloros.regservice', 0))
      .rejects.toMatchObject({ code: 'COMMAND_FAILED' });
  });

  it('requires a populated inventory when every filtered post-check is blank', async () => {
    const client = new MockDeviceClient();
    const exec = client.exec.bind(client);
    let changed = false;
    client.exec = async args => {
      const result = await exec(args);
      if (changed) return { ...result, stdout: '' };
      changed = args.includes('uninstall');
      return result;
    };
    await expect(executeVerifiedPackageAction(client, 'uninstall_user', 'org.mozilla.firefox', 0))
      .rejects.toThrow('Incomplete package inventory');
  });

  it('does not silently query user 0 for inaccessible profiles', async () => {
    const client = new MockDeviceClient();
    const exec = client.exec.bind(client);
    const spy = vi.spyOn(client, 'exec').mockImplementation(async args => {
      if (args.includes('get-current-user')) throw new Error('Restricted');
      if (args.includes('path')) throw new Error('Permission denied');
      return exec(args);
    });
    expect((await queryDeviceOverview(client)).currentUserId).toBeNull();
    await expect(inspectSinglePackage(client, 'org.mozilla.firefox', 10)).rejects.toThrow();
    expect(spy).not.toHaveBeenCalledWith(['pm', 'path', 'org.mozilla.firefox']);
  });

  it('abandons a cancelled session even if cancellation arrives during creation', async () => {
    const client = new MockDeviceClient();
    const exec = client.exec.bind(client);
    const controller = new AbortController();
    const spy = vi.spyOn(client, 'exec').mockImplementation(async args => {
      if (args.includes('install-create')) controller.abort();
      return exec(args);
    });
    await expect(installApkFiles(client, [new File(['apk'], 'base.apk')], {
      userId: 10, signal: controller.signal,
    })).rejects.toThrow();
    expect(spy).toHaveBeenCalledWith(['pm', 'install-abandon', expect.any(String)]);
  });

  it('rejects forged starters, misleading process names and unsafe APK paths', async () => {
    expect(parseShizukuProcessOutput('shell 234 1 other_shizuku_server').running).toBe(false);
    expect(parsePackagePaths('package:/data/app/../fake.apk')).toEqual([]);
    const client = new MockDeviceClient();
    const { candidates } = await inspectShizuku(client);
    await expect(startShizukuService(client, { ...candidates[0]!, command: ['unknown'] })).rejects.toThrow();
  });

  it('never executes a library under a different package or reuses a legacy script for forks', async () => {
    const client = new MockDeviceClient();
    const { candidates } = await inspectShizuku(client, 'stellar');
    expect(candidates).toHaveLength(1);
    const exec = client.exec.bind(client);
    const calls = vi.spyOn(client, 'exec').mockImplementation(async args => {
      const res = await exec(args);
      if (args[1] === 'path') return { ...res, stdout: 'package:/data/app/~~mock/com.hamondev.shevery-abc/base.apk' };
      return res;
    });
    await expect(startShizukuService(client, candidates[0]!)).rejects.toThrow();
    expect(calls.mock.calls.some(([argv]) => argv[0]?.startsWith('/data/'))).toBe(false);
    expect((await inspectShizuku(client, 'next')).startScriptPath).toBeNull();
  });

  it('does not claim a new process when the pre-start PID was unavailable', async () => {
    const client = new MockDeviceClient();
    const { candidates } = await inspectShizuku(client, 'monetsu');
    const exec = client.exec.bind(client);
    let started = false;
    client.exec = async args => {
      if (args[0] === 'ps' && !started) throw new Error('ps unavailable');
      if (args[0]?.endsWith('libmonetsu.so')) started = true;
      return exec(args);
    };
    const result = await startShizukuService(client, candidates[0]!);
    expect(result.serviceRunningAfter).toBe(true);
    expect(result.verifiedSuccess).toBe(false);
  });

  it('keeps unsupported uninstall actions out of unverified rules', () => {
    for (const rule of TELEMETRY_RULE_CATALOG.rules) {
      if (['verified_disable_only', 'unverified'].includes(rule.verificationStatus)) {
        expect(rule.supportedActions).not.toContain('uninstall_user');
      }
      for (const source of rule.sources) expect(new URL(source.url).protocol).toBe('https:');
    }
  });
});
