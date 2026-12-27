import { AdbAppError } from './errors';
import {
  baseNameDevicePath,
  buildShellCommand,
  joinDevicePath,
  normalizeDevicePath,
  parentDevicePath,
} from './shell-escape';
import type {
  DeviceClient,
  DeviceTransportInfo,
  FileEntry,
  PackageInstallState,
  ShellResult,
  SyncWriteRequest,
} from './types';

interface MockNode {
  type: 'directory' | 'file';
  content?: Uint8Array;
  mtime: number;
  permission: number;
}

interface MockPackage {
  packageName: string;
  isSystem: boolean;
  state: PackageInstallState;
  versionName: string;
  versionCode: string;
  apkPaths: string[];
  protectedByRom?: boolean;
}

export interface MockDeviceProfile {
  manufacturer?: string;
  brand?: string;
  model?: string;
  androidVersion?: string;
  apiLevel?: number;
  shizukuInstalled?: boolean;
}

/**
 * Isolated in-memory mock device strictly for unit tests and Playwright E2E harness.
 * Never imported or bundled into production builds (`__LYXII_ENABLE_MOCK__ === false`).
 */
export class MockDeviceClient implements DeviceClient {
  readonly transportInfo: DeviceTransportInfo;
  private disconnected = false;
  private listeners = new Set<() => void>();
  private readonly props: Record<string, string>;
  private readonly fs = new Map<string, MockNode>();
  private readonly packages = new Map<string, MockPackage>();
  private shizukuRunning = false;
  private installSessionSeq = 100;
  private pendingSessions = new Map<string, { files: Map<string, Uint8Array> }>();

