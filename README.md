# Lyxii ADB

**简体中文** · [English](./README.en.md)

Lyxii ADB 是一个纯静态、隐私优先、运行在现代 Chromium 浏览器中的开源 Android USB 设备管理工具，采用 **Material 3 Expressive** 设计语言与 **TypeScript Strict Mode** 构建，目标部署于 Cloudflare Pages（`adb.lyxii.dev`）。

> 本项目不含任何后端服务、数据库、账户系统、本地 ADB 桥接程序、Android 辅助应用、第三方运行时 CDN 或用户遥测。所有核心设备通信均在你的浏览器与 Android 设备之间通过 WebUSB 本地完成。

## 核心功能

- **WebUSB ADB 设备连接与认证**：基于 Tango ADB 实现浏览器端原生 USB 连接、RSA 公钥认证、手机端授权引导、USB 意外断开处理、设备切换隔离、接口占用提示以及多平台 USB 驱动排查说明。
- **可控的 RSA 密钥策略**：ADB 私钥默认仅保存在当前标签页内存中（会话级）；用户可主动选择持久化保存在本机浏览器 IndexedDB，或随时一键清除浏览器本地密钥（界面明确区分「清除浏览器密钥」与「在 Android 端撤销 USB 调试授权」）。
- **只读设备概览**：连接后默认仅执行只读查询，展示厂商/品牌/型号、Android 版本与 API Level、构建版本、安全补丁日期、CPU ABI、内存与共享存储、电池电量/温度/充电状态及 USB/ADB 会话详情；支持在首页直接拖放文件或文件夹快速上传至 `/sdcard/Download/Lyxii_ADB/`（目录仅在你发起上传后创建）。
- **流式文件管理器与传输中心**：默认进入 `/sdcard`，支持面包屑路径与路径编辑、列表/网格视图、排序与目录搜索、多选、文件及文件夹递归流式上传与下载、新建文件夹、重命名、复制、移动、删除及受限大小的图片预览。下载优先使用 File System Access API 流式落盘，避免大文件耗尽浏览器内存；同名文件始终提示选择「覆盖 / 跳过 / 保留两份」。
- **可审计的厂商遥测组件管理**：仅基于结构化、版本化、可审计的精确包名规则库进行比对检测（参考 [TelemetryCleaner](https://github.com/Eynnzerr/TelemetryCleaner) 与公开实测报告），绝不使用关键词启发式猜测、AI 风险评分或自动批量删除。支持跨厂商独立检测、按目标 Android 用户空间操作、操作前预览真实 ADB 指令、执行后重读包状态校验结果，并对 OPPO/一加/realme/vivo/iQOO 等 ROM 保护机型展示针对性说明。
- **Shizuku 一键启动**：检测 `moe.shizuku.privileged.api` 安装状态、版本与可用启动路径（自动区分 `libshizuku.so` 原生启动器与旧版 `start.sh`），通过当前 USB ADB 启动服务并展示真实命令输出与进程状态校验。
- **应用管理器**：支持用户应用 / 系统应用 / 已停用 / 已卸载预装应用分类浏览、APK 与 Split APK 流式安装、APK 提取、停用/启用、按用户卸载及恢复系统预装 APK，对系统应用修改提供额外风险确认。

## 浏览器兼容性

- 需要支持 **WebUSB API**、**Web Streams API** 与 **Web Crypto API** 的现代桌面 Chromium 内核浏览器（Chrome、Microsoft Edge、Brave、Vivaldi、Opera 等）。
- 流式下载大文件及多文件/文件夹下载依赖 Chromium 的 **File System Access API**（`showSaveFilePicker` / `showDirectoryPicker`）；在不支持流式落盘的浏览器中，单个文件下载受 128 MiB 安全内存上限约束。
- 必须在安全上下文（`https://` 或 `http://localhost`）中运行。
- Firefox 与 Safari 目前未内置 WebUSB 支持。

详细兼容性与 USB 驱动说明请参阅 [docs/device-compatibility.md](./docs/device-compatibility.md)。

## 本地开发

环境要求：Node.js 22+ 与 pnpm 10+。

```bash
# 安装依赖（锁定版本）
pnpm install

# 启动本地开发服务器
pnpm dev

# 仅用于界面验证的隔离 Mock 模式（不会包含在生产构建中）
pnpm dev:mock

# 严格 TypeScript 类型检查
pnpm typecheck

# 单元测试（Vitest）
pnpm test

# 端到端浏览器测试（Playwright）
pnpm test:e2e

# 生产构建（输出纯静态目录 dist/）
pnpm build
```

## 部署到 Cloudflare Pages

Lyxii ADB 为纯静态前端应用，无需 Pages Functions 或 Workers：

- **构建命令**：`pnpm build`
- **输出目录**：`dist`
- **安全响应头**：由 `public/_headers` 自动复制到 `dist/_headers`，包含严格 CSP、`Permissions-Policy: usb=(self), ...`、`X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff` 与 `Referrer-Policy: no-referrer`。

## USB 连接排查要点

1. **接口占用冲突**：浏览器 WebUSB 无法与桌面端本地 ADB Server（`adb.exe` / Android Studio / scrcpy）同时占用同一台设备的 ADB USB 接口。如提示接口被占用，请先执行 `adb kill-server` 或关闭占用程序后重试。
2. **手机端首次授权**：浏览器使用独立的 RSA 密钥对，不会读取本地电脑 `~/.android/adbkey`。首次连接时请解锁手机并在「允许 USB 调试吗？」弹窗中确认授权。
3. **Windows 驱动**：如设备未出现在选择器或拒绝访问，请安装 Google USB Driver 或厂商官方 WinUSB 驱动。
4. **Linux 权限**：请为设备厂商 VID 配置 udev 规则（`SUBSYSTEM=="usb", ATTR{idVendor}=="...", MODE="0666", GROUP="plugdev"`）并重新插拔 USB 数据线。

## 安全模型与已知限制

- 完整安全模型请参阅 [SECURITY.md](./SECURITY.md)。
- 架构设计说明请参阅 [docs/architecture.md](./docs/architecture.md)。
- 遥测规则库说明与贡献方式请参阅 [docs/telemetry-rules.md](./docs/telemetry-rules.md) 与 [CONTRIBUTING.md](./CONTRIBUTING.md)。
- 第三方依赖、字体与规则数据版权声明请参阅 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。

**已知限制：**

- 第一版仅支持 USB ADB，不提供无线 ADB、TCP 5555、mDNS 或本地 WebSocket 桥接。
- 不实现 Shizuku Binder 代理、Dhizuku 权限代理、Device Owner 配置、Root 提权或 ROM 系统保护绕过。
- ADB 操作具有较高系统权限，错误的删除、卸载或系统应用修改可能导致数据丢失或系统异常；请始终核对操作确认弹窗中的目标设备、用户空间与 ADB 指令。

## 许可证

本项目采用 **BSD-2-Clause** 许可证，详见 [LICENSE](./LICENSE)。
