# Lyxii ADB

[简体中文](./README.md) · **English**

Lyxii ADB is an open-source, privacy-first browser Android USB device manager built with **TypeScript (Strict Mode)**, **Tango ADB**, and **Material 3 Expressive**, designed for pure static deployment on Cloudflare Pages (`adb.lyxii.dev`).

> Zero backend servers, zero databases, zero accounts, zero local ADB binaries or bridges, zero Android helper apps, zero third-party runtime CDNs, and zero analytics. All device communication occurs directly between your browser and Android device over local WebUSB.

## Features

- **WebUSB ADB Connection & Authentication**: Native in-browser USB device selection, 2048-bit RSA authentication, phone approval guidance, unexpected USB unplug handling, safe device switching with session isolation, USB interface-busy detection, and platform troubleshooting.
- **Controlled RSA Key Management**: Session-only in-memory keys by default; opt-in local IndexedDB persistence; explicit one-click browser key clearing clearly distinguished from revoking USB debugging trust on Android.
- **Read-Only Device Overview**: Performs strictly read-only queries after connect to display manufacturer/brand/model, Android version & API level, build ID, security patch, CPU ABIs, RAM, shared storage, battery metrics, and ADB transport session state. Supports quick drag-and-drop uploads directly into `/sdcard/Download/Lyxii_ADB/` (created only once you start an upload).
- **Streaming File Manager & Transfer Center**: Opens `/sdcard` by default with interactive breadcrumbs and editable path bar, list/grid views, sorting, directory search, multi-select, streaming file & recursive folder upload/download, create folder, rename, copy, move, delete, and bounded image preview (≤ 16 MiB). Prioritizes the File System Access API for streaming-to-disk downloads and always prompts before overwriting duplicate names (Overwrite / Skip / Keep both).
- **Auditable OEM Telemetry Component Manager**: Uses a curated, versioned, exact-package-name ruleset (referencing [TelemetryCleaner](https://github.com/Eynnzerr/TelemetryCleaner) and public empirical reports). Strictly no keyword heuristics, no AI risk scoring, and no automated bulk deletion. Supports independent cross-vendor checks, explicit Android user targeting, ADB command preview, post-action state verification, and targeted ROM-protection notices for OPPO / OnePlus / realme / vivo / iQOO devices.
- **Shizuku One-Click Starter**: Inspects `moe.shizuku.privileged.api` installation, version metadata, and available starter paths (`libshizuku.so` on Shizuku v13.5+ vs legacy `start.sh`), executes the selected command via USB ADB, shows real stdout/stderr/exit code, and checks `shizuku_server` process status.
- **App Manager**: Categorizes User, System, Disabled, and Uninstalled preinstalled packages; supports single and Split APK streaming installs (`pm install-create` / `install-write` / `install-commit`), APK extraction via ADB Sync, disable/enable, user-space uninstall, and preinstalled APK restoration with extra confirmation for system apps.

## Browser Compatibility

- Requires a modern desktop Chromium browser (Chrome, Edge, Brave, Vivaldi, Opera) with **WebUSB**, **Web Streams**, and **Web Crypto** support over HTTPS or `localhost`.
- Streaming large file and folder downloads use the Chromium **File System Access API** (`showSaveFilePicker` / `showDirectoryPicker`). When unavailable, single-file downloads enforce a 128 MiB in-memory cap rather than risking tab OOM.
- Firefox and Safari do not currently ship WebUSB.

See [docs/device-compatibility.md](./docs/device-compatibility.md) for Windows drivers, Linux udev rules, and OEM quirks.

## Local Development

Prerequisites: Node.js 22+ and pnpm 10+.

```bash
pnpm install
pnpm dev            # Local development server
pnpm dev:mock       # Isolated test-harness mock mode (excluded from production builds)
pnpm typecheck      # Strict TypeScript check
pnpm test           # Unit tests (Vitest)
pnpm test:e2e       # End-to-end browser verification (Playwright)
pnpm build          # Production static bundle in dist/
```

## Cloudflare Pages Deployment

Lyxii ADB builds to a purely static bundle (`dist/`):

- **Build command**: `pnpm build`
- **Build output directory**: `dist`
- **Security headers**: `public/_headers` is copied into `dist/_headers` with strict CSP, `Permissions-Policy: usb=(self), ...`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer`.

## Documentation & Notices

- [SECURITY.md](./SECURITY.md) — Security model, CSP/Permissions-Policy rationale, and boundaries.
- [docs/architecture.md](./docs/architecture.md) — Layered architecture, session isolation, and streaming design.
- [docs/device-compatibility.md](./docs/device-compatibility.md) — Browser matrix, drivers, and OEM specifics.
- [docs/telemetry-rules.md](./docs/telemetry-rules.md) — Auditable rule schema and verification guidelines.
- [CONTRIBUTING.md](./CONTRIBUTING.md) — Contribution workflow and rule submission checklist.
- [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) — Dependency, font, and ruleset attributions.

## Known Limitations

- First release supports USB ADB only (no wireless ADB, TCP 5555, mDNS, or local WebSocket bridge).
- Does not implement Shizuku Binder proxying, Dhizuku proxying, Device Owner provisioning, root elevation, or OEM ROM protection bypasses.
- ADB grants elevated device capabilities; accidental deletion or system package changes can cause data loss or system instability. Always review the device, Android user ID, and command preview before confirming.

## License

Licensed under **BSD-2-Clause**. See [LICENSE](./LICENSE).
