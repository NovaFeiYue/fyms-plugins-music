# 给开发者

改插件、加插件、发布新版本，从这里看起。怎么安装和使用见 [README.md](./README.md)。

## 先知道这几件事

- **`plugins/<目录>/main.js` 就是源码。** 纯 JS，没有构建步骤，直接改它。QQ 音乐、酷狗、汽水最早是由几个小文件拼成的，所以文件里有 `// ---- 名字 ----` 这样的分段，现在不再拼了。
- **推到 `main` 就会发布。** 自动打包、更新索引、部署，用户在插件页马上能升级，发出去的版本收不回来。
- **已经发布的版本不能再改内容。** `plugin.json`、`main.js`、`icon.png`、`README.md`、`CHANGELOG.md` 和后两个的译文会打进安装包，改了其中任何一个字，都要换版本号。`DEVELOPING.md`、`NOTICE.md` 和 `tests/` 不进安装包，随时能改。
- 接口怎么用、字段什么意思，看官方仓库的[十分钟写一个插件](https://github.com/NovaFeiYue/fyms-plugins/blob/main/docs/quickstart.md)、[接口参考](https://github.com/NovaFeiYue/fyms-plugins/blob/main/docs/api.md)和[类型文件](https://github.com/NovaFeiYue/fyms-plugins/blob/main/sdk/index.d.ts)。FYMS 主仓库里的 `docs/plugins/api.md` 和 `plugins/sdk/index.d.ts` 更新得更早，能看到的话以它为准。

## 目录

| 位置 | 内容 |
| --- | --- |
| `plugins/<目录>/plugin.json` | 清单：编号、版本、能做什么、要访问哪些网站、限速 |
| `plugins/<目录>/main.js` | 全部代码 |
| `plugins/<目录>/README.md` | 插件页「说明」里显示的，写给用户看 |
| `plugins/<目录>/CHANGELOG.md` | 更新记录，写给用户看，新的在前 |
| `README.en.md`、`README.zh-TW.md`、`CHANGELOG.en.md`、`CHANGELOG.zh-TW.md` | 上面两份的英文和繁体中文（台湾用语），跟着原文改 |
| `plugins/<目录>/DEVELOPING.md` | 用了哪些接口、登录怎么走、坑、坏了先查哪里 |
| `plugins/<目录>/NOTICE.md` | 接口和常量是对照哪些项目来的，许可证 |
| `icons/` | 图标的 SVG 和生成脚本 |
| `tests/` | 离线测试，不联网 |
| `packages/` | 自动发布生成的安装包和索引，**不要手工改** |
| `.github/` | 检查和发布的脚本，`config.sh` 里是用来打包的 FYMS 镜像 |

各插件的开发说明：[QQ 音乐](./plugins/qqmusic/DEVELOPING.md)、[网易云音乐](./plugins/netease/DEVELOPING.md)、[酷狗音乐](./plugins/kugou/DEVELOPING.md)、[汽水音乐](./plugins/qishui/DEVELOPING.md)、[YouTube Music](./plugins/ytmusic/DEVELOPING.md)、[哔哩哔哩音乐](./plugins/bilibili/DEVELOPING.md)、[Audius](./plugins/audius/DEVELOPING.md)、[Internet Archive](./plugins/internet-archive/DEVELOPING.md)、[LRCLIB](./plugins/lrclib/DEVELOPING.md)、[国外歌单导入](./plugins/playlist-link/DEVELOPING.md)、[网易云歌单导入](./plugins/netease-link/DEVELOPING.md)（已并入网易云音乐）。

## 从改代码到发布

**没有任何自动流程会跑离线测试**：直接推 `main` 只会打包发布，「检查」只在有 PR 时跑，也不含测试。推之前第 2 步和第 5 步都要自己跑。

### 1. 改代码

先看那个插件的 `DEVELOPING.md`，再在 `main.js` 里按 `// ----` 分段找地方。

给人看的话有三种语言：在 `main.js` 里用 `t('代码', '原文', { 参数 })` 写，英文和繁体中文写在 `plugin.json` 的 `i18n.en.messages` 和 `i18n.zh-TW.messages`，写法见接口参考的「多种语言」。

- 名称、设置、权限用途的译文也在 `i18n` 里。平台和会员的英文名用官方的叫法，查不到的按意思写。
- `t()` 的结果里带着几种语言，不能拿去比较、当键、算长度或截断；登录步骤的 `state` 里也不要放它，放原来的值，用到时再写成话。
- 日志、发给对方的内容、对方给的歌名和歌单名不用翻。

### 2. 跑离线测试

要 Node 22 以上，没有要安装的依赖。在仓库根目录：

```bash
node --test "tests/**/*.test.mjs"          # 全部，几秒钟
node --test "tests/qqmusic/*.test.mjs"     # 只跑一组
```

| 位置 | 测什么 |
| --- | --- |
| `tests/qqmusic/` | QQ 音乐、网易云音乐、网易云歌单导入，共用一个 `host.mjs` |
| `tests/kugou/` | 酷狗、汽水，共用一个 `host.mjs`。`kugou-lite.test.mjs` 是概念版，自带假服务器 |
| `tests/*.test.mjs` | YouTube Music、哔哩哔哩、Audius、Internet Archive、LRCLIB、国外歌单导入 |

三个 `host.mjs` 都是在 Node 里模拟 FYMS 给插件的函数，写法不同，是历史原因。它们共用 `tests/texts.mjs` 里的 `fyms.t`：和正式的一样带着几种语言，没有译文就报错。前面加 `FYMS_OLD=1` 再跑一遍，测的是没有 `fyms` 的旧版。新插件用 `tests/host.mjs`；要 AES、解压、按字节处理的用 `tests/kugou/host.mjs`，要长连接 `ws` 的看 `tests/qqmusic/host.mjs`。

`fixtures/` 是录下来的公开回答和编出来的账号。往里加数据时，先去掉 IP、账号编号、昵称、播放地址里的签名；歌词有版权，不要放真的。

改了行为就补测试。修上游变化时，先录一份新的回答放进测试，看它失败，再改代码。

### 3. 用真实接口试

用 FYMS 自带的命令，不用启动 FYMS。先定义一个短命令，镜像取自 `.github/config.sh`：

```bash
source .github/config.sh
fp() { docker run --rm -it --user "$(id -u):$(id -g)" --network host -v "$PWD:/work" -w /work "$FYMS_IMAGE" plugin "$@"; }

fp dev plugins/netease                                                  # 进去以后输入方法名和参数
fp dev plugins/netease -call music.browse -args '{"node":"charts"}'     # 只调一次
fp dev plugins/netease -call music.search -args '{"query":"海阔天空","type":"track","limit":10}'
fp dev plugins/netease -call music.resolve -args '{"ref":{"type":"track","id":"347230"},"tier":"lossless"}'
```

- 它用的是正式的运行时，会检查返回的字段对不对，比 Node 里的模拟更准：goja 和 Node 的正则、内存上限都有差别。
- `config.sh` 里的镜像现在是插件接口 1.3，没有 `ws`（1.5），也不会给 MV（1.4）和换凭据（1.6）。要试这几样，先 `export FYMS_IMAGE=更新的镜像`。
- 它不带登录的账号，只能试不登录的部分。要账号的部分在一台测试用的 FYMS 里装上安装包，在插件页登录后试。
- 慢一点，不要连着跑。各平台匿名时连问几十次就可能被拦几分钟到半小时。

在测试用的 FYMS 里试：`fp pack plugins/目录` 打包，后台「系统 → 插件 → 安装 .fyp 文件」。**不要把自己打的包传到已经从仓库装了同一个插件的 FYMS 上**：上传算换来源，会清掉那里登录的账号。

### 4. 换版本号，写更新记录

改 `plugin.json` 的 `version`，在 `CHANGELOG.md` 最上面加一段，两份译文也加。用户看得懂的话，说有什么变化，不写函数名。再看一眼 `README.md` 和它的译文：里面写了版本号、有什么限制、后台按钮叫什么，要跟着改。它也打进安装包，发布以后就不能单独改了。

| 改了什么 | 怎么加 |
| --- | --- |
| 修问题，加一张榜单、一个地区这类小改动 | 最后一位加 1 |
| 加功能、加权限、加登录方式 | 中间一位加 1 |

用到新接口的，`engines.host` 要写对，而且等带这个接口的 FYMS 镜像发布以后再推。能判断有没有再用的（例如 `typeof ws`），就不用提高 `engines.host`，旧版也能装。

多访问一个网站、多要存储空间，都算要新权限：开了自动升级的用户会停下来等管理员确认，这是正常的。

### 5. 检查

```bash
bash .github/plugins.sh check
```

要 Docker。它检查每个清单、语法和译文，并核对已经发布的版本内容有没有变。看到「内容变了，版本号还是已经发布过的」，就是忘了换版本号，或者只想改说明却碰到了会打进安装包的文件。

### 6. 推送前再看一遍

推出去就公开了，提交记录删不干净。逐个提交看：

- 作者和提交者都是 `FYMS <noreply@novafeiyue.github.io>`，提交说明里没有个人署名。
- 新增的内容里没有：人名和个人账号、邮箱、服务器地址和公网 IP、本机路径、登录信息和令牌、私钥。
- 没有改 `packages/`。
- 接在线上最新的 `main` 后面。每次发布后会多一个自动提交，所以推之前要先取回来再接上。

维护者有一个自动检查这几条的推送钩子，放在 FYMS 主仓库（不公开）的 `scripts/public-repo/`。新克隆这个仓库以后先装上：在主仓库里运行 `bash scripts/public-repo/install.sh 这个仓库的目录 '不能出现的人名|账号'`，说明在同目录的 `README.md`。看不到主仓库的，照上面几条自己核对。

### 7. 推送，看发布

直接推 `main`。「Actions → 发布」分三步：打包、核对并提交、部署。哪一步失败了，点「Re-run failed jobs」接着做。部署偶尔会说找不到产物，重跑一次就好。

最后看线上的索引，版本对了才算发布好：

```bash
curl -s https://novafeiyue.github.io/fyms-plugins-music/index.json | grep -A3 '"fyms.netease"'
```

用户那边每 6 小时检查一次仓库，也可以在「仓库」里点「立即检查」。

**只改说明和测试时**也会跑一次发布，但没有新版本：不会多出「发布新版本」那个提交，索引里的版本也不变。推完看一眼这两处。

发错了怎么办：不能撤回，也不能换掉。改好以后再发一个更高的版本。

## 加一个新平台

1. **先看能不能做、该不该做**。FYMS 主仓库的 `docs/music/research/platforms.md` 记着试过哪些平台、为什么没做，`docs/music/status.md` 记着决定不做的。没有的再查：匿名能拿到什么；整首歌是不是普通文件，加密的不做；服务器在海外能不能用；有没有许可证合适的资料可以对照（MIT、Apache-2.0、Unlicense 可以；GPL、AGPL 的代码不要打开看）。
2. **定编号**：`id`（`fyms.名字`）和 `stableKey` 发布后不能改。`ref.id` 只放上游不变的编号，别的编号放 `hint`。
3. **建目录**：照一个相近的抄。有签名和登录的看网易云（最整齐，845 行），官方开放接口的看 Audius（235 行），只补歌词的看 LRCLIB，只认歌单链接的看国外歌单导入。
4. **写清单**：`permissions.http` 写全接口、音频、封面的域名，每组写原因；`limits.buckets` 按类分开限速，常见的是 `search`、`play`、`login`、`write`，哪一类容易被限就单独分一个。
5. **按这个次序写方法**：`search`、`get`、`children`、`resolve`，再是 `browse`、`lyrics`、`parseLink`，登录和写操作放最后。`test` 最好真的取一次播放地址，这样「测试连接」才能说出放不了的原因（汽水、YouTube Music、Audius 是这样，QQ 音乐和酷狗只查账号）。
6. **画图标**：`icons/目录名.svg`，在 `icons/` 里 `npm install && node build.mjs`。
7. **写 `README.md`、`CHANGELOG.md`、`NOTICE.md`、`DEVELOPING.md`**，根目录 `README.md` 的表里加一行。
8. **写离线测试**，再在测试用的 FYMS 里走一遍：测试连接、搜索、打开专辑和歌单、放一首完整的、拖动、歌词、封面。
9. 按上面的步骤发布。
10. 在 FYMS 主仓库的 `docs/music/status.md`「各平台」里加一行。

FYMS 那边不用改代码：装上以后自己出现在音乐源里，推荐、排行榜、歌单广场会自动把它合进去。只有插件接口里没有的能力，才要先改 FYMS。

## 所有插件都守的规矩

这些是踩过坑定下来的，改代码时不要破坏：

- **出错不能当成没有。** 上游的回答缺了一块、列表字段没了、总数读不出来，都抛 `unavailable`。当成空列表的话，跟着原歌单更新的歌单会少掉歌；当成没找到，歌会被标成已下架。各插件的 `rowsOf`、`rowsIn`、`incomplete` 就是干这个的。
- **`not_found` 只在对方明确说没有时用。** 搜不到、没有歌词都是返回空列表。
- **被限制时只停那一类请求。** 把冷却时间记进 `store`，抛 `rate_limited` 并写 `notAsked: true`、`retryAfterMs`。不写 `notAsked` 会暂停整份配置，所有人都听不了。带账号的和不带账号的分开冷却。
- **不绕过人机验证。** 对方要求滑块、刷脸时停下来，告诉管理员换一种登录方式，不代做，也不靠换设备编号重试。短信验证码可以让管理员自己在登录窗口里点发送、填写，不能自动发。
- **不解密音频。** 只取普通格式的文件。对方只给加密的，就用 `denied` 说明放不了。
- **播放地址里常带着账号编号**，所以 `delivery.direct` 一律是 `false`，也不写进日志。
- **带登录信息的请求写 `redirect: 'manual'`**，不跟着跳到别的网站。
- **试听一定要认出来**，写上 `preview`，不写 `cache`，否则半分钟的片段会被当成整首存下来。
- **写操作不重试，也不猜。** 查不清是哪张歌单、有没有收藏，就报错不写。一次收藏很多时按时间分批，来不及的写 `later: true`。
- **编号超过 16 位的一直当文字处理**，JavaScript 的数字存不准。
- **每次调用都是从头执行一遍 `main.js`**，变量不会留到下一次，要留的放 `store`。`store` 是明文，不能放登录信息和播放地址。
- **一页不要太大。** 内存上限 128 MB，同时最多 8 个调用。几百 KB 的回答不要在解析前整段替换文字，歌单一页 60 首左右。
- **说明写给管理员看**：`denied.message`、错误文字会出现在后台，写清楚怎么办。观众看不到这些。
- 只用接口参考里列出的函数，没有 `fetch`、`URL`、`setTimeout`、`require`。`JSON.parse(undefined)` 会直接报内部错误，`try` 接不住，先判断再解析。
