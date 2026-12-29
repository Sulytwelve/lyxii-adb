import { describe, expect, it } from 'vitest';
import { MockDeviceClient } from '../../src/adb/mock-client';
import {
  copyOrMoveEntries,
  createFolder,
  deleteEntries,
  generateKeepBothName,
  listDirectory,
  renameEntry,
  uploadItemsToDevice,
} from '../../src/adb/services/files';
import { installApkFiles } from '../../src/adb/services/packages';
import { inspectShizuku, startShizukuService } from '../../src/adb/services/shizuku';

describe('File manager, Shizuku, and APK services', () => {
  it('generates collision-free keep-both names preserving extensions', () => {
    const existing = new Set(['photo.jpg', 'photo (2).jpg', 'Notes']);
    expect(generateKeepBothName(existing, 'photo.jpg', false)).toBe('photo (3).jpg');
    expect(generateKeepBothName(existing, 'Notes', true)).toBe('Notes (2)');
    expect(generateKeepBothName(existing, 'new.txt', false)).toBe('new.txt');
  });

  it('uploads nested folders with explicit conflict handling and never overwrites silently', async () => {
    const client = new MockDeviceClient();
    const conflictsSeen: string[] = [];

    const existingFile = new File(['updated-content'], 'sample-note.txt', { type: 'text/plain' });
    const nestedFile = new File(['hello-nested'], 'day1.txt', { type: 'text/plain' });

    const result = await uploadItemsToDevice(
      client,
      '/sdcard/Download',
      [
        { file: existingFile, relativePath: 'sample-note.txt' },
        { file: nestedFile, relativePath: 'Trip/day1.txt' },
      ],
      async (info) => {
        conflictsSeen.push(info.fileName);
        return { action: 'keep-both', applyToAll: false };
      },
      {
        signal: new AbortController().signal,
        onProgress: () => undefined,
      },
    );

    expect(conflictsSeen).toEqual(['sample-note.txt']);
    expect(result).toEqual({ uploaded: 2, skipped: 0 });

    const downloadEntries = await listDirectory(client, '/sdcard/Download');
    const names = downloadEntries.map((e) => e.name);
    expect(names).toContain('sample-note.txt');
    expect(names).toContain('sample-note (2).txt');
    expect(names).toContain('Trip');

    const tripEntries = await listDirectory(client, '/sdcard/Download/Trip');
    expect(tripEntries.map((e) => e.name)).toContain('day1.txt');
  });

  it('blocks deletion of protected roots and supports safe folder create/rename/move', async () => {
    const client = new MockDeviceClient();
    await expect(deleteEntries(client, [(await client.stat('/sdcard'))!])).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await expect(deleteEntries(client, [(await client.stat('/'))!])).rejects.toThrow();

    await createFolder(client, '/sdcard/Download', 'Work 2026');
    await renameEntry(client, '/sdcard/Download/Work 2026', 'Work Archive');
    await copyOrMoveEntries(client, 'move', ['/sdcard/Download/Work Archive'], '/sdcard/Documents');

    const docs = await listDirectory(client, '/sdcard/Documents');
    expect(docs.map((e) => e.name)).toContain('Work Archive');

    // Prevent moving directory into itself
    await expect(
      copyOrMoveEntries(client, 'move', ['/sdcard/Documents'], '/sdcard/Documents/Work Archive'),
    ).rejects.toThrow();
  });

  it('detects Shizuku, prefers libshizuku.so when present, and verifies running PID after start', async () => {
    const client = new MockDeviceClient();
    const before = await inspectShizuku(client);
    expect(before.installed).toBe(true);
    expect(before.recommendedMethod).toBe('libshizuku');
    expect(before.serviceRunning).toBe(false);

    const nativeCandidate = before.candidates.find((c) => c.kind === 'libshizuku' && c.available);
    expect(nativeCandidate).toBeDefined();

    const started = await startShizukuService(client, nativeCandidate!);
    expect(started.exitCode).toBe(0);
    expect(started.serviceRunningAfter).toBe(true);
    expect(started.servicePidAfter).toBe('24810');
  });

  it('streams single and split APK files via pm install-create/write/commit', async () => {
    const client = new MockDeviceClient();
    const baseApk = new File([new Uint8Array(1024)], 'base.apk');
    const splitApk = new File([new Uint8Array(512)], 'split_config.arm64_v8a.apk');

    const res = await installApkFiles(client, [baseApk, splitApk], { userId: 0 });
    expect(res.output).toContain('Success');

    // Non-APK file is rejected
    const badFile = new File(['not an apk'], 'readme.txt');
    await expect(installApkFiles(client, [badFile], { userId: 0 })).rejects.toThrow();
  });
});