  constructor(profile: MockDeviceProfile = {}) {
    const manufacturer = profile.manufacturer ?? 'OnePlus';
    const brand = profile.brand ?? 'OnePlus';
    const model = profile.model ?? 'MockTest-13';
    const androidVersion = profile.androidVersion ?? '15';
    const apiLevel = profile.apiLevel ?? 35;

    this.transportInfo = {
      sessionId: `mock-session-${Date.now()}`,
      serial: 'MOCK-TEST-0001',
      usbProductName: `${brand} ${model} (Test Harness)`,
      usbManufacturerName: manufacturer,
      vendorId: 0x18d1,
      productId: 0x4ee7,
      protocolVersion: 0x01000001,
      maxPayloadSize: 1024 * 1024,
      features: ['shell_v2', 'stat_v2', 'ls_v2', 'sendrecv_v2'],
      keyMode: 'session',
      connectedAt: Date.now(),
      isMock: true,
    };

    this.props = {
      'ro.product.manufacturer': manufacturer,
      'ro.product.brand': brand,
      'ro.product.model': model,
      'ro.product.device': 'mock_device',
      'ro.build.version.release': androidVersion,
      'ro.build.version.sdk': String(apiLevel),
      'ro.build.display.id': 'MOCK.15.0.0.100',
      'ro.build.version.security_patch': '2026-11-05',
      'ro.product.cpu.abi': 'arm64-v8a',
      'ro.product.cpu.abilist': 'arm64-v8a,armeabi-v7a,armeabi',
      'ro.sf.lcd_density': '480',
      'persist.sys.locale': 'zh-CN',
      'ro.product.locale': 'en-US',
    };

    const now = Math.floor(Date.now() / 1000);
    // Tiny valid 1x1 PNG bytes for image preview testing
    const tinyPng = new Uint8Array([
      137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 2,
      0, 0, 0, 144, 119, 83, 222, 0, 0, 0, 12, 73, 68, 65, 84, 8, 215, 99, 96, 248, 207, 192, 0, 0,
      3, 1, 1, 0, 24, 221, 141, 176, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
    ]);

    this.fs.set('/', { type: 'directory', mtime: now, permission: 0o755 });
    this.fs.set('/sdcard', { type: 'directory', mtime: now, permission: 0o775 });
    this.fs.set('/sdcard/Download', { type: 'directory', mtime: now - 3600, permission: 0o775 });
    this.fs.set('/sdcard/DCIM', { type: 'directory', mtime: now - 7200, permission: 0o775 });
    this.fs.set('/sdcard/Documents', { type: 'directory', mtime: now - 1200, permission: 0o775 });
    this.fs.set('/sdcard/Download/sample-note.txt', {
      type: 'file',
      content: new TextEncoder().encode('Hello from Lyxii ADB test device.\n'),
      mtime: now - 900,
      permission: 0o644,
    });
    this.fs.set('/sdcard/DCIM/sample-photo.png', {
      type: 'file',
      content: tinyPng,
      mtime: now - 1800,
      permission: 0o644,
    });
    this.fs.set('/sdcard/Documents/report 2026 (final).md', {
      type: 'file',
      content: new TextEncoder().encode('# Test Report\nSpecial chars: spaces & parens.'),
      mtime: now - 300,
      permission: 0o644,
    });

    const defaultPackages: MockPackage[] = [
      {
        packageName: 'com.mobiletools.systemhelper',
        isSystem: true,
        state: 'installed',
        versionName: '2.4.1',
        versionCode: '20401',
        apkPaths: ['/system_ext/priv-app/SystemHelper/SystemHelper.apk'],
      },
      {
        packageName: 'com.coloros.regservice',
        isSystem: true,
        state: 'installed',
        versionName: '5.1.0',
        versionCode: '50100',
        apkPaths: ['/system_ext/priv-app/RegService/RegService.apk'],
      },
      {
        packageName: 'com.oplus.olc',
        isSystem: true,
        state: 'installed',
        versionName: '15.0.21',
        versionCode: '150000021',
        apkPaths: ['/system_ext/app/Olc/Olc.apk'],
        protectedByRom: true,
      },
      {
        packageName: 'com.oppo.ctautoregist',
        isSystem: true,
        state: 'uninstalled_for_user',
        versionName: '3.2.0',
        versionCode: '30200',
        apkPaths: ['/system_ext/priv-app/CTAutoRegist/CTAutoRegist.apk'],
      },
      {
        packageName: 'org.mozilla.firefox',
        isSystem: false,
        state: 'installed',
        versionName: '136.0.1',
        versionCode: '2016071200',
        apkPaths: ['/data/app/~~mock/org.mozilla.firefox/base.apk'],
      },
      {
        packageName: 'com.example.notes',
        isSystem: false,
        state: 'disabled',
        versionName: '1.8.0',
        versionCode: '108',
        apkPaths: ['/data/app/~~mock/com.example.notes/base.apk'],
      },
      {
        packageName: 'com.android.settings',
        isSystem: true,
        state: 'installed',
        versionName: '15',
        versionCode: '35',
        apkPaths: ['/system_ext/priv-app/Settings/Settings.apk'],
      },
    ];

    if (profile.shizukuInstalled !== false) {
      defaultPackages.push({
        packageName: 'moe.shizuku.privileged.api',
        isSystem: false,
        state: 'installed',
        versionName: '13.6.0.r1086',
        versionCode: '1086',
        apkPaths: ['/data/app/~~mock/moe.shizuku.privileged.api-abc/base.apk'],
      });
    }

    for (const pkg of defaultPackages) {
      this.packages.set(pkg.packageName, pkg);
    }
  }

  get isDisconnected(): boolean {
    return this.disconnected;
  }

