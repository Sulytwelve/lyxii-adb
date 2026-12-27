# Browser & Device Compatibility

## Supported Browsers

| Browser | WebUSB ADB | Streaming File/Folder Save | Status |
| --- | --- | --- | --- |
| Google Chrome (Desktop, recent) | Yes | Yes (File System Access API) | Fully supported |
| Microsoft Edge (Desktop, recent) | Yes | Yes | Fully supported |
| Brave / Vivaldi / Opera (Desktop) | Yes | Yes (unless FSA disabled) | Supported |
| Chrome on Android (OTG) | Yes | Limited (no directory picker; 128 MiB fallback cap) | Partial |
| Firefox | No | No | Unsupported |
| Safari | No | No | Unsupported |

> **Secure Context Requirement**: WebUSB and Web Crypto require `https://` or `http://localhost`.

## Host OS USB Setup

### Windows
- Ensure the Google USB Driver or your OEM's official WinUSB-compatible ADB driver is installed.
- If local `adb.exe` (Android SDK Platform-Tools), Android Studio, or scrcpy is running, it will hold exclusive access to the USB ADB interface and WebUSB will report `DEVICE_BUSY` ("Unable to claim interface"). Run:
  ```powershell
  adb kill-server
  ```
  before clicking **Connect USB device** in Lyxii ADB.

### Linux
- Add a udev rule (e.g., `/etc/udev/rules.d/51-android.rules`) granting your user or `plugdev` group access to your device vendor ID:
  ```text
  SUBSYSTEM=="usb", ATTR{idVendor}=="<vid>", MODE="0666", GROUP="plugdev"
  ```
- Reload udev rules (`sudo udevadm control --reload-rules && sudo udevadm trigger`), stop any local `adb` daemon (`adb kill-server`), and replug the device.

### macOS
- No extra driver is usually needed, but local `adb` server must still be stopped (`adb kill-server`) to avoid USB interface contention.

## Android Device Notes

- **USB Debugging**: Enable *Developer Options → USB Debugging*.
- **Separate RSA Key**: Your browser generates its own 2048-bit RSA keypair and never reads `~/.android/adbkey`. You must unlock your phone and approve the browser's RSA key prompt on first connection (and again in new tabs if using the default session-only key mode).
- **OPPO / OnePlus / realme (ColorOS / OxygenOS / realme UI)**:
  - Some devices require enabling *Disable permission monitoring* for certain package queries.
  - ROM-protected components such as `com.oplus.olc` reject standard ADB (UID 2000) uninstall/disable calls.
- **vivo / iQOO (OriginOS / FuntouchOS)**:
  - Some builds require enabling *USB debugging (Security settings)*.
  - `com.vivo.devicereg` is protected by the ROM against standard ADB (UID 2000) removal.
- **Xiaomi / Redmi / POCO (MIUI / HyperOS)**:
  - May require enabling *USB debugging (Security settings)* in Developer Options for APK installs and certain `pm` operations.
- **Huawei / Honor (EMUI / HarmonyOS / MagicOS)**:
  - Standard USB ADB works once *Allow ADB debugging in charge only mode* (optional) and *USB debugging* are enabled.
  - Note: Local ADB server testing verified read-only queries (`getprop`, `/proc/meminfo`, `df`, `dumpsys battery`, `pm list packages`, `dumpsys package moe.shizuku.privileged.api`) on Android 12 (API 31). Interactive WebUSB authorization requires unlocking the device screen and approving the browser key prompt.
