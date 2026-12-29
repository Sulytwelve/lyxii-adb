# Lyxii ADB

**简体中文** · [English](./README.en.md)

Lyxii ADB 是 [sulytwelve · Lyxii](https://lyxii.dev/zh/) 开发的安卓网页调试与设备管理工具（Web ADB）。打开 [adb.lyxii.dev](https://adb.lyxii.dev/)，通过 WebUSB 连接手机，即可传输文件、安装 APK、使用 ADB Shell 和激活 Shizuku。项目使用 TypeScript、Tango ADB 和 Material 3 Expressive。

连接时请核对站点来源和设备。页面和字体来自静态站点，设备通信只在浏览器与手机之间进行。应用没有设备操作后端、账户、遥测、远程脚本或本地桥接程序。静态托管商仍会处理网页请求。点击外部资料会访问对应网站。

## 核心功能

- **WebUSB ADB 设备连接与认证**：基于 Tango ADB 实现浏览器端原生 USB 连接、RSA 公钥认证、手机端授权引导、USB 意外断开处理、设备切换隔离、接口占用提示以及多平台 USB 驱动排查说明。
- **可控的 RSA 密钥策略**：ADB 私钥默认仅保存在当前标签页内存中（会话级）。用户可确认后保存到本站 IndexedDB，私钥未加密。切回会话模式会删除持久副本，清除操作只作用于当前浏览器（界面明确区分「清除浏览器密钥」与「在 Android 端撤销 USB 调试授权」）。
- **只读设备概览与原始设备详情（Raw Device Inspector）**：连接后默认仅执行只读查询，概览页展示核心硬件、内存/存储/电池与快速拖放上传（`/sdcard/Download/Lyxii_ADB/`）。独立的「设备详情」页按需懒加载标识符、系统与安全、芯片与屏幕、内存与挂载、电池与温控、网络与蓝牙、相机与传感器及本地 `BigInt` 64/128-bit 进制转换工具；严格区分原始值、计算值、权限受限、不可用与读取失败，**不内置也不联网查询任何商业硬件型号映射库**，敏感标识符默认内存遮蔽与脱敏导出，支持查看原始 ADB 输出，并提供 Google 未认证设备注册纯链接入口与用户主动触发的蓝牙设置快捷跳转。
- **交互式 ADB 终端**。桌面可从侧栏打开，窄屏从「概览」里的「ADB 终端」进入。手动开启后，直接输入手机 Shell 命令，例如 `pwd`。切换页面会保留当前目录和正在运行的程序，结束会话或断开设备后清空终端。内置八条常用查询，含 `top` 和 `logcat`，可用 Ctrl+C 中断。在 Shell 提示符下，选择命令或确认粘贴只会填入一行，按回车执行。终端有权修改设备数据，图形界面的操作确认和用户选择不适用于手动命令。
- **流式文件管理器与传输中心**：默认进入 `/sdcard`，支持面包屑路径与路径编辑、列表/网格视图、排序与目录搜索、多选、文件及文件夹递归流式上传与下载、新建文件夹、重命名、复制、移动、删除及受限大小的图片预览。下载优先使用 File System Access API 流式落盘，避免大文件耗尽浏览器内存；上传与目录下载遇到同名文件时提示选择「覆盖 / 跳过 / 保留两份」，单文件另存为使用浏览器原生确认。
- **可审计的厂商遥测组件管理**：仅基于结构化、版本化、可审计的精确包名规则库进行比对检测（参考 [TelemetryCleaner](https://github.com/Eynnzerr/TelemetryCleaner) 与公开实测报告），绝不使用关键词启发式猜测、AI 风险评分或自动批量删除。支持跨厂商独立检测、按目标 Android 用户空间操作、操作前预览真实 ADB 指令、执行后重读包状态校验结果，并对 OPPO/一加/realme/vivo/iQOO 等 ROM 保护机型展示针对性说明。
- **Shizuku 与兼容服务**。支持 Shizuku、Shizuku-Next、MonetSU、Stellar 和 Shevery。选择项目后检查用户 0 下的安装信息和原生启动器，预览命令，点击启动后通过当前 USB ADB 执行并复查进程。原版 Shizuku 另保留需确认的旧版 `start.sh`。Shizuku 与 Next 共用包名，实际启动手机上安装的版本。Shevery 和 Shizuku 都使用 `shizuku_server`，请在应用内确认激活状态。
- **应用管理器与安装包安装器**：支持用户应用 / 系统应用 / 已停用 / 已卸载预装应用分类浏览、APK / APKS / XAPK / 标准 ZIP APKM 流式安装（按设备 ABI、屏幕密度、语言与 SDK 自动筛选兼容 Split、支持安装前审核、命令预览、失败自动 `install-abandon` 清理、`INSTALL_FAILED_*` 诊断及 XAPK 内可选 OBB 流式推送与覆盖/跳过/取消冲突确认，暂不支持 `.aab`）、APK 提取、停用/启用、按用户卸载及恢复系统预装 APK，对系统应用修改提供额外风险确认。

## 浏览器兼容性

- 需要支持 **WebUSB API**、**Web Streams API** 与 **Web Crypto API** 的现代桌面 Chromium 内核浏览器。本次真机验证使用 Windows 桌面 Chrome，其他 Chromium 浏览器和移动端 OTG 仍需单独验证。
- 流式下载大文件及多文件/文件夹下载依赖 Chromium 的 **File System Access API**（`showSaveFilePicker` / `showDirectoryPicker`）；在不支持流式落盘的浏览器中，单个文件下载受 128 MiB 安全内存上限约束。
- 必须在安全上下文（`https://` 或 `http://localhost`）中运行。
- Firefox 与 Safari 目前未内置 WebUSB 支持。

详细兼容性与 USB 驱动说明请参阅 [docs/device-compatibility.md](./docs/device-compatibility.md)。

## 本地开发

本次验证使用 Node.js 26 和 pnpm 12。首次运行浏览器测试前执行 `pnpm exec playwright install chromium`。请分别运行下列命令，测试前先停止同一项目的 Vite 开发服务。

```bash
# 安装依赖（锁定版本）
pnpm install --frozen-lockfile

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

# 重建并检查生产目录、CSP、网络请求和浏览器性能样本
pnpm test:production

# 单独选择运行。需要桌面 Chrome、测试手机、手动 WebUSB 选择和手机端授权
pnpm test:device

# 单独验证交互式终端，需要相同的手动授权
pnpm test:device:shell
```

普通测试不会触碰真实设备。`tests/device/read-only.mjs` 会依次读取概览、共享目录、规则匹配、Shizuku 状态、应用清单和设备详情，再断开并检查 USB 句柄。终端专项测试只读取概览并在 Shell 中查询 Android 版本、中断短暂等待、输出固定标记、验证切页恢复和退出。两种测试都不保存截图、跟踪或设备输出。手机是否保存调试授权取决于用户在手机上的选择。

增加图标字面量后运行 `uv run scripts/subset-icons.py`。更新依赖后运行 `pnpm notices` 并审阅生成的 `public/notices.txt`。

## 部署到 Cloudflare Pages

建议使用独立项目和独立来源，保持预览受限。部署前关闭脚本注入和分析功能，并核对 [安全模型](./SECURITY.md) 与 [设备兼容性](./docs/device-compatibility.md)。

Git 部署时，Pages 会一并部署根目录的 `functions/`。仅首页 `/` 使用边缘函数选择公开文档格式，普通首页请求也计入函数用量。其他路径由静态资源服务处理。只托管 `dist/` 也可使用完整应用和文档直链，但首页不会按请求头选择 Markdown。

- **构建命令**：`pnpm build`
- **输出目录**：`dist`
- **安全响应头**：由 `public/_headers` 自动复制到 `dist/_headers`，包含严格 CSP、`Permissions-Policy: usb=(self), ...`、`X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff` 与 `Referrer-Policy: no-referrer`。

## 机器可读文档

从 [llms.txt](https://adb.lyxii.dev/llms.txt) 可找到[中文](https://adb.lyxii.dev/markdown/index.md)和[英文](https://adb.lyxii.dev/markdown/en/index.md)指南。更新 `docs/web-adb.*.md` 即可修改说明，构建时会自动附加公开遥测规则库的版本、实测范围与来源。

首页默认返回 HTML。显式请求 `Accept: text/markdown` 且其权重不低于 HTML 时返回 Markdown，默认中文，可用 `Accept-Language: en` 选择英文。文档不包含设备数据，也不提供远程控制接口。

## USB 连接排查要点

1. **接口占用冲突**：浏览器 WebUSB 无法与桌面端本地 ADB Server（`adb.exe` / Android Studio / scrcpy）同时占用同一台设备的 ADB USB 接口。如提示接口被占用，先关闭占用程序。确认没有其他会话需要该服务时才执行 `adb kill-server`。
2. **手机端首次授权**：浏览器使用独立的 RSA 密钥对，不会读取本地电脑 `~/.android/adbkey`。首次连接时请解锁手机并在「允许 USB 调试吗？」弹窗中确认授权。
3. **Windows 驱动**：如设备未出现在选择器或拒绝访问，请安装 Google USB Driver 或厂商官方 WinUSB 驱动。
4. **Linux 权限**：请为设备厂商 VID 配置 udev 规则（`SUBSYSTEM=="usb", ATTR{idVendor}=="...", MODE="0666", GROUP="plugdev"`）并重新插拔 USB 数据线。

## 安全模型与已知限制

- 完整安全模型请参阅 [SECURITY.md](./SECURITY.md)。
- 架构设计说明请参阅 [docs/architecture.md](./docs/architecture.md)。
- 遥测规则库说明与贡献方式请参阅 [docs/telemetry-rules.md](./docs/telemetry-rules.md) 与 [CONTRIBUTING.md](./CONTRIBUTING.md)。
- 第三方依赖、字体与规则数据版权声明请参阅 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。

### 已知限制

- 上传先写入同目录临时文件，再校验大小并改名。断线可能留下 `.lyxii-*.part`，批量任务没有整体回滚。文件选择器无法表示空上传目录。递归下载遇到链接或特殊文件会中止。设备上其他程序并发修改路径仍有风险。
- 16 MiB 预览上限针对压缩文件，解码内存可能更高。目录元数据随条目数量增长。旧版 Sync 无法区分不存在与无权访问时会拒绝继续。
- 规则命中只说明品牌或包名符合条件。操作需要确认并重新读取状态。恢复系统 APK 无法恢复已删除的数据。旧版 Shizuku 脚本来自共享存储，不能验证其内容，来源不明时请取消。

- 第一版仅支持 USB ADB，不提供无线 ADB、TCP 5555、mDNS 或本地 WebSocket 桥接。
- 不实现 Shizuku Binder 代理、Dhizuku 权限代理、Device Owner 配置、Root 提权或 ROM 系统保护绕过。
- ADB 操作具有较高系统权限，错误的删除、卸载或系统应用修改可能导致数据丢失或系统异常；请始终核对操作确认弹窗中的目标设备、用户空间与 ADB 指令。

## 许可证

本项目采用 **BSD-2-Clause** 许可证，详见 [LICENSE](./LICENSE)。
