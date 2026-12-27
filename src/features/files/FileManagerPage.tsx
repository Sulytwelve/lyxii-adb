import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
} from 'react';
import { normalizeAdbError } from '../../adb/errors';
import {
  copyOrMoveEntries,
  createFolder,
  DEFAULT_STORAGE_ROOT,
  deleteEntries,
  downloadEntriesToDirectory,
  downloadSingleFile,
  extractDroppedUploadItems,
  extractInputFiles,
  isImageFileName,
  listDirectory,
  MAX_IMAGE_PREVIEW_BYTES,
  MAX_MEMORY_DOWNLOAD_BYTES,
  previewCopyOrMoveCommand,
  previewCreateFolderCommand,
  previewDeleteCommand,
  previewRenameCommand,
  readImagePreviewBlob,
  renameEntry,
  supportsStreamingDirectorySave,
  supportsStreamingFileSave,
  uploadItemsToDevice,
  type LocalUploadItem,
} from '../../adb/services/files';
import {
  isWithinSharedStorage,
  normalizeDevicePath,
  parentDevicePath,
  validateEntryName,
} from '../../adb/shell-escape';
import type { FileEntry } from '../../adb/types';
import { Button, IconButton } from '../../components/Button';
import { CommandPreview } from '../../components/CommandPreview';
import { Dialog } from '../../components/Dialog';
import { Icon } from '../../components/Icon';
import { ShapeEmblem } from '../../components/M3Shapes';
import { ExpressiveLoader } from '../../components/Progress';
import { SegmentedButton } from '../../components/SegmentedButton';
import { useI18n } from '../../i18n';
import { useAdb } from '../../state/adb-context';
import { useSnackbar } from '../../state/snackbar-context';
import { useTransfers } from '../../state/transfer-context';
import { formatBytes, formatTimestamp } from '../../utils/format';

type ViewMode = 'list' | 'grid';
type SortField = 'name' | 'size' | 'mtime';
type SortDir = 'asc' | 'desc';

interface ClipboardState {
  mode: 'copy' | 'move';
  entries: FileEntry[];
}

function iconForEntry(entry: FileEntry): string {
  if (entry.type === 'directory') return 'folder';
  if (entry.type === 'symlink') return 'link';
  const lower = entry.name.toLowerCase();
  if (isImageFileName(lower)) return 'image';
  if (/\.(mp4|mkv|webm|mov|avi)$/.test(lower)) return 'movie';
  if (/\.(mp3|flac|wav|ogg|m4a|aac|opus)$/.test(lower)) return 'audio_file';
  if (/\.apk$/.test(lower)) return 'android';
  if (/\.(zip|tar|gz|7z|rar|xz)$/.test(lower)) return 'folder_zip';
  if (/\.pdf$/.test(lower)) return 'picture_as_pdf';
  if (/\.(txt|md|json|xml|log|csv|yml|yaml|ts|js|py|sh)$/.test(lower)) return 'description';
  return 'draft';
}

function iconBadgeVariant(entry: FileEntry): string {
  if (entry.type === 'directory') return 'fm-icon-badge--dir';
  const lower = entry.name.toLowerCase();
  if (isImageFileName(lower) || /\.(mp4|mkv|webm|mov|mp3|flac|wav)$/.test(lower)) {
    return 'fm-icon-badge--media';
  }
  if (/\.apk$/.test(lower)) return 'fm-icon-badge--apk';
  return 'fm-icon-badge--file';
}