  onDisconnect(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private assertActive(): void {
    if (this.disconnected) {
      throw new AdbAppError('DISCONNECTED', 'Mock device is disconnected.');
    }
  }

  async getProp(key: string): Promise<string> {
    this.assertActive();
    return this.props[key] ?? '';
  }

  async exec(argv: readonly string[]): Promise<ShellResult> {
    this.assertActive();
    const preview = `adb shell ${buildShellCommand(argv)}`;
    const cmd = argv[0];

    if (cmd === 'cat' && argv[1] === '/proc/meminfo') {
      return {
        stdout: [
          'MemTotal:       12288000 kB',
          'MemFree:         1024000 kB',
          'MemAvailable:    6450000 kB',
        ].join('\n'),
        stderr: '',
        exitCode: 0,
        protocol: 'shell-v2',
        commandPreview: preview,
      };
    }

    if (cmd === 'df') {
      return {
        stdout: [
          'Filesystem       1K-blocks      Used Available Use% Mounted on',
          '/dev/fuse        235929600  98566144 137363456  42% /storage/emulated',
        ].join('\n'),
        stderr: '',
        exitCode: 0,
        protocol: 'shell-v2',
        commandPreview: preview,
      };
    }

    if (cmd === 'dumpsys' && argv[1] === 'battery') {
      return {
        stdout: [
          'Current Battery Service state:',
          '  AC powered: false',
          '  USB powered: true',
          '  Wireless powered: false',
          '  status: 2',
          '  health: 2',
          '  level: 84',
          '  scale: 100',
          '  voltage: 4215',
          '  temperature: 295',
        ].join('\n'),
        stderr: '',
        exitCode: 0,
        protocol: 'shell-v2',
        commandPreview: preview,
      };
    }

    if (cmd === 'wm' && argv[1] === 'density') {
      return {
        stdout: 'Physical density: 480\n',
        stderr: '',
        exitCode: 0,
        protocol: 'shell-v2',
        commandPreview: preview,
      };
    }

    if (cmd === 'settings' && argv[1] === 'get' && argv[2] === 'system' && argv[3] === 'system_locales') {
      return {
        stdout: 'zh-Hans-CN,en-US\n',
        stderr: '',
        exitCode: 0,
        protocol: 'shell-v2',
        commandPreview: preview,
      };
    }

    if (cmd === 'am' && argv[1] === 'get-current-user') {
      return {
        stdout: '0\n',
        stderr: '',
        exitCode: 0,
        protocol: 'shell-v2',
        commandPreview: preview,
      };
    }

    if (cmd === 'pm' && argv[1] === 'list' && argv[2] === 'users') {
      return {
        stdout: 'Users:\n\tUserInfo{0:Owner:c13} running\n',
        stderr: '',
        exitCode: 0,
        protocol: 'shell-v2',
        commandPreview: preview,
      };
    }

    if (cmd === 'pm' && argv[1] === 'list' && argv[2] === 'packages') {
      const includeUninstalled = argv.includes('-u');
      const onlySystem = argv.includes('-s');
      const onlyDisabled = argv.includes('-d');
      const lastArg = argv[argv.length - 1];
      const filterPkg =
        lastArg && !lastArg.startsWith('-') && lastArg !== 'packages' && !/^\d+$/.test(lastArg)
          ? lastArg
          : null;

      const lines: string[] = [];
      for (const pkg of this.packages.values()) {
        if (filterPkg && !pkg.packageName.includes(filterPkg)) {
          continue;
        }
        if (onlySystem && !pkg.isSystem) {
          continue;
        }
        if (onlyDisabled && pkg.state !== 'disabled') {
          continue;
        }
        if (!includeUninstalled && pkg.state === 'uninstalled_for_user') {
          continue;
        }
        if (pkg.state === 'not_installed') {
          continue;
        }
        lines.push(`package:${pkg.packageName}`);
      }
      return {
        stdout: lines.join('\n'),
        stderr: '',
        exitCode: 0,
        protocol: 'shell-v2',
        commandPreview: preview,
      };
    }

    if (cmd === 'pm' && argv[1] === 'path') {
      const pkgName = argv[argv.length - 1] ?? '';
      const pkg = this.packages.get(pkgName);
      if (!pkg || pkg.state === 'not_installed') {
        return { stdout: '', stderr: '', exitCode: 1, protocol: 'shell-v2', commandPreview: preview };
      }
      return {
        stdout: pkg.apkPaths.map((p) => `package:${p}`).join('\n'),
        stderr: '',
        exitCode: 0,
        protocol: 'shell-v2',
        commandPreview: preview,
      };
    }

    if (cmd === 'dumpsys' && argv[1] === 'package') {
      const pkgName = argv[2] ?? '';
      const pkg = this.packages.get(pkgName);
      if (!pkg) {
        return { stdout: '', stderr: '', exitCode: 0, protocol: 'shell-v2', commandPreview: preview };
      }
      const codePath = pkg.apkPaths[0] ? parentDevicePath(pkg.apkPaths[0]) : '/data/app/mock';
      return {
        stdout: [
          `  Package [${pkg.packageName}]`,
          `    codePath=${codePath}`,
          `    legacyNativeLibraryDir=${codePath}/lib`,
          `    primaryCpuAbi=arm64-v8a`,
          `    versionCode=${pkg.versionCode} minSdk=24 targetSdk=35`,
          `    versionName=${pkg.versionName}`,
          `    pkgFlags=[ ${pkg.isSystem ? 'SYSTEM HAS_CODE' : 'HAS_CODE'} ]`,
        ].join('\n'),
        stderr: '',
        exitCode: 0,
        protocol: 'shell-v2',
        commandPreview: preview,
      };
    }

    if (cmd === 'pm' && argv[1] === 'uninstall') {
      const pkgName = argv[argv.length - 1] ?? '';
      const pkg = this.packages.get(pkgName);
      if (!pkg) {
        return {
          stdout: 'Failure [not installed for 0]',
          stderr: '',
          exitCode: 1,
          protocol: 'shell-v2',
          commandPreview: preview,
        };
      }
      if (pkg.protectedByRom) {
        return {
          stdout: 'Failure [DELETE_FAILED_INTERNAL_ERROR]',
          stderr: 'Cannot uninstall customize protect app ' + pkgName,
          exitCode: 1,
          protocol: 'shell-v2',
          commandPreview: preview,
        };
      }
      pkg.state = pkg.isSystem ? 'uninstalled_for_user' : 'not_installed';
      return { stdout: 'Success\n', stderr: '', exitCode: 0, protocol: 'shell-v2', commandPreview: preview };
    }

    if (cmd === 'pm' && argv[1] === 'disable-user') {
      const pkgName = argv[argv.length - 1] ?? '';
      const pkg = this.packages.get(pkgName);
      if (!pkg) {
        return { stdout: '', stderr: 'Unknown package', exitCode: 1, protocol: 'shell-v2', commandPreview: preview };
      }
      if (pkg.protectedByRom) {
        return {
          stdout: `Package ${pkgName} new state: default`,
          stderr: 'Cannot disable protect app ' + pkgName,
          exitCode: 0,
          protocol: 'shell-v2',
          commandPreview: preview,
        };
      }
      pkg.state = 'disabled';
      return {
        stdout: `Package ${pkgName} new state: disabled-user\n`,
        stderr: '',
        exitCode: 0,
        protocol: 'shell-v2',
        commandPreview: preview,
      };
    }

    if (cmd === 'pm' && argv[1] === 'enable') {
      const pkgName = argv[argv.length - 1] ?? '';
      const pkg = this.packages.get(pkgName);
      if (!pkg) {
        return { stdout: '', stderr: 'Unknown package', exitCode: 1, protocol: 'shell-v2', commandPreview: preview };
      }
      pkg.state = 'installed';
      return {
        stdout: `Package ${pkgName} new state: enabled\n`,
        stderr: '',
        exitCode: 0,
        protocol: 'shell-v2',
        commandPreview: preview,
      };
    }

    if (cmd === 'cmd' && argv[1] === 'package' && argv[2] === 'install-existing') {
      const pkgName = argv[argv.length - 1] ?? '';
      const pkg = this.packages.get(pkgName);
      if (!pkg || !pkg.isSystem) {
        return {
          stdout: '',
          stderr: `Package ${pkgName} doesn't exist`,
          exitCode: 1,
          protocol: 'shell-v2',
          commandPreview: preview,
        };
      }
      pkg.state = 'installed';
      return {
        stdout: `Package ${pkgName} installed for user: 0\n`,
        stderr: '',
        exitCode: 0,
        protocol: 'shell-v2',
        commandPreview: preview,
      };
    }

    if (cmd === 'pm' && argv[1] === 'install-create') {
      const id = String(++this.installSessionSeq);
      this.pendingSessions.set(id, { files: new Map() });
      return {
        stdout: `Success: created install session [${id}]\n`,
        stderr: '',
        exitCode: 0,
        protocol: 'shell-v2',
        commandPreview: preview,
      };
    }

    if (cmd === 'pm' && argv[1] === 'install-commit') {
      const id = argv[2] ?? '';
      if (!this.pendingSessions.has(id)) {
        return { stdout: 'Failure [INSTALL_FAILED_INVALID_APK]', stderr: '', exitCode: 1, protocol: 'shell-v2', commandPreview: preview };
      }
      this.pendingSessions.delete(id);
      this.packages.set(`com.mock.installed.s${id}`, {
        packageName: `com.mock.installed.s${id}`,
        isSystem: false,
        state: 'installed',
        versionName: '1.0.0',
        versionCode: '1',
        apkPaths: [`/data/app/~~mock/com.mock.installed.s${id}/base.apk`],
      });
      return { stdout: 'Success\n', stderr: '', exitCode: 0, protocol: 'shell-v2', commandPreview: preview };
    }

    if (cmd === 'pm' && argv[1] === 'install-abandon') {
      const id = argv[2] ?? '';
      this.pendingSessions.delete(id);
      return { stdout: 'Success\n', stderr: '', exitCode: 0, protocol: 'shell-v2', commandPreview: preview };
    }

    if (cmd === 'sh' && argv[1] === '-c') {
      const script = argv[2] ?? '';
      if (script.includes('libshizuku.so') && this.packages.has('moe.shizuku.privileged.api')) {
        return { stdout: 'YES\n', stderr: '', exitCode: 0, protocol: 'shell-v2', commandPreview: preview };
      }
      if (script.includes('start.sh') && this.packages.has('moe.shizuku.privileged.api')) {
        return { stdout: 'YES\n', stderr: '', exitCode: 0, protocol: 'shell-v2', commandPreview: preview };
      }
      return { stdout: '', stderr: '', exitCode: 1, protocol: 'shell-v2', commandPreview: preview };
    }

    if (cmd === 'ps') {
      return {
        stdout: this.shizukuRunning
          ? 'shell        24810     1 102400  8120 0 0 S shizuku_server\n'
          : 'system         512     1 102400  8120 0 0 S system_server\n',
        stderr: '',
        exitCode: 0,
        protocol: 'shell-v2',
        commandPreview: preview,
      };
    }

    if (
      (cmd && cmd.endsWith('libshizuku.so')) ||
      (cmd === 'sh' && argv[1]?.includes('start.sh'))
    ) {
      this.shizukuRunning = true;
      return {
        stdout: 'info: shizuku_starter begin\ninfo: shizuku_server started (mock pid 24810)\ninfo: shizuku_starter exit with 0\n',
        stderr: '',
        exitCode: 0,
        protocol: 'shell-v2',
        commandPreview: preview,
      };
    }

    if (cmd === 'mkdir') {
      const target = normalizeDevicePath(argv[argv.length - 1] ?? '');
      this.ensureDirTree(target);
      return { stdout: '', stderr: '', exitCode: 0, protocol: 'shell-v2', commandPreview: preview };
    }

    if (cmd === 'rm') {
      const sepIdx = argv.indexOf('--');
      const targets = sepIdx >= 0 ? argv.slice(sepIdx + 1) : argv.slice(2);
      for (const rawTarget of targets) {
        const target = normalizeDevicePath(rawTarget);
        for (const key of Array.from(this.fs.keys())) {
          if (key === target || key.startsWith(`${target}/`)) {
            this.fs.delete(key);
          }
        }
      }
      return { stdout: '', stderr: '', exitCode: 0, protocol: 'shell-v2', commandPreview: preview };
    }

    if (cmd === 'mv' || cmd === 'cp') {
      const sepIdx = argv.indexOf('--');
      const paths = sepIdx >= 0 ? argv.slice(sepIdx + 1) : argv.slice(1);
      const dest = normalizeDevicePath(paths[paths.length - 1] ?? '');
      const sources = paths.slice(0, -1).map((p) => normalizeDevicePath(p));
      const destNode = this.fs.get(dest);

      for (const src of sources) {
        const targetPath =
          destNode && destNode.type === 'directory'
            ? joinDevicePath(dest, baseNameDevicePath(src))
            : dest;

        const matchingKeys = Array.from(this.fs.keys()).filter(
          (k) => k === src || k.startsWith(`${src}/`),
        );
        for (const key of matchingKeys) {
          const node = this.fs.get(key);
          if (!node) continue;
          const suffix = key.slice(src.length);
          const nextPath = `${targetPath}${suffix}`;
          this.fs.set(nextPath, {
            ...node,
            content: node.content ? new Uint8Array(node.content) : undefined,
          });
          if (cmd === 'mv') {
            this.fs.delete(key);
          }
        }
      }
      return { stdout: '', stderr: '', exitCode: 0, protocol: 'shell-v2', commandPreview: preview };
    }

    return { stdout: '', stderr: '', exitCode: 0, protocol: 'shell-v2', commandPreview: preview };
  }

  async execWithStdin(
    argv: readonly string[],
    stdin: ReadableStream<Uint8Array>,
  ): Promise<ShellResult> {
    this.assertActive();
    const reader = stdin.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          total += value.byteLength;
        }
      }
    } finally {
      reader.releaseLock();
    }

    if (argv[0] === 'pm' && argv[1] === 'install-write') {
      const sessionId = argv[4] ?? '';
      const splitName = argv[5] ?? 'base.apk';
      const session = this.pendingSessions.get(sessionId);
      if (session) {
        const buf = new Uint8Array(total);
        let off = 0;
        for (const c of chunks) {
          buf.set(c, off);
          off += c.byteLength;
        }
        session.files.set(splitName, buf);
      }
      return {
        stdout: `Success: streamed ${total} bytes\n`,
        stderr: '',
        exitCode: 0,
        protocol: 'shell-v2',
        commandPreview: `adb shell ${buildShellCommand(argv)}`,
      };
    }

    return {
      stdout: '',
      stderr: '',
      exitCode: 0,
      protocol: 'shell-v2',
      commandPreview: `adb shell ${buildShellCommand(argv)}`,
    };
  }

  private ensureDirTree(dirPath: string): void {
    const normalized = normalizeDevicePath(dirPath);
    const parts = normalized.split('/').filter(Boolean);
    let current = '';
    const now = Math.floor(Date.now() / 1000);
    for (const part of parts) {
      current = `${current}/${part}`;
      if (!this.fs.has(current)) {
        this.fs.set(current, { type: 'directory', mtime: now, permission: 0o775 });
      }
    }
  }

  async listDir(path: string): Promise<FileEntry[]> {
    this.assertActive();
    const normalized = normalizeDevicePath(path);
    const dir = this.fs.get(normalized);
    if (!dir || dir.type !== 'directory') {
      throw new AdbAppError('NOT_FOUND', `Directory not found: ${normalized}`);
    }

    const prefix = normalized === '/' ? '/' : `${normalized}/`;
    const results: FileEntry[] = [];
    for (const [key, node] of this.fs.entries()) {
      if (key === normalized || !key.startsWith(prefix)) {
        continue;
      }
      const rest = key.slice(prefix.length);
      if (rest.includes('/')) {
        continue;
      }
      results.push({
        name: rest,
        path: key,
        type: node.type,
        size: node.content ? node.content.byteLength : 0,
        mtime: node.mtime,
        permission: node.permission,
      });
    }
    return results;
  }

  async stat(path: string): Promise<FileEntry | null> {
    this.assertActive();
    const normalized = normalizeDevicePath(path);
    const node = this.fs.get(normalized);
    if (!node && normalized.endsWith('.apk')) {
      return { name: baseNameDevicePath(normalized), path: normalized, type: 'file',
        size: new TextEncoder().encode(`MOCK_APK:${normalized}`).length, mtime: 0, permission: 0o644 };
    }
    if (!node) {
      return null;
    }
    return {
      name: baseNameDevicePath(normalized),
      path: normalized,
      type: node.type,
      size: node.content ? node.content.byteLength : 0,
      mtime: node.mtime,
      permission: node.permission,
    };
  }

  async readFileStream(path: string): Promise<ReadableStream<Uint8Array>> {
    this.assertActive();
    const normalized = normalizeDevicePath(path);
    const node = this.fs.get(normalized);
    if (!node || node.type !== 'file') {
      // Allow APK extraction test from mock apk paths
      if (normalized.endsWith('.apk')) {
        const bytes = new TextEncoder().encode(`MOCK_APK:${normalized}`);
        return new ReadableStream({
          start(controller) {
            controller.enqueue(bytes);
            controller.close();
          },
        });
      }
      throw new AdbAppError('NOT_FOUND', `File not found: ${normalized}`);
    }
    const content = node.content ?? new Uint8Array();
    return new ReadableStream<Uint8Array>({
      start(controller) {
        if (content.byteLength > 0) {
          controller.enqueue(new Uint8Array(content));
        }
        controller.close();
      },
    });
  }

  async writeFileStream(request: SyncWriteRequest): Promise<void> {
    this.assertActive();
    const normalized = normalizeDevicePath(request.filename);
    this.ensureDirTree(parentDevicePath(normalized));

    const reader = request.stream.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        if (request.signal?.aborted) {
          await reader.cancel();
          throw new AdbAppError('ABORTED', 'Upload cancelled.');
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          total += value.byteLength;
        }
      }
    } finally {
      reader.releaseLock();
    }

    const buf = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      buf.set(c, offset);
      offset += c.byteLength;
    }

    this.fs.set(normalized, {
      type: 'file',
      content: buf,
      mtime: request.mtime ?? Math.floor(Date.now() / 1000),
      permission: request.permission ?? 0o644,
    });
  }

  async disconnect(): Promise<void> {
    if (this.disconnected) {
      return;
    }
    this.disconnected = true;
    for (const listener of this.listeners) {
      listener();
    }
  }
}
