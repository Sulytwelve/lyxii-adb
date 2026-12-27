import { AdbAppError } from '../errors';
import {
  baseNameDevicePath,
  buildShellCommand,
  isProtectedStorageRoot,
  joinDevicePath,
  normalizeDevicePath,
  parentDevicePath,
  validateEntryName,
} from '../shell-escape';
import type { ConflictAction, DeviceClient, FileEntry } from '../types';

export const DEFAULT_STORAGE_ROOT = '/sdcard';
export const QUICK_UPLOAD_DIR = '/sdcard/Download/Lyxii_ADB';
export const MAX_MEMORY_DOWNLOAD_BYTES = 128 * 1024 * 1024; // 128 MiB explicit fallback cap
export const MAX_IMAGE_PREVIEW_BYTES = 16 * 1024 * 1024; // 16 MiB cap for preview

const IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.bmp',
  '.avif',
  '.ico',
]);

export function isImageFileName(name: string): boolean {
  const dot = name.lastIndexOf('.');
  if (dot < 0) {
    return false;
  }
  return IMAGE_EXTENSIONS.has(name.slice(dot).toLowerCase());
}

export function getImageMimeType(name: string): string {
  const dot = name.lastIndexOf('.');
  const ext = dot >= 0 ? name.slice(dot).toLowerCase() : '';
  switch (ext) {
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    case '.bmp':
      return 'image/bmp';
    case '.avif':
      return 'image/avif';
    case '.ico':
      return 'image/x-icon';
    default:
      return 'application/octet-stream';
  }
}

export function supportsStreamingFileSave(): boolean {
  return typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function';
}

export function supportsStreamingDirectorySave(): boolean {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
}

/**
 * Generates a collision-free sibling name such as `photo (2).jpg` or `Documents (2)`.
 */
export function generateKeepBothName(
  existingNames: ReadonlySet<string>,
  originalName: string,
  isDirectory = false,
): string {
  if (!existingNames.has(originalName)) {
    return originalName;
  }
  const dotIdx = !isDirectory ? originalName.lastIndexOf('.') : -1;
  const stem = dotIdx > 0 ? originalName.slice(0, dotIdx) : originalName;
  const ext = dotIdx > 0 ? originalName.slice(dotIdx) : '';

  let counter = 2;
  while (counter < 10_000) {
    const candidate = `${stem} (${counter})${ext}`;
    if (!existingNames.has(candidate)) {
      return candidate;
    }
    counter += 1;
  }
  return `${stem} (${Date.now()})${ext}`;
}

export interface LocalUploadItem {
  file: File;
  relativePath: string; // e.g., "photo.jpg" or "Trip/day1/photo.jpg"
}

interface WebkitEntryLike {
  readonly isFile: boolean;
  readonly isDirectory: boolean;
  readonly name: string;
  file?: (success: (file: File) => void, error?: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (
      success: (entries: WebkitEntryLike[]) => void,
      error?: (err: unknown) => void,
    ) => void;
  };
}

async function readWebkitEntryTree(
  entry: WebkitEntryLike,
  prefix = '',
): Promise<LocalUploadItem[]> {
  const safeName = entry.name.replace(/[/\\]/g, '_');
  const currentRel = prefix ? `${prefix}/${safeName}` : safeName;

  if (entry.isFile && entry.file) {
    const file = await new Promise<File>((resolve, reject) => {
      entry.file!(resolve, reject);
    });
    return [{ file, relativePath: currentRel }];
  }

  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    const allEntries: WebkitEntryLike[] = [];
    while (true) {
      const batch = await new Promise<WebkitEntryLike[]>((resolve, reject) => {
        reader.readEntries(resolve, reject);
      });
      if (batch.length === 0) {
        break;
      }
      allEntries.push(...batch);
    }
    const items: LocalUploadItem[] = [];
    for (const child of allEntries) {
      const childItems = await readWebkitEntryTree(child, currentRel);
      items.push(...childItems);
    }
    return items;
  }

  return [];
}

/**
 * Extracts dropped files and nested directories from a browser DataTransfer object.
 */
