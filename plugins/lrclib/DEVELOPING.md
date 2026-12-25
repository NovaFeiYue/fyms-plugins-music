# LRCLIB 歌词：开发说明

整个仓库的步骤见 [DEVELOPING.md](../../DEVELOPING.md)。官方开放接口，文档在 <https://lrclib.net/docs>。

- 清单写着 `fillOnly`：只给没有歌词的歌补，不出现在搜索和来源里。FYMS 先用 `match` 找同一首，再用 `lyrics` 取。
- 请求头要写明是什么程序（`AGENT`），**不要放用户的信息**。写明时每分钟约 90 次，超了按 `Retry-After` 等。
- 找歌时已经拿到了歌词，先存 10 分钟，取的时候不再问一次。
- 对方会给出时长不同的版本，时长差 3 秒以内才要（`CLOSE_MS`）。同一首有好几份时留时间最细的（`quality`）。
- 逐字歌词是 YAML，`wordLines` 只认它实际用的那一种写法，看不懂就改用逐行的。
- 没有翻译和罗马音。歌词是用户上传的，会有错。

全部用真实接口试过。

坏了先查：找不到歌词看 `findSong`；逐字变成逐行看 `wordLines` 认的格式是不是变了。

测试：`node --test tests/lrclib.test.mjs`。
