<div align="center">

<img src="./src/assets/images/app-icon.png" width="120" alt="">

# MusicFree（AI 定制版）

**中文** | [English](./readme-en.md)

![GitHub License](https://img.shields.io/github/license/2910856811/MusicFree)
![GitHub package.json version](https://img.shields.io/github/package-json/v/2910856811/MusicFree)

</div>

## 关于本仓库

本仓库是 [maotoumao/MusicFree](https://github.com/maotoumao/MusicFree) 的**个人 AI 定制版**：在原项目基础上由 AI 辅助修改，增加了阿里云盘相关功能，主要供自己日常使用。

原项目是一个插件化、定制化、无广告的免费音乐播放器，支持 Android 与 HarmonyOS。本定制版完整保留了原项目的全部能力，并新增下述功能。上游原项目请前往 <https://github.com/maotoumao/MusicFree>。

> [!NOTE]
> - 这是个人自用的定制分支，非原作者的官方版本。原项目本就是开源软件，若在其他平台看到收费版请直接举报。
> - 本定制版同样**不提供任何 VIP / 破解功能**，请合法合规使用。

## 本定制版新增功能

- **阿里云盘集成**：扫码登录（无需开发者账号），在 App 内浏览云盘目录、在线播放、上传与下载歌曲。
- **本地音乐多选上传**：在本地音乐列表开启多选，勾选后一键批量上传到云盘的 `MusicFree` 文件夹；该文件夹不存在时会自动创建，所有上传统一归档到此处。
- **在线音乐页**：从左侧菜单进入「在线音乐」独立页面，展示云盘歌曲，自动与本地音乐库对比并标注「本地已有 / 本地缺少」；支持多选、全选缺失，一键下载本地没有的歌曲。
- **上传 403 修复**：修正上传到阿里云盘时报 HTTP 403（OSS 预签名请求头冲突导致签名失败）的问题。

## 下载与安装

前往本仓库的 [Releases](https://github.com/2910856811/MusicFree/releases) 页面下载 APK（arm64-v8a）。与旧版为同一签名，可直接覆盖安装，无需卸载。

## 使用约定与协议

本项目基于 [AGPL-3.0](./LICENSE) 协议开源，使用前请了解并遵守开源协议。定制版衍生自原仓库，版权与许可归原作者所有。

1. 打包、二次分发**请保留代码出处**：<https://github.com/maotoumao/MusicFree>；
2. 请勿用于商业用途，合法合规使用代码；
3. 若协议变更，会在本仓库更新，不另行通知。

> [!CAUTION]
> 小米 / 华为 / vivo 等应用市场上名为 MusicFree 的应用与本软件无关，**是套用本软件名称和 Logo 的广告软件**。

## 应用截图

以下截图来自原项目，仅为 UI 样例，使用的是虚构数据的演示插件，软件本身不提供任何音源。

<div align="center">
<table>
<tr>
<td><img src="./.imgs/v1/01-home.jpg" width="240" alt="首页"></td>
<td><img src="./.imgs/v1/02-drawer.jpg" width="240" alt="侧边栏"></td>
<td><img src="./.imgs/v1/10-local.jpg" width="240" alt="本地音乐"></td>
</tr>
<tr>
<td align="center">首页</td><td align="center">侧边栏</td><td align="center">本地音乐</td>
</tr>
<tr>
<td><img src="./.imgs/v1/05-player.jpg" width="240" alt="正在播放"></td>
<td><img src="./.imgs/v1/06-lyrics.jpg" width="240" alt="歌词"></td>
<td><img src="./.imgs/v1/09-theme.jpg" width="240" alt="外观与主题"></td>
</tr>
<tr>
<td align="center">正在播放</td><td align="center">歌词</td><td align="center">外观与主题</td>
</tr>
</table>
</div>

## 目录结构

只想下载安装的话，不必关心这些目录；源码可按需查看。

| 目录 | 用途 |
| --- | --- |
| `src/` | 应用源码（页面、组件、核心逻辑） |
| `android/` | Android 原生工程 |
| `cpp/taglib-engine/` | 音乐元数据解析引擎（内嵌子模块） |
| `ios/` | iOS 原生工程（原项目保留） |
| `scripts/` | 构建与打包辅助脚本 |
| `release/` | 版本清单文件 |

根目录其余多为开发工具配置（ESLint、Prettier、TypeScript 等），在 GitHub 文件列表中已折叠，不影响使用。

## 从源码构建

需要 Node.js 22（≥ 22.22.1）、JDK 17、Android SDK（版本见 `android/build.gradle`）。

> 本定制版已将 taglib / utfcpp 子模块内容直接内嵌进仓库，无需再执行 `git submodule update`。

```bash
npm ci
npm start          # 开发服务器（expo），保持运行
npm run android    # 另开一个终端
```

提交前的检查：`npx tsc --noEmit`、`npm run lint`、`npm run depcruise`、`npx jest`。

## 更新日志

[点击这里](./changelog.md)

---

本项目仅供学习参考使用，基于 AGPL 3.0 协议开源；定制版衍生自 [maotoumao/MusicFree](https://github.com/maotoumao/MusicFree)，请在符合法律法规的前提下合理使用，禁止用于商业目的。