export async function extractDroppedUploadItems(
  dataTransfer: DataTransfer,
): Promise<LocalUploadItem[]> {
  const items: LocalUploadItem[] = [];
  const dtItems = dataTransfer.items;

  if (dtItems && dtItems.length > 0) {
    const entries: WebkitEntryLike[] = [];
    for (let i = 0; i < dtItems.length; i += 1) {
      const dtItem = dtItems[i];
      if (!dtItem || dtItem.kind !== 'file') {
        continue;
      }
      const getEntry = (
        dtItem as DataTransferItem & { webkitGetAsEntry?: () => WebkitEntryLike | null }
      ).webkitGetAsEntry;
      if (typeof getEntry === 'function') {
        const entry = getEntry.call(dtItem);
        if (entry) {
          entries.push(entry);
          continue;
        }
      }
      const fallbackFile = dtItem.getAsFile();
      if (fallbackFile) {
        items.push({ file: fallbackFile, relativePath: fallbackFile.name });
      }
    }

    for (const entry of entries) {
      const tree = await readWebkitEntryTree(entry);
      items.push(...tree);
    }

    if (items.length > 0) {
      return items;
    }
  }

  const files = dataTransfer.files;
  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    if (file) {
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      items.push({ file, relativePath: rel.replace(/\\/g, '/') });
    }
  }
  return items;
}

export function extractInputFiles(fileList: FileList | null): LocalUploadItem[] {
  if (!fileList) {
    return [];
  }
  const items: LocalUploadItem[] = [];
  for (let i = 0; i < fileList.length; i += 1) {
    const file = fileList[i];
    if (!file) {
      continue;
    }
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    items.push({ file, relativePath: rel.replace(/\\/g, '/') });
  }
  return items;
}

export async function listDirectory(client: DeviceClient, dirPath: string): Promise<FileEntry[]> {
  const normalized = normalizeDevicePath(dirPath);
  return client.listDir(normalized);
}

export function previewCreateFolderCommand(parentDir: string, folderName: string): string {
  const target = joinDevicePath(parentDir, folderName);
  return `adb shell ${buildShellCommand(['mkdir', '-p', '--', target])}`;
}

export async function createFolder(
  client: DeviceClient,
  parentDir: string,
  folderName: string,
): Promise<string> {
  const check = validateEntryName(folderName);
  if (!check.valid) {
    throw new AdbAppError('INVALID_PATH', `Invalid folder name: ${check.reason ?? 'invalid'}`);
  }
  const target = joinDevicePath(parentDir, folderName);
  const res = await client.exec(['mkdir', '-p', '--', target]);
  if (res.exitCode !== null && res.exitCode !== 0) {
    throw new AdbAppError(
      'COMMAND_FAILED',
      res.stderr.trim() || res.stdout.trim() || 'Failed to create folder.',
    );
  }
  return target;
}

export async function ensureDeviceDirectory(client: DeviceClient, dirPath: string): Promise<void> {
  const normalized = normalizeDevicePath(dirPath);
  const existing = await client.stat(normalized);
  if (existing && existing.type === 'directory') {
    return;
  }
  const res = await client.exec(['mkdir', '-p', '--', normalized]);
  if (res.exitCode !== null && res.exitCode !== 0) {
    throw new AdbAppError(
      'COMMAND_FAILED',
      res.stderr.trim() || res.stdout.trim() || `Failed to create directory: ${normalized}`,
    );
  }
}

export function previewRenameCommand(sourcePath: string, newName: string): string {
  const normalizedSource = normalizeDevicePath(sourcePath);
  const target = joinDevicePath(parentDevicePath(normalizedSource), newName);
  return `adb shell ${buildShellCommand(['mv', '--', normalizedSource, target])}`;
}

export async function renameEntry(
  client: DeviceClient,
  sourcePath: string,
  newName: string,
): Promise<string> {
  const normalizedSource = normalizeDevicePath(sourcePath);
  if (isProtectedStorageRoot(normalizedSource)) {
    throw new AdbAppError('PERMISSION_DENIED', 'Cannot rename protected root directory.');
  }
  const target = joinDevicePath(parentDevicePath(normalizedSource), newName);
  const existing = await client.stat(target);
  if (existing) {
    throw new AdbAppError('ALREADY_EXISTS', 'An item with that name already exists.');
  }
  const res = await client.exec(['mv', '--', normalizedSource, target]);
  if (res.exitCode !== null && res.exitCode !== 0) {
    throw new AdbAppError(
      'COMMAND_FAILED',
      res.stderr.trim() || res.stdout.trim() || 'Failed to rename item.',
    );
  }
  return target;
}

