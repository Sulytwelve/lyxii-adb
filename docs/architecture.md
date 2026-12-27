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

The connection attempt has its own abort controller. After authentication the client owns a unique `sessionId`, USB listener, disconnect promise and cancellation signal. Generation checks prevent stale attempts and overview responses from replacing an active session. User-scoped screens are keyed to the selected Android user. If the user ID is unknown, app and telemetry actions are unavailable.

The workspace and transfer provider are remounted when the session changes. Navigation within a session preserves the queue and its conflict dialog. Disconnect aborts pending transfers and discards retries. Some device operations can already be committed by the time cancellation arrives.

The credential store serializes local changes and waits for IndexedDB writes to complete. The session setting checks for the presence of a saved record without fetching private key bytes. See [SECURITY.md](../SECURITY.md) for the profile and tab boundaries.

## Streaming file transfer

- Uploads use `File.stream()` or chunked Blob slices, a byte-counting stream and Tango Sync. A temporary sibling is checked for size before rename. Conflicts support skip, overwrite or keep both. Directory metadata and browser handles remain in memory during a batch.
- Downloads use writable file handles or a directory picker. The reader waits for each write and rejects changed sizes before closing. The memory fallback is limited to one file of up to 128 MiB. Image previews use a separate 16 MiB encoded limit and revoke their Blob URLs.
- APK installation streams through `pm install-create`, `install-write` and `install-commit`. Abandonment is best effort. Cancellation is unavailable during commit.
- The application requests a package inventory for one user and verifies changes against a fresh query. Empty or denied responses that cannot establish state are errors. Shizuku inspection is a separate owner-profile operation.

## Material 3 Expressive Design System

The interface uses CSS tokens, React components and browser-native dialogs and popovers. The device workspace uses a rail and a rounded canvas above 760 CSS pixels. Narrow layouts use the bottom navigation, with a separate contextual toolbar. A sixth destination activates the overflow menu. The order in `NavigationRail.tsx` determines which four remain immediately visible. The workspace container also responds to the rail's expanded width.

Design references include [Google Design’s Expressive research](https://design.google/library/expressive-material-design-google-research) and [adaptive navigation](https://developer.android.com/develop/ui/compose/layouts/adaptive/build-adaptive-navigation).

- Full light/dark/system tonal surface hierarchy (`surface-container-lowest` through `surface-container-highest`).
- Finite radii on spring-animated controls and a stable scrollbar gutter on scrolling pages.
- Spring motion and a reduced-motion mode.
- Self-hosted variable fonts (`Roboto Flex`, `JetBrains Mono`, `Material Symbols Rounded`) bundled locally. Run `uv run scripts/subset-icons.py` after adding icon literals.
