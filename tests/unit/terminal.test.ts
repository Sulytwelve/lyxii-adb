// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { TangoAdbDeviceClient } from '../../src/adb/client';
import { commands, inspectPaste, maxPaste, modifiedKey } from '../../src/features/terminal/commands';

describe('interactive input', () => {
  it('never submits a line from a preset or reviewed paste', () => {
    for (const item of commands) {
      expect(inspectPaste(item.text + '\n')).toEqual({ kind: 'input', value: item.text, stripped: false });
      expect(item.text).not.toMatch(/[\r\n]/);
    }
    expect(inspectPaste(' .\\adb.exe shell pwd\r\n')).toEqual({ kind: 'input', value: 'pwd', stripped: true });
    expect(inspectPaste('adb shell echo hello\rpwd\n\n')).toEqual({
      kind: 'multiple', lines: ['adb shell echo hello', 'pwd'],
    });
  });
  it('keeps host operations out of the device shell', () => {
    expect(inspectPaste('adb pull /sdcard')).toEqual({ kind: 'host', destination: 'files' });
    expect(inspectPaste('adb install foo.apk')).toEqual({ kind: 'host', destination: 'apps' });
    for (const s of ['adb', 'adb shell', 'adb shell -t top', 'adb -s dev shell pwd', 'adb constructor']) {
      expect(inspectPaste(s)).toEqual({ kind: 'host', destination: undefined });
    }
    expect(inspectPaste('adbd')).toMatchObject({ kind: 'input', value: 'adbd' });
  });
  it('rejects control sequences, direction changes and oversized pastes', () => {
    for (const text of ['\x1b[0m', 'x\x00', '\x7f', 'a\tb', '\x03', 'a\u202eb', '\u009b', 'a'.repeat(maxPaste + 1)]) {
      expect(inspectPaste(text).kind).toBe('invalid');
    }
  });
  it('maps touch modifiers to terminal bytes', () => {
    expect(modifiedKey('c', 'Ctrl')).toBe('\x03');
    expect(modifiedKey('D', 'Ctrl')).toBe('\x04');
    expect(modifiedKey('\x1b[D', 'Ctrl')).toBe('\x1b[1;5D');
    expect(modifiedKey('b', 'Alt')).toBe('\x1bb');
    expect(modifiedKey('好', '')).toBe('好');
  });
});

function fixture(v2 = true) {
  const kill = vi.fn();
  const write = vi.fn();
  const resize = vi.fn();
  const stream = {
    output: new ReadableStream<Uint8Array>({ start(controller) {
      controller.enqueue(Uint8Array.of(27, 91, 65));
      controller.close();
    } }),
    input: new WritableStream<Uint8Array>({ write }),
    kill,
  };
  const shellProtocol = { isSupported: v2, pty: vi.fn(async () => ({ ...stream, resize, exited: Promise.resolve(42) })) };
  const noneProtocol = { pty: vi.fn(async () => ({ ...stream, exited: Promise.resolve(undefined) })) };
  const sessionAbort = new AbortController();
  const client: TangoAdbDeviceClient = Object.assign(Object.create(TangoAdbDeviceClient.prototype), {
    sessionAbort, adb: { subprocess: { shellProtocol, noneProtocol } },
  });
  return { client, sessionAbort, shellProtocol, noneProtocol, write, resize, kill };
}

describe('Tango PTY adapter', () => {
  it('uses raw bytes for both directions and sends rows before columns', async () => {
    const f = fixture();
    const session = await f.client.openShell(new AbortController().signal);
    expect(f.shellProtocol.pty).toHaveBeenCalledWith({ terminalType: 'xterm-256color' });
    expect(session.protocol).toBe('shell-v2');
    await session.resize(30, 120);
    expect(f.resize).toHaveBeenCalledWith(30, 120);
    await session.write(Uint8Array.of(3));
    expect(f.write.mock.calls[0]?.[0]).toEqual(Uint8Array.of(3));
    expect(await session.read()).toEqual(Uint8Array.of(27, 91, 65));
    expect(await session.read()).toBeNull();
    expect(await session.exited).toBe(42);
    f.sessionAbort.abort();
    session.close();
    await expect(session.write(Uint8Array.of(3))).rejects.toThrow();
    expect(f.kill).toHaveBeenCalledOnce();
  });
  it('supports legacy PTY without resize or exit code', async () => {
    const f = fixture(false);
    const session = await f.client.openShell(new AbortController().signal);
    expect(f.noneProtocol.pty).toHaveBeenCalledOnce();
    expect(session.protocol).toBe('legacy');
    await session.resize(24, 80);
    expect(f.resize).not.toHaveBeenCalled();
    expect(await session.exited).toBeUndefined();
    session.close();
  });
  it('releases a late PTY exactly once if cancelled while opening', async () => {
    const f = fixture();
    const controller = new AbortController();
    const pending = f.client.openShell(controller.signal);
    controller.abort();
    await expect(pending).rejects.toThrow();
    expect(f.kill).toHaveBeenCalledOnce();
    await expect(f.client.openShell(controller.signal)).rejects.toThrow();
    expect(f.shellProtocol.pty).toHaveBeenCalledOnce();
  });
});