export function previewDeleteCommand(paths: readonly string[]): string {
  const normalized = paths.map((p) => normalizeDevicePath(p));
  return `adb shell ${buildShellCommand(['rm', '-rf', '--', ...normalized])}`;
}

export async function deleteEntries(
  client: DeviceClient,
  paths: readonly string[],
): Promise<void> {
  const normalized = paths.map((p) => normalizeDevicePath(p));
  for (const p of normalized) {
    if (isProtectedStorageRoot(p)) {
      throw new AdbAppError(
        'PERMISSION_DENIED',
        `Refusing to delete protected path: ${p}`,
      );
    }
  }
  if (normalized.length === 0) {
    return;
  }
  const res = await client.exec(['rm', '-rf', '--', ...normalized]);
  if (res.exitCode !== null && res.exitCode !== 0) {
    throw new AdbAppError(
      'COMMAND_FAILED',
      res.stderr.trim() || res.stdout.trim() || 'Failed to delete selected items.',
    );
  }
}

export function previewCopyOrMoveCommand(
  mode: 'copy' | 'move',
  sourcePaths: readonly string[],
  targetDir: string,
): string {
  const dest = normalizeDevicePath(targetDir);
  const sources = sourcePaths.map((p) => normalizeDevicePath(p));
  const argv = mode === 'copy' ? ['cp', '-R', '--', ...sources, dest] : ['mv', '--', ...sources, dest];
  return `adb shell ${buildShellCommand(argv)}`;
}

export async function copyOrMoveEntries(
  client: DeviceClient,
  mode: 'copy' | 'move',
  sourcePaths: readonly string[],
  targetDir: string,
): Promise<void> {
  const dest = normalizeDevicePath(targetDir);
  const sources = sourcePaths.map((p) => normalizeDevicePath(p));
  if (sources.length === 0) {
    return;
  }

  for (const src of sources) {
    if (mode === 'move' && isProtectedStorageRoot(src)) {
      throw new AdbAppError('PERMISSION_DENIED', `Cannot move protected path: ${src}`);
    }
    if (dest === src || dest.startsWith(`${src}/`)) {
      throw new AdbAppError('INVALID_PATH', 'Cannot place a directory inside itself.');
    }
    const candidateDest = joinDevicePath(dest, baseNameDevicePath(src));
    const collision = await client.stat(candidateDest);
    if (collision) {
      throw new AdbAppError(
        'ALREADY_EXISTS',
        `Destination already contains "${baseNameDevicePath(src)}".`,
      );
    }
  }

  const argv =
    mode === 'copy' ? ['cp', '-R', '--', ...sources, dest] : ['mv', '--', ...sources, dest];
  const res = await client.exec(argv);
  if (res.exitCode !== null && res.exitCode !== 0) {
    throw new AdbAppError(
      'COMMAND_FAILED',
      res.stderr.trim() || res.stdout.trim() || `Failed to ${mode} items.`,
    );
  }
}

export interface ConflictDecision {
  action: ConflictAction;
  applyToAll: boolean;
}

export type ConflictResolver = (info: {
  targetPath: string;
  fileName: string;
  remainingCount: number;
}) => Promise<ConflictDecision>;

export interface TransferProgressCallbacks {
  signal: AbortSignal;
  onProgress: (update: {
    currentFileName: string;
    completedFiles: number;
    totalFiles: number;
    transferredBytes: number;
    totalBytes: number;
  }) => void;
}

export function blobToReadableStream(blob: Blob): ReadableStream<Uint8Array> {
  if (typeof blob.stream === 'function') {
    return blob.stream() as ReadableStream<Uint8Array>;
  }
  const chunkSize = 256 * 1024;
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (offset >= blob.size) {
        controller.close();
        return;
      }
      const slice = blob.slice(offset, offset + chunkSize);
      offset += slice.size;
      const buf = await slice.arrayBuffer();
      controller.enqueue(new Uint8Array(buf));
    },
  });
}

