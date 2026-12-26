# QQ 音乐：开发说明

整个仓库的步骤见 [DEVELOPING.md](../../DEVELOPING.md)。常量的来源见 [NOTICE.md](./NOTICE.md)。下面的名字都是 `main.js` 里的函数或常量，直接搜。

## 请求怎么走

几乎所有接口都是同一个地址 `https://u.y.qq.com/cgi-bin/musics.fcg`，用 `module` 加 `method` 区分，一次请求能带几个。入口是 `ask`（带几个）和 `askOne`（只问一个），真正发出去的是 `send`。

- **签名**：`sign` 对请求体算 SHA-1，挑几位再混一个固定表，放进地址的 `sign`。
- **三种身份**（`common`）：`desktop` 是默认的；`web` 给匿名取播放地址用；`app` 是手机 App，要设备标识 QIMEI，用在登录、猜你喜欢、歌手的作曲作词。
- **设备信息**（`device`）由配置编号推算，每份配置固定。QIMEI 要向腾讯申请（`requestQimei`），存一天，返回码 104403 时重新要一次。

| 返回码 | 意思 | 代码里 |
| --- | --- | --- |
| 1000、104400、104401 | 没登录或登录过期。**专辑不存在时也会返回 104400**，所以 `albumFailure` 会再问一张一定有的专辑来分辨 | `LOGIN_CODES` |
| 2001 | 被风控 | `RISK_CODE` |
| 104403 | QIMEI 不能用了 | `NO_QIMEI_CODE` |
| 101404 | 没有这首歌或这个文件 | `MISSING_CODE` |

## 播放和会员

`resolve` → `askAddresses` 一次把这首歌有的全部档位和试听都问完，`pickVariants` 从里面挑。

- 档位在 `QUALITIES`：FLAC、OGG 640k、MP3 320k、OGG 320k、OGG 192k、MP3 128k、AAC 96k、AAC 48k。母带和全景声用豪华绿钻也取不到，没有列。
- 地址登录后在 `purl`，匿名试听时在 `wifiurl`，两个都要看。
- **只剩 OGG 640k 有地址、别的都没有时，按没有权限算**：那是上游的疏漏，不是真的能听。
- 服务器在海外、又没登录时，会员歌的付费标记会被抹成 0，要再看 `action.switch`（`accessOf`）。
- 登录过期时取地址不报错，只是什么都不给。`deniedReason` 会查一次账号来分辨是过期还是没会员。
- 会员名称和到期日在 `profile`：`vip_login_base` 里的 `HugeVip`、`eight`、`vip`，对应超级会员、豪华绿钻、绿钻。
- 有的歌 OGG 320k 有地址但文件是 404，FYMS 会自己试下一档。OGG 的 `Content-Type` 常常是错的，不要按它判断。

## 登录

`methods`、`start`、`poll` 分四种，中间状态放在 `state` 里：

| 方式 | 怎么走 | 函数 |
| --- | --- | --- |
| QQ 音乐扫码（默认） | 见下 | `startApp`、`listen`、`pollApp`、`exchangeApp` |
| QQ 扫码 | `ptqrshow` 出码 → `ptqrlogin` 轮询 → `check_sig` 那一跳的 Cookie 里有 `p_skey` → `graph.qq.com` 要授权码 → `QQLogin` 换凭据 | `startQQ`、`pollQQ`、`finishQQ` |
| 微信扫码 | `qrconnect` 出码 → 长轮询，一次最多等 8 秒 → 拿 `wx_code` 去 `Login` 换凭据 | `startWechat`、`pollWechat` |
| 粘贴凭据 | 认凭据 JSON、网页 Cookie（要有 `uin` 和 `qm_keyst`） | `pollPaste`、`readPasted` |

**App 扫码**：

1. `CreateQRCode` 取码。
2. 连 `wss://mu.y.qq.com/ws/handshake`，子协议 `mqtt`，里面是 MQTT 5。约一半的时候会要求换一台服务器（代码 0x9C、0x9D），照它给的地址重连，最多跟三次。
3. 订阅 `management.qrcode_login/<编号>`。通知不补发，所以订阅成功以后才显示二维码。
4. 等通知：`scanned` 扫过、`cookies` 确认、`canceled` 取消、`timeout` 过期（资料里有，实测等到 16 分钟也没收到）、`loginFailed` 没同意。
5. `cookies` 里有一次性密钥，用它调 `Login`（`tmeLoginType` 是 6）换凭据。

要知道的：

- 要插件接口 1.5 的 `ws`。旧版 FYMS 没有，`canListen` 为假，这一项不出现，别的照常。
- 60 秒没有动静对方就断开，由 FYMS 定时发 ping 保持，对方从不回 pong。
- FYMS 一条连接最多开 5 分钟，所以二维码每 4 分钟换一张（`APP_CODE_LIFE`），虽然它自己能用 15 分钟。过期时不要指望对方通知，靠自己计时。
- 有一个 `GetQRCodeStatus` 看起来能轮询，其实是手机那一边用的，问一次就等于「已扫」，不要用。
- 微信账号的编号有 19 位，写成数字会变，发请求时用 `exact` 包一下，从通知里取时直接从原文里取。

