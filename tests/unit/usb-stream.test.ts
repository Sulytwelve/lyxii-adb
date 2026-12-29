// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { pipeNativeToTangoWritable, TangoAdbDeviceClient } from '../../src/adb/client';

it('limits complete shell-v2 stdin frames to 16 KiB and preserves bytes in order', async () => {
  const input = Uint8Array.from({ length: 1024 * 1024 + 937 }, (_, i) => i % 251);
  let written = 0;
  let max = 0;
  const sink = new WritableStream<Uint8Array>({
    write(chunk) {
      max = Math.max(max, chunk.length + 5);
      expect(Buffer.compare(chunk, input.subarray(written, written + chunk.length))).toBe(0);
      written += chunk.length;
    },
  });
  const source = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(input); c.close(); } });
  await pipeNativeToTangoWritable(source, sink, new AbortController().signal);
  expect(max).toBe(16384);
  expect(written).toBe(input.length);
  expect(sink.locked || source.locked).toBe(false);
});

it('a failed USB OUT releases the raw handle and invalidates the client before another command', async () => {
  const close = vi.fn(async () => {});
  const lost = vi.fn();
  const spawn = vi.fn(async () => {
    throw new DOMException("Failed to execute 'transferOut' on 'USBDevice': A transfer error has occurred.", 'NetworkError');
  });
  const client: TangoAdbDeviceClient = Object.assign(Object.create(TangoAdbDeviceClient.prototype), {
    disconnectedFlag: false, sessionAbort: new AbortController(), disconnectListeners: new Set([lost]),
    usbDevice: { raw: { opened: true, close } },
    adb: { subprocess: { shellProtocol: { isSupported: true, spawn } } },
  });
  await expect(client.exec(['pm', 'install-create'])).rejects.toMatchObject({ code: 'DISCONNECTED' });
  expect(client.isDisconnected).toBe(true);
  await expect(client.exec(['pm', 'list', 'packages'])).rejects.toMatchObject({ code: 'DISCONNECTED' });
  expect(spawn).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  expect(lost).toHaveBeenCalledOnce();
});