export function FileManagerPage() {
  const { locale, t, fmt } = useI18n();
  const { client, overview } = useAdb();
  const { runTransfer } = useTransfers();
  const { showSnackbar } = useSnackbar();

  const [currentPath, setCurrentPath] = useState(DEFAULT_STORAGE_ROOT);
  const [editingPath, setEditingPath] = useState(false);
  const [pathDraft, setPathDraft] = useState(DEFAULT_STORAGE_ROOT);
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [dirError, setDirError] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [sortField, setSortField] = useState<SortField>('name');
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const lastClickedIndexRef = useRef<number | null>(null);
  const [clipboard, setClipboard] = useState<ClipboardState | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renameTarget, setRenameTarget] = useState<FileEntry | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deleteTargets, setDeleteTargets] = useState<FileEntry[] | null>(null);
  const [pasteConfirmOpen, setPasteConfirmOpen] = useState(false);
  const [busyMutation, setBusyMutation] = useState(false);

  const [previewEntry, setPreviewEntry] = useState<FileEntry | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const loadSeqRef = useRef(0);
  const previewRef = useRef<AbortController | null>(null);

  const loadDirectory = useCallback(
    async (targetPath: string) => {
      if (!client) return;
      const seq = ++loadSeqRef.current;
      setLoading(true);
      setDirError(null);
      try {
        const normalized = normalizeDevicePath(targetPath);
        const list = await listDirectory(client, normalized);
        if (loadSeqRef.current !== seq) return;
        setCurrentPath(normalized);
        setPathDraft(normalized);
        setEntries(list);
        setSelectedPaths(new Set());
        lastClickedIndexRef.current = null;
      } catch (err) {
        if (loadSeqRef.current !== seq) return;
        setDirError(normalizeAdbError(err).message);
      } finally {
        if (loadSeqRef.current === seq) {
          setLoading(false);
        }
      }
    },
    [client],
  );

  const sessionId = client?.transportInfo.sessionId ?? null;
  useEffect(() => {
    if (!sessionId) return;
    setClipboard(null);
    setSearchQuery('');
    void loadDirectory(DEFAULT_STORAGE_ROOT);
    return () => { loadSeqRef.current++; previewRef.current?.abort(); };
  }, [sessionId, loadDirectory]);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  const filteredSortedEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? entries.filter((entry) => entry.name.toLowerCase().includes(q))
      : entries;

    const dirMultiplier = sortDir === 'asc' ? 1 : -1;
    const collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
    return [...filtered].sort((a, b) => {
      const aIsDir = a.type === 'directory' ? 0 : 1;
      const bIsDir = b.type === 'directory' ? 0 : 1;
      if (aIsDir !== bIsDir) {
        return aIsDir - bIsDir;
      }
      if (sortField === 'size') {
        return (a.size - b.size) * dirMultiplier;
      }
      if (sortField === 'mtime') {
        return (a.mtime - b.mtime) * dirMultiplier;
      }
      return (
        collator.compare(a.name, b.name) *
        dirMultiplier
      );
    });
  }, [entries, searchQuery, sortField, sortDir, locale]);

  const selectedEntries = useMemo(
    () => filteredSortedEntries.filter((entry) => selectedPaths.has(entry.path)),
    [filteredSortedEntries, selectedPaths],
  );

  const breadcrumbs = useMemo(() => {
    const parts = currentPath.split('/').filter(Boolean);
    const crumbs: Array<{ label: string; path: string }> = [{ label: '/', path: '/' }];
    let acc = '';
    for (const part of parts) {
      acc += `/${part}`;
      crumbs.push({ label: part, path: acc });
    }
    return crumbs;
  }, [currentPath]);

  useEffect(() => {
    setSearchQuery('');
    document.querySelector('.fm-content')?.scrollTo(0, 0);
    const crumbs = document.querySelector('.fm-breadcrumbs');
    if (crumbs) crumbs.scrollLeft = crumbs.scrollWidth;
  }, [currentPath]);

  const toggleSort = (field: SortField) => {
    lastClickedIndexRef.current = null;
    if (sortField === field) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir('asc');
    }
  };

  const handleRowSelect = (index: number, entry: FileEntry, event: MouseEvent) => {
    if (event.shiftKey && lastClickedIndexRef.current !== null) {
      const start = Math.min(lastClickedIndexRef.current, index);
      const end = Math.max(lastClickedIndexRef.current, index);
      const next = new Set(selectedPaths);
      for (let i = start; i <= end; i += 1) {
        const item = filteredSortedEntries[i];
        if (item) next.add(item.path);
      }
      setSelectedPaths(next);
      return;
    }

    if (event.ctrlKey || event.metaKey) {
      const next = new Set(selectedPaths);
      if (next.has(entry.path)) {
        next.delete(entry.path);
      } else {
        next.add(entry.path);
      }
      setSelectedPaths(next);
      lastClickedIndexRef.current = index;
      return;
    }

    if (event.detail === 1 && matchMedia('(pointer: coarse)').matches &&
        !selectedPaths.size && (entry.type === 'directory' || (entry.type === 'file' && isImageFileName(entry.name)))) {
      void openEntry(entry);
      return;
    }
    setSelectedPaths(new Set([entry.path]));
    lastClickedIndexRef.current = index;
  };

  const toggleCheckbox = (entry: FileEntry, index: number) => {
    const next = new Set(selectedPaths);
    if (next.has(entry.path)) {
      next.delete(entry.path);
    } else {
      next.add(entry.path);
    }
    setSelectedPaths(next);
    lastClickedIndexRef.current = index;
  };

  const openEntry = async (entry: FileEntry) => {
    if (entry.type === 'directory') {
      await loadDirectory(entry.path);
      return;
    }
    if (entry.type === 'file' && isImageFileName(entry.name)) {
      await openImagePreview(entry);
    }
  };

  const openImagePreview = async (entry: FileEntry) => {
    if (!client) return;
    previewRef.current?.abort();
    setPreviewUrl(null);
    setPreviewEntry(entry);
    setPreviewError(null);

    if (entry.size > MAX_IMAGE_PREVIEW_BYTES) {
      setPreviewError(t.files.previewTooLarge);
      setPreviewLoading(false);
      return;
    }

    const controller = new AbortController();
    previewRef.current = controller;
    setPreviewLoading(true);
    try {
      const blob = await readImagePreviewBlob(client, entry, controller.signal);
      if (controller.signal.aborted) return;
      const nextUrl = URL.createObjectURL(blob);
      setPreviewUrl(nextUrl);
    } catch (err) {
      if (!controller.signal.aborted) setPreviewError(normalizeAdbError(err).message);
    } finally {
      if (!controller.signal.aborted) setPreviewLoading(false);
    }
  };

  const closeImagePreview = () => {
    previewRef.current?.abort();
    setPreviewUrl(null);
    setPreviewEntry(null);
    setPreviewError(null);
  };

  const handleUploadItems = async (items: LocalUploadItem[]) => {
    if (!client || items.length === 0) return;
    const totalBytes = items.reduce((sum, item) => sum + item.file.size, 0);
    const label =
      items.length === 1
        ? (items[0]?.file.name ?? 'Upload')
        : fmt(t.files.itemsCount, { count: items.length });

    const seq = loadSeqRef.current;
    await runTransfer({
      direction: 'upload',
      label,
      destination: currentPath,
      totalFiles: items.length,
      totalBytes,
      retryable: true,
      runner: async ({ signal, reportProgress, resolveConflict }) => {
        return uploadItemsToDevice(
          client,
          currentPath,
          items,
          resolveConflict,
          { signal, onProgress: reportProgress },
        );
      },
    });
    if (loadSeqRef.current === seq) await loadDirectory(currentPath);
  };

  const handleDownloadTargets = async (targets: readonly FileEntry[]) => {
    if (!client || targets.length === 0) return;

    const singleFile = targets.length === 1 && targets[0]?.type === 'file' ? targets[0] : null;
    if (singleFile) {
      let saveHandle: FileSystemFileHandle | null = null;
      if (supportsStreamingFileSave()) {
        try {
          saveHandle = await window.showSaveFilePicker!({ suggestedName: singleFile.name });
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            return;
          }
          showSnackbar(normalizeAdbError(err).message, 'error');
          return;
        }
      } else if (singleFile.size > MAX_MEMORY_DOWNLOAD_BYTES) {
        showSnackbar(t.files.streamFileCapError, 'error');
        return;
      }

      await runTransfer({
        direction: 'download',
        label: singleFile.name,
        destination: saveHandle ? saveHandle.name : singleFile.name,
        totalFiles: 1,
        totalBytes: singleFile.size,
        retryable: !saveHandle,
        runner: async ({ signal, reportProgress }) => {
          await downloadSingleFile(client, singleFile, saveHandle, {
            signal,
            onProgress: reportProgress,
          });
        },
      });
      return;
    }

    if (!supportsStreamingDirectorySave()) {
      showSnackbar(t.files.streamDirUnsupported, 'error');
      return;
    }

    let dirHandle: FileSystemDirectoryHandle;
    try {
      dirHandle = await window.showDirectoryPicker!({ mode: 'readwrite' });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      showSnackbar(normalizeAdbError(err).message, 'error');
      return;
    }

    const label =
      targets.length === 1
        ? (targets[0]?.name ?? 'Folder')
        : fmt(t.files.itemsCount, { count: targets.length });

    await runTransfer({
      direction: 'download',
      label,
      destination: dirHandle.name,
      totalFiles: targets.length,
      totalBytes: targets.reduce((s, item) => s + item.size, 0),
      retryable: false,
      runner: async ({ signal, reportProgress, resolveConflict }) => {
        return downloadEntriesToDirectory(client, targets, dirHandle, {
          signal,
          onProgress: reportProgress,
        }, resolveConflict);
      },
    });
  };

  const handleDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    try {
      const items = await extractDroppedUploadItems(event.dataTransfer);
      if (items.length > 0) {
        await handleUploadItems(items);
      }
    } catch (err) {
      showSnackbar(normalizeAdbError(err).message, 'error');
    }
  };

  const submitCreateFolder = async () => {
    if (!client || busyMutation) return;
    const trimmed = newFolderName.trim();
    if (!validateEntryName(trimmed).valid) {
      showSnackbar(t.files.invalidNameError, 'error');
      return;
    }
    setBusyMutation(true);
    try {
      await createFolder(client, currentPath, trimmed);
      setNewFolderOpen(false);
      setNewFolderName('');
      await loadDirectory(currentPath);
    } catch (err) {
      showSnackbar(normalizeAdbError(err).message, 'error');
    } finally {
      setBusyMutation(false);
    }
  };

  const submitRename = async () => {
    if (!client || !renameTarget) return;
    const trimmed = renameDraft.trim();
    if (!validateEntryName(trimmed).valid) {
      showSnackbar(t.files.invalidNameError, 'error');
      return;
    }
    setBusyMutation(true);
    try {
      await renameEntry(client, renameTarget.path, trimmed);
      setRenameTarget(null);
      setRenameDraft('');
      await loadDirectory(currentPath);
    } catch (err) {
      showSnackbar(normalizeAdbError(err).message, 'error');
    } finally {
      setBusyMutation(false);
    }
  };

  const submitDelete = async () => {
    if (!client || !deleteTargets || deleteTargets.length === 0) return;
    setBusyMutation(true);
    try {
      await deleteEntries(
        client,
        deleteTargets.map((item) => item.path),
      );
      setDeleteTargets(null);
      await loadDirectory(currentPath);
    } catch (err) {
      showSnackbar(normalizeAdbError(err).message, 'error');
    } finally {
      setBusyMutation(false);
    }
  };

  const submitPaste = async () => {
    if (!client || !clipboard || clipboard.entries.length === 0) return;
    setBusyMutation(true);
    try {
      await copyOrMoveEntries(
        client,
        clipboard.mode,
        clipboard.entries.map((item) => item.path),
        currentPath,
      );
      setPasteConfirmOpen(false);
      if (clipboard.mode === 'move') {
        setClipboard(null);
      }
      await loadDirectory(currentPath);
    } catch (err) {
      showSnackbar(normalizeAdbError(err).message, 'error');
    } finally {
      setBusyMutation(false);
    }
  };

  if (!client) {
    return null;
  }

  const deviceSummary =
    [overview?.brand, overview?.model].filter(Boolean).join(' ') || client.transportInfo.serial;
  const outsideSharedStorage = !isWithinSharedStorage(currentPath);
  const allSelected =
    filteredSortedEntries.length > 0 && selectedEntries.length === filteredSortedEntries.length;

  return (
    <div
      className="fm-shell"
      onDragOver={(e) => {
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) {
          setDragActive(false);
        }
      }}
      onDrop={(e) => void handleDrop(e)}
      data-testid="file-manager-page"
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const items = extractInputFiles(e.target.files);
          e.target.value = '';
          void handleUploadItems(items);
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        hidden
        {...({ webkitdirectory: '' } as Record<string, string>)}
        onChange={(e) => {
          const items = extractInputFiles(e.target.files);
          e.target.value = '';
          void handleUploadItems(items);
        }}
      />

      {/* Desktop Action Toolbar (Expressive Split Upload + Surface New Folder + Connected View Toggle) */}
      <div className="fm-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <div className="md-split-btn">
            <Button
              variant="filled"
              size="sm"
              icon="upload"
              className="md-split-btn__primary"
              onClick={() => fileInputRef.current?.click()}
            >
              {t.files.uploadFiles}
            </Button>
            <Button
              variant="tonal"
              size="sm"
              icon="drive_folder_upload"
              className="md-split-btn__secondary"
              onClick={() => folderInputRef.current?.click()}
            >
              {t.files.uploadFolder}
            </Button>
          </div>
          <Button
            variant="surface"
            size="sm"
            icon="create_new_folder"
            aria-label={t.files.newFolder} title={t.files.newFolder}
            onClick={() => {
              setNewFolderName('');
              setNewFolderOpen(true);
            }}
            data-testid="fm-new-folder-btn"
          >
            <span>{t.files.newFolder}</span>
          </Button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <div className="search-field">
            <Icon name="search" size={18} className="search-field__icon" />
            <input
              type="text"
              className="search-field__input"
              placeholder={t.files.searchPlaceholder}
              value={searchQuery}
              onChange={(e) => { setSearchQuery(e.target.value); setSelectedPaths(new Set()); lastClickedIndexRef.current = null; }}
              aria-label={t.files.searchPlaceholder}
            />
            {searchQuery ? (
              <button
                type="button"
                className="search-field__clear"
                aria-label={t.common.clear}
                onClick={() => setSearchQuery('')}
              >
                <Icon name="close" size={16} />
              </button>
            ) : null}
          </div>

          <SegmentedButton
            ariaLabel="View mode"
            value={viewMode}
            tone="tonal"
            onChange={setViewMode}
            options={[
              { value: 'list', label: t.files.viewList, icon: 'view_list' },
              { value: 'grid', label: t.files.viewGrid, icon: 'grid_view' },
            ]}
          />
        </div>
      </div>

      {/* Breadcrumb & Path Bar */}
      <div className="fm-pathbar">
        <IconButton
          icon="arrow_upward"
          label={t.files.upDir}
          disabled={currentPath === '/' || loading}
          onClick={() => void loadDirectory(parentDevicePath(currentPath))}
        />
        <IconButton
          icon="home"
          label={t.files.homeDir}
          disabled={loading}
          onClick={() => void loadDirectory(DEFAULT_STORAGE_ROOT)}
        />
        <IconButton
          icon="refresh"
          label={t.common.refresh}
          disabled={loading}
          onClick={() => void loadDirectory(currentPath)}
        />

        {editingPath ? (
          <form
            style={{ display: 'flex', flex: 1, gap: '6px' }}
            onSubmit={(e) => {
              e.preventDefault();
              setEditingPath(false);
              void loadDirectory(pathDraft || DEFAULT_STORAGE_ROOT);
            }}
          >
            <input
              type="text"
              className="md-input mono"
              style={{ flex: 1, height: '34px' }}
              value={pathDraft}
              autoFocus
              onChange={(e) => setPathDraft(e.target.value)}
              aria-label={t.files.editPathHint}
              onKeyDown={event => { if (event.key === 'Escape') setEditingPath(false); }}
              onBlur={() => setEditingPath(false)}
            />
          </form>
        ) : (
          <div className="fm-breadcrumbs" role="navigation" aria-label="Breadcrumb">
            {breadcrumbs.map((crumb, idx) => {
              const isLast = idx === breadcrumbs.length - 1;
              return (
                <div key={crumb.path} style={{ display: 'inline-flex', alignItems: 'center' }}>
                  {idx > 0 ? <Icon name="chevron_right" size={16} /> : null}
                  <button
                    type="button"
                    className={`fm-crumb ${isLast ? 'fm-crumb--current' : ''}`}
                    onClick={() => void loadDirectory(crumb.path)}
                  >
                    {crumb.label}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        <IconButton
          icon="edit"
          label={t.files.editPathHint}
          size={18}
          onClick={() => {
            setPathDraft(currentPath);
            setEditingPath(true);
          }}
        />
        <span className="chip chip--pill chip--neutral tabular">
          {fmt(t.files.itemsCount, { count: filteredSortedEntries.length })}
        </span>
      </div>

      {outsideSharedStorage ? (
        <div className="notice-banner notice-banner--warning" style={{ borderRadius: 0 }}>
          <Icon name="warning" size={18} filled />
          <span>{t.files.nonSharedWarning}</span>
        </div>
      ) : null}

      {clipboard ? (
        <div
          className="notice-banner notice-banner--info"
          style={{
            borderRadius: 0,
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Icon name={clipboard.mode === 'copy' ? 'content_copy' : 'content_cut'} size={18} />
            <span>
              {fmt(
                clipboard.mode === 'copy'
                  ? t.files.clipboardBannerCopy
                  : t.files.clipboardBannerMove,
                { count: clipboard.entries.length },
              )}
            </span>
          </div>
          <div style={{ display: 'flex', gap: '8px' }}>
            <Button
              variant="filled"
              size="sm"
              icon="content_paste"
              onClick={() => setPasteConfirmOpen(true)}
            >
              {t.files.pasteHere}
            </Button>
            <Button variant="text" size="sm" onClick={() => setClipboard(null)}>
              {t.files.cancelClipboard}
            </Button>
          </div>
        </div>
      ) : null}

      {/* Main Directory Listing Area */}
      <div className="fm-content">
        {loading ? (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '64px',
              gap: '16px',
            }}
          >
            <ExpressiveLoader label={t.common.loading} />
            <span className="md-title-medium">{t.common.loading}</span>
          </div>
        ) : dirError ? (
          <div className="notice-banner notice-banner--error" style={{ margin: '12px 0' }}>
            <Icon name="error" size={20} filled />
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <span>{dirError}</span>
              <div>
                <Button variant="outlined" size="sm" onClick={() => void loadDirectory(currentPath)}>
                  {t.common.retry}
                </Button>
              </div>
            </div>
          </div>
        ) : filteredSortedEntries.length === 0 ? (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '12px',
              padding: '72px 20px',
              color: 'var(--md-sys-color-on-surface-variant)',
            }}
          >
            <ShapeEmblem
              shape="clover4"
              size={68}
              fill="var(--md-sys-color-surface-container-high)"
              color="var(--md-sys-color-on-surface-variant)"
            >
              <Icon name="folder_open" size={30} />
            </ShapeEmblem>
            <p className="md-body-medium" style={{ margin: 0 }}>
              {searchQuery ? t.common.noResults : t.files.emptyDir}
            </p>
          </div>
        ) : viewMode === 'list' ? (
          <table className="fm-table">
            <thead>
              <tr>
                <th style={{ width: '52px' }}>
                  <input
                    type="checkbox"
                    checked={allSelected}
                    aria-label={allSelected ? t.common.deselectAll : t.common.selectAll}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedPaths(new Set(filteredSortedEntries.map((item) => item.path)));
                      } else {
                        setSelectedPaths(new Set());
                      }
                    }}
                  />
                </th>
                <th>
                  <button
                    type="button"
                    className="md-btn md-btn--text md-btn--sm"
                    style={{ padding: 0, height: 'auto', color: 'inherit' }}
                    onClick={() => toggleSort('name')}
                  >
                    {t.files.colName}
                    {sortField === 'name' ? (
                      <Icon name={sortDir === 'asc' ? 'arrow_upward' : 'arrow_downward'} size={15} />
                    ) : null}
                  </button>
                </th>
                <th style={{ width: '120px' }}>
                  <button
                    type="button"
                    className="md-btn md-btn--text md-btn--sm"
                    style={{ padding: 0, height: 'auto', color: 'inherit' }}
                    onClick={() => toggleSort('size')}
                  >
                    {t.files.colSize}
                    {sortField === 'size' ? (
                      <Icon name={sortDir === 'asc' ? 'arrow_upward' : 'arrow_downward'} size={15} />
                    ) : null}
                  </button>
                </th>
                <th className="fm-col-modified" style={{ width: '175px' }}>
                  <button
                    type="button"
                    className="md-btn md-btn--text md-btn--sm"
                    style={{ padding: 0, height: 'auto', color: 'inherit' }}
                    onClick={() => toggleSort('mtime')}
                  >
                    {t.files.colModified}
                    {sortField === 'mtime' ? (
                      <Icon name={sortDir === 'asc' ? 'arrow_upward' : 'arrow_downward'} size={15} />
                    ) : null}
                  </button>
                </th>
                <th className="fm-col-actions" style={{ width: '180px', textAlign: 'right' }}>{t.files.colActions}</th>
              </tr>
            </thead>
            <tbody>
              {filteredSortedEntries.map((entry, idx) => {
                const selected = selectedPaths.has(entry.path);
                const previewable = entry.type === 'file' && isImageFileName(entry.name);
                return (
                  <tr
                    key={entry.path}
                    className={`fm-row ${selected ? 'fm-row--selected' : ''}`}
                    onClick={(e) => handleRowSelect(idx, entry, e)}
                    tabIndex={0}
                    onKeyDown={event => {
                      if (event.target !== event.currentTarget) return;
                      if (event.key === 'Enter') void openEntry(entry);
                      if (event.key === ' ') { event.preventDefault(); toggleCheckbox(entry, idx); }
                    }}
                    onDoubleClick={() => void openEntry(entry)}
                  >
                    <td onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={selected}
                        aria-label={entry.name}
                        onChange={() => toggleCheckbox(entry, idx)}
                      />
                    </td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                        <span className={`fm-icon-badge ${iconBadgeVariant(entry)}`}>
                          <Icon
                            name={iconForEntry(entry)}
                            size={19}
                            filled={entry.type === 'directory'}
                          />
                        </span>
                        <span
                          style={{
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            fontWeight: entry.type === 'directory' ? 620 : 470,
                          }}
                          title={entry.name}
                        >
                          {entry.name}
                        </span>
                      </div>
                    </td>
                    <td className="tabular md-body-small" style={{ color: selected ? 'inherit' : undefined }}>
                      {entry.type === 'directory' ? '—' : formatBytes(entry.size)}
                    </td>
                    <td className="tabular md-body-small fm-col-modified" style={{ color: selected ? 'inherit' : undefined }}>
                      {formatTimestamp(entry.mtime, locale)}
                    </td>
                    <td className="fm-col-actions" style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '2px' }}>
                        {previewable ? (
                          <IconButton
                            icon="visibility"
                            label={t.files.previewTitle}
                            size={18}
                            onClick={() => void openImagePreview(entry)}
                          />
                        ) : null}
                        <IconButton
                          icon="download"
                          label={t.files.download}
                          size={18}
                          onClick={() => void handleDownloadTargets([entry])}
                        />
                        <IconButton
                          icon="edit"
                          label={t.files.rename}
                          size={18}
                          onClick={() => {
                            setRenameTarget(entry);
                            setRenameDraft(entry.name);
                          }}
                        />
                        <IconButton
                          icon="delete"
                          label={t.files.delete}
                          size={18}
                          onClick={() => setDeleteTargets([entry])}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <div className="fm-grid">
            {filteredSortedEntries.map((entry, idx) => {
              const selected = selectedPaths.has(entry.path);
              return (
                <div
                  key={entry.path}
                  className={`fm-grid-item ${selected ? 'fm-grid-item--selected' : ''}`}
                  onClick={(e) => handleRowSelect(idx, entry, e)}
                  onDoubleClick={() => void openEntry(entry)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === ' ') { e.preventDefault(); toggleCheckbox(entry, idx); }
                    if (e.key === 'Enter') {
                      void openEntry(entry);
                    }
                  }}
                >
                  <input type="checkbox" className="fm-grid-check" aria-label={entry.name}
                    checked={selected} onClick={event => event.stopPropagation()} onChange={() => toggleCheckbox(entry, idx)} />
                  <span
                    className={`fm-icon-badge ${iconBadgeVariant(entry)}`}
                    style={{ width: '52px', height: '52px', borderRadius: 'var(--md-sys-shape-corner-large)' }}
                  >
                    <Icon
                      name={iconForEntry(entry)}
                      size={28}
                      filled={entry.type === 'directory'}
                    />
                  </span>
                  <span
                    className="md-body-small"
                    style={{
                      color: 'inherit',
                      fontWeight: entry.type === 'directory' ? 620 : 500,
                      width: '100%',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                    title={entry.name}
                  >
                    {entry.name}
                  </span>
                  <span className="md-label-small tabular" style={{ opacity: 0.78 }}>
                    {entry.type === 'directory' ? 'DIR' : formatBytes(entry.size)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Official M3 Expressive Floating Vibrant Toolbar + Offset Delete Orbiter (zero layout shift!) */}
      {selectedEntries.length > 0 ? (
        <div className="m3-floating-toolbar-dock" data-testid="fm-selection-bar">
          <div className="m3-floating-toolbar">
            <IconButton
              icon="close"
              label={t.common.deselectAll}
              size={18}
              onClick={() => setSelectedPaths(new Set())}
              style={{ color: 'inherit' }}
            />
            <strong className="md-label-large m3-floating-toolbar__count">
              <span>{fmt(t.files.selectedCount, { count: selectedEntries.length })}</span>
              <span className="selection-count-short">{selectedEntries.length}</span>
            </strong>
            <Button
              variant="filled"
              size="sm"
              icon="download"
              aria-label={t.files.download}
              onClick={() => void handleDownloadTargets(selectedEntries)}
            >
              <span className="m3-floating-toolbar__btn-text">{t.files.download}</span>
            </Button>
            <IconButton
              icon="content_copy"
              label={t.files.copy}
              size={19}
              onClick={() => { setClipboard({ mode: 'copy', entries: selectedEntries }); setSelectedPaths(new Set()); }}
              style={{ color: 'inherit' }}
            />
            <IconButton
              icon="drive_file_move"
              label={t.files.move}
              size={19}
              onClick={() => { setClipboard({ mode: 'move', entries: selectedEntries }); setSelectedPaths(new Set()); }}
              style={{ color: 'inherit' }}
            />
            {selectedEntries.length === 1 && selectedEntries[0] ? (
              <IconButton
                icon="edit"
                label={t.files.rename}
                size={19}
                onClick={() => {
                  const target = selectedEntries[0]!;
                  setRenameTarget(target);
                  setRenameDraft(target.name);
                }}
                style={{ color: 'inherit' }}
              />
            ) : null}
          </div>

          <button
            type="button"
            className="m3-floating-orbiter"
            aria-label={t.files.delete}
            title={t.files.delete}
            onClick={() => setDeleteTargets(selectedEntries)}
          >
            <Icon name="delete" size={20} filled />
            <span className="m3-floating-orbiter__label">{t.files.delete}</span>
          </button>
        </div>
      ) : null}

      {/* Drag & Drop Overlay */}
      {dragActive ? (
        <div className="fm-drop-overlay">
          <ShapeEmblem
            shape="cookie12"
            size={84}
            fill="var(--md-sys-color-primary)"
            color="var(--md-sys-color-on-primary)"
          >
            <Icon name="cloud_upload" size={38} filled />
          </ShapeEmblem>
          <strong className="md-headline-small">{t.files.dropOverlayTitle}</strong>
          <span className="md-body-small" style={{ color: 'inherit' }}>
            {t.files.dropOverlaySub}
          </span>
          <span className="chip chip--pill mono" style={{ background: 'color-mix(in srgb, var(--md-sys-color-primary) 18%, transparent)', color: 'inherit' }}>
            {currentPath}
          </span>
        </div>
      ) : null}

      {/* Dialogs */}
      <Dialog
        open={newFolderOpen}
        title={t.files.newFolderTitle}
        icon="create_new_folder"
        onClose={() => !busyMutation && setNewFolderOpen(false)}
        footer={
          <>
            <Button variant="text" disabled={busyMutation} onClick={() => setNewFolderOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button
              variant="filled"
              disabled={busyMutation || !validateEntryName(newFolderName.trim()).valid}
              onClick={() => void submitCreateFolder()}
            >
              {t.common.confirm}
            </Button>
          </>
        }
      >
        <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <span className="md-label-large">{t.files.newFolderLabel}</span>
          <input
            type="text"
            className="md-input"
            value={newFolderName}
            autoFocus
            onChange={(e) => setNewFolderName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && validateEntryName(newFolderName.trim()).valid) {
                void submitCreateFolder();
              }
            }}
          />
        </label>
        {validateEntryName(newFolderName.trim()).valid ? (
          <CommandPreview command={previewCreateFolderCommand(currentPath, newFolderName.trim())} />
        ) : null}
      </Dialog>

      <Dialog
        open={Boolean(renameTarget)}
        title={t.files.renameTitle}
        icon="edit"
        onClose={() => !busyMutation && setRenameTarget(null)}
        footer={
          <>
            <Button variant="text" disabled={busyMutation} onClick={() => setRenameTarget(null)}>
              {t.common.cancel}
            </Button>
            <Button
              variant="filled"
              disabled={
                busyMutation ||
                !renameTarget ||
                !validateEntryName(renameDraft.trim()).valid ||
                renameDraft.trim() === renameTarget.name
              }
              onClick={() => void submitRename()}
            >
              {t.common.confirm}
            </Button>
          </>
        }
      >
        <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <span className="md-label-large">{t.files.renameLabel}</span>
          <input
            type="text"
            className="md-input"
            value={renameDraft}
            autoFocus
            onChange={(e) => setRenameDraft(e.target.value)}
          />
        </label>
        {renameTarget && validateEntryName(renameDraft.trim()).valid ? (
          <CommandPreview command={previewRenameCommand(renameTarget.path, renameDraft.trim())} />
        ) : null}
      </Dialog>

      <Dialog
        open={Boolean(deleteTargets)}
        title={t.files.deleteTitle}
        icon="delete_forever"
        onClose={() => !busyMutation && setDeleteTargets(null)}
        footer={
          <>
            <Button variant="text" disabled={busyMutation} onClick={() => setDeleteTargets(null)}>
              {t.common.cancel}
            </Button>
            <Button variant="danger" disabled={busyMutation} onClick={() => void submitDelete()}>
              {t.files.delete}
            </Button>
          </>
        }
      >
        <div className="notice-banner notice-banner--error">
          <Icon name="warning" size={18} filled />
          <span>{t.files.deleteWarning}</span>
        </div>
        <div className="md-body-small">
          <strong>{t.common.targetDevice}:</strong> {deviceSummary}
        </div>
        {deleteTargets ? (
          <CommandPreview command={previewDeleteCommand(deleteTargets.map((item) => item.path))} />
        ) : null}
      </Dialog>

      <Dialog
        open={pasteConfirmOpen && Boolean(clipboard)}
        title={t.files.pasteConfirmTitle}
        icon={clipboard?.mode === 'copy' ? 'content_copy' : 'drive_file_move'}
        onClose={() => !busyMutation && setPasteConfirmOpen(false)}
        footer={
          <>
            <Button variant="text" disabled={busyMutation} onClick={() => setPasteConfirmOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button variant="filled" disabled={busyMutation} onClick={() => void submitPaste()}>
              {t.common.confirm}
            </Button>
          </>
        }
      >
        <p className="md-body-medium" style={{ margin: 0 }}>
          {clipboard?.mode === 'copy' ? t.files.pasteConfirmCopy : t.files.pasteConfirmMove}{' '}
          <code className="mono">{currentPath}</code>
        </p>
        {clipboard ? (
          <CommandPreview
            command={previewCopyOrMoveCommand(
              clipboard.mode,
              clipboard.entries.map((item) => item.path),
              currentPath,
            )}
          />
        ) : null}
      </Dialog>

      <Dialog
        open={Boolean(previewEntry)}
        title={previewEntry ? `${t.files.previewTitle} — ${previewEntry.name}` : t.files.previewTitle}
        icon="image"
        wide
        onClose={closeImagePreview}
        footer={
          <>
            {previewEntry ? (
              <Button
                variant="tonal"
                icon="download"
                onClick={() => void handleDownloadTargets([previewEntry])}
              >
                {t.files.download}
              </Button>
            ) : null}
            <Button variant="filled" onClick={closeImagePreview}>
              {t.common.close}
            </Button>
          </>
        }
      >
        {previewLoading ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '14px', padding: '44px' }}>
            <ExpressiveLoader label={t.files.previewLoading} />
            <span className="md-body-medium">{t.files.previewLoading}</span>
          </div>
        ) : previewError ? (
          <div className="notice-banner notice-banner--warning">
            <Icon name="info" size={20} />
            <span>{previewError}</span>
          </div>
        ) : previewUrl ? (
          <div
            style={{
              display: 'flex',
              justifyContent: 'center',
              background: 'var(--md-sys-color-surface-container-lowest)',
              borderRadius: 'var(--md-sys-shape-corner-large-increased)',
              padding: '14px',
            }}
          >
            <img
              src={previewUrl}
              onError={() => setPreviewError(t.common.unavailable)}
              alt={previewEntry?.name ?? ''}
              style={{ maxWidth: '100%', maxHeight: '60vh', objectFit: 'contain', borderRadius: '12px' }}
            />
          </div>
        ) : null}
      </Dialog>

    </div>
  );
}
