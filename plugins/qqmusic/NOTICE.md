# QQ 音乐插件的来源说明

代码是按接口文档和公开标准自己写的，没有复制别的项目的代码。用到的下面这些常量是 QQ 音乐客户端内置的事实数据：

- 申请设备标识（QIMEI）用的公钥、`appKey`、签名密钥和请求字段名，对照自 MIT 许可的 [qqmusic-api-python 0.4.1](https://pypi.org/project/qqmusic-api-python/0.4.1/)（Copyright (c) 2023 Luren）。QQ、微信和 QQ 音乐 App 扫码登录的请求参数、通知的主题和事件名也用它核对过，MQTT 的编解码按 OASIS 的 MQTT 5.0 标准另写。默认的手机品牌和型号也和它一样。
- 歌词解密的密钥，以及它与标准 DES 的三处差别，写在 `main.js` 里「歌词用的三重 DES」那一段的开头。DES 的其余部分照 FIPS 46-3 实现。

上面那个 MIT 许可的包里，歌词解密的文件（`utils/tripledes.py`）单独标着 GPL-3.0-only，来自 [LDDC](https://github.com/chenmozhijin/LDDC)。作者写这个插件前打开看过它的前半部分；这里的解密按公开的 DES 标准另写，结构不同，没有复制它的代码。

QQ 音乐是腾讯音乐娱乐集团的产品，这个插件与它没有关系。

## qqmusic-api-python 0.4.1 的许可

```text
MIT License

Copyright (c) 2023 Luren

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
