# 第三方许可证与素材声明

Casepet 使用了以下第三方组件、字体和游戏素材。各组件的版权归其作者或权利人所有。

> 本文件是许可证清单，不替代各组件自带的完整许可证文本。完整文本以对应 npm 包、SDK 包或官方页面为准。

## 运行时分发组件

| 组件 | 版本 | 许可证 | 用途 |
| --- | --- | --- | --- |
| Electron | 33.4.11 | MIT | 桌面应用运行时 |
| PixiJS | 6.5.10 | MIT | WebGL 渲染 |
| pixi-live2d-display | 0.4.0 | MIT | Live2D 模型显示 |
| koffi | 3.4.0 | MIT | 调用 Windows `SystemParametersInfoW` 设置壁纸 |
| adm-zip | 0.5.18 | MIT | ZIP 模型包解压 |
| Live2D Cubism Core | 随 `src/renderer/public/cubism/live2dcubismcore.min.js` 分发 | Live2D Cubism SDK 专有许可 | Live2D 核心运行时 |
| Spine Runtimes（spine-webgl） | 随 `src/renderer/public/spine/spine-webgl.min.js` 分发 | Spine Runtimes License | Spine 模型渲染 |

## 字体

| 字体 | 文件 | 许可证 |
| --- | --- | --- |
| Noto Serif SC（思源宋体同源，子集） | `src/renderer/src/assets/fonts/SourceHanSerifSC-*-subset.woff2` | SIL Open Font License 1.1 |
| GFS Didot（子集） | `src/renderer/src/assets/fonts/GFSDidot-Regular-subset.woff2` | SIL Open Font License 1.1 |

字体许可证全文随应用分发，位于：

- `src/renderer/public/fonts/OFL-Noto-Serif-SC.txt`
- `src/renderer/public/fonts/OFL-GFS-Didot.txt`
- 打包后位于 `out/renderer/fonts/` 及安装目录的对应资源目录。

## 开发与构建工具

以下依赖不随应用运行时一起分发，但属于本项目源码构建链：

| 组件 | 版本 | 许可证 |
| --- | --- | --- |
| electron-vite | 2.3.0 | MIT |
| Vite | 5.4.21 | MIT |
| TypeScript | 5.9.3 | Apache-2.0 |
| electron-builder | 26.18.0 | MIT |
| @types/adm-zip | 0.5.5 | MIT |
| @types/node | 22.x | MIT |

## 游戏素材（不属于代码许可证范围）

完整版内置以下《重返未来：1999》相关素材：

- 背景图：浪潮之初（清晨/黄昏/夜晚/阴雨）、信风花园（清晨/白天/黄昏/夜晚）、湖中纺车（一/二）。
- 默认模型：十四行诗 Sonetto、斯奈德 Schneider、梅蕾尔 Merel、十四行诗 Sonetto Q版、十四行诗 Sonetto 尤提姆。

这些背景图、角色模型、角色名称及相关素材的版权归《重返未来：1999》的权利人（Bluepoch 及其关联方）所有，**不适用本项目代码的许可证**。

- 本项目与《重返未来：1999》的开发商、发行商无隶属关系。
- 内置素材仅用于个人学习、研究和本地使用。
- 公开分发、商业使用、二次发布或制作衍生安装包前，请自行取得权利人的书面授权。
- 用户自行导入的模型和图片，由用户自行确认来源与授权。

## MIT 许可证全文

以下版权声明适用于上表中标注 MIT 的组件：

```text
Copyright (c) Electron contributors
Copyright (c) 2013-2020 GitHub Inc.
Copyright (c) 2013-2017 Mathew Groves, Chad Engler
Copyright (c) 2020 Guan
Copyright (C) 2026 Niels Martignène
Copyright (c) 2012 Another-D-Mention Software and other contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

说明：

- Vite、electron-vite、electron-builder 等构建工具的完整 MIT 文本见各自 npm 包内的 `LICENSE` 文件。
- TypeScript 使用 Apache-2.0，全文见 <https://www.apache.org/licenses/LICENSE-2.0>。

## Live2D Cubism SDK

Live2D Cubism Core 由 Live2D Inc. 提供，受 Live2D Cubism SDK 的专有许可约束，不是开源软件。

- 许可证说明：<https://www.live2d.com/en/sdk/license/>
- 使用、分发或商业发布前，需要确认并遵守适用于你的 Live2D Cubism SDK 许可条款。
- `src/renderer/public/cubism/live2dcubismcore.min.js` 文件头保留原始版权声明。

## Spine Runtimes License

Spine Runtimes 由 Esoteric Software 提供，受 Spine Runtimes License 约束。

- 许可证说明：<https://esotericsoftware.com/spine-runtimes-license>
- 使用 Spine 运行时进行商业分发通常需要有效的 Spine 许可证。
- `src/renderer/public/spine/spine-webgl.min.js` 由项目按 Spine Runtimes License 使用。

## SIL Open Font License

Noto Serif SC 与 GFS Didot 均以 SIL Open Font License 1.1 授权，允许使用、修改和再分发，但需保留版权与许可证声明，且不得单独售卖字体文件。

完整文本见：

- `src/renderer/public/fonts/OFL-Noto-Serif-SC.txt`
- `src/renderer/public/fonts/OFL-GFS-Didot.txt`