function createByteCountingStream(
  source: ReadableStream<Uint8Array>,
  onBytes: (delta: number) => void,
): ReadableStream<Uint8Array> {
  const reader = source.getReader();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) {
        controller.close();
        return;
      }
      if (value && value.byteLength > 0) {
        onBytes(value.byteLength);
        controller.enqueue(value);
      }
    },
    async cancel(reason) {
      await reader.cancel(reason);
    },
  });
}

/**
 * Streams local files & directory trees to the device via ADB Sync.
 * Never overwrites an existing file without explicit conflict confirmation.
 */
export async function uploadItemsToDevice(
  client: DeviceClient,
  targetDir: string,
  items: readonly LocalUploadItem[],
  resolveConflict: ConflictResolver,
  progress: TransferProgressCallbacks,
): Promise<{ uploaded: number; skipped: number }> {
  const normalizedTargetDir = normalizeDevicePath(targetDir);
  await ensureDeviceDirectory(client, normalizedTargetDir);

  const totalBytes = items.reduce((sum, item) => sum + item.file.size, 0);
  let transferredBytes = 0;
  let completedFiles = 0;
  let uploaded = 0;
  let skipped = 0;
  let stickyAction: ConflictAction | null = null;
  const createdDirs = new Set<string>([normalizedTargetDir]);
  const dirListingCache = new Map<string, Set<string>>();

  async function getDirNameSet(dirPath: string): Promise<Set<string>> {
    const cached = dirListingCache.get(dirPath);
    if (cached) {
      return cached;
    }
    try {
      const entries = await client.listDir(dirPath);
      const set = new Set(entries.map((e) => e.name));
      dirListingCache.set(dirPath, set);
      return set;
    } catch {
      const empty = new Set<string>();
      dirListingCache.set(dirPath, empty);
      return empty;
    }
  }

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (!item) {
      continue;
    }
    if (progress.signal.aborted) {
      throw new AdbAppError('ABORTED', 'Upload cancelled.');
    }

    const segments = item.relativePath
      .split('/')
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && s !== '.' && s !== '..');
    const fileName = segments.pop() ?? item.file.name;

    let currentDir = normalizedTargetDir;
    for (const dirSegment of segments) {
      currentDir = joinDevicePath(currentDir, dirSegment);
      if (!createdDirs.has(currentDir)) {
        await ensureDeviceDirectory(client, currentDir);
        createdDirs.add(currentDir);
      }
    }

    const existingNames = await getDirNameSet(currentDir);
    let finalFileName = fileName;
    const candidatePath = joinDevicePath(currentDir, fileName);

    if (existingNames.has(fileName)) {
      let action = stickyAction;
      if (!action) {
        const decision = await resolveConflict({
          targetPath: candidatePath,
          fileName,
          remainingCount: items.length - i,
        });
        action = decision.action;
        if (decision.applyToAll) {
          stickyAction = decision.action;
        }
      }

      if (action === 'skip') {
        skipped += 1;
        completedFiles += 1;
        transferredBytes += item.file.size;
        progress.onProgress({
          currentFileName: fileName,
          completedFiles,
          totalFiles: items.length,
          transferredBytes,
          totalBytes,
        });
        continue;
      }

      if (action === 'keep-both') {
        finalFileName = generateKeepBothName(existingNames, fileName, false);
      }
    }

    const finalTargetPath = joinDevicePath(currentDir, finalFileName);
    progress.onProgress({
      currentFileName: finalFileName,
      completedFiles,
      totalFiles: items.length,
      transferredBytes,
      totalBytes,
    });

    const countingStream = createByteCountingStream(blobToReadableStream(item.file), (delta) => {
      transferredBytes += delta;
      progress.onProgress({
        currentFileName: finalFileName,
        completedFiles,
        totalFiles: items.length,
        transferredBytes,
        totalBytes,
      });
    });

    await client.writeFileStream({
      filename: finalTargetPath,
      stream: countingStream,
      permission: 0o644,
      mtime: Math.floor(item.file.lastModified / 1000),
      signal: progress.signal,
    });

    existingNames.add(finalFileName);
    uploaded += 1;
    completedFiles += 1;
    progress.onProgress({
      currentFileName: finalFileName,
      completedFiles,
      totalFiles: items.length,
      transferredBytes,
      totalBytes,
    });
  }

  return { uploaded, skipped };
}

