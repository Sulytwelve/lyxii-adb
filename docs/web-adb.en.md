# Lyxii ADB · Web ADB for Android

[Open the app](https://adb.lyxii.dev/) · [简体中文](https://adb.lyxii.dev/markdown/index.md) · [Source on GitHub](https://github.com/Sulytwelve/lyxii-adb)

Lyxii ADB is a free Android device manager that uses WebUSB in the browser. No desktop ADB client is required. This guide describes public features. Reading it grants no access to a phone or its data.

## Connect a phone or tablet

1. Open https://adb.lyxii.dev/ in a desktop browser with WebUSB support, such as Chrome or Edge. Check the origin.
2. Enable USB debugging in Android Developer options. Unlock the device and connect it using a data-capable USB cable.
3. Select the device in the browser chooser. If Android asks for debugging authorization, approve only a computer you trust.
4. Initial inspection is read-only. Check the device and target Android user before making changes. Disconnect when finished.

## After connecting

- **Overview and details** show Android version, battery, memory, storage and system properties. Check screenshots for identifiers before sharing.
- **File manager** supports browsing, previews, uploads and downloads. It starts at `/sdcard`. Android shell permissions determine what you can access.
- **App manager** lists packages by user, inspects versions, extracts APKs, and disables or enables apps. It installs APKs, split APKs, APKS, XAPK and APKM packages. It cannot install AAB directly.
- **Service starters** launch an installed Shizuku, Shizuku-Next, MonetSU, Stellar or Shevery app. They do not install the apps automatically. A reboot may require reactivation.
- **Interactive ADB Shell** opens from the overview with preset commands and keyboard input. Review commands carefully as they can modify or delete data.
- **Telemetry components** are matched by exact package name. Review each change for the selected user before confirming. The app checks the resulting state. Uninstalling can clear app data. Restoring a preinstalled package cannot recover deleted data. Disabling requires separate confirmation.

## Troubleshooting

- If WebUSB is unavailable, use a supported desktop browser. If a device is missing, check the cable, USB debugging, drivers and other ADB programs or browser tabs that might hold the USB interface.
- After a USB interruption, reconnect and check the actual state before retrying an install or uninstall.
- The message `only root can delete system app for a particular user` means the system denied this command. Results from other tools may differ. Lyxii ADB does not provision a device owner or bypass OS restrictions.

## Privacy and authorization

Device traffic stays between your browser and the device. The host handles normal page requests. There is no remote device control API. Diagnostic reports are generated locally and copied only on request. Choosing persistent ADB credentials stores an unencrypted private key in this site's IndexedDB. Use that option only on trusted personal computers.

[Device compatibility](https://github.com/Sulytwelve/lyxii-adb/blob/main/docs/device-compatibility.md) · [Security model](https://github.com/Sulytwelve/lyxii-adb/blob/main/SECURITY.md) · [Project background](https://lyxii.dev/notes/lyxii-adb/)

## Telemetry component catalog

These are public rules. Inclusion does not imply that a package is installed. Results vary by firmware, method and Android profile.
