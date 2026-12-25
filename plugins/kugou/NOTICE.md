# 酷狗音乐插件的来源说明

代码是按接口的行为自己写的，没有复制别的项目的代码。接口地址、参数名和下面这些常量是酷狗音乐客户端内置的事实数据，对照自两个开源项目。概念版按 [KuGouMusicApi 的 lite 协议](https://github.com/MakcRe/KuGouMusicApi/tree/ea838d367cd13650920448e4777c52fabbbc72f3)接入，真实验证范围见 README。

| 常量 | 用在哪里 | 对照自 |
| --- | --- | --- |
| `APP_SALT`、`WEB_SALT`、`PLAY_SALT` | 请求签名、取播放地址的校验值 | KuGouMusicApi 的 `util/helper.js` |
| `RSA_MODULUS` | 登记设备和账号操作时加密 | KuGouMusicApi 的 `util/crypto.js` |
| `REFRESH_KEY` | 续期时加密令牌 | KuGouMusicApi 的 `module/login_token.js` |
| `APP_ID`、`APP_VERSION`、`PLAY_PAGE` 和设备信息的默认值 | 说明自己是哪个客户端 | KuGouMusicApi 的 `util/config.json`、`module/song_url.js`、`module/register_dev.js` |
| `LITE`、`LITE_PAGE` | 概念版应用编号、版本、签名常量、公开的 RSA 模数和播放页面编号 | 同项目 `util/config.json`、`util/helper.js`、`util/crypto.js`、`module/song_url.js` |
| `KRC_KEY` | 还原歌词 | lx-music-desktop 的 `src/common/utils/lyricUtils/kg.js` |

- [KuGouMusicApi](https://github.com/MakcRe/KuGouMusicApi)，MIT 许可，全文见下。登录、个人内容和写操作的接口也参考了它。
- [lx-music-desktop](https://github.com/lyswhut/lx-music-desktop)，Apache-2.0 许可，Copyright (c) lyswhut。许可证全文见 <https://www.apache.org/licenses/LICENSE-2.0>。歌单链接的几种写法也参考了它。

没有看过 GPL、AGPL 项目的代码。

酷狗音乐是腾讯音乐娱乐集团的产品，这个插件与它没有关系。

## KuGouMusicApi 的许可

```text
MIT License

Copyright (c) 2023 MakcRe

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to
deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or
sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS
IN THE SOFTWARE.
```
