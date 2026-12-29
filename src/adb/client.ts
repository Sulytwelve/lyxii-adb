import {
  Adb,
  AdbDaemonTransport,
  AdbPublicKeyAuthenticator,
  AdbSignatureAuthenticator,
  LinuxFileType,
  type AdbAuthenticator,
  type AdbCredentialStore,
  type AdbSyncEntry,
} from '@yume-chan/adb';
import {
  AdbDaemonWebUsbDeviceManager,
  type AdbDaemonWebUsbDevice,
} from '@yume-chan/adb-daemon-webusb';
import { ReadableStream as TangoReadableStream } from '@yume-chan/stream-extra';
import { AdbAppError, normalizeAdbError } from './errors';
import { buildShellCommand, joinDevicePath, normalizeDevicePath, sanitizeUntrustedText, validateEntryName } from './shell-escape';
import type {
  DeviceClient,
  DeviceTransportInfo,
  FileEntry,
  FileEntryType,
  KeyPersistenceMode,
  ShellResult,
  ShellSession,
  SyncWriteRequest,
} from './types';

export interface WebUsbCapability {
  supported: boolean;
  secureContext: boolean;
  reason: 'ok' | 'insecure-context' | 'no-webusb';
}

export function checkWebUsbCapability(): WebUsbCapability {
  if (typeof window === 'undefined') {
    return { supported: false, secureContext: false, reason: 'no-webusb' };
  }
  if (!window.isSecureContext) {
    return { supported: false, secureContext: false, reason: 'insecure-context' };
  }
  if (!AdbDaemonWebUsbDeviceManager.BROWSER) {
    return { supported: false, secureContext: true, reason: 'no-webusb' };
  }
  return { supported: true, secureContext: true, reason: 'ok' };
}

function mapLinuxFileType(type: LinuxFileType): FileEntryType {
  switch (type) {
    case LinuxFileType.Directory:
      return 'directory';
    case LinuxFileType.File:
      return 'file';
    case LinuxFileType.Link:
      return 'symlink';
    default:
      return 'other';
  }
}

function mapSyncEntry(dirPath: string, entry: AdbSyncEntry): FileEntry {
  return {
    name: sanitizeUntrustedText(entry.name),
    path: joinDevicePath(dirPath, entry.name),
    type: mapLinuxFileType(entry.type),
    size: Number(entry.size),
    mtime: Number(entry.mtime),
    permission: entry.permission,
  };
}

function createSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `session-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/**
 * Bridges a native browser ReadableStream<Uint8Array> into Tango's stream-extra ReadableStream
 * with AbortSignal cancellation propagation.
 */
function toTangoReadableStream(
  source: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  onError: (error: unknown) => void,
): TangoReadableStream<Uint8Array> {
  const reader = source.getReader();
  const cancel = () => { void reader.cancel(signal.reason).catch(() => undefined); };
  signal.addEventListener('abort', cancel, { once: true });
  const release = () => {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  };
  return new TangoReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        signal.throwIfAborted();
        if (done) {
          release();
          controller.close();
        } else {
          controller.enqueue(value);
        }
      } catch (error) {
        onError(error);
        release();
        controller.error(error);
      }
    },
    async cancel(reason) {
      try { await reader.cancel(reason); } finally { release(); }
    },
  });
}

export class TangoAdbDeviceClient implements DeviceClient {
  readonly transportInfo: DeviceTransportInfo;
  private readonly adb: Adb;
  private readonly usbDevice: AdbDaemonWebUsbDevice;
  private readonly disconnectListeners = new Set<() => void>();
  private readonly sessionAbort = new AbortController();
  private disconnectedFlag = false;
  private usbDisconnectHandler: ((event: USBConnectionEvent) => void) | null = null;

  private constructor(
    adb: Adb,
    usbDevice: AdbDaemonWebUsbDevice,
    transportInfo: DeviceTransportInfo,
  ) {
    this.adb = adb;
    this.usbDevice = usbDevice;
    this.transportInfo = transportInfo;

    const disconnected = () => this.handleUnexpectedDisconnect();
    void this.adb.disconnected.then(disconnected, disconnected);

    if (typeof navigator !== 'undefined' && 'usb' in navigator) {
      this.usbDisconnectHandler = (event: USBConnectionEvent) => {
        if (event.device === this.usbDevice.raw) {
          this.handleUnexpectedDisconnect();
        }
      };
      navigator.usb.addEventListener('disconnect', this.usbDisconnectHandler);
    }
  }

  static async connectWithPicker(options: {
    credentialStore: AdbCredentialStore;
    keyMode: KeyPersistenceMode;
    onSelecting?: () => void;
    onConnecting?: () => void;
    onAuthorizing?: () => void;
    signal?: AbortSignal;
  }): Promise<TangoAdbDeviceClient> {
    const capability = checkWebUsbCapability();
    if (!capability.supported) {
      throw new AdbAppError(
        capability.reason === 'insecure-context' ? 'INSECURE_CONTEXT' : 'WEBUSB_UNSUPPORTED',
        capability.reason === 'insecure-context'
          ? 'WebUSB requires HTTPS or localhost.'
          : 'This browser does not support WebUSB.',
      );
    }

    const manager = AdbDaemonWebUsbDeviceManager.BROWSER!;
    options.onSelecting?.();

    let device: AdbDaemonWebUsbDevice | undefined;
    try {
      device = await manager.requestDevice();
    } catch (error) {
      throw normalizeAdbError(error);
    }

    options.signal?.throwIfAborted();
    if (!device) {
      throw new AdbAppError('USER_CANCELLED', 'No USB device selected.');
    }

    return TangoAdbDeviceClient.authenticateDevice(device, options);
  }

  private static async authenticateDevice(
    device: AdbDaemonWebUsbDevice,
    options: {
      credentialStore: AdbCredentialStore;
      keyMode: KeyPersistenceMode;
      onConnecting?: () => void;
      onAuthorizing?: () => void;
      signal?: AbortSignal;
    },
  ): Promise<TangoAdbDeviceClient> {
    options.onConnecting?.();

    let connection;
    const closeUsb = () => { void device.raw.close().catch(() => undefined); };
    try {
      connection = await device.connect();
      options.signal?.throwIfAborted();
    } catch (error) {
      if (device.raw.opened) await device.raw.close().catch(() => undefined);
      throw normalizeAdbError(error);
    }

    // A failed bulk transfer can leave a device present but unresponsive.
    // Bound the handshake, allowing extra time for the phone's trust prompt.
    let expired = false;
    const expire = () => { expired = true; closeUsb(); };
    let timer = setTimeout(expire, 15000);
    const notifyingPublicKeyAuth: AdbAuthenticator = async function* (
      store,
      getNextRequest,
    ) {
      for await (const packet of AdbPublicKeyAuthenticator(store, getNextRequest)) {
        clearTimeout(timer);
        timer = setTimeout(expire, 90000);
        options.onAuthorizing?.();
        yield packet;
      }
    };

    // Tango owns both stream locks during authentication. Closing the USB
    // handle interrupts a pending bulk read even if the phone never answers.
    options.signal?.addEventListener('abort', closeUsb, { once: true });
    try {
      const transport = await AdbDaemonTransport.authenticate({
        serial: device.serial,
        connection,
        credentialStore: options.credentialStore,
        authenticators: [AdbSignatureAuthenticator, notifyingPublicKeyAuth],
      });

      if (expired) throw new AdbAppError('DISCONNECTED', 'USB handshake timed out.');
      const adb = new Adb(transport);
      if (options.signal?.aborted) {
        await adb.close().catch(() => undefined);
        options.signal.throwIfAborted();
      }
      const raw = device.raw;
      const transportInfo: DeviceTransportInfo = {
        sessionId: createSessionId(),
        serial: sanitizeUntrustedText(device.serial),
        usbProductName: raw.productName ? sanitizeUntrustedText(raw.productName) : null,
        usbManufacturerName: raw.manufacturerName
          ? sanitizeUntrustedText(raw.manufacturerName)
          : null,
        vendorId: typeof raw.vendorId === 'number' ? raw.vendorId : null,
        productId: typeof raw.productId === 'number' ? raw.productId : null,
        protocolVersion: transport.protocolVersion,
        maxPayloadSize: transport.maxPayloadSize,
        features: [...adb.deviceFeatures],
        keyMode: options.keyMode,
        connectedAt: Date.now(),
      };

      return new TangoAdbDeviceClient(adb, device, transportInfo);
    } catch (error) {
      try {
        await connection.writable.close();
      } catch {
        // Ignore cleanup errors
      }
      try {
        await connection.readable.cancel();
      } catch {
        // Ignore cleanup errors
      }
      if (device.raw.opened) await device.raw.close().catch(() => {});
      if (expired) throw new AdbAppError('DISCONNECTED', 'USB handshake timed out.');
      throw normalizeAdbError(error);
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', closeUsb);
    }
  }

  get isDisconnected(): boolean {
    return this.disconnectedFlag;
  }

  private assertActive(): void {
    if (this.disconnectedFlag) {
      throw new AdbAppError('DISCONNECTED', 'Device is disconnected.');
    }
  }

  private transportError(error: unknown) {
    const normalized = normalizeAdbError(error);
    // A closed logical ADB socket is not necessarily a lost USB transport.
    if (normalized.code === 'DISCONNECTED' && (
      !this.usbDevice.raw.opened || /transferIn|transferOut|USBDevice|transfer error/i.test(normalized.detail ?? '')
    )) this.handleUnexpectedDisconnect();
    return normalized;
  }

  private handleUnexpectedDisconnect(): void {
    if (this.disconnectedFlag) {
      return;
    }
    this.disconnectedFlag = true;
    this.detachUsbListener();
    // A failed OUT endpoint may leave Tango's IN reader waiting indefinitely.
    // Close the raw handle even if no physical USB disconnect event arrived.
    if (this.usbDevice.raw.opened) void this.usbDevice.raw.close().catch(() => {});
    this.sessionAbort.abort(new AdbAppError('DISCONNECTED', 'USB device disconnected.'));
    for (const listener of this.disconnectListeners) {
      listener();
    }
  }

  private detachUsbListener(): void {
    if (this.usbDisconnectHandler && typeof navigator !== 'undefined' && 'usb' in navigator) {
      navigator.usb.removeEventListener('disconnect', this.usbDisconnectHandler);
      this.usbDisconnectHandler = null;
    }
  }

  onDisconnect(listener: () => void): () => void {
    this.disconnectListeners.add(listener);
    return () => this.disconnectListeners.delete(listener);
  }

  async getProp(key: string): Promise<string> {
    this.assertActive();
    try {
      const value = await this.adb.getProp(key);
      return sanitizeUntrustedText(value.trim());
    } catch (error) {
      throw this.transportError(error);
    }
  }

  async openShell(signal: AbortSignal): Promise<ShellSession> {
    this.assertActive();
    const lifetime = AbortSignal.any([signal, this.sessionAbort.signal]);
    lifetime.throwIfAborted();
    const { shellProtocol, noneProtocol } = this.adb.subprocess;
    const process = shellProtocol?.isSupported
      ? await shellProtocol.pty({ terminalType: 'xterm-256color' })
      : await noneProtocol.pty();
    // A pending USB open can resolve after navigation, cancellation or disconnect.
    const reader = process.output.getReader();
    const writer = process.input.getWriter();
    const exited = process.exited;
    void exited.catch(() => {}); // May reject before the consumer finishes draining output.
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      lifetime.removeEventListener('abort', close);
      void Promise.resolve().then(() => process.kill()).catch(() => {});
      void reader.cancel().catch(() => {});
      writer.releaseLock();
    };
    if (lifetime.aborted) {
      close();
      lifetime.throwIfAborted();
    }
    lifetime.addEventListener('abort', close, { once: true });
    return {
      protocol: 'resize' in process ? 'shell-v2' : 'legacy',
      exited,
      close,
      async read() {
        const next = await reader.read();
        return next.done ? null : next.value;
      },
      async write(data) {
        lifetime.throwIfAborted();
        await writer.write(data);
      },
      async resize(rows, cols) {
        lifetime.throwIfAborted();
        if ('resize' in process) await process.resize(rows, cols);
      },
    };
  }

  async exec(
    argv: readonly string[],
    options?: { signal?: AbortSignal },
  ): Promise<ShellResult> {
    this.assertActive();
    const commandString = buildShellCommand(argv);
    const mergedSignal = options?.signal
      ? AbortSignal.any([this.sessionAbort.signal, options.signal])
      : this.sessionAbort.signal;

    if (mergedSignal.aborted) {
      throw new AdbAppError('ABORTED', 'Command cancelled.');
    }

    try {
      const shellProto = this.adb.subprocess.shellProtocol;
      if (shellProto && shellProto.isSupported) {
        const proc = await shellProto.spawn(commandString);
        const onAbort = () => {
          void Promise.resolve(proc.kill()).catch(() => undefined);
        };
        mergedSignal.addEventListener('abort', onAbort, { once: true });
        try {
          mergedSignal.throwIfAborted();
          const [stdoutBytes, stderrBytes, exitCode] = await Promise.all([
            collectTangoStream(proc.stdout),
            collectTangoStream(proc.stderr),
            proc.exited,
          ]);
          mergedSignal.throwIfAborted();
          const decoder = new TextDecoder('utf-8', { fatal: false });
          return {
            stdout: decoder.decode(stdoutBytes),
            stderr: sanitizeUntrustedText(decoder.decode(stderrBytes)),
            exitCode,
            protocol: 'shell-v2',
            commandPreview: `adb shell ${commandString}`,
          };
        } catch (error) {
          onAbort();
          throw error;
        } finally {
          mergedSignal.removeEventListener('abort', onAbort);
        }
      }

      const proc = await this.adb.subprocess.noneProtocol.spawn(commandString);
      const onAbort = () => {
        void Promise.resolve(proc.kill()).catch(() => undefined);
      };
      mergedSignal.addEventListener('abort', onAbort, { once: true });
      try {
        mergedSignal.throwIfAborted();
        const [outputBytes] = await Promise.all([
          collectTangoStream(proc.output),
          proc.exited,
        ]);
        mergedSignal.throwIfAborted();
        const decoder = new TextDecoder('utf-8', { fatal: false });
        return {
          stdout: decoder.decode(outputBytes),
          stderr: '',
          exitCode: null,
          protocol: 'legacy',
          commandPreview: `adb shell ${commandString}`,
        };
      } catch (error) {
        onAbort();
        throw error;
      } finally {
        mergedSignal.removeEventListener('abort', onAbort);
      }
    } catch (error) {
      if (mergedSignal.aborted) {
        throw this.disconnectedFlag
          ? new AdbAppError('DISCONNECTED', 'Device disconnected during command execution.')
          : new AdbAppError('ABORTED', 'Command cancelled.');
      }
      throw this.transportError(error);
    }
  }

  async execWithStdin(
    argv: readonly string[],
    stdin: ReadableStream<Uint8Array>,
    options?: { signal?: AbortSignal },
  ): Promise<ShellResult> {
    this.assertActive();
    const commandString = buildShellCommand(argv);
    const mergedSignal = options?.signal
      ? AbortSignal.any([this.sessionAbort.signal, options.signal])
      : this.sessionAbort.signal;

    mergedSignal.throwIfAborted();
    try {
      const shellProto = this.adb.subprocess.shellProtocol;
      if (shellProto && shellProto.isSupported) {
        const proc = await shellProto.spawn(commandString);
        const onAbort = () => {
          void Promise.resolve(proc.kill()).catch(() => undefined);
        };
        mergedSignal.addEventListener('abort', onAbort, { once: true });
        try {
          mergedSignal.throwIfAborted();
          const writePromise = pipeNativeToTangoWritable(stdin, proc.stdin, mergedSignal);
          const [stdoutBytes, stderrBytes, exitCode] = await Promise.all([
            collectTangoStream(proc.stdout),
            collectTangoStream(proc.stderr),
            proc.exited,
            writePromise,
          ]);
          mergedSignal.throwIfAborted();
          const decoder = new TextDecoder('utf-8', { fatal: false });
          return {
            stdout: decoder.decode(stdoutBytes),
            stderr: sanitizeUntrustedText(decoder.decode(stderrBytes)),
            exitCode,
            protocol: 'shell-v2',
            commandPreview: `adb shell ${commandString}`,
          };
        } catch (error) {
          onAbort();
          throw error;
        } finally {
          mergedSignal.removeEventListener('abort', onAbort);
        }
      }

      const proc = await this.adb.subprocess.noneProtocol.spawn(commandString);
      const onAbort = () => {
        void Promise.resolve(proc.kill()).catch(() => undefined);
      };
      mergedSignal.addEventListener('abort', onAbort, { once: true });
      try {
        mergedSignal.throwIfAborted();
        const writePromise = pipeNativeToTangoWritable(stdin, proc.stdin, mergedSignal);
        const [outputBytes] = await Promise.all([
          collectTangoStream(proc.output),
          proc.exited,
          writePromise,
        ]);
        mergedSignal.throwIfAborted();
        const decoder = new TextDecoder('utf-8', { fatal: false });
        return {
          stdout: decoder.decode(outputBytes),
          stderr: '',
          exitCode: null,
          protocol: 'legacy',
          commandPreview: `adb shell ${commandString}`,
        };
      } catch (error) {
        onAbort();
        throw error;
      } finally {
        mergedSignal.removeEventListener('abort', onAbort);
      }
    } catch (error) {
      if (mergedSignal.aborted) {
        throw this.disconnectedFlag
          ? new AdbAppError('DISCONNECTED', 'Device disconnected during stream write.')
          : new AdbAppError('ABORTED', 'Operation cancelled.');
      }
      throw this.transportError(error);
    }
  }

  async listDir(path: string): Promise<FileEntry[]> {
    this.assertActive();
    const normalized = normalizeDevicePath(path);
    const sync = await this.adb.sync();
    try {
      const entries = await sync.readdir(normalized);
      const results: FileEntry[] = [];
      for (const entry of entries) {
        if (entry.name === '.' || entry.name === '..') continue;
        if (!validateEntryName(entry.name).valid) {
          throw new AdbAppError('INVALID_PATH', 'Directory contains an ambiguous or unsupported filename.');
        }
        results.push(mapSyncEntry(normalized, entry));
      }
      return results;
    } catch (error) {
      throw normalizeAdbError(error);
    } finally {
      await sync.dispose();
    }
  }

  async stat(path: string): Promise<FileEntry | null> {
    this.assertActive();
    const normalized = normalizeDevicePath(path);
    const sync = await this.adb.sync();
    try {
      const info = await sync.lstat(normalized);
      const name = normalized === '/' ? '/' : normalized.slice(normalized.lastIndexOf('/') + 1);
      return {
        name: sanitizeUntrustedText(name),
        path: normalized,
        type: mapLinuxFileType(info.type),
        size: Number(info.size),
        mtime: Number(info.mtime),
        permission: info.permission,
      };
    } catch (error) {
      const normalizedErr = normalizeAdbError(error);
      if (normalizedErr.code === 'NOT_FOUND') {
        return null;
      }
      throw normalizedErr;
    } finally {
      await sync.dispose();
    }
  }

  async readFileStream(
    path: string,
    options?: { signal?: AbortSignal },
  ): Promise<ReadableStream<Uint8Array>> {
    this.assertActive();
    const normalized = normalizeDevicePath(path);
    const sync = await this.adb.sync();
    const mergedSignal = options?.signal
      ? AbortSignal.any([this.sessionAbort.signal, options.signal])
      : this.sessionAbort.signal;

    let disposed = false;
    const disposeOnce = async () => {
      if (disposed) {
        return;
      }
      disposed = true;
      try {
        await sync.dispose();
      } catch {
        // Ignore cleanup errors
      }
    };

    try {
      mergedSignal.throwIfAborted();
      const tangoStream = sync.read(normalized);
      const reader = tangoStream.getReader();

      const onAbort = () => {
        void reader.cancel().catch(() => undefined);
        void disposeOnce();
      };
      mergedSignal.addEventListener('abort', onAbort, { once: true });

      return new ReadableStream<Uint8Array>({
        async pull(controller) {
          if (mergedSignal.aborted) {
            mergedSignal.removeEventListener('abort', onAbort);
            await reader.cancel();
            await disposeOnce();
            controller.error(new AdbAppError('ABORTED', 'Download cancelled.'));
            return;
          }
          try {
            const { done, value } = await reader.read();
            mergedSignal.throwIfAborted();
            if (done) {
              mergedSignal.removeEventListener('abort', onAbort);
              await disposeOnce();
              controller.close();
            } else if (value) {
              controller.enqueue(value);
            }
          } catch (error) {
            mergedSignal.removeEventListener('abort', onAbort);
            await disposeOnce();
            controller.error(normalizeAdbError(error));
          }
        },
        async cancel() {
          mergedSignal.removeEventListener('abort', onAbort);
          try {
            await reader.cancel();
          } finally {
            await disposeOnce();
          }
        },
      });
    } catch (error) {
      await disposeOnce();
      throw this.transportError(error);
    }
  }

  async writeFileStream(request: SyncWriteRequest): Promise<void> {
    this.assertActive();
    const normalized = normalizeDevicePath(request.filename);
    const sync = await this.adb.sync();
    const mergedSignal = request.signal
      ? AbortSignal.any([this.sessionAbort.signal, request.signal])
      : this.sessionAbort.signal;

    // Tango waits for an OK packet even when the local source fails.
    // Tear down the sync socket on abort/read failure to unblock that wait.
    let sourceError: unknown;
    let closing: Promise<void> | undefined;
    const dispose = () => closing ??= Promise.resolve(sync.dispose()).catch(() => undefined);
    const interrupt = () => { void dispose(); };
    mergedSignal.addEventListener('abort', interrupt, { once: true });
    try {
      mergedSignal.throwIfAborted();
      const tangoStream = toTangoReadableStream(request.stream, mergedSignal, (error) => {
        sourceError = error;
        interrupt();
      });
      await sync.write({
        filename: normalized,
        file: tangoStream,
        permission: request.permission ?? 0o644,
        mtime: request.mtime,
      });
      mergedSignal.throwIfAborted();
      if (sourceError) throw sourceError;
    } catch (error) {
      if (mergedSignal.aborted) {
        throw this.disconnectedFlag
          ? new AdbAppError('DISCONNECTED', 'Device disconnected during upload.')
          : new AdbAppError('ABORTED', 'Upload cancelled.');
      }
      throw sourceError ? normalizeAdbError(sourceError) : this.transportError(error);
    } finally {
      mergedSignal.removeEventListener('abort', interrupt);
      await dispose();
    }
  }

  async disconnect(): Promise<void> {
    if (this.disconnectedFlag) {
      return;
    }
    this.disconnectedFlag = true;
    this.detachUsbListener();
    this.sessionAbort.abort(new AdbAppError('DISCONNECTED', 'Disconnected by user.'));
    try {
      await this.adb.close();
    } catch {
      // Ignore close failures on already detached transport
    }
    for (const listener of this.disconnectListeners) {
      listener();
    }
  }
}

async function collectTangoStream(
  stream: TangoReadableStream<Uint8Array>,
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value && value.byteLength > 0) {
        total += value.byteLength;
        if (total > 8 * 1024 * 1024) {
          void reader.cancel().catch(() => undefined);
          throw new AdbAppError('STREAM_LIMIT_EXCEEDED', 'Shell output exceeded 8 MiB.');
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

export async function pipeNativeToTangoWritable(
  source: ReadableStream<Uint8Array>,
  target: { getWriter(): { write(chunk: Uint8Array): Promise<void>; close(): Promise<void>; abort(reason?: unknown): Promise<void>; releaseLock(): void } },
  signal: AbortSignal,
): Promise<void> {
  const reader = source.getReader();
  const writer = target.getWriter();
  try {
    while (true) {
      if (signal.aborted) {
        await writer.abort(signal.reason);
        throw new AdbAppError('ABORTED', 'Stream transfer cancelled.');
      }
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value && value.byteLength > 0) {
        // File.stream() may yield megabytes. Keep the shell-v2 header plus
        // stdin within a 16 KiB USB write, with backpressure on every frame.
        const limit = 16 * 1024 - 5;
        for (let offset = 0; offset < value.byteLength; offset += limit) {
          signal.throwIfAborted();
          await writer.write(value.subarray(offset, offset + limit));
        }
      }
    }
    await writer.close();
  } catch (error) {
    try {
      await reader.cancel();
    } catch {
      // ignore
    }
    throw error;
  } finally {
    reader.releaseLock();
    writer.releaseLock();
  }
}
