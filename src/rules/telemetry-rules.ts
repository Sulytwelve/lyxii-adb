import type { TelemetryRuleCatalog } from './schema';

const UPSTREAM_REPO = 'https://github.com/Eynnzerr/TelemetryCleaner';
const SNAPSHOT = `${UPSTREAM_REPO}/blob/de2053bcb24ba7c9906bb1b36c963ab449f6617e`;
const UPSTREAM_README = `${SNAPSHOT}/README.md`;
const UPSTREAM_FEEDBACK = `${SNAPSHOT}/docs/user-feedback.md`;
const XIAOMI_TEST = {
  label: { 'zh-CN': 'REDMI K100 · Android 17 实测', en: 'REDMI K100 · Android 17 report' },
  url: `${UPSTREAM_REPO}/discussions/119`,
};
const WISEC_PAPER = 'https://www.scss.tcd.ie/Doug.Leith/pubs/wisecfp034-liu.pdf#page=7';

/**
 * Curated, auditable, exact-package ruleset for documented OEM & carrier telemetry components.
 *
 * All detection is performed strictly by exact Android package name equality.
 * No heuristic matching, keyword guessing, or automated bulk deletion is performed.
 *
 * Package inventory and empirical compatibility notes reference Eynnzerr/TelemetryCleaner (MIT License).
 */
