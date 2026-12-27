import { describe, expect, it } from 'vitest';
import {
  StreamingZipReader,
  ZipArchiveError,
  validateZipEntryPath,
} from '../../src/adb/archive/zip-reader';
import { buildZipBytes, makeFile } from './helpers/apk-fixtures';

describe('StreamingZipReader security & ZIP64 correctness', () => {
  it('reads STORE and DEFLATE entries via streaming with CRC verification', async () => {
    const enc = new TextEncoder();
    const hello = enc.encode('Hello STORE world');
    const repeated = enc.encode('Lyxii ADB streaming deflate test! '.repeat(500));

    const zipBytes = buildZipBytes([
      { name: 'hello.txt', data: hello, method: 0 },
      { name: 'nested/big.txt', data: repeated, method: 8 },
    ]);

    const reader = await StreamingZipReader.open(makeFile(zipBytes, 'test.zip'));
    expect(reader.entries).toHaveLength(2);

    const e0 = reader.getEntry('hello.txt')!;
    const storedBlob = await reader.openStoredEntryBlob(e0);
    expect(storedBlob).not.toBeNull();
    expect(storedBlob!.size).toBe(hello.byteLength);
    expect(new TextDecoder().decode(await reader.readEntryBytes(e0))).toBe('Hello STORE world');

    const e1 = reader.getEntry('nested/big.txt')!;
    expect(await reader.openStoredEntryBlob(e1)).toBeNull();
    const decoded = await reader.readEntryBytes(e1);
    expect(new TextDecoder().decode(decoded)).toBe('Lyxii ADB streaming deflate test! '.repeat(500));
  });

  it('parses ZIP64 EOCD and ZIP64 Extra Field entries accurately', async () => {
    const data = new TextEncoder().encode('zip64-payload-verified');
    const zipBytes = buildZipBytes(
      [{ name: 'base.apk', data, method: 0, useZip64Extra: true }],
      { useZip64Eocd: true },
    );

    const reader = await StreamingZipReader.open(makeFile(zipBytes, 'bundle.apks'));
    const entry = reader.getEntry('base.apk')!;
    expect(entry.uncompressedSize).toBe(data.byteLength);
    const out = await reader.readEntryBytes(entry);
    expect(new TextDecoder().decode(out)).toBe('zip64-payload-verified');
  });

  it('rejects Zip-Slip traversal, absolute paths, backslashes, and symlinks', async () => {
    expect(validateZipEntryPath('../evil.apk').valid).toBe(false);
    expect(validateZipEntryPath('/etc/passwd').valid).toBe(false);
    expect(validateZipEntryPath('foo\\bar.apk').valid).toBe(false);
    expect(validateZipEntryPath('a/b/../c.apk').valid).toBe(false);
    expect(validateZipEntryPath('Android/obb/com.example.app/main.1.com.example.app.obb').valid).toBe(true);

    const slipZip = buildZipBytes([{ name: '../escape.apk', data: new Uint8Array([1, 2]) }]);
    await expect(StreamingZipReader.open(makeFile(slipZip, 'slip.apks'))).rejects.toMatchObject({
      zipCode: 'ZIP_SLIP',
    });

    const symlinkZip = buildZipBytes([
      {
        name: 'link.apk',
        data: new TextEncoder().encode('/etc/hosts'),
        versionMadeBy: 0x0314,
        externalAttr: 0o120777 << 16,
      },
    ]);
    await expect(StreamingZipReader.open(makeFile(symlinkZip, 'sym.apks'))).rejects.toMatchObject({
      zipCode: 'SYMLINK_ENTRY',
    });
  });

  it('defends against zip bombs whose deflate stream expands past declared uncompressed size', async () => {
    const realPayload = new Uint8Array(64 * 1024).fill(0x41);
    const bombZip = buildZipBytes([
      {
        name: 'bomb.apk',
        data: realPayload,
        method: 8,
        uncompressedSizeOverride: 16, // header lies!
      },
    ]);

    const reader = await StreamingZipReader.open(makeFile(bombZip, 'bomb.apks'));
    const entry = reader.getEntry('bomb.apk')!;
    await expect(reader.readEntryBytes(entry, 1024 * 1024)).rejects.toBeInstanceOf(ZipArchiveError);
    await expect(reader.readEntryBytes(entry, 1024 * 1024)).rejects.toMatchObject({
      zipCode: 'ZIP_BOMB',
    });
  });

  it('rejects encrypted entries, unsupported compression methods, non-ZIP data, and CRC corruption', async () => {
    const notZip = makeFile(new TextEncoder().encode('APKM_PROPRIETARY_ENCRYPTED_HEADER'), 'legacy.apkm');
    await expect(StreamingZipReader.open(notZip)).rejects.toMatchObject({ zipCode: 'NOT_A_ZIP' });

    const encZip = buildZipBytes([{ name: 'base.apk', data: new Uint8Array([1, 2, 3]), flags: 0x0001 }]);
    const encReader = await StreamingZipReader.open(makeFile(encZip, 'enc.apks'));
    await expect(encReader.readEntryBytes(encReader.getEntry('base.apk')!)).rejects.toMatchObject({
      zipCode: 'ENCRYPTED_ENTRY',
    });

    const badMethodZip = buildZipBytes([{ name: 'base.apk', data: new Uint8Array([1, 2, 3]), method: 9 }]);
    const badMethodReader = await StreamingZipReader.open(makeFile(badMethodZip, 'deflate64.apks'));
    await expect(badMethodReader.readEntryBytes(badMethodReader.getEntry('base.apk')!)).rejects.toMatchObject({
      zipCode: 'UNSUPPORTED_COMPRESSION',
    });

    const badCrcZip = buildZipBytes([
      { name: 'base.apk', data: new TextEncoder().encode('hello'), crcOverride: 0xdeadbeef },
    ]);
    const badCrcReader = await StreamingZipReader.open(makeFile(badCrcZip, 'crc.apks'));
    await expect(badCrcReader.readEntryBytes(badCrcReader.getEntry('base.apk')!)).rejects.toMatchObject({
      zipCode: 'CRC_MISMATCH',
    });
  });
});
