import { describe, expect, it, vi } from 'vitest';
import { MockDeviceClient } from '../../src/adb/mock-client';
import {
  decodeVulkanVersion,
  deriveWifiChannelFromMhz,
  parseCameraDump,
  parseCpuFreqBatch,
  parseCpuInfo,
  parseDisplayDump,
  parseGetPropDump,
  parseGsfQueryOutput,
  parseSensorService,
  parseThermalZonesBatch,
  parseWmSize,
} from '../../src/adb/parsers/inspector-parsers';
import {
  buildInspectorExport,
  GOOGLE_UNCERTIFIED_URL,
  openBluetoothSettingsOnDevice,
  queryInspectorGroup,
} from '../../src/adb/services/inspector';

describe('Raw Device Inspector parsers & service', () => {
  it('parses getprop, cpuinfo, cpufreq, display, camera, sensors, thermal, and deterministic protocol math', () => {
    const props = parseGetPropDump('[ro.soc.model]: [SM8550]\n[ro.build.tags]: [release-keys]\n');
    expect(props.get('ro.soc.model')).toBe('SM8550');

    const cpu = parseCpuInfo(
      'processor\t: 0\nCPU implementer\t: 0x41\nCPU part\t: 0xd46\nFeatures\t: fp asimd\n\nprocessor\t: 1\nCPU implementer\t: 0x41\nCPU part\t: 0xd46\n',
    );
    expect(cpu.coreCount).toBe(2);
    expect(cpu.clusters).toHaveLength(1);
    expect(cpu.clusters[0]!.part).toBe('0xd46');

    const freqs = parseCpuFreqBatch('CPU0\t300000\t2000000\t1200000\tschedutil\nCPU7\tDENIED\tDENIED\tDENIED\tDENIED\n');
    expect(freqs).toHaveLength(2);
    expect(freqs[1]!.restricted).toBe(true);

    const size = parseWmSize('Physical size: 1080x2400\n');
    expect(size.aspectRatio).toBe('20:9 (2.22:1)');

    const disp = parseDisplayDump('real 1080 x 2400, xDpi 400.0, yDpi 400.0, renderFrameRate 120.0, mSupportedHdrTypes=[2, 3]');
    expect(disp.hdrTypes).toEqual(['HDR10', 'HLG']);
    expect(disp.diagonalInchesDerived).toBeCloseTo(6.58, 1);

    expect(deriveWifiChannelFromMhz(2412)).toEqual({ channel: 1, band: '2.4 GHz' });
    expect(deriveWifiChannelFromMhz(5180)).toEqual({ channel: 36, band: '5 GHz' });
    expect(deriveWifiChannelFromMhz(5955)).toEqual({ channel: 1, band: '6 GHz' });
    expect(decodeVulkanVersion('4198400')).toBe('1.1.0');

    const thermal = parseThermalZonesBatch('thermal_zone0\tsoc_thermal\t36400\nthermal_zone1\tDENIED\tDENIED\n');
    expect(thermal[0]!.tempC).toBe(36.4);
    expect(thermal[1]!.restricted).toBe(true);

    const gsfOk = parseGsfQueryOutput('Row: 0 name=android_id, value=3849275019283746519\n', '', 0);
    expect(gsfOk).toMatchObject({ status: 'raw', decimalValue: '3849275019283746519' });
    const gsfDenied = parseGsfQueryOutput('', 'SecurityException: Permission Denial', 1);
    expect(gsfDenied.status).toBe('restricted');

    const cams = parseCameraDump(
      '== Camera device 0 ==\nandroid.lens.facing:\n [BACK]\nandroid.sensor.info.pixelArraySize:\n [4096 3072]\nandroid.lens.info.availableFocalLengths:\n [5.56]\nandroid.sensor.info.physicalSize:\n [7.40 5.55]\n',
    );
    expect(cams).toHaveLength(1);
    expect(cams[0]!.megapixelsDerived).toBe(12.6);
    expect(cams[0]!.eqFocalLength35mmDerived).toBe(26);

    const sensors = parseSensorService(
      '0x00000001) invensense-icm42607 | InvenSense | ver: 1 | type: android.sensor.accelerometer(1) | maxRange=78.4 | resolution=0.002 | power=0.18 | minDelay=2500\n',
    );
    expect(sensors).toHaveLength(1);
    expect(sensors[0]!.maxRateHzDerived).toBe(400);
  });

  it('binds secure settings and GSF queries to the selected user, never guessing user 0', async () => {
    const client = new MockDeviceClient();
    const exec = vi.spyOn(client, 'exec');
    await queryInspectorGroup(client, 'identifiers', { userId: 10 });
    await queryInspectorGroup(client, 'network', { userId: 10 });
    expect(exec).toHaveBeenCalledWith(['settings', '--user', '10', 'get', 'secure', 'android_id']);
    expect(exec).toHaveBeenCalledWith(['settings', '--user', '10', 'get', 'secure', 'bluetooth_address']);
    expect(exec).toHaveBeenCalledWith(['content', 'query', '--uri', 'content://com.google.android.gsf.gservices',
      '--user', '10', '--where', "name='android_id'"]);
    exec.mockClear();
    const snap = await queryInspectorGroup(client, 'identifiers', { userId: null });
    await queryInspectorGroup(client, 'network', { userId: null });
    expect(exec.mock.calls.some(([args]) => args.includes('secure') || args[0] === 'content')).toBe(false);
    expect(snap.fields.find(field => field.id === 'android_id')?.value).toBeNull();
  });

  it('hides opaque property dumps and removes local addresses from both export formats', async () => {
    const client = new MockDeviceClient();
    const system = await queryInspectorGroup(client, 'system', { userId: 0 });
    expect(system.rawCaptures.find(c => c.id === 'sys-getprop')?.containsSensitive).toBe(true);
    const network = await queryInspectorGroup(client, 'network', { userId: 0 });
    const redacted = buildInspectorExport({ network }, { includeSensitive: false });
    expect(redacted.json + redacted.text).not.toContain('192.168.1.42');
    expect(buildInspectorExport({ network }, { includeSensitive: true }).json).toContain('192.168.1.42');
  });

  it('distinguishes raw, derived, restricted, and redacts sensitive identifiers by default on export', async () => {
    const client = new MockDeviceClient();
    const idSnap = await queryInspectorGroup(client, 'identifiers', { userId: 0 });
    const netSnap = await queryInspectorGroup(client, 'network', { userId: 0 });

    const androidId = idSnap.fields.find((f) => f.id === 'android_id')!;
    expect(androidId.state).toBe('raw');
    expect(androidId.sensitive).toBe(true);

    const gsfDec = idSnap.fields.find((f) => f.id === 'gsf_id_decimal')!;
    expect(gsfDec.state).toBe('raw');
    expect(gsfDec.externalLink?.url).toBe(GOOGLE_UNCERTIFIED_URL);

    const gsfHex = idSnap.fields.find((f) => f.id === 'gsf_id_hex')!;
    expect(gsfHex.state).toBe('derived');
    expect(gsfHex.value).toBe('356b5f3c57314ed7');

    const imei = idSnap.fields.find((f) => f.id === 'imei')!;
    expect(imei.state).toBe('restricted');

    const gaid = idSnap.fields.find((f) => f.id === 'gaid')!;
    expect(gaid.state).toBe('restricted');

    const btMac = netSnap.fields.find((f) => f.id === 'bt_mac')!;
    expect(btMac.state).toBe('restricted');
    expect(btMac.deviceAction?.kind).toBe('open-bluetooth-settings');

    // Explicit user-triggered Bluetooth settings shortcut
    const btRes = await openBluetoothSettingsOnDevice(client);
    expect(btRes.exitCode).toBe(0);
    expect(btRes.stdout).toContain('BLUETOOTH_SETTINGS');

    // Export redacts sensitive IDs by default
    const redacted = buildInspectorExport({ identifiers: idSnap }, { includeSensitive: false });
    expect(redacted.json).toContain('[REDACTED]');
    expect(redacted.json).not.toContain('9a8b7c6d5e4f3021');
    expect(redacted.json).not.toContain('3849275019283746519');

    // Export includes sensitive IDs only when user opts in
    const unredacted = buildInspectorExport({ identifiers: idSnap }, { includeSensitive: true });
    expect(unredacted.json).toContain('9a8b7c6d5e4f3021');
    expect(unredacted.json).toContain('3849275019283746519');
  });
});
