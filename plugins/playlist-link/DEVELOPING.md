# 国外歌单导入：开发说明

整个仓库的步骤见 [DEVELOPING.md](../../DEVELOPING.md)。

只有 `parseLink` 一个方法，读出歌名、歌手、时长，歌由 FYMS 到别的来源里去找。三家各一段，互不相干，都不播放：整首歌有版权加密，不做。

| 平台 | 从哪里读 | 限制 |
| --- | --- | --- |
| Spotify | 给别的网站嵌入播放器的页面，里面 `__NEXT_DATA__` 的 JSON | 每张最多前 100 首，没有翻页，没有专辑名 |
| Apple Music | 歌单网页里 `serialized-server-data` 的 JSON | 很长的可能读不全，会提示 |
| Deezer | 官方公开接口，能翻页 | 出错时状态码也是 200，要看 `error` |

- **歌手名跟着网页语言走**：英文页里周杰倫是 Jay Chou。所以 Spotify 用中文、日文再各读一遍（`otherLanguages`），几种写法放进 `aliases`；Deezer 固定按英文读，日本歌手用原名（`nativeSongs`）。没有这一步，中文、日文歌单几乎对不上。
- 网页里有匿名令牌，不要拿去调官方接口，官方写明不许。
- 读不出歌名时报「可能是改版了，请更新插件」，不能当成空歌单。
- 短链接自己一跳一跳跟，只跟到这三家自己的网址。

真实的公开歌单都导入过。没有试过：超过 100 首的 Apple 歌单、用户自己分享的 Apple 歌单、真实的 Spotify 和 Deezer 短链接。

坏了先查：Spotify 看 `pageData`、`songsIn`；Apple 看 `apple` 里找列表的地方；都是网页改版。

测试：`node --test tests/playlist-link.test.mjs`。