export const TELEMETRY_RULE_CATALOG: TelemetryRuleCatalog = {
  schemaVersion: 1,
  catalogVersion: '2026.12.3',
  updatedAt: '2026-12-29',
  attribution: {
    projectName: 'TelemetryCleaner',
    repositoryUrl: UPSTREAM_REPO,
    license: 'MIT',
    copyrightHolder: 'Eynnzerr',
  },
  rules: [
    {
      id: 'cross-vendor-systemhelper',
      family: 'cross_vendor',
      crossVendor: true,
      vendorBrands: [],
      vendorLabel: { 'zh-CN': '跨厂商（国行通用）', en: 'Cross-Vendor (CN Firmware)' },
      packageName: 'com.mobiletools.systemhelper',
      componentName: { 'zh-CN': 'SystemHelper（联通终端助手）', en: 'SystemHelper (China Unicom)' },
      carriers: ['china_unicom'],
      purpose: {
        'zh-CN':
          '面向中国联通入网与终端运维的预装服务，静态分析与实测报告显示其可采集设备/SIM 标识、定位与基站信号、应用使用时长及流量统计，并默认支持明文 HTTP 上报。',
        en: 'Preinstalled China Unicom terminal service. Static analysis and device tests document collection of device/SIM identifiers, location/cell telemetry, app usage time, and traffic metrics, with plaintext HTTP transport observed.',
      },
      sources: [
        XIAOMI_TEST,
        {
          label: { 'zh-CN': 'TelemetryCleaner 组件清单', en: 'TelemetryCleaner Package List' },
          url: UPSTREAM_README,
        },
        {
          label: { 'zh-CN': 'OPPO 样本静态与权限分析报告', en: 'Static & Permission Analysis Report' },
          url: `${SNAPSHOT}/docs/reports/oppo-telemetry-components.md`,
        },
      ],
      verifiedScope: {
        'zh-CN': '多品牌国行固件有实测记录。REDMI K100（HyperOS 4 / Android 17）使用 app_process 成功，不能据此推断普通 pm 命令可用。',
        en: 'Reported on several CN builds. REDMI K100 on HyperOS 4 / Android 17 used app_process, which does not establish pm support.',
      },
      verificationStatus: 'method_dependent',
      knownLimitations: {
        'zh-CN': '部分机型固件默认未预装；多用户或应用分身空间需单独切换目标用户处理。',
        en: 'Not present on every firmware image; secondary profiles or cloned spaces must be handled per target user.',
      },
      possibleImpact: {
        'zh-CN': '可能影响中国联通运营商侧终端运维统计或特定入网核查，常规通话、短信与移动数据未见普遍异常报告。',
        en: 'May affect China Unicom carrier terminal diagnostics; standard voice, SMS, and mobile data have no widespread regression reports.',
      },
      supportedActions: ['uninstall_user', 'disable_user', 'restore_existing', 'enable_user'],
      recoveryConditions: {
        'zh-CN': '系统分区保留预装 APK 时可通过 `install-existing` 为当前用户恢复安装；若先前已卸载，该应用的历史本地数据无法恢复。',
        en: 'Preinstalled APK on the system partition can be reinstalled for the current user via `install-existing`; previously cleared app data cannot be restored.',
      },
      protectedByRom: false,
    },
    {
      id: 'coloros-ctautoregist',
      family: 'color_os',
      crossVendor: false,
      vendorBrands: ['oppo', 'oneplus', 'realme', 'oplus'],
      vendorLabel: { 'zh-CN': 'OPPO / 一加 / realme', en: 'OPPO / OnePlus / realme' },
      packageName: 'com.oppo.ctautoregist',
      componentName: { 'zh-CN': 'CTAutoRegist（电信自注册）', en: 'CTAutoRegist (China Telecom)' },
      carriers: ['china_telecom'],
      purpose: {
        'zh-CN':
          'ColorOS 系国行固件中的中国电信终端自注册组件，用于在后台上报 IMEI/MEID、SIM 卡信息、基站与网络标识。',
        en: 'China Telecom auto-registration component on ColorOS-family CN firmware that reports hardware, SIM, cell, and network identifiers in the background.',
      },
      sources: [
        {
          label: { 'zh-CN': 'TelemetryCleaner 清单与社区反馈', en: 'TelemetryCleaner Catalog & Feedback' },
          url: UPSTREAM_FEEDBACK,
        },
        {
          label: { 'zh-CN': '电信卡兼容性反馈 Discussion #67', en: 'Telecom SIM Compatibility Note (#67)' },
          url: `${UPSTREAM_REPO}/discussions/67`,
        },
      ],
      verifiedScope: {
        'zh-CN': 'ColorOS / realme UI 实测可通过常规用户空间卸载；存在个别地区电信卡异常案例。',
        en: 'Tested on ColorOS and realme UI via standard user-space uninstall; isolated regional China Telecom SIM recognition issue reported.',
      },
      verificationStatus: 'verified_adb',
      knownLimitations: {
        'zh-CN': '部分较新 ColorOS 策略可能对特定系统组件施加限制，执行后请查看实际状态校验结果。',
        en: 'Newer ColorOS builds may restrict selected system packages; check post-command verification status.',
      },
      possibleImpact: {
        'zh-CN': '社区曾有 1 例湖南电信用户卸载约 3 日后无法识别电信卡，通过恢复预装 APK 并重启后恢复正常。使用电信卡时建议谨慎操作或优先停用观察。',
        en: 'One community report noted China Telecom SIM detection failing ~3 days after uninstall (resolved after restoring the APK and rebooting). Consider disabling first if using China Telecom.',
      },
      supportedActions: ['uninstall_user', 'disable_user', 'restore_existing', 'enable_user'],
      recoveryConditions: {
        'zh-CN': '可通过 `cmd package install-existing` 恢复预装 APK（不含原应用数据），恢复后建议重启设备。',
        en: 'Preinstalled APK can be restored via `cmd package install-existing` (without prior app data); reboot afterward if SIM state changed.',
      },
      protectedByRom: false,
    },
    {
      id: 'coloros-regservice',
      family: 'color_os',
      crossVendor: false,
      vendorBrands: ['oppo', 'oneplus', 'realme', 'oplus'],
      vendorLabel: { 'zh-CN': 'OPPO / 一加 / realme', en: 'OPPO / OnePlus / realme' },
      packageName: 'com.coloros.regservice',
      componentName: { 'zh-CN': 'RegService（移动终端管理）', en: 'RegService (China Mobile DM)' },
      carriers: ['china_mobile'],
      purpose: {
        'zh-CN':
          'ColorOS 系预装的中国移动终端管理（DM）服务，实测报告与论文指出其可采集已安装应用列表、启动频次、Wi-Fi/基站及设备与 SIM 标识。',
        en: 'China Mobile device management (DM) service in ColorOS firmware. Empirical reports and WiSec 2023 measurements observed collection of installed package lists, usage stats, Wi-Fi/cell data, and device/SIM IDs.',
      },
      sources: [
        {
          label: { 'zh-CN': 'WiSec 2023 论文测量', en: 'WiSec 2023 Empirical Paper' },
          url: WISEC_PAPER,
        },
        {
          label: { 'zh-CN': 'TelemetryCleaner OPPO 分析报告', en: 'TelemetryCleaner OPPO Report' },
          url: `${SNAPSHOT}/docs/reports/oppo-telemetry-components.md`,
        },
      ],
      verifiedScope: {
        'zh-CN': 'OPPO / 一加 / realme 多款国行机型已实测。',
        en: 'Verified across multiple China-region OPPO, OnePlus, and realme devices.',
      },
      verificationStatus: 'verified_adb',
      knownLimitations: {
        'zh-CN': 'OTA 更新后系统可能重新恢复该组件，需自行检查。',
        en: 'System OTA updates may re-enable or re-provision the component.',
      },
      possibleImpact: {
        'zh-CN': '个别 realme 机型有卸载后重启网络变慢的反馈（改为停用则正常）；如遇异常请及时恢复并重启。',
        en: 'An isolated realme feedback report noted slower mobile data after uninstall (disabling worked normally); restore and reboot if network issues occur.',
      },
      supportedActions: ['uninstall_user', 'disable_user', 'restore_existing', 'enable_user'],
      recoveryConditions: {
        'zh-CN': '支持通过 `install-existing` 恢复预装 APK，或通过 `pm enable` 重新启用已停用状态。',
        en: 'Restorable via `install-existing` (APK only) or `pm enable` if disabled.',
      },
      protectedByRom: false,
    },
    {
      id: 'coloros-olc',
      family: 'color_os',
      crossVendor: false,
      vendorBrands: ['oppo', 'oneplus', 'realme', 'oplus'],
      vendorLabel: { 'zh-CN': 'OPPO / 一加 / realme', en: 'OPPO / OnePlus / realme' },
      packageName: 'com.oplus.olc',
      componentName: { 'zh-CN': 'OLC（日志服务）', en: 'OLC (System Log Service)' },
      carriers: [],
      purpose: {
        'zh-CN':
          'ColorOS 系统级常驻日志收集服务（非运营商组件），按定时或云端触发打包收集多类系统诊断日志及元数据。',
        en: 'Persistent ColorOS system log collector (non-carrier OEM component) that archives and uploads system diagnostic logs and metadata on schedule or cloud trigger.',
      },
      sources: [
        {
          label: { 'zh-CN': 'ColorOS 对 com.oplus.olc 保护分析', en: 'ColorOS OLC Protection Analysis' },
          url: `${SNAPSHOT}/docs/reports/oplus-olc-protection.md`,
        },
      ],
      verifiedScope: {
        'zh-CN': 'ColorOS 16 / Android 16 真机实测：常规 ADB / 纯 Shizuku 均会被 ROM 保护机制拒绝。',
        en: 'Tested on ColorOS 16 / Android 16: standard ADB shell and plain Shizuku (UID 2000) are blocked by ColorOS ROM protection.',
      },
      verificationStatus: 'verified_protected_rom',
      knownLimitations: {
        'zh-CN':
          'ColorOS 通过 `ForbidUninstall=true` 与保护白名单拦截常规 ADB（UID 2000）的卸载与停用请求。本站不提供系统保护绕过功能；如有需要，可自行查阅并使用 Shizuku、Dhizuku 或 TelemetryCleaner 等独立工具。',
        en: 'ColorOS blocks UID 2000 (ADB shell) uninstall and disable calls via ROM protection checks. Lyxii ADB does not bypass OEM protections; use independent tools such as Shizuku, Dhizuku, or TelemetryCleaner if needed.',
      },
      possibleImpact: {
        'zh-CN': '影响官方日志抓取与反馈工具的诊断日志上传能力。',
        en: 'Affects built-in OEM bug-report and diagnostic log upload tools.',
      },
      supportedActions: ['uninstall_user', 'disable_user', 'restore_existing', 'enable_user'],
      recoveryConditions: {
        'zh-CN': '系统分区中的预装 APK 可恢复；普通用户卸载后无法还原历史日志数据。',
        en: 'Preinstalled APK remains in system partitions and can be reinstalled for the user; cleared data cannot be recovered.',
      },
      protectedByRom: true,
    },
    {
      id: 'xiaomi-registration',
      family: 'xiaomi',
      crossVendor: false,
      vendorBrands: ['xiaomi', 'redmi', 'poco'],
      vendorLabel: { 'zh-CN': '小米 / Redmi / POCO', en: 'Xiaomi / Redmi / POCO' },
      packageName: 'com.xiaomi.registration',
      componentName: { 'zh-CN': 'AutoRegistration（电信自注册）', en: 'AutoRegistration (China Telecom)' },
      carriers: ['china_telecom'],
      purpose: {
        'zh-CN':
          '小米国行固件中以电话进程权限运行的中国电信自注册组件，在开机或更换 SIM 卡时经网络与静默短信上报设备与号卡标识。',
        en: 'China Telecom registration component on Xiaomi CN firmware that transmits device and SIM identifiers over data and silent SMS at boot or SIM change.',
      },
      sources: [
        XIAOMI_TEST,
        {
          label: { 'zh-CN': 'TelemetryCleaner 清单', en: 'TelemetryCleaner Catalog' },
          url: UPSTREAM_README,
        },
        {
          label: { 'zh-CN': '小米实测反馈汇总', en: 'Xiaomi Device Feedback' },
          url: UPSTREAM_FEEDBACK,
        },
      ],
      verifiedScope: {
        'zh-CN': 'Redmi K90（Android 16）有普通 ADB 卸载记录。REDMI K100（HyperOS 4 / Android 17）使用 app_process 成功，普通 pm 命令仍可能被拒绝。',
        en: 'Standard ADB worked on Redmi K90 (Android 16). REDMI K100 (HyperOS 4 / Android 17) used app_process. The standard pm command may still be denied.',
      },
      verificationStatus: 'method_dependent',
      knownLimitations: {
        'zh-CN': '有小米用户反馈系统要求 Root，具体固件未确认。系统 OTA 升级后可能重新安装，需按需复查。',
        en: 'A Xiaomi user reported a root requirement on an unconfirmed build. May reappear after major MIUI/HyperOS updates.',
      },
      possibleImpact: {
        'zh-CN': '停用或卸载电信入网自注册上报；常规通话与数据功能未见普遍影响。',
        en: 'Stops China Telecom carrier auto-registration reporting; normal calls and mobile data generally remain unaffected.',
      },
      supportedActions: ['uninstall_user', 'disable_user', 'restore_existing', 'enable_user'],
      recoveryConditions: {
        'zh-CN': '可通过 `install-existing` 为当前用户恢复预装 APK（不恢复历史应用数据）。',
        en: 'Preinstalled APK can be restored for the current user via `install-existing` (prior app data is not restored).',
      },
      protectedByRom: false,
    },
    {
      id: 'xiaomi-dmregservice',
      family: 'xiaomi',
      crossVendor: false,
      vendorBrands: ['xiaomi', 'redmi', 'poco'],
      vendorLabel: { 'zh-CN': '小米 / Redmi / POCO', en: 'Xiaomi / Redmi / POCO' },
      packageName: 'com.miui.dmregservice',
      componentName: { 'zh-CN': 'RegService（移动终端管理）', en: 'RegService (China Mobile DM)' },
      carriers: ['china_mobile'],
      purpose: {
        'zh-CN':
          '小米国行固件预装的中国移动终端管理服务，由运营商下发策略控制，上报设备/SIM 标识、已装软件列表及使用统计。',
        en: 'China Mobile device management component on Xiaomi CN firmware, remotely configured by carrier policies to report device/SIM IDs, installed app lists, and usage stats.',
      },
      sources: [
        XIAOMI_TEST,
        {
          label: { 'zh-CN': 'WiSec 2023 论文测量', en: 'WiSec 2023 Empirical Paper' },
          url: WISEC_PAPER,
        },
        {
          label: { 'zh-CN': 'TelemetryCleaner 清单', en: 'TelemetryCleaner Catalog' },
          url: UPSTREAM_README,
        },
      ],
      verifiedScope: {
        'zh-CN': 'Redmi K90（Android 16）有普通 ADB 卸载记录。REDMI K100（HyperOS 4 / Android 17）使用 app_process 成功，普通 pm 命令仍可能被拒绝。',
        en: 'Standard ADB worked on Redmi K90 (Android 16). REDMI K100 (HyperOS 4 / Android 17) used app_process. The standard pm command may still be denied.',
      },
      verificationStatus: 'method_dependent',
      knownLimitations: {
        'zh-CN': '系统更新后可能重新启用，需自行复核。',
        en: 'May be re-enabled by system updates.',
      },
      possibleImpact: {
        'zh-CN': '仅影响中国移动终端运维统计，无日常必要系统依赖报告。',
        en: 'Affects China Mobile terminal DM reporting only; no essential local user features reported broken.',
      },
      supportedActions: ['uninstall_user', 'disable_user', 'restore_existing', 'enable_user'],
      recoveryConditions: {
        'zh-CN': '支持通过 `install-existing` 恢复系统保留 APK。',
        en: 'Restorable from the system partition via `install-existing`.',
      },
      protectedByRom: false,
    },
    {
      id: 'xiaomi-security-onetrack',
      family: 'xiaomi',
      crossVendor: false,
      vendorBrands: ['xiaomi', 'redmi', 'poco'],
      vendorLabel: { 'zh-CN': '小米 / Redmi / POCO', en: 'Xiaomi / Redmi / POCO' },
      packageName: 'com.xiaomi.security.onetrack',
      componentName: { 'zh-CN': 'SecurityOnetrackService', en: 'SecurityOnetrackService' },
      carriers: [],
      purpose: {
        'zh-CN':
          '小米安全状态采集组件，开机时读取 Bootloader、Verified Boot、调试策略与恢复状态并送入系统日志链路（自身无直接联网权限）。',
        en: 'Xiaomi boot-time security state collector recording bootloader, verified-boot, debug policy, and recovery state into the system logging pipeline (no direct internet permission).',
      },
      sources: [
        {
          label: { 'zh-CN': 'TelemetryCleaner 包目录与反馈', en: 'TelemetryCleaner Package Directory' },
          url: UPSTREAM_FEEDBACK,
        },
      ],
      verifiedScope: {
        'zh-CN': '小米 14（HyperOS 3）有 Shizuku 成功记录。部分 HyperOS 4 固件未预装此包，普通 ADB 支持情况待验证。',
        en: 'Reported with Shizuku on Xiaomi 14 (HyperOS 3). Some HyperOS 4 builds omit this package. Standard ADB support is unconfirmed.',
      },
      verificationStatus: 'method_dependent',
      knownLimitations: {
        'zh-CN': '部分 HyperOS 固件已移除或合并此包，未检出属正常情况。',
        en: 'Not present on all HyperOS builds.',
      },
      possibleImpact: {
        'zh-CN': '无直接面向用户的界面功能，常规使用未见副作用报告。',
        en: 'No user-facing functionality; no common regressions reported.',
      },
      supportedActions: ['uninstall_user', 'disable_user', 'restore_existing', 'enable_user'],
      recoveryConditions: {
        'zh-CN': '可通过 `install-existing` 恢复预装 APK。',
        en: 'Restorable via `install-existing`.',
      },
      protectedByRom: false,
    },
    {
      id: 'xiaomi-misight',
      family: 'xiaomi',
      crossVendor: false,
      vendorBrands: ['xiaomi', 'redmi', 'poco'],
      vendorLabel: { 'zh-CN': '小米 / Redmi / POCO', en: 'Xiaomi / Redmi / POCO' },
      packageName: 'com.miui.misightservice',
      componentName: { 'zh-CN': 'MiSightService（系统诊断上报）', en: 'MiSightService (Diagnostics)' },
      carriers: [],
      purpose: {
        'zh-CN':
          '小米后台诊断与异常日志上传服务，用于向小米服务器提交系统崩溃、异常事件及部分应用状态诊断信息。',
        en: 'Xiaomi background diagnostics and crash log uploader that submits system fault reports and selected app state metrics to Xiaomi servers.',
      },
      sources: [
        {
          label: { 'zh-CN': 'TelemetryCleaner 包目录与实测', en: 'TelemetryCleaner Catalog & Feedback' },
          url: UPSTREAM_FEEDBACK,
        },
      ],
      verifiedScope: {
        'zh-CN': '小米 17 Pro Max（HyperOS 4）有 Shizuku 成功记录，未确认普通 ADB 可用。',
        en: 'Reported with Shizuku on Xiaomi 17 Pro Max (HyperOS 4). Standard ADB support is unconfirmed.',
      },
      verificationStatus: 'method_dependent',
      knownLimitations: {
        'zh-CN': '卸载后需要等待包管理服务完成落盘后再重启。',
        en: 'Allow a short moment for PMS state persistence before rebooting.',
      },
      possibleImpact: {
        'zh-CN': '将无法通过官方反馈与远程售后工具自动上传部分系统诊断日志。',
        en: 'Disables automatic diagnostic log upload used by official Xiaomi feedback/support tools.',
      },
      supportedActions: ['uninstall_user', 'disable_user', 'restore_existing', 'enable_user'],
      recoveryConditions: {
        'zh-CN': '可通过 `install-existing` 恢复预装 APK（不恢复已清除数据）。',
        en: 'Preinstalled APK can be restored via `install-existing` (cleared data cannot be recovered).',
      },
      protectedByRom: false,
    },
    {
      id: 'xiaomi-analytics',
      family: 'xiaomi',
      crossVendor: false,
      vendorBrands: ['xiaomi', 'redmi', 'poco'],
      vendorLabel: { 'zh-CN': '小米 / Redmi / POCO', en: 'Xiaomi / Redmi / POCO' },
      packageName: 'com.miui.analytics',
      componentName: { 'zh-CN': 'Analytics（系统分析统计）', en: 'Analytics (MIUI Telemetry)' },
      carriers: [],
      purpose: {
        'zh-CN':
          '小米系统埋点与使用分析服务，持续记录应用页面打开时间与停留时长并回传至统计接口。',
        en: 'Xiaomi system analytics daemon that logs app activity timing and usage telemetry and reports it to analytics endpoints.',
      },
      sources: [
        {
          label: { 'zh-CN': 'TelemetryCleaner 社区反馈', en: 'TelemetryCleaner Feedback' },
          url: UPSTREAM_FEEDBACK,
        },
      ],
      verifiedScope: {
        'zh-CN': 'Redmi K90（Android 16）有普通 ADB 成功记录。小米 17 Pro Max（HyperOS 4）使用 Shizuku，普通 ADB 结果可能不同。',
        en: 'Standard ADB worked on Redmi K90 (Android 16). Xiaomi 17 Pro Max (HyperOS 4) used Shizuku. Standard ADB results may differ.',
      },
      verificationStatus: 'method_dependent',
      knownLimitations: {
        'zh-CN': '部分用户反馈卸载后若立即重启或触发应用商店更新，该包可能重新出现；建议卸载后稍候再重启，并按需复检。',
        en: 'Some users report re-appearance after immediate reboot or system store updates; wait briefly before rebooting and re-check periodically.',
      },
      possibleImpact: {
        'zh-CN': '仅涉及系统埋点统计与部分推荐分析，日常基础功能不受影响。',
        en: 'Affects system telemetry and recommendation metrics only; core device features continue working.',
      },
      supportedActions: ['uninstall_user', 'disable_user', 'restore_existing', 'enable_user'],
      recoveryConditions: {
        'zh-CN': '支持通过 `install-existing` 恢复系统预装 APK。',
        en: 'Restorable via `install-existing`.',
      },
      protectedByRom: false,
    },
    {
      id: 'vivo-devicereg',
      family: 'vivo',
      crossVendor: false,
      vendorBrands: ['vivo', 'iqoo'],
      vendorLabel: { 'zh-CN': 'vivo / iQOO', en: 'vivo / iQOO' },
      packageName: 'com.vivo.devicereg',
      componentName: { 'zh-CN': '设备管理（移动/电信自注册）', en: 'Device Management (Mobile/Telecom)' },
      carriers: ['china_mobile', 'china_telecom'],
      purpose: {
        'zh-CN':
          'vivo / iQOO 国行预装的运营商终端管理组件，实测报告记录其采集应用列表与使用时长、定位与基站/Wi-Fi 信息，并包含云端补丁加载逻辑。',
        en: 'Preinstalled vivo/iQOO carrier device management component. Device reports document recording installed apps and usage durations, holding location/cell/Wi-Fi/SMS privileges, and supporting remote patch loading.',
      },
      sources: [
        {
          label: { 'zh-CN': 'vivo 组件实测与分析报告', en: 'vivo Component Analysis Report' },
          url: `${SNAPSHOT}/docs/reports/vivo-telemetry-components.md`,
        },
        {
          label: { 'zh-CN': 'vivo X100 Pro · OriginOS 7 多用户反馈', en: 'vivo X100 Pro · OriginOS 7 profile report' },
          url: `${UPSTREAM_REPO}/discussions/70`,
        },
        {
          label: { 'zh-CN': 'vivo / iQOO 社区机型反馈', en: 'vivo / iQOO Compatibility Notes' },
          url: UPSTREAM_FEEDBACK,
        },
      ],
      verifiedScope: {
        'zh-CN': 'OriginOS / Android 11–17 实测：常规 ADB 与纯 Shizuku 均会被系统拦截。',
        en: 'Tested on OriginOS / Android 11–17: both standard ADB shell and standalone Shizuku are blocked by system protection.',
      },
      verificationStatus: 'verified_protected_rom',
      knownLimitations: {
        'zh-CN':
          'OriginOS 7 有卸载要求 Root、停用也被拒绝的反馈。Dhizuku 设置设备所有者时提示存在多个用户，可能涉及应用分身或隐私空间，与 Shizuku 启动是不同环节。请勿为排错删除用户或空间。',
        en: 'OriginOS 7 reports include root-only removal and refused disabling. Multiple users during Dhizuku device owner setup may reflect cloned apps or private spaces. This is separate from starting Shizuku. Do not delete profiles to troubleshoot.',
      },
      possibleImpact: {
        'zh-CN': '社区 Root/Dhizuku 实测显示常规通话与录音功能正常；受限状态下尝试常规 ADB 仅会返回拒绝错误，不会改变包状态。',
        en: 'Community reports indicate calls and call recording remain functional when removed via elevated tools; attempting standard ADB simply returns a denial without altering state.',
      },
      supportedActions: ['uninstall_user', 'disable_user', 'restore_existing', 'enable_user'],
      recoveryConditions: {
        'zh-CN': '若通过其他方式在用户空间移除，系统分区保留 APK 可用 `install-existing` 恢复（不含历史数据）。',
        en: 'If removed per user via external tools, system APK remains restorable via `install-existing` (without historical app data).',
      },
      protectedByRom: true,
    },
    {
      id: 'huawei-ueinfocheck',
      family: 'huawei',
      crossVendor: false,
      vendorBrands: ['huawei'],
      vendorLabel: { 'zh-CN': '华为（含旧荣耀）', en: 'Huawei (incl. legacy Honor)' },
      packageName: 'com.huawei.android.UEInfoCheck',
      componentName: { 'zh-CN': 'UEInfoCheck（电信/联通核查）', en: 'UEInfoCheck (Telecom / Unicom)' },
      carriers: ['china_telecom', 'china_unicom'],
      purpose: {
        'zh-CN':
          '华为国行固件中以电话进程权限运行的运营商终端信息核查组件，采集双卡 IMEI/IMSI/ICCID、MAC 地址与基站信息并向电信/联通上报（分析报告显示存在明文 HTTP 传输）。',
        en: 'Huawei CN carrier check service running under the phone UID, transmitting dual-SIM IMEI/IMSI/ICCID, MAC address, and cell metadata to China Telecom and China Unicom (plaintext HTTP observed in analysis).',
      },
      sources: [
        {
          label: { 'zh-CN': '华为遥测组件分析报告', en: 'Huawei Telemetry Analysis Report' },
          url: `${SNAPSHOT}/docs/reports/huawei-telemetry-components.md`,
        },
      ],
      verifiedScope: {
        'zh-CN': '华为 EMUI / HarmonyOS 2–4 多款机型实测可通过常规 ADB 卸载。',
        en: 'Verified removable via standard ADB across multiple Huawei EMUI / HarmonyOS devices.',
      },
      verificationStatus: 'verified_adb',
      knownLimitations: {
        'zh-CN': '系统升级后可能重新恢复安装，需要自行复查。',
        en: 'System updates may restore the component.',
      },
      possibleImpact: {
        'zh-CN': '停用电信/联通终端入网核查上报，日常通信功能未见普遍异常。',
        en: 'Disables carrier UE compliance reporting; standard telecom functions remain normal in testing.',
      },
      supportedActions: ['uninstall_user', 'disable_user', 'restore_existing', 'enable_user'],
      recoveryConditions: {
        'zh-CN': '可通过 `cmd package install-existing` 为当前用户恢复预装 APK。',
        en: 'Preinstalled APK can be reinstalled via `cmd package install-existing`.',
      },
      protectedByRom: false,
    },
    {
      id: 'huawei-autoregsms',
      family: 'huawei',
      crossVendor: false,
      vendorBrands: ['huawei'],
      vendorLabel: { 'zh-CN': '华为（含旧荣耀）', en: 'Huawei (incl. legacy Honor)' },
      packageName: 'com.huawei.android.AutoRegSms',
      componentName: { 'zh-CN': 'AutoRegSms（电信自注册短信）', en: 'AutoRegSms (Telecom SMS)' },
      carriers: ['china_telecom'],
      purpose: {
        'zh-CN':
          '华为国行固件中的电信静默短信注册组件，在开机或更换 SIM 卡时向中国电信注册号码发送包含机型、版本及 IMEI/IMSI 的短信。',
        en: 'Huawei CN China Telecom silent SMS registration package that sends device model, firmware version, and hardware/SIM IDs on boot or SIM swap.',
      },
      sources: [
        {
          label: { 'zh-CN': '华为遥测组件分析报告', en: 'Huawei Telemetry Analysis Report' },
          url: `${SNAPSHOT}/docs/reports/huawei-telemetry-components.md`,
        },
      ],
      verifiedScope: {
        'zh-CN': '华为多款国行机型已实测支持用户空间卸载。',
        en: 'Verified removable per user on multiple Huawei CN models.',
      },
      verificationStatus: 'verified_adb',
      knownLimitations: {
        'zh-CN': '部分仅支持 Wi-Fi 的平板或海外版固件不含此包。',
        en: 'Absent on Wi-Fi-only tablets and global firmware variants.',
      },
      possibleImpact: {
        'zh-CN': '停止开机/换卡时的电信静默注册短信，常规短信收发功能不受影响。',
        en: 'Stops automatic telecom registration SMS while leaving standard messaging unaffected.',
      },
      supportedActions: ['uninstall_user', 'disable_user', 'restore_existing', 'enable_user'],
      recoveryConditions: {
        'zh-CN': '可通过 `install-existing` 恢复系统预装 APK。',
        en: 'Restorable via `install-existing`.',
      },
      protectedByRom: false,
    },
    {
      id: 'huawei-regservice',
      family: 'huawei',
      crossVendor: false,
      vendorBrands: ['huawei'],
      vendorLabel: { 'zh-CN': '华为', en: 'Huawei' },
      packageName: 'com.huawei.regservice',
      componentName: { 'zh-CN': 'RegService（移动终端管理）', en: 'RegService (China Mobile DM)' },
      carriers: ['china_mobile'],
      purpose: {
        'zh-CN':
          '华为国行预装的中国移动终端管理服务，以电话进程权限常驻，采集手机号、双卡标识、已装/预装应用列表、Wi-Fi、基站及流量，并具备远程补丁加载能力。',
        en: 'Huawei CN China Mobile DM service running persistently under phone privileges, reporting phone number, dual-SIM IDs, app lists, Wi-Fi/cell metadata, and traffic, with dynamic patch loading.',
      },
      sources: [
        {
          label: { 'zh-CN': '华为遥测组件分析报告', en: 'Huawei Telemetry Analysis Report' },
          url: `${SNAPSHOT}/docs/reports/huawei-telemetry-components.md`,
        },
      ],
      verifiedScope: {
        'zh-CN': '华为多款国行机型已实测可通过常规 ADB 卸载。',
        en: 'Verified removable via standard ADB on multiple Huawei CN devices.',
      },
      verificationStatus: 'verified_adb',
      knownLimitations: {
        'zh-CN': '系统 OTA 更新后可能恢复，需自行检查。',
        en: 'May return after firmware OTA updates.',
      },
      possibleImpact: {
        'zh-CN': '停止中国移动终端运维上报，常规通话与蜂窝数据未见异常。',
        en: 'Stops China Mobile terminal DM reporting without breaking regular voice or mobile data.',
      },
      supportedActions: ['uninstall_user', 'disable_user', 'restore_existing', 'enable_user'],
      recoveryConditions: {
        'zh-CN': '支持通过 `install-existing` 恢复系统预装 APK（不恢复先前清除的数据）。',
        en: 'Restorable via `install-existing` (APK only, not previously deleted app data).',
      },
      protectedByRom: false,
    },
    {
      id: 'honor-ueinfocheck',
      family: 'honor',
      crossVendor: false,
      vendorBrands: ['honor'],
      vendorLabel: { 'zh-CN': '荣耀', en: 'Honor' },
      packageName: 'com.hihonor.android.UEInfoCheck',
      componentName: { 'zh-CN': 'UEInfoCheck（荣耀电信/联通核查）', en: 'UEInfoCheck (Honor Telecom/Unicom)' },
      carriers: ['china_telecom', 'china_unicom'],
      purpose: {
        'zh-CN':
          '荣耀 MagicOS 国行固件中的电信/联通终端核查服务，采集 SIM 标识、固件版本、蜂窝信号与 VoLTE 状态并上报运营商。',
        en: 'Honor MagicOS CN carrier compliance component that samples SIM identifiers, firmware versions, cellular signal, and VoLTE state for China Telecom and China Unicom.',
      },
      sources: [
        {
          label: { 'zh-CN': '荣耀三项组件实测分析', en: 'Honor Components Discussion' },
          url: `${UPSTREAM_REPO}/discussions/55#discussioncomment-19922055`,
        },
      ],
      verifiedScope: {
        'zh-CN': 'MagicOS 多代版本（最高覆盖至 MagicOS 11 / Android 17）实测可正常卸载。',
        en: 'Verified removable across MagicOS releases up to Android 17.',
      },
      verificationStatus: 'verified_adb',
      knownLimitations: {
        'zh-CN': '早期过渡机型可能仍使用 `com.huawei.*` 包名，可在本页完整目录中一并核查。',
        en: 'Older transitional Honor devices may still ship `com.huawei.*` package names.',
      },
      possibleImpact: {
        'zh-CN': '停止运营商终端合规上报，常规网络与 VoLTE 通话未见普遍异常。',
        en: 'Stops carrier reporting; standard networking and VoLTE remain unaffected in community reports.',
      },
      supportedActions: ['uninstall_user', 'disable_user', 'restore_existing', 'enable_user'],
      recoveryConditions: {
        'zh-CN': '可通过 `install-existing` 恢复预装 APK。',
        en: 'Restorable via `install-existing`.',
      },
      protectedByRom: false,
    },
    {
      id: 'honor-autoregsms',
      family: 'honor',
      crossVendor: false,
      vendorBrands: ['honor'],
      vendorLabel: { 'zh-CN': '荣耀', en: 'Honor' },
      packageName: 'com.hihonor.android.AutoRegSms',
      componentName: { 'zh-CN': 'AutoRegSms（荣耀电信短信注册）', en: 'AutoRegSms (Honor Telecom SMS)' },
      carriers: ['china_telecom'],
      purpose: {
        'zh-CN':
          '荣耀国行固件中的中国电信静默短信自注册组件，在开机、换卡或 IMS 状态变化时向运营商注册端口发送设备与 SIM 标识。',
        en: 'Honor CN China Telecom silent SMS registration package triggered on boot, SIM swap, or IMS state changes.',
      },
      sources: [
        {
          label: { 'zh-CN': '荣耀三项组件实测分析', en: 'Honor Components Discussion' },
          url: `${UPSTREAM_REPO}/discussions/55#discussioncomment-19922055`,
        },
      ],
      verifiedScope: {
        'zh-CN': '荣耀 MagicOS 国行机型实测支持用户空间卸载。',
        en: 'Verified removable via ADB on Honor MagicOS CN devices.',
      },
      verificationStatus: 'verified_adb',
      knownLimitations: {
        'zh-CN': '系统升级后可能重新预置。',
        en: 'May be restored after OS upgrades.',
      },
      possibleImpact: {
        'zh-CN': '仅停止自动注册短信；若使用电信卫星通信等特殊业务并遇注册异常，可随时恢复预装 APK。',
        en: 'Stops silent registration SMS; restore the APK if using specialized carrier services such as satellite registration.',
      },
      supportedActions: ['uninstall_user', 'disable_user', 'restore_existing', 'enable_user'],
      recoveryConditions: {
        'zh-CN': '支持通过 `install-existing` 恢复系统预装 APK。',
        en: 'Restorable via `install-existing`.',
      },
      protectedByRom: false,
    },
    {
      id: 'honor-regservice',
      family: 'honor',
      crossVendor: false,
      vendorBrands: ['honor'],
      vendorLabel: { 'zh-CN': '荣耀', en: 'Honor' },
      packageName: 'com.hihonor.regservice',
      componentName: { 'zh-CN': 'RegService（荣耀移动 DM）', en: 'RegService (Honor China Mobile DM)' },
      carriers: ['china_mobile'],
      purpose: {
        'zh-CN':
          '荣耀国行预装的中国移动终端管理客户端，监听 SIM、5G 与 VoLTE 状态并定期执行心跳、网络与位置信息快照上报。',
        en: 'Honor CN China Mobile DM client monitoring SIM, 5G, and VoLTE changes for periodic heartbeat and network/location snapshot reporting.',
      },
      sources: [
        {
          label: { 'zh-CN': '荣耀三项组件实测分析', en: 'Honor Components Discussion' },
          url: `${UPSTREAM_REPO}/discussions/55#discussioncomment-19922055`,
        },
      ],
      verifiedScope: {
        'zh-CN': 'MagicOS 国行机型已实测可正常卸载。',
        en: 'Verified removable on Honor MagicOS CN devices.',
      },
      verificationStatus: 'verified_adb',
      knownLimitations: {
        'zh-CN': '系统升级后需自行检查状态。',
        en: 'Check status again after OTA firmware upgrades.',
      },
      possibleImpact: {
        'zh-CN': '停止移动终端 DM 上报，日常通信不受影响。',
        en: 'Stops China Mobile DM telemetry with no regular telephony impact.',
      },
      supportedActions: ['uninstall_user', 'disable_user', 'restore_existing', 'enable_user'],
      recoveryConditions: {
        'zh-CN': '支持通过 `install-existing` 恢复预装 APK。',
        en: 'Restorable via `install-existing`.',
      },
      protectedByRom: false,
    },
    {
      id: 'flyme-regservice',
      family: 'flyme',
      crossVendor: false,
      vendorBrands: ['meizu', 'flyme'],
      vendorLabel: { 'zh-CN': '魅族 / Flyme', en: 'Meizu / Flyme' },
      packageName: 'com.meizu.regservice',
      componentName: { 'zh-CN': 'RegService（Flyme 移动注册）', en: 'RegService (Flyme China Mobile)' },
      carriers: ['china_mobile'],
      purpose: {
        'zh-CN':
          'Flyme 国行固件预装的中国移动终端注册与管理组件，用于后台上报设备与 SIM 入网标识（上游尚未完成完整逆向拆包审计）。',
        en: 'Flyme CN preinstalled China Mobile registration service for reporting device and SIM enrollment identifiers (full decompilation audit pending upstream).',
      },
      sources: [
        {
          label: { 'zh-CN': 'TelemetryCleaner 组件清单', en: 'TelemetryCleaner Package List' },
          url: UPSTREAM_README,
        },
      ],
      verifiedScope: {
        'zh-CN': 'Flyme 社区反馈已实测卸载可行，但完整采集边界尚未独立拆包验证。',
        en: 'Community-tested removable on Flyme; full collection boundaries have not been independently reverse-engineered.',
      },
      verificationStatus: 'verified_adb',
      knownLimitations: {
        'zh-CN': '缺少完整静态拆包报告，建议操作前确认自身使用需求。',
        en: 'Lacks a full static audit report; review carefully before removing.',
      },
      possibleImpact: {
        'zh-CN': '影响中国移动终端入网登记，常规使用暂未见严重回归反馈。',
        en: 'Affects China Mobile terminal registration; no severe general regressions documented.',
      },
      supportedActions: ['uninstall_user', 'disable_user', 'restore_existing', 'enable_user'],
      recoveryConditions: {
        'zh-CN': '可通过 `install-existing` 恢复预装 APK。',
        en: 'Restorable via `install-existing`.',
      },
      protectedByRom: false,
    },
    {
      id: 'motorola-regservice',
      family: 'motorola',
      crossVendor: false,
      vendorBrands: ['motorola', 'lenovo'],
      vendorLabel: { 'zh-CN': '摩托罗拉 / 联想', en: 'Motorola / Lenovo' },
      packageName: 'com.motorola.regservice',
      componentName: { 'zh-CN': 'RegService（移动/电信注册）', en: 'RegService (Mobile / Telecom)' },
      carriers: ['china_mobile', 'china_telecom'],
      purpose: {
        'zh-CN':
          '摩托罗拉 / 联想国行固件中常驻电话进程的运营商管理包，内部集成中国移动 DM（应用/流量/位置采集及远程补丁）与中国电信 HTTP/静默短信自注册模块。',
        en: 'Persistent Motorola/Lenovo CN carrier service under phone UID combining China Mobile DM (app/traffic/location telemetry and dynamic patches) with China Telecom HTTP and silent SMS registration.',
      },
      sources: [
        {
          label: { 'zh-CN': '摩托罗拉 APK 拆包线索 #59', en: 'Motorola APK Analysis Issue #59' },
          url: `${UPSTREAM_REPO}/issues/59`,
        },
        {
          label: { 'zh-CN': '社区机型实测说明', en: 'Community Feedback Summary' },
          url: UPSTREAM_FEEDBACK,
        },
      ],
      verifiedScope: {
        'zh-CN': 'Moto g100s / 联想机型已拆包核实；实测免 Root ADB `pm disable-user` 可停用，卸载结果待更多机型验证。',
        en: 'APK statically verified on Moto/Lenovo CN units; `pm disable-user` verified without root, while full uninstall remains pending wider device confirmation.',
      },
      verificationStatus: 'verified_disable_only',
      knownLimitations: {
        'zh-CN': '建议优先使用「停用」而非卸载；部分固件在联通卡环境下默认处于停用状态。',
        en: 'Prefer disabling over uninstalling; some firmwares leave it disabled by default on non-matching SIMs.',
      },
      possibleImpact: {
        'zh-CN': '停用运营商自注册与 DM 上报；未验证全面卸载对特定版本电话进程的影响。',
        en: 'Stops carrier DM and registration reporting; full uninstall impact on phone-UID bindings is less tested than disabling.',
      },
      supportedActions: ['disable_user', 'enable_user', 'restore_existing'],
      recoveryConditions: {
        'zh-CN': '停用状态可直接通过 `pm enable` 恢复且保留应用数据；卸载后可通过 `install-existing` 恢复 APK。',
        en: 'Disabling is cleanly reversible via `pm enable` preserving app data; uninstall restores APK only via `install-existing`.',
      },
      protectedByRom: false,
    },
    {
      id: 'nubia-register',
      family: 'nubia',
      crossVendor: false,
      vendorBrands: ['nubia', 'redmagic', 'zte'],
      vendorLabel: { 'zh-CN': '努比亚 / 红魔', en: 'Nubia / REDMAGIC' },
      packageName: 'cn.nubia.register',
      componentName: { 'zh-CN': 'RegisterApplication（电信自注册）', en: 'RegisterApplication (Telecom)' },
      carriers: ['china_telecom'],
      purpose: {
        'zh-CN':
          '初代红魔等努比亚国行机型预装的中国电信终端自注册包，用于在后台读取并上报 IMEI/MEID 与 SIM 卡标识（尚未完成独立拆包审计）。',
        en: 'China Telecom auto-registration package observed on early REDMAGIC / Nubia CN devices for reporting hardware and SIM IDs (independent decompilation audit pending).',
      },
      sources: [
        {
          label: { 'zh-CN': 'TelemetryCleaner 组件清单', en: 'TelemetryCleaner Package List' },
          url: UPSTREAM_README,
        },
      ],
      verifiedScope: {
        'zh-CN': '上游标注为未实测验证，请谨慎操作并优先尝试停用。',
        en: 'Marked unverified upstream; proceed cautiously and consider disabling before uninstalling.',
      },
      verificationStatus: 'unverified',
      knownLimitations: {
        'zh-CN': '缺少真机卸载回归测试记录，实际可用操作以设备返回为准。',
        en: 'No verified uninstall regression report yet; device enforcement varies by ROM version.',
      },
      possibleImpact: {
        'zh-CN': '未实测，建议操作前做好必要备份或仅停用观察。',
        en: 'Unverified on live hardware; prefer disabling first so state can be easily reverted.',
      },
      supportedActions: ['disable_user', 'enable_user', 'restore_existing'],
      recoveryConditions: {
        'zh-CN': '可通过 `pm enable` 或 `install-existing` 恢复。',
        en: 'Reversible via `pm enable` (if disabled) or `install-existing` (APK only).',
      },
      protectedByRom: false,
    },
  ],
};
