# 汽水音乐插件的来源说明

代码是按接口的行为自己写的，没有复制别的项目的代码。接口地址、参数名，以及车机、手机、电脑三种客户端的编号和版本号（`carQuery`、`APP_HEADERS`、`pcQuery`），是汽水音乐客户端内置的事实数据，对照自 MIT 许可的 [cloudy-qishui](https://github.com/hjphh11/cloudy-qishui) 的 `index.js`，并逐个匿名请求核对过。

不用任何密钥，也不需要签名。只取网页接口给出的普通 M4A 文件，不处理加密的音频。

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
