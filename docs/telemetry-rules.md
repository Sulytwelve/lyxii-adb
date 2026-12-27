# Auditable Telemetry Ruleset

## Design Principles

Lyxii ADB's OEM Telemetry Component Manager is **not** a heuristic scanner or AI privacy analyzer:

- **Exact Package Matching Only**: Every rule specifies a single exact Android package name (`rule.packageName`). No wildcard matching, keyword guessing, or automated bulk deletion exists.
- **Cross-Vendor Independence**: Cross-vendor components (such as `com.mobiletools.systemhelper`) are evaluated independently on every device regardless of `ro.product.manufacturer` / `ro.product.brand`.
- **Full Transparency & Attribution**: Every rule embeds its verification status, documented behavior, potential impact, known limitations, recovery conditions, and clickable upstream references.
- **Verified Post-Action State**: After executing `pm uninstall --user <uid>`, `pm disable-user --user <uid>`, `pm enable --user <uid>`, or `cmd package install-existing --user <uid>`, Lyxii ADB immediately re-queries the package state for that exact Android user to confirm whether the change actually took effect.
- **No Protection Bypasses**: When an OEM ROM blocks UID 2000 (`shell`) operations — notably ColorOS `com.oplus.olc` and vivo OriginOS `com.vivo.devicereg` — Lyxii ADB reports the genuine refusal and directs users to independent documentation/tools (Shizuku, Dhizuku, TelemetryCleaner) rather than implementing bypasses.

## Rule Schema (`src/rules/schema.ts`)

Each `TelemetryRule` entry contains:

| Field | Description |
| --- | --- |
| `id` | Unique stable identifier (kebab-case). |
| `family` | OEM firmware family (`cross_vendor`, `color_os`, `xiaomi`, `vivo`, `huawei`, `honor`, `flyme`, `motorola`, `nubia`). |
| `crossVendor` | When `true`, evaluated on all devices regardless of brand. |
| `vendorBrands` | Case-insensitive brand tokens matched against device `manufacturer`/`brand`/`model`. |
| `packageName` | Exact Android package name validated by `isValidPackageName()`. |
| `componentName` | Localized component display title (`zh-CN`, `en`). |
| `carriers` | Associated carriers (`china_mobile`, `china_telecom`, `china_unicom`), or empty for OEM system telemetry. |
| `purpose` | Concise, factual bilingual summary of documented behavior. |
| `sources` | Public citations (TelemetryCleaner reports, discussions, academic papers). |
| `verifiedScope` | Device models, OS versions, and empirical outcomes. |
| `verificationStatus` | `verified_adb`, `verified_protected_rom`, `verified_disable_only`, or `unverified`. |
| `knownLimitations` | ROM restrictions, OTA re-provisioning notes, or multi-user caveats. |
| `possibleImpact` | Known user-facing risks or regressions. |
| `supportedActions` | Supported standard ADB package actions. |
| `recoveryConditions` | Explicit APK restoration vs. app-data non-recoverability notes. |
| `protectedByRom` | Highlights components known to reject standard UID 2000 ADB calls. |

## Upstream Attribution

The bundled catalog (`catalogVersion: 2026.12.2`, 19 exact-package entries) references the package directory, empirical analyses, and community feedback curated by **Eynnzerr/TelemetryCleaner** (MIT License, https://github.com/Eynnzerr/TelemetryCleaner/tree/a6bd3c93a00310d7b6a5ee492f3ef18620b156bf).

Verification labels refer to the cited reports, not universal device support. The matched tab includes rules relevant to the vendor and cross-vendor rules even when the app is absent. Only the per-user inventory establishes package presence. Package names alone cannot establish observed network activity or identity of a signing certificate.

The Motorola and Nubia entries do not offer user uninstall. Restoration requires a previously removed system package still listed for the selected user. App data is outside this recovery flow. Review the source revision, device scope, risk, actions and recovery text together when changing a rule. Update the version and tests with each catalog change.
