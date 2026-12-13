<p align="center">
  <img src="site/avatar.png" width="80" alt="月港领航员" />
</p>
<h1 align="center">月港 · LunaPort</h1>
<p align="center">开源的 Windows 二游启动器。把常玩的游戏放在一起，分开管理国服和外服。</p>
<p align="center">
  <a href="https://github.com/azathrix/LunaPort/releases/latest"><strong>下载 Windows x64 便携版</strong></a>　·　
  <a href="https://azathrix.github.io/LunaPort/">官网</a>　·　
  <a href="#支持情况">支持游戏</a>　·　
  <a href="https://github.com/azathrix/LunaPort/issues">反馈问题</a>
</p>

![月港 1.1.1 首次启动界面](site/start.jpg)
<p align="center"><sub><a href="https://github.com/azathrix/LunaPort/releases/tag/v1.1.1">1.1.1 正式版</a> · <a href=".github/releases/v1.1.1.md">更新说明</a> · 客户端截图使用演示数据</sub></p>

**1.1.1 正式版** 使用 Rust 和 Tauri 2，Windows x64 单文件约 12 MiB，运行需要 [Microsoft Edge WebView2](https://developer.microsoft.com/microsoft-edge/webview2/)。空库也能按区服选游戏并安装。白银之城国服现可扫描、查看本地版本和缓存公告，启动与更新仍由官方启动器完成。

> **从旧版升级**　点标题栏「立即更新」。若无法检查更新，等游戏任务结束后从托盘退出旧版，再打开新版 EXE。首次迁移前会备份旧游戏库。同一台电脑、同一 Windows 账户下，改名或移动 EXE 仍会沿用 AppData 中的游戏库和设置。

## 从这里开始

1. **打开月港**　把 EXE 放到可写文件夹，双击即可运行。可以先改名为 `LunaPort.exe`，以后原位更新时文件名不变。
2. **添加游戏**　扫描本机或点左栏「＋」。空库也可以直接进入「游戏库」，选择国服或外服，点击「添加并安装」下载支持的游戏。已有游戏可点「定位游戏」选择对应区服的 EXE。
3. **更新和启动**　点「更新」在主页看进度，再点进度条进入更新中心。最小化月港会收进系统托盘，后台下载继续。单击托盘图标恢复，右键可退出。启动游戏后默认也会收进托盘，可在设置里关闭这一自动行为。

[查看主页更新进度](site/update.jpg)　·　[查看更新中心](site/queue.jpg)　·　[网络代理](#网络代理)　·　[开发与验证](#开发与验证)

## 支持情况

| 游戏 | 可直接安装、更新与校验的区服 | 使用说明 |
| --- | --- | --- |
| 原神、崩坏：星穹铁道、绝区零 | 国服、外服 | 国服可查看公告与背景。使用 Sophon 本体和中文语音 |
| 崩坏3 | 国服、欧美服 | 欧美分支为 `glb_official`，下载 game 和 asb |
| 鸣潮 | 国服、外服 | 默认下载 HD。直启请选择根目录的 `Wuthering Waves.exe`，月港会读取本地 HD、UHD 或 SD 资源记录 |
| 蓝色星原：旅谣 | 暂不支持 | 国服定位游戏本体 `AzurPromilia.exe` 后可直启，更新仍需官方启动器 |
| 明日方舟：终末地、异环 | 暂不支持 | 国服可选[托管启动](#国服托管启动实验性)，默认打开官方启动器 |
| 无限暖暖 | 暂不支持 | 国服定位安装根目录的 `launcher.exe`，月港会尝试用最新版本的 `xstarter.exe` 启动 |
| 燕云十六声 | 暂不支持 | 国服可扫描 `yysls_medium` 和 `yysls_fast`，或定位对应版本的 `yysls.exe` |
| 卡拉彼丘 | 暂不支持 | 国服定位根目录的 `CalabiYau.exe`，打开官方启动器后手动登录并启动 |
| 白银之城 | 暂不支持 | 国服可扫描已安装游戏、显示本地版本并打开官方启动器。手动定位时游戏选 `Silver Palace\SilverPalaceClient.exe`，启动器选安装根目录的 `Launcher.exe` |
| 战双帕弥什 | 暂不支持 | 提供官网和手动绑定入口，默认路径待实机验证 |
| 自定义游戏 | 取决于清单 | 拖入 EXE，补齐图标和背景。可选配 [HTTPS 更新清单](#给自己的游戏接入更新) |

**游戏适配验证范围**　已验证资源清单和小文件下载。完整大包安装、启动、登录、额外语音和运行组件仍需逐款验证。请保留原游戏目录。需要官方登录、特殊参数或运行环境的游戏可手动打开官方启动器。

## 游戏管理

白银之城国服从官方安装记录和常见目录识别游戏。月港优先显示自选背景，其次使用官方启动器缓存的配图。公告也来自本地官方缓存，打开官方启动器刷新后，切回月港重新查看。安装、更新和最终启动由官方启动器完成。

### 国服托管启动（实验性）

安装好游戏和官方启动器后，扫描本机，在对应的国服游戏设置里勾选「托管启动」并保存。默认关闭。

- **异环**　选择安装根目录的 `NTELauncher.exe`。月港会查找唯一可用的「开始游戏」按钮。直接启动 `HTGame.exe` 可能提示找不到地图。
- **终末地**　选择鹰角启动器的 `Launcher.exe` 和同目录下的 `games/Endfield Game/Endfield.exe`。当前仅适配鹰角启动器 1.6 的标准布局。月港在本地读取启动器日志，核对当前会话、游戏路径和按钮状态。无法确认时交给你手动操作。

点击「开始游戏」后，月港尝试点击一次官方窗口中的启动按钮并收起窗口。官方窗口可能短暂显示，Windows 也可能请求允许 `LunaPortLaunchAssist.exe` 运行。取消授权、需要登录、同意协议或更新时，请在官方窗口中继续。点击月港的「官方启动器」可跳过托管。

月港检测到同一目录的游戏进程持续运行后才记录托管启动并按设置收进托盘。终末地还会等待游戏主窗口稳定出现，再检查一次鹰角窗口是否需要收起。

**RC10 验证进度**　蓝色星原国服直启和终末地国服托管已实测进入游戏。鹰角窗口再次收起仅通过模拟测试。无限暖暖、燕云十六声和卡拉彼丘已验证模拟目录和启动入口，尚未实机验证。外服需手动绑定，不使用国服参数。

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
| 首次迁移前的旧版游戏库 | `%APPDATA%\LunaPort\library.pre-1.1.json` |
| 内置游戏图标和封面缓存 | `%LOCALAPPDATA%\LunaPort\Artwork` |
| WebView2 缓存 | `%LOCALAPPDATA%\LunaPort\WebView2` |

- 先关闭游戏。在更新中心选择「检查更新」或「全部更新」，后者只处理已安装、有新版且支持更新的游戏。未适配游戏可在游戏设置中添加可信的兼容清单。
- 在设置中分别更改安装和缓存目录。已有安装不迁移，排队或暂停的任务保持原路径，失败重试会重新读取设置。清理临时目录可能导致重新下载。
- 更新时检查容量、校验并复用已有文件。跨盘复制后再次校验，全部成功才切换入口。原安装和历史版本会保留，请预留完整新版本的空间。
- 右键游戏卡片或点击「…」进入设置。「移出游戏库」保留文件，重新扫描不会自动加回。自定义条目移出后需要重新配置。
- **卸载前请备份存档。** 月港安装或清单托管的专用目录会整体移到回收站，包括历史版本和目录内存档。发现共用路径或未知顶层内容会停止操作。外部安装请使用「系统卸载」或厂商工具。
- 关闭月港后可直接删除便携版 EXE。请保留仍需使用的游戏目录和用户配置。
- 移动或重命名 EXE 后仍会读取原游戏库、绑定、启动记录和设置。自选图片和游戏仍从原路径读取。不同电脑之间不会自动同步。
- 从 1.0 或旧预览版升级时，月港先备份原始游戏库，再补齐新版设置。自动更新与手动替换 EXE 走同一流程。迁移不会移动游戏目录，也不会把之前手动移出的游戏加回来。

</details>

<details>
<summary><strong>为什么某款游戏没有显示？</strong></summary>

游戏图标和背景都能加载时，条目才会显示。内置目录素材按区服代理获取并缓存在本机。缺图时会保留绑定，检查「加载在线游戏图标、背景和公告」与代理设置后可重新扫描。自定义游戏支持静态图片、MP4 和 WebM 背景。切换页面、收进托盘或开启「减少动效」时暂停视频。

内置条目的 `visual` 字段记录图标和主视觉地址，外服在 [global-visuals.json](core/global-visuals.json) 中单独配置图标。开启在线素材后，内置游戏优先使用对应区服的官方或商店图标，保留用户自选背景。素材来自厂商、TapTap 和 App Store，第三方原图不随软件分发。

鸣潮和米哈游系列会在切换游戏、从托盘恢复或窗口可见满 15 分钟时读取当前游戏的官方背景和公告。国服、外服分开请求，无需开启启动时检查更新。在设置中关闭「加载在线游戏图标、背景和公告」可以停用。

</details>

## 月港自身更新

从 RC9 起，发现新版时点击标题栏或设置页的 **立即更新**。月港核对文件大小和 GitHub 提供的 SHA-256，退出后由独立的 Windows 更新程序替换便携版 EXE 并自动重启。原路径和快捷方式保留，实际版本见窗口左上角。

- 请先完成或取消游戏任务，包括暂停的下载。启动器目录需要可写，更新时会在旁边临时暂存新版本，替换成功后清理。
- 正式版只接收正式版，预览版也接收后续 RC。月港按版本号比较，不依赖列表顺序。可在设置中关闭启动检查。
- 从 1.0.0 正式版起，月港优先读取 GitHub Releases 网页、附件摘要和下载响应中的精确文件大小，页面读取失败时再查询 GitHub API。RC9 和 RC10 仍通过 API 检查更新。
- 当前便携版没有代码签名。请从本项目发布页下载，哈希校验无法证明发布者身份。

## 网络代理

打开「设置 → 网络代理」，按需配置 **月港更新、国服、外服、自定义游戏** 并保存。默认直连，可跟随系统或填写 HTTP、HTTPS、SOCKS5 地址，如 `http://127.0.0.1:7890`。不支持在地址中填写账号和密码。

只影响月港发起的检查和下载，不修改 Windows 或游戏内网络。系统模式由 Rust 网络库读取代理配置，使用自动配置脚本时可改填固定代理。已有下载可暂停再继续以应用新设置。遇到 GitHub 限流时，请按提示等待额度恢复。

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

程序在 `%APPDATA%\LunaPort` 保存 `library.json`，旧版 `packages` 中已安装的游戏沿用原路径。每个清单有独立目录，全部文件校验成功后才切换入口。请预留新版本的完整空间。旧版和未完成分片会保留，取消任务和移出游戏库均不删除文件。适合将存档放在独立目录的便携游戏。

</details>

## 开发与验证

<details>
<summary>本地运行、测试与打包</summary>

Windows x64 构建需要 Node.js 26、npm 11、Rust stable MSVC、Visual Studio C++ 构建工具和 Windows SDK。界面运行需要 WebView2。构建脚本用 .NET Framework 4.x 的 C# 编译器生成图标、托管启动和原位更新助手，随 EXE 内嵌，运行时按需释放到临时目录或用户数据目录。

```powershell
npm ci
npm test
npm run pack
npm run test:native
```

- `npm run build` 运行 Vue 类型检查和 Vite 构建。
- `npm run dev` 编译界面并启动本地 Rust 调试版，共用当前账户的游戏库。
- `npm run pack` 生成未签名的 `release/LunaPort-<版本>-x64.exe`，界面和资源嵌入二进制文件。
- `npm test` 运行原有 Node 回归用例。`npm run test:native` 运行 Rust 测试，需先构建前端。默认跳过读取用户库副本和访问线上服务的测试。
- 成品支持 `--self-test`，使用临时目录和隐藏窗口检查 Vue 渲染、本地图片、游戏目录、版本与内嵌助手。退出码 0 代表通过，不会启动游戏。
- `--self-test --online-catalog` 在空库中联网检查国服和外服的可安装卡片。`--self-test --scan-library` 用现有游戏库的临时副本复测迁移和扫描，要求至少一条记录且全部可见。两项均不安装游戏。
- 新增默认目录项可参考 [games.json](games.json)。[scripts/native-assets.cjs](scripts/native-assets.cjs) 在编译期从 [core](core) 导出区服与安装入口。桌面运行逻辑在 [src-tauri/src](src-tauri/src)，界面通过 [src/native.ts](src/native.ts) 调用。导入清单不执行脚本。

</details>

## 发布版本

<details>
<summary>GitHub Actions 与 Pages 发布流程</summary>

在最新的 main 分支上执行以下命令。示例为下一次修订版，预览版可使用 1.1.2-rc.1。标签需与 package.json 和 src-tauri/Cargo.toml 一致。

```sh
npm version 1.1.2 --no-git-tag-version
# 同步修改 src-tauri/Cargo.toml 的 package.version 为 1.1.2
npm run build
cargo check --manifest-path src-tauri/Cargo.toml
git add package.json package-lock.json src-tauri/Cargo.toml src-tauri/Cargo.lock
git commit -m "更新月港版本至 1.1.2"
git tag v1.1.2
git push --atomic origin main v1.1.2
```

GitHub Actions 在 Windows 上测试、构建、自检并发布 EXE 和 SHA256SUMS.txt。带 -rc.N 的标签自动标记为预览版。可随版本提交 `.github/releases/<标签>.md` 作为更新说明，缺省时由 GitHub 自动生成。官网和客户端会自动读取发行记录。发布正式版时同步更新 site/index.html 中的备用下载链接、更新日志和版本提示，确认附件可下载后再部署官网。

如果标签已存在但发布失败，可在 Actions → Publish LunaPort → Run workflow 输入原标签重试。也可将已有版本标签写入 .github/release-retry.txt 并推送到 main。重试始终检出标签对应的源码，不覆盖已发布的版本。

官网源文件位于 site/，GitHub Pages 从 gh-pages 分支根目录发布。修改页面后可在独立检出目录中用 site/ 内容更新该分支，包含 .nojekyll。

</details>

---

[GPL-3.0](LICENSE) · [反馈问题](https://github.com/azathrix/LunaPort/issues) · [Octicons 许可](public/octicons-LICENSE.txt)

月港是独立开源项目，与游戏厂商无隶属关系。默认插画、头像和字标由 AI 为项目生成。可在设置中关闭启动检查与在线素材。
