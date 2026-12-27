import { AdbAppError } from '../errors';
import { blobToReadableStream } from '../services/files';

const SIG_EOCD = 0x06054b50;
const SIG_ZIP64_LOCATOR = 0x07064b50;
const SIG_ZIP64_EOCD = 0x06064b50;
const SIG_CENTRAL_DIR = 0x02014b50;
const SIG_LOCAL_HEADER = 0x04034b50;

export const ZIP_METHOD_STORE = 0;
export const ZIP_METHOD_DEFLATE = 8;

const MAX_EOCD_SEARCH = 65557; // 22-byte EOCD + max 65535-byte comment
const MAX_CENTRAL_DIR_BYTES = 32 * 1024 * 1024; // 32 MiB cap for central directory metadata
const DEFAULT_MAX_ENTRIES = 65536;
const DEFAULT_MAX_ENTRY_BYTES = 4 * 1024 * 1024 * 1024; // 4 GiB per entry

export type ZipArchiveErrorCode =
  | 'NOT_A_ZIP'
  | 'CORRUPT_ARCHIVE'
  | 'ENCRYPTED_ENTRY'
  | 'UNSUPPORTED_COMPRESSION'
  | 'ZIP_SLIP'
  | 'ZIP_BOMB'
  | 'SYMLINK_ENTRY'
  | 'SIZE_MISMATCH'
  | 'CRC_MISMATCH';

export class ZipArchiveError extends AdbAppError {
  readonly zipCode: ZipArchiveErrorCode;

  constructor(zipCode: ZipArchiveErrorCode, message: string, detail?: string) {
    super('INVALID_ARGUMENT', message, detail ? { detail } : undefined);
    this.name = 'ZipArchiveError';
    this.zipCode = zipCode;
  }
}

export interface ZipEntryInfo {
  name: string;
  compressionMethod: number;
  flags: number;
  encrypted: boolean;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
  isDirectory: boolean;
  isSymlink: boolean;
}

