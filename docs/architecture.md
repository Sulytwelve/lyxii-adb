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
│   ├── parsers.ts            # Pure parsers for Android overview, package & Shizuku outputs
│   ├── archive/
│   │   ├── zip-reader.ts     # Random-access streaming ZIP/ZIP64 reader (native deflate-raw, zip-slip/bomb/CRC guards)
│   │   ├── axml-parser.ts    # Pure TypeScript binary AndroidManifest.xml (ResXMLTree) parser
│   │   └── bundle-analyzer.ts# APK/APKS/XAPK/APKM analyzer & deterministic ABI/DPI/locale/SDK split matcher
│   ├── parsers/
│   │   └── inspector-parsers.ts # Pure raw parsers & deterministic protocol math for Raw Device Inspector
│   └── services/
│       ├── overview.ts       # Read-only hardware, OS, memory, storage & battery queries
│       ├── files.ts          # ADB Sync streaming upload/download, DnD tree traversal, safe ops
│       ├── packages.ts       # User-scoped package inventory, verified actions, single/split APK install
│       ├── installer.ts      # Streaming bundle installer (APK/APKS/XAPK/APKM), diagnostics & XAPK OBB sync
│       ├── inspector.ts      # Lazy-loaded batched read-only Raw Device Inspector & redacted export
│       ├── telemetry.ts      # Exact-match scanner & OEM protection detection
│       └── shizuku.ts        # Version inspection, starter binary/script discovery & verification
├── utils/
│   ├── format.ts             # Deterministic byte/speed/time/hex formatters
│   └── id-converter.ts       # Pure BigInt 64-bit & 128-bit identifier converter (offline capable)
├── rules/
│   ├── schema.ts             # Versioned telemetry catalog schema
│   └── telemetry-rules.ts    # Static, auditable exact-package ruleset
├── state/                    # React contexts: theme, snackbar, adb session, transfer center
├── i18n/                     # Unified zh-CN and en dictionaries
├── components/               # Bespoke Material 3 Expressive primitives & shell chrome
└── features/                 # Overview, Details (Raw Inspector), File Manager, Telemetry, Shizuku, App Manager
```

## Session Isolation & Disconnect Safety

The connection attempt has its own abort controller. After authentication the client owns a unique `sessionId`, USB listener, disconnect promise and cancellation signal. Generation checks prevent stale attempts and overview responses from replacing an active session. User-scoped screens are keyed to the selected Android user. If the user ID is unknown, app and telemetry actions are unavailable.

The workspace and transfer provider are remounted when the session changes. Navigation within a session preserves the queue and its conflict dialog. Disconnect aborts pending transfers and discards retries. Some device operations can already be committed by the time cancellation arrives.

The credential store serializes local changes and waits for IndexedDB writes to complete. The session setting checks for the presence of a saved record without fetching private key bytes. See [SECURITY.md](../SECURITY.md) for the profile and tab boundaries.

## Streaming file transfer

- Uploads use `File.stream()` or chunked Blob slices, a byte-counting stream and Tango Sync. A temporary sibling is checked for size before rename. Conflicts support skip, overwrite or keep both. Directory metadata and browser handles remain in memory during a batch.
- Downloads use writable file handles or a directory picker. The reader waits for each write and rejects changed sizes before closing. The memory fallback is limited to one file of up to 128 MiB. Image previews use a separate 16 MiB encoded limit and revoke their Blob URLs.
- Package installation supports single/multi `.apk` files and standard ZIP `.apks`, `.xapk`, and `.apkm` bundles (`.aab` and legacy encrypted `.apkm` are rejected). `StreamingZipReader` reads only the EOCD and Central Directory up front, inspects `STORE`-packed inner APKs via zero-copy `Blob.slice()`, and streams selected compatible splits through native `DecompressionStream('deflate-raw')` into `pm install-create`, `pm install-write`, and `pm install-commit` with bounded zip-bomb and CRC-32 checks. Abandonment is best effort on error or cancellation before commit. Optional `.xapk` OBB files stream via staged atomic Sync writes after APK commit, with Overwrite / Skip / Cancel conflict handling only (no auto-rename).
- Raw Device Inspector (`DeviceDetailsPage`) loads 7 read-only ADB groups lazily per tab plus an offline `BigInt` 64/128-bit converter. It uses a 5-state provenance model (`raw`, `derived`, `restricted`, `unsupported`, `error`), maintains zero hardware model lookup databases, masks sensitive identifiers by default in memory only, and redacts exports unless explicitly opted in.
- The application requests a package inventory for one user and verifies changes against a fresh query. Empty or denied responses that cannot establish state are errors. Shizuku inspection is a separate owner-profile operation.

## Material 3 Expressive Design System

The interface uses CSS tokens, React components and browser-native dialogs and popovers. The device workspace uses a rail and a rounded canvas above 760 CSS pixels, with `Device details` as the 6th desktop rail destination. Narrow layouts (`<= 760px`) keep the bottom navigation bar strictly at 5 destinations and enter `Device details` from the Overview Hero with an explicit return control. The workspace container also responds to the rail's expanded width.

Design references include [Google Design’s Expressive research](https://design.google/library/expressive-material-design-google-research) and [adaptive navigation](https://developer.android.com/develop/ui/compose/layouts/adaptive/build-adaptive-navigation).

- Full light/dark/system tonal surface hierarchy (`surface-container-lowest` through `surface-container-highest`).
- Finite radii on spring-animated controls and a stable scrollbar gutter on scrolling pages.
- Spring motion and a reduced-motion mode.
- Self-hosted variable fonts (`Roboto Flex`, `JetBrains Mono`, `Material Symbols Rounded`) bundled locally. Run `uv run scripts/subset-icons.py` after adding icon literals.
