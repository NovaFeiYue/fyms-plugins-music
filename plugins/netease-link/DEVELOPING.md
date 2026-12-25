# 网易云歌单导入：开发说明

**已经并入[网易云音乐](../netease/DEVELOPING.md)，不再加功能。** 清单里的 `replacedBy` 让 FYMS 提示用户换过去。留着是为了还装着它的人，只在它完全不能用时才修。

只有 `parseLink`：认链接（`playlistID`）、读歌单（`readHead`）、按编号分批查歌名（`readTracks`）。没登录时 `tracks` 不全，`trackIds` 才是全部。

测试：`tests/qqmusic/netease-link.test.mjs`。