export interface OpenZipOptions {
  maxEntries?: number;
  /** Reject entries containing path traversal or symlinks immediately during directory scan. */
  rejectUnsafePaths?: boolean;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function updateCrc32(crc: number, chunk: Uint8Array): number {
  let c = crc ^ 0xffffffff;
  for (let i = 0; i < chunk.byteLength; i += 1) {
    c = CRC32_TABLE[(c ^ chunk[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function computeCrc32(data: Uint8Array): number {
  return updateCrc32(0, data);
}

async function readBlobSlice(blob: Blob, start: number, end: number): Promise<Uint8Array> {
  if (start < 0 || end < start || end > blob.size) {
    throw new ZipArchiveError('CORRUPT_ARCHIVE', 'ZIP structure references bytes outside file bounds.');
  }
  const slice = blob.slice(start, end);
  if (typeof slice.arrayBuffer === 'function') {
    return new Uint8Array(await slice.arrayBuffer());
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(new Uint8Array(reader.result));
      } else {
        reject(new ZipArchiveError('CORRUPT_ARCHIVE', 'Could not read ZIP bytes.'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new ZipArchiveError('CORRUPT_ARCHIVE', 'Could not read ZIP bytes.'));
    reader.readAsArrayBuffer(slice);
  });
}

function readUint64Safe(view: DataView, offset: number): number {
  const value = view.getBigUint64(offset, true);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new ZipArchiveError('CORRUPT_ARCHIVE', 'ZIP64 value exceeds safe integer bounds.');
  }
  return Number(value);
}

/**
 * Validates and normalizes an archive entry path against Zip-Slip traversal, NUL/control characters,
 * Windows drive prefixes, and absolute paths.
 */
export function validateZipEntryPath(rawName: string): { valid: boolean; normalized: string; reason?: string } {
  if (!rawName || rawName.includes('\0') || /[\u0001-\u001f\u007f]/.test(rawName)) {
    return { valid: false, normalized: '', reason: 'control' };
  }
  if (rawName.includes('\\')) {
    return { valid: false, normalized: '', reason: 'backslash' };
  }
  if (rawName.startsWith('/') || /^[A-Za-z]:/.test(rawName)) {
    return { valid: false, normalized: '', reason: 'absolute' };
  }
  const isDir = rawName.endsWith('/');
  const trimmed = isDir ? rawName.slice(0, -1) : rawName;
  const parts = trimmed.split('/');
  if (parts.length > 64) {
    return { valid: false, normalized: '', reason: 'depth' };
  }
  for (const part of parts) {
    if (!part || part === '.' || part === '..') {
      return { valid: false, normalized: '', reason: 'traversal' };
    }
  }
  return { valid: true, normalized: isDir ? `${parts.join('/')}/` : parts.join('/') };
}

function createDecompressionStream(): TransformStream<Uint8Array, Uint8Array> {
  if (typeof DecompressionStream !== 'function') {
    throw new ZipArchiveError(
      'UNSUPPORTED_COMPRESSION',
      'This browser does not support native DecompressionStream("deflate-raw").',
    );
  }
  return new DecompressionStream('deflate-raw') as unknown as TransformStream<Uint8Array, Uint8Array>;
}

/**
 * Random-access streaming ZIP/ZIP64 reader over a browser Blob/File.
 * Reads only EOCD + Central Directory up front; never buffers whole archives in memory.
 */
export class StreamingZipReader {
  readonly blob: Blob;
  readonly entries: readonly ZipEntryInfo[];
  private readonly byName = new Map<string, ZipEntryInfo>();

  private constructor(blob: Blob, entries: ZipEntryInfo[]) {
    this.blob = blob;
    this.entries = entries;
    for (const entry of entries) {
      if (!this.byName.has(entry.name)) {
        this.byName.set(entry.name, entry);
      }
    }
  }

  static async open(blob: Blob, options: OpenZipOptions = {}): Promise<StreamingZipReader> {
    const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
    const rejectUnsafePaths = options.rejectUnsafePaths ?? true;

    if (blob.size < 22) {
      throw new ZipArchiveError('NOT_A_ZIP', 'File is too small to be a valid ZIP archive.');
    }

    const tailStart = Math.max(0, blob.size - MAX_EOCD_SEARCH);
    const tail = await readBlobSlice(blob, tailStart, blob.size);
    const tailView = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);

    let eocdPosInTail = -1;
    for (let i = tail.byteLength - 22; i >= 0; i -= 1) {
      if (tailView.getUint32(i, true) === SIG_EOCD) {
        const commentLen = tailView.getUint16(i + 20, true);
        if (i + 22 + commentLen === tail.byteLength) {
          eocdPosInTail = i;
          break;
        }
      }
    }

    if (eocdPosInTail < 0) {
      throw new ZipArchiveError(
        'NOT_A_ZIP',
        'Valid ZIP End of Central Directory not found. The file may be corrupted or an encrypted/proprietary archive.',
      );
    }

    const diskNumber = tailView.getUint16(eocdPosInTail + 4, true);
    const cdDiskNumber = tailView.getUint16(eocdPosInTail + 6, true);
    if (diskNumber !== 0 || cdDiskNumber !== 0) {
      throw new ZipArchiveError('CORRUPT_ARCHIVE', 'Multi-disk split ZIP archives are not supported.');
    }

    let entryCount = tailView.getUint16(eocdPosInTail + 10, true);
    let cdSize = tailView.getUint32(eocdPosInTail + 12, true);
    let cdOffset = tailView.getUint32(eocdPosInTail + 16, true);

    const needsZip64 = entryCount === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff;
    const eocdAbsOffset = tailStart + eocdPosInTail;

    if (needsZip64 || eocdAbsOffset >= 20) {
      const locatorAbsOffset = eocdAbsOffset - 20;
      if (locatorAbsOffset >= 0) {
        const locBytes =
          locatorAbsOffset >= tailStart
            ? tail.subarray(locatorAbsOffset - tailStart, locatorAbsOffset - tailStart + 20)
            : await readBlobSlice(blob, locatorAbsOffset, locatorAbsOffset + 20);
        const locView = new DataView(locBytes.buffer, locBytes.byteOffset, locBytes.byteLength);
        if (locView.getUint32(0, true) === SIG_ZIP64_LOCATOR) {
          const zip64EocdOffset = readUint64Safe(locView, 8);
          if (zip64EocdOffset + 56 > blob.size) {
            throw new ZipArchiveError('CORRUPT_ARCHIVE', 'ZIP64 End of Central Directory is out of bounds.');
          }
          const z64Bytes = await readBlobSlice(blob, zip64EocdOffset, zip64EocdOffset + 56);
          const z64View = new DataView(z64Bytes.buffer, z64Bytes.byteOffset, z64Bytes.byteLength);
          if (z64View.getUint32(0, true) !== SIG_ZIP64_EOCD) {
            throw new ZipArchiveError('CORRUPT_ARCHIVE', 'Invalid ZIP64 End of Central Directory signature.');
          }
          const z64Disk = z64View.getUint32(16, true);
          const z64CdDisk = z64View.getUint32(20, true);
          if (z64Disk !== 0 || z64CdDisk !== 0) {
            throw new ZipArchiveError('CORRUPT_ARCHIVE', 'Multi-disk ZIP64 archives are not supported.');
          }
          entryCount = readUint64Safe(z64View, 32);
          cdSize = readUint64Safe(z64View, 40);
          cdOffset = readUint64Safe(z64View, 48);
        } else if (needsZip64) {
          throw new ZipArchiveError('CORRUPT_ARCHIVE', 'Missing ZIP64 locator for large ZIP archive.');
        }
      } else if (needsZip64) {
        throw new ZipArchiveError('CORRUPT_ARCHIVE', 'Missing ZIP64 locator for large ZIP archive.');
      }
    }

    if (entryCount > maxEntries) {
      throw new ZipArchiveError(
        'ZIP_BOMB',
        `Archive contains too many entries (${entryCount} > limit ${maxEntries}).`,
      );
    }
    if (cdSize > MAX_CENTRAL_DIR_BYTES) {
      throw new ZipArchiveError(
        'ZIP_BOMB',
        `ZIP Central Directory exceeds safety limit (${cdSize} bytes).`,
      );
    }
    if (cdOffset + cdSize > eocdAbsOffset) {
      throw new ZipArchiveError('CORRUPT_ARCHIVE', 'ZIP Central Directory extends past end of archive.');
    }

    const cdBytes = await readBlobSlice(blob, cdOffset, cdOffset + cdSize);
    const cdView = new DataView(cdBytes.buffer, cdBytes.byteOffset, cdBytes.byteLength);
    const utf8 = new TextDecoder('utf-8', { fatal: false });
    const entries: ZipEntryInfo[] = [];

    let cursor = 0;
    for (let i = 0; i < entryCount; i += 1) {
      if (cursor + 46 > cdBytes.byteLength) {
        throw new ZipArchiveError('CORRUPT_ARCHIVE', 'Truncated ZIP Central Directory entry.');
      }
      if (cdView.getUint32(cursor, true) !== SIG_CENTRAL_DIR) {
        throw new ZipArchiveError('CORRUPT_ARCHIVE', 'Invalid ZIP Central Directory entry signature.');
      }

      const versionMadeBy = cdView.getUint16(cursor + 4, true);
      const flags = cdView.getUint16(cursor + 8, true);
      const compressionMethod = cdView.getUint16(cursor + 10, true);
      const crc32 = cdView.getUint32(cursor + 16, true);
      let compressedSize = cdView.getUint32(cursor + 20, true);
      let uncompressedSize = cdView.getUint32(cursor + 24, true);
      const nameLen = cdView.getUint16(cursor + 28, true);
      const extraLen = cdView.getUint16(cursor + 30, true);
      const commentLen = cdView.getUint16(cursor + 32, true);
      const externalAttr = cdView.getUint32(cursor + 38, true);
      let localHeaderOffset = cdView.getUint32(cursor + 42, true);

      const entryTotal = 46 + nameLen + extraLen + commentLen;
      if (cursor + entryTotal > cdBytes.byteLength) {
        throw new ZipArchiveError('CORRUPT_ARCHIVE', 'Truncated ZIP entry metadata.');
      }

      const rawName = utf8.decode(cdBytes.subarray(cursor + 46, cursor + 46 + nameLen));

      // Parse ZIP64 extended information extra field (0x0001) when sentinel values are present
      if (
        uncompressedSize === 0xffffffff ||
        compressedSize === 0xffffffff ||
        localHeaderOffset === 0xffffffff
      ) {
        let exPos = cursor + 46 + nameLen;
        const exEnd = exPos + extraLen;
        while (exPos + 4 <= exEnd) {
          const headerId = cdView.getUint16(exPos, true);
          const dataSize = cdView.getUint16(exPos + 2, true);
          exPos += 4;
          if (exPos + dataSize > exEnd) break;
          if (headerId === 0x0001) {
            let fieldPos = exPos;
            if (uncompressedSize === 0xffffffff) {
              if (fieldPos + 8 > exPos + dataSize) {
                throw new ZipArchiveError('CORRUPT_ARCHIVE', 'Truncated ZIP64 uncompressed size.');
              }
              uncompressedSize = readUint64Safe(cdView, fieldPos);
              fieldPos += 8;
            }
            if (compressedSize === 0xffffffff) {
              if (fieldPos + 8 > exPos + dataSize) {
                throw new ZipArchiveError('CORRUPT_ARCHIVE', 'Truncated ZIP64 compressed size.');
              }
              compressedSize = readUint64Safe(cdView, fieldPos);
              fieldPos += 8;
            }
            if (localHeaderOffset === 0xffffffff) {
              if (fieldPos + 8 > exPos + dataSize) {
                throw new ZipArchiveError('CORRUPT_ARCHIVE', 'Truncated ZIP64 local header offset.');
              }
              localHeaderOffset = readUint64Safe(cdView, fieldPos);
            }
            break;
          }
          exPos += dataSize;
        }
      }

      const hostOs = versionMadeBy >>> 8;
      const unixMode = hostOs === 3 ? (externalAttr >>> 16) & 0o170000 : 0;
      const isSymlink = unixMode === 0o120000;
      const isDirectory = rawName.endsWith('/') || unixMode === 0o040000;
      const encrypted = (flags & 0x0001) !== 0;

      const pathCheck = validateZipEntryPath(rawName);
      if (rejectUnsafePaths) {
        if (!pathCheck.valid) {
          throw new ZipArchiveError(
            'ZIP_SLIP',
            `Rejected unsafe archive path "${rawName}" (${pathCheck.reason ?? 'invalid'}).`,
          );
        }
        if (isSymlink) {
          throw new ZipArchiveError(
            'SYMLINK_ENTRY',
            `Rejected symbolic link inside archive: "${rawName}".`,
          );
        }
      }

      if (localHeaderOffset >= blob.size) {
        throw new ZipArchiveError('CORRUPT_ARCHIVE', `Entry "${rawName}" points outside archive.`);
      }

      entries.push({
        name: pathCheck.valid ? pathCheck.normalized : rawName,
        compressionMethod,
        flags,
        encrypted,
        crc32,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
        isDirectory,
        isSymlink,
      });

      cursor += entryTotal;
    }

    return new StreamingZipReader(blob, entries);
  }

  getEntry(name: string): ZipEntryInfo | undefined {
    return this.byName.get(name);
  }

  private async resolveDataSpan(entry: ZipEntryInfo): Promise<{ dataStart: number; dataEnd: number }> {
    if (entry.encrypted) {
      throw new ZipArchiveError(
        'ENCRYPTED_ENTRY',
        `Archive entry "${entry.name}" is encrypted and cannot be installed.`,
      );
    }
    if (
      entry.compressionMethod !== ZIP_METHOD_STORE &&
      entry.compressionMethod !== ZIP_METHOD_DEFLATE
    ) {
      throw new ZipArchiveError(
        'UNSUPPORTED_COMPRESSION',
        `Archive entry "${entry.name}" uses unsupported compression method (${entry.compressionMethod}).`,
      );
    }

    const lhEnd = entry.localHeaderOffset + 30;
    if (lhEnd > this.blob.size) {
      throw new ZipArchiveError('CORRUPT_ARCHIVE', `Truncated local header for "${entry.name}".`);
    }
    const lhBytes = await readBlobSlice(this.blob, entry.localHeaderOffset, lhEnd);
    const lhView = new DataView(lhBytes.buffer, lhBytes.byteOffset, lhBytes.byteLength);
    if (lhView.getUint32(0, true) !== SIG_LOCAL_HEADER) {
      throw new ZipArchiveError('CORRUPT_ARCHIVE', `Invalid local file header for "${entry.name}".`);
    }
    const localFlags = lhView.getUint16(6, true);
    if ((localFlags & 0x0001) !== 0) {
      throw new ZipArchiveError(
        'ENCRYPTED_ENTRY',
        `Archive entry "${entry.name}" is encrypted and cannot be installed.`,
      );
    }
    const localMethod = lhView.getUint16(8, true);
    if (localMethod !== entry.compressionMethod) {
      throw new ZipArchiveError(
        'CORRUPT_ARCHIVE',
        `Compression method mismatch in local header for "${entry.name}".`,
      );
    }

    const nameLen = lhView.getUint16(26, true);
    const extraLen = lhView.getUint16(28, true);
    const dataStart = lhEnd + nameLen + extraLen;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > this.blob.size) {
      throw new ZipArchiveError(
        'CORRUPT_ARCHIVE',
        `Compressed data for "${entry.name}" extends past end of archive.`,
      );
    }
    return { dataStart, dataEnd };
  }

  /**
   * Returns a zero-copy Blob slice for STORE (uncompressed) entries so nested ZIPs (such as APKs
   * inside APKS/XAPK/APKM) can be random-access inspected without reading into RAM.
   */
  async openStoredEntryBlob(entry: ZipEntryInfo): Promise<Blob | null> {
    if (entry.compressionMethod !== ZIP_METHOD_STORE || entry.encrypted) {
      return null;
    }
    const { dataStart, dataEnd } = await this.resolveDataSpan(entry);
    if (entry.compressedSize !== entry.uncompressedSize) {
      throw new ZipArchiveError(
        'CORRUPT_ARCHIVE',
        `Stored entry "${entry.name}" has mismatched compressed and uncompressed sizes.`,
      );
    }
    return this.blob.slice(dataStart, dataEnd);
  }

  /**
   * Opens a bounded, CRC-32-verified ReadableStream of the uncompressed bytes of an entry.
   * Guards against lying ZIP headers / zip bombs by aborting immediately if emitted bytes exceed
   * `entry.uncompressedSize` or `maxBytes`.
   */
  async openEntryStream(
    entry: ZipEntryInfo,
    options: { maxBytes?: number; verifyCrc?: boolean; signal?: AbortSignal } = {},
  ): Promise<ReadableStream<Uint8Array>> {
    const maxBytes = options.maxBytes ?? DEFAULT_MAX_ENTRY_BYTES;
    const verifyCrc = options.verifyCrc ?? true;

    if (entry.uncompressedSize > maxBytes) {
      throw new ZipArchiveError(
        'ZIP_BOMB',
        `Entry "${entry.name}" exceeds allowed size limit (${entry.uncompressedSize} > ${maxBytes}).`,
      );
    }

    const { dataStart, dataEnd } = await this.resolveDataSpan(entry);
    const rawSlice = this.blob.slice(dataStart, dataEnd);
    const rawStream = blobToReadableStream(rawSlice);

    const decodedStream =
      entry.compressionMethod === ZIP_METHOD_STORE
        ? rawStream
        : rawStream.pipeThrough(createDecompressionStream());

    let emitted = 0;
    let runningCrc = 0;
    const expectedSize = entry.uncompressedSize;
    const expectedCrc = entry.crc32 >>> 0;
    const signal = options.signal;

    const verifier = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        if (signal?.aborted) {
          controller.error(new AdbAppError('ABORTED', 'Archive streaming cancelled.'));
          return;
        }
        if (!chunk || chunk.byteLength === 0) {
          return;
        }
        emitted += chunk.byteLength;
        if (emitted > expectedSize || emitted > maxBytes) {
          controller.error(
            new ZipArchiveError(
              'ZIP_BOMB',
              `Entry "${entry.name}" expanded beyond its declared size (${expectedSize} bytes).`,
            ),
          );
          return;
        }
        if (verifyCrc) {
          runningCrc = updateCrc32(runningCrc, chunk);
        }
        controller.enqueue(chunk);
      },
      flush(controller) {
        if (signal?.aborted) {
          controller.error(new AdbAppError('ABORTED', 'Archive streaming cancelled.'));
          return;
        }
        if (emitted !== expectedSize) {
          controller.error(
            new ZipArchiveError(
              'SIZE_MISMATCH',
              `Entry "${entry.name}" decoded to ${emitted} bytes instead of declared ${expectedSize} bytes.`,
            ),
          );
          return;
        }
        if (verifyCrc && runningCrc !== expectedCrc) {
          controller.error(
            new ZipArchiveError(
              'CRC_MISMATCH',
              `CRC-32 integrity check failed for "${entry.name}".`,
            ),
          );
        }
      },
    });

    return decodedStream.pipeThrough(verifier);
  }

  /**
   * Reads a bounded entry (such as AndroidManifest.xml or manifest.json) completely into memory.
   */
  async readEntryBytes(
    entry: ZipEntryInfo,
    maxBytes = 8 * 1024 * 1024,
    options: { verifyCrc?: boolean; signal?: AbortSignal } = {},
  ): Promise<Uint8Array> {
    const stream = await this.openEntryStream(entry, {
      maxBytes,
      verifyCrc: options.verifyCrc ?? true,
      signal: options.signal,
    });
    const reader = stream.getReader();
    const out = new Uint8Array(entry.uncompressedSize);
    let offset = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          if (offset + value.byteLength > out.byteLength) {
            throw new ZipArchiveError(
              'ZIP_BOMB',
              `Entry "${entry.name}" exceeded declared buffer size.`,
            );
          }
          out.set(value, offset);
          offset += value.byteLength;
        }
      }
    } finally {
      reader.releaseLock();
    }
    if (offset !== entry.uncompressedSize) {
      throw new ZipArchiveError(
        'SIZE_MISMATCH',
        `Entry "${entry.name}" ended early (${offset}/${entry.uncompressedSize} bytes).`,
      );
    }
    return out;
  }
}
