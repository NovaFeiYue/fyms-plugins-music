# 网易云音乐插件的来源说明

代码是自己写的，没有复制别的项目的代码。请求怎样封装、客户端内置的密钥和版本号、各个接口的地址和参数，对照自 MIT 许可的 [chaunsin/netease-cloud-music](https://github.com/chaunsin/netease-cloud-music)（Copyright (c) 2024 chaunsin），再用不登录的真实请求核对过。

请求用标准的 AES 和 MD5 封装，由 FYMS 提供。插件不解密加密的音频文件，也不伪造来源 IP。

网易云音乐是网易的产品，这个插件与它没有关系。

## netease-cloud-music 的许可

```text
MIT License

Copyright (c) 2024 chaunsin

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
