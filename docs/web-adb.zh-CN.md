# Lyxii ADB · 在线安卓设备管理工具

[打开网页版](https://adb.lyxii.dev/) · [English](https://adb.lyxii.dev/markdown/en/index.md) · [GitHub 源码](https://github.com/Sulytwelve/lyxii-adb)

Lyxii ADB 是一款免费的 Web ADB 工具。电脑浏览器通过 WebUSB 与安卓手机或平板直连，无需在电脑上安装 ADB 客户端。这份文档介绍公开功能，不包含任何已连接设备的状态。读取网页不会获得手机访问权。

## 如何连接

1. 在电脑上使用支持 WebUSB 的 Chrome 或 Edge 打开 https://adb.lyxii.dev/，核对域名。
2. 在 Android 设备的开发者选项中开启 USB 调试，解锁屏幕并使用支持数据传输的 USB 线连接电脑。
3. 点击「选择并连接 USB 设备」，在浏览器中选择目标设备。若手机弹出 USB 调试授权请求，确认电脑可信后再允许。
4. 初次连接只读取设备信息。操作前核对设备和目标用户。使用完毕请断开连接。

## 连接后可以做什么

- **设备概览与详情**：查看 Android 版本、电量、内存、存储和系统属性。分享截图前检查是否包含设备标识。
- **文件管理**：浏览 ADB 有权访问的目录，预览、上传或下载文件。初始目录为 `/sdcard`，可访问范围取决于设备权限。
- **应用管理**：按用户查看应用，检查版本、提取 APK、停用或重新启用。支持 APK、分包 APK、APKS、XAPK 和 APKM 安装，不直接安装 AAB。
- **服务启动**：按设备实际安装的版本启动 Shizuku、Shizuku-Next、MonetSU、Stellar 或 Shevery。网站不会自动安装这些应用。重启后可能需要再次激活。
- **ADB 终端**：从设备概览进入交互式 Shell，可选常用命令或手动输入。终端命令可能更改或删除数据，执行前请核对内容。
- **遥测组件管理**：按精确包名扫描，显示当前用户下的状态。用户确认后才执行变更，并回读状态。卸载可能清除应用数据，恢复预装包无法找回已清除的数据。停用需另行确认。

## 连接与操作排查

- 浏览器不支持 WebUSB 时，请换用支持该接口的桌面浏览器。找不到设备时检查数据线、USB 调试、系统驱动以及其他 ADB 程序或标签页是否占用接口。
- 遇到 USB 传输中断，请重新连接并核实设备状态，再决定是否重试安装或卸载。
- 出现 `only root can delete system app for a particular user` 表示当前命令被系统拒绝。其他工具的成功记录不代表普通 ADB 可用。本站不配置设备所有者，也不绕过系统保护。

## 隐私与授权

设备通信在浏览器与设备之间进行。站点托管服务处理正常网页请求，网页没有远程操作设备的 API。诊断报告仅在本地生成，由用户自行复制。选择在浏览器中保存 ADB 密钥会将未加密私钥保存在此站点的 IndexedDB 中，请只在可信的个人电脑上使用。

[设备兼容性](https://github.com/Sulytwelve/lyxii-adb/blob/main/docs/device-compatibility.md) · [安全模型](https://github.com/Sulytwelve/lyxii-adb/blob/main/SECURITY.md) · [项目介绍](https://lyxii.dev/zh/notes/lyxii-adb/)

## 遥测组件规则库

以下是公开规则，不代表你的设备已安装这些组件。实测结果与固件、操作方式和用户空间有关。
