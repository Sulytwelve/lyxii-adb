# Security & Privacy Model

ADB is a privileged Android management interface. Lyxii ADB treats security and explicit user consent as primary requirements rather than afterthoughts.

## Core Security Guarantees

1. **Explicit User Consent & Read-Only Default**: WebUSB device selection requires a browser user gesture, and connecting only runs read-only inspection commands (`getprop`, `/proc/meminfo`, `df`, `dumpsys battery`, `pm list users`). No files, packages, or settings are modified automatically.
2. **Zero Server-Side Data Collection**: Lyxii ADB is a purely static application. No device serials, RSA private keys, file contents, command outputs, or package inventories ever leave your browser. No third-party analytics, ads, remote fonts, or external runtime scripts are loaded.
3. **Session-Only RSA Keys by Default**: Browser-generated 2048-bit ADB RSA keys live in memory by default and are cleared when the tab closes. Opt-in persistence uses local browser IndexedDB (`LyxiiADB_Credentials`). Clearing browser keys does **not** revoke USB debugging trust stored on your Android phone — to revoke phone-side trust, use *Developer Options → Revoke USB debugging authorizations*.
4. **Transparent Confirmation & ADB Command Preview**: Irreversible or state-changing actions (deleting files, renaming, copying/moving, uninstalling/disabling/restoring packages, modifying system apps) require explicit confirmation displaying the target device, target Android user space, and exact escaped ADB command.
5. **Shell Injection & Path Traversal Defense**:
   - File listing, stat, upload, and download use the binary **ADB Sync** protocol rather than shell command parsing.
   - Where ADB Sync lacks native primitives (`mkdir`, `mv`, `cp`, `rm`, `pm`, `dumpsys`), every argument is individually validated and POSIX single-quote escaped (`escapePosixArg`) with `--` option terminators.
   - Paths are normalized to collapse `..` segments and reject NUL bytes and control characters. Destructive operations targeting `/` or storage/system roots (`/sdcard`, `/system`, `/vendor`, `/data`) are refused.
   - Android package names and user IDs are strictly validated against allowlist patterns before constructing any command.
6. **Untrusted Device Input Handling**: File names, package names, and shell output from connected devices are treated as untrusted text. Lyxii ADB never renders device data via raw HTML (`dangerouslySetInnerHTML` is unused) and strips BiDi override control characters before display.
7. **Session Generation Isolation**: Every connection carries an isolated session token and `AbortController`. Disconnecting or switching devices immediately cancels in-flight operations and prevents stale callbacks from affecting a newly connected device.
8. **No Arbitrary Remote Rules or Bypasses**: The OEM telemetry ruleset is bundled, versioned, static structured TypeScript data with no executable scripts. Lyxii ADB never implements Shizuku/Dhizuku Binder proxying, Device Owner setup, root elevation, or OEM ROM protection bypasses.

## HTTP Security Headers (`public/_headers`)

Cloudflare Pages serves the following headers across `/*`:

- `Content-Security-Policy`: `default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; media-src 'none'; object-src 'none'; worker-src 'self'; frame-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'none'`
  - All JS, CSS, WOFF2 variable fonts, and Material Symbols icons are self-hosted in `dist/`.
  - `img-src 'self' blob: data:` enables local Blob URL image previews in the File Manager while blocking remote images.
  - `frame-ancestors 'none'` and `X-Frame-Options: DENY` prevent clickjacking.
- `Permissions-Policy`: `usb=(self), camera=(), microphone=(), geolocation=(), accelerometer=(), gyroscope=(), magnetometer=(), payment=(), interest-cohort=()`
  - Explicitly allows `usb=(self)` required for WebUSB while denying unused browser hardware sensors.
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: no-referrer`
- `Cross-Origin-Opener-Policy: same-origin`
- `Cross-Origin-Resource-Policy: same-origin`

## Disclaimer

ADB operations carry inherent risk. Deleting user files or removing/disabling critical OEM system packages can cause data loss, broken connectivity, or boot instability. Always verify paths and package names before confirming any destructive operation.

## Reporting Security Issues

If you discover a vulnerability (such as shell quoting bypass, path traversal, CSP weakness, or credential leakage), please report it privately to the repository maintainer before public disclosure.
