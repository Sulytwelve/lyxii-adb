import { describe, expect, it, vi } from 'vitest';
import { MockDeviceClient } from '../../src/adb/mock-client';
import { queryDeviceOverview } from '../../src/adb/services/overview';
import { readPackageVersion } from '../../src/adb/services/packages';
import { scanTelemetryComponents } from '../../src/adb/services/telemetry';
import { classifyRefusal, diagnosticReport, runTelemetryAction } from '../../src/adb/services/telemetry-action';

const pkg = 'com.coloros.regservice';
async function setup() {
  const client = new MockDeviceClient();
  const scan = await scanTelemetryComponents(client, null, 0);
  const record = scan.matchedRecords.find(r => r.rule.packageName === pkg)!;
  const request = { record, action: 'uninstall_user' as const, userId: 0, versionCode: '50100' };
  return { client, request, exec: client.exec.bind(client) };
}

describe('telemetry action checks', () => {
  it.each([
    ['Failure [only root can delete system app for a particular user]', 'root'],
    ['Not allowed to set the device owner because there are already several users on the device', 'ownerUsers'],
    ['no root permission', 'root'],
    ['DELETE_FAILED_USER_RESTRICTED', 'restricted'],
    ['SecurityException: Permission Denial', 'permission'],
    ['Cannot disable protect app test', 'protected'],
    ['Failure [DELETE_FAILED_INTERNAL_ERROR]', 'rejected'],
    ['Unknown option --versionCode', 'unsupported'],
    ['transport closed', 'connection'],
  ])('distinguishes %s', (message, issue) => expect(classifyRefusal(message)).toBe(issue));

  it('checks exact matches and keeps long version codes intact', async () => {
    const { client, exec } = await setup();
    const res = await exec(['pm', 'list', 'packages']);
    const exact = 'package:' + pkg + ' versionCode:9007199254740993';
    const other = 'package:' + pkg + '.other versionCode:1';
    const spy = vi.spyOn(client, 'exec').mockResolvedValueOnce({ ...res, stdout: other + '\n' + exact });
    expect(await readPackageVersion(client, pkg, 10)).toBe('9007199254740993');
    expect(spy.mock.calls[0]?.[0]).toEqual(['pm','list','packages','--show-versioncode','--user','10',pkg]);
    for (const stdout of ['', other, exact + '\n' + exact, exact + '1111', exact + '\ninvalid']) {
      spy.mockResolvedValueOnce({ ...res, stdout });
      expect(await readPackageVersion(client, pkg, 10)).toBeNull();
    }
  });

  it('distinguishes a permission failure during revalidation from a missing version', async () => {
    const { client, request, exec } = await setup();
    client.exec = async args => {
      const res = await exec(args);
      return args.includes('--show-versioncode') ? { ...res, stdout: 'SecurityException: Permission Denial' } : res;
    };
    expect(await runTelemetryAction(client, request)).toMatchObject({ stage: 'precheck', issue: 'permission' });
  });

  it('never sends an uninstall with missing or changed version', async () => {
    const { client, request } = await setup();
    const spy = vi.spyOn(client, 'exec');
    for (const versionCode of [undefined, '99']) {
      const result = await runTelemetryAction(client, { ...request, versionCode });
      expect(result.issue).toBe(versionCode ? 'versionChanged' : 'versionUnknown');
      expect(result.stage).toBe('precheck');
    }
    expect(spy.mock.calls.every(([args]) => args[1] === 'list')).toBe(true);
  });

  it('polls stale state without replaying the version-bound write', async () => {
    const { client, request, exec } = await setup();
    const writes: (readonly string[])[] = [];
    let reads = 0;
    client.exec = async args => {
      const res = await exec(args);
      if (args[1] === 'uninstall') writes.push(args);
      else if (writes.length && ++reads <= 3 && !args.includes('-d')) return { ...res, stdout: 'package:' + pkg };
      return res;
    };
    expect(await runTelemetryAction(client, request)).toMatchObject({ issue: null, stateAfter: 'uninstalled_for_user' });
    expect(writes).toEqual([['pm','uninstall','--user','0','--versionCode','50100',pkg]]);
    expect(reads).toBe(6);
  });

  it('stops after two additional reads and never reports stale state as success', async () => {
    const { client, request, exec } = await setup();
    const res = await exec(['pm','list','packages']);
    const spy = vi.spyOn(client,'exec').mockImplementation(args => args[1] === 'uninstall'
      ? Promise.resolve({ ...res, stdout: 'Success' }) : exec(args));
    expect(await runTelemetryAction(client, request)).toMatchObject({ issue: 'unverified', stateAfter: 'installed' });
    expect(spy.mock.calls.filter(([a]) => a[1] === 'uninstall')).toHaveLength(1);
    expect(spy.mock.calls.filter(([a]) => a.includes('-d'))).toHaveLength(4);
  });

  it('keeps an interrupted post-check unknown and omits private data from diagnostics', async () => {
    const { client, request, exec } = await setup();
    const overview = await queryDeviceOverview(client);
    let written = false;
    client.exec = async args => {
      if (written) throw new Error('transferOut: PRIVATE_VALUE');
      const res = await exec(args);
      written = args[1] === 'uninstall';
      return written ? { ...res, stdout: 'Success\nPRIVATE_VALUE' } : res;
    };
    const result = await runTelemetryAction(client, request);
    expect(result).toMatchObject({ issue: 'connection', stage: 'verification', stateAfter: null });
    const report = diagnosticReport(result, { ...overview, buildDisplayId: 'test\nPRIVATE_VALUE',
      users: [{ id: 0, name: 'PRIVATE_VALUE', running: true }] });
    expect(report).not.toMatch(/PRIVATE_VALUE|MOCK-TEST|serial|android_id|stdout|userId|commandPreview/i);
    expect(JSON.parse(report)).toMatchObject({ outcome: 'connection', package: pkg, build: null, after: null });
  });
});
