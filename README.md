# FYMS 音乐插件

给 [FYMS](https://hub.docker.com/r/renzhengfei/fyms) 的「音乐」用的插件。

| 插件 | 用途 |
| --- | --- |
| [QQ 音乐](./plugins/qqmusic/README.md) | 搜索、排行榜、歌单、歌手、逐字歌词和播放。要登录你自己的账号 |
| [网易云音乐](./plugins/netease/README.md) | 搜索、排行榜、歌单、逐字歌词和播放，也能导入歌单链接。不登录能听免费的歌；服务器在海外时要填中国大陆的代理 |
| [酷狗音乐](./plugins/kugou/README.md)（测试版） | 搜索、排行榜、歌单、歌手、电台、逐字歌词和播放。不登录能听免费的歌，会员歌只有试听 |
| [汽水音乐](./plugins/qishui/README.md) | 搜索、排行榜、歌单、逐字歌词和播放。不登录能听免费的歌，热门歌大多只有 30 到 60 秒试听；登录后会员歌按账号的权限放 |
| [YouTube Music](./plugins/ytmusic/README.md) | 搜索、排行榜、歌手、歌单、电台、歌词和播放。不登录就能用，登录后能用自己的歌单和收藏；能不能播放要看服务器的网络 |
| [哔哩哔哩音乐](./plugins/bilibili/README.md) | 匿名收听音乐区视频，支持搜索、热门榜和按 UP 主浏览。UP 主的投稿可能列不全。可导入公开收藏夹、合集和分 P 视频 |
| [Audius](./plugins/audius/README.md) | 独立音乐人的歌：搜索、热门榜、歌单和播放。不用登录，没有地区限制 |
| [Internet Archive](./plugins/internet-archive/README.md) | 现场录音、网络厂牌和 78 转老唱片，按专辑搜。不用登录，没有地区限制 |
| [LRCLIB 歌词](./plugins/lrclib/README.md) | 给没有歌词的歌补歌词，有的带逐字时间。不用登录 |
| [国外歌单导入](./plugins/playlist-link/README.md) | 粘贴 Spotify、Apple Music、Deezer 的歌单链接，在你已有的音乐来源里找到同样的歌，建成 FYMS 歌单。不用登录 |

> 这些插件都不是官方出品，与腾讯音乐（QQ 音乐、酷狗音乐）、抖音集团、哔哩哔哩、YouTube、Audius、Internet Archive、LRCLIB、Spotify、Apple、Deezer、网易云音乐没有关系。除了 Audius、Internet Archive、LRCLIB 和 Deezer，用的都不是公开的接口，对方改了就可能用不了。请遵守这些网站的使用条款，只用你自己的账号。

## 需要什么

**带「音乐」的 FYMS**：镜像 `renzhengfei/fyms:nightly`，要 2026-12-24 17:30（UTC）以后的。正式版 1.9.0 和更早的还没有音乐。

后台「媒体库」下面有「音乐」这一项，就是能用的版本。哔哩哔哩音乐、LRCLIB 歌词和国外歌单导入要插件接口 1.3，版本不够时「发现」里会提示先更新 FYMS。

## 安装

1. 打开 FYMS 后台的「系统 → 插件 → 仓库」。
2. 在「添加仓库」里填下面的地址，点「添加」。

   ```text
   https://novafeiyue.github.io/fyms-plugins-music/index.json
   ```

3. 切到「发现」，找到要装的插件，点「安装」。

以后有新版本，会在插件页提示。

## 登录 QQ 音乐

不登录也能搜索和浏览，但只有免费的歌能放完整的。服务器在海外时，不登录大多只有试听。

1. 打开「系统 → 插件 → QQ 音乐 → 设置」，点「登录」。
2. 选一种方式：
   - **QQ 音乐扫码**：用手机上的 QQ 音乐 App 扫。旧版 FYMS 没有这一项。还没有用真手机走完登录流程。
   - **QQ 扫码**或**微信扫码**：用平时登录 QQ 音乐的那个扫，在手机上确认。
   - **粘贴凭据**：粘贴网页版登录后的 Cookie，里面要有 `uin` 和 `qm_keyst`。

登录信息加密存在你自己的 FYMS 里，只发给 QQ 音乐和它的登录网站。

登录后默认只有管理员能用。要给其他用户听，到「媒体库 → 音乐 → 音乐源」打开「给观众看」。

能放什么音质，由你的账号有没有会员决定。更多说明见 [QQ 音乐插件的说明](./plugins/qqmusic/README.md)。

## 网易云音乐和酷狗音乐

搜索、排行榜、歌单、歌词，和不登录时放免费的歌，都用真实接口测过。

- 装上就能用。要登录时，打开「系统 → 插件」里的对应插件，在「设置」里点「登录」，用手机 App 扫码。
- **网易云音乐**：2026-12-25 用会员账号加中国大陆代理，登录和播放会员歌都通过了。服务器在海外时，大部分歌因为地区放不了。在同一页的「代理」里填一个中国大陆的代理，再点「测试连接」看还有多少首放不了。
- **酷狗音乐（测试版）**：服务器在海外也能放免费的歌。登录、会员歌和无损还没有用真实会员账号测过。

更多说明见[网易云音乐](./plugins/netease/README.md)和[酷狗音乐](./plugins/kugou/README.md)各自的说明。

## 登录汽水音乐

不登录照常能用。有会员的，在「系统 → 插件 → 汽水音乐 → 设置」里点「登录」，用汽水音乐或抖音 App 扫码。要短信验证时，在登录窗口里点「发送验证码」，收到后填进去；要滑块或刷脸时过不去，换成「粘贴 Cookie」，怎么取见[它的说明](./plugins/qishui/README.md#怎么取-cookie)。

扫码、短信验证和会员歌都用真实账号试过。无损、收藏同步和长期自动续期还没有单独确认。

## YouTube Music 放不了歌

YouTube 会拦住一部分服务器的网络：能搜索、能看榜单，就是放不了。装好后先在插件的设置里点「测试连接」，被拦时给这份配置设一个代理。详细的见[它的说明](./plugins/ytmusic/README.md)。

## 导入别处的歌单

1. 先装好对应的导入插件，再在哔哩哔哩、网易云音乐、Spotify、Apple Music 或 Deezer 里分享歌单，复制链接。
2. 在 FYMS 的「音乐 → 歌单」里点「导入链接」，粘贴。

装好「哔哩哔哩音乐」后，可以直接导入公开收藏夹、合集和分 P 视频。装了「网易云音乐」的，网易云的歌直接从网易云播放。其他的要先有别的音乐来源，例如 QQ 音乐、YouTube Music 插件或本地歌曲，否则找不到歌。Spotify 的歌单只读得到前 100 首。

「[网易云歌单导入](./plugins/netease-link/README.md)」已经并入「网易云音乐」。还装着它的照常能用，装好「网易云音乐」以后可以卸载，导入过的歌单照常更新。

## 用不了时

- **「发现」里装不了，说需要更新 FYMS**：版本太旧，见上面「需要什么」。
- **搜索提示暂时受限**：没登录时 QQ 音乐限制得很紧，几分钟后恢复，登录后会好很多。
- **其他问题**：先看插件页的「日志」，再到[这里](https://github.com/NovaFeiYue/fyms-plugins-music/issues)说明 FYMS 和插件的版本、做了什么、看到什么。**不要贴 Cookie 和凭据。**

## 仓库里有什么

| 目录 | 内容 |
| --- | --- |
| `plugins/` | 插件源码，每个目录一个 |
| `icons/` | 图标：SVG 源文件，和转成 `icon.png` 的脚本 |
| `tests/` | 离线测试 |
| `packages/` | 已发布的安装包和索引，由自动发布生成，不要手改 |

**要改这里的插件、加新平台、发布新版本，看[给开发者](./DEVELOPING.md)。** 每个插件用了哪些接口、坏了先查哪里，在各自目录的 `DEVELOPING.md` 里。

想自己写插件，看 [FYMS 官方插件仓库](https://github.com/NovaFeiYue/fyms-plugins)里的文档。

## 许可证

[MIT](./LICENSE)。用到的常量和参考的项目，见各插件的来源说明：[QQ 音乐](./plugins/qqmusic/NOTICE.md)、[网易云音乐](./plugins/netease/NOTICE.md)、[哔哩哔哩音乐](./plugins/bilibili/NOTICE.md)、[酷狗音乐](./plugins/kugou/NOTICE.md)、[汽水音乐](./plugins/qishui/NOTICE.md)、[YouTube Music](./plugins/ytmusic/NOTICE.md)。
