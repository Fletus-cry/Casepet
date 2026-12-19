# Casepet

基于 Electron + PixiJS 的 Windows 桌面宠物，支持 **Live2D（Cubism 4）** 与 **Spine** 模型，
可换装、换背景、多桌宠同屏，并针对长时间挂机做了性能优化。

> 项目内置的模型与壁纸来自《重返未来：1999》，版权归原权利方所有，仅供学习交流，
> 详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 截图

**梅蕾尔 · Live2D**

<img src="docs/screenshots/sonetto-live2d.png" width="720" alt="十四行诗 Live2D 桌面立绘">

**斯奈德 · Spine**

<img src="docs/screenshots/schneider-spine.png" width="720" alt="斯奈德 Spine 桌面模型">

**选项面板 · Q版桌宠**

<img src="docs/screenshots/sonetto-chibi-options.png" width="720" alt="选项面板与十四行诗 Q 版桌宠">

**桌面模式 · 缩放 345%**

<img src="docs/screenshots/sonetto-desktop-345.png" width="720" alt="桌面模式下 345% 缩放的十四行诗 Live2D">

## 功能特性

- **双模型格式**：Live2D（`.model3.json`）与 Spine（`.skel` + `.atlas`）
- **多桌宠**：最多同时存在多个桌宠窗口，可分别设置模型与缩放
- **模型管理**：在线模型 ID / 链接导入、本地文件夹、ZIP 批量导入，支持重命名、批量删除、批量导出
- **主题与壁纸**：10 张内置背景一键切换为系统壁纸，另有主题色、面板透明度与「更多背景」外链
- **时间动态壁纸**：内置桌面壁纸宿主，按自定义时间表在不同图片间交叉淡入切换（时段数量任意，支持 1 张静态组）；无需安装 Lively（Beta，仅 Windows），可选导出 Lively 兼容包
- **桌面模式**：把桌宠嵌入桌面层，不遮挡其他窗口
- **性能模式**：省电 / 平衡 / 流畅三档，按待机与动作状态动态限帧
- **自动动作**：随机播放空闲动作与表情，间隔可调
- **开机自启动**：安装版可在选项页一键开启（写入当前用户登录项）
- **中文界面**：内置思源宋体与 GFS Didot 子集字体，无需系统额外安装

## 下载与安装

前往 [Releases](../../releases) 下载最新 `Casepet-v2.0-setup.exe`：

1. 双击安装包，按向导选择安装目录（默认安装到当前用户目录，无需管理员权限）
2. 安装完成后启动 Casepet，托盘会出现应用图标
3. 安装包未附带代码签名证书，首次运行时 Windows SmartScreen 可能提示「未知发布者」，
   选择「更多信息 → 仍要运行」即可

系统要求：Windows 10 / 11 x64。

## 使用说明

### 托盘菜单

| 菜单项 | 说明 |
| --- | --- |
| 选项… | 打开选项面板 |
| 新建桌宠 / 关闭当前桌宠 | 管理多个桌宠窗口 |
| 桌宠 | 在多个桌宠之间切换 |
| 显示 / 隐藏桌宠 | 临时隐藏所有桌宠 |
| 更改主题… | 打开主题弹窗（背景、主题色、透明度） |
| 切换模型 | 第一项为「＋ 导入模型…」，其余为已安装模型 |
| 缩放 | 10% ~ 500% 快捷缩放 |
| 总在最前 | 是否保持置顶 |
| 刷新 / 退出 | 重新加载模型 / 退出应用 |

### 选项面板

- **模型**：下拉选择模型 → 点「使用所选模型」生效；「管理模型」支持批量删除与导出
- **外观**：缩放、水平 / 垂直偏移、动作速度、自动动作开关与间隔
- **主题**：背景壁纸、主题色、面板透明度
- **性能**：省电（待机 15 FPS）、平衡（24 FPS）、流畅（30 FPS），动作时自动提升帧率
- **启动**：开机自启动（仅安装版可用，开发模式下会自动回退）

### 导入模型

点击模型下拉第一项「＋ 导入模型…」，支持：

- **Live2D**：在线模型 ID、`model3.json` 链接、本地文件夹、ZIP 压缩包
- **Spine**：本地文件夹、ZIP 压缩包（需包含 `.skel`、`.atlas` 与贴图资源）
- **批量导入**：一次选择多个文件夹或多个 ZIP

删除内置模型后不会在下次启动时自动恢复；如需恢复，可删除数据目录后重新启动应用。

### 壁纸与更多背景

主题弹窗内置 10 张背景，点击即设置为系统壁纸（不是应用内背景）。
更多背景可前往 <https://uttu.merui.net/gallery/scrapbook/?type=backgrounds> 自行选择。

### 时间动态壁纸（Beta）

