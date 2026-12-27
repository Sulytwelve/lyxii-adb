# Browser & Device Compatibility

## Compatibility and evidence

| Environment | Evidence |
| --- | --- |
| Recent Windows desktop Chrome | Read-only WebUSB session with one Android 12 phone. Native file and directory saves require a separate write test. |
| Edge and Chromium derivatives | Check `navigator.usb`, user permissions and file picker availability. Browser policies may restrict these APIs. |
| Phone or tablet with USB host support | Responsive UI tested in Chromium emulation. Cable, OTG, host mode, driver and picker behavior remain unverified. |
| Browser without WebUSB, including typical Firefox and Safari installations | Connection unavailable. No backend or bridge fallback. |

Single-file Blob fallback is capped at 128 MiB. Multi-file saves need a directory picker. The UI also uses native popovers, modal dialogs and `AbortSignal.any`. See [MDN WebUSB](https://developer.mozilla.org/en-US/docs/Web/API/WebUSB_API) and [Android ADB](https://developer.android.com/tools/adb).

> **Secure Context Requirement**: WebUSB and Web Crypto require `https://` or `http://localhost`.

## Host OS USB Setup

### Windows
- Ensure the Google USB Driver or your OEM's official WinUSB-compatible ADB driver is installed.
- If local `adb.exe` (Android SDK Platform-Tools), Android Studio, or scrcpy is running, it may hold exclusive access to the USB ADB interface and WebUSB will report `DEVICE_BUSY` ("Unable to claim interface"). Stop any active work before running the following command. It affects every local ADB session.
  ```powershell
  adb kill-server
  ```
  Then select **Connect USB device** in Lyxii ADB.

### Linux
- Add a udev rule (e.g., `/etc/udev/rules.d/51-android.rules`) granting your user or `plugdev` group access to your device vendor ID:
  ```text
  SUBSYSTEM=="usb", ATTR{idVendor}=="<vid>", MODE="0660", GROUP="plugdev"
  ```
- Reload udev rules (`sudo udevadm control --reload-rules && sudo udevadm trigger`), stop any local `adb` daemon (`adb kill-server`), and replug the device.

### macOS
- No extra driver is usually needed, but local `adb` server must still be stopped (`adb kill-server`) to avoid USB interface contention.

## Android Device Notes

- **USB Debugging**: Enable *Developer Options → USB Debugging*.
- **Separate RSA Key**: Your browser generates its own 2048-bit RSA keypair and never reads `~/.android/adbkey`. You must unlock your phone and approve the browser's RSA key prompt on first connection (and again in new tabs if using the default session-only key mode).
- **OEM restrictions** vary with firmware, region, enterprise policy and profile. The package manager may deny a query or a change. Treat a refusal as a limit. Avoid weakening platform security to force a change.
- **Test scope** covered Android 12 (API 31) read-only shell queries and interactive Chrome WebUSB sessions; write, install, and multi-device tests require explicit device authorization.