interface RemoteDownloadNode {
  remotePath: string;
  relativePath: string[];
  size: number;
  name: string;
}

async function expandRemoteEntries(
  client: DeviceClient,
  entries: readonly FileEntry[],
  signal: AbortSignal,
): Promise<RemoteDownloadNode[]> {
  const nodes: RemoteDownloadNode[] = [];

  async function walk(entry: FileEntry, prefix: string[]): Promise<void> {
    if (signal.aborted) {
      throw new AdbAppError('ABORTED', 'Download cancelled.');
    }
    if (entry.type === 'file') {
      nodes.push({
        remotePath: entry.path,
        relativePath: [...prefix, entry.name],
        size: entry.size,
        name: entry.name,
      });
      return;
    }
    if (entry.type === 'directory') {
      const children = await client.listDir(entry.path);
      for (const child of children) {
        await walk(child, [...prefix, entry.name]);
      }
    }
  }

  for (const entry of entries) {
    await walk(entry, []);
  }
  return nodes;
}

async function streamToWritableFile(
  client: DeviceClient,
  remotePath: string,
  writable: FileSystemWritableFileStream,
  signal: AbortSignal,
  onBytes: (delta: number) => void,
): Promise<void> {
  const stream = await client.readFileStream(remotePath, { signal });
  const reader = stream.getReader();
  try {
    while (true) {
      if (signal.aborted) {
        await reader.cancel();
        throw new AdbAppError('ABORTED', 'Download cancelled.');
      }
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value && value.byteLength > 0) {
        const copy = new Uint8Array(value.byteLength);
        copy.set(value);
        await writable.write(copy);
        onBytes(value.byteLength);
      }
    }
    await writable.close();
  } catch (error) {
    try {
      await writable.abort(error);
    } catch {
      // ignore
    }
    throw error;
  } finally {
    reader.releaseLock();
  }
}

async function downloadSmallFileViaBlob(
  client: DeviceClient,
  entry: FileEntry,
  progress: TransferProgressCallbacks,
): Promise<void> {
  if (entry.size > MAX_MEMORY_DOWNLOAD_BYTES) {
    throw new AdbAppError(
      'STREAM_LIMIT_EXCEEDED',
      `File exceeds safe in-memory download limit (${Math.round(MAX_MEMORY_DOWNLOAD_BYTES / (1024 * 1024))} MiB) and this browser lacks File System Access streaming.`,
    );
  }

  const stream = await client.readFileStream(entry.path, { signal: progress.signal });
  const reader = stream.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let transferred = 0;

  try {
    while (true) {
      if (progress.signal.aborted) {
        await reader.cancel();
        throw new AdbAppError('ABORTED', 'Download cancelled.');
      }
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value && value.byteLength > 0) {
        transferred += value.byteLength;
        if (transferred > MAX_MEMORY_DOWNLOAD_BYTES) {
          await reader.cancel();
          throw new AdbAppError(
            'STREAM_LIMIT_EXCEEDED',
            'Stream exceeded safe in-memory download limit.',
          );
        }
        const copy = new Uint8Array(new ArrayBuffer(value.byteLength));
        copy.set(value);
        chunks.push(copy);
        progress.onProgress({
          currentFileName: entry.name,
          completedFiles: 0,
          totalFiles: 1,
          transferredBytes: transferred,
          totalBytes: Math.max(entry.size, transferred),
        });
      }
    }
  } finally {
    reader.releaseLock();
  }

  const blob = new Blob(chunks, { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = entry.name;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);

  progress.onProgress({
    currentFileName: entry.name,
    completedFiles: 1,
    totalFiles: 1,
    transferredBytes: transferred,
    totalBytes: Math.max(entry.size, transferred),
  });
}

/**
 * Downloads a single file, prioritizing File System Access API streaming-to-disk.
 * Must be invoked after obtaining the picker handle during a user gesture.
 */
