import { describe, expect, it, vi } from 'vitest';
import { MockDeviceClient } from '../../src/adb/mock-client';
import { downloadEntriesToDirectory, downloadSingleFile, uploadItemsToDevice } from '../../src/adb/services/files';
import { isProtectedStorageRoot, normalizeDevicePath, validateEntryName } from '../../src/adb/shell-escape';

const upload = (client: MockDeviceClient, signal: AbortSignal, relativePath = 'sample-note.txt') =>
  uploadItemsToDevice(client, '/sdcard/Download', [{ file: new File(['new'], 'a'), relativePath }],
    async () => ({ action: 'overwrite', applyToAll: false }), { signal, onProgress: vi.fn() });

describe('Transfer boundaries', () => {
  it('preserves significant spaces and rejects ambiguous names before any write', async () => {
    expect(normalizeDevicePath('/sdcard/file ')).toBe('/sdcard/file ');
    expect(validateEntryName('abc\u202Etxt').valid).toBe(false);
    expect(validateEntryName('图'.repeat(86)).valid).toBe(false);
    expect(validateEntryName('📷.jpg').valid).toBe(true);
    expect(isProtectedStorageRoot('/storage/emulated/10')).toBe(true);
    const client = new MockDeviceClient();
    const exec = vi.spyOn(client, 'exec');
    await expect(upload(client, new AbortController().signal, '../a')).rejects.toThrow();
    expect(exec).not.toHaveBeenCalled();
  });

  it('fails closed on directory read errors and linked ancestors', async () => {
    const client = new MockDeviceClient();
    const writer = vi.spyOn(client, 'writeFileStream');
    vi.spyOn(client, 'listDir').mockRejectedValue(new Error('inaccessible'));
    await expect(upload(client, new AbortController().signal)).rejects.toThrow('inaccessible');
    vi.spyOn(client, 'stat').mockResolvedValue({ name: 'Download', path: '/sdcard/Download',
      type: 'symlink', permission: 0, size: 0, mtime: 0 });
    await expect(upload(client, new AbortController().signal)).rejects.toThrow('linked');
    expect(writer).not.toHaveBeenCalled();
  });

  it('keeps original contents when cancelled after staging an overwrite', async () => {
    const client = new MockDeviceClient();
    const controller = new AbortController();
    const write = client.writeFileStream.bind(client);
    vi.spyOn(client, 'writeFileStream').mockImplementation(async request => {
      await write(request);
      controller.abort();
    });
    const before = await client.listDir('/sdcard/Download');
    await expect(upload(client, controller.signal)).rejects.toThrow();
    expect(await client.listDir('/sdcard/Download')).toEqual(before);
  });

  it('aborts the local destination on opening errors and short reads', async () => {
    const client = new MockDeviceClient();
    const [entry] = await client.listDir('/sdcard/Download');
    const sink = { close: vi.fn(), abort: vi.fn() };
    const handle = { createWritable: async () => sink } as unknown as FileSystemFileHandle;
    vi.spyOn(client, 'readFileStream').mockRejectedValueOnce(new Error('unplugged'))
      .mockResolvedValueOnce(new ReadableStream({ start(controller) { controller.close(); } }));
    const run = () => downloadSingleFile(client, entry!, handle, { signal: new AbortController().signal, onProgress: vi.fn() });
    await expect(run()).rejects.toThrow('unplugged');
    await expect(run()).rejects.toThrow('size');
    expect(sink.abort).toHaveBeenCalledTimes(2);
    expect(sink.close).not.toHaveBeenCalled();
  });

  it('never overwrites a local file without consent', async () => {
    const client = new MockDeviceClient();
    const entries = await client.listDir('/sdcard/Download');
    const createWritable = vi.fn();
    const directory = { name: 'local', getFileHandle: async () => ({ createWritable }) } as unknown as FileSystemDirectoryHandle;
    const progress = { signal: new AbortController().signal, onProgress: vi.fn() };
    await expect(downloadEntriesToDirectory(client, entries, directory, progress)).rejects.toMatchObject({code: 'ALREADY_EXISTS'});
    const result = await downloadEntriesToDirectory(client, entries, directory, progress,
      async () => ({ action: 'skip', applyToAll: false }));
    expect(result).toEqual({ downloadedFiles: 0, skipped: 1 });
    expect(createWritable).not.toHaveBeenCalled();
  });
});
