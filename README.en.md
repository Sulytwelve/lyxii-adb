# Lyxii ADB

[简体中文](./README.md) · **English**

Lyxii ADB is a Web ADB tool for Android debugging and device management by [sulytwelve · Lyxii](https://lyxii.dev/). Open [adb.lyxii.dev](https://adb.lyxii.dev/) and connect via WebUSB to transfer files, install APKs, run ADB Shell or start Shizuku. It uses TypeScript, Tango ADB and Material 3 Expressive. See [SECURITY.md](./SECURITY.md) and [docs/device-compatibility.md](./docs/device-compatibility.md).

Check the origin before approving USB debugging. The static host serves the page, scripts and fonts. Device communication stays between the browser and phone. The app has no device backend, account, analytics, remote runtime scripts or local ADB bridge. The host still handles normal web requests. External links open other sites.

## Features

- **WebUSB ADB Connection & Authentication**: Native in-browser USB device selection, 2048-bit RSA authentication, phone approval guidance, unexpected USB unplug handling, safe device switching with session isolation, USB interface-busy detection, and platform troubleshooting.
- **Controlled RSA Key Management**: Session-only in-memory keys by default; opt-in unencrypted IndexedDB storage on this origin; explicit one-click browser key clearing clearly distinguished from revoking USB debugging trust on Android.
- **Read-Only Device Overview & Raw Device Inspector**: Overview runs strictly read-only queries and supports quick drag-and-drop uploads into `/sdcard/Download/Lyxii_ADB/`. The standalone **Device details** page lazily inspects Identifiers, System, Chip & Display, Memory & Mounts, Battery & Thermal, Network & Bluetooth, Camera & Sensors, plus an offline `BigInt` 64/128-bit ID converter. It strictly separates Raw, Derived, Restricted, Unavailable, and Read-Error states, uses zero hardware model mapping databases, masks sensitive IDs in memory only with redacted-by-default exports, shows raw ADB command provenance, provides a bare external link to Google Uncertified Device Registration, and offers an explicit user-triggered Bluetooth settings shortcut.
- **Interactive ADB terminal**. Open it from the desktop rail or from Overview on small screens. Start explicitly and type Android shell commands such as `pwd`. The shell stays live across sections and clears on exit or disconnect. The eight built-in queries include `top` and `logcat`, which can be interrupted with Ctrl+C. At a shell prompt, presets and reviewed pastes insert one line for you to submit with Enter. Shell commands can modify device data directly. GUI confirmations and Android user selection do not apply.
- **Streaming File Manager & Transfer Center**: Opens `/sdcard` by default with interactive breadcrumbs and editable path bar, list/grid views, sorting, directory search, multi-select, streaming file & recursive folder upload/download, create folder, rename, copy, move, delete, and bounded image preview (≤ 16 MiB). Prioritizes the File System Access API for streaming-to-disk downloads and prompts for conflicts during uploads and directory saves. A single Save As uses the native picker.
- **Auditable OEM Telemetry Component Manager**: Uses a curated, versioned, exact-package-name ruleset (referencing [TelemetryCleaner](https://github.com/Eynnzerr/TelemetryCleaner) and public empirical reports). Strictly no keyword heuristics, no AI risk scoring, and no automated bulk deletion. Supports independent cross-vendor checks, explicit Android user targeting, ADB command preview, post-action state verification, and targeted ROM-protection notices for OPPO / OnePlus / realme / vivo / iQOO devices.
- **Shizuku and compatible services**. Select Shizuku, Shizuku-Next, MonetSU, Stellar or Shevery to inspect the installed manager for user 0. Review the USB command and start it to see output and process status. The original Shizuku option also supports a separately confirmed legacy `start.sh`. Shizuku and Next share a package ID. Both use the same process name as Shevery. Verify activation in the installed app.
- **App Manager & Bundle Installer**: Categorizes User, System, Disabled, and Uninstalled preinstalled packages; supports streaming installs of `.apk`, multi-split `.apk`, `.apks`, `.xapk`, and standard ZIP `.apkm` bundles (with ABI/DPI/locale/SDK compatibility filtering, pre-install review, command preview, automatic `pm install-abandon` cleanup, `INSTALL_FAILED_*` diagnostics, and optional streaming `.xapk` OBB transfer with Overwrite / Skip / Cancel conflict prompts; `.aab` and legacy encrypted `.apkm` are unsupported), APK extraction via ADB Sync, disable/enable, user-space uninstall, and preinstalled APK restoration with extra confirmation for system apps.

## Browser Compatibility

- Requires a recent desktop Chromium browser with **WebUSB**, **Web Streams**, and **Web Crypto** support over HTTPS or `localhost`.
- Streaming large file and folder downloads use the Chromium **File System Access API** (`showSaveFilePicker` / `showDirectoryPicker`). When unavailable, single-file downloads enforce a 128 MiB in-memory cap rather than risking tab OOM.
- Firefox and Safari do not currently ship WebUSB.

See [docs/device-compatibility.md](./docs/device-compatibility.md) for Windows drivers, Linux udev rules, and OEM quirks.

## Local Development

Tested with Node.js 26 and pnpm 12. Run `pnpm exec playwright install chromium` once for browser tests. Stop the project’s Vite server before running the test suite.

```bash
pnpm install --frozen-lockfile
pnpm dev            # Local development server
pnpm dev:mock       # Isolated test-harness mock mode (excluded from production builds)
pnpm typecheck      # Strict TypeScript check
pnpm test           # Unit tests (Vitest)
pnpm test:e2e       # End-to-end browser verification (Playwright)
pnpm build          # Production static bundle in dist/
pnpm test:production # Build and check CSP, mock exclusion, requests and performance
pnpm test:device     # Opt in separately with desktop Chrome and a test phone
pnpm test:device:shell # Optional read-only interactive PTY check with the same approval
```

Regular tests have no device access. The optional device script waits for manual USB selection and Android approval. It reads the overview, file listing, rule matches, Shizuku status, app list and device details, then disconnects and checks handle release. The separate shell check reads the overview and Android version, interrupts a short sleep, prints fixed markers and checks navigation, exit and USB release. Neither check saves screenshots, traces or raw device output. Android may remember debugging trust if you choose to allow it.

After adding icon literals, run `uv run scripts/subset-icons.py`. After dependency changes run `pnpm notices` and review `public/notices.txt`. Use a dedicated origin, restrict previews and disable script injection and analytics.

## Cloudflare Pages Deployment

Git deployments include the static bundle and a Pages Function for format selection on `/` only. All homepage requests count toward the Functions quota. Static-only hosting of `dist/` retains the app and direct document URLs without homepage negotiation.

- **Build command**: `pnpm build`
- **Build output directory**: `dist`
- **Security headers**: `public/_headers` is copied into `dist/_headers` with strict CSP, `Permissions-Policy: usb=(self), ...`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer`.

## Documentation & Notices

[llms.txt](https://adb.lyxii.dev/llms.txt) links to the [English](https://adb.lyxii.dev/markdown/en/index.md) and [Chinese](https://adb.lyxii.dev/markdown/index.md) guides. The build combines `docs/web-adb.*.md` with the current public telemetry catalog. No device data is included.

The homepage defaults to HTML. Explicitly request `Accept: text/markdown` with a weight at least as high as HTML to receive Markdown. Add `Accept-Language: en` for English. The default guide is Chinese.

- [SECURITY.md](./SECURITY.md) — Security model, CSP/Permissions-Policy rationale, and boundaries.
- [docs/architecture.md](./docs/architecture.md) — Layered architecture, session isolation, and streaming design.
- [docs/device-compatibility.md](./docs/device-compatibility.md) — Browser matrix, drivers, and OEM specifics.
- [docs/telemetry-rules.md](./docs/telemetry-rules.md) — Auditable rule schema and verification guidelines.
- [CONTRIBUTING.md](./CONTRIBUTING.md) — Contribution workflow and rule submission checklist.
- [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) — Dependency, font, and ruleset attributions.

## Known Limitations

- Read-only device checks used desktop Chrome on Windows and Android 12. Other browsers, OTG, secondary profiles and changes to phones require separate tests.
- Switching to session mode deletes the saved key copy. Clearing keys cannot end active connections, clear other tabs’ memory or revoke phone-side trust.
- Uploads stage a sibling file before a size check and rename. Disconnects may leave `.lyxii-*.part` files. Batch operations can partially complete. Pickers omit empty upload directories. Recursive downloads stop at links or special files. Concurrent path changes can race checks.
- The 16 MiB preview cap applies to encoded bytes. Decoding may consume more memory. Directory metadata scales with entry count. Ambiguous legacy Sync errors block writes.
- A brand or package match does not establish data collection. Restoring a system APK cannot recover deleted app data. The legacy Shizuku script is in shared storage. Cancel if you cannot trust its contents.

- First release supports USB ADB only (no wireless ADB, TCP 5555, mDNS, or local WebSocket bridge).
- Does not implement Shizuku Binder proxying, Dhizuku proxying, Device Owner provisioning, root elevation, or OEM ROM protection bypasses.
- ADB grants elevated device capabilities; accidental deletion or system package changes can cause data loss or system instability. Always review the device, Android user ID, and command preview before confirming.

## License

Licensed under **BSD-2-Clause**. See [LICENSE](./LICENSE).