export async function downloadSingleFile(
  client: DeviceClient,
  entry: FileEntry,
  fileHandle: FileSystemFileHandle | null,
  progress: TransferProgressCallbacks,
): Promise<void> {
  if (fileHandle) {
    let transferred = 0;
    const writable = await fileHandle.createWritable();
    await streamToWritableFile(client, entry.path, writable, progress.signal, (delta) => {
      transferred += delta;
      progress.onProgress({
        currentFileName: entry.name,
        completedFiles: 0,
        totalFiles: 1,
        transferredBytes: transferred,
        totalBytes: Math.max(entry.size, transferred),
      });
    });
    progress.onProgress({
      currentFileName: entry.name,
      completedFiles: 1,
      totalFiles: 1,
      transferredBytes: transferred,
      totalBytes: Math.max(entry.size, transferred),
    });
    return;
  }

  await downloadSmallFileViaBlob(client, entry, progress);
}

/**
 * Recursively downloads folders or multiple selected files directly into a user-chosen directory handle.
 */
export async function downloadEntriesToDirectory(
  client: DeviceClient,
  entries: readonly FileEntry[],
  rootDirHandle: FileSystemDirectoryHandle,
  progress: TransferProgressCallbacks,
): Promise<{ downloadedFiles: number }> {
  const nodes = await expandRemoteEntries(client, entries, progress.signal);
  const totalBytes = nodes.reduce((sum, n) => sum + n.size, 0);
  let transferredBytes = 0;
  let completedFiles = 0;

  for (const node of nodes) {
    if (progress.signal.aborted) {
      throw new AdbAppError('ABORTED', 'Download cancelled.');
    }

    let targetDir = rootDirHandle;
    for (let i = 0; i < node.relativePath.length - 1; i += 1) {
      const segment = node.relativePath[i];
      if (segment) {
        targetDir = await targetDir.getDirectoryHandle(segment, { create: true });
      }
    }

    const fileName = node.relativePath[node.relativePath.length - 1] ?? node.name;
    const fileHandle = await targetDir.getFileHandle(fileName, { create: true });
    const writable = await fileHandle.createWritable();

    progress.onProgress({
      currentFileName: fileName,
      completedFiles,
      totalFiles: nodes.length,
      transferredBytes,
      totalBytes,
    });

    await streamToWritableFile(client, node.remotePath, writable, progress.signal, (delta) => {
      transferredBytes += delta;
      progress.onProgress({
        currentFileName: fileName,
        completedFiles,
        totalFiles: nodes.length,
        transferredBytes,
        totalBytes,
      });
    });

    completedFiles += 1;
    progress.onProgress({
      currentFileName: fileName,
      completedFiles,
      totalFiles: nodes.length,
      transferredBytes,
      totalBytes,
    });
  }

  return { downloadedFiles: completedFiles };
}

/**
 * Safely streams a bounded image file from the device into a Blob for preview.
 */
export async function readImagePreviewBlob(
  client: DeviceClient,
  entry: FileEntry,
  signal?: AbortSignal,
): Promise<Blob> {
  if (!isImageFileName(entry.name)) {
    throw new AdbAppError('INVALID_ARGUMENT', 'File is not a supported image format.');
  }
  if (entry.size > MAX_IMAGE_PREVIEW_BYTES) {
    throw new AdbAppError(
      'STREAM_LIMIT_EXCEEDED',
      `Image is larger than ${Math.round(MAX_IMAGE_PREVIEW_BYTES / (1024 * 1024))} MiB preview limit.`,
    );
  }

  const stream = await client.readFileStream(entry.path, { signal });
  const reader = stream.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value && value.byteLength > 0) {
        total += value.byteLength;
        if (total > MAX_IMAGE_PREVIEW_BYTES) {
          await reader.cancel();
          throw new AdbAppError('STREAM_LIMIT_EXCEEDED', 'Image preview size limit exceeded.');
        }
        const copy = new Uint8Array(new ArrayBuffer(value.byteLength));
        copy.set(value);
        chunks.push(copy);
      }
    }
  } finally {
    reader.releaseLock();
  }

  return new Blob(chunks, { type: getImageMimeType(entry.name) });
}
