import {
  parseBatteryDump,
  parseDfOutput,
  parseMemInfo,
  parseUsersList,
} from '../parsers';
import type { DeviceClient, DeviceOverview } from '../types';

async function safeGetProp(client: DeviceClient, key: string): Promise<string | null> {
  try {
    const val = (await client.getProp(key)).trim();
    return val.length > 0 ? val : null;
  } catch {
    return null;
  }
}

async function safeShellStdout(
  client: DeviceClient,
  argv: readonly string[],
): Promise<string | null> {
  try {
    const res = await client.exec(argv);
    return res.exitCode ? null : res.stdout;
  } catch {
    return null;
  }
}

/**
 * Performs strictly read-only ADB queries to build an accurate device overview.
 * Missing or restricted metrics stay `null` and are rendered as unavailable.
 */
export async function queryDeviceOverview(client: DeviceClient): Promise<DeviceOverview> {
  const [
    manufacturer,
    brand,
    model,
    deviceCodename,
    androidVersion,
    sdkRaw,
    buildDisplayId,
    securityPatch,
    primaryAbi,
    abiListRaw,
    meminfoRaw,
    dfRaw,
    batteryRaw,
    currentUserRaw,
    usersRaw,
  ] = await Promise.all([
    safeGetProp(client, 'ro.product.manufacturer'),
    safeGetProp(client, 'ro.product.brand'),
    safeGetProp(client, 'ro.product.model'),
    safeGetProp(client, 'ro.product.device'),
    safeGetProp(client, 'ro.build.version.release'),
    safeGetProp(client, 'ro.build.version.sdk'),
    safeGetProp(client, 'ro.build.display.id'),
    safeGetProp(client, 'ro.build.version.security_patch'),
    safeGetProp(client, 'ro.product.cpu.abi'),
    safeGetProp(client, 'ro.product.cpu.abilist'),
    safeShellStdout(client, ['cat', '/proc/meminfo']),
    safeShellStdout(client, ['df', '-k', '/storage/emulated/0', '/data']),
    safeShellStdout(client, ['dumpsys', 'battery']),
    safeShellStdout(client, ['am', 'get-current-user']),
    safeShellStdout(client, ['pm', 'list', 'users']),
  ]);

  const parsedApi = sdkRaw ? Number.parseInt(sdkRaw, 10) : NaN;
  const apiLevel = Number.isFinite(parsedApi) ? parsedApi : null;

  const supportedAbis = abiListRaw
    ? abiListRaw
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
    : primaryAbi
      ? [primaryAbi]
      : [];

  const parsedUsers = usersRaw ? parseUsersList(usersRaw) : [];
  const current = currentUserRaw?.trim() ?? '';
  const currentUserId = /^\d{1,5}$/.test(current) ? Number(current) : null;
  const users = [...parsedUsers];
  if (currentUserId !== null && !users.some(user => user.id === currentUserId)) {
    users.push({ id: currentUserId, name: `User ${currentUserId}`, running: true });
  }

  return {
    manufacturer,
    brand,
    model,
    deviceCodename,
    androidVersion,
    apiLevel,
    buildDisplayId,
    securityPatch,
    primaryAbi,
    supportedAbis,
    memory: meminfoRaw ? parseMemInfo(meminfoRaw) : null,
    storage: dfRaw ? parseDfOutput(dfRaw) : null,
    battery: batteryRaw ? parseBatteryDump(batteryRaw) : null,
    currentUserId,
    users,
    queriedAt: Date.now(),
  };
}
