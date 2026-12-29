# Security & Privacy Model

ADB is a privileged Android management interface. Lyxii ADB treats security and explicit user consent as primary requirements rather than afterthoughts.

## Device access and privacy

The homepage Pages Function selects HTML or a public Markdown guide on GET and HEAD. It has no device bindings or storage. Its internal Markdown request uses a fixed asset path, drops the query string and forwards only an optional cache validator. The public guides contain catalog data only. Keep the Function response policy in sync with `public/_headers`.

- Check the origin and device before approving USB debugging. WebUSB requires a user gesture. Connecting performs read-only inspection. File changes, package operations and service startup are user initiated. The browser chooser and Android debugging trust are separate grants.
- Device traffic travels over USB. The app has no server API, analytics, external fonts or third-party runtime scripts. A static host still sees ordinary resource requests. External references open other sites. A malicious browser extension, compromised host or same-origin script can access sensitive data. Use a dedicated HTTPS origin, keep browser security updates current and disable automatic script injection.
- By default a 2048-bit ADB RSA key lives in the tab's memory. Local preferences use `localStorage`. Opting into persistence stores the unencrypted PKCS#8 key in `LyxiiADB_Credentials` in the origin's IndexedDB, shared by that browser profile. The displayed ID is a prefix of SHA-256 over the ADB public key. Do not use it to compare Android authorization prompts.
- Switching back to session mode removes the saved copy. Clearing keys clears this tab's key and the saved record. Other tabs may already hold copies. Disconnect and close them as well. To revoke trust on the phone, use the Android developer option to revoke USB debugging authorizations. Browser USB permissions can also be removed through site settings.
- A session generation counter, cancellation signals and a per-session transfer queue isolate device switches. Closing an interface cannot roll back a command already accepted by Android. Cancellation during installation attempts to abandon the session before commit. Check the resulting device state after an interruption.

## Input and operation boundaries

- The interactive terminal starts only on request. Keyboard input goes directly to the device PTY, with Android shell permissions and without GUI validation, confirmations, filtering or user targeting. The preset list is a convenience. A command can change data and a foreground program can react to individual keystrokes. Check the prompt before inserting anything. Pasting requires review and inserts at most one line without a trailing Enter. Multiple commands can still fit on one line.
- Terminal output may contain sensitive data or misleading prompts. The terminal ignores device title, clipboard and hyperlink escape sequences. The app retains up to 2,500 scrollback lines in memory, never saves a transcript and disposes of the terminal on session end or disconnect. Changing sections keeps the shell running. Clearing the display does not erase device history, the system clipboard or background jobs.
- The file manager starts in `/sdcard`. This is a default location, not a sandbox. ADB shell permissions determine what is accessible. Arguments are passed through POSIX escaping. Android user IDs and package names must pass validation. The UI renders untrusted data as text and rejects ambiguous file names, including separators and bidirectional override characters.
- ADB Sync handles listings, LSTAT and file bytes. Transfers reject arbitrary linked parents, with standard shared-storage aliases allowed. Recursive downloads stop on links or special files. Protected roots cannot be renamed, moved or removed. Directory enumeration may be refused when names cannot be safely represented.
- The file and app managers show confirmation dialogs for deletion and package changes. Uploads stage bytes beside the destination, recheck the destination and rename. Data files may change between checks, especially in writable shared storage. Size checks do not prove content integrity. Batch changes are not atomic. Native Save As controls replacement of a single local file.
- Package rules use exact names and the selected Android user. The catalog is bundled, with no remotely supplied rules. Reported outcomes concern package state. App data deleted during uninstall may be unrecoverable. No Device Owner, root, Shizuku Binder proxy or OEM protection bypass is implemented.
- The Shizuku page checks the selected manager for user 0. Its native starter must match the bundled package and library names, and the installation path is rechecked immediately before execution. Only the original Shizuku option offers the legacy shared-storage script with additional confirmation. Shizuku and Next share a package ID. Shevery shares their process name. A path or process check cannot verify the author or contents of the installed package or script.
- Installer bundle inspection enforces strict ZIP/ZIP64 hardening: rejects Zip-Slip traversal, absolute/backslash paths, symlinks, encrypted entries, unsupported compression methods, and entries whose decompressed stream exceeds declared Central Directory size or fails CRC-32 validation. Untrusted archive filenames are never interpolated into `pm install-write` arguments; synthetic safe names (`base.apk`, `split_N.apk`) are used. Optional `.xapk` OBB transfers require Android user 0 and a base APK manifest whose package name matches the destination. Writes under `/sdcard/Android/obb/<pkg>/` are staged beside the target, and require confirmation (Overwrite / Skip / Cancel) before replacing existing OBB files.
- Raw Device Inspector executes read-only queries by default, masks sensitive identifiers (Android ID, GSF ID, serial, IMEI, MAC) in memory only, clears them on Android user or session change and on disconnect, never persists or uploads them, and redacts them (`[REDACTED]`) in exports unless the user explicitly opts in. External links such as Google Uncertified Device Registration open the bare official URL without appending any device identifier. Opening Android Bluetooth settings (`am start -a android.settings.BLUETOOTH_SETTINGS`) is strictly an explicit user-triggered device action.

## Static hosting

[public/_headers](./public/_headers) is the source of truth for Cloudflare Pages. It applies to static assets. If hosting changes, verify headers on the returned responses. The local preview test simulates the global policy only.

- The CSP limits scripts, styles and fonts to the site. Style attributes support dynamic progress, theme and component layout. Images may use local Blob and data URLs. Browser network connections initiated via fetch, workers, embedding and form submissions are blocked by their respective directives. WebUSB uses a separate permission.
- `Permissions-Policy` limits USB to this origin and denies unused sensors. Frame denial, MIME sniffing protection, referrer suppression, COOP and CORP are configured. Keep the site separate from other applications.
- Only hashed assets receive the one-year immutable policy. HTML must revalidate. Confirm the absence of third-party injection, analytics and source maps after any hosting change. A private Git repository does not restrict public access to built assets.

## Disclaimer

ADB operations carry inherent risk. Deleting user files or removing/disabling critical OEM system packages can cause data loss, broken connectivity, or boot instability. Always verify paths and package names before confirming any destructive operation.

## Reporting Security Issues

If you discover a vulnerability (such as shell quoting bypass, path traversal, CSP weakness, or credential leakage), please report it privately to the repository maintainer before public disclosure.
