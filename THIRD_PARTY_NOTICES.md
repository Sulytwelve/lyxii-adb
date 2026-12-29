# Third-Party Notices & Attributions

Lyxii ADB builds on open-source libraries, locally bundled typefaces, and publicly documented empirical research. All runtime dependencies are locked in `pnpm-lock.yaml` and bundled locally without third-party runtime CDNs.

The distributed `notices.txt` includes the original license texts and package versions for direct and transitive production dependencies. Material Symbols Rounded was modified by subsetting its glyphs and ligatures for Lyxii ADB. Run `uv run scripts/subset-icons.py` after adding icon names, then `pnpm notices` after any dependency change.

## Runtime Libraries

| Package | Version | License | Upstream Repository |
| --- | --- | --- | --- |
| `@yume-chan/adb` | 2.6.4 | MIT | https://github.com/yume-chan/ya-webadb |
| `@yume-chan/adb-daemon-webusb` | 2.3.2 | MIT | https://github.com/yume-chan/ya-webadb |
| `@yume-chan/stream-extra` | 2.6.1 | MIT | https://github.com/yume-chan/ya-webadb |
| `@xterm/xterm` / `@xterm/addon-fit` | 6.0.0 / 0.11.0 | MIT | https://github.com/xtermjs/xterm.js |
| `react` / `react-dom` | 19.3.1 | MIT | https://github.com/facebook/react |

## Bundled Fonts & Icons (Self-Hosted)

| Package | Version | License | Upstream |
| --- | --- | --- | --- |
| `@fontsource-variable/roboto-flex` | 6.0.1 | OFL-1.1 | https://github.com/fontsource/font-files |
| `@fontsource-variable/jetbrains-mono` | 6.0.1 | OFL-1.1 | https://github.com/fontsource/font-files |
| `@fontsource-variable/material-symbols-rounded` | 6.0.0 | Apache-2.0 | https://github.com/google/material-design-icons |

## Telemetry Ruleset & Technical References

### TelemetryCleaner (MIT License)

- **Repository**: https://github.com/Eynnzerr/TelemetryCleaner/tree/a6bd3c93a00310d7b6a5ee492f3ef18620b156bf
- **Copyright**: Copyright (c) 2026 Eynnzerr
- **License**: MIT License
- **Usage**: Lyxii ADB's exact-package telemetry catalog (`src/rules/telemetry-rules.ts`) references the documented OEM/carrier package inventory, community device verification notes, and ROM protection analyses published in `Eynnzerr/TelemetryCleaner`.

### Shizuku (Apache-2.0 License)

- **Repository**: https://github.com/RikkaApps/Shizuku
- **Setup Documentation**: https://shizuku.rikka.app/guide/setup/
- **Usage**: Referenced for official ADB startup paths (`libshizuku.so` native starter and legacy `start.sh` script). Lyxii ADB does not bundle or redistribute Shizuku binaries or APKs.

### Academic & Standards References

- **WiSec 2023 Measurement Study**: Liu et al., empirical study of preinstalled Android OEM/carrier components on China-region firmware (`https://www.scss.tcd.ie/Doug.Leith/pubs/wisecfp034-liu.pdf`).
- **Material 3 Expressive**: Google Material Design specifications (`https://m3.material.io/`).
- **Android Debug Bridge (ADB)**: Android Open Source Project (`https://android.googlesource.com/platform/packages/modules/adb/`).

## Development & Test Dependencies

`vite`, `@vitejs/plugin-react`, `vitest`, `jsdom`, `fake-indexeddb`, `typescript`, `@playwright/test`, `@types/react`, `@types/react-dom`, `@types/w3c-web-usb`, and `@types/node` (MIT / Apache-2.0; see `package.json` and `pnpm-lock.yaml` for exact versions).
