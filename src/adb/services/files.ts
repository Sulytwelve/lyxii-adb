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
  if (!validateEntryName(entry.name).valid) throw new AdbAppError('INVALID_PATH', 'Invalid dropped name.');
  const safeName = entry.name;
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
      items.push({ file, relativePath: rel });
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
    items.push({ file, relativePath: rel });
  }
  return items;
}

export async function listDirectory(client: DeviceClient, dirPath: string): Promise<FileEntry[]> {
  const normalized = normalizeDevicePath(dirPath);
  return client.listDir(normalized);
}

// stat() uses Sync LSTAT. Allow the standard shared-storage aliases, but
// never descend through an arbitrary symlink for a write or recursive read.
export async function checkDirectory(client: DeviceClient, path: string, create = false, signal?: AbortSignal) {
  const dir = normalizeDevicePath(path);
  if (dir.split('/').length > 130) throw new AdbAppError('INVALID_PATH', 'Directory nesting limit exceeded.');
  if (dir === '/' || dir === '/sdcard' || dir === '/storage/self/primary') return;
  await checkDirectory(client, parentDevicePath(dir), create, signal);
  signal?.throwIfAborted();
  const entry = await client.stat(dir);
  if (entry?.type === 'directory') return;
  if (!entry && create && !isProtectedStorageRoot(dir)) {
    signal?.throwIfAborted();
    const result = await client.exec(['mkdir', '-p', '--', dir], { signal });
    if (!result.exitCode && (await client.stat(dir))?.type === 'directory') return;
  }
  throw new AdbAppError('INVALID_PATH', `Missing, inaccessible or linked directory: ${dir}`);
}

function storageIdentity(path: string) {
  return path.replace(/^\/(?:sdcard|storage\/self\/primary)(?=\/|$)/, '/storage/emulated/0');
}

function checkCommand(result: { exitCode: number | null; stdout: string; stderr: string }) {
  if (result.exitCode || result.stderr.trim() || result.stdout.trim()) {
    throw new AdbAppError('COMMAND_FAILED', result.stderr.trim() || result.stdout.trim() || 'File operation failed.');
  }
}

export function checkUploadDestination(current: FileEntry | null, expected: FileEntry | null) {
  if (!expected && !current) return;
  if (expected?.type !== 'file' || current?.type !== 'file' ||
      current.size !== expected.size || current.mtime !== expected.mtime) {
    throw new AdbAppError('ALREADY_EXISTS', 'Destination changed during transfer.');
  }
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
  await checkDirectory(client, parentDir);
  if (await client.stat(target)) throw new AdbAppError('ALREADY_EXISTS', 'Name already in use.');
  checkCommand(await client.exec(['mkdir', '-p', '--', target]));
  return target;
}

export async function ensureDeviceDirectory(client: DeviceClient, dirPath: string, signal?: AbortSignal): Promise<void> {
  await checkDirectory(client, dirPath, true, signal);
}

export function previewRenameCommand(sourcePath: string, newName: string): string {
  const normalizedSource = normalizeDevicePath(sourcePath);
  const target = joinDevicePath(parentDevicePath(normalizedSource), newName);
  return `adb shell ${buildShellCommand(['mv', '-n', '--', normalizedSource, target])}`;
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
  await checkDirectory(client, parentDevicePath(normalizedSource));
  const existing = await client.stat(target);
  if (existing) {
    throw new AdbAppError('ALREADY_EXISTS', 'An item with that name already exists.');
  }
  const res = await client.exec(['mv', '-n', '--', normalizedSource, target]);
  checkCommand(res);
  if (await client.stat(normalizedSource) || !await client.stat(target)) {
    throw new AdbAppError('COMMAND_FAILED', 'Rename was not confirmed.');
  }
  return target;
}

function deleteCommands(entries: readonly FileEntry[]): string[][] {
  const files: string[] = [];
  const directories: string[] = [];
  for (const entry of entries) {
    const path = normalizeDevicePath(entry.path);
    (entry.type === 'directory' ? directories : files).push(path);
  }
  const commands: string[][] = [];
  if (files.length) commands.push(['rm', '-f', '--', ...files]);
  if (directories.length) commands.push(['rm', '-rf', '--', ...directories]);
  return commands;
}

export function previewDeleteCommand(entries: readonly FileEntry[]): string {
  return deleteCommands(entries).map(argv => `adb shell ${buildShellCommand(argv)}`).join('\n');
}

