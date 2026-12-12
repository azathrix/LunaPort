<p align="center">
  <img src="site/avatar.png" width="80" alt="月港领航员" />
</p>
<h1 align="center">月港 · LunaPort</h1>
<p align="center">开源的 Windows 二游启动器。把常玩的游戏放在一起，分开管理国服和外服。</p>
<p align="center">
  <a href="https://github.com/azathrix/LunaPort/releases"><strong>下载 Windows x64 便携版</strong></a>　·　
  <a href="https://azathrix.github.io/LunaPort/">官网</a>　·　
  <a href="#支持情况">支持游戏</a>　·　
  <a href="https://github.com/azathrix/LunaPort/issues">反馈问题</a>
</p>

![月港主页显示游戏更新进度](site/update.jpg)
<p align="center"><sub>v1.0.0-rc.9 预览版 · 客户端截图使用演示数据</sub></p>

> **从 RC8 或更早的版本升级**　请先在 [发布页](https://github.com/azathrix/LunaPort/releases) 下载新版 EXE，退出旧版再打开。游戏库和配置会保留。旧版可能在下载时错误提示检查代理。

## 从这里开始

1. **打开月港**　把 EXE 放到可写文件夹，双击即可运行。可以先改名为 `LunaPort.exe`，以后原位更新时文件名不变。
2. **添加游戏**　扫描本机或点左栏「＋」，只添加你想玩的游戏。已有游戏点「定位游戏」选择对应区服的 EXE，未安装的游戏可按下表确认是否支持直接下载。
3. **更新和启动**　点「更新」在主页看进度，再点进度条进入更新中心。最小化月港会收进系统托盘，后台下载继续。单击托盘图标恢复，右键可退出。启动游戏后默认也会收进托盘，可在设置里关闭这一自动行为。

[查看首次启动界面](site/start.jpg)　·　[查看更新中心](site/queue.jpg)　·　[网络代理](#网络代理)　·　[开发与验证](#开发与验证)

## 支持情况

| 游戏 | 可直接安装、更新与校验的区服 | 使用说明 |
| --- | --- | --- |
| 原神、崩坏：星穹铁道、绝区零 | 国服、外服 | 国服可查看公告与背景。使用 Sophon 本体和中文语音 |
| 崩坏3 | 国服、欧美服 | 欧美分支为 `glb_official`，下载 game 和 asb |
| 鸣潮 | 国服、外服 | 默认下载 HD。直启请选择根目录的 `Wuthering Waves.exe`，月港会读取本地 HD、UHD 或 SD 资源记录 |
| 蓝色星原：旅谣 | 暂不支持 | 可识别常用目录、版本化启动器和本地背景，通过官方启动器更新 |
| 明日方舟：终末地、异环 | 暂不支持 | 可识别常用路径或启动器，通过官方启动器管理 |
| 白银之城、战双帕弥什 | 暂不支持 | 提供官网和手动绑定入口，默认路径待实机验证 |
| 自定义游戏 | 取决于清单 | 拖入 EXE，补齐图标和背景。可选配 [HTTPS 更新清单](#给自己的游戏接入更新) |

**预览版验证范围**　已验证资源清单和小文件下载。完整大包安装、启动、登录、额外语音和运行组件仍需逐款验证。请保留原游戏目录。需要官方登录、特殊参数或运行环境的游戏可手动打开官方启动器。

## 游戏管理

<details>
<summary><strong>常玩排序、区服切换和扫描规则</strong></summary>

月港按最近 30 天直接启动游戏的次数排序，同次数时最近启动的优先。快捷栏收起时最多显示五款，当前游戏始终可见。打开官网或官方启动器不计入次数。

- 扫描各盘根目录及 Game、Games、游戏、Program Files 等常用目录中的已知路径，不递归扫描整个磁盘。只发现共享启动器不会自动添加旗下游戏。
- 两个区服都已添加时，点主页的区服按钮切换。游戏路径、版本来源和启动次数按区服独立记录，不切换账号或游戏内服务器。
- 原神外服可识别 `GenshinImpact.exe`。其他外服通常需要手动定位。若同名 EXE 被识别为国服，先移出错误条目，再从外服目录添加。
- 米哈游官服通过 `config.ini` 比对本地版本。外服使用对应的 HoYoPlay 分支，鸣潮外服使用独立的资源清单。

</details>

<details>
<summary><strong>安装位置、下载缓存与卸载</strong></summary>

| 内容 | 默认位置 |
| --- | --- |
| 游戏安装目录 | `%USERPROFILE%\Games\LunaPort` |
| 临时下载目录 | `%TEMP%\LunaPort\Downloads` |
| 游戏库和设置 | `%APPDATA%\LunaPort\library.json` |

- 先关闭游戏。在更新中心选择「检查更新」或「全部更新」，后者只处理已安装、有新版且支持更新的游戏。未适配游戏可在游戏设置中添加可信的兼容清单。
- 在设置中分别更改安装和缓存目录。已有安装不迁移，排队或暂停的任务保持原路径，失败重试会重新读取设置。清理临时目录可能导致重新下载。
- 更新时检查容量、校验并复用已有文件。跨盘复制后再次校验，全部成功才切换入口。原安装和历史版本会保留，请预留完整新版本的空间。
- 右键游戏卡片或点击「…」进入设置。「移出游戏库」保留文件，重新扫描不会自动加回。自定义条目移出后需要重新配置。
- **卸载前请备份存档。** 月港安装或清单托管的专用目录会整体移到回收站，包括历史版本和目录内存档。发现共用路径或未知顶层内容会停止操作。外部安装请使用「系统卸载」或厂商工具。
- 关闭月港后可直接删除便携版 EXE。请保留仍需使用的游戏目录和用户配置。

</details>

<details>
<summary><strong>为什么某款游戏没有显示？</strong></summary>

游戏图标和背景都能加载时，条目才会显示。缺图时会保留绑定，可补齐素材后重新扫描。自定义游戏支持静态图片、MP4 和 WebM 背景。切换页面、收进托盘或开启「减少动效」时暂停视频。

内置条目的 `visual` 字段记录商店编号、图标和主视觉地址。优先使用本地游戏图标、用户背景或已适配的本机缓存。在线素材来自厂商和 TapTap 游戏详情页，第三方原图不随软件分发。新增适配请核对内容和授权范围，使用真实游戏图标。

</details>

## 月港自身更新

从 RC9 起，发现新版时点击标题栏或设置页的 **立即更新**。月港核对文件大小和 GitHub 提供的 SHA-256，退出后由独立的 Windows 更新程序替换便携版 EXE 并自动重启。原路径和快捷方式保留，实际版本见窗口左上角。

- 请先完成或取消游戏任务，包括暂停的下载。启动器目录需要可写。解压开发版会将新版保存到下载目录并打开。
- 默认检查 GitHub 最近 100 条公开发行记录。正式版只接收正式版，预览版也接收后续 RC。可在设置中关闭启动检查。
- 当前便携版没有代码签名。请从本项目发布页下载，哈希校验无法证明发布者身份。

## 网络代理

打开「设置 → 网络代理」，按需配置 **月港更新、国服、外服、自定义游戏** 并保存。默认直连，可跟随系统或填写 HTTP、HTTPS、SOCKS5 地址，如 `http://127.0.0.1:7890`。不支持在地址中填写账号和密码。

只影响月港发起的检查和下载，不修改 Windows 或游戏内网络。系统模式使用目标站点的首选路由。已有下载可暂停再继续以应用新设置。遇到 GitHub 限流时，请按提示等待额度恢复。

## 给自己的游戏接入更新

<details>
<summary>生成 HTTPS 清单与导入自定义游戏</summary>

准备只含待分发文件的目录。清单生成工具会递归收录该目录中的文件，请先排除存档、私有配置和密钥。使用全新版本目录，入口使用正斜杠相对路径。

```powershell
node scripts/manifest.cjs D:\Builds\Demo bin/Demo.exe 1.0.0
```

工具在目录中新建 `manifest.json`，不会覆盖已有清单。将自己有权分发的文件和清单放在同一个 HTTPS 站点，保持目录结构，在「添加游戏」填写清单 URL 或导入下面格式的 JSON。

```json
{
  "name": "Demo",
  "source": "https://example.org/demo/manifest.json"
}
```

清单需要 2 至 4 段数字版本、入口和文件列表。每项包含 path、同源 url、正整数字节数 size 与小写 sha256。单清单最多 8 MiB、2 万个非空文件。服务端支持 Range 时可以续传。仅使用可信发布者的清单，校验哈希无法证明发布者身份。自动下载默认关闭，可在设置启用。下载完成不会自动运行程序。

程序在 Electron 用户数据目录保存 `library.json`，旧版 `packages` 中已安装的游戏沿用原路径。每个清单有独立目录，全部文件校验成功后才切换入口。请预留新版本的完整空间。旧版和未完成分片会保留，取消任务和移出游戏库均不删除文件。适合将存档放在独立目录的便携游戏。

</details>

## 开发与验证

<details>
<summary>本地运行、测试与打包</summary>

Windows x64，已用 Node.js 26 和 npm 11 验证。打包时 build/updater.cjs 使用 Windows 自带的 .NET Framework 4.x C# 编译器生成无窗口更新程序。

```powershell
npm ci
npm test
npm run dev
npm run pack
```

- `npm run build` 运行 Vue 类型检查和 Vite 构建。
- `npm run pack` 生成 `release/LunaPort-<版本>-x64.exe`。本地构建默认未签名。
- 构建后设置环境变量 `LUNAPORT_SMOKE=1` 并运行 `npm run dev`，可用独立临时配置进行隐藏窗口测试。测试截图位于忽略目录 work，请勿提交个人游戏库截图。
- 成品支持 `--self-test`，用临时配置检查窗口、内置目录和更新程序是否打包。退出码 0 代表通过，不会启动游戏。
- 新增默认目录项可参考 [games.json](games.json)。版本查询由 [core](core) 内的适配模块实现。只接受数据型清单，导入配置不执行脚本。

</details>

## 发布版本

<details>
<summary>GitHub Actions 与 Pages 发布流程</summary>

在最新的 main 分支上执行以下命令。示例为下一次预览版，正式版改用 1.0.0。标签需与 package.json 一致。

```sh
npm version 1.0.0-rc.10 --no-git-tag-version
git add package.json package-lock.json
git commit -m "更新月港版本至 1.0.0-rc.10"
git tag v1.0.0-rc.10
git push --atomic origin main v1.0.0-rc.10
```

GitHub Actions 在 Windows 上测试、构建、自检并发布 EXE 和 SHA256SUMS.txt。带 -rc.N 的标签自动标记为预览版。官网和客户端会从同一仓库读取发行记录，无需修改下载链接。

如果标签已存在但发布失败，可在 Actions → Publish LunaPort → Run workflow 输入原标签重试。也可将已有版本标签写入 .github/release-retry.txt 并推送到 main。重试始终检出标签对应的源码，不覆盖已发布的版本。

官网源文件位于 site/，GitHub Pages 从 gh-pages 分支根目录发布。修改页面后可在独立检出目录中用 site/ 内容更新该分支，包含 .nojekyll。

</details>

---

[GPL-3.0](LICENSE) · [反馈问题](https://github.com/azathrix/LunaPort/issues) · [Octicons 许可](public/octicons-LICENSE.txt)

月港是独立开源项目，与游戏厂商无隶属关系。默认插画、头像和字标由 AI 为项目生成。可在设置中关闭启动检查与在线素材。