选项面板顶部的「时间动态壁纸」卡片就是入口，缩略图和时段轴会显示当前时段；
点击卡片会打开壁纸面板，并直接展开时间表与选项，不需要再到二级设置里查找。

该功能由 Casepet 内置宿主实现，**不依赖 Lively**：

1. 打开选项面板，点击顶部的「时间动态壁纸」卡片。
2. 在时间表中增删任意数量的时段，并修改每个时段的名称、时间与图片；
   也可以从「壁纸组预设」载入内置 manifest 中的组（浪潮之初 / 信风花园 / 静态组）。
   时段按时间自动排序，重复时间与跨夜回绕都有确定行为。
3. 可调整交叉淡入时长、时区，或把 09/10 两张独立图设为静态模式。
4. 点「预览」在面板内检查效果，点「应用」后 Casepet 会创建一个壁纸窗口，
   挂到桌面图标下方的 WorkerW / Progman 层，覆盖整个虚拟桌面。
5. 点「恢复静态壁纸」会停止壁纸宿主并重新设置时间表记录的上一次静态壁纸；
   关闭 Casepet 时壁纸窗口会被销毁，系统原静态壁纸自动恢复。

壁纸组来自 `resources/wallpapers/manifest.json`；后续 `Casepet-resourse` 资源包可放到
`resources/wallpapers/packs/<pack>/manifest.json` 或用户数据目录的
`wallpapers/packs/<pack>/manifest.json`，格式见 `resources/wallpapers/README.md`。

「导出 Lively 包」是可选功能：仅生成一份 Lively 兼容目录，方便在已安装 Lively 的机器上
手动试用，不参与主流程，也不会调用 Lively.exe。

限制：内置宿主需要 Windows 10 / 11；挂载行为、任务栏层级、多显示器 / 混合 DPI、
全屏应用、锁屏与睡眠唤醒仍需在 Windows 实机上验证。当前构建未签名，
首次运行可能出现 SmartScreen「未知发布者」提示。

## 内置资源

| 类型 | 内容 |
| --- | --- |
| Live2D 模型 | 十四行诗 Sonetto（302305） |
| Spine 模型 | 斯奈德 Schneider（302901）、梅蕾尔 Merel（531701）、十四行诗 Q版（302301-q）、十四行诗 尤提姆（302301-uttu） |
| 壁纸 | 10 张（海浪 / 花园 / 纺车系列，早晚与天气变体） |

首次启动时，内置模型会从安装目录复制到用户数据目录；之后以数据目录中的副本为准。

## 从源码构建

要求：Node.js 20+、npm、Windows x64。

```bash
npm install        # 安装依赖
npm run dev        # 开发模式
npm run typecheck  # 类型检查
npm run build      # 只构建产物到 out/
npm run dist       # 构建并生成安装包 dist/Casepet-v2.0-setup.exe
```

### 代码签名

仓库默认**不启用**签名，直接 `npm run dist` 会生成未签名安装包。
如需签名，可在本地提供证书：

- 使用 PFX：设置 `CSC_LINK` 与 `CSC_KEY_PASSWORD` 环境变量
- 使用本机证书存储：

```bash
npx electron-builder --win --x64 --publish never ^
  -c.win.signtoolOptions.certificateSha1=<证书指纹> ^
  -c.win.signtoolOptions.publisherName=<发布者名称>
```

## 数据与配置文件

用户数据目录：`%APPDATA%\uttu-desktop-pet`

```text
uttu-desktop-pet/
├── config.json            # 窗口位置、缩放、主题、性能模式等
├── dynamic-wallpaper.json # 动态壁纸时间表、时区、过渡与上次静态壁纸
├── models/                # 已安装模型（含内置模型的副本）
└── bundled-models.json    # 内置模型预装标记
```

开发调试时可用环境变量 `PET_TEST_USER_DATA` 指定独立数据目录，避免污染正式配置。

## 目录结构

```text
src/
├── main/          # 主进程：窗口、托盘、模型导入、壁纸、桌面模式
├── preload/       # 预加载脚本，暴露 window.petAPI
├── renderer/      # 渲染层：Live2D / Spine 渲染、选项与主题界面
└── shared/        # 共享类型与常量
resources/
├── default-models/  # 预装模型（manifest.json 描述清单）
├── lively/          # 动态壁纸页面模板（内置宿主与可选导出共用）
└── wallpapers/      # 内置壁纸
build/               # 图标与 NSIS 安装脚本
```

## 免责声明

- 本项目为非官方同人项目，与《重返未来：1999》开发方及发行方无任何关联
- 内置模型、壁纸、角色名称等素材版权归原权利方所有，仅用于个人学习交流，禁止商用
- 使用本软件产生的任何后果由使用者自行承担

如权利方认为内容不妥，请通过 Issue 联系，我们会尽快移除相关素材。

## 许可证

源代码采用 [MIT License](LICENSE)。
第三方组件与游戏素材的许可条件见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
