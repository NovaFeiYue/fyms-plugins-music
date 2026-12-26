// QQ 音乐。用到的常量从哪里来，见 NOTICE.md。

// 给人看的话用 t(代码, 原文, 参数) 写，译文在 plugin.json 的 i18n 里。旧版 FYMS 没有 fyms，只显示原文。
const t = typeof fyms === 'undefined' ? (code, text, values) => text.replace(/\{(\w+)\}/g, (slot, name) => [].concat(values[name]).join('、')) : fyms.t

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR

let call = {} // 这次调用的 ctx，由 method 填好
// 这次调用用的凭据，没有账号时是 null。登录过程中会换成刚拿到的那份，所以不直接用只读的 credential。
let usedAccount = false // 平时匿名问的内容，这次用了账号，结果就不能和别的配置共用
let warning = ''         // 结果不全时给用户的提醒
let signedIn = typeof credential === 'undefined' ? null : credential

function fail(code, message, extra) { return Object.assign(new Error(message), { code }, extra) }

function text(value) { return value === undefined || value === null ? '' : String(value).trim() }
function int(value) {
  const n = Math.trunc(Number(value))
  return Number.isFinite(n) ? n : 0
}
function list(value) { return Array.isArray(value) ? value : [] }

// exact 用在请求里的账号编号：微信账号的有 19 位，转成数字就变成别人的了。这里做个记号，发出去之前换成原样的数字。
function exact(value) {
  const digits = text(value)
  return /^\d{16,20}$/.test(digits) ? '\u0001' + digits : int(digits)
}

// rowsOf 和 countOf 读一定该有的列表和总数。少了就是没有取到，不能当成空的：FYMS 会以为歌单里的歌都删了。
// 列表是 null、总数又写明是 0 的，才是真的没有。
function rowsOf(data, field, total) {
  const rows = data && data[field]
  if (Array.isArray(rows)) return rows
  if (rows === null && total === 0) return []
  throw incomplete()
}
function countOf(data, field) {
  const value = data ? data[field] : undefined, count = value === null || value === '' ? NaN : Number(value)
  if (!(count >= 0)) throw incomplete()
  return Math.trunc(count)
}
function incomplete() { return fail('unavailable', t('incomplete', 'QQ 音乐的回答缺了一部分，稍后再试')) }
function clamp(value, min, max) { return Math.min(Math.max(int(value) || max, min), max) }

// compact 去掉没有值的字段：空文字、null、undefined、空数组。0 和 false 留着。
function compact(object) {
  for (const key of Object.keys(object)) {
    const value = object[key]
    if (value === undefined || value === null || value === '' || Array.isArray(value) && !value.length) delete object[key]
  }
  return object
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
function unescapeHTML(value) {
  return value.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos|nbsp));/gi, (all, dec, hex, name) => {
    if (name) return ENTITIES[name.toLowerCase()]
    const point = dec ? parseInt(dec, 10) : parseInt(hex, 16)
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : all
  })
}

// plain 去掉搜索的高亮标签，把 <br> 换成换行，还原 HTML 转义。
function plain(value) {
  return unescapeHTML(text(value).replace(/<br\s*\/?>/gi, '\n').replace(/<\/?(?:em|b|i|p|span)(?:\s[^>]*)?>/gi, '')).trim()
}