export async function deleteEntries(client: DeviceClient, entries: readonly FileEntry[]): Promise<void> {
  // Check every selection before the first mutation. A file must never authorize recursive deletion.
  for (const entry of entries) {
    if (isProtectedStorageRoot(entry.path)) {
      throw new AdbAppError('PERMISSION_DENIED', `Refusing to delete protected path: ${entry.path}`);
    }
    if (entry.path !== normalizeDevicePath(entry.path) || entry.name !== baseNameDevicePath(entry.path)) {
      throw new AdbAppError('INVALID_PATH', 'Ambiguous deletion target.');
    }
    await checkDirectory(client, parentDevicePath(entry.path));
    const current = await client.stat(entry.path);
    if (current?.type !== entry.type || current.size !== entry.size || current.mtime !== entry.mtime) {
      throw new AdbAppError('INVALID_PATH', 'Deletion target changed. Refresh and select it again.');
    }
  }
  for (const argv of deleteCommands(entries)) {
    checkCommand(await client.exec(argv));
  }
}

export function previewCopyOrMoveCommand(
  mode: 'copy' | 'move',
  sourcePaths: readonly string[],
  targetDir: string,
): string {
  const dest = normalizeDevicePath(targetDir);
  const sources = sourcePaths.map((p) => normalizeDevicePath(p));
  const argv = mode === 'copy' ? ['cp', '-R', '-n', '--', ...sources, dest] : ['mv', '-n', '--', ...sources, dest];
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

  await checkDirectory(client, dest);
  const destination = storageIdentity(dest);
  const targets = new Map<string, FileEntry>();
  for (const src of sources) {
    await checkDirectory(client, parentDevicePath(src));
    const source = storageIdentity(src);
    if (mode === 'move' && isProtectedStorageRoot(src)) {
      throw new AdbAppError('PERMISSION_DENIED', `Cannot move protected path: ${src}`);
    }
    if (destination === source || destination.startsWith(`${source}/`)) {
      throw new AdbAppError('INVALID_PATH', 'Cannot place a directory inside itself.');
    }
    const candidateDest = joinDevicePath(dest, baseNameDevicePath(src));
    const entry = await client.stat(src);
    if (!entry || (entry.type !== 'file' && entry.type !== 'directory')) {
      throw new AdbAppError('INVALID_PATH', 'Only regular files and directories can be transferred.');
    }
    if (targets.has(candidateDest) || await client.stat(candidateDest)) {
      throw new AdbAppError(
        'ALREADY_EXISTS',
        `Destination already contains "${baseNameDevicePath(src)}".`,
      );
    }
    targets.set(candidateDest, entry);
  }

  const argv =
    mode === 'copy' ? ['cp', '-R', '-n', '--', ...sources, dest] : ['mv', '-n', '--', ...sources, dest];
  const res = await client.exec(argv);
  checkCommand(res);
  // -n can silently skip a destination created after the preflight.
  for (const [target, original] of targets) {
    const actual = await client.stat(target);
    if (actual?.type !== original.type ||
        (original.type === 'file' && actual.size !== original.size) ||
        (mode === 'move' && await client.stat(original.path))) {
      throw new AdbAppError('COMMAND_FAILED', 'Transfer could not be confirmed. Refresh the directory.');
    }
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
  progress.signal.throwIfAborted();
  for (const item of items) {
    const parts = item.relativePath.split('/');
    if (parts.length > 129 || parts.some(part => !validateEntryName(part).valid)) {
      throw new AdbAppError('INVALID_PATH', 'Invalid upload path.');
    }
  }
  await ensureDeviceDirectory(client, normalizedTargetDir, progress.signal);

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
    const entries = await client.listDir(dirPath);
    const names = new Set(entries.map(entry => entry.name));
    dirListingCache.set(dirPath, names);
    return names;
  }

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (!item) {
      continue;
    }
    if (progress.signal.aborted) {
      throw new AdbAppError('ABORTED', 'Upload cancelled.');
    }

    const segments = item.relativePath.split('/');
    const fileName = segments.pop()!;

    let currentDir = normalizedTargetDir;
    for (const dirSegment of segments) {
      currentDir = joinDevicePath(currentDir, dirSegment);
      if (!createdDirs.has(currentDir)) {
        await ensureDeviceDirectory(client, currentDir, progress.signal);
        createdDirs.add(currentDir);
      }
    }

    const existingNames = await getDirNameSet(currentDir);
    let finalFileName = fileName;
    const candidatePath = joinDevicePath(currentDir, fileName);

    let overwrite = false;
    const existing = await client.stat(candidatePath);
    progress.signal.throwIfAborted();
    if (existingNames.has(fileName) || existing) {
      existingNames.add(fileName);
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

      progress.signal.throwIfAborted();
      overwrite = action === 'overwrite';
      if (overwrite && existing?.type !== 'file') {
        throw new AdbAppError('INVALID_PATH', 'Only an existing regular file may be overwritten.');
      }
      if (action === 'skip') {
        skipped += 1;
        completedFiles += 1;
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

    // Sync SEND truncates the destination before the first chunk arrives.
    // Stage beside the target so a cancelled upload preserves the original.
    await checkDirectory(client, currentDir, false, progress.signal);
    const temporary = joinDevicePath(currentDir, `.lyxii-${crypto.randomUUID()}.part`);
    progress.signal.throwIfAborted();
    if (await client.stat(temporary)) throw new AdbAppError('ALREADY_EXISTS', 'Temporary file exists.');
    try {
      progress.signal.throwIfAborted();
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
        filename: temporary,
        stream: countingStream,
        permission: 0o644,
        mtime: Math.floor(item.file.lastModified / 1000),
        signal: progress.signal,
      });
      await checkDirectory(client, currentDir, false, progress.signal);
      const staged = await client.stat(temporary);
      const destination = await client.stat(finalTargetPath);
      if (staged?.type !== 'file' || staged.size !== item.file.size) {
        throw new AdbAppError('COMMAND_FAILED', 'Incomplete upload.');
      }
      checkUploadDestination(destination, overwrite ? existing : null);
      progress.signal.throwIfAborted();
      checkCommand(await client.exec(['mv', overwrite ? '-f' : '-n', '--', temporary, finalTargetPath]));
      const finalFile = await client.stat(finalTargetPath);
      if (await client.stat(temporary) || finalFile?.type !== 'file' || finalFile.size !== item.file.size) {
        throw new AdbAppError('COMMAND_FAILED', 'Final file could not be verified.');
      }
    } catch (error) {
      if (!client.isDisconnected) {
        try {
          await checkDirectory(client, currentDir);
          if ((await client.stat(temporary))?.type === 'file') {
            await client.exec(['rm', '-f', '--', temporary]);
          }
        } catch { /* Leave a partial file if safe cleanup is no longer possible. */ }
      }
      throw error;
    }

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
  directory?: boolean;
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
  const seen = new Set<string>();

  async function walk(entry: FileEntry, prefix: string[]): Promise<void> {
    if (signal.aborted) {
      throw new AdbAppError('ABORTED', 'Download cancelled.');
    }
    if (!validateEntryName(entry.name).valid || prefix.length > 128 || seen.has(entry.path)) {
      throw new AdbAppError('INVALID_PATH', 'Invalid or recursive download path.');
    }
    seen.add(entry.path);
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
      await checkDirectory(client, parentDevicePath(entry.path), false, signal);
      const current = await client.stat(entry.path);
      if (current?.type !== 'directory') throw new AdbAppError('INVALID_PATH', 'Directory changed.');
      const children = await client.listDir(entry.path);
      if (children.length === 0) nodes.push({ remotePath: entry.path, relativePath: [...prefix, entry.name], name: entry.name, size: 0, directory: true });
      for (const child of children) {
        if (child.type === 'symlink' || child.type === 'other') {
          throw new AdbAppError('INVALID_PATH', 'The directory contains links or special files. Select regular files instead.');
        }
        if (joinDevicePath(entry.path, child.name) !== child.path) {
          throw new AdbAppError('INVALID_PATH', 'Invalid directory entry.');
        }
        await walk(child, [...prefix, entry.name]);
      }
    }
  }

  for (const entry of entries) {
    if (entry.type !== 'file' && entry.type !== 'directory') {
      throw new AdbAppError('INVALID_PATH', 'Select regular files or directories to download.');
    }
    await checkDirectory(client, parentDevicePath(entry.path));
    await walk(entry, []);
  }
  return nodes;
}

