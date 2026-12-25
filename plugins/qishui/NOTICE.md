# 汽水音乐插件的来源说明

代码是按接口的行为自己写的，没有复制别的项目的代码。接口地址、参数名，以及车机、手机、电脑三种客户端的编号和版本号（`carQuery`、`APP_HEADERS`、`pcQuery`），是汽水音乐客户端内置的事实数据，对照自 MIT 许可的 [cloudy-qishui](https://github.com/hjphh11/cloudy-qishui) 的 `index.js`，并逐个匿名请求核对过。

登录、会员、账号内容和收藏用到的接口地址、参数名和字段名，对照自下面几个项目，代码同样是自己写的：

- [cloudy-qishui](https://github.com/hjphh11/cloudy-qishui)（MIT）：扫码登录、设备登记、账号里的歌单。
- [Yinxe/qishui-api](https://github.com/Yinxe/qishui-api)（`package.json` 里写的是 MIT）：接口清单，会员、收藏的专辑和歌手、收藏同步。
- [guowenye/qishui-api](https://github.com/guowenye/qishui-api)（MIT）：收藏列表的字段。
- [music-pilot](https://github.com/Austin-tong/music-pilot)（MIT）：核对哪些 Cookie 是登录信息。

短信用到的接口地址、参数名和写法，对照自下面几个项目，代码同样是自己写的：

- [qplayer-soda-plugin](https://github.com/MiaM1ku/qplayer-soda-plugin)（MIT）、[xiaoai-speaker-controller](https://github.com/nieshilin/xiaoai-speaker-controller)（MIT）：汽水音乐扫码后的二次验证。
- [catbus](https://github.com/cv-cat/catbus)（MIT）、[dsh-connect-doubao-cli](https://github.com/pdkst/dsh-connect-doubao-cli)（MIT）、[douyin-im](https://github.com/zhinjs/douyin-im)（MIT）：同一套登录接口的短信参数和编码。

官方电脑客户端把 Cookie 存在哪里，来自 [musicdl](https://github.com/CharlesPikachu/musicdl) 和 PopDownloader 的说明，没有用它们的代码。

不用任何密钥，也不需要签名。只取普通格式的文件，不处理加密的音频。短信验证由用户自己收、自己填；滑块、刷脸这类验证不代做，也不绕过。

cloudy-qishui 的说明里提到，它参考过 AGPL 许可的 folia-qishui 的签名和解密思路。这个插件没有用到那部分，也没有看过 folia-qishui 和别的 GPL、AGPL 项目的代码。

汽水音乐是抖音集团的产品，这个插件与它没有关系。

## cloudy-qishui 的许可

```text
MIT License

Copyright (c) 2026 cloudy-plugin-qishui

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