function https(address) { return text(address).replace(/^http:\/\//i, 'https://') }

function parseJSON(value) {
  if (typeof value !== 'string' || !value) return undefined
  try { return JSON.parse(value) } catch (e) { return undefined }
}

// form 编码表单或查询参数。
function form(values) {
  return Object.keys(values).map(key => key + '=' + encodeURIComponent(values[key])).join('&')
}

// query 读网址里的参数，fragment 里的也算：有的分享链接把参数放在 # 后面。
function query(address) {
  const found = {}
  for (const part of text(address).split(/[?&#]/).slice(1)) {
    const at = part.indexOf('=')
    if (at < 1) continue
    try { found[part.slice(0, at)] = decodeURIComponent(part.slice(at + 1).replace(/\+/g, ' ')) } catch (e) { found[part.slice(0, at)] = part.slice(at + 1) }
  }
  return found
}

function randomHex(length) { return bytes.toHex(bytes.random(Math.ceil(length / 2))).slice(0, length) }

// remaining 是离期限还有多久，留 300 毫秒用来整理结果。
function remaining() { return (call.deadlineMs || Date.now() + 10 * SECOND) - Date.now() - 300 }

// ---- 请求签名 ----

const SIGN_HEAD = [23, 14, 6, 36, 16, 7, 19]
const SIGN_TAIL = [16, 1, 32, 12, 19, 27, 8, 5]
const SIGN_MASK = [89, 39, 179, 150, 218, 82, 58, 252, 177, 52, 186, 123, 120, 64, 242, 133, 143, 161, 121, 179]

// sign 对准备发送的正文算签名。算完以后正文一个字都不能再改。
function sign(body) {
  const digest = crypto.sha1(body).toUpperCase()
  const pick = places => places.map(at => digest[at]).join('')
  const mixed = Uint8Array.from(SIGN_MASK, (mask, i) => parseInt(digest.substr(i * 2, 2), 16) ^ mask)
  return ('zzc' + pick(SIGN_HEAD) + bytes.toBase64(mixed).replace(/[\\/+=]/g, '') + pick(SIGN_TAIL)).toLowerCase()
}

// hash33 是网页登录用的校验数，从 cookie 算出来。
function hash33(value, start) {
  let hash = start || 0
  for (let i = 0; i < value.length; i++) hash = hash * 33 + value.charCodeAt(i) & 0x7fffffff
  return hash
}

// ---- 歌词用的三重 DES ----
//
// 结构是标准的 DES（FIPS 46-3），有三处和标准不同，所以现成的 DES 库解不开：
//   1. 8 个字节按两个小端 32 位整数读写，密钥也一样；
//   2. S2 和 S4 各有一个数不同（见 S_BOXES）；
//   3. 生成子密钥时，取 D 半区的位置都往后错一位，超出 28 位的取 0。
//
// 为了快：E 扩展用循环移位代替，S 盒和 P 置换合成 8 张 64 项的表，三次 DES 之间互相抵消的
// 初始置换和逆置换直接省掉。一首歌几百到几千个块，每次调用都要从头跑，不能逐位搬。

const LYRIC_KEY = '!@#)(*$%123ZXC!@!@#)(NHL'

// 每个 S 盒四行，每行 16 个十六进制数。
const S_BOXES = [
  ['e4d12fb83a6c5907', '0f74e2d1a6cb9538', '41e8d62bfc973a50', 'fc8249175b3ea06d'],
  ['f18e6b34972dc05a', '3d47f28fc01a69b5', '0e7ba4d158c6932f', 'd8a13f42b67c05e9'], // 第 2 行第 8 个，标准是 e
  ['a09e63f51dc7b428', 'd709346a285ecbf1', 'd6498f30b12c5ae7', '1ad069874fe3b52c'],
  ['7de3069a1285bc4f', 'd8b56f03472c1ae9', 'a690cb7df13e5284', '3f06aad8945bc72e'], // 第 4 行第 6 个，标准是 1
  ['2c417ab6853fd0e9', 'eb2c47d150fa3986', '421bad78f9c5630e', 'b8c71e2d6f09a453'],
  ['c1af92680d34e75b', 'af427c9561de0b38', '9ef528c3704a1db6', '432c95fabe17608d'],
  ['4b2ef08d3c975a61', 'd0b7491ae35c2f86', '14bdc37eaf680592', '6bd814a7950fe23c'],
  ['d2846fb1a93e50c7', '1fd8a374c56b0e92', '7b419ce206adf358', '21e74a8dfc90356b'],
]
const P_BOX = [16, 7, 20, 21, 29, 12, 28, 17, 1, 15, 23, 26, 5, 18, 31, 10, 2, 8, 24, 14, 32, 27, 3, 9, 19, 13, 30, 6, 22, 11, 4, 25]
const PC1 = [57, 49, 41, 33, 25, 17, 9, 1, 58, 50, 42, 34, 26, 18, 10, 2, 59, 51, 43, 35, 27, 19, 11, 3, 60, 52, 44, 36,
  63, 55, 47, 39, 31, 23, 15, 7, 62, 54, 46, 38, 30, 22, 14, 6, 61, 53, 45, 37, 29, 21, 13, 5, 28, 20, 12, 4]
const PC2 = [14, 17, 11, 24, 1, 5, 3, 28, 15, 6, 21, 10, 23, 19, 12, 4, 26, 8, 16, 7, 27, 20, 13, 2,
  41, 52, 31, 37, 47, 55, 30, 40, 51, 45, 33, 48, 44, 49, 39, 56, 34, 53, 46, 42, 50, 36, 29, 32]
const KEY_SHIFTS = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1]

// spTables 返回 8 张表，第 n 张按六位输入给出第 n 个 S 盒的结果经过 P 置换后的 32 位数。
// 用普通数组：goja 从里面取数比从 Int32Array 取快，不用每次重新装箱。
function spTables() {
  const place = [] // S 盒输出的第 n 位经过 P 之后在哪
  P_BOX.forEach((from, to) => { place[from] = 1 << (31 - to) })
  return S_BOXES.map((rows, box) => Array.from({ length: 64 }, (_, six) => {
    const four = parseInt(rows[(six >> 4 & 2) | (six & 1)][six >> 1 & 15], 16)
    let word = 0
    for (let bit = 0; bit < 4; bit++) if (four & 8 >> bit) word |= place[box * 4 + bit + 1]
    return word
  }))
}

// desKeys 算出一把密钥的 16 组子密钥，每组两个整数，按 cryptBlock 取用的位置排好。
function desKeys(key) {
  const bit = n => key.charCodeAt((n - 1 >> 5) * 4 + 3 - (n - 1 >> 3 & 3)) >> (7 - (n - 1 & 7)) & 1
  let c = PC1.slice(0, 28).map(bit), d = PC1.slice(28).map(bit)
  const keys = new Array(32).fill(0)
  KEY_SHIFTS.forEach((shift, round) => {
    c = c.slice(shift).concat(c.slice(0, shift))
    d = d.slice(shift).concat(d.slice(0, shift))
    for (let group = 0; group < 8; group++) {
      let six = 0
      for (let i = 0; i < 6; i++) {
        const from = PC2[group * 6 + i]
        six = six << 1 | (from <= 28 ? c[from - 1] : d[from - 28] || 0)
      }
      // 第 0、2、4、6 组放第一个整数，1、3、5、7 组放第二个；在整数里的位置见 cryptBlock。
      keys[round * 2 + (group & 1)] |= six << (32 - (group >> 1) * 8 & 31)
    }
  })
  return keys
}

// lyricCipher 返回解密函数，直接改 bytes 的内容。不足 8 个字节的尾巴不动。
function lyricCipher() {
  const [first, second, third] = [0, 8, 16].map(at => desKeys(LYRIC_KEY.slice(at, at + 8)))
  return desCipher([backward(third), second, backward(first)]) // 解、加、解
}

// backward 把 16 组子密钥倒过来用，就是解密。
function backward(keys) { return Array.from(keys, (_, i) => keys[30 - (i & ~1) + (i & 1)]) }

function desCipher(passes) {
  const keys = [].concat(...passes), tables = spTables()
  return bytes => {
    for (let at = 0; at + 8 <= bytes.length; at += 8) cryptBlock(bytes, at, keys, ...tables)
    return bytes
  }
}

function cryptBlock(bytes, at, k, s0, s1, s2, s3, s4, s5, s6, s7) {
  let l = bytes[at] | bytes[at + 1] << 8 | bytes[at + 2] << 16 | bytes[at + 3] << 24
  let r = bytes[at + 4] | bytes[at + 5] << 8 | bytes[at + 6] << 16 | bytes[at + 7] << 24
  // 初始置换：五次成对交换
  let t = (l >>> 4 ^ r) & 0x0f0f0f0f; r ^= t; l ^= t << 4
  t = (l >>> 16 ^ r) & 0x0000ffff; r ^= t; l ^= t << 16
  t = (r >>> 2 ^ l) & 0x33333333; l ^= t; r ^= t << 2
  t = (r >>> 8 ^ l) & 0x00ff00ff; l ^= t; r ^= t << 8
  t = (l >>> 1 ^ r) & 0x55555555; r ^= t; l ^= t << 1
  // 第 n 组的六位是 r 循环左移 4n+5 位后的最低六位，隔一组正好差 8 位，所以移两次就够。
  // 两轮一组，左右两半轮流改，不用对调。
  let i = 0, a = 0, b = 0
  for (let pass = 0; pass < 3; pass++) {
    for (const end = i + 32; i < end;) {
      a = (r << 5 | r >>> 27) ^ k[i++]; b = (r << 9 | r >>> 23) ^ k[i++]
      l ^= s0[a & 63] ^ s1[b & 63] ^ s2[a >>> 24 & 63] ^ s3[b >>> 24 & 63] ^ s4[a >> 16 & 63] ^ s5[b >> 16 & 63] ^ s6[a >> 8 & 63] ^ s7[b >> 8 & 63]
      a = (l << 5 | l >>> 27) ^ k[i++]; b = (l << 9 | l >>> 23) ^ k[i++]
      r ^= s0[a & 63] ^ s1[b & 63] ^ s2[a >>> 24 & 63] ^ s3[b >>> 24 & 63] ^ s4[a >> 16 & 63] ^ s5[b >> 16 & 63] ^ s6[a >> 8 & 63] ^ s7[b >> 8 & 63]
    }
    t = l; l = r; r = t // 每次 DES 结束时左右对调
  }
  t = (l >>> 1 ^ r) & 0x55555555; r ^= t; l ^= t << 1
  t = (r >>> 8 ^ l) & 0x00ff00ff; l ^= t; r ^= t << 8
  t = (r >>> 2 ^ l) & 0x33333333; l ^= t; r ^= t << 2
  t = (l >>> 16 ^ r) & 0x0000ffff; r ^= t; l ^= t << 16
  t = (l >>> 4 ^ r) & 0x0f0f0f0f; r ^= t; l ^= t << 4
  bytes[at] = l; bytes[at + 1] = l >>> 8; bytes[at + 2] = l >>> 16; bytes[at + 3] = l >>> 24
  bytes[at + 4] = r; bytes[at + 5] = r >>> 8; bytes[at + 6] = r >>> 16; bytes[at + 7] = r >>> 24
}

// ---- 设备标识 ----
//
// 手机 App 身份要带一套设备信息和腾讯发的设备标识 QIMEI。设备信息由这份配置的编号推算出来：
// 不用保存，每次都一样，不同的 FYMS 各不相同。QIMEI 要向腾讯申请，存进 store 反复用。
// 粘贴凭据时一起给了设备信息的，用给的那套。

const APP_VERSION = 20090008
const QIMEI_URL = 'https://api.tencentmusic.com/tme/trpc/proxy'
// 下面几个常量是 QQ 音乐 App 内置的，来源见 NOTICE.md。
const QIMEI_APP_KEY = '0AND0HD6FE4HY80F'
const QIMEI_SECRET = 'ZdJqM15EeO2zWc08'
const QIMEI_HEADER_KEY = 'qimei_qq_androidpzAuCmaFAaFaHrdakPjLIEqKrGnSOOvH'
const QIMEI_RSA_MODULUS = 'c4231830a2eb5fc2827170641e79d80fec51bda9a22e4b4ab37d1f205a4ae44d928cda25879f66a3429051663312a127faf8a246bdaaf63918417e90d7c95b5908aa6a2d0f852e4a6770294a548ac1c2fe8f1f252fb826f4ac86ab9a00e7ce47d002a56e7c4b51eb889acc60ca6adbc9f72e81f4d31b1dd7464805264530ab1d'
const QIMEI_FRESH = DAY

function device() {
  const given = signedIn && signedIn.device
  const seed = crypto.sha256('fyms.qqmusic device ' + text(call.instanceId))
  const own = {
    guid: seed.slice(0, 32), udid2: crypto.md5('udid2 ' + seed), aid: seed.slice(32, 48), imei: imei(seed),
    brand: 'Xiaomi', model: 'MI 6', rel: '10', sdk: 29,
  }
  return given ? Object.assign(own, given) : own
}

// imei 从种子取 14 位数字，再按 Luhn 算法补校验位。
function imei(seed) {
  const digits = Array.from({ length: 14 }, (_, i) => parseInt(seed.substr(i * 2, 2), 16) % 10)
  const sum = digits.reduce((total, digit, i) => {
    const value = i % 2 ? digit * 2 : digit
    return total + (value > 9 ? value - 9 : value)
  }, 0)
  return digits.join('') + (10 - sum % 10) % 10
}

// qimei 返回设备标识。renew 为真时不用存着的那个。
function qimei(renew) {
  const own = device()
  if (own.q36 && !renew) return own.q36
  const saved = store.get('qimei')
  const usable = saved && saved.guid === own.guid ? saved : null
  if (usable && !renew && Date.now() - usable.at < QIMEI_FRESH) return usable.q36
  try {
    const q36 = requestQimei(own)
    store.set('qimei', { q36, guid: own.guid, at: Date.now() })
    return q36
  } catch (e) {
    if (usable && !renew) return usable.q36 // 旧的一般还能用
    throw e
  }
}

function requestQimei(own) {
  const seconds = Math.floor(Date.now() / SECOND)
  const secret = randomHex(16), nonce = randomHex(16)
  const key = bytes.toBase64(rsaEncrypt(bytes.fromText(secret)))
  const params = crypto.aesEncrypt(JSON.stringify(qimeiPayload(own)), secret, secret, 'cbc')
  const extra = JSON.stringify({ appKey: QIMEI_APP_KEY })
  const response = http.fetch(QIMEI_URL, {
    method: 'POST', redirect: 'manual', timeoutMs: Math.min(5 * SECOND, Math.max(remaining(), 500)),
    headers: {
      'Content-Type': 'application/json', 'User-Agent': 'QQMusic', method: 'GetQimei',
      service: 'trpc.tme_datasvr.qimeiproxy.QimeiProxy', appid: 'qimei_qq_android',
      timestamp: String(seconds), sign: crypto.md5(QIMEI_HEADER_KEY + seconds),
    },
    body: JSON.stringify({
      app: 0, os: 1,
      qimeiParams: {
        key, params, time: String(seconds), nonce, extra,
        sign: crypto.md5(key + params + seconds * SECOND + nonce + QIMEI_SECRET + extra),
      },
    }),
  })
  // data 是 JSON 文字，里面还有一层 data。
  const outer = parseJSON(response.body) || {}
  const inner = parseJSON(outer.data) || {}
  const q36 = text(inner.data && inner.data.q36)
  if (!/^[0-9a-f]{36}$/i.test(q36)) throw fail('unavailable', t('no_device', '申请 QQ 音乐的设备标识失败'))
  return q36
}

function qimeiPayload(own) {
  const now = new Date()
  const pad = value => String(value).padStart(2, '0')
  const month = now.getUTCFullYear() + '-' + pad(now.getUTCMonth() + 1) + '-01'
  const started = new Date(now.getTime() - 2 * HOUR + 8 * HOUR).toISOString().slice(0, 19).replace('T', ' ')
  const seed = crypto.sha256('beacon ' + own.guid)
  const digits = (from, length) => String(parseInt(seed.substr(from, 12), 16)).padStart(length, '7').slice(-length)
  const stamp = month + digits(0, 6) + '.' + digits(12, 9)
  const dated = [1, 2, 13, 14, 17, 18, 21, 22, 25, 26, 29, 30, 33, 34, 37, 38]
  const beacon = Array.from({ length: 40 }, (_, i) => {
    const n = i + 1
    const value = n === 3 ? '0000000000000000' : n === 4 ? own.aid : dated.includes(n) ? stamp : parseInt(seed.substr(n, 3), 16)
    return 'k' + n + ':' + value + ';'
  }).join('')
  return {
    androidId: own.aid, platformId: 1, appKey: QIMEI_APP_KEY, appVersion: String(APP_VERSION), beaconIdSrc: beacon,
    brand: own.brand, channelId: '10003505', cid: '', imei: own.imei, imsi: '', mac: '', model: own.model,
    networkType: 'unknown', oaid: '', osVersion: 'Android ' + own.rel + ',level ' + own.sdk, qimei: '', qimei36: '',
    sdkVersion: '1.2.13.6', targetSdkVersion: '33', audit: '', userId: '{}', packageId: 'com.tencent.qqmusic',
    deviceType: 'Phone', sdkName: '',
    reserved: JSON.stringify({
      harmony: '0', clone: '0', containe: '', oz: '', oo: '', kelong: '0', uptimes: started, multiUser: '0',
      bod: own.brand, dv: 'sagit', firstLevel: '', manufact: own.brand, name: own.model, host: 'se.infra', kernel: 'Linux 5.4.0',
    }),
  }
}

// rsaEncrypt 是 RSA PKCS#1 v1.5 加密，公钥指数 65537。只在申请设备标识时用一次，不讲究速度。
function rsaEncrypt(message) {
  const size = QIMEI_RSA_MODULUS.length / 2
  const padding = Array.from(bytes.random(size - message.length - 3), value => value || 1)
  const block = Uint8Array.from([0, 2, ...padding, 0, ...message])
  const modulus = BigInt('0x' + QIMEI_RSA_MODULUS)
  const base = BigInt('0x' + bytes.toHex(block))
  let result = base
  for (let i = 0; i < 16; i++) result = result * result % modulus
  result = result * base % modulus
  return bytes.fromHex(result.toString(16).padStart(size * 2, '0'))
}

// ---- 统一网关 ----
//
// QQ 音乐几乎所有接口都走同一个地址，用 module + method 区分，一次请求可以带很多个。
// 一律签名：少数接口没有签名用不了，别的带上也照常能用。

const GATEWAY = 'https://u.y.qq.com/cgi-bin/musics.fcg'
const WEB_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const APP_AGENT = 'QQMusic ' + APP_VERSION + '(android 10)'

const LOGIN_CODES = [1000, 104400, 104401]
const RISK_CODE = 2001
const NO_QIMEI_CODE = 104403

// ask 发一次请求。requests 是 { 名字: [module, method, param] }，名字只能用英文。返回 { 名字: { code, data } }。
// options：as 是身份（desktop、web、app），login 为真时带上账号，bucket 是限速桶，comm 是要另外加的公共参数，
// lane 是被风控时一起冷却的那一类，不写就按限速桶。
function ask(requests, options) {
  const { as = 'desktop', login = false, bucket = 'default', comm, lane: kind = bucket } = options || {}
  const lane = kind + (login ? ':login' : '') // 带账号的被拦时，匿名的照常问
  checkCooling(lane)
  if (login && !signedIn) throw fail('auth_required', t('not_signed_in', '还没有登录 QQ 音乐'))
  let answer = send(requests, as, login, bucket, comm)
  if (bucket !== 'write' && as === 'app' && codesOf(answer, requests).includes(NO_QIMEI_CODE)) {
    qimei(true)
    answer = send(requests, as, login, bucket, comm)
  }
  if (codesOf(answer, requests).includes(RISK_CODE)) throw coolDown(lane)
  if (answer.code) need(answer, login)
  const results = {}
  for (const name of Object.keys(requests)) results[name] = answer[name] || { code: -1, data: null }
  return results
}

// askOne 只问一个接口，返回它的 data，出错时抛错。
function askOne(module, method, param, options) {
  return need(ask({ req: [module, method, param] }, options).req, options && options.login)
}

// need 检查一个接口的返回码，正常时返回 data。
function need(answer, login) {
  const code = int(answer && answer.code)
  if (!code && answer) return answer.data || {}
  if (LOGIN_CODES.includes(code)) {
    throw login ? fail('auth_expired', t('login_expired', 'QQ 音乐的登录过期了')) : fail('auth_required', t('login_needed', '这项内容要登录 QQ 音乐才能看'))
  }
  throw fail('unavailable', t('bad_code', 'QQ 音乐没有正常回答（代码 {code}）', { code }))
}

function codesOf(answer, requests) {
  return [answer.code].concat(Object.keys(requests).map(name => answer[name] && answer[name].code))
}

function send(requests, as, login, bucket, extra) {
  const payload = { comm: Object.assign(common(as, login), extra) }
  for (const name of Object.keys(requests)) {
    const [module, method, param] = requests[name]
    payload[name] = { module, method, param }
  }
  const body = JSON.stringify(payload).replace(/"\\u0001(\d{16,20})"/g, '$1') // 见 exact
  const headers = {
    'Content-Type': 'application/json', 'User-Agent': as === 'app' ? APP_AGENT : WEB_AGENT, Referer: 'https://y.qq.com/',
  }
  if (login) headers.Cookie = loginCookie()
  const left = remaining()
  if (left < 300) throw fail('unavailable', t('too_slow', 'QQ 音乐回应太慢，时间用完了'))
  const response = http.fetch(GATEWAY + '?sign=' + sign(body), {
    method: 'POST', headers, body, bucket, timeoutMs: Math.min(left, 10 * SECOND), redirect: 'manual', // 请求里有登录信息，不能跟着跳到别的网站
  })
  const answer = response.status === 200 ? parseJSON(response.body) : undefined
  if (!answer || typeof answer !== 'object') throw fail('unavailable', t('bad_answer', 'QQ 音乐返回了看不懂的内容（状态码 {status}）', { status: response.status }))
  return answer
}

// ---- 三种身份 ----

function common(as, login) {
  const own = device()
  if (as === 'app') {
    const { uid, sid } = login ? session() : {}
    return Object.assign({
      ct: '11', cv: APP_VERSION, v: APP_VERSION, chid: '10003505', tmeAppID: 'qqmusic', QIMEI36: qimei(),
      OpenUDID: own.guid, udid: own.guid, OpenUDID2: own.udid2, aid: own.aid, os_ver: own.rel, phonetype: own.model,
      traceid: '11_' + Math.floor(Date.now() / SECOND),
    }, uid ? { uid, sid } : {}, login ? { qq: account().uin, authst: account().key, tmeLoginType: account().type } : {})
  }
  const uin = login ? account().uin : '0'
  const token = hash33(login ? account().key : '', 5381)
  if (as === 'web') {
    return {
      ct: '24', cv: '4747474', platform: 'yqq.json', chid: '0', uin, g_tk: token, g_tk_new_20200303: token,
      format: 'json', inCharset: 'utf-8', outCharset: 'utf-8', notice: 0, needNewCode: 1,
    }
  }
  return { ct: '19', cv: '2201', chid: '0', uin, g_tk: token, guid: own.guid }
}

function account() {
  if (!signedIn) throw fail('auth_required', t('not_signed_in', '还没有登录 QQ 音乐'))
  return { uin: text(signedIn.musicid), key: text(signedIn.musickey), type: text(signedIn.loginType) || '2', euin: text(signedIn.euin) }
}

function loginCookie() {
  const { uin, key, type } = account()
  return 'uin=' + uin + '; qm_keyst=' + key + '; qqmusic_key=' + key + '; tmeLoginType=' + type
}

// session 是 App 身份登录后的会话，猜你喜欢要用。跟着账号走，换了账号就重新要。
function sessionKey() { return 'session:' + text(call.account && call.account.id) + ':' + crypto.md5(account().key).slice(0, 8) }
let sessionNow = null
function session() {
  if (sessionNow) return sessionNow
  sessionNow = store.get(sessionKey())
  if (sessionNow) return sessionNow
  sessionNow = {} // 申请会话的请求自己不带会话
  const got = askOne('music.getSession.session', 'GetSession', { uid: '', vkey: 0, caller: 2 }, { as: 'app', login: true }).session || {}
  sessionNow = { uid: text(got.uid), sid: text(got.sid) }
  if (sessionNow.uid) store.set(sessionKey(), sessionNow, 12 * HOUR / SECOND)
  return sessionNow
}
function dropSession() {
  store.delete(sessionKey())
  sessionNow = null
}

// ---- 被风控时的冷却 ----

const COOL_BASE = 4 * MINUTE, COOL_MAX = 30 * MINUTE

function checkCooling(lane) {
  const state = store.get('cool:' + lane)
  if (state && state.until > Date.now()) throw limited(state.until)
}

function coolDown(lane) {
  const last = store.get('cool:' + lane)
  const level = last && Date.now() - last.until < HOUR ? last.level + 1 : 0
  const until = Date.now() + Math.min(COOL_BASE * 2 ** level, COOL_MAX)
  store.set('cool:' + lane, { until, level }, 2 * HOUR / SECOND)
  return limited(until)
}

// limited 只影响这一类请求，所以带 notAsked：搜索被拦时照常能播放。
function limited(until) {
  return fail('rate_limited', t('limited', 'QQ 音乐暂时不回应这类请求，稍后会自动恢复'), { notAsked: true, retryAfterMs: Math.max(until - Date.now(), SECOND) })
}

// ---- 把 QQ 音乐的数据换成 FYMS 的实体 ----

const COVER = 'https://y.gtimg.cn/music/photo_new/'
const ALBUM_SIZES = [150, 300, 500, 800], ARTIST_SIZES = [150, 300, 500, 800]

// coverOf 用专辑或歌手的 mid 拼图片地址。kind 是 T002（专辑）或 T001（歌手）。
function coverOf(kind, mid) {
  if (!mid) return undefined
  const template = COVER + kind + 'R{size}x{size}M000' + mid + '.jpg'
  return { url: template.replace(/\{size\}/g, '500'), template, sizes: kind === 'T002' ? ALBUM_SIZES : ARTIST_SIZES }
}
function albumCover(mid) { return coverOf('T002', text(mid)) }
function artistCover(mid) { return coverOf('T001', text(mid)) }

// picture 是上游直接给的图片地址，歌单封面都是这种。
function picture(...addresses) {
  const url = https(addresses.find(address => /^https?:\/\//i.test(text(address))))
  return url ? { url } : undefined
}

function dateOf(value) {
  const found = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(text(value))
  if (!found || found[1] === '0000') return undefined
  return [found[1], found[2], found[3]].filter(part => part && part !== '00').join('-')
}

function credit(singer) { return compact({ id: text(singer.mid || singer.singer_mid || singer.singerMid), name: plain(singer.name || singer.title || singer.singer_name) }) }
function credits(singers) { return list(singers).map(credit).filter(item => item.name) }

const LANGUAGES = { 0: 'zh', 1: 'yue', 2: 'nan', 3: 'ja', 4: 'ko', 5: 'en' }
// languageCode 把专辑上写的「国语」这种换成代码，认不出的原样返回。
const LANGUAGE_NAMES = [[/国语|普通话|中文/, 'zh'], [/粤语/, 'yue'], [/闽南|台语/, 'nan'], [/日语/, 'ja'], [/韩语/, 'ko'], [/英语/, 'en']]
function languageCode(name) {
  const found = LANGUAGE_NAMES.find(([pattern]) => pattern.test(text(name)))
  return found ? found[1] : plain(name)
}

const VERSION_WORDS = /live|remix|mix|伴奏|版|ver|acoustic|instrumental|edit|cover|demo|现场|纯音乐|inst/i

// splitTitle 把「稻香 (吉他版)」拆成歌名和版本。name 是上游单独给的歌名，和标题对得上时以它为准。
function splitTitle(title, name) {
  if (name && title !== name && title.startsWith(name)) {
    const rest = title.slice(name.length).trim()
    const inner = /^[(（[【](.+)[)）\]】]$/.exec(rest)
    if (inner) return { title: name, version: inner[1] }
  }
  const tail = /^(.+?)\s*[(（]([^()（）]+)[)）]$/.exec(title)
  if (tail && VERSION_WORDS.test(tail[2])) return { title: tail[1], version: tail[2] }
  return { title: title || name }
}

function track(song, extra) {
  const mid = text(song && song.mid)
  if (!mid) return null
  const album = song.album || {}
  const file = song.file || {}
  const { title, version } = splitTitle(plain(song.title || song.name), plain(song.name))
  const artists = credits(song.singer)
  return compact(Object.assign({
    ref: { type: 'track', id: mid }, title, version, subtitle: plain(song.subtitle), artists,
    album: text(album.mid) || text(album.name) ? compact({ id: text(album.mid), title: plain(album.title || album.name), cover: albumCover(album.mid) }) : undefined,
    cover: albumCover(album.mid) || artistCover(artists[0] && artists[0].id),
    durationMs: int(song.interval) * SECOND || undefined,
    trackNo: int(song.index_album) || undefined, discNo: int(song.index_album) ? int(song.index_cd) + 1 : undefined,
    releaseDate: dateOf(song.time_public || album.time_public),
    language: LANGUAGES[song.language], tiers: tiersOf(file), access: accessOf(song), hint: hintOf(song), mv: text(song.mv && song.mv.vid),
  }, extra))
}
function tracks(songs, extra) { return list(songs).map(song => track(song.songInfo || song.track || song, extra)).filter(Boolean) }

// tiersOf 只写我们能取到的档位。母带、全景声会员账号也取不到，不写。
function tiersOf(file) {
  const more = list(file.size_new)
  const found = []
  if (file.size_48aac || file.size_96aac) found.push('low')
  if (file.size_128mp3 || file.size_192ogg) found.push('standard')
  if (file.size_320mp3 || more[3] || more[5]) found.push('high')
  if (file.size_flac) found.push('lossless')
  return found
}

// accessOf 说明听完整版要什么。能按月会员听的算 vip，只能单独买的算 paid。
// 从海外匿名问时，会员歌的付费标记会被抹成 0，和免费歌一样；只能从 action.switch 看出这次不让播（第 2 位是 0）。
// 这时不知道到底要不要会员，不写，免得把会员歌标成免费。
const CAN_PLAY = 2
function accessOf(song) {
  const pay = song.pay
  if (!pay) return undefined
  if (!int(pay.pay_play)) return song.action && !(int(song.action.switch) & CAN_PLAY) ? undefined : 'free'
  return int(pay.pay_month) ? 'vip' : 'paid'
}

// ---- hint ----
//
// 把取播放地址要的东西带在歌曲上，播放时就只要一个请求。键用一个字母，控制长度：
// i 数字编号，t 歌曲类型，m 媒体文件编号，s 各档大小（次序见 HINT_SIZES），v 试听片段的编号，
// b 试听的起止毫秒，d 时长，g 响度和峰值，a 听完整版要什么（不知道时没有）。

const HINT_SIZES = [
  file => file.size_flac, file => list(file.size_new)[5], file => file.size_320mp3, file => list(file.size_new)[3],
  file => file.size_192ogg, file => file.size_128mp3, file => file.size_96aac, file => file.size_48aac,
]

function hintOf(song) {
  const file = song.file || {}, volume = song.volume || {}
  if (!song.id) return undefined
  return JSON.stringify(compact({
    i: int(song.id), t: int(song.type) || undefined, m: text(file.media_mid),
    s: HINT_SIZES.map(size => int(size(file))), a: accessOf(song),
    v: text(list(song.vs)[0]), b: int(file.e_30s) > int(file.b_30s) ? [int(file.b_30s), int(file.e_30s)] : undefined, // 不是 try_begin、try_end，那是别的片段
   
    d: int(song.interval) * SECOND || undefined, g: int(volume.peak * 1000) ? [volume.gain, volume.peak] : undefined,
  }))
}

function readHint(hint) {
  const value = parseJSON(hint)
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

// ---- 专辑、歌手、歌单、榜单 ----

const ALBUM_KINDS = [[/录音室/, 'album'], [/现场|演唱会|live/i, 'live'], [/^ep|迷你/i, 'ep'], [/单曲|single/i, 'single'], [/精选|合辑|合集/, 'compilation'], [/原声|影视|ost/i, 'soundtrack']]
function albumKind(name) {
  const found = ALBUM_KINDS.find(([pattern]) => pattern.test(text(name)))
  return found && found[1]
}

function album(fields) {
  if (!text(fields.mid)) return null
  return compact({
    ref: { type: 'album', id: text(fields.mid) }, title: plain(fields.title), subtitle: plain(fields.subtitle), cover: albumCover(fields.mid),
    artists: list(fields.artists), releaseDate: dateOf(fields.date), kind: fields.kind, trackCount: int(fields.count) || undefined,
    label: plain(fields.label), description: plain(fields.description), language: fields.language, genres: list(fields.genres),
  })
}

function artist(fields) {
  if (!text(fields.mid)) return null
  return compact({
    ref: { type: 'artist', id: text(fields.mid) }, title: plain(fields.name), cover: artistCover(fields.mid),
    aliases: list(fields.aliases).map(plain).filter(Boolean), description: plain(fields.description), region: plain(fields.region),
    trackCount: int(fields.tracks) || undefined, albumCount: int(fields.albums) || undefined,
  })
}

function playlist(fields) {
  const id = text(fields.id)
  if (!/^[1-9]\d*$/.test(id)) return null
  return compact({
    ref: { type: 'playlist', id }, title: plain(fields.title), cover: picture(...list(fields.covers)), owner: plain(fields.owner),
    description: plain(fields.description), tags: list(fields.tags).map(plain).filter(Boolean),
    trackCount: int(fields.count) || undefined, playCount: int(fields.plays) || undefined,
    updatedAt: int(fields.updated) * SECOND || undefined, editable: fields.editable, hint: fields.hint,
  })
}

// squarePlaylist 是歌单广场和分类里的歌单，两处格式相同。
function squarePlaylist(basic) {
  const cover = basic.cover || {}
  return playlist({
    id: basic.tid, title: basic.title, covers: [cover.big_url, cover.default_url, cover.medium_url], owner: basic.creator && basic.creator.nick,
    description: basic.desc, count: basic.song_cnt, plays: basic.play_cnt, updated: basic.modify_time,
  })
}

const NOT_SONGS = [201] // MV 榜，里面没有歌曲
function chart(top) {
  const id = int(top.topId)
  if (!id || NOT_SONGS.includes(id)) return null
  return compact({
    ref: { type: 'chart', id: String(id) }, title: plain(top.title), subtitle: plain(top.updateTips) || undefined,
    cover: picture(top.frontPicUrl, top.headPicUrl, top.mbFrontPicUrl), description: plain(top.intro),
    updatedAt: beijing(top.updateTime), trackCount: int(top.totalNum) || undefined,
    preview: list(top.song).slice(0, 3).map(song => ({ title: plain(song.title), artist: plain(song.singerName) })),
  })
}

// beijing 把「2026-12-24」「2026-12-24 15:00」这种北京时间换成 Unix 毫秒。
function beijing(value) {
  const found = /^(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(text(value))
  if (!found || found[1] === '0000') return undefined
  const [, y, m, d, hh = 0, mm = 0, ss = 0] = found
  return Date.UTC(+y, m - 1, +d, +hh, +mm, +ss) - 8 * HOUR
}

// ---- 搜索 ----

const SEARCH_TYPES = { track: 0, artist: 1, album: 2, playlist: 3, mv: 4, lyric: 7 }
const SEARCH_FIELDS = { track: 'item_song', artist: 'singer', album: 'item_album', playlist: 'item_songlist', mv: 'item_mv', lyric: 'item_song' }
const SEARCH_MAX = 50 // 上游 60 条正常，100 条返回空

// searchRequest 用手机版的搜索接口。桌面身份不需要设备标识，字段也够用。
// grp 写 1 时，每首歌会带上折叠起来的其他版本，结果大好几倍，我们又不显示，所以写 0。
function searchRequest(keyword, type, page, size) {
  return ['music.search.SearchCgiService', 'DoSearchForQQMusicMobile', {
    searchid: searchID(), query: keyword, search_type: SEARCH_TYPES[type], num_per_page: size, page_num: page,
    highlight: 0, grp: 0, selectors: {}, vec_selectors: [],
  }]
}

// searchID 是一个很大的随机编号，超过了 Number 能精确表示的范围，用 BigInt 算。
function searchID() {
  const high = BigInt(1 + Math.floor(Math.random() * 20)) * 18014398509481984n
  const middle = BigInt(Math.floor(Math.random() * 4194304)) * 4294967296n
  return String(high + middle + BigInt(Date.now() % DAY))
}

// askSearch 问一次搜索。上游按 IP 限制匿名搜歌的次数，慢慢搜几次就会被拦几分钟，签名、换设备都没有用；
// 搜歌手、专辑、歌单不受影响，所以分开冷却。登录过就用账号搜，没登录才匿名搜；被拦了换下一种，最后试手机 App 身份。
const SONGS_LIMITED = t('search_limited', '歌曲搜索暂时受限，约几分钟后恢复')
const SONG_TYPES = [SEARCH_TYPES.track, SEARCH_TYPES.lyric]
function askSearch(requests) {
  const songs = Object.values(requests).some(([, , param]) => SONG_TYPES.includes(param.search_type))
  if (!songs) return ask(requests, { bucket: 'search', lane: 'search_other' })
  const ways = [...(signedIn ? [{ bucket: 'search', login: true }] : []), { bucket: 'search' }, { bucket: 'search_app', as: 'app' }]
  const refusals = []
  for (const way of ways) {
    if (refusals.length && remaining() < 1.5 * SECOND) break
    try {
      const answers = ask(requests, way)
      const expired = way.login && Object.values(answers).find(answer => LOGIN_CODES.includes(int(answer.code)))
      if (expired) need(expired, true) // 让 FYMS 续期后重试
      // App 身份没被承认时返回码是 0，但什么都没有，不能当成搜不到。
      if (way.as !== 'app' || Object.values(answers).some(answer => !answer.code && searchCount(answer.data) > 0)) {
        if (way.login) usedAccount = true
        return answers
      }
      refusals.push(coolDown('search_app'))
    } catch (e) {
      const refused = e.code === 'rate_limited' && e.notAsked
      if (!refused && (!refusals.length || e.code === 'auth_expired')) throw e
      if (refused) refusals.push(e)
    }
  }
  // 哪种方式最先恢复，就等到那时候。
  throw fail('rate_limited', SONGS_LIMITED, { notAsked: true, retryAfterMs: Math.min(...refusals.map(e => e.retryAfterMs)) })
}
function searchCount(data) { return int(data && data.meta && data.meta.sum) }

function searchItems(data, type, keyword) {
  let rows = list(data.body && data.body[SEARCH_FIELDS[type]])
  if (SEARCH_FIELDS[type] === 'item_song') rows = rows.map(row => Object.assign({}, row, { type: 0 })) // 这里的 type 不是歌曲类型
  switch (type) {
    case 'track': return tracks(rows)
    case 'lyric': return rows.map(row => track(row, { matched: matchedLine(row, keyword) })).filter(Boolean)
    case 'artist': return rows.map(row => artist({ mid: row.singerMID, name: row.singerName, tracks: row.songNum, albums: row.albumNum })).filter(Boolean)
    case 'album': return rows.map(row => album({
      mid: row.albummid, title: row.name, date: row.publish_date, count: row.song_num,
      artists: list(row.singer_list).length ? credits(row.singer_list) : [{ name: plain(row.singer) }],
    })).filter(Boolean)
    case 'mv': return rows.map(row => mv({
      vid: row.vid, title: row.mvname, artists: mvSingers(row.singername, row.singermid), cover: row.pic, seconds: row.duration, date: dateOf(row.publish_date), plays: row.play_count, message: row.msg,
    })).filter(Boolean)
    default: return rows.map(row => playlist({
      id: row.dissid, title: row.dissname, covers: [row.logo], owner: row.nickname, description: row.subhead,
      count: row.songnum, plays: row.listennum_long || row.listennum,
    })).filter(Boolean)
  }
}

// matchedLine 从上游给的歌词片段里挑出命中的那一句。
function matchedLine(row, keyword) {
  const lines = plain(row.lyric).split(/\\n|\n/).map(line => line.trim()).filter(Boolean)
  const wanted = keyword.replace(/\s+/g, '').toLowerCase()
  return lines.find(line => line.replace(/\s+/g, '').toLowerCase().includes(wanted)) || lines[0]
}

function search(q) {
  const keyword = text(q.query)
  const type = text(q.type)
  if (!(type in SEARCH_TYPES)) throw fail('unsupported', t('no_search', '不支持搜索这种内容'))
  if (!keyword) return { items: [] }
  const [page, size] = /^\d+:\d+$/.test(q.cursor) ? q.cursor.split(':').map(Number) : [1, clamp(q.limit, 1, SEARCH_MAX)]
  const data = need(askSearch({ req: searchRequest(keyword, type, page, size) }).req)
  const meta = data.meta || {}
  const more = int(meta.nextpage) > page
  if (more && !list(data.body && data.body[SEARCH_FIELDS[type]]).length) throw incomplete()
  return { items: searchItems(data, type, keyword), next: more ? page + 1 + ':' + size : undefined, total: int(meta.sum) }
}

const ALL_TYPES = { tracks: 'track', albums: 'album', artists: 'artist', playlists: 'playlist' }
function searchAll(q) {
  const keyword = text(q.query)
  if (!keyword) return {}
  const size = clamp(q.limit, 1, 20)
  const requests = {}
  for (const name of Object.keys(ALL_TYPES)) requests[name] = searchRequest(keyword, ALL_TYPES[name], 1, size)
  let answers
  try {
    answers = askSearch(requests)
  } catch (e) {
    if (e.code !== 'rate_limited' || !e.notAsked) throw e
    // 只是歌曲搜不了，别的照给。
    delete requests.tracks
    answers = askSearch(requests)
    warning = SONGS_LIMITED
  }
  const result = {}
  let failure = null
  for (const name of Object.keys(requests)) {
    // 四种里有一种出错不影响别的。
    try { result[name] = searchItems(need(answers[name]), ALL_TYPES[name], keyword) } catch (e) { failure = e }
  }
  if (!Object.keys(result).length) throw failure
  result.best = bestOf(result, keyword)
  return compact(result)
}

// bestOf：名字完全一致的歌手最先，其次是第一首歌。
function bestOf(result, keyword) {
  const wanted = keyword.toLowerCase()
  return list(result.artists).find(item => item.title.toLowerCase() === wanted) || list(result.tracks)[0]
}

function suggest(q) {
  const keyword = text(q.query)
  if (!keyword) return { items: [] }
  const data = askOne('music.smartboxCgi.SmartBoxCgi', 'GetSmartBoxResult', { search_id: searchID(), query: keyword, num_per_page: 0, page_idx: 0 })
  return { items: [...new Set(list(data.items).map(item => plain(item.hint)).filter(Boolean))].slice(0, 20) }
}

// 多数是「正在热搜」，每行都写等于没写；长的是广告词，会把歌名挤掉。只留「新歌」「新专辑」这种。
function hotNote(value) {
  const note = plain(value)
  return note.length <= 4 && note !== '正在热搜' ? note : ''
}

function hot() {
  const data = askOne('music.musicsearch.HotkeyService', 'GetHotkeyForQQMusicMobile', { search_id: searchID() })
  return {
    items: list(data.vec_hotkey).map(item => compact({ text: plain(item.query || item.title), note: hotNote(item.description) }))
      .filter(item => item.text).map(item => item.note === item.text ? { text: item.text } : item),
  }
}

// match 按歌名和歌手找歌，一次最多 10 首合成一个请求。像不像由 FYMS 判断，这里只给候选。
function match(q) {
  const wanted = list(q.items).slice(0, 10)
  const requests = {}
  wanted.forEach((item, i) => {
    const keyword = [plain(item.title), plain(list(item.artists)[0])].filter(Boolean).join(' ')
    if (keyword) requests['m' + i] = searchRequest(keyword, 'track', 1, 5)
  })
  const answers = Object.keys(requests).length ? askSearch(requests) : {}
  return { results: wanted.map((_, i) => ({ items: answers['m' + i] ? searchItems(need(answers['m' + i]), 'track', '').slice(0, 5) : [] })) }
}

// ---- 详情 ----

const TRACK_INFO = ['music.trackInfo.UniformRuleCtrl', 'CgiGetTrackInfo']
function trackInfoRequest(key, values) {
  return [...TRACK_INFO, { [key]: values, types: values.map(() => 0), modify_stamp: values.map(() => 0), ctx: 0, client: 1 }]
}

// rawTracks 按编号批量查歌曲原始数据。查不到的不在结果里。
function rawTracks(mids) { return rowsOf(askOne(...trackInfoRequest('mids', mids)), 'tracks').filter(song => song && song.mid) }

// knownTrack 返回这首歌的 hint 内容，没有或缺字段时查一次。
function knownTrack(ref, hint, fields) {
  const given = readHint(hint)
  if (fields.every(field => given[field] !== undefined)) return given
  const song = rawTracks([ref.id])[0]
  if (!song) throw fail('not_found', t('song_gone', '这首歌已经下架'))
  return Object.assign(readHint(hintOf(song)), { fresh: hintOf(song) })
}

const GETTERS = { track: getTrack, album: getAlbum, artist: getArtist, playlist: getPlaylist, chart: getChart, radio: getRadio, mv: getMv }
function get(q) {
  const getter = GETTERS[q.ref && q.ref.type]
  if (!getter) throw fail('unsupported', t('unsupported', '不支持这种内容'))
  return getter(q.ref, q.hint)
}

// 登录过就用账号查：从海外匿名问时，上游会把 MV 的编号和付费标记抹掉。
function getTrack(ref) {
  const answer = ask({ req: ['music.pf_song_detail_svr', 'get_song_detail_yqq', { song_mid: ref.id }] }, mineIfAny()).req
  if (int(answer.code) === 404) throw fail('not_found', t('song_gone', '这首歌已经下架'))
  const data = need(answer), song = data.track_info
  const found = track(song)
  if (!found) throw song && song.mid === '' ? fail('not_found', t('song_gone', '这首歌已经下架')) : incomplete()
  const info = data.info || {}
  const words = name => list(info[name] && info[name].content).map(item => plain(item.value)).filter(Boolean)
  return Object.assign(found, compact({ genres: words('genre') }))
}

function getTracks(q) {
  const ids = list(q.items).map(item => text(item.id)).filter(Boolean).slice(0, 50)
  if (!ids.length) return { items: [] }
  const items = tracks(rawTracks(ids))
  const found = new Set(items.map(item => item.ref.id))
  return { items, missing: ids.filter(id => !found.has(id)) }
}

function getAlbum(ref) {
  const answers = ask({ detail: ['music.musichallAlbum.AlbumInfoServer', 'GetAlbumDetail', { albumMId: ref.id }], songs: albumSongsRequest(ref.id, 0, 1) })
  if (answers.detail.code) throw albumFailure(answers.detail)
  const detail = answers.detail.data || {}, basic = detail.basicInfo || {}
  if (!text(basic.albumMid)) throw incomplete()
  const songs = answers.songs.data || {}
  return album({
    mid: basic.albumMid, title: basic.albumName, subtitle: basic.tranName, date: basic.publishDate, kind: albumKind(basic.albumType),
    artists: credits(detail.singer && detail.singer.singerList), count: songs.totalNum, label: detail.company && detail.company.name,
    description: basic.desc, language: languageCode(basic.language), genres: [plain(basic.genreNew || basic.genre)].filter(Boolean),
  })
}

function albumSongsRequest(mid, begin, count) {
  return ['music.musichallAlbum.AlbumSongList', 'GetAlbumSongList', { albumMid: mid, begin, num: count, order: 2 }]
}

// albumFailure：专辑不存在时上游返回 104400，和登录失效是同一个代码。拿一张一定有的专辑再问一次，
// 那张查得到，就是这张真的没有；也查不到，就是上游出了问题。
const KNOWN_ALBUM = '002Neh8l0uciQZ'
function albumFailure(answer) {
  if (!LOGIN_CODES.includes(int(answer.code))) {
    try { need(answer) } catch (e) { return e }
  }
  const known = ask({ req: albumSongsRequest(KNOWN_ALBUM, 0, 1) }).req
  if (!known.code && int(known.data && known.data.totalNum)) return fail('not_found', t('album_gone', '这张专辑已经下架'))
  return fail('unavailable', t('album_unavailable', 'QQ 音乐现在查不了专辑，稍后再试'))
}

function getArtist(ref) {
  const answers = ask({
    detail: ['music.musichallSinger.SingerInfoInter', 'GetSingerDetail', { singer_mids: [ref.id], group_singer: 1, wiki_singer: 0, ex_singer: 1, pic: 1, photos: 0 }],
    songs: ['musichall.song_list_server', 'GetSingerSongList', { singerMid: ref.id, order: 1, begin: 0, num: 1 }],
    albums: ['music.musichallAlbum.AlbumListServer', 'GetAlbumList', { singerMid: ref.id, order: 0, begin: 0, num: 1 }],
  })
  const found = rowsOf(need(answers.detail), 'singer_list')[0]
  if (!found) throw fail('not_found', t('no_artist', '找不到这位歌手'))
  if (!text(found.basic_info && found.basic_info.singer_mid)) throw incomplete()
  const more = found.ex_info || {}
  return artist({
    mid: found.basic_info.singer_mid, name: found.basic_info.name, aliases: [more.foreign_name], description: more.desc,
    tracks: answers.songs.data && answers.songs.data.totalNum, albums: answers.albums.data && answers.albums.data.total,
  })
}

// readPlaylist 读歌单，begin 和 count 是要哪些歌。dirid 只有读「我喜欢」时才用。
const PLAYLIST_MISSING = -100006
function playlistRequest(id, begin, count, more) {
  return ['music.srfDissInfo.DissInfo', 'CgiGetDiss', Object.assign({
    disstid: int(id), dirid: 0, tag: 1, song_begin: begin, song_num: count, userinfo: 1, orderlist: 1, onlysonglist: 0,
  }, more)]
}
function readPlaylist(data) {
  if (int(data.code) === PLAYLIST_MISSING) throw fail('not_found', t('playlist_gone', '这张歌单已经删除'))
  if (int(data.code)) throw fail('unavailable', t('playlist_unreadable', '读不到这张歌单（代码 {code}）', { code: int(data.code) }))
  return data
}

function getPlaylist(ref) {
  const info = readPlaylist(askOne(...playlistRequest(ref.id, 0, 1))).dirinfo || {} // 删掉的有自己的代码，见 readPlaylist。 写 0 首反而会返回全部
  const found = playlist({
    id: ref.id, title: info.title, covers: [info.picurl, info.picurl2], owner: info.host_nick || info.creator && info.creator.nick,
    description: info.desc, tags: list(info.tag).map(tag => tag.name), count: info.songnum, plays: info.listennum, updated: info.mtime,
  })
  if (!found || !found.title) throw incomplete()
  return found
}

function getChart(ref) {
  const answer = ask({ req: chartRequest(ref.id, 0, 3, '') }).req
  if (int(answer.code) === 10000) throw fail('not_found', t('no_chart', '没有这个榜单'))
  const found = chart(need(answer).data || {})
  if (!found) throw NOT_SONGS.includes(int(ref.id)) ? fail('not_found', t('no_chart', '没有这个榜单')) : incomplete()
  return found
}
function chartRequest(id, offset, count, period) {
  return ['musicToplist.ToplistInfoServer', 'GetDetail', { topId: int(id), offset, num: count, period }]
}

function getRadio(ref) {
  const found = radioGroups().flatMap(group => group.items).find(item => item.ref.id === ref.id)
  if (!found) throw fail('not_found', t('no_radio', '没有这个电台'))
  return found
}

// ---- 子项：专辑里的歌、歌手的专辑这些 ----

const RELATIONS = {
  'album.tracks': albumTracks, 'artist.tracks': artistTracks, 'artist.albums': artistAlbums, 'artist.similar': similarArtists,
  'playlist.tracks': playlistTracks, 'chart.tracks': chartTracks, 'radio.tracks': radioTracks,
  'artist.mvs': artistMvs, 'track.similar': similarTracks, 'track.versions': trackVersions, 'track.playlists': trackPlaylists,
}
function children(q) {
  const ref = q.ref || {}
  const read = RELATIONS[ref.type + '.' + q.relation]
  if (!read) throw fail('unsupported', t('unsupported', '不支持这种内容'))
  return read(ref, q)
}

// paged 按偏移翻页。step 是这次实际读了多少条上游数据，与换出来的条数可能不同。
function paged(items, begin, step, total) {
  if (!step && begin < total) throw incomplete()
  const at = begin + step
  return { items, next: step > 0 && at < total ? String(at) : undefined, total }
}

// 一页最多多少首歌。上游一首的资料有 2 KB 多，解析时占的内存是它的几十倍；8 个调用同时进行、每页 100 首时，
// 实测会碰到插件 128 MB 的内存上限，60 首时最高约 70 MB。
const SONG_PAGE = 60

function albumTracks(ref, q) {
  const begin = int(q.cursor), size = clamp(q.limit, 1, SONG_PAGE)
  const answer = ask({ req: albumSongsRequest(ref.id, begin, size) }).req
  if (answer.code) throw albumFailure(answer)
  const total = countOf(answer.data, 'totalNum'), rows = rowsOf(answer.data, 'songList', total)
  return paged(tracks(rows), begin, rows.length, total)
}

// 歌手的作品按他做什么分开：演唱的谁都能查，作词、作曲这些只有手机 App 身份能问。
const ARTIST_ROLES = [['', t('role_sing', '演唱')], ['song_composing', t('role_compose', '作曲')], ['song_lyric', t('role_lyric', '作词')], ['arranger', t('role_arrange', '编曲')], ['producer', t('role_produce', '制作')]]
function artistTracks(ref, q) {
  const role = text(q.filters && q.filters.role)
  const filters = q.cursor ? undefined : [{ key: 'role', label: t('role', '参与'), value: role, options: ARTIST_ROLES.map(([value, label]) => ({ value, label })) }]
  if (role) return Object.assign(artistWorks(ref, role, q), { filters })
  const begin = int(q.cursor), size = clamp(q.limit, 1, SONG_PAGE)
  const data = askOne('musichall.song_list_server', 'GetSingerSongList', { singerMid: ref.id, order: 1, begin, num: size })
  const total = countOf(data, 'totalNum'), rows = rowsOf(data, 'songList', total)
  return Object.assign(paged(tracks(rows), begin, rows.length, total), { filters })
}

function artistWorks(ref, role, q) {
  if (!ARTIST_ROLES.some(([value]) => value === role)) throw fail('unsupported', t('no_filter', '不支持这种筛选'))
  const page = int(q.cursor), size = clamp(q.limit, 1, 50)
  const data = askOne('music.UnifiedHomepage.UnifiedHomepageSrv', 'GetHomepageTabDetail',
    { SingerMid: ref.id, IsQueryTabDetail: 1, TabID: role, PageNum: page, PageSize: size, Order: 0 }, { as: 'app' })
  const tab = Object.values(data).find(value => value && Array.isArray(value.List)) || {}
  const rows = list(tab.List)
  if (!rows.length && (data.HasMore || tab.HasMore)) throw incomplete()
  return { items: tracks(rows), next: rows.length && (data.HasMore || tab.HasMore) ? String(page + 1) : undefined }
}

function artistAlbums(ref, q) {
  const begin = int(q.cursor), size = clamp(q.limit, 1, 100)
  const data = askOne('music.musichallAlbum.AlbumListServer', 'GetAlbumList', { singerMid: ref.id, order: 0, begin, num: size })
  const total = countOf(data, 'total'), rows = rowsOf(data, 'albumList', total)
  const items = rows.map(row => album({
    mid: row.albumMid, title: row.albumName, subtitle: row.albumTranName, date: row.publishDate, kind: albumKind(row.albumType), count: row.totalNum,
    artists: plain(row.singerName) ? [{ name: plain(row.singerName) }] : [],
  })).filter(Boolean)
  return paged(items, begin, rows.length, total)
}

function similarArtists(ref, q) {
  const data = askOne('music.SimilarSingerSvr', 'GetSimilarSingerList', { singerMid: ref.id, num: clamp(q.limit, 1, 50) })
  return { items: list(data.singerlist).map(row => artist({ mid: row.singerMid, name: row.singerName })).filter(Boolean) }
}

function playlistTracks(ref, q) {
  const begin = int(q.cursor), size = clamp(q.limit, 1, SONG_PAGE)
  const data = readPlaylist(askOne(...playlistRequest(ref.id, begin, size)))
  return playlistPage(data, begin, size)
}

function playlistPage(data, begin, size) {
  // 有下架的歌时返回的会比要的少，翻页要按要了多少算，不然会重复。
  const total = countOf(data, 'total_song_num')
  const rows = rowsOf(data, 'songlist', total)
  if (!rows.length && begin < total) throw incomplete()
  return paged(tracks(rows), begin, Math.min(size, Math.max(total - begin, 0)), total)
}

function chartTracks(ref, q) {
  const begin = int(q.cursor), size = clamp(q.limit, 1, SONG_PAGE)
  const period = text(q.filters && q.filters.period)
  if (period && !/^[\d_-]{4,12}$/.test(period)) throw fail('unsupported', t('no_period', '没有这一期'))
  const answer = ask({ req: chartRequest(ref.id, begin, size, period) }).req
  if (int(answer.code) === 10000) throw fail('not_found', t('no_chart', '没有这个榜单'))
  const data = need(answer), top = data.data || {}, total = countOf(top, 'totalNum')
  const places = new Map(list(top.song).map(place => [int(place.songId), place]))
  const songs = rowsOf(data, 'songInfoList', total)
  const items = songs.map((song, i) => {
    const place = places.get(int(song.id)) || list(top.song)[i] || {}
    return track(song, { rank: int(place.rank) || begin + i + 1, rankChange: rankChange(place) })
  }).filter(Boolean)
  const step = Math.max(list(top.song).length, songs.length)
  return Object.assign(paged(items, begin, step, total), { filters: q.cursor ? undefined : periodFilter(top, period) })
}

// rankChange：上升是正数，下降是负数，没动是 0。新上榜的和用百分比表示热度的不写。
function rankChange(place) {
  const value = int(place.rankValue)
  return { 1: value, 2: -value, 3: 0 }[place.rankType]
}

// periodFilter 列出能看的往期。周榜上游会给，日榜只给当天，自己往前数 30 天。
function periodFilter(top, chosen) {
  const now = text(top.period)
  const options = []
  const history = top.history || {}
  list(history.year).forEach((year, i) => {
    for (const week of list(list(history.subPeriod)[i])) options.push({ value: year + '_' + String(week).padStart(2, '0'), label: t('week', '{year} 年第 {week} 周', { year, week }) })
  })
  if (!options.length && /^\d{4}-\d{2}-\d{2}$/.test(text(top.updateTime).slice(0, 10)) && /^\d{4}-\d{2}-\d{2}$/.test(now)) {
    const last = chosen ? Date.now() + 8 * HOUR : Date.parse(now + 'T00:00:00Z')
    for (let i = 0; i < 30; i++) {
      const day = new Date(last - i * DAY).toISOString().slice(0, 10)
      options.push({ value: day, label: day })
    }
  }
  if (options.length < 2) return undefined
  const current = chosen || now
  if (!options.some(option => option.value === current)) options.unshift({ value: current, label: current })
  return [{ key: 'period', label: t('period', '期数'), value: current, options: options.slice(0, 160) }]
}

function radioTracks(ref, q) {
  const data = askOne('pf.radiosvr', 'GetRadiosonglist', { id: int(ref.id), firstplay: q.cursor ? 0 : 1, num: clamp(q.limit, 1, 30) })
  return { items: tracks(data.track_list), next: String(int(q.cursor) + 1) }
}

function similarTracks(ref, q) {
  const { i } = knownTrack(ref, q.hint, ['i'])
  const data = askOne('music.recommend.AutoPlayServer', 'GetRadioSimilarSongs', { vecSong: [i], from: 7, amount: clamp(q.limit, 1, 50) })
  return { items: tracks(data.vecSong).filter(item => item.ref.id !== ref.id) }
}

function trackVersions(ref) {
  const data = askOne('music.musichallSong.OtherVersionServer', 'GetOtherVersionSongs', { songmid: ref.id })
  return { items: tracks(data.versionList).filter(item => item.ref.id !== ref.id) }
}

function trackPlaylists(ref, q) {
  const { i } = knownTrack(ref, q.hint, ['i'])
  const seen = text(q.cursor).split(',').map(int).filter(Boolean)
  const data = askOne('music.recommend.TrackRelationServer', 'GetRelatedPlaylist', { songid: i, vecPlaylist: seen })
  const rows = list(data.vecPlaylist)
  const next = seen.concat(rows.map(row => int(row.tid))).slice(-60).join(',')
  if (int(data.hasMore) && (!next || next === q.cursor)) throw incomplete()
  return {
    items: rows.map(row => playlist({ id: row.tid, title: row.title, covers: [row.cover], owner: row.creator, count: row.songNum })).filter(Boolean),
    next: rows.length && int(data.hasMore) ? next : undefined,
  }
}

// ---- 浏览入口 ----

const NODES = {
  home, charts, playlists: playlistSquare, artists: artistList, albums: newAlbums, tracks: newTracks, radios,
  'my.liked': myLiked, 'my.playlists': myPlaylists, 'my.albums': myAlbums, 'my.artists': myArtists, 'my.radio': myRadio,
}
function browse(q) {
  const read = Object.prototype.hasOwnProperty.call(NODES, q.node) && NODES[q.node]
  if (!read) throw fail('unsupported', t('no_entry', '没有这个入口'))
  return read(q)
}
function chosen(q, key, fallback) { return text(q.filters && q.filters[key]) || fallback }
function option(value, label) { return { value: String(value), label } }

const NEW_SONGS = ['newsong.NewSongServer', 'get_new_song_info']
const NEW_ALBUMS = ['newalbum.NewAlbumServer', 'get_new_album_info']
const ALL_CHARTS = ['music.musicToplist.Toplist', 'GetAll', {}]
const SQUARE_FEED = ['music.playlist.PlaylistSquare', 'GetRecommendFeed']

// 首页不放排行榜：上游只能一次给全部榜单，有 100 多 KB，和别的合在一起会贴近内存上限。它有自己的入口。
function home() {
  const answers = ask({
    lists: [...SQUARE_FEED, { From: 0, Size: 12 }], songs: [...NEW_SONGS, { type: 5 }],
    albums: [...NEW_ALBUMS, { area: 1, start: 0, num: 12 }],
  })
  const part = (name, read) => {
    try { return read(need(answers[name])) } catch (e) { return [] } // 少一栏不要紧
  }
  const sections = [
    { title: t('home_playlists', '推荐歌单'), layout: 'cards', items: part('lists', feedItems), more: { node: 'playlists' } },
    { title: t('home_songs', '新歌'), layout: 'tracks', items: part('songs', data => tracks(data.songlist).slice(0, 12)), more: { node: 'tracks' } },
    { title: t('home_albums', '新碟'), layout: 'cards', items: part('albums', newAlbumItems), more: { node: 'albums' } },
  ].filter(section => section.items.length)
  if (!sections.length) throw fail('unavailable', t('home_unreadable', 'QQ 音乐的首页读不出来'))
  return { sections }
}

function feedItems(data) { return list(data.List).map(row => row.Playlist && row.Playlist.basic && squarePlaylist(row.Playlist.basic)).filter(Boolean) }

function chartGroups(data) {
  return list(data.group).map(group => ({ title: plain(group.groupName), layout: 'cards', items: list(group.toplist).map(chart).filter(Boolean) }))
    .filter(group => group.items.length)
}
function charts() { return { sections: chartGroups(askOne(...ALL_CHARTS)) } }

// 歌单广场：没选分类时是推荐，选了按分类。分类很少变，和第一页一起取。
function playlistSquare(q) {
  const category = chosen(q, 'category', '0')
  const at = int(q.cursor), size = clamp(q.limit, 1, 50)
  const requests = {
    page: category === '0' ? [...SQUARE_FEED, { From: at, Size: size }]
      : ['music.playlist.PlayListCategory', 'get_category_content', { caller: '0', category_id: int(category), size, page: at, use_page: 1 }],
  }
  if (!q.cursor) requests.tags = ['music.playlist.PlaylistSquare', 'GetAllTag', {}]
  const answers = ask(requests)
  const data = need(answers.page)
  const result = { filters: q.cursor ? undefined : categoryFilter(answers.tags, category) }
  if (category === '0') {
    if (data.HasMore && !list(data.List).length) throw incomplete()
    return Object.assign(result, { items: feedItems(data), next: data.HasMore ? String(at + data.List.length) : undefined })
  }
  const content = data.content || {}
  const rows = list(content.v_item)
  if (!rows.length && at * size < int(content.total_cnt)) throw incomplete()
  return Object.assign(result, {
    items: rows.map(row => row.basic && squarePlaylist(row.basic)).filter(Boolean), total: int(content.total_cnt) || undefined,
    next: rows.length && (at + 1) * size < int(content.total_cnt) ? String(at + 1) : undefined,
  })
}

function categoryFilter(answer, value) {
  const groups = answer && !answer.code ? list(answer.data && answer.data.v_group) : []
  const options = [option(0, t('recommended', '推荐'))]
  for (const group of groups) for (const item of list(group.v_item)) options.push(option(item.id, plain(item.name)))
  return [{ key: 'category', label: t('category', '分类'), value, options }]
}

const ARTIST_FILTERS = [['area', t('area', '地区')], ['sex', t('sex', '性别')], ['genre', t('genre', '风格')], ['index', t('initial', '首字母')]]
const ARTIST_PAGE = 80 // 上游固定的一页
function artistList(q) {
  const page = Math.max(int(q.cursor), 1)
  const param = { sin: (page - 1) * ARTIST_PAGE, cur_page: page }
  for (const [key] of ARTIST_FILTERS) param[key] = int(chosen(q, key, '-100'))
  const data = askOne('music.musichallSinger.SingerList', 'GetSingerListIndex', param)
  const rows = list(data.singerlist)
  const total = int(data.total)
  if (!rows.length && (page - 1) * ARTIST_PAGE < total) throw incomplete()
  return {
    items: rows.map(row => artist({ mid: row.singer_mid, name: row.singer_name, aliases: [row.other_name], region: row.country })).filter(Boolean),
    next: rows.length && page * ARTIST_PAGE < total ? String(page + 1) : undefined, total,
    filters: q.cursor ? undefined : ARTIST_FILTERS.map(([key, label]) => ({
      key, label, value: String(param[key]), options: list(data.tags && data.tags[key]).map(item => option(item.id, plain(item.name))),
    })).filter(filter => filter.options.length),
  }
}

const ALBUM_AREAS = [option(1, t('mainland', '内地')), option(2, t('hktw', '港台')), option(3, t('western', '欧美')), option(4, t('korea', '韩国')), option(5, t('japan', '日本'))]
function newAlbumItems(data) {
  return list(data.albums).map(row => album({
    mid: row.mid, title: row.name, subtitle: row.trans_name, date: row.release_time, artists: credits(row.singers), count: row.ex && row.ex.track_nums,
  })).filter(Boolean)
}
function newAlbums(q) {
  const area = chosen(q, 'area', '1')
  const begin = int(q.cursor), size = clamp(q.limit, 1, 60)
  const data = askOne(...NEW_ALBUMS, { area: int(area), start: begin, num: size })
  return Object.assign(paged(newAlbumItems(data), begin, list(data.albums).length, int(data.total)),
    { filters: q.cursor ? undefined : [{ key: 'area', label: t('area', '地区'), value: area, options: ALBUM_AREAS }] })
}

const SONG_AREAS = [option(5, t('newest', '最新')), option(1, t('mainland', '内地')), option(6, t('hktw', '港台')), option(2, t('western', '欧美')), option(4, t('korea', '韩国')), option(3, t('japan', '日本'))]
function newTracks(q) {
  const area = chosen(q, 'area', '5')
  const items = tracks(askOne(...NEW_SONGS, { type: int(area) }).songlist)
  return { items, total: items.length, filters: [{ key: 'area', label: t('area', '地区'), value: area, options: SONG_AREAS }] }
}

const GUESS_RADIO = 99 // 猜你喜欢要登录，单独做成入口
function radioGroups() {
  return rowsOf(askOne('pf.radiosvr', 'GetRadiolist', { ct: '24' }), 'radio_list').map(group => ({
    title: plain(group.title), layout: 'cards',
    items: list(group.list).filter(row => int(row.id) > 0 && int(row.id) !== GUESS_RADIO)
      .map(row => compact({ ref: { type: 'radio', id: String(row.id) }, title: plain(row.title), cover: picture(row.pic_url) })),
  })).filter(group => group.items.length)
}
function radios() { return { sections: radioGroups() } }

// ---- 账号自己的内容 ----

const LIKED = 201 // 「我喜欢」固定的目录编号
const MINE = { login: true }

function myLiked(q) {
  const begin = int(q.cursor), size = clamp(q.limit, 1, SONG_PAGE)
  const request = playlistRequest(0, begin, size, { dirid: LIKED, enc_host_uin: euin(), userinfo: 0 })
  const data = readPlaylist(askOne(...request, MINE))
  return playlistPage(data, begin, size)
}

// euin 是加密后的用户标识。凭据里没有时查一次：粘贴 Cookie 登录的可能没有。
function euin() {
  if (account().euin) return account().euin
  const key = 'euin:' + crypto.md5(account().uin).slice(0, 12)
  const saved = store.get(key)
  if (saved) return saved
  // 读自己的歌单时，encrypt_login 是当前登录用户的标识。
  const found = text(askOne(...playlistRequest(0, 0, 1, { dirid: LIKED }), MINE).encrypt_login)
  if (!found) throw fail('unavailable', t('no_account_id', '查不到这个 QQ 音乐账号的标识'))
  store.set(key, found, 30 * DAY / SECOND)
  return found
}

const OWN_PLAYLISTS = ['music.musicasset.PlaylistBaseRead', 'GetPlaylistByUin']
const FAVORITE_PLAYLISTS = ['music.musicasset.PlaylistFavRead', 'CgiGetPlaylistFavInfo']
function ownRows(data) { return rowsOf(data, 'v_playlist').filter(row => int(row.dirId) !== LIKED && !row.invalid) }

function myPlaylists() {
  const answers = ask({
    own: [...OWN_PLAYLISTS, { uin: account().uin }], favorite: [...FAVORITE_PLAYLISTS, { uin: euin(), offset: 0, size: 200 }],
  }, MINE)
  const own = ownRows(need(answers.own, true)).map(row => playlist({
    id: row.tid, title: row.dirName, covers: [row.bigpicUrl, row.picUrl, row.albumPicUrl], owner: row.nick, description: row.desc,
    count: row.songNum, plays: row.play_cnt, updated: row.updateTime, editable: true, hint: JSON.stringify({ dir: int(row.dirId) }),
  })).filter(Boolean)
  const saved = need(answers.favorite, true), total = countOf(saved, 'total'), rows = rowsOf(saved, 'v_list', total)
  while (rows.length < total) {
    if (!rows.length || remaining() < SECOND) throw incomplete()
    const data = askOne(...FAVORITE_PLAYLISTS, { uin: euin(), offset: rows.length, size: 200 }, MINE)
    const page = rowsOf(data, 'v_list', total)
    if (!page.length || countOf(data, 'total') !== total) throw incomplete()
    rows.push(...page)
  }
  const favorite = rows.map(row => playlist({
    id: row.tid, title: row.name, covers: [row.logo, row.albumPicUrl], owner: row.nickname, count: row.songnum, updated: row.updateTime,
  })).filter(Boolean)
  return { sections: [{ title: t('mine_created', '我建的'), layout: 'cards', items: own }, { title: t('mine_saved', '我收藏的'), layout: 'cards', items: favorite }].filter(section => section.items.length) }
}

function myAlbums(q) {
  const begin = int(q.cursor), size = clamp(q.limit, 1, 100)
  const data = askOne('music.musicasset.AlbumFavRead', 'CgiGetAlbumFavInfo', { euin: euin(), offset: begin, size }, MINE)
  const total = countOf(data, 'total'), rows = rowsOf(data, 'v_list', total)
  const items = rows.map(row => album({
    mid: row.mid || row.albumMid || row.albummid, title: row.name || row.albumName || row.albumname, date: row.pubtime ? new Date(row.pubtime * SECOND + 8 * HOUR).toISOString() : row.publishDate,
    count: row.songnum || row.songNum, artists: credits(row.v_singer || row.singer),
  })).filter(Boolean)
  return paged(items, begin, rows.length, total)
}

function myArtists(q) {
  const begin = int(q.cursor), size = clamp(q.limit, 1, 100)
  const data = askOne('music.concern.RelationList', 'GetFollowSingerList', { HostUin: euin(), From: begin, Size: size }, MINE)
  const total = countOf(data, 'Total'), rows = rowsOf(data, 'List', total)
  return paged(rows.map(row => artist({ mid: row.MID, name: row.Name })).filter(Boolean), begin, rows.length, total)
}

// 猜你喜欢只认手机 App 身份，还要会话。会话失效和登录过期是同一个返回码，先换会话再试一次。
function myRadio(q) {
  const request = { req: ['music.radioProxy.MbTrackRadioSvr', 'get_radio_track', { id: GUESS_RADIO, num: clamp(q.limit, 1, 30), from: 0, scene: 0, song_ids: [] }] }
  const options = { as: 'app', login: true }
  let answer = ask(request, options).req
  if (LOGIN_CODES.includes(int(answer.code))) {
    dropSession()
    answer = ask(request, options).req
  }
  return { items: tracks(need(answer, true).tracks), next: String(int(q.cursor) + 1) }
}

// ---- 播放地址 ----

const CDN = 'https://isure.stream.qqmusic.qq.com/'
const TIER_ORDER = ['low', 'standard', 'high', 'lossless', 'hires', 'spatial']

// 从好到差排好。size 是 hint 里 s 的第几项。
const QUALITIES = [
  { key: 'flac', tier: 'lossless', label: t('lossless', '无损'), prefix: 'F000', ext: 'flac', codec: 'flac', container: 'flac' },
  { key: 'ogg_640', tier: 'high', label: 'OGG 640k', prefix: 'O801', ext: 'ogg', codec: 'vorbis', container: 'ogg', bitrate: 640000 },
  { key: 'mp3_320', tier: 'high', label: 'MP3 320k', prefix: 'M800', ext: 'mp3', codec: 'mp3', container: 'mp3', bitrate: 320000 },
  { key: 'ogg_320', tier: 'high', label: 'OGG 320k', prefix: 'O800', ext: 'ogg', codec: 'vorbis', container: 'ogg', bitrate: 320000 },
  { key: 'ogg_192', tier: 'standard', label: 'OGG 192k', prefix: 'O600', ext: 'ogg', codec: 'vorbis', container: 'ogg', bitrate: 192000 },
  { key: 'mp3_128', tier: 'standard', label: 'MP3 128k', prefix: 'M500', ext: 'mp3', codec: 'mp3', container: 'mp3', bitrate: 128000 },
  { key: 'aac_96', tier: 'low', label: 'AAC 96k', prefix: 'C400', ext: 'm4a', codec: 'aac', container: 'mp4', bitrate: 96000 },
  { key: 'aac_48', tier: 'low', label: 'AAC 48k', prefix: 'C200', ext: 'm4a', codec: 'aac', container: 'mp4', bitrate: 48000 },
].map((quality, i) => Object.assign(quality, { size: i }))
const PREVIEW_KEY = 'preview'
const MAX_VARIANTS = 4
const MISSING_CODE = 101404 // 没有这首歌或这个文件

function resolve(q) {
  const ref = q.ref || {}
  if (ref.type !== 'track' || !ref.id) throw fail('unsupported', t('songs_only', '只能播放歌曲'))
  let song = knownTrack(ref, q.hint, ['m', 's'])
  let granted = askAddresses(ref.id, song)
  // hint 可能是旧的，媒体文件换过编号。全都说不存在时查一次新的再问。
  if (!song.fresh && granted.missing) {
    song = knownTrack(ref, '', ['m', 's'])
    granted = askAddresses(ref.id, song)
  }
  const result = pickVariants(granted, song, q)
  if (!granted.full.length) result.denied = deniedReason(granted, song, ref)
  if (song.fresh) result.hint = song.fresh
  return result
}

// askAddresses 把这首歌有的档位和试听一次问完。返回 full（账号能取的完整文件）、preview 和 missing。
function askAddresses(mid, song) {
  const wanted = QUALITIES.filter(quality => int(song.s[quality.size]) > 0)
  const files = wanted.map(quality => ({ quality, name: quality.prefix + song.m + '.' + quality.ext, type: int(song.t) }))
  if (song.v) files.push({ name: 'RS02' + song.v + '.mp3', type: 1 })
  if (!files.length) return { full: [], preview: '', missing: true, codes: [], expiresAt: 0 }
  const login = !!signedIn
  const data = askOne('music.vkey.GetVkey', 'UrlGetVkey', {
    uin: login ? account().uin : '0', filename: files.map(file => file.name), guid: device().guid,
    songmid: files.map(() => mid), songtype: files.map(file => file.type), ctx: 0,
  }, { as: login ? 'desktop' : 'web', login, bucket: 'play' })
  const answers = list(data.midurlinfo)
  const byName = new Map(answers.map(answer => [answer.filename, answer]))
  // 登录和没登录时，地址放在不同的字段里。
  const addressOf = (file, i) => { const answer = byName.get(file.name) || answers[i] || {}; return text(answer.purl) || text(answer.wifiurl) }
  const full = [], codes = []
  let preview = ''
  files.forEach((file, i) => {
    const address = addressOf(file, i)
    if (!file.quality) { preview = address; return }
    codes.push(int((byName.get(file.name) || answers[i] || {}).result))
    if (address) full.push({ quality: file.quality, address })
  })
  // 付费歌没有权限时，上游有时仍会给出 OGG 640k 的地址，那是它的疏漏。别的档位都不给、只剩它，就按没有权限算。
  // 不看歌曲的付费标记：标记来自 hint，可能过时了。
  const allowed = full.some(item => item.quality.key !== 'ogg_640')
  return {
    full: allowed ? full : [], preview, codes, missing: codes.length > 0 && codes.every(code => code === MISSING_CODE),
    expiresAt: Date.now() + (int(data.expiration) || 7200) * SECOND,
  }
}

function pickVariants(granted, song, q) {
  const limit = Math.max(TIER_ORDER.indexOf(text(q.tier)), 0)
  const excluded = new Set(list(q.exclude).map(text))
  const level = item => TIER_ORDER.indexOf(item.quality.tier)
  const usable = granted.full.filter(item => !excluded.has(item.quality.key))
  let chosenOnes = usable.filter(item => level(item) <= limit).slice(0, MAX_VARIANTS)
  // 没有不超过想要的那档，就给高一档里最低的。
  if (!chosenOnes.length) chosenOnes = usable.slice(-1)
  const variants = chosenOnes.map(item => variant(item, song, granted.expiresAt))
  if (!granted.full.length && granted.preview && !excluded.has(PREVIEW_KEY)) variants.push(previewVariant(granted, song))
  const available = granted.full.map(({ quality }) => ({ key: quality.key, tier: quality.tier, label: quality.label, size: int(song.s[quality.size]) }))
  return { variants, available }
}

// 地址里带着账号的 QQ 号，只能由服务器中转，所以 direct 一定是 false。
const DELIVERY = { direct: false }
const AUDIO_CACHE = { store: 'disk', maxAgeSec: 30 * DAY / SECOND, scope: 'account' }

function variant({ quality, address }, song, expiresAt) {
  const size = int(song.s[quality.size])
  const bitrate = quality.bitrate || (song.d ? Math.round(size * 8 / (song.d / SECOND)) : undefined)
  return compact({
    key: quality.key, tier: quality.tier, label: quality.label, url: CDN + address, expiresAt, delivery: DELIVERY,
    media: compact({ container: quality.container, codec: quality.codec, bitrate, channels: 2, size, durationMs: song.d }),
    gain: song.g ? { trackDb: song.g[0], peak: song.g[1] } : undefined, cache: AUDIO_CACHE,
  })
}

function previewVariant(granted, song) {
  const [begin, end] = list(song.b)
  return {
    key: PREVIEW_KEY, tier: 'standard', label: t('preview', '试听片段'), url: CDN + granted.preview, expiresAt: granted.expiresAt, delivery: DELIVERY,
    media: { container: 'mp3', codec: 'mp3', bitrate: 128000 }, preview: end > begin ? { startMs: begin, durationMs: end - begin } : {},
  }
}

function deniedReason(granted, song, ref) {
  if (granted.missing) return { reason: 'removed', message: t('song_gone', '这首歌已经下架') }
  if (!signedIn) {
    const paid = song.a === 'vip' || song.a === 'paid'
    return { reason: 'account', message: paid ? t('need_member', '这首歌要登录有会员的 QQ 音乐账号才能听') : t('need_login', '这首歌要登录 QQ 音乐账号才能听') }
  }
  // 登录过期时上游不报错，只是什么都不给，所以确认一次，过期了就让 FYMS 续期后重试。
  // hint 可能是匿名时留下的，不知道要不要会员，一起用账号重新查。
  const answers = ask({ user: ['music.UserInfo.userInfoServer', 'GetLoginUserInfo', {}], song: trackInfoRequest('mids', [ref.id]) }, MINE)
  need(answers.user, true)
  const found = list(answers.song.data && answers.song.data.tracks)[0]
  const access = found ? accessOf(found) : song.a
  if (access === 'vip') return { reason: 'vip', message: t('vip', '这首歌要开通 QQ 音乐会员才能听') }
  if (access === 'paid') return { reason: 'purchase', message: t('purchase', '这首歌要在 QQ 音乐单独购买才能听') }
  return { reason: 'other', message: t('no_address', 'QQ 音乐没有给出这首歌的播放地址，可能是版权或地区限制') }
}

// ---- MV ----
//
// 不登录也能放，但从海外匿名问时，有版权限制的放不了；登录以后多半可以。

const MV_HEIGHTS = { 10: 360, 20: 480, 30: 720, 40: 1080 } // 上游的 filetype → 画面高度
const MV_LABELS = { 360: t('mv_360', '流畅'), 480: t('mv_480', '标清'), 720: t('mv_720', '高清'), 1080: t('mv_1080', '蓝光') }
const MV_FIELDS = ['vid', 'cover_pic', 'duration', 'singers', 'name', 'playcnt', 'pubdate', 'code', 'msg']

// mineIfAny 登录过就带上账号，没登录就匿名问。
function mineIfAny(options) {
  if (signedIn) usedAccount = true
  return Object.assign({}, options, signedIn ? MINE : {})
}

// mv：message 是上游说放不了的原因。匿名时放不了的，登录以后可能可以，所以登录过就不看它。
function mv(fields) {
  if (!text(fields.vid)) return null
  return compact({
    ref: { type: 'mv', id: text(fields.vid) }, title: plain(fields.title), artists: list(fields.artists), cover: picture(fields.cover),
    durationMs: int(fields.seconds) * SECOND || undefined, releaseDate: fields.date, playCount: int(fields.plays) || undefined,
    access: text(fields.message) && !signedIn ? 'unavailable' : undefined,
  })
}

// mvSingers 把「甲/乙」分开。名字后面括号里的是译名。只有一位时才知道编号是他的。
function mvSingers(names, mid) {
  const singers = plain(names).split('/').map(name => name.trim()).filter(Boolean)
  return singers.map(name => {
    const [, short, alias] = /^(.+?)\s*[(（]([^()（）]+)[)）]$/.exec(name) || [0, name, '']
    return compact({ id: singers.length === 1 ? text(mid) : '', name: short, aliases: alias ? [alias] : [] })
  })
}

// mvDetails 一次查一批，编号 → 资料。
function mvDetails(vids) {
  if (!vids.length) return {}
  const rows = askOne('video.VideoDataServer', 'get_video_info_batch', { vidlist: vids, required: MV_FIELDS }, mineIfAny())
  if (!vids.some(vid => rows[vid])) throw incomplete()
  const found = {}
  for (const vid of vids) {
    const row = rows[vid]
    if (!row || !text(row.name)) continue
    found[vid] = mv({
      vid, title: row.name, artists: credits(row.singers), cover: row.cover_pic, seconds: row.duration, plays: row.playcnt, message: row.msg,
      date: int(row.pubdate) ? new Date((int(row.pubdate) + 8 * 3600) * SECOND).toISOString().slice(0, 10) : undefined,
    })
  }
  return found
}

function getMv(ref) {
  const found = mvDetails([ref.id])[ref.id]
  if (!found) throw fail('not_found', t('mv_gone', '这个 MV 已经下架'))
  return found
}

// artistMvs：列表里没有歌手和能不能放，所以拿编号再查一次。
function artistMvs(ref, q) {
  const begin = int(q.cursor), size = clamp(q.limit, 1, 40)
  const data = askOne('MvService.MvInfoProServer', 'GetSingerMvList', { singermid: ref.id, count: size, start: begin, order: 1 })
  const total = countOf(data, 'total'), rows = rowsOf(data, 'list', total), vids = rows.map(row => text(row.vid)).filter(Boolean)
  const details = mvDetails(vids)
  return paged(vids.map(vid => details[vid]).filter(Boolean), begin, rows.length, total)
}

function resolveMv(q) {
  const vid = text(q.ref && q.ref.id), excluded = new Set(list(q.exclude).map(text))
  const data = askOne('music.stream.MvUrlProxy', 'GetMvUrls', {
    vids: [vid], request_type: 10003, guid: device().guid, videoformat: 1, format: 264, dolby: 0, use_new_domain: 1, use_ipv6: 0,
  }, mineIfAny({ bucket: 'play' }))
  const files = rowsOf(data[vid], 'mp4').map(file => {
    const addresses = list(file.freeflow_url).map(text).filter(Boolean), height = MV_HEIGHTS[int(file.filetype)]
    return {
      key: 'mp4_' + height, height, label: MV_LABELS[height], url: addresses.find(address => /^https:/i.test(address)) || addresses[0],
      codec: 'h264', size: int(file.fileSize) || undefined, expiresAt: Date.now() + (int(file.expire) || 7200) * SECOND,
    }
  }).filter(file => file.height && file.url).sort((a, b) => b.height - a.height)
  if (!files.length) {
    return { variants: [], denied: signedIn ? { reason: 'region', message: t('mv_no_address', 'QQ 音乐没有给出这个 MV 的地址，可能是版权或地区限制') }
      : { reason: 'account', message: t('mv_no_address_guest', 'QQ 音乐没有给出这个 MV 的地址，可能是版权或地区限制。登录 QQ 音乐账号以后多半可以') } }
  }
  const usable = files.filter(file => !excluded.has(file.key))
  const fitting = usable.filter(file => file.height <= int(q.height))
  return {
    variants: fitting.length ? fitting : usable.slice(-1),
    available: files.map(({ height, label, size }) => compact({ height, label, size })),
    denied: usable.length ? undefined : { reason: 'other' },
  }
}

// ---- 歌词 ----

const NO_LYRIC_CODES = [24001]
const INSTRUMENTAL = /此歌曲为没有填词的纯音乐/

function lyrics(q) {
  const ref = q.ref || {}
  if (ref.type !== 'track') throw fail('unsupported', t('lyrics_songs_only', '只有歌曲才有歌词'))
  const answer = ask({ req: ['music.musichallSong.PlayLyricInfo', 'GetPlayLyricInfo', {
    songMid: ref.id, crypt: 1, qrc: 1, trans: 1, roma: 1, lrc_t: 0, qrc_t: 0, trans_t: 0, roma_t: 0, type: 0,
  }] }).req
  if (NO_LYRIC_CODES.includes(int(answer.code))) return { documents: [] }
  const data = need(answer)
  const decrypt = lyricCipher()
  const original = lyricDoc(openLyric(data.lyric, decrypt), 'original')
  if (original.instrumental) return { documents: [], instrumental: true }
  if (!original.doc) return { documents: [] }
  const documents = [original.doc]
  const lang = original.doc.lang
  const translation = lyricDoc(openLyric(data.trans, decrypt), 'translation').doc
  if (translation) documents.push(Object.assign(translation, { lang: 'zh' }))
  const romanization = lyricDoc(openLyric(data.roma, decrypt), 'romanization').doc
  if (romanization) documents.push(Object.assign(romanization, { lang: (lang || 'und') + '-Latn' }))
  return { documents }
}

// openLyric 还原一份歌词。加密的是十六进制；上游偶尔给没加密的，那是 base64。
function openLyric(value, decrypt) {
  const raw = text(value)
  if (!raw) return ''
  if (!/^(?:[0-9a-f]{16})+$/i.test(raw)) return bytes.toText(bytes.fromBase64(raw))
  const packed = decrypt(bytes.fromHex(raw))
  try {
    return bytes.toText(compress.inflate(packed, 'zlib'))
  } catch (e) {
    throw fail('unavailable', t('lyrics_unreadable', 'QQ 音乐的歌词解不开，可能换了格式'))
  }
}

function lyricDoc(content, role) {
  if (!content) return {}
  if (INSTRUMENTAL.test(content.slice(0, 2000))) return { instrumental: true }
  // 逐字的外面包着一层 XML。歌词里可能有引号，所以找最后一个 "/> 。
  const wrapped = /LyricContent="([\s\S]*)"\s*\/>/.exec(content)
  if (wrapped) {
    const lines = wordLines(unescapeHTML(wrapped[1]))
    if (lines.length) return { doc: { role, lang: languageOf(lines.map(line => line.text).join('\n')), timing: 'word', lines } }
    content = unescapeHTML(wrapped[1])
  }
  const lrc = cleanLRC(content)
  if (!lrc) return {}
  return { doc: { role, lang: languageOf(lrc), timing: /^\[\d+:\d+/m.test(lrc) ? 'line' : 'none', lrc } }
}

// wordLines 解析 [行开始,行时长]字(开始,时长)字(开始,时长)…，时间都从歌曲开头算，单位毫秒。
function wordLines(content) {
  const lines = []
  for (const row of content.split(/\r?\n/)) {
    const head = /^\[(\d+),(\d+)\]/.exec(row)
    if (!head) continue // [ti:]、[kana:] 这些说明
    const words = []
    let last = -1
    row.slice(head[0].length).replace(/([\s\S]*?)\((\d+),(\d+)\)/g, (all, word, start, duration) => {
      if (!word) return ''
      last = Math.max(last, int(start)) // 上游偶尔有时间倒退的字，拉平
      words.push({ startMs: last, durationMs: int(duration), text: word })
      return ''
    })
    const line = words.map(word => word.text).join('')
    if (line.trim()) lines.push({ startMs: int(head[1]), endMs: int(head[1]) + int(head[2]), text: line.trim(), words })
  }
  return lines
}

// cleanLRC 去掉说明行，以及翻译里表示「这句没有翻译」的 // 。
function cleanLRC(content) {
  return content.split(/\r?\n/).filter(row => {
    if (/^\[(?!offset)[a-z]+:/i.test(row)) return false
    return !/^(?:\[[\d:.]+\])*\s*(?:\/\/)?\s*$/.test(row)
  }).join('\n').trim()
}

function languageOf(content) {
  const body = content.split('\n').slice(3).join('\n') || content // 前几行是歌名和作者
  if (/[぀-ヿ]/.test(body)) return 'ja'
  if (/[가-힯]/.test(body)) return 'ko'
  const han = (body.match(/[一-鿿]/g) || []).length, latin = (body.match(/[a-z]+/gi) || []).length
  if (han > latin / 4) return 'zh'
  return latin ? 'en' : undefined
}

// ---- 粘贴链接 ----

const LINK_TYPES = { playlist: 'playlist', taoge: 'playlist', album: 'album', albumDetail: 'album', singer: 'artist', profile: 'artist', song: 'track', songDetail: 'track', toplist: 'chart' }
const MAX_HOPS = 5

function parseLink(q) {
  let address = (/https?:\/\/[^\s<>"'，。）)]+/i.exec(text(q.url)) || [])[0]
  for (let hop = 0; address && hop < MAX_HOPS; hop++) {
    const host = hostOf(address)
    if (!isOurs(host)) return null
    const found = readLink(address)
    if (found) return { ref: found }
    if (!/\/base\/fcgi-bin\/u$/i.test(pathOf(address))) return null
    // 短链接：自己一跳一跳跟，每一跳都要还在 y.qq.com 里。
    const response = http.fetch(address.replace(/^http:/i, 'https:'), { redirect: 'manual', timeoutMs: 5 * SECOND })
    const next = text(response.headers.Location)
    address = next ? url.resolve(address, next) : ''
  }
  return null
}

function hostOf(address) { return (/^https?:\/\/([^/?#:@]+)(?=[/?#:]|$)/i.exec(address) || ['', ''])[1].toLowerCase() }
function pathOf(address) { return address.replace(/^https?:\/\/[^/?#]+/i, '').split(/[?#]/)[0] }
function isOurs(host) { return host === 'y.qq.com' || host.endsWith('.y.qq.com') }

// readLink 从网址里认出类型和编号，认不出返回 null。
function readLink(address) {
  const path = pathOf(address), values = query(address)
  const inPath = /\/(playlist|album|albumDetail|singer|song|songDetail|toplist)\/([0-9A-Za-z]+)(?:\.html)?$/.exec(path)
  if (inPath) return linkRef(LINK_TYPES[inPath[1]], inPath[2])
  if (/\/playsong\.html$/i.test(path)) return linkRef('track', values.songmid || values.songid)
  const page = /\/(playlist|taoge|album|singer|profile|song|toplist)\.html$/i.exec(path)
  if (page) return linkRef(LINK_TYPES[page[1].toLowerCase()], values.id || values.disstid || values.albummid || values.albumMid || values.singermid || values.songmid || values.topid)
  return null
}

// linkRef 把编号换成我们用的那种：歌曲、专辑、歌手用字母编号，链接里给的是数字时查一次。
function linkRef(type, value) {
  const id = text(value)
  if (!/^[0-9A-Za-z]{1,32}$/.test(id)) return null
  if (type === 'playlist' || type === 'chart') return /^\d+$/.test(id) ? { type, id } : null
  if (!/^\d+$/.test(id) || id.length >= 14) return { type, id }
  if (type === 'track') {
    const song = list(askOne(...trackInfoRequest('ids', [int(id)])).tracks)[0]
    return song && song.mid ? { type, id: song.mid } : null
  }
  if (type === 'album') {
    const answer = ask({ req: ['music.musichallAlbum.AlbumInfoServer', 'GetAlbumDetail', { albumId: int(id) }] }).req
    const mid = text(answer.data && answer.data.basicInfo && answer.data.basicInfo.albumMid)
    return mid ? { type, id: mid } : null
  }
  return null
}

// ---- 写操作：收藏和自己的歌单 ----
//
// 只由用户点击触发。这里不重试：超时不代表没做成，由 FYMS 读一次再决定。

const FAVORITES = { track: favoriteTracks, album: favoriteAlbums, artist: favoriteArtists, playlist: favoritePlaylists }

function favorite(q) {
  const items = list(q.items).filter(item => item.ref && item.ref.id).slice(0, 50)
  if (!items.length) return { done: [] }
  const write = FAVORITES[items[0].ref.type]
  if (!write || items.some(item => item.ref.type !== items[0].ref.type)) throw fail('unsupported', t('no_favorite', '不支持收藏这种内容'))
  return write(items, !!q.on)
}
function idsOf(items) { return items.map(item => text(item.ref.id)) }

// change 发一个写请求。返回码是 0 就算做成，已经是那个状态的也是 0。
function change(module, method, param) {
  const answer = ask({ req: [module, method, param] }, { login: true, bucket: 'write' }).req
  if (!Number.isInteger(answer.code) || answer.code === -1) throw incomplete()
  const code = int(answer.code)
  if (code && !LOGIN_CODES.includes(code)) {
    const reason = plain(answer.data && (answer.data.msg || answer.data.errMsg || answer.data.Msg))
    throw fail('forbidden', reason ? t('refused_change_note', 'QQ 音乐没有接受这次修改（代码 {code}，{reason}）', { code, reason }) : t('refused_change', 'QQ 音乐没有接受这次修改（代码 {code}）', { code }))
  }
  const data = need(answer, true)
  const inner = int(data.retCode || data.retcode)
  if (inner) throw fail('forbidden', t('refused_change', 'QQ 音乐没有接受这次修改（代码 {code}）', { code: inner }))
  return data
}

function favoriteTracks(items, on) { return changeSongs(LIKED, 0, items, on) }

function favoriteAlbums(items, on) {
  change('music.musicasset.AlbumFavWrite', on ? 'FavAlbum' : 'CancelFavAlbum', { v_albumMid: idsOf(items) })
  return { done: idsOf(items) }
}

function favoritePlaylists(items, on) {
  change('music.musicasset.PlaylistFavWrite', on ? 'FavPlaylist' : 'CancelFavPlaylist', { uin: account().uin, v_playlistId: idsOf(items).map(int) })
  return { done: idsOf(items) }
}

// 关注歌手一次只能一位。
function favoriteArtists(items, on) {
  return oneByOne(idsOf(items), id => change('Concern.ConcernSystemServer', 'cgi_concern_user_v2', { opertype: on ? 1 : 0, source: 0, userinfo: { usertype: 1, userid: id } }))
}

// oneByOne 给一次只能改一项的用。时间不够，或对方说太频繁，就停下来，剩下的标上 later：没有做，FYMS 可以放心接着要。
const WRITE_TIME = 2500 // 等限速加上一个请求。剩下的比这少就不发，免得发到一半断了，不知道做成没有
function oneByOne(ids, run) {
  const done = [], failed = []
  const stop = (message, extra) => Object.assign({ done, failed: failed.concat(ids.slice(done.length + failed.length).map(id => ({ id, message, later: true }))) }, extra)
  for (const id of ids) {
    if (remaining() < WRITE_TIME) return stop(t('no_time', '时间不够，还没有轮到，请再试一次'))
    try {
      run(id)
      done.push(id)
    } catch (e) {
      if (e.code === 'rate_limited') return stop(e.message, { retryAfterMs: e.retryAfterMs })
      if (e.code !== 'forbidden') throw e // 登录过期、连不上，后面的也不用试了
      failed.push({ id, message: e.message })
    }
  }
  return failed.length ? { done, failed } : { done }
}

// changeSongs 往歌单里加歌或删歌。上游只认数字编号，hint 里没有的查一次。
function changeSongs(dir, tid, items, add) {
  const numbers = new Map()
  for (const item of items) {
    const hint = readHint(item.hint)
    if (hint.i) numbers.set(item.ref.id, { songId: int(hint.i), songType: int(hint.t) })
  }
  const unknown = idsOf(items).filter(id => !numbers.has(id))
  if (unknown.length) for (const song of rawTracks(unknown)) numbers.set(song.mid, { songId: int(song.id), songType: int(song.type) })
  const done = idsOf(items).filter(id => numbers.has(id))
  const failed = idsOf(items).filter(id => !numbers.has(id)).map(id => ({ id, message: t('song_gone', '这首歌已经下架') }))
  if (done.length) {
    change('music.musicasset.PlaylistDetailWrite', add ? 'AddSonglist' : 'DelSonglist',
      compact({ dirId: dir, tid: tid || undefined, bFmtUtf8: true, v_songInfo: done.map(id => numbers.get(id)) }))
  }
  return failed.length ? { done, failed } : { done }
}

function isFavorite(q) {
  const items = list(q.items).filter(item => item.ref && item.ref.id).slice(0, 50)
  if (!items.length) return { ids: [] }
  const ids = idsOf(items)
  // null 是一个都没有；连这一项都没有就是没查到，FYMS 会拿结果判断取消收藏成了没有，不能猜。
  const flagged = (data, field) => {
    if (data[field] === undefined) throw incomplete()
    return ids.filter(id => data[field] && data[field][id])
  }
  switch (items[0].ref.type) {
    case 'track': return { ids: flagged(askOne('music.musicasset.SongFavRead', 'IsSongFanByMid', { v_songMid: ids }, MINE), 'm_fan') }
    case 'album': return { ids: flagged(askOne('music.musicasset.AlbumFavRead', 'IsAlbumFan', { uin: account().uin, v_albumMid: ids }, MINE), 'm_fan') }
    case 'artist': {
      const param = { vec_userinfo: ids.map(userid => ({ usertype: 1, userid })), opertype: 5, encrypt_singerid: 1 }
      return { ids: flagged(askOne('Concern.ConcernSystemServer', 'cgi_qry_concern_status', param, MINE), 'map_singer_status') }
    }
    case 'playlist': { // 没有按编号查的接口，翻到都找着了，或者翻完
      const saved = new Set(), missing = () => ids.some(id => !saved.has(id))
      for (let at = 0, total = 1; missing() && at < total;) {
        const data = askOne(...FAVORITE_PLAYLISTS, { uin: euin(), offset: at, size: 1000 }, MINE)
        total = countOf(data, 'total')
        const rows = rowsOf(data, 'v_list', total)
        if (!rows.length && at < total) throw incomplete()
        for (const row of rows) saved.add(text(row.tid))
        at += rows.length
      }
      return { ids: ids.filter(id => saved.has(id)) }
    }
  }
  throw fail('unsupported', t('no_favorite', '不支持收藏这种内容'))
}

// ownDir 查自己建的歌单的目录编号，写操作只认它。不是自己建的不给改。
function ownDir(ref, notOwn) {
  const row = rowsOf(askOne(...OWN_PLAYLISTS, { uin: account().uin }, MINE), 'v_playlist').find(item => text(item.tid) === text(ref && ref.id))
  if (!row) throw fail('forbidden', notOwn)
  return int(row.dirId)
}

function playlistCreate(q) {
  const title = text(q.title)
  if (!title) throw fail('forbidden', t('title_needed', '歌单要有名称'))
  const data = change('music.musicasset.PlaylistBaseWrite', 'AddPlaylist', { dirName: title })
  const made = data.result || data
  const id = text(made.tid)
  if (int(id) > 0) return { ref: { type: 'playlist', id } }
  // 返回里没有编号时，从自己的歌单里找刚建的那张。只按名字找的要是这几分钟里建的，免得认成以前同名的。
  const row = ownRows(askOne(...OWN_PLAYLISTS, { uin: account().uin }, MINE)).filter(item => int(item.dirId) === int(made.dirId) || !made.dirId && plain(item.dirName) === title && Date.now() - int(item.createTime) * SECOND < 10 * MINUTE)
    .sort((a, b) => int(b.createTime) - int(a.createTime))[0]
  if (!row) throw fail('unavailable', t('created_not_ready', '歌单建好了，但还查不到，请稍后刷新'))
  return { ref: { type: 'playlist', id: text(row.tid) } }
}

function playlistDelete(q) {
  const dir = ownDir(q.ref, t('delete_own', '只能删除自己建的歌单'))
  if (dir === LIKED) throw fail('forbidden', t('keep_liked', '「我喜欢」不能删除'))
  change('music.musicasset.PlaylistBaseWrite', 'DelPlaylist', { dirId: dir })
  return null
}

const EDIT_OWN = t('edit_own', '只能修改自己建的歌单')
function playlistAdd(q) { return changeSongs(ownDir(q.ref, EDIT_OWN), int(q.ref.id), list(q.items).slice(0, 100), true) }
function playlistRemove(q) { return changeSongs(ownDir(q.ref, EDIT_OWN), int(q.ref.id), list(q.items).slice(0, 100), false) }

// ---- 登录 ----
//
// 四种方式：QQ 音乐 App 扫码、QQ 扫码、微信扫码、粘贴凭据。扫码的中间状态放在 state 里由 FYMS 保管，不写进 store。

const QQ_APP = '716027609', QQ_DAID = '383', QQ_CLIENT = '100497308'
const QQ_REFERER = 'https://xui.ptlogin2.qq.com/'
const QQ_JUMP = 'https://graph.qq.com/oauth2.0/login_jump'
const WX_APP = 'wx48db31d50e334801'
const REDIRECT_PAGE = 'https://y.qq.com/portal/wx_redirect.html'

const LOGIN_METHODS = [
  { id: 'app', label: t('way_app', 'QQ 音乐扫码'), kind: 'qrcode', help: t('way_app_help', '用手机上的 QQ 音乐 App 扫码，在手机上确认') },
  { id: 'qq', label: t('way_qq', 'QQ 扫码'), kind: 'qrcode', help: t('way_qq_help', '用手机 QQ 扫码') },
  { id: 'wechat', label: t('way_wechat', '微信扫码'), kind: 'qrcode', help: t('way_wechat_help', '用微信扫码') },
  { id: 'paste', label: t('way_paste', '粘贴凭据'), kind: 'cookie', help: t('way_paste_help', '粘贴网页版的 Cookie（里面要有 uin 和 qm_keyst），或别的工具导出的凭据 JSON。凭据 JSON 里有刷新用的信息时会自动续期。') },
]

// App 扫码要保持一条连接，旧版 FYMS（插件接口 1.4 以下）没有 ws，那里不列出来。
const canListen = () => typeof ws !== 'undefined'

function methods() { return { items: LOGIN_METHODS.filter(item => item.id !== 'app' || canListen()) } }

function start(q) {
  switch (q.method) {
    case 'app': return startApp()
    case 'qq': return startQQ()
    case 'wechat': return startWechat()
    case 'paste': return {
      step: 'form', state: JSON.stringify({ way: 'paste' }),
      form: [
        { key: 'credential', label: t('credential', 'Cookie 或凭据 JSON'), type: 'secret', placeholder: 'uin=…; qm_keyst=…' },
        { key: 'device', label: t('device', '设备信息 JSON（可以不填）'), type: 'secret', placeholder: t('device_hint', '凭据来自别的工具时，把那边的设备信息一起填上') },
      ],
    }
  }
  throw fail('unsupported', t('no_method', '不支持这种登录方式'))
}

function poll(q) {
  const state = parseJSON(q.state) || {}
  switch (state.way) {
    case 'app': return pollApp(state)
    case 'qq': return pollQQ(state)
    case 'wechat': return pollWechat(state)
    case 'paste': return pollPaste(q.input || {})
  }
  return failed(t('login_cut', '登录已经中断，请重新开始'))
}
function failed(message) { return { step: 'failed', message } }
// outdated 是二维码过期了。写上 expired，FYMS 会自动换一张；旧版不认识它，就显示这句话。
function outdated(message) { return { step: 'failed', message: message || t('qr_expired', '二维码已过期，请重新获取'), expired: true } }
function waiting(state, message, after) { return { step: 'waiting', state: JSON.stringify(state), message, pollAfterMs: after || 2000 } }

function page(address, options) {
  return http.fetch(address, Object.assign({ redirect: 'manual', timeoutMs: Math.min(Math.max(remaining(), 500), 10 * SECOND) }, options))
}
function dataURL(response, fallback) {
  const type = text(response.headers['Content-Type']).split(';')[0]
  return 'data:' + (/^image\/[a-z]+$/.test(type) ? type : fallback) + ';base64,' + bytes.toBase64(response.body)
}

// ---- QQ 音乐 App 扫码 ----
//
// 扫过、确认、取消都从一条 WebSocket 连接里通知，里面跑的是 MQTT 5。通知只发给当时连着的，不补发，
// 所以先连好、订阅成功，再把二维码给用户看。没有能查状态的接口：GetQRCodeStatus 是手机那一边用的，一问就算扫过了。

const PUSH_ADDRESS = 'wss://mu.y.qq.com/ws/handshake'
const APP_LOGIN_TYPE = '6'
const APP_CODE_LIFE = 4 * MINUTE // 二维码自己能用 15 分钟，但 FYMS 一条连接最多开 5 分钟，留 1 分钟给用户确认
const APP_EXCHANGE_LIFE = MINUTE

function startApp() {
  if (!canListen()) throw fail('unsupported', t('app_unsupported', '这个版本的 FYMS 不支持 QQ 音乐扫码，请换一种登录方式'))
  const uid = guestSession()
  const answer = ask({ req: ['music.login.LoginServer', 'CreateQRCode', { tmeAppID: 'qqmusic', ct: 11, cv: APP_VERSION }] },
    { as: 'app', bucket: 'login', comm: Object.assign({ ct: 23, cv: 0 }, uid) }).req
  const data = answer.data || {}, id = text(data.qrcodeID), image = text(data.qrcode)
  if (int(answer.code) || !/^[\w=+/.-]{8,300}$/.test(id) || !image) {
    const code = int(answer.code)
    throw fail('unavailable', code ? t('qr_failed_code', '取二维码失败（代码 {code}），请稍后再试', { code }) : t('qr_failed', '取二维码失败，请稍后再试'))
  }
  const box = listen(id)
  const life = Math.min(int(data.expiresIn) * SECOND || APP_CODE_LIFE, APP_CODE_LIFE)
  const state = { way: 'app', id, uid, until: Date.now() + life, box }
  return {
    step: 'qrcode', state: JSON.stringify(state), message: t('scan_app', '请用 QQ 音乐 App 扫码'), expiresAt: state.until, pollAfterMs: 1000,
    qr: { image: image.startsWith('data:') ? image : 'data:image/png;base64,' + image },
  }
}

// guestSession 申请没登录时的会话。App 每次请求都带着它，取码和换登录信息要是同一个；拿不到也能取码，所以不拦。
function guestSession() {
  try {
    const got = askOne('music.getSession.session', 'GetSession', { uid: '', vkey: 0, caller: 2 }, { as: 'app', bucket: 'login' }).session || {}
    return text(got.uid) ? { uid: text(got.uid), sid: text(got.sid) } : {}
  } catch (e) {
    log('没有拿到 App 会话，照常登录：' + e.message)
    return {}
  }
}

// listen 连上通知服务器并订阅这个二维码，返回的 { ws, rest } 放进 state 里接着用。服务器常会要求换一台，最多跟三次。
function listen(id) {
  let server = ''
  for (let hop = 0; hop < 4; hop++) {
    const box = { ws: '', rest: '' }
    try {
      box.ws = ws.open(PUSH_ADDRESS + (server && '/' + server), {
        protocols: ['mqtt'], headers: { Origin: 'https://y.qq.com', 'User-Agent': WEB_AGENT }, timeoutMs: Math.max(Math.min(remaining(), 8 * SECOND), 500),
      })
    } catch (e) {
      throw fail(e.code || 'unavailable', t('push_unreachable', '二维码取到了，但连不上 QQ 音乐的扫码通知：{reason}', { reason: e.message }), { reason: e.reason })
    }
    ws.send(box.ws, mqttConnect(id))
    const hello = expect(box, MQTT.CONNACK)
    if (hello.code === 0) {
      ws.send(box.ws, mqttSubscribe('management.qrcode_login/' + id))
      const agreed = expect(box, MQTT.SUBACK)
      if (agreed.code < 0x80) return box
      throw fail('unavailable', t('push_refused', 'QQ 音乐没有同意接收扫码通知（代码 {code}），请稍后再试', { code: agreed.code }))
    }
    ws.close(box.ws)
    if (hello.code !== 0x9c && hello.code !== 0x9d || !/^[\w.-]{1,100}(?::\d{1,5})?$/.test(hello.server)) {
      throw fail('unavailable', t('push_rejected', 'QQ 音乐没有接受扫码通知的连接（代码 {code}），请稍后再试', { code: hello.code }))
    }
    server = hello.server
  }
  throw fail('unavailable', t('push_moving', 'QQ 音乐的扫码通知一直要求换服务器，请稍后再试'))
}

// expect 等指定的那种回应。夹在中间的别的包不要紧：还没订阅，不会有通知。
function expect(box, kind) {
  for (;;) {
    const wait = Math.min(remaining(), 5 * SECOND)
    const packet = wait > 0 ? nextPacket(box, wait) : null
    if (!packet || packet === LOST) throw fail('unavailable', t('push_silent', '等不到 QQ 音乐扫码通知的回应，请稍后再试'))
    if (packet.kind === kind) return packet
  }
}

function pollApp(state) {
  if (state.token) return exchangeApp(state)
  for (;;) {
    const packet = nextPacket(state.box, 0)
    if (!packet) break
    if (packet === LOST || packet.kind === MQTT.DISCONNECT) {
      return state.scanned ? failed(t('no_confirm', '已经扫过，但没等到手机上的确认，请重新扫码')) : outdated(t('push_lost', '等扫码时和 QQ 音乐的连接断了，请重新获取二维码'))
    }
    if (packet.kind !== MQTT.PUBLISH) continue
    switch (packet.event) {
      case 'scanned': state.scanned = true; break
      case 'canceled': return failed(t('canceled', '你在手机上取消了登录'))
      case 'timeout': return outdated()
      case 'loginFailed': return failed(t('app_refused', '手机上确认了，但 QQ 音乐没有同意登录，请重新扫码'))
      case 'cookies': {
        const body = bytes.toText(packet.body), cookies = (parseJSON(body) || {}).cookies || {}
        const value = name => text(cookies[name] && typeof cookies[name] === 'object' ? cookies[name].value : cookies[name])
        // 编号直接从原文里取：19 位的写成数字时，解析完就不准了。
        const uin = (/"qqmusic_uin"\s*:\s*(?:\{[^{}]*?"value"\s*:\s*)?"?o?0*(\d{5,20})\b/.exec(body) || [])[1] || '', token = value('qqmusic_key')
        if (!uin || !token) return failed(t('app_no_login', '手机上确认了，但通知里没有登录信息，请重新扫码'))
        ws.close(state.box.ws)
        // 通知只有一次，先记下来再去换：换的时候断了网，下一次还能接着换。
        return waiting({ way: 'app', id: state.id, uid: state.uid, user: uin, token, since: Date.now() }, t('signing_in', '已确认，正在登录'), 1000)
      }
    }
  }
  if (!state.scanned && Date.now() > state.until) return outdated()
  return waiting(state, state.scanned ? t('scanned', '已扫码，请在手机上确认') : t('scan_app', '请用 QQ 音乐 App 扫码'), 1000)
}

// exchangeApp 拿确认后给的一次性密钥换登录信息。
function exchangeApp(state) {
  let answer
  try {
    answer = ask({ req: ['music.login.LoginServer', 'Login', { musicid: exact(state.user), qrCodeID: state.id, token: state.token }] },
      { as: 'app', bucket: 'login', comm: Object.assign({ tmeLoginType: APP_LOGIN_TYPE }, state.uid) }).req
  } catch (e) {
    if (e.code !== 'unavailable' || Date.now() - state.since > APP_EXCHANGE_LIFE) return failed(t('swap_failed_why', '手机上确认了，但换登录信息时失败：{reason}', { reason: e.message }))
    throw e
  }
  const code = int(answer.code), data = answer.data || {}
  const made = code ? null : fromLogin(data, { musicid: state.user, way: 'app' })
  if (!made || !text(data.musickey)) {
    log('QQ 音乐扫码：换登录信息没有成功，代码 ' + code)
    if (code !== 1000 && LOGIN_FAILURES[code]) return failed(t('swap_refused', '手机上确认了，但换登录信息时失败：{reason}（代码 {code}）', { reason: LOGIN_FAILURES[code], code }))
    return failed(code ? t('swap_failed_code', '手机上确认了，但换登录信息时失败（代码 {code}）', { code }) : t('swap_failed', '手机上确认了，但换登录信息时失败'))
  }
  let step = finish(made)
  if (!text(data.loginType) && !step.profile) {
    // 没说是哪种账号时，先按密钥的开头猜，查不到资料再按扫码登录的类型试。
    const other = finish(Object.assign({}, made, { loginType: APP_LOGIN_TYPE }))
    if (other.profile) step = other
  }
  log('QQ 音乐扫码：登录成功，账号类型 ' + step.credential.loginType + (text(data.loginType) ? '（对方写明的）' : '（对方没写，自己判断的）'))
  return step
}

// ---- MQTT 5 ----
//
// 只写扫码用得到的几种包，照 OASIS 的 MQTT 5.0 标准。二进制用普通数组拼，最后再换成 Uint8Array。

const MQTT = { CONNACK: 2, PUBLISH: 3, SUBACK: 9, DISCONNECT: 14 }
const LOST = { kind: 0 }
const MAX_REST = 4 * 1024

function mqttNumber(value) {
  const out = []
  do {
    const low = value % 128
    value = Math.floor(value / 128)
    out.push(value ? low + 128 : low)
  } while (value)
  return out
}
function mqttText(value) {
  const data = Array.from(bytes.fromText(value))
  return [data.length >> 8, data.length & 255, ...data]
}
function mqttPairs(pairs) { return Object.keys(pairs).flatMap(name => [0x26, ...mqttText(name), ...mqttText(pairs[name])]) }
function mqttPacket(head, properties, before, after) {
  const body = [...before, ...mqttNumber(properties.length), ...properties, ...after]
  return Uint8Array.from([head, ...mqttNumber(body.length), ...body])
}

// 心跳写 0，不用插件发：FYMS 会保持连接，实测 5 分钟不断。
function mqttConnect(id) {
  const who = { tmeAppID: 'qqmusic', business: 'management', hashTag: id, clientTag: 'management.user', userID: id }
  return mqttPacket(0x10, [0x15, ...mqttText('pass'), ...mqttPairs(who)], [...mqttText('MQTT'), 5, 2, 0, 0], mqttText(Date.now() + String(parseInt(randomHex(6), 16))))
}
function mqttSubscribe(topic) {
  return mqttPacket(0x82, mqttPairs({ authorization: 'tmelogin', pubsub: 'unicast' }), [0, 1], [...mqttText(topic), 0])
}

// nextPacket 取下一个包，没有时最多等 wait 毫秒。一条消息里可能有几个包，也可能不到一个，剩下的留在 box.rest 里。
function nextPacket(box, wait) {
  const until = Date.now() + wait
  let data = Array.from(bytes.fromBase64(box.rest))
  for (;;) {
    const packet = mqttRead(data)
    if (packet) {
      box.rest = bytes.toBase64(Uint8Array.from(data.slice(packet.size)))
      return packet
    }
    // 只收到半个包时多等一会儿，后半个马上就到。
    const left = data.length ? Math.max(until - Date.now(), 2 * SECOND) : until - Date.now()
    const got = ws.receive(box.ws, Math.max(Math.min(left, remaining()), 0))
    if (got.closed) return LOST
    if (!got.data) {
      box.rest = bytes.toBase64(Uint8Array.from(data))
      return null
    }
    data = data.concat(Array.from(typeof got.data === 'string' ? bytes.fromText(got.data) : got.data))
    if (data.length > MAX_REST && !mqttRead(data)) return LOST
  }
}

// mqttRead 从开头读一个包，不够一个时返回 null。
function mqttRead(data) {
  const length = readNumber(data, 1)
  if (!length || data.length < length.next + length.value) return null
  const size = length.next + length.value, packet = { kind: data[0] >> 4, size }
  let at = length.next
  switch (packet.kind) {
    case MQTT.CONNACK: {
      const found = readProperties(data, at + 2, size)
      return Object.assign(packet, { code: data[at + 1], server: found.server || '' })
    }
    case MQTT.SUBACK:
      return Object.assign(packet, { code: data[size - 1] }) // 只订阅了一个，结果就是最后一个字节
    case MQTT.PUBLISH: {
      at += 2 + data[at] * 256 + data[at + 1]
      if (data[0] & 6) at += 2 // QoS 大于 0 时有编号
      const found = readProperties(data, at, size)
      return Object.assign(packet, { event: text(found.pairs.type), body: Uint8Array.from(data.slice(found.next, size)) })
    }
  }
  return packet
}
function readNumber(data, at) {
  let value = 0
  for (let i = 0; i < 4; i++) {
    if (at + i >= data.length) return null
    value += (data[at + i] & 127) * 128 ** i
    if (data[at + i] < 128) return { value, next: at + i + 1 }
  }
  return null
}

// 各种属性占几个字节：数字是定长，text 前面有两个字节的长度，pair 是两段文字，number 是变长数字。
const MQTT_PROPERTIES = {
  1: 1, 2: 4, 3: 'text', 8: 'text', 9: 'text', 11: 'number', 17: 4, 18: 'text', 19: 2, 21: 'text', 22: 'text', 23: 1, 24: 4, 25: 1, 26: 'text',
  28: 'text', 31: 'text', 33: 2, 34: 2, 35: 2, 36: 1, 37: 1, 38: 'pair', 39: 4, 40: 1, 41: 1, 42: 1,
}
function readProperties(data, start, limit) {
  const length = readNumber(data, start), found = { pairs: {}, server: '', next: limit }
  if (!length || length.next + length.value > limit) return found
  found.next = length.next + length.value
  let at = length.next
  const word = () => {
    const from = at + 2, to = from + data[at] * 256 + data[at + 1]
    at = to
    return bytes.toText(Uint8Array.from(data.slice(from, to)))
  }
  while (at < found.next) {
    const id = data[at++], size = MQTT_PROPERTIES[id]
    if (size === undefined) break // 不认识的没法跳过，后面的不要了
    if (size === 'pair') { const name = word(); found.pairs[name] = word() }
    else if (size === 'text') { const value = word(); if (id === 28) found.server = value }
    else if (size === 'number') { const value = readNumber(data, at); if (!value) break; at = value.next }
    else at += size
  }
  return found
}

// ---- QQ 扫码 ----

function startQQ() {
  const response = page('https://ssl.ptlogin2.qq.com/ptqrshow?' + form({
    appid: QQ_APP, e: 2, l: 'M', s: 3, d: 72, v: 4, t: Math.random(), daid: QQ_DAID, pt_3rd_aid: QQ_CLIENT,
  }), { headers: { Referer: QQ_REFERER }, encoding: 'bytes' })
  const ticket = text(response.cookies.qrsig)
  if (response.status !== 200 || !ticket) throw fail('unavailable', t('no_qq_qr', '取不到 QQ 的二维码，请稍后再试'))
  return { step: 'qrcode', state: JSON.stringify({ way: 'qq', ticket }), message: t('scan_qq', '请用手机 QQ 扫码'), qr: { image: dataURL(response, 'image/png') }, pollAfterMs: 2000 }
}

function pollQQ(state) {
  const response = page('https://ssl.ptlogin2.qq.com/ptqrlogin?' + form({
    u1: QQ_JUMP, ptqrtoken: hash33(text(state.ticket)), ptredirect: 0, h: 1, t: 1, g: 1, from_ui: 1, ptlang: 2052,
    action: '0-0-' + Date.now(), js_ver: '20102616', js_type: 1, pt_uistyle: 40, aid: QQ_APP, daid: QQ_DAID, pt_3rd_aid: QQ_CLIENT, has_onekey: 1,
  }), { headers: { Referer: QQ_REFERER, Cookie: 'qrsig=' + state.ticket } })
  const call = /ptuiCB\(([\s\S]*)\)/.exec(response.body)
  const values = call ? (call[1].match(/'(?:[^'\\]|\\.)*'/g) || []).map(value => value.slice(1, -1)) : []
  switch (values[0]) {
    case '66': return waiting(state, t('scan_qq', '请用手机 QQ 扫码'))
    case '67': return waiting(state, t('scanned', '已扫码，请在手机上确认'))
    case '65': return outdated()
    case '68': return failed(t('canceled', '你在手机上取消了登录'))
    case '0': return finishQQ(values[2])
  }
  if (!values.length) throw fail('unavailable', t('scan_unknown', '查询扫码状态失败，请稍后再试'))
  return failed(plain(values[4]) ? t('qq_refused', 'QQ 没有同意登录：{reason}', { reason: plain(values[4]) }) : t('qq_refused_code', 'QQ 没有同意登录：代码 {code}', { code: values[0] }))
}

// finishQQ 扫码成功后换凭据：登录地址给出 p_skey，用它向 QQ 要授权码，再拿授权码向 QQ 音乐换凭据。
function finishQQ(address) {
  const link = text(address).replace(/\\x26/g, '&')
  if (!/^https:\/\/(?:[a-z0-9-]+\.)*ptlogin2\.(?:graph\.)?qq\.com\/check_sig\?/i.test(link)) return failed(t('qq_bad_address', 'QQ 返回的登录地址不对，请重新扫码'))
  const signed = page(link, { headers: { Referer: QQ_REFERER } })
  const key = text(signed.cookies.p_skey)
  if (!key) return failed(t('qq_no_login', 'QQ 没有给出登录信息，请重新扫码'))
  // 同名的 Cookie 会先清空再设值，cookies 里留的是最后一个，空的不要。
  const cookie = Object.keys(signed.cookies).filter(name => text(signed.cookies[name])).map(name => name + '=' + signed.cookies[name]).join('; ')
  const authorized = page('https://graph.qq.com/oauth2.0/authorize', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: 'https://graph.qq.com/', Cookie: cookie },
    body: form({
      response_type: 'code', client_id: QQ_CLIENT, redirect_uri: REDIRECT_PAGE + '?login_type=1&surl=https://y.qq.com/',
      scope: 'get_user_info,get_app_friends', state: 'state', switch: '', from_ptlogin: 1, src: 1, update_auth: 1, openapi: '1010_1030',
      g_tk: hash33(key, 5381), auth_time: Date.now(), ui: uuid(),
    }),
  })
  const code = query(authorized.headers.Location).code
  if (!code) return failed(t('qq_no_grant', 'QQ 没有给出授权，请重新扫码'))
  return exchange(['QQConnectLogin.LoginServer', 'QQLogin', { code }], 2)
}

function uuid() {
  const hex = randomHex(32)
  return [hex.slice(0, 8), hex.slice(8, 12), '4' + hex.slice(13, 16), 'a' + hex.slice(17, 20), hex.slice(20)].join('-').toUpperCase()
}

// ---- 微信扫码 ----

function startWechat() {
  const entry = 'https://open.weixin.qq.com/connect/qrconnect?' + form({
    appid: WX_APP, redirect_uri: REDIRECT_PAGE + '?login_type=2&surl=https://y.qq.com/', response_type: 'code', scope: 'snsapi_login',
    state: 'STATE', href: 'https://y.qq.com/mediastyle/music_v17/src/css/popup_wechat.css',
  })
  const ticket = (/\/connect\/qrcode\/([\w-]+)|uuid=([\w-]+)/.exec(page(entry).body) || []).slice(1).find(Boolean)
  if (!ticket) throw fail('unavailable', t('no_wechat_qr', '取不到微信的二维码，请稍后再试'))
  const response = page('https://open.weixin.qq.com/connect/qrcode/' + ticket, { headers: { Referer: entry }, encoding: 'bytes' })
  if (response.status !== 200) throw fail('unavailable', t('no_wechat_qr', '取不到微信的二维码，请稍后再试'))
  return { step: 'qrcode', state: JSON.stringify({ way: 'wechat', ticket }), message: t('scan_wechat', '请用微信扫码'), qr: { image: dataURL(response, 'image/jpeg') }, pollAfterMs: 1000 }
}

// pollWechat 是长轮询：没有动静时微信会一直不回答，等 8 秒就先回去。
function pollWechat(state) {
  let body
  try {
    body = page('https://lp.open.weixin.qq.com/connect/l/qrconnect?' + form(Object.assign({ uuid: state.ticket, _: Date.now() }, state.last ? { last: state.last } : {})),
      { headers: { Referer: 'https://open.weixin.qq.com/' }, timeoutMs: Math.min(Math.max(remaining(), 500), 8 * SECOND) }).body
  } catch (e) {
    if (e.reason !== 'timeout') throw e
    return waiting(state, state.last ? t('scanned', '已扫码，请在手机上确认') : t('scan_wechat', '请用微信扫码'), 1000)
  }
  const code = (/wx_errcode\s*=\s*(\d+)/.exec(body) || [])[1]
  switch (code) {
    case '408': return waiting(state, state.last ? t('scanned', '已扫码，请在手机上确认') : t('scan_wechat', '请用微信扫码'), 1000)
    case '404': return waiting(Object.assign(state, { last: 404 }), t('scanned', '已扫码，请在手机上确认'), 1000)
    case '403': return failed(t('canceled', '你在手机上取消了登录'))
    case '402': return outdated()
    case '405': {
      const ticket = (/wx_code\s*=\s*'([^']+)'/.exec(body) || [])[1]
      if (!ticket) return failed(t('wechat_no_grant', '微信没有给出授权，请重新扫码'))
      return exchange(['music.login.LoginServer', 'Login', { code: ticket, strAppid: WX_APP }], 1)
    }
  }
  if (!code) throw fail('unavailable', t('scan_unknown', '查询扫码状态失败，请稍后再试'))
  return failed(t('wechat_refused', '微信没有同意登录（代码 {code}）', { code }))
}

// ---- 换凭据、刷新、检查 ----

const LOGIN_FAILURES = {
  1000: t('grant_used', '授权已经用过或过期，请重新扫码'), 20261: t('bad_params', '登录参数不对'), 20272: t('bad_binding', '这个账号的绑定有异常'), 20274: t('not_bound', '这个账号还没有绑定 QQ 音乐，或登录的设备太多'),
  20277: t('restricted', '这个账号被 QQ 音乐限制登录'), 20278: t('restricted', '这个账号被 QQ 音乐限制登录'), 20279: t('too_many_devices', '登录的设备太多，请先在 QQ 音乐里退出一些设备'),
  20450: t('disabled', '这个账号被 QQ 音乐停用'), 104604: t('login_too_often', '登录太频繁，请过一会儿再试'),
}

function exchange(request, type) {
  const answer = ask({ req: request }, { as: 'app', bucket: 'login', comm: { tmeLoginType: String(type) } }).req
  const made = answer.code ? null : fromLogin(answer.data || {}, { loginType: String(type) })
  if (!made) {
    const code = int(answer.code)
    return failed(LOGIN_FAILURES[code] || (code ? t('no_credential_code', 'QQ 音乐没有给出凭据（代码 {code}）', { code }) : t('no_credential', 'QQ 音乐没有给出凭据')))
  }
  return finish(made)
}

// finish 用新凭据查一次账号信息。凭据已经到手，查不到也不能算登录失败：授权码只能用一次，丢了就要重新扫。
function finish(made) {
  signedIn = made
  const step = { step: 'done', credential: made }
  try { step.profile = profile() } catch (e) { log('登录成功，但没查到账号信息：' + e.message) }
  return step
}

// fromLogin 把登录接口、别的工具导出的凭据换成我们保存的样子。缺编号或密钥时返回 null。
function fromLogin(data, base) {
  const old = base || {}
  // 数字太大时已经读不准了，不能用；没有真编号时写的是 0。
  const musicid = [data.str_musicid, data.musicid, old.musicid].filter(value => typeof value !== 'number' || Number.isSafeInteger(value)).map(text).find(value => /^\d{5,20}$/.test(value)) || ''
  const musickey = text(data.musickey || old.musickey)
  if (!musicid || !musickey) return null
  const created = int(data.musickeyCreateTime) * SECOND || Date.now()
  const lifetime = int(data.keyExpiresIn) * SECOND || 3 * DAY
  const expiresAt = int(data.expiresAt) || created + lifetime // 粘贴我们自己格式的凭据时，里面写着到期时间
  return compact({
    musicid, musickey, loginType: text(data.loginType || data.login_type || data.tmeLoginType || old.loginType) || (/^W_X/.test(musickey) ? '1' : '2'),
    euin: text(data.encryptUin || data.euin || old.euin), openid: text(data.openid || old.openid), unionid: text(data.unionid || old.unionid),
    accessToken: text(data.access_token || data.accessToken || old.accessToken), refreshToken: text(data.refresh_token || data.refreshToken || old.refreshToken),
    refreshKey: text(data.refresh_key || data.refreshKey || old.refreshKey), device: old.device, way: text(old.way),
    expiresAt, refreshAfter: Math.round(expiresAt - lifetime / 3),
  })
}

function pollPaste(input) {
  const pasted = readPasted(text(input.credential))
  if (!pasted) return failed(t('paste_unknown', '看不懂粘贴的内容。要么是带 uin 和 qm_keyst 的 Cookie，要么是凭据 JSON'))
  const made = fromLogin(pasted.data)
  if (!made) return failed(t('paste_empty', '粘贴的内容里没有 QQ 音乐的登录信息'))
  const extra = readDevice(parseJSON(text(input.device)) || pasted.device)
  if (extra) made.device = extra
  // 粘贴的不一定还能用，要先确认。连不上时照实报错，让用户再点一次。
  signedIn = made
  try {
    return { step: 'done', credential: made, profile: profile() }
  } catch (e) {
    if (e.code !== 'auth_expired') throw e
    if (!made.refreshKey) return failed(t('paste_expired', '这份凭据已经过期，请重新登录后再复制'))
  }
  try { return finish(refresh().credential) } catch (e) {
    if (e.code !== 'auth_required') throw e
    return failed(t('paste_dead', '这份凭据已经过期，也续不了，请重新登录后再复制'))
  }
}

// readPasted 认三种写法：凭据 JSON、{ credential, device } 的 JSON、Cookie 文字。
function readPasted(value) {
  const json = parseJSON(value)
  if (json && typeof json === 'object') return { data: json.credential && typeof json.credential === 'object' ? json.credential : json, device: json.device }
  const cookies = {}
  for (const part of value.replace(/^cookie:\s*/i, '').split(/[;\n]/)) {
    const at = part.indexOf('=')
    if (at > 0) cookies[part.slice(0, at).trim()] = part.slice(at + 1).trim()
  }
  const key = cookies.qm_keyst || cookies.qqmusic_key
  if (!key) return null
  return {
    data: {
      musicid: text(cookies.uin || cookies.wxuin || cookies.qqmusic_uin).replace(/^o?0*/, ''), musickey: key, loginType: cookies.tmeLoginType || cookies.login_type,
      euin: cookies.euin, openid: cookies.psrf_qqopenid || cookies.wxopenid, unionid: cookies.psrf_qqunionid || cookies.wxunionid,
      access_token: cookies.psrf_qqaccess_token, refresh_token: cookies.psrf_qqrefresh_token || cookies.wxrefresh_token,
      musickeyCreateTime: cookies.psrf_musickey_createtime,
    },
  }
}

const DEVICE_FIELDS = ['guid', 'udid2', 'aid', 'imei', 'brand', 'model', 'rel', 'sdk', 'q36']
function readDevice(given) {
  if (!given || typeof given !== 'object') return undefined
  const kept = {}
  for (const field of DEVICE_FIELDS) if (/^[\w .-]{1,64}$/.test(text(given[field]))) kept[field] = given[field]
  return kept.guid ? kept : undefined
}

// 对方明确说这份登录不能用了的代码。别的都当成暂时续不了，FYMS 过一小时再试。
const LOGIN_DEAD = [...LOGIN_CODES, 20272, 20274, 20276, 20277, 20278, 20279, 20450]

function renew(old, as) {
  const { uin, key, type } = account()
  const param = {
    loginMode: 2, openid: text(old.openid), access_token: text(old.accessToken), refresh_token: text(old.refreshToken), refresh_key: text(old.refreshKey),
    unionid: text(old.unionid), musicid: exact(uin), musickey: key, expired_in: 0,
  }
  if (type !== '2') param.str_musicid = uin
  // App 身份的账号写在公共参数里。不走 login：那要先用旧密钥申请会话，密钥过期了就申请不到。
  const options = as === 'app' ? { as, comm: { qq: uin, authst: key, tmeLoginType: type } }
    : { as, login: true, comm: type === '2' ? undefined : { tmeLoginType: type } } // 不是 QQ 登录的要说明类型
  return ask({ req: ['music.login.LoginServer', 'Login', param] }, Object.assign({ bucket: 'login' }, options)).req
}

// refresh 只换凭据，不顺便查账号信息：那一步要是断了网，新凭据就丢了。FYMS 续完会自己调 status。
function refresh() {
  if (!signedIn) throw fail('auth_required', t('not_signed_in', '还没有登录 QQ 音乐'))
  const old = signedIn
  let answer = renew(old, old.way === 'app' ? 'app' : 'desktop')
  // App 扫码来的先按 App 续。它说不行时再按电脑版试一次，两边都不行才算失效。
  if (old.way === 'app' && LOGIN_DEAD.includes(int(answer.code))) {
    log('按 App 续期没有成功，代码 ' + int(answer.code) + '，再按电脑版试一次')
    answer = renew(old, 'desktop')
  }
  const code = int(answer.code)
  if (LOGIN_DEAD.includes(code)) throw fail('auth_required', code !== 1000 && LOGIN_FAILURES[code] || t('login_dead', 'QQ 音乐的登录已经失效，请重新登录'))
  const made = fromLogin(need(answer, true), old)
  if (answer.code !== 0 || !text(answer.data && answer.data.musickey) || !made || made.musicid !== text(old.musicid)) throw fail('unavailable', t('no_renewal', 'QQ 音乐没有给出新的凭据，稍后再试'))
  return { step: 'done', credential: made }
}

function status() {
  try {
    return { state: 'ok', profile: profile() }
  } catch (e) {
    if (e.code === 'auth_expired') return { state: 'expired' }
    if (e.code === 'rate_limited') return { state: 'limited' }
    throw e
  }
}

function profile() {
  const answers = ask({ user: ['music.UserInfo.userInfoServer', 'GetLoginUserInfo', {}], vip: ['VipLogin.VipLoginInter', 'vip_login_base', {}] }, MINE)
  const info = need(answers.user, true).info || {}
  const level = (answers.vip.data && answers.vip.data.identity) || {}
  const plans = [[level.HugeVip, t('plan_super', '超级会员'), level.HugeVipEnd], [level.eight, t('plan_luxury', '豪华绿钻'), level.eightEnd], [level.vip, t('plan_green', '绿钻'), level.overdate]]
  const [, plan, end] = plans.find(([on]) => int(on)) || [0, t('plan_free', '普通用户'), '']
  return compact({
    id: account().uin, name: plain(info.nick) || 'QQ 音乐用户', avatar: https(info.logo), plan, planExpiresAt: beijing(end),
    access: ['free'].concat(int(level.HugeVip) || int(level.eight) || int(level.vip) ? ['vip'] : [], int(level.HugeVip) ? ['svip'] : []),
  })
}

// ---- 接到 FYMS ----

// 各种内容能存多久，单位秒。歌手、列表这些变得慢的长一些；带账号取的只存 5 分钟；猜你喜欢和电台每次都换。
const CACHE = {
  search: 600, searchAll: 600, suggest: 600, hot: 600, match: DAY / SECOND, get: DAY / SECOND, getTracks: DAY / SECOND, lyrics: 30 * DAY / SECOND,
}
const LASTING = {
  'artist.mvs': 6 * HOUR, 'album.tracks': DAY, 'artist.tracks': 6 * HOUR, 'artist.albums': 6 * HOUR, 'artist.similar': DAY, 'playlist.tracks': HOUR, 'chart.tracks': 30 * MINUTE,
  'radio.tracks': 0, 'track.similar': HOUR, 'track.versions': DAY, 'track.playlists': HOUR,
  home: HOUR, charts: 30 * MINUTE, playlists: HOUR, artists: DAY, albums: 6 * HOUR, tracks: 6 * HOUR, radios: 6 * HOUR,
  'my.liked': 5 * MINUTE, 'my.playlists': 5 * MINUTE, 'my.albums': 5 * MINUTE, 'my.artists': 5 * MINUTE, 'my.radio': 0,
}
const FRESH_GET = { chart: 30 * MINUTE, playlist: HOUR, artist: 6 * HOUR, radio: 6 * HOUR }
const EMPTY_SECONDS = 120, NO_LYRIC_SECONDS = 6 * HOUR / SECOND

function cacheFor(name, q, data) {
  let seconds = CACHE[name]
  if (name === 'get') seconds = (FRESH_GET[q.ref.type] || DAY) / SECOND
  if (name === 'children') seconds = LASTING[q.ref.type + '.' + q.relation] / SECOND
  if (name === 'browse') seconds = LASTING[q.node] / SECOND
  if (name === 'children' && q.ref.type === 'chart' && q.filters && q.filters.period) seconds = DAY / SECOND // 往期不会再变
  if (name === 'lyrics' && !data.documents.length && !data.instrumental) seconds = NO_LYRIC_SECONDS
  if (name === 'search' && !data.items.length) seconds = EMPTY_SECONDS
  if (seconds === undefined) return undefined
  if (warning) seconds = 0 // 不全的不存
  if (!seconds) return { store: 'none' }
  return { store: 'disk', maxAgeSec: Math.round(seconds), scope: usedAccount || name === 'browse' && q.node.startsWith('my.') ? 'account' : 'instance' }
}

// method 包一层：记下 ctx，把结果装进返回的外壳，写上能存多久。
function method(name, run) {
  return (q, ctx) => {
    call = ctx || {}
    const args = q || {}
    const data = run(args)
    const result = { ok: true, data: data === undefined ? null : data }
    const cache = cacheFor(name, args, data)
    if (cache) result.cache = cache
    if (warning) Object.assign(result, { degraded: true, warnings: [warning] })
    return result
  }
}
function methodsOf(table) { return Object.fromEntries(Object.entries(table).map(([name, run]) => [name, method(name, run)])) }

definePlugin({
  music: methodsOf({
    search, searchAll, suggest, hot, get, getTracks, children, browse, resolve, resolveMv, lyrics, match, parseLink,
    favorite, isFavorite, playlistCreate, playlistDelete, playlistAdd, playlistRemove,
  }),
  account: methodsOf({ methods, start, poll, refresh, status }),
  test: method('test', () => {
    if (!hot().items.length) throw fail('unavailable', t('empty', '连上了，但什么都没有返回，可能被限制了')) // 不用搜歌来试，匿名的次数很少
    if (!signedIn) return { message: t('connected', '连接正常') }
    const user = profile()
    return { message: t('connected_as', '连接正常，已登录：{name}（{plan}）', { name: user.name, plan: user.plan }) }
  }),
})
