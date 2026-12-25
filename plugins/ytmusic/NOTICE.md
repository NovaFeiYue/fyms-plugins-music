# YouTube Music 插件的来源说明

代码是对照 YouTube Music 网页的真实回答自己写的，没有复制别的项目的代码。用到的下面这些是事实数据：

- 播放用的身份（`main.js` 开头 `PLAYERS` 里的名称、版本、设备），以及从 `sw.js_data` 取访客编号的办法，对照自 [yt-dlp](https://github.com/yt-dlp/yt-dlp)（Unlicense，放弃版权）。
- 搜索的筛选代号（`FILTERS`），与 [ytmusicapi](https://github.com/sigma67/ytmusicapi)（MIT，Copyright (c) 2026 sigma67）用的相同。

- 手机扫码登录的步骤，对照自 [YouTube.js](https://github.com/LuanRT/YouTube.js)（MIT）。电视 App 的编号每次从 youtube.com/tv 的网页脚本里取，不写在插件里。
- 登录后电视 App 能用哪些页面，对照自 [ytmusicapi](https://github.com/sigma67/ytmusicapi) 的 #1039；网页请求的签名对照自 yt-dlp。
- 256k 的地址由用户自己装的 [yt-cipher](https://github.com/kikkia/yt-cipher) 解开，它用的是 [yt-dlp/ejs](https://github.com/yt-dlp/ejs)。插件里没有它们的代码。

没有看过、也没有使用 NewPipe、Metrolist 等 GPL 项目的代码。

YouTube Music 是 Google 的产品，这个插件与它没有关系。

## 播放方式失效时怎么更新

YouTube 会不时收紧某一种身份。表现是「测试连接」说「YouTube Music 换了播放方式」，插件日志里写着哪个身份、对方怎么说。

1. 看 yt-dlp 的 `yt_dlp/extractor/youtube/_base.py`，找 `REQUIRE_JS_PLAYER` 为假、不要 PO Token 的身份。
2. 改 `main.js` 开头的 `PLAYERS`，可以写几个，从上往下试。只改版本号常常就够了。
3. 确认整首都能取到：有的身份只给开头约 1 MB，中间和末尾是 403。
4. 手机登录后的内容全都报「可能要更新插件」时，把 `TV` 里的 `clientVersion` 换成新的。
5. 改 `plugin.json` 的版本号，写更新记录，发布。