**续期**（`refresh`、`renew`）：凭据约 3 天到期，剩三分之一时 FYMS 来续。App 扫码来的先按 App 续，不行再按电脑版试一次。只有 `LOGIN_DEAD` 里的代码才算真的失效，别的一小时后再试。

## 扫码登录断了，从哪查

先确认不是「本来就没有」：「QQ 音乐扫码」要插件接口 1.5，旧版 FYMS 上不出现是正常的。确认以后的部分还没有用真手机走通过，所以也可能是从来没通，不是断了。

1. **看卡在哪一步**。登录窗口里的话就写着：取二维码失败、连不上扫码通知、没有同意接收通知、换登录信息时失败，后面带对方的代码。插件日志里还有一行账号类型。
2. **四种方式各试一次**。只有一种不行，是那一种的流程变了；连粘贴凭据和搜索也不行，看签名（`sign`）。粘贴和搜索正常、三种扫码都不行，看 App 身份：QIMEI（`requestQimei`）和 `APP_VERSION`，它们只有登录、猜你喜欢这几处用；QQ、微信能出码、都在最后一步 `exchange` 失败，也是这个。返回码 2001 是被风控，登录会歇 4 到 30 分钟，不要反复点。
3. **按步骤对照**：
   - 取二维码失败：`startApp` 的 `CreateQRCode`，看返回码和 `APP_VERSION` 是不是太旧。QQ 扫码看 `ptqrshow` 有没有给 `qrsig`。
   - 连不上通知：`PUSH_ADDRESS`、`listen`。代理是不是挡了 WebSocket；清单里 `ws` 权限还在不在。
   - 扫了没反应：`pollApp` 认的事件名，和订阅的主题。
   - 确认了但没登录：`exchangeApp`、`fromLogin`，看 `LOGIN_FAILURES` 里有没有这个代码。QQ 扫码看 `finishQQ` 里 `p_skey` 和授权码两步。
   - 登录成功但显示要重新登录：`profile` 查账号信息用的身份或类型不对。
4. **对照**新版的 `qqmusic-api-python`（MIT）看参数变了什么（**不要打开里面的 `utils/tripledes.py`**，它单独标着 GPL），改好以后在 `tests/qqmusic/app.test.mjs` 或 `account.test.mjs` 里补一条。
5. 真的扫码要有手机，离线测试只能证明流程和字段对得上。修的时候先让用户用「粘贴凭据」顶着。

## 限流

- **匿名搜歌最严**：隔 1.5 秒搜到第 4 次左右就返回 2001，约 4 分钟恢复，换设备编号没有用。搜歌手、专辑、歌单不受影响。
- `askSearch`：登录了用账号搜，被拦就冷却账号那一路、改匿名；歌曲搜不了时照给歌手、专辑、歌单，并说明「歌曲搜索暂时受限」。不能当成没有结果，也不能让它缓存。
- 冷却在 `checkCooling`、`coolDown`：4 分钟起翻倍，最长 30 分钟，按「哪类请求、带没带账号」分开。

## 其他坑

- 新碟翻页用 `start`，`sin` 不起作用；歌单的 `song_num` 写 0 会返回全部，接近 1 MB。
- 试听的起止看 `b_30s`、`e_30s`，不是 `try_begin`、`try_end`。
- 歌词用的三重 DES 被改过三处，和标准的差别写在那一段的开头。用查表的写法，日文歌带翻译和罗马音约 0.35 秒；逐位搬的写法要十几倍的时间。
- 列表一页最多 60 首（`SONG_PAGE`）：150 首一页、8 个调用同时进行时，内存超过 128 MB，子进程会崩溃。
- 「我喜欢」是固定的目录编号 201（`LIKED`）。
- MV 不写进清单的 `types` 和 `search`，单独一项 `mv`，否则旧版 FYMS 装不上。

## 已知问题

App 会话的 `uid`、`sid` 在普通存储中缓存 12 小时，和扫码确认时的临时状态分开。现有请求同时带账号凭据，尚不清楚会话本身能否独立授权。若确认可以，改用加密凭据或只在单次调用内保留。

## 测到哪一步

- 搜索、浏览、歌词、匿名播放、MV：真实接口。
- 会员播放（到 FLAC）、凭据续期、读账号内容：用真实的豪华绿钻账号试过，用的是粘贴凭据。
- **App 扫码、QQ 扫码、微信扫码**：真实接口只走到出码和等待，手机确认以后的部分只有离线测试和假服务器。
- **收藏、建歌单、加歌删歌**：只有离线测试，没有对真实账号写过。

**拿到真账号，按这个次序试**：登录窗口走到底 → 昵称、会员名称和到期日对不对 → 点「测试连接」 → 点一次「立即续期」 → 后台「试听」放一首只有会员能听的歌，放到结尾、拖到后半段 → 看我喜欢和歌单的数量 → 收藏一首、取消，到手机上核对 → 过几天看下次续期的日期有没有往后走。哪一步不对，把页面上那句话和插件日志里的几行记下来，不要记凭据。

## 测试

`node --test "tests/qqmusic/*.test.mjs"`。`fixtures/upstream.json` 是录下的公开回答，`fixtures/mqtt.json` 是用现成的 MQTT 库生成的包。MV 还没有离线测试，改 MV 时补上。
