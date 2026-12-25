# Internet Archive：开发说明

整个仓库的步骤见 [DEVELOPING.md](../../DEVELOPING.md)。官方开放接口，不要密钥，文档在 <https://archive.org/developers/>。

- 只搜现场录音、网络厂牌、78 转老唱片三类（`KINDS`），全站的音频里混着讲座和广播。
- 一个条目当成一张专辑，里面的文件是歌。**没有按歌名搜歌的接口**，只能搜专辑。
- 搜索词每个都要写明在标题或作者里找，符号去掉（`termsOf`），否则会变成查询语法，或搜出不相干的。
- 歌曲编号是「条目编号 + `/` + 文件名 SHA-1 的前 16 位」，因为加上完整文件名会超过 128 字节。
- 同一首歌有几种格式，用 `original` 归到一起（`songsOf`）。Shorten 播放器放不了，它写的时长也是错的。
- 条目不存在时返回 200 和空的 `{}`。一个条目的资料可能有 2 MB，整理好的存一天。
- 时长有 `240.9` 和 `06:21` 两种写法（`clockOf`）。
- **慢**：FLAC 开头就可能要十几秒，所以默认给 MP3，设置里可以打开 FLAC。
- 标着 `access-restricted-item` 的现场只许在线听，不写 `cache`。

全部用真实接口试过。

坏了先查：搜不到看 `find`、`termsOf`；条目打不开看 `open`；放不了看是不是跳到了新的域名。

测试：`node --test tests/internet-archive.test.mjs`。
