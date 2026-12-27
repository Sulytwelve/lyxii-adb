import { describe, expect, it, vi } from 'vitest';
import { MockDeviceClient } from '../../src/adb/mock-client';
import { copyOrMoveEntries, downloadEntriesToDirectory, downloadSingleFile, uploadItemsToDevice } from '../../src/adb/services/files';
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
  it('rejects silent no-clobber skips and linked subtrees', async () => {
    const client = new MockDeviceClient();
    const [entry] = await client.listDir('/sdcard/Download');
    vi.spyOn(client, 'exec').mockResolvedValue({ stdout: '', stderr: '', exitCode: 0,
      commandPreview: '', protocol: 'shell-v2' });
    await expect(copyOrMoveEntries(client, 'move', [entry!.path], '/sdcard/Documents'))
      .rejects.toThrow('confirmed');
    const dir = await client.stat('/sdcard/Download');
    vi.spyOn(client, 'listDir').mockResolvedValue([{ ...entry!, type: 'symlink' }]);
    await expect(downloadEntriesToDirectory(client, [dir!], {} as FileSystemDirectoryHandle,
      { onProgress: vi.fn(), signal: new AbortController().signal })).rejects.toThrow('links');
  });

  it('stops a growing stream before excess bytes reach the local file', async () => {
    const client = new MockDeviceClient();
    const [entry] = await client.listDir('/sdcard/Download');
    const sink = { write: vi.fn(), close: vi.fn(), abort: vi.fn() };
    const handle = { createWritable: async () => sink } as unknown as FileSystemFileHandle;
    vi.spyOn(client, 'readFileStream').mockResolvedValue(new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(entry!.size + 1)); },
    }));
    await expect(downloadSingleFile(client, entry!, handle,
      { onProgress: vi.fn(), signal: new AbortController().signal })).rejects.toThrow('size');
    expect(sink.write).not.toHaveBeenCalled();
    expect(sink.abort).toHaveBeenCalledOnce();
  });
  it('streams beyond the fallback limit with bounded reads and backpressure', async () => {
    const client = new MockDeviceClient();
    const [entry] = await client.listDir('/sdcard/Download');
    const bytes = 1024 * 1024;
    const source = new Uint8Array(bytes);
    const large = { ...entry!, size: 160 * bytes };
    let produced = 0;
    let written = 0;
    vi.spyOn(client, 'stat').mockImplementation(async path => path === large.path ? large
      : { ...large, path, name: 'Download', type: 'directory' });
    vi.spyOn(client, 'readFileStream').mockResolvedValue(new ReadableStream({
      pull(controller) {
        if (produced === 160) return controller.close();
        expect(produced - written).toBeLessThanOrEqual(1);
        produced++;
        controller.enqueue(source);
      },
    }));
    const sink = {
      async write(chunk: Uint8Array) { expect(chunk.byteLength).toBe(bytes); written++; },
      close: vi.fn(), abort: vi.fn(),
    };
    const handle = { createWritable: async () => sink } as unknown as FileSystemFileHandle;
    const progress = { onProgress: vi.fn(), signal: new AbortController().signal };
    await expect(downloadSingleFile(client, large, null, progress)).rejects.toMatchObject({ code: 'STREAM_LIMIT_EXCEEDED' });
    await downloadSingleFile(client, large, handle, progress);
    expect(written).toBe(160);
    expect(sink.close).toHaveBeenCalledOnce();
  });
});
