# Audius：开发说明

整个仓库的步骤见 [DEVELOPING.md](../../DEVELOPING.md)。官方开放接口，不要密钥，文档在 <https://docs.audius.co/api>。

- 入口是 `ask`，基础地址 `https://api.audius.co/v1`。编号不对时返回 400，当成没有。
- **播放**：`/tracks/编号/stream` 会跳到 `creatornode.audius.co`，再跳到 Audius 自己的 Cloudflare 存储，那个长长的域名要写在清单里，不然放不了。
- 先看 `access.stream`：为假的是要付钱、关注才能听的（`locked`），返回 `denied`。
- **封面**分散在很多节点上，域名没有规律，统一换成 `creatornode.audius.co`，路径不变（`image`）。
- 榜单的编号里带着流派的序号，`GENRES` **只能往后加**，插在中间会让收藏过的榜单变样。
- 曲库是独立音乐人，没有主流歌。没有遇到限流。个别请求要好几秒。

全部用真实接口试过。没有登录（官方有 OAuth，没有做）。

坏了先查：放不了看是不是又换了存储的域名；别的看官方文档的变更。

测试：`node --test tests/audius.test.mjs`。
