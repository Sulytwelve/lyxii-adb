# Lyxii ADB Architecture

## Layered Module Design

Lyxii ADB separates hardware transport, ADB protocol execution, domain business logic, auditable rules data, and UI rendering:

```text
src/
├── adb/
│   ├── types.ts              # Shared immutable domain types & DeviceClient interface
│   ├── errors.ts             # Unified typed AdbAppError & WebUSB/Sync error normalization
│   ├── shell-escape.ts       # POSIX escaping, path normalization, package & UID validators
│   ├── credential-store.ts   # Dual-mode WebCrypto RSA store (session memory default / opt-in IndexedDB)
│   ├── client.ts             # Real Tango ADB + WebUSB client (AdbDaemonTransport + AdbSync)
│   ├── mock-client.ts        # Isolated test-only mock (dead-code-eliminated from prod builds)
│   ├── parsers.ts            # Pure parsers for Android system outputs
│   └── services/
│       ├── overview.ts       # Read-only hardware, OS, memory, storage & battery queries
│       ├── files.ts          # ADB Sync streaming upload/download, DnD tree traversal, safe ops
│       ├── packages.ts       # User-scoped package inventory, verified actions, Split APK streaming install
│       ├── telemetry.ts      # Exact-match scanner & OEM protection detection
│       └── shizuku.ts        # Version inspection, starter binary/script discovery & verification
├── rules/
│   ├── schema.ts             # Versioned telemetry catalog schema
│   └── telemetry-rules.ts    # Static, auditable exact-package ruleset
├── state/                    # React contexts: theme, snackbar, adb session, transfer center
├── i18n/                     # Unified zh-CN and en dictionaries
├── components/               # Bespoke Material 3 Expressive primitives & shell chrome
└── features/                 # Overview, File Manager, Telemetry, Shizuku, App Manager views
```

## Session Isolation & Disconnect Safety

Each active device connection owns:
- A unique `sessionId` and React generation counter (`generationRef`) inside `AdbProvider`.
- A session-scoped `AbortController` inside `TangoAdbDeviceClient` wired to both `adb.disconnected` and `navigator.usb`'s `disconnect` event.

When a USB cable is unplugged or the user switches devices:
1. All in-flight shell processes and ADB Sync streams are aborted immediately.
2. Any pending async responses from the prior session are discarded via generation checks so stale data never touches the new device's UI or triggers commands against the wrong phone.
3. Active transfer tasks in `TransferProvider` bound to the old `sessionId` are cancelled and cannot be retried against a different session.

## Streaming File Transfer Architecture

- **Uploads**: `File.stream()` (with chunked `Blob.slice` fallback) pipes through a byte-counting `ReadableStream` directly into `AdbSync.write()`, avoiding loading large files into RAM. Directory drops use `webkitGetAsEntry()` recursively and check existing filenames per directory before writing, prompting for Overwrite / Skip / Keep both.
- **Downloads**:
  - Single files prefer the Chromium File System Access API (`window.showSaveFilePicker`) to stream chunks straight from `AdbSync.read()` to disk via `FileSystemWritableFileStream`.
  - Multiple files and recursive directories use `window.showDirectoryPicker` to mirror the directory hierarchy directly onto disk.
  - If a browser lacks File System Access streaming, single-file Blob fallback is explicitly capped at `128 MiB` (`MAX_MEMORY_DOWNLOAD_BYTES`), preventing silent tab crashes.
- **APK / Split APK Installation**: Streams one or multiple `.apk` files through `pm install-create`, `pm install-write -S <size> <session> <split> -` (via subprocess stdin), and `pm install-commit`, abandoning the session on failure or cancellation.

## Material 3 Expressive Design System

Because `@material/web` entered maintenance mode in mid-2024 without Material 3 Expressive support, Lyxii ADB implements its own lightweight CSS token and React component layer (`src/styles/tokens.css`, `base.css`, `components.css`):
- Full light/dark/system tonal surface hierarchy (`surface-container-lowest` through `surface-container-highest`).
- 10-step Material 3 Expressive corner scale (including `20px`, `32px`, `48px`, `9999px`) with press-state shape morphing.
- Spring-physics motion curves with complete `@media (prefers-reduced-motion: reduce)` degradation.
- Self-hosted variable fonts (`Roboto Flex`, `JetBrains Mono`, `Material Symbols Rounded`) with zero external network requests.