async function streamToWritableFile(
  client: DeviceClient,
  remotePath: string,
  expectedSize: number,
  writable: FileSystemWritableFileStream,
  signal: AbortSignal,
  onBytes: (delta: number) => void,
): Promise<void> {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let received = 0;
  try {
    signal.throwIfAborted();
    const stream = await client.readFileStream(remotePath, { signal });
    reader = stream.getReader();
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      if (value.byteLength > expectedSize - received) {
        throw new AdbAppError('COMMAND_FAILED', 'File size changed during download.');
      }
      await writable.write(new Uint8Array(value));
      received += value.byteLength;
      onBytes(value.byteLength);
    }
    if (received !== expectedSize) throw new AdbAppError('COMMAND_FAILED', 'File size changed during download.');
    await writable.close();
  } catch (error) {
    await Promise.allSettled([reader?.cancel(error), writable.abort(error)]);
    throw error;
  } finally {
    reader?.releaseLock();
  }
}

async function verifyFile(client: DeviceClient, entry: FileEntry, signal?: AbortSignal) {
  signal?.throwIfAborted();
  await checkDirectory(client, parentDevicePath(entry.path));
  const current = await client.stat(entry.path);
  signal?.throwIfAborted();
  if (entry.type !== 'file' || current?.type !== 'file' || current.size !== entry.size ||
      !Number.isSafeInteger(entry.size) || entry.size < 0) {
    throw new AdbAppError('INVALID_PATH', 'File changed or is not a regular file. Refresh the directory.');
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
        if (transferred > entry.size || transferred > MAX_MEMORY_DOWNLOAD_BYTES) {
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

  progress.signal.throwIfAborted();
  if (transferred !== entry.size) throw new AdbAppError('COMMAND_FAILED', 'Incomplete download.');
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
  await verifyFile(client, entry, progress.signal);
  if (fileHandle) {
    let transferred = 0;
    const writable = await fileHandle.createWritable();
    await streamToWritableFile(client, entry.path, entry.size, writable, progress.signal, (delta) => {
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
  resolveConflict?: ConflictResolver,
): Promise<{ downloadedFiles: number; skipped: number }> {
  const nodes = await expandRemoteEntries(client, entries, progress.signal);
  const totalBytes = nodes.reduce((sum, n) => sum + n.size, 0);
  let transferredBytes = 0;
  let completedFiles = 0;

  let skipped = 0;
  let sticky: ConflictAction | undefined;
  for (const node of nodes) {
    if (progress.signal.aborted) {
      throw new AdbAppError('ABORTED', 'Download cancelled.');
    }

    let targetDir = rootDirHandle;
    for (let i = 0; i < node.relativePath.length - 1; i += 1) {
      const segment = node.relativePath[i];
      if (segment) {
        progress.signal.throwIfAborted();
        targetDir = await targetDir.getDirectoryHandle(segment, { create: true });
      }
    }

    progress.signal.throwIfAborted();
    let fileName = node.name;
    if (node.directory) {
      await targetDir.getDirectoryHandle(fileName, { create: true });
      completedFiles++;
      continue;
    }
    const existingHandle = async (name: string) => {
      try {
        return await targetDir.getFileHandle(name);
      } catch (error) {
        if (error instanceof DOMException && error.name === 'NotFoundError') return null;
        throw error;
      }
    };
    const existing = await existingHandle(fileName);
    if (existing) {
      if (!resolveConflict) throw new AdbAppError('ALREADY_EXISTS', 'Local file already exists.');
      const decision = sticky ? { action: sticky, applyToAll: true } : await resolveConflict({
        fileName, targetPath: [rootDirHandle.name, ...node.relativePath].join('/'),
        remainingCount: nodes.length - completedFiles,
      });
      if (decision.applyToAll) sticky = decision.action;
      progress.signal.throwIfAborted();
      if (decision.action === 'skip') {
        skipped++;
        completedFiles++;
        continue;
      }
      if (decision.action === 'keep-both') {
        const used = new Set([fileName]);
        do {
          progress.signal.throwIfAborted();
          fileName = generateKeepBothName(used, node.name);
          used.add(fileName);
        } while (await existingHandle(fileName));
      }
    }
    await checkDirectory(client, parentDevicePath(node.remotePath), false, progress.signal);
    const current = await client.stat(node.remotePath);
    if (current?.type !== 'file' || current.size !== node.size || !Number.isSafeInteger(node.size) || node.size < 0) {
      throw new AdbAppError('INVALID_PATH', 'Remote file changed during download.');
    }
    progress.signal.throwIfAborted();
    const overwrite = existing && fileName === node.name;
    if (!overwrite && await existingHandle(fileName)) {
      throw new AdbAppError('ALREADY_EXISTS', 'Local file appeared during download. Retry to resolve the conflict.');
    }
    progress.signal.throwIfAborted();
    const fileHandle = overwrite ? existing : await targetDir.getFileHandle(fileName, { create: true });
    progress.signal.throwIfAborted();
    const writable = await fileHandle.createWritable();

    progress.onProgress({
      currentFileName: fileName,
      completedFiles,
      totalFiles: nodes.length,
      transferredBytes,
      totalBytes,
    });

    await streamToWritableFile(client, node.remotePath, node.size, writable, progress.signal, (delta) => {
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

  return { downloadedFiles: completedFiles - skipped - nodes.filter(node => node.directory).length, skipped };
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

  await verifyFile(client, entry, signal);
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
        if (total > entry.size || total > MAX_IMAGE_PREVIEW_BYTES) {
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

  signal?.throwIfAborted();
  if (total !== entry.size) throw new AdbAppError('COMMAND_FAILED', 'Incomplete image.');
  return new Blob(chunks, { type: getImageMimeType(entry.name) });
}
