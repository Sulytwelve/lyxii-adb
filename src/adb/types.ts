export type Locale = 'zh-CN' | 'en';

export type ThemePreference = 'system' | 'light' | 'dark';

export type AppSection = 'overview' | 'files' | 'telemetry' | 'shizuku' | 'apps' | 'details' | 'terminal';

export type KeyPersistenceMode = 'session' | 'persistent';

export interface AdbKeyStatus {
  mode: KeyPersistenceMode;
  storageError?: boolean;
  hasActiveKey: boolean;
  hasPersistedKey: boolean;
  fingerprint: string | null;
}

export type ConnectionPhase =
  | 'unsupported'
  | 'disconnected'
  | 'selecting'
  | 'connecting'
  | 'authorizing'
  | 'connected'
  | 'error';

export type AdbErrorCode =
  | 'WEBUSB_UNSUPPORTED'
  | 'INSECURE_CONTEXT'
  | 'USER_CANCELLED'
  | 'DEVICE_BUSY'
  | 'AUTH_FAILED'
  | 'DISCONNECTED'
  | 'SESSION_STALE'
  | 'ABORTED'
  | 'PERMISSION_DENIED'
  | 'NOT_FOUND'
  | 'ALREADY_EXISTS'
  | 'NO_SPACE'
  | 'READ_ONLY_FS'
  | 'INVALID_PATH'
  | 'INVALID_ARGUMENT'
  | 'STREAM_LIMIT_EXCEEDED'
  | 'INSTALL_COMMIT_UNKNOWN'
  | 'COMMAND_FAILED'
  | 'UNKNOWN';

export interface DeviceTransportInfo {
  sessionId: string;
  serial: string;
  usbProductName: string | null;
  usbManufacturerName: string | null;
  vendorId: number | null;
  productId: number | null;
  protocolVersion: number;
  maxPayloadSize: number;
  features: readonly string[];
  keyMode: KeyPersistenceMode;
  connectedAt: number;
  isMock?: boolean;
}

export interface MemoryStats {
  totalBytes: number;
  availableBytes: number | null;
}

export interface StorageStats {
  mountPoint: string;
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
}

export type BatteryStatusKind =
  | 'charging'
  | 'discharging'
  | 'not_charging'
  | 'full'
  | 'unknown';

export type BatteryPluggedKind = 'ac' | 'usb' | 'wireless' | 'none' | 'unknown';

export interface BatteryStats {
  level: number | null;
  scale: number | null;
  percent: number | null;
  temperatureC: number | null;
  voltageMv: number | null;
  status: BatteryStatusKind;
  plugged: BatteryPluggedKind;
  health: string | null;
}

export interface AndroidUser {
  id: number;
  name: string;
  running: boolean;
}

export interface DeviceOverview {
  manufacturer: string | null;
  brand: string | null;
  model: string | null;
  deviceCodename: string | null;
  androidVersion: string | null;
  apiLevel: number | null;
  buildDisplayId: string | null;
  securityPatch: string | null;
  primaryAbi: string | null;
  supportedAbis: string[];
  memory: MemoryStats | null;
  storage: StorageStats | null;
  battery: BatteryStats | null;
  currentUserId: number | null;
  users: AndroidUser[];
  queriedAt: number;
}

export interface ShellResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  protocol: 'shell-v2' | 'legacy';
  commandPreview: string;
}

export type FileEntryType = 'directory' | 'file' | 'symlink' | 'other';

export interface FileEntry {
  name: string;
  path: string;
  type: FileEntryType;
  size: number;
  mtime: number;
  permission: number;
}

export type ConflictAction = 'overwrite' | 'skip' | 'keep-both';

export type TransferDirection = 'upload' | 'download';

export type TransferStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface TransferTask {
  skipped?: number;
  id: string;
  sessionId: string;
  direction: TransferDirection;
  label: string;
  destination: string;
  status: TransferStatus;
  totalFiles: number;
  completedFiles: number;
  currentFileName: string;
  totalBytes: number;
  transferredBytes: number;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  errorMessage: string | null;
  startedAt: number;
  finishedAt: number | null;
  canRetry: boolean;
}

export type PackageInstallState =
  | 'installed'
  | 'disabled'
  | 'uninstalled_for_user'
  | 'not_installed';

export interface PackageMetadata {
  packageName: string;
  isSystem: boolean;
  state: PackageInstallState;
  versionName: string | null;
  versionCode: string | null;
  apkPaths: string[];
  codePath: string | null;
  nativeLibraryDir: string | null;
  primaryCpuAbi: string | null;
}

export type StarterId = 'shizuku' | 'next' | 'monetsu' | 'stellar' | 'shevery';
export type ShizukuMethodKind = 'native' | 'start-sh';

export interface ShizukuStartCandidate {
  project: StarterId;
  kind: ShizukuMethodKind;
  command: readonly string[];
  commandPreview: string;
  available: boolean;
}

export interface ShizukuInspection {
  installed: boolean;
  packageName: string;
  versionName: string | null;
  versionCode: string | null;
  apkPath: string | null;
  nativeLibPath: string | null;
  startScriptPath: string | null;
  candidates: ShizukuStartCandidate[];
  recommendedMethod: ShizukuMethodKind | null;
  serviceRunning: boolean | null;
  servicePid: string | null;
}

export interface ShizukuStartResult {
  verifiedSuccess: boolean;
  method: ShizukuMethodKind;
  commandPreview: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  serviceRunningAfter: boolean | null;
  servicePidAfter: string | null;
}

export interface SyncWriteRequest {
  filename: string;
  stream: ReadableStream<Uint8Array>;
  permission?: number;
  mtime?: number;
  signal?: AbortSignal;
}

export interface ShellSession {
  readonly protocol: 'shell-v2' | 'legacy';
  readonly exited: Promise<number | undefined>;
  read(): Promise<Uint8Array | null>;
  write(data: Uint8Array): Promise<void>;
  resize(rows: number, cols: number): Promise<void>;
  close(): void;
}

export interface DeviceClient {
  openShell(signal: AbortSignal): Promise<ShellSession>;
  readonly transportInfo: DeviceTransportInfo;
  readonly isDisconnected: boolean;
  onDisconnect(listener: () => void): () => void;
  getProp(key: string): Promise<string>;
  exec(
    argv: readonly string[],
    options?: { signal?: AbortSignal },
  ): Promise<ShellResult>;
  execWithStdin(
    argv: readonly string[],
    stdin: ReadableStream<Uint8Array>,
    options?: { signal?: AbortSignal },
  ): Promise<ShellResult>;
  listDir(path: string): Promise<FileEntry[]>;
  stat(path: string): Promise<FileEntry | null>;
  readFileStream(
    path: string,
    options?: { signal?: AbortSignal },
  ): Promise<ReadableStream<Uint8Array>>;
  writeFileStream(request: SyncWriteRequest): Promise<void>;
  disconnect(): Promise<void>;
}
