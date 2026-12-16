<div align="center">

<img src="./src/assets/images/app-icon.png" width="120" alt="">

# MusicFree (AI-customized build)

[中文](./readme.md) | **English**

![GitHub License](https://img.shields.io/github/license/2910856811/MusicFree)
![GitHub package.json version](https://img.shields.io/github/package-json/v/2910856811/MusicFree)

</div>

## About this repository

This is a **personal AI-customized build** of [maotoumao/MusicFree](https://github.com/maotoumao/MusicFree): modified with AI assistance on top of the original project to add Aliyun Drive integration, mainly for personal daily use.

The original project is a plugin-based, customizable, ad-free free music player for Android and HarmonyOS. This build keeps all of the original features and adds the ones below. For the upstream project, visit <https://github.com/maotoumao/MusicFree>.

> [!NOTE]
> - This is a personal customized fork, not the original author's official version. The original project is open source — please report any paid copies you find elsewhere.
> - This build likewise provides **no VIP or cracking features**. Please use it legally.

## What's new in this build

- **Aliyun Drive integration**: scan-code login (no developer account needed), browse cloud folders, play online, and upload/download songs from within the app.
- **Batch upload from local music**: enable multi-select in the local music list, then upload the selected songs in one go to the `MusicFree` folder on the cloud drive. The folder is created automatically if missing, and all uploads are archived there.
- **Online music page**: open "Online music" from the left drawer to see your cloud songs, compared against your local library and labelled "In local" / "Not in local". Supports multi-select and "select missing", then one-click download of the songs you don't have locally.
- **Upload 403 fix**: fixes uploads to Aliyun Drive failing with HTTP 403 (OSS presigned request header conflict breaking the signature).

## Download & install

Grab the APK (arm64-v8a) from this repository's [Releases](https://github.com/2910856811/MusicFree/releases). It uses the same signing key as before, so you can install it over the old version without uninstalling.

## Usage terms & license

This project is open source under [AGPL-3.0](./LICENSE). This build is derived from the upstream repository; copyright and license remain with the original authors.

1. When packaging or redistributing, **keep a link to the source**: <https://github.com/maotoumao/MusicFree>;
2. Do not use it for commercial purposes; use the code legally;
3. License changes, if any, will be announced in this repository without separate notice.

> [!CAUTION]
> Apps named "MusicFree" on the Xiaomi / Huawei / vivo app stores are not this app — **they are adware reusing its name and logo**.

## Screenshots

The screenshots below are from the original project, shown only as UI examples with demo plugins using fictional data. The app itself ships no music sources.

<div align="center">
<table>
<tr>
<td><img src="./.imgs/v1/01-home.jpg" width="240" alt="Home"></td>
<td><img src="./.imgs/v1/02-drawer.jpg" width="240" alt="Drawer"></td>
<td><img src="./.imgs/v1/10-local.jpg" width="240" alt="Local music"></td>
</tr>
<tr>
<td align="center">Home</td><td align="center">Drawer</td><td align="center">Local music</td>
</tr>
<tr>
<td><img src="./.imgs/v1/05-player.jpg" width="240" alt="Now playing"></td>
<td><img src="./.imgs/v1/06-lyrics.jpg" width="240" alt="Lyrics"></td>
<td><img src="./.imgs/v1/09-theme.jpg" width="240" alt="Themes"></td>
</tr>
<tr>
<td align="center">Now playing</td><td align="center">Lyrics</td><td align="center">Themes</td>
</tr>
</table>
</div>

## Repository layout

You can ignore these folders if you only want to install the app; browse the source as needed.

| Folder | Purpose |
| --- | --- |
| `src/` | App source code (pages, components, core logic) |
| `android/` | Android native project |
| `cpp/taglib-engine/` | Embedded music metadata parsing engine |
| `ios/` | iOS native project (kept from upstream) |
| `scripts/` | Build and packaging helper scripts |
| `release/` | Version manifest file |

The remaining root files are dev tooling config (ESLint, Prettier, TypeScript, etc.), collapsed in GitHub's file list and not needed to use the app.

## Build from source

Requires Node.js 22 (≥ 22.22.1), JDK 17 and Android SDK (see `android/build.gradle`).

> This build embeds the taglib / utfcpp submodule content directly in the repository, so no `git submodule update` is needed.

```bash
npm ci
npm start          # start the dev server (expo), keep it running
npm run android    # in a second terminal
```

Checks before committing: `npx tsc --noEmit`, `npm run lint`, `npm run depcruise`, `npx jest`.

## Changelog

[See here](./changelog.md)

---

This project is for learning and reference only, licensed under AGPL 3.0. This build is derived from [maotoumao/MusicFree](https://github.com/maotoumao/MusicFree); please use it legally and not for commercial purposes.
