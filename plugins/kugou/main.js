// 酷狗音乐。用到的常量从哪里来，见 NOTICE.md。

// 给人看的话用 t(代码, 原文, 参数) 写，译文在 plugin.json 的 i18n 里。旧版 FYMS 没有 fyms，只显示原文。
const t = typeof fyms === 'undefined' ? (code, text, values) => text.replace(/\{(\w+)\}/g, (slot, name) => [].concat(values[name]).join('、')) : fyms.t

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR

let call = {} // 这次调用的 ctx，由 method 填好
let warning = '' // 结果不全时给用户的提醒

function fail(code, message, extra) { return Object.assign(new Error(message), { code }, extra) }

function text(value) { return value === undefined || value === null ? '' : String(value).trim() }
function int(value) {
  const n = Math.trunc(Number(value))
  return Number.isFinite(n) ? n : 0
}
function list(value) { return Array.isArray(value) ? value : [] }
function clamp(value, min, max) { return Math.min(Math.max(int(value) || max, min), max) }

// first 返回第一个有内容的值，0 和 '0' 不算。
function first(...values) { return values.find(value => value && value !== '0') }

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

// plain 去掉高亮标签，把 <br> 换成换行，还原 HTML 转义。
function plain(value) {
  return unescapeHTML(text(value).replace(/<br\s*\/?>/gi, '\n').replace(/<\/?(?:em|b|i|p|span|strong)(?:\s[^>]*)?>/gi, '')).trim()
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

// query 读网址里的参数，# 后面的也算：有的分享链接把参数放在那里。
function query(address) {
  const found = {}
  for (const part of text(address).split(/[?&#]/).slice(1)) {
    const at = part.indexOf('=')
    if (at < 1) continue
    try { found[part.slice(0, at)] = decodeURIComponent(part.slice(at + 1).replace(/\+/g, ' ')) } catch (e) { found[part.slice(0, at)] = part.slice(at + 1) }
  }
  return found
}
function hostOf(address) { return (/^https?:\/\/([^/?#:@]+)(?=[/?#:]|$)/i.exec(address) || ['', ''])[1].toLowerCase() }
function pathOf(address) { return address.replace(/^https?:\/\/[^/?#]+/i, '').split(/[?#]/)[0] }
function linkIn(value) { return (/https?:\/\/[^\s<>"'，。）)]+/i.exec(text(value)) || [])[0] }

// remaining 是离期限还有多久，留 300 毫秒用来整理结果。
function remaining() { return (call.deadlineMs || Date.now() + 10 * SECOND) - Date.now() - 300 }

// timeout 是一个请求最多等多久。时间用完了就不发，直接说清楚。
function timeout(max, name) {
  const left = remaining()
  if (left < 300) throw fail('unavailable', t('too_slow', '{name}回应太慢，时间用完了', { name }))
  return Math.min(left, max)
}

// ---- 被限制时的冷却 ----
//
// 按「哪一类请求」分开记。只影响这一类，所以带 notAsked：搜索被拦时照常能播放。

const COOL_BASE = 2 * MINUTE, COOL_MAX = 30 * MINUTE

function checkCooling(lane, message) {
  const state = store.get('cool:' + lane)
  if (state && state.until > Date.now()) throw limited(state.until, message)
}
function coolDown(lane, message) {
  const last = store.get('cool:' + lane)
  const level = last && Date.now() - last.until < HOUR ? last.level + 1 : 0
  const until = Date.now() + Math.min(COOL_BASE * 2 ** level, COOL_MAX)
  store.set('cool:' + lane, { until, level }, 2 * HOUR / SECOND)
  return limited(until, message)
}
function limited(until, message) {
  return fail('rate_limited', message, { notAsked: true, retryAfterMs: Math.max(until - Date.now(), SECOND) })
}

// ---- 歌名、日期、翻页 ----

const VERSION_WORDS = /live|remix|mix|伴奏|版|ver|acoustic|instrumental|edit|cover|demo|现场|纯音乐|inst|片段/i

// splitTitle 把「稻香 (吉他版)」拆成歌名和版本。
function splitTitle(title) {
  const tail = /^(.+?)\s*[(（]([^()（）]+)[)）]$/.exec(title)
  return tail && VERSION_WORDS.test(tail[2]) ? { title: tail[1], version: tail[2] } : { title }
}

function dateOf(value) {
  const found = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(text(value))
  if (!found || found[1] === '0000') return undefined
  return [found[1], found[2], found[3]].filter(part => part && part !== '00').join('-')
}

// beijing 把「2026-12-24 15:00:00」这种北京时间换成 Unix 毫秒。
function beijing(value) {
  const found = /^(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(text(value))
  if (!found || found[1] === '0000') return undefined
  const [, y, m, d, hh = 0, mm = 0, ss = 0] = found
  return Date.UTC(+y, m - 1, +d, +hh, +mm, +ss) - 8 * HOUR
}

function readHint(hint) {
  const value = parseJSON(hint)
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

function chosen(q, key, fallback) { return text(q.filters && q.filters[key]) || fallback }
function option(value, label) { return { value: String(value), label } }

// bestOf：名字完全一致的歌手最先，其次是第一首歌。有人拿歌名当艺名，歌很少的不算。
function bestOf(result, keyword) {
  const wanted = keyword.toLowerCase()
  return list(result.artists).find(item => item.title.toLowerCase() === wanted && int(item.trackCount) >= 10) || list(result.tracks)[0]
}

// ---- 歌词 ----

// krcLines 解析 [行开始,行时长]<字偏移,字时长,0>字…，单位毫秒。字偏移从行首算，换成从歌曲开头算。
function krcLines(content) {
  const lines = []
  for (const row of content.split(/\r?\n/)) {
    const head = /^\[(\d+),(\d+)\]/.exec(row)
    if (!head) continue // [ti:]、[language:] 这些说明
    const start = int(head[1]), words = []
    let last = start
    row.slice(head[0].length).replace(/<(\d+),(\d+)(?:,-?\d+)?>([^<]*(?:<(?!\d+,\d+)[^<]*)*)/g, (all, offset, duration, word) => {
      if (!word) return ''
      last = Math.max(last, start + int(offset)) // 有时间倒退的字，拉平
      words.push({ startMs: last, durationMs: int(duration), text: word })
      return ''
    })
    const line = words.length ? words.map(word => word.text).join('') : row.slice(head[0].length)
    lines.push({ startMs: start, endMs: start + int(head[2]), text: line.trim(), words })
  }
  return lines
}

// cleanLRC 去掉说明行和空行。
function cleanLRC(content) {
  return content.split(/\r?\n/).filter(row => !/^\[(?!offset)[a-z]+:/i.test(row) && !/^(?:\[[\d:.]+\])*\s*$/.test(row)).join('\n').trim()
}

function languageOf(content) {
  const body = content.split('\n').slice(3).join('\n') || content // 前几行是歌名和作者
  if (/[\u3040-\u30ff]/.test(body)) return 'ja'
  if (/[\uac00-\ud7a3]/.test(body)) return 'ko'
  const han = (body.match(/[\u4e00-\u9fff]/g) || []).length, latin = (body.match(/[a-z]+/gi) || []).length
  if (han > latin / 4) return 'zh'
  return latin ? 'en' : undefined
}

const INSTRUMENTAL = /纯音乐[，,\s]*请(?:您)?欣赏|没有填词的纯音乐/

// ---- 接到 FYMS ----

const EMPTY_SECONDS = 120, NO_LYRIC_SECONDS = 6 * HOUR / SECOND
const TIER_ORDER = ['low', 'standard', 'high', 'lossless', 'hires', 'spatial']
const AUDIO_CACHE = { store: 'disk', maxAgeSec: 30 * DAY / SECOND }

// cacheFor 算结果能存多久。各插件自己写 CACHE（按方法）、FRESH_GET（按类型的详情）和 LASTING（按子项和入口），单位毫秒。
function cacheFor(name, q, data) {
  let lasting = CACHE[name]
  if (name === 'get') lasting = FRESH_GET[q.ref.type] || DAY
  if (name === 'children') lasting = LASTING[q.ref.type + '.' + q.relation]
  if (name === 'browse') lasting = LASTING[q.node]
  if (name === 'children' && q.ref.type === 'chart' && q.filters && q.filters.period) lasting = DAY // 往期不会再变
  if (lasting === undefined) return undefined
  let seconds = Math.round(lasting / SECOND)
  if (name === 'lyrics' && !data.documents.length && !data.instrumental) seconds = NO_LYRIC_SECONDS
  if (name === 'search' && !data.items.length) seconds = EMPTY_SECONDS
  if (!seconds || warning) return { store: 'none' } // 不全的不存
  const personal = name === 'browse' && q.node.startsWith('my.') || client === LITE && q.ref && q.ref.type === 'playlist'
  return { store: 'disk', maxAgeSec: seconds, scope: personal ? 'account' : 'instance' }
}

// method 包一层：记下 ctx，把结果装进返回的外壳，写上能存多久。
function method(name, run) {
  return (q, ctx) => {
    call = ctx || {}
    const args = q || {}
    selectClient(signedIn && signedIn.platform)
    const data = run(args)
    const result = { ok: true, data: data === undefined ? null : data }
    const cache = cacheFor(name, args, data)
    if (cache) result.cache = cache
    if (warning) Object.assign(result, { degraded: true, warnings: [warning] })
    return result
  }
}
function methodsOf(table) { return Object.fromEntries(Object.entries(table).map(([name, run]) => [name, method(name, run)])) }

// ---- 网关 ----
//
// 多数接口走同一个地址，真正的服务写在 x-router 里。查询参数和请求体一起签名。

const GATEWAY = 'https://gateway.kugou.com'
const APP_ID = 1005, APP_VERSION = 20489
const APP_AGENT = 'Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi'
const WEB_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const APP_SALT = 'OIlwieks28dk2k092lksi2UIkp', WEB_SALT = 'NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt', PLAY_SALT = '57ae12eb6890223e355ccfcb74edf70d'
const RSA_MODULUS = 'c8006ed03842d2628209bd314984ca5ed6cfe06e30c95f9d4704d9c49791d7a935ba950ecb0bc8ebf5f5994f0bac927a7eb151b3c1de343303fa539c83136ecc'
  + 'fd7d7e511e2dbce18eaa9f784c9b50d443e75865979e0a5e216e46c684066a8d6b998580bbaa22d73f5790286bb14742e83244e44db6d707ffe162c5c7002d45'

const NOT_LOGGED = [20010, 20017, 20018] // 没带凭据、凭据失效
const NEED_VERIFY = [20028, 34139]
const NAME = t('kugou', '酷狗音乐'), LIMITED = t('limited', '酷狗音乐暂时不回应这类请求，过一会儿再试。一直不行，就在插件设置里打开「重新登记设备」')

// 平时用只读的 credential；登录过程中会换成刚拿到的那份。
let signedIn = typeof credential === 'undefined' ? null : credential

// 版本跟着登录流程和凭据走。旧凭据没有 platform，仍用正式版。
const STANDARD = { id: APP_ID, version: APP_VERSION, salt: APP_SALT, playSalt: PLAY_SALT, modulus: RSA_MODULUS, name: t('kugou', '酷狗音乐') }
const LITE = {
  id: 3116, version: 11440, name: t('lite', '酷狗概念版'),
  salt: 'LnT6xpN3khm36zse0QzvmgTZ3waWdRSA', playSalt: '185672dd44712f60bb1736df5a377e82',
  modulus: 'c40a2d0da76511f3bb1cc2bbd3afbd8bea83b4d6b05b6c13eb8920c53f1af7679b32ba0d0edb843240ef1b836efed3ee240734c14c1399fd6594d16af22f52525d14d72e0155c6dcc8638d4f7bb94f3a0b1f4c29f991972f2a160a25eb0a9e724336be7f69bbd319ffab1c6dd8470b021dc434f3faba89f4a2a01b33bdbdd08b',
}
let client = STANDARD
function selectClient(platform) {
  client = platform === 'lite' ? LITE : STANDARD
  deviceNow = null
}
function deviceKey(key) { return client === LITE ? 'lite:' + key : key }

// ask 发一次请求，返回解析好的内容，返回码不正常时抛错。
// options：query、body（对象）、router、tid（kg-tid）、base、web（网页的签名）、bare（不加公共参数）、
// login（带账号）、bucket（限速桶）、codes（这些返回码不抛错，由调用的地方处理）。
function ask(path, options) {
  const { login = false, bucket = 'default', codes = [] } = options || {}
  if (login && !signedIn) throw fail('auth_required', t('not_signed_in', '还没有登录酷狗音乐'))
  const lane = bucket + (login ? ':login' : '')
  checkCooling(lane, LIMITED)
  let answer = send(path, options)
  if (bucket !== 'write' && NEED_VERIFY.includes(codeOf(answer)) && registerFirst()) answer = send(path, options)
  const code = codeOf(answer)
  if (NEED_VERIFY.includes(code)) throw coolDown(lane, LIMITED)
  if (!code && answer.status !== 0 || codes.includes(code)) return answer
  if (NOT_LOGGED.includes(code)) throw login ? fail('auth_expired', t('login_expired', '酷狗音乐的登录过期了')) : fail('auth_required', t('login_needed', '这项内容要登录酷狗音乐才能看'))
  throw fail('unavailable', t('bad_code', '酷狗音乐没有正常回答（代码 {code}）', { code }), { upstream: code })
}

// 错误码的字段名不统一。取播放地址没有权限时没有错误码，状态是 2，由那边自己看。
function codeOf(answer) { return int(answer.error_code || answer.errcode || answer.err_code) }

function send(path, options) {
  const { query: extra, body, router, tid, base = GATEWAY, web = false, bare = false, login = false, bucket = 'default', headers } = options || {}
  const now = Math.floor(Date.now() / SECOND), own = identity()
  const values = Object.assign(bare ? {} : { dfid: own.dfid, mid: own.mid, uuid: '-', appid: client.id, clientver: client.version, clienttime: now }, extra)
  if (login && !bare) Object.assign(values, { userid: account().id, token: account().token })
  const sent = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body)
  values.signature = signature(values, sent, web ? WEB_SALT : client.salt)
  const wanted = Object.assign({
    'User-Agent': APP_AGENT, dfid: own.dfid, mid: own.mid, clienttime: String(values.clienttime || now), 'kg-rc': '1', 'kg-rec': '1',
  }, router ? { 'x-router': router } : {}, tid ? { 'kg-tid': String(tid) } : {}, sent ? { 'Content-Type': 'application/json' } : {}, headers)
  return read(base + path + '?' + form(sorted(values)), Object.assign({ headers: wanted, bucket }, sent ? { method: 'POST', body: sent } : {}))
}

// signature：参数按名字排序，「名=值」直接相连，前后加盐取 MD5。
function signature(values, body, salt) {
  return crypto.md5(salt + Object.keys(values).map(key => key + '=' + values[key]).sort().join('') + body + salt)
}
// sorted：有的服务验签时不排序，直接按收到的次序算，所以发的时候也按名字排。
function sorted(values) { return Object.fromEntries(Object.keys(values).sort().map(key => [key, values[key]])) }
// stampKey 是有些接口在请求体里另要的校验值。
function stampKey(time) { return crypto.md5(String(client.id) + client.salt + client.version + time) }

// read 取一段 JSON。
function read(address, options) {
  const response = http.fetch(address, Object.assign({ timeoutMs: timeout(10 * SECOND, NAME), redirect: 'manual' }, options)) // 请求里有登录信息，不能跟着跳到别的网站
  const answer = response.status === 200 ? parseJSON(response.body) : undefined
  if (!answer || typeof answer !== 'object') throw fail('unavailable', t('bad_answer', '酷狗音乐返回了看不懂的内容（状态码 {status}）', { status: response.status }))
  return answer
}

// rowsIn 和 countIn 读一定该有的列表和总数。少了就是没有取到，不能当成空的：FYMS 会以为歌单里的歌都删了。
// 列表是 null、总数又写明是 0 的，才是真的没有。
function rowsIn(rows, total) {
  if (Array.isArray(rows)) return rows
  if (rows === null && total === 0) return []
  throw incomplete()
}
function countIn(value) {
  const count = value === null || value === '' ? NaN : Number(value)
  if (!(count >= 0)) throw incomplete()
  return Math.trunc(count)
}
function incomplete() { return fail('unavailable', t('incomplete', '酷狗音乐的回答缺了一部分，稍后再试')) }

// mobile 读不用签名的手机网页接口。
function mobile(path, values) {
  const answer = read('https://mobiles.kugou.com/api/' + path + '?' + form(values), { headers: { 'User-Agent': APP_AGENT } })
  if (codeOf(answer)) throw fail('unavailable', t('bad_code', '酷狗音乐没有正常回答（代码 {code}）', { code: codeOf(answer) }))
  return answer.data || {}
}

function account() {
  if (!signedIn) throw fail('auth_required', t('not_signed_in', '还没有登录酷狗音乐'))
  return { id: text(signedIn.userid), token: text(signedIn.token) }
}

// ---- 设备登记 ----
//
// 取播放地址、看歌单信息要一个设备编号（dfid），向酷狗登记一次就有，不用登录。
// 它和自己生成的 mid 是一对，存起来一直用。没登记时别的接口照常能用。

let deviceNow = null
function identity() {
  if (!deviceNow) deviceNow = !renewing() && store.get(deviceKey('device')) || { mid: madeUpMid(deviceKey('kugou ') + text(call.instanceId)), dfid: '-' }
  return deviceNow
}
// renewing：管理员在设置里打开了「重新登记设备」，还没有照做。只做一次，做过记在 renewed 里；关掉再打开才会再做。
// 只能由管理员打开，插件自己从不换设备：被限制时换一个设备接着试，等于绕开酷狗的验证。
function renewing() {
  const done = !!store.get(deviceKey('renewed'))
  if (!config.renew_device && done) store.delete(deviceKey('renewed'))
  return !!config.renew_device && !done
}
function madeUpMid(seed) { return String(BigInt('0x' + crypto.md5(seed))) }

// 登记大约一半的时候说成功却不给编号，和参数无关，所以多试几次。
const REGISTER_TRIES = 6
const LANES = ['default', 'search', 'play', 'login', 'write'].flatMap(bucket => [bucket, bucket + ':login'])
function register() {
  for (let i = 0; i < REGISTER_TRIES && remaining() > 2 * SECOND; i++) {
    const mid = client === LITE && !renewing() ? identity().mid : madeUpMid(bytes.toHex(bytes.random(16)))
    const dfid = registerOnce(mid)
    if (!dfid) continue
    const asked = renewing()
    deviceNow = { mid, dfid, at: Date.now() }
    store.set(deviceKey('device'), deviceNow)
    if (asked) {
      store.set(deviceKey('renewed'), true)
      for (const lane of LANES) store.delete('cool:' + lane) // 换了设备，以前记着的限制不算了
    }
    return true
  }
  return false
}
const NOT_REGISTERED = t('not_registered', '向酷狗音乐登记设备没有成功，约一分钟后再试')
function coolDevice() {
  const until = Date.now() + MINUTE
  store.set('cool:device', { until, level: 0 }, 2 * MINUTE / SECOND)
  return until
}
function ready() {
  if (identity().dfid !== '-') return
  checkCooling('device', NOT_REGISTERED)
  if (!register()) throw limited(coolDevice(), NOT_REGISTERED)
}
// registerFirst：没登记过设备时，酷狗也用「需要验证」来回答，这时登记一次就好。
// 登记过还要验证，就是真的被限制了，停下来等，不换设备重试。
function registerFirst() { return identity().dfid === '-' && register() }

const SENSORS = ['accelerometer', 'gravity', 'gyroscope', 'light', 'magnetic', 'orientation', 'pressure', 'step_counter', 'temperature']
function registerOnce(mid) {
  const id = uuid(), secret = randomWord(6)
  const info = {
    availableRamSize: 4983533568, availableRomSize: 48114719, availableSDSize: 48114717, basebandVer: '', batteryLevel: 100, batteryStatus: 3,
    brand: 'Redmi', buildSerial: 'unknown', device: 'marble', imei: id, imsi: '', manufacturer: 'Xiaomi', uuid: id,
  }
  for (const name of SENSORS) Object.assign(info, { [name]: false, [name + 'Value']: '' })
  const { response, open } = sealed('https://userservice.kugou.com/risk/v3/r_register_dev', { query: { part: 1, platid: 1 }, body: info, secret, who: { uid: 0, token: '' }, own: { mid, dfid: '-' } })
  if (response.status !== 200) throw fail('unavailable', t('register_failed', '向酷狗音乐登记设备失败（状态码 {status}）', { status: response.status }))
  const answer = open()
  return text(answer.data && answer.data.dfid)
}

// sealed 发一个请求体加密的请求：内容用临时密钥做 AES，临时密钥和账号用 RSA 加密放在 p 里。回答也用这个密钥解。
function sealed(address, { query: extra, body, secret, who, own, router, upper, bucket = 'default' }) {
  const mixed = crypto.md5(secret), key = bytes.fromText(mixed.slice(0, 16)), iv = bytes.fromText(mixed.slice(16))
  const sent = bytes.toBase64(crypto.encrypt('aes-cbc', key, iv, bytes.fromText(JSON.stringify(body))))
  const p = rsaEncrypt(JSON.stringify(Object.assign({ aes: secret }, who)))
  const values = Object.assign({ dfid: own.dfid, mid: own.mid, uuid: '-', appid: client.id, clientver: client.version, clienttime: Math.floor(Date.now() / SECOND), p: upper ? p.toUpperCase() : p }, extra)
  values.signature = signature(values, sent, client.salt)
  const headers = Object.assign({ 'User-Agent': APP_AGENT, dfid: own.dfid, mid: own.mid, clienttime: String(values.clienttime), 'Content-Type': 'application/octet-stream' }, router ? { 'x-router': router } : {})
  const response = http.fetch(address + '?' + form(values), { method: 'POST', headers, body: sent, encoding: 'bytes', bucket, redirect: 'manual', timeoutMs: timeout(8 * SECOND, NAME) })
  const open = () => {
    let content = ''
    try { content = bytes.toText(crypto.decrypt('aes-cbc', key, iv, response.body)) } catch (e) { content = bytes.toText(response.body) } // 出错时的回答没有加密
    return parseJSON(content) || {}
  }
  return { response, open }
}

const WORD = '0123456789abcdefghijklmnopqrstuvwxyz'
function randomWord(length) { return Array.from(bytes.random(length), value => WORD[value % WORD.length]).join('') }
function uuid() {
  const hex = bytes.toHex(bytes.random(16))
  return [hex.slice(0, 8), hex.slice(8, 12), '4' + hex.slice(13, 16), 'a' + hex.slice(17, 20), hex.slice(20)].join('-')
}

// ---- RSA ----
//
// 公钥指数 65537。只在登记设备和少数账号操作时用，不讲究速度。

const RSA_SIZE = RSA_MODULUS.length / 2
function rsaPower(block) {
  const modulus = BigInt('0x' + client.modulus), base = BigInt('0x' + bytes.toHex(block))
  let result = base
  for (let i = 0; i < 16; i++) result = result * result % modulus
  return (result * base % modulus).toString(16).padStart(RSA_SIZE * 2, '0')
}
// rsaEncrypt 照 PKCS#1 v1.5 补齐。
function rsaEncrypt(message) {
  const content = bytes.fromText(message)
  const padding = Array.from(bytes.random(RSA_SIZE - content.length - 3), value => value || 1)
  return rsaPower(Uint8Array.from([0, 2, ...padding, 0, ...content]))
}
// rsaPlain 不按标准补齐，后面直接补 0，有几个账号接口要这种。
function rsaPlain(message) {
  const block = new Uint8Array(RSA_SIZE)
  block.set(bytes.fromText(message))
  return rsaPower(block)
}

// ---- 把酷狗的数据换成 FYMS 的实体 ----

// 封面地址里的 {size} 能换成这几种。冷门封面酷狗要现做，越大越慢：实测 400 中位 1.2 秒，480 要 2.1 秒，所以平时用 400。
const IMAGE_SIZES = [150, 240, 400, 720], USUAL_SIZE = '400'
// 几个图片域名后面是同一批图。在日本实测，原来的域名取冷门封面常常超过 10 秒，这个少得多。
// 榜单的图（mcommon）也一样；电台的图（fmlogo）没有对比过，不换。
const FAST_IMAGES = 'https://c1.kgimg.com/'
function picture(...addresses) {
  const found = https(addresses.find(address => /^https?:\/\//i.test(text(address)))).replace(/^https:\/\/(?:imge|singerimg)\.kugou\.com\/(?=stdmusic|uploadpic|mcommon|soft\/|v2\/)/, FAST_IMAGES)
  if (!found) return undefined
  // 有的只给一种尺寸的地址，尺寸是路径里单独的一段。
  const template = found.includes('{size}') ? found : found.replace(/(\/(?:stdmusic|collection|softhead|custom|mcommon))\/(?:120|150|240|400|480)\//, '$1/{size}/')
  return template.includes('{size}') ? { url: template.replace('{size}', USUAL_SIZE), template, sizes: IMAGE_SIZES } : { url: found }
}

const LANGUAGES = [[/国语|华语|普通话/, 'zh'], [/粤语/, 'yue'], [/闽南|台语/, 'nan'], [/日语/, 'ja'], [/韩语/, 'ko'], [/英语/, 'en'], [/纯音乐/, '']]
function languageCode(name) {
  const found = LANGUAGES.find(([pattern]) => pattern.test(text(name)))
  return found ? found[1] : plain(name)
}

// credits 认几种写法：authors、singerinfo、Singers。都没有时把合在一起的名字按顿号拆开，这时没有编号。
function credits(song, joined) {
  const rows = [song.authors, song.singerinfo, song.Singers, song.singers].map(list).find(items => items.length) || []
  const found = rows.map(row => row.base || row)
    .map(row => compact({ id: text(first(row.author_id, row.id)), name: plain(row.author_name || row.name) })).filter(item => item.name)
  return found.length ? found : plain(joined).split('、').map(name => ({ name: name.trim() })).filter(item => item.name)
}

// ---- 歌曲 ----
//
// 各个接口给的歌曲写法都不一样，这里收成一种。每种音质有自己的文件编号（hash），次序固定：128k、320k、无损、Hi-Res。

const FILE_128 = 0, FILE_320 = 1, FILE_FLAC = 2, FILE_HIRES = 3
const GOOD_LEVELS = { 2: FILE_128, 4: FILE_320, 5: FILE_FLAC, 6: FILE_HIRES }
const FILE_TIERS = ['standard', 'high', 'lossless', 'hires']

function filesOf(song) {
  const info = song.audio_info || song, rights = [song.copyright, song.privilege_download].find(one => one && first(one.privilege_128, one.privilege, one.privilege_128 === 0 && '免费')) || song
  const res = song.Res || {}
  const files = [
    [first(info.hash_128, info.hash, song.FileHash), first(info.filesize_128, info.filesize, song.size, song.file_size, song.FileSize), rights.privilege_128 ?? rights.privilege ?? song.Privilege],
    [first(info.hash_320, song['320hash'], song.HQFileHash, song['320Hash']), first(info.filesize_320, song['320size'], song.HQFileSize, song['320Size']), rights.privilege_320 ?? song.HQPrivilege],
    [first(info.hash_flac, song.hashflac, song.SQFileHash, song.SQHash), first(info.filesize_flac, song.SQFileSize, song.SQSize), rights.privilege_flac ?? song.SQPrivilege],
    [first(info.hash_high, song.ResFileHash, res.Hash), first(info.filesize_high, song.ResFileSize, res.FileSize), rights.privilege_high ?? song.ResPrivilege],
  ]
  // 歌单里的歌，别的音质写在 relate_goods 里。
  for (const good of list(song.relate_goods)) {
    const at = GOOD_LEVELS[good.level]
    if (at !== undefined && good.hash) files[at] = [good.hash, first(good.size, good.info && good.info.filesize), good.privilege]
  }
  // 匿名浏览沿用无损标记，登录后取址时单独判断 Hi-Res。
  if (files[FILE_HIRES][2] === undefined) files[FILE_HIRES][2] = files[FILE_FLAC][2]
  return files.map(([hash, size, right]) => ({ hash: /^[0-9a-f]{32}$/i.test(text(hash)) ? text(hash).toLowerCase() : '', size: int(size), right: right === undefined ? undefined : int(right) }))
}

// 10 是要会员，0 和 8 是能免费听（8 只有 128k）。别的没见过，不猜。
const MEMBERS_ONLY = 10
function accessOf(files) {
  const { right } = files[FILE_128]
  if (right === MEMBERS_ONLY) return 'vip'
  return right === 0 || right === 8 ? 'free' : undefined
}

// 有的接口写秒，有的写毫秒，连同名的字段也不一样。不到一万的当成秒。
function durationOf(song) {
  const info = song.audio_info || song
  const found = int(first(info.timelength, info.duration_128, info.duration, info.timelength_128, info.timelength_320, song.timelen, song.time, song.Duration, song.TimeLength, song.time_length))
  return found < 10000 ? found * SECOND : found
}

// suffixOf 是搜索结果里单独写的那段说明，多半自己带着括号，去掉；歌名里已经有的不重复写。
function suffixOf(song, title) {
  const suffix = plain(song.Suffix), inner = (/^[(（]([^()（）]+)[)）]$/.exec(suffix) || [])[1]
  return title.includes(inner || suffix) ? '' : inner || suffix
}

// track 换一首歌。more 里 rights 为 false 表示这个接口写的权限不准，不要。
function track(song, extra, rights = true) {
  if (!song) return null
  const base = song.base || song, album = song.album_info || song.albuminfo || {}, trans = song.trans_param || {}
  const id = text(first(base.album_audio_id, song.mixsongid, song.MixSongID, song.add_mixsongid))
  if (!/^[1-9]\d*$/.test(id)) return null
  // 只有「歌手 - 歌名」的，自己拆。
  const joined = /^(.+?) - ([\s\S]+)$/.exec(plain(song.name || song.filename || song.FileName)) || []
  const full = plain(first(base.songname, base.audio_name, song.SongName, song.OriSongName)) || joined[2] || plain(song.name)
  if (!full) return null
  const { title, version } = splitTitle(full)
  const files = filesOf(song)
  if (!rights) for (const file of files) file.right = undefined
  const more = song.extend || song.extra || {}
  const cover = picture(album.cover, album.sizable_cover, song.album_sizable_cover, song.cover, song.sizable_cover, song.Image, trans.union_cover)
  const albumId = text(first(album.album_id, album.id, base.album_id, song.AlbumID)), albumTitle = plain(first(album.album_name, album.name, base.album_name, song.AlbumName))
  return compact(Object.assign({
    ref: { type: 'track', id }, title, version: version || suffixOf(song, title), artists: credits(song, first(base.author_name, song.SingerName) || joined[1]),
    album: albumTitle ? compact({ id: albumId, title: albumTitle, cover }) : undefined, cover,
    durationMs: durationOf(song) || undefined, trackNo: int(more.sort) || undefined, discNo: int(more.sort) ? int(more.disc) || 1 : undefined,
    releaseDate: dateOf(first(base.publish_date, song.publish_date, album.publish_date, song.PublishDate)), language: languageCode(trans.language || base.language || song.language),
    tiers: FILE_TIERS.filter((tier, i) => files[i].hash), access: accessOf(files), hint: hintOf(files, albumId, durationOf(song)),
  }, extra))
}
function tracks(songs, extra, rights) { return list(songs).map(song => track(song, extra, rights)).filter(Boolean) }

// hint 把取播放地址要的东西带在歌曲上，播放时少一个请求。键用一个字母，控制长度：
// h 各音质的文件编号，s 大小，p 权限（不知道的写 -1），b 专辑编号，d 时长。
function hintOf(files, albumId, duration) {
  if (!files.some(file => file.hash)) return undefined
  const known = files.some(file => file.right !== undefined)
  return JSON.stringify(compact({
    h: files.map(file => file.hash), s: files.map(file => file.size), p: known ? files.map(file => file.right === undefined ? -1 : file.right) : undefined,
    b: int(albumId) || undefined, d: duration || undefined,
  }))
}

// ---- 专辑、歌手、歌单、榜单 ----

const ALBUM_KINDS = [[/录音室/, 'album'], [/现场|演唱会|live/i, 'live'], [/^ep|迷你/i, 'ep'], [/单曲|single/i, 'single'], [/精选|合辑|合集/, 'compilation'], [/原声|影视|ost/i, 'soundtrack']]
function albumKind(name) {
  const found = ALBUM_KINDS.find(([pattern]) => pattern.test(text(name)))
  return found && found[1]
}

// album 换一张专辑。搜索、详情、新碟的字段名差一条下划线。
function album(row) {
  const id = text(first(row.album_id, row.albumid))
  if (!/^[1-9]\d*$/.test(id)) return null
  const artistId = text(first(row.singerid))
  const artists = credits(row, first(row.author_name, row.singer, row.singername))
  if (artists.length === 1 && !artists[0].id && artistId) artists[0].id = artistId
  return compact({
    ref: { type: 'album', id }, title: plain(row.album_name || row.albumname), cover: picture(row.sizable_cover, row.imgurl, row.img), artists,
    releaseDate: dateOf(first(row.publish_date, row.publishtime, row.publish_time)), kind: albumKind(row.type), trackCount: int(first(row.song_count, row.songcount)) || undefined,
    label: plain(row.publish_company || row.company), description: plain(row.intro), language: languageCode(row.language),
  })
}

function artist(row) {
  const id = text(first(row.AuthorId, row.singerid, row.author_id))
  if (!/^[1-9]\d*$/.test(id)) return null
  return compact({
    ref: { type: 'artist', id }, title: plain(row.AuthorName || row.singername || row.author_name), cover: picture(row.FirstFrameImage, row.Avatar, row.imgurl, row.sizable_avatar, row.avatar),
    aliases: plain(row.alias).split(/[、,，/]/).map(name => name.trim()).filter(Boolean), description: plain(first(row.profile, row.intro)),
    trackCount: int(first(row.AudioCount, row.songcount)) || undefined, albumCount: int(first(row.AlbumCount, row.albumcount)) || undefined,
  })
}

const COLLECTION = /^collection_\d+_\d+_\d+_\d+$/
function playlist(row, extra) {
  const id = text(first(row.global_collection_id, row.gid, row.list_create_gid))
  if (!COLLECTION.test(id)) return null
  const tags = list(first(row.musiclib_tags, row.tags)).map(tag => plain(tag.tag_name)).filter(Boolean)
  return compact(Object.assign({
    ref: { type: 'playlist', id }, title: plain(row.specialname || row.name), cover: picture(row.flexible_cover, row.imgurl, row.img, row.pic),
    owner: plain(row.list_create_username || row.nickname), description: plain(row.intro), tags: tags.length ? tags : text(typeof row.tags === 'string' ? row.tags : '').split(',').map(plain).filter(Boolean),
    trackCount: int(first(row.count, row.song_count, row.songcount)) || undefined, playCount: int(first(row.total_play_count, row.play_count)) || undefined,
    updatedAt: int(row.update_time) * SECOND || undefined,
  }, extra))
}

function chart(row) {
  const id = int(row.rankid)
  if (!id || !text(row.rankname)) return null
  return compact({
    ref: { type: 'chart', id: String(id) }, title: plain(row.rankname), subtitle: plain(row.update_frequency), cover: picture(row.imgurl, row.img_cover, row.banner7url),
    description: plain(row.intro), updatedAt: beijing(row.rank_id_publish_date),
    preview: list(row.songinfo).slice(0, 3).map(song => {
      const joined = /^(.+?) - ([\s\S]+)$/.exec(plain(song.songname)) || []
      return { title: plain(song.name) || joined[2] || plain(song.songname), artist: plain(song.author) || joined[1] || '' }
    }),
  })
}

// ---- 搜索 ----

const SEARCH = 'complexsearch.kugou.com'
const SEARCH_TYPES = { track: '/v2/search/song', lyric: '/v1/search/lyric', album: '/v1/search/album', artist: '/v1/search/author', playlist: '/v1/search/special' }
const SEARCH_MAX = 30 // 歌曲一条有 4 到 7 KB，多要会占很多内存

function askSearch(type, keyword, page, size) {
  return ask(SEARCH_TYPES[type], { router: SEARCH, bucket: 'search', query: {
    keyword, page, pagesize: size, platform: 'AndroidFilter', iscorrection: 1, privilegefilter: 0, area_code: 1,
  } }).data || {}
}

function searchItems(data, type, keyword) {
  const rows = list(data.lists)
  switch (type) {
    case 'track': return tracks(rows)
    case 'lyric': return rows.map(row => track(row, { matched: matchedLine(row.Lyric, keyword) }, false)).filter(Boolean) // 这个接口把要会员的歌也写成免费
    case 'album': return rows.map(album).filter(Boolean)
    case 'artist': return rows.map(artist).filter(Boolean)
    default: return rows.map(row => playlist(row)).filter(Boolean)
  }
}

// matchedLine 从歌词片段里挑出命中的那一句。句子之间是两个空格。
function matchedLine(lyric, keyword) {
  const lines = plain(lyric).split(/\s{2,}|\n/).map(line => line.trim()).filter(Boolean)
  const wanted = keyword.replace(/\s+/g, '').toLowerCase()
  return lines.find(line => line.replace(/\s+/g, '').toLowerCase().includes(wanted)) || lines[0]
}

function search(q) {
  const keyword = text(q.query), type = text(q.type)
  if (!Object.prototype.hasOwnProperty.call(SEARCH_TYPES, type)) throw fail('unsupported', t('no_search', '不支持搜索这种内容'))
  if (!keyword) return { items: [] }
  const [page, size] = pageOf(q, SEARCH_MAX)
  const data = askSearch(type, keyword, page, size)
  return turned(searchItems(data, type, keyword), page, size, int(data.total), list(data.lists).length)
}

// pageOf 读游标「页:每页几条」，没有时从第一页开始。
function pageOf(q, max) { return /^\d+:\d+$/.test(q.cursor) ? q.cursor.split(':').map(Number) : [1, clamp(q.limit, 1, max)] }
// turned 装成一页。got 是上游实际给了几条，和换出来的可能不同。
function turned(items, page, size, total, got) {
  if (!got && (page - 1) * size < total) throw incomplete()
  return { items, next: got > 0 && page * size < total ? page + 1 + ':' + size : undefined, total }
}

const ALL_TYPES = { tracks: 'track', albums: 'album', artists: 'artist', playlists: 'playlist' }
const SOME_MISSING = t('some_missing', '有一部分没有搜到，稍后再试')
function searchAll(q) {
  const keyword = text(q.query)
  if (!keyword) return {}
  const size = clamp(q.limit, 1, 10), result = {}
  let failure = null
  for (const name of Object.keys(ALL_TYPES)) {
    // 四种分四个请求，时间不够或有一种出错时，别的照给。
    if (remaining() < SECOND && Object.keys(result).length) { warning = SOME_MISSING; break }
    try { result[name] = searchItems(askSearch(ALL_TYPES[name], keyword, 1, size), ALL_TYPES[name], keyword) } catch (e) { failure = e }
  }
  if (!Object.keys(result).length) throw failure
  if (failure) warning = SOME_MISSING
  result.best = bestOf(result, keyword)
  return compact(result)
}

function suggest(q) {
  const keyword = text(q.query)
  if (!keyword) return { items: [] }
  const answer = ask('/v2/getSearchTip', { router: 'searchtip.kugou.com', query: { keyword, MusicTipCount: 10, AlbumTipCount: 0, CorrectTipCount: 0, MVTipCount: 0, radiotip: 0 } })
  const words = list(answer.data).flatMap(group => list(group.RecordDatas)).map(row => plain(row.HintInfo)).filter(Boolean)
  return { items: [...new Set(words)].slice(0, 20) }
}

function hot() {
  const groups = list(ask('/api/v3/search/hot_tab', { router: 'msearch.kugou.com', query: { navid: 1, plat: 2 } }).data.list)
  const rows = list((groups.find(group => /热搜/.test(text(group.name))) || groups[0] || {}).keywords)
  return { items: rows.map(row => ({ text: plain(row.keyword) })).filter(item => item.text).slice(0, 30) }
}

// ---- 详情 ----

const OPEN = 'openapi.kugou.com'
const GETTERS = { track: getTrack, album: getAlbum, artist: getArtist, playlist: getPlaylist, chart: getChart, radio: getRadio }
function get(q) {
  const getter = GETTERS[q.ref && q.ref.type]
  if (!getter) throw fail('unsupported', t('unsupported', '不支持这种内容'))
  return getter(q.ref)
}

// rawTracks 按编号批量查歌曲。问几首就回几行，查不到的那行没有 base，不在结果里。行数对不上是回答残缺。
function rawTracks(ids) {
  const wanted = ids.filter(id => /^[1-9]\d{0,15}$/.test(id))
  if (!wanted.length) return []
  const answer = ask('/kmr/v2/audio', { router: OPEN, tid: 238, body: { data: wanted.map(id => ({ entity_id: int(id) })), fields: 'base,album_info,authors.base,audio_info,extra' } })
  const rows = rowsIn(answer.data)
  if (rows.length < wanted.length || rows.some(row => !row)) throw incomplete()
  return rows.filter(row => row.base)
}

// addRights 补上能不能免费听，查歌的接口不给。查不到不要紧，播放时会知道。
function addRights(song) {
  const files = filesOf(song)
  if (!files[FILE_128].hash) return song
  try {
    const goods = list(askRights(files[FILE_128].hash).relate_goods)
    return Object.assign({}, song, { copyright: Object.fromEntries(goods.map(good => ['privilege_' + good.quality, good.privilege])) })
  } catch (e) { return song }
}
function askRights(hash) {
  return list(ask('/v2/get_res_privilege/lite', { router: 'media.store.kugou.com', body: {
    appid: client.id, area_code: 1, behavior: 'play', clientver: client.version, need_hash_offset: 1, relate: 1, support_verify: 1,
    resource: [{ type: 'audio', page_id: 0, hash, album_id: 0 }], qualities: ['128', '320', 'flac', 'high'],
  } }).data)[0] || {}
}

function getTrack(ref) {
  const found = rawTracks([ref.id])[0]
  if (!found) throw fail('not_found', t('song_gone', '这首歌已经下架'))
  const made = track(addRights(found))
  if (!made) throw incomplete()
  const people = found.extra || {}
  const role = (names, name) => plain(names).split(/[、,，;；]/).map(one => ({ name: one.trim(), role: name })).filter(one => one.name)
  return Object.assign(made, { artists: made.artists.concat(role(people.composer, 'composer'), role(people.lyrics, 'lyricist')) })
}

function getTracks(q) {
  const ids = list(q.items).map(item => text(item.id)).filter(Boolean).slice(0, 50)
  const items = tracks(rawTracks(ids))
  const found = new Set(items.map(item => item.ref.id))
  return { items, missing: ids.filter(id => !found.has(id)) }
}

const ALBUM_FIELDS = 'album_id,album_name,publish_date,sizable_cover,intro,language,type,authors,author_name,publish_company'
function getAlbum(ref) {
  const [row] = rowsIn(ask('/kmr/v2/albums', { router: OPEN, tid: 255, body: { data: [{ album_id: ref.id }], is_buy: 0, fields: ALBUM_FIELDS } }).data)
  if (!row) throw incomplete()
  if (!Object.keys(row).length) throw fail('not_found', t('album_gone', '这张专辑已经下架')) // 没有的专辑回一个空的
  const found = album(row)
  if (!found) throw incomplete()
  const songs = albumPage(ref.id, 1, 1)
  return Object.assign(found, compact({ trackCount: int(songs.total) || undefined, discCount: songs.discs }))
}
function albumPage(id, page, size) {
  const answer = ask('/v1/album_audio/lite', { router: OPEN, tid: 255, body: { album_id: id, is_buy: '', page, pagesize: size } })
  const data = answer.data || {}, total = countIn(data.total ?? answer.total)
  return { songs: rowsIn(data.songs, total), total, discs: int(answer.extra && answer.extra.disc_cnt) || undefined }
}

const KNOWN_ARTIST = '3520'
function getArtist(ref) {
  const read = id => artist(mobile('v5/singer/info', { singerid: id }))
  const found = read(ref.id)
  if (found && found.title) return found
  // 编号不对时上游只说「参数不合法」，和它自己出问题分不清。拿一位一定有的歌手再问一次。
  if (read(KNOWN_ARTIST)) throw fail('not_found', t('no_artist', '找不到这位歌手'))
  throw fail('unavailable', t('artist_unavailable', '酷狗音乐现在查不了歌手，稍后再试'))
}

// readPlaylist 读歌单的资料和一页歌。歌单不存在时上游也说成功，data 是空的 {}；别的样子是回答残缺。
function readPlaylist(id, begin, size) {
  const data = ask('/pubsongs/v2/get_other_list_file_nofilt', { query: {
    area_code: 1, begin_idx: begin, plat: 1, type: 1, mode: 1, personal_switch: 1, pagesize: size, global_collection_id: id,
  } }).data
  if (!data || typeof data !== 'object') throw incomplete()
  if (!Object.keys(data).length) throw fail('not_found', t('playlist_gone', '这张歌单已经删除，或者没有公开'))
  if (!data.list_info) throw incomplete()
  return data
}
function getPlaylist(ref) {
  const mine = liteList(ref)
  if (mine) return playlist(Object.assign({}, mine, { global_collection_id: ref.id }), { editable: !isLiked(mine) })
  const found = playlist(readPlaylist(ref.id, 0, 1).list_info)
  if (!found || !found.title) throw incomplete()
  return found
}

function getChart(ref) {
  const data = ask('/ocean/v6/rank/info', { query: { rank_cid: 0, rankid: int(ref.id), with_album_img: 1, zone: '' } }).data || {}
  const found = chart(data)
  if (!found) throw data.timestamp && data.rankid === undefined ? fail('not_found', t('no_chart', '没有这个榜单')) : incomplete() // 没有的榜单只回一个时间
  return found
}

function getRadio(ref) {
  const found = radioGroups().flatMap(group => group.items).find(item => item.ref.id === ref.id)
  if (!found) throw fail('not_found', t('no_radio', '没有这个电台'))
  return found
}

// ---- 子项：专辑里的歌、歌手的专辑这些 ----

// 没有相似歌曲和相似歌手：酷狗的推荐接口不登录时给的是随机的歌，和问的那首没有关系。
const RELATIONS = {
  'album.tracks': albumTracks, 'artist.tracks': artistTracks, 'artist.albums': artistAlbums, 'playlist.tracks': playlistTracks,
  'chart.tracks': chartTracks, 'radio.tracks': radioTracks, 'track.versions': trackVersions,
}
function children(q) {
  const ref = q.ref || {}
  const read = RELATIONS[ref.type + '.' + q.relation]
  if (!read) throw fail('unsupported', t('no_content', '酷狗音乐没有这项内容'))
  return read(ref, q)
}

// 一页最多多少首歌。上游一首的资料有 4 到 7 KB，解析时占的内存是它的几十倍。
const SONG_PAGE = 40

function albumTracks(ref, q) {
  const [page, size] = pageOf(q, SONG_PAGE)
  const data = albumPage(ref.id, page, size)
  if (!data.songs.length && page === 1) getAlbum(ref) // 专辑不存在时也是空的，用详情分辨
  return turned(tracks(data.songs), page, size, data.total, data.songs.length)
}

const ARTIST_SORTS = [option('hot', t('by_hot', '最热')), option('new', t('by_new', '最新'))]
function artistTracks(ref, q) {
  const [page, size] = pageOf(q, 30), order = chosen(q, 'sort', 'hot'), now = Math.floor(Date.now() / SECOND)
  const answer = ask('/kmr/v1/audio_group/author', { base: 'https://openapi.kugou.com', router: OPEN, tid: 220, query: { clienttime: now }, body: {
    appid: client.id, clientver: client.version, mid: identity().mid, clienttime: now, key: stampKey(now), author_id: ref.id, page, pagesize: size, sort: order === 'new' ? 2 : 1, area_code: 'all',
  } })
  // 这里只给歌手的名字。只有一位时就是现在这位，补上编号。
  const total = countIn(answer.total), rows = rowsIn(answer.data, total)
  const items = tracks(rows).map(item => {
    if (item.artists.length === 1 && !item.artists[0].id) item.artists[0].id = ref.id
    return item
  })
  return Object.assign(turned(items, page, size, total, rows.length), { filters: q.cursor ? undefined : [{ key: 'sort', label: t('sort', '排序'), value: order, options: ARTIST_SORTS }] })
}

function artistAlbums(ref, q) {
  const [page, size] = pageOf(q, 30)
  const answer = ask('/kmr/v1/author/albums', { router: OPEN, tid: 36, body: { author_id: ref.id, page, pagesize: size, sort: 1, category: 1, area_code: 'all' } })
  const total = countIn(answer.total), rows = rowsIn(answer.data, total)
  const items = rows.map(album).filter(Boolean).map(item => { delete item.description; return item }) // 简介很长，列表里用不到
  return turned(items, page, size, total, rows.length)
}

function playlistTracks(ref, q) {
  const mine = liteList(ref)
  if (mine) return cloudPage(int(mine.listid), q)
  const begin = int(q.cursor), size = clamp(q.limit, 1, SONG_PAGE)
  const data = readPlaylist(ref.id, begin, size)
  const total = countIn(data.count)
  const rows = rowsIn(data.songs, total)
  if (!rows.length && begin < total) throw incomplete()
  return paged(tracks(rows), begin, size, total)
}

// paged 按偏移翻页。有下架的歌时给的会比要的少，按要了多少算，不然会重复。
function paged(items, begin, size, total) {
  const at = begin + size
  return { items, next: at < total ? String(at) : undefined, total }
}

function chartTracks(ref, q) {
  const [page, size] = pageOf(q, SONG_PAGE), period = chosen(q, 'period', '0')
  if (!/^\d{1,12}$/.test(period)) throw fail('unsupported', t('no_period', '没有这一期'))
  const answer = ask('/openapi/kmr/v2/rank/audio', { tid: 369, body: {
    show_portrait_mv: 0, show_type_total: 1, filter_original_remarks: 1, area_code: 1, page, pagesize: size, rank_cid: int(period), type: 1, rank_id: int(ref.id),
  } })
  const data = answer.data || {}, total = countIn(data.total), rows = rowsIn(data.songlist, total)
  if (!rows.length && page === 1) getChart(ref) // 榜单不存在时也是空的，用详情分辨
  const items = rows.map((row, i) => track(row, placeOf(row, (page - 1) * size + i + 1))).filter(Boolean)
  return Object.assign(turned(items, page, size, total, rows.length), { filters: page > 1 ? undefined : periodFilter(ref.id, period) })
}

// placeOf：last_sort 是上一期的名次，0 是新上榜，不写升降。
function placeOf(row, rank) {
  const last = int(row.business && row.business.last_sort)
  return { rank, rankChange: last ? last - rank : undefined }
}

// periodFilter 列出最近 60 期。上游一次给全部期数，有 300 KB，只留要用的存半天。
const PERIODS = 60
function periodFilter(id, value) {
  const key = 'periods:' + id
  let options = store.get(key)
  if (!options) {
    try {
      const years = list(ask('/ocean/v6/rank/vol', { query: { rank_cid: 0, rankid: int(id), ranktype: 1, type: 0, plat: 2 } }).data.info)
      options = years.flatMap(year => list(year.vols)).slice(0, PERIODS).map(vol => option(vol.volid, text(vol.voltime).slice(0, 10) + ' ' + plain(vol.volname)))
      store.set(key, options, 12 * HOUR / SECOND)
    } catch (e) { return undefined } // 看不了往期不影响看这一期
  }
  if (options.length < 2) return undefined
  const all = [option('0', t('latest', '最新一期'))].concat(options.slice(1))
  if (!all.some(item => item.value === value)) all.push(option(value, t('earlier', '更早的一期')))
  return [{ key: 'period', label: t('period', '期数'), value, options: all }]
}

function radioTracks(ref, q) {
  const size = clamp(q.limit, 1, 20)
  const answer = radio('/v1/app_song_list_offset', { data: [{ fmid: ref.id, fmtype: 2, offset: q.cursor ? int(q.cursor) : -1, size, singername: '' }], get_tracker: 1, uid: 0, area_code: 1 })
  const found = list(answer.data)[0] || {}
  return { items: tracks(found.songs), next: list(found.songs).length ? String(int(found.offset)) : undefined }
}
function radio(path, body) {
  const now = Date.now()
  return ask(path, { router: 'fm.service.kugou.com', body: Object.assign({ appid: client.id, clientver: client.version, clienttime: now, mid: identity().mid, key: stampKey(now) }, body) })
}

function trackVersions(ref, q) {
  const [page, size] = pageOf(q, 30)
  const answer = ask('/v3/album_audio/related', { base: 'https://listkmrp3cdnretry.kugou.com', bare: true, query: {
    album_audio_id: int(ref.id), appid: client.id, clientver: 12329, area_code: 1, page, pagesize: size, show_input: 1, show_type: 0, sort: 1, type: 0, version: 1,
  } })
  return turned(tracks(answer.data).filter(item => item.ref.id !== ref.id), page, size, int(answer.total), list(answer.data).length)
}

// ---- 浏览入口 ----

const NODES = {
  home, charts, playlists: playlistSquare, artists: artistList, albums: newAlbums, tracks: newTracks, radios,
  'my.liked': myLiked, 'my.playlists': myPlaylists, 'my.artists': myArtists, 'my.daily': myDaily,
}
function browse(q) {
  const read = Object.prototype.hasOwnProperty.call(NODES, q.node) && NODES[q.node]
  if (!read) throw fail('unsupported', t('no_entry', '没有这个入口'))
  return read(q)
}

function home() {
  const part = run => { try { return run().items.slice(0, 12) } catch (e) { return [] } } // 少一栏不要紧
  const sections = [
    { title: t('home_playlists', '推荐歌单'), layout: 'cards', items: part(() => playlistSquare({ cursor: '1' })), more: { node: 'playlists' } },
    { title: t('home_songs', '新歌'), layout: 'tracks', items: part(() => newTracks({ limit: 12 })), more: { node: 'tracks' } },
    { title: t('home_albums', '新碟'), layout: 'cards', items: part(() => newAlbums({ limit: 12 })), more: { node: 'albums' } },
  ].filter(section => section.items.length)
  if (!sections.length) throw fail('unavailable', t('home_unreadable', '酷狗音乐的首页读不出来'))
  if (sections.length < 3) warning = t('home_partial', '首页有一部分没有读到')
  return { sections }
}

const CHART_GROUPS = [[1, t('charts_hot', '热门榜')], [2, t('charts_region', '地区榜')], [3, t('charts_special', '特色榜')], [5, t('charts_genre', '曲风榜')], [4, t('charts_global', '全球榜')]]
function charts() {
  const rows = list(ask('/ocean/v6/rank/list', { query: { plat: 2, withsong: 1, parentid: 0 } }).data.info)
  const known = CHART_GROUPS.map(([id]) => id)
  return {
    sections: CHART_GROUPS.concat([[0, t('other', '其他')]]).map(([id, title]) => ({
      title, layout: 'cards', items: rows.filter(row => id ? int(row.classify) === id : !known.includes(int(row.classify))).map(chart).filter(Boolean),
    })).filter(section => section.items.length),
  }
}

// 歌单广场：分类很少变，和第一页一起取。
function playlistSquare(q) {
  const page = Math.max(int(q.cursor), 1), category = chosen(q, 'category', '0'), now = Math.floor(Date.now() / SECOND)
  const data = ask('/v2/special_recommend', { router: 'specialrec.service.kugou.com', body: {
    appid: client.id, mid: identity().mid, clientver: client.version, platform: 'android', clienttime: now, userid: 0, module_id: 1, page, pagesize: clamp(q.limit, 10, 30), key: stampKey(now),
    special_recommend: { withtag: 1, withsong: 0, sort: 1, ugc: 1, is_selected: 0, withrecommend: 1, area_code: 1, categoryid: int(category) }, req_multi: 1, retrun_min: 5, return_special_falg: 1,
  } }).data || {}
  const rows = list(data.special_list)
  if (!rows.length && int(data.has_next)) throw incomplete()
  return { items: rows.map(row => playlist(row)).filter(Boolean), next: rows.length && int(data.has_next) ? String(page + 1) : undefined, filters: q.cursor ? undefined : categoryFilter(category) }
}
function categoryFilter(value) {
  try {
    const groups = list(ask('/pubsongs/v1/get_tags_by_type', { body: { tag_type: 'collection', tag_id: 0, source: 3 } }).data)
    return [{ key: 'category', label: t('category', '分类'), value, options: [option(0, t('recommended', '推荐'))].concat(groups.flatMap(group => list(group.son)).map(tag => option(tag.tag_id, plain(tag.tag_name)))) }]
  } catch (e) { return undefined }
}

const ARTIST_AREAS = [option('0', t('all', '全部')), option('1', t('chinese', '华语')), option('7', t('cantonese', '粤语')), option('8', t('hokkien', '闽南语')), option('2', t('western', '欧美')), option('5', t('japan', '日本')), option('6', t('korea', '韩国')), option('4', t('other', '其他'))]
const ARTIST_SEXES = [option('0', t('all', '全部')), option('1', t('male', '男')), option('2', t('female', '女')), option('3', t('group', '组合'))]
function artistList(q) {
  const [page, size] = pageOf(q, 60), area = chosen(q, 'area', '0'), sex = chosen(q, 'sex', '0')
  const data = mobile('v5/singer/list', { version: 9108, showtype: 1, plat: 0, sextype: int(sex), sort: 1, page, pagesize: size, type: int(area), musician: 0 })
  const rows = list(data.info).map(row => ({ singerid: row.singerid, singername: row.singername, imgurl: row.imgurl })) // 别的字段在列表里都是 0
  return Object.assign(turned(rows.map(artist).filter(Boolean), page, size, int(data.total), rows.length), {
    filters: q.cursor ? undefined : [{ key: 'area', label: t('area', '地区'), value: area, options: ARTIST_AREAS }, { key: 'sex', label: t('sex', '性别'), value: sex, options: ARTIST_SEXES }],
  })
}

const ALBUM_AREAS = [option('1', t('chinese', '华语')), option('2', t('western', '欧美')), option('5', t('japan', '日本')), option('4', t('korea', '韩国'))]
function newAlbums(q) {
  const [page, size] = pageOf(q, 60), area = chosen(q, 'area', '1')
  const data = mobile('v3/album/list', { version: 9108, plat: 0, page, pagesize: size, withsong: 0, type: int(area) })
  return Object.assign(turned(list(data.info).map(album).filter(Boolean), page, size, int(data.total), list(data.info).length),
    { filters: q.cursor ? undefined : [{ key: 'area', label: t('area', '地区'), value: area, options: ALBUM_AREAS }] })
}

const SONG_AREAS = [option('0', t('all', '全部')), option('21608', t('chinese', '华语')), option('28', t('western', '欧美')), option('24047', t('japan', '日本')), option('24045', t('korea', '韩国'))]
function newTracks(q) {
  const [page, size] = pageOf(q, SONG_PAGE), area = chosen(q, 'area', '0')
  const answer = ask('/musicadservice/container/v1/newsong_publish', { body: { show_video: 0, filter_original_remarks: 1, user_id: 0, page, pagesize: size, rank_id: int(area), area_code: '1' } })
  return Object.assign(turned(tracks(answer.data), page, size, int(answer.total), list(answer.data).length),
    { filters: q.cursor ? undefined : [{ key: 'area', label: t('area', '地区'), value: area, options: SONG_AREAS }] })
}

function radioGroups() {
  const rows = rowsIn(radio('/v1/rcmd_list', { rcmdsongcount: 0, level: 0, area_code: 1, get_tracker: 0, uid: 0 }).data)
  const groups = new Map()
  for (const row of rows) {
    if (int(row.fmtype) !== 2 || !int(row.fmid)) continue
    const title = plain(row.classname) || t('radio', '电台')
    if (!groups.has(title)) groups.set(title, [])
    groups.get(title).push(compact({ ref: { type: 'radio', id: String(int(row.fmid)) }, title: plain(row.fmname), subtitle: plain(row.description), cover: radioCover(row.imgurl) }))
  }
  return [...groups].map(([title, items]) => ({ title, layout: 'cards', items }))
}
// 电台封面只有这几种尺寸，没有 720。
function radioCover(address) {
  const template = https(address)
  return template.includes('{size}') ? { url: template.replace('{size}', USUAL_SIZE), template, sizes: [150, 240, 400] } : undefined
}
function radios() { return { sections: radioGroups() } }

// ---- 账号自己的内容 ----
//
// 「我喜欢」在酷狗里也是一张歌单，和自己建的、收藏的歌单一起给。

const CLOUD = 'cloudlist.service.kugou.com'
const MINE = { login: true }
const LIKED_NAME = '我喜欢', LIKED_KIND = 2 // is_def：1 是默认收藏，2 是我喜欢

// rowsOf 从回答里取出列表。这几个接口的列表字段名不统一。一个都没有、也没写明总数是 0 的，是回答残缺。
function rowsOf(data) {
  if (Array.isArray(data)) return data
  const found = data && typeof data === 'object' ? data : {}
  const rows = [found.info, found.songs, found.lists, found.list, found.song_list].find(Array.isArray)
  if (!rows && found.count !== 0 && found.total !== 0) throw incomplete()
  return rows || []
}

const LISTS_PAGE = 100, LISTS_MAX = 5
let listsNow = null, listsCut = false // listsCut：歌单太多，没有读完。这时找不到不等于没有
function myLists() {
  if (listsNow) return listsNow
  const rows = []
  for (let page = 1; page <= LISTS_MAX; page++) {
    const data = ask('/v7/get_all_list', Object.assign({ router: CLOUD, query: { plat: 1 }, body: { userid: int(account().id), token: account().token, total_ver: 979, type: 2, page, pagesize: LISTS_PAGE } }, MINE)).data
    const got = rowsOf(data)
    rows.push(...got)
    const total = int(first(data.count, data.total))
    if (got.length < LISTS_PAGE && (rows.length < total || data.has_more || int(data.has_next))) throw incomplete()
    listsCut = total ? rows.length < total : got.length >= LISTS_PAGE
    if (!listsCut) break
  }
  listsNow = rows
  return rows
}
function isMine(row) { return text(row.list_create_userid) === account().id && int(row.type) === 0 }
function isLiked(row) { return isMine(row) && (int(row.is_def) === LIKED_KIND || plain(row.name) === LIKED_NAME) }
// gidOf 有的只写了建的人和目录编号，拼出来是一样的。
function gidOf(row) { return text(first(row.list_create_gid, row.global_collection_id)) || 'collection_3_' + text(row.list_create_userid) + '_' + int(row.list_create_listid) + '_0' }

// 只凭当前账号返回的目录认自己的私密歌单。不信任链接或缓存里的本地目录号。
function liteList(ref) {
  if (client !== LITE || !signedIn || !text(ref.id).startsWith('collection_3_' + account().id + '_')) return null
  return myLists().find(row => isMine(row) && int(row.listid) > 0 && gidOf(row) === ref.id)
}

function likedList() {
  const found = myLists().find(isLiked)
  if (!found) throw fail('unavailable', t('no_liked', '在酷狗音乐账号里找不到「我喜欢」'))
  return int(found.listid)
}
// likedForWrite 给收藏和取消收藏用，只认系统标志，不看名字：账号里可能另有一张同名的普通歌单，认错了会改到它。
function likedForWrite() {
  const found = myLists().filter(row => isMine(row) && int(row.is_def) === LIKED_KIND)
  if (found.length !== 1 || !int(found[0].listid)) throw fail('unavailable', t('which_liked', '分不清账号里哪一张是「我喜欢」，没有改动'))
  return int(found[0].listid)
}

// cloudSongs 读自己歌单里的一页歌。目录编号只在自己的账号里有用。
function cloudSongs(listid, page, size) {
  const answer = ask('/v4/get_list_all_file_v3', Object.assign({ router: CLOUD, body: {
    listid, userid: int(account().id), type: 0, page, pagesize: size, area_code: 1, allplatform: 1, show_cover: 1, token: account().token,
  } }, MINE))
  const data = answer.data || {}
  return { songs: rowsOf(data), total: int(first(data.count, data.total, answer.total)) }
}

function myLiked(q) { return cloudPage(likedList(), q) }

function cloudPage(listid, q) {
  const [page, size] = pageOf(q, SONG_PAGE)
  const data = cloudSongs(listid, page, size)
  return turned(tracks(data.songs), page, size, data.total || (data.songs.length < size ? 0 : Infinity), data.songs.length)
}

function myPlaylists() {
  const make = (row, editable) => playlist(Object.assign({}, row, { global_collection_id: gidOf(row) }), { editable, hint: JSON.stringify({ l: int(row.listid) }) })
  const rows = myLists().filter(row => !isLiked(row))
  if (listsCut) throw incomplete()
  return {
    sections: [
      { title: t('mine_created', '我建的'), layout: 'cards', items: rows.filter(isMine).map(row => make(row, true)).filter(Boolean) },
      { title: t('mine_saved', '我收藏的'), layout: 'cards', items: rows.filter(row => !isMine(row) && int(row.source) !== ALBUM_SOURCE).map(row => make(row)).filter(Boolean) },
    ].filter(section => section.items.length),
  }
}
const ALBUM_SOURCE = 2 // 收藏的专辑也在同一份列表里，不是歌单

function follows() {
  const now = Math.floor(Date.now() / SECOND)
  const data = ask('/v4/follow_list', Object.assign({ router: 'relationuser.kugou.com', query: { plat: 1 }, body: {
    merge: 2, need_iden_type: 1, ext_params: 'k_pic,jumptype,singerid,score', userid: int(account().id), type: 0, id_type: 0, p: rsaPlain(JSON.stringify({ clienttime: now, token: account().token })).toUpperCase(),
  } }, MINE)).data
  const rows = rowsOf(data)
  if (data.has_more || int(data.has_next) || rows.length < int(first(data.count, data.total))) throw incomplete()
  return rows
}
function myArtists() {
  const items = follows().filter(row => int(row.singerid)).map(row => artist({ singerid: row.singerid, singername: first(row.singername, row.nickname, row.name), imgurl: first(row.pic, row.k_pic, row.imgurl) })).filter(Boolean)
  return { items, total: items.length }
}

function myDaily() {
  const answer = ask('/everyday_song_recommend', Object.assign({ router: 'everydayrec.service.kugou.com', query: { platform: 'ios' }, body: '{}' }, MINE))
  const items = tracks(rowsOf(answer.data))
  return { items, total: items.length }
}

// ---- 播放地址 ----
//
// 每种音质要单独问一次。只问想要的那一档，不行再往下；下载不了时 FYMS 会带着 exclude 再来。

const QUALITIES = [
  { key: 'hires', tier: 'hires', label: 'Hi-Res', quality: 'high', file: FILE_HIRES },
  { key: 'flac', tier: 'lossless', label: t('lossless', '无损'), quality: 'flac', file: FILE_FLAC },
  { key: 'mp3_320', tier: 'high', label: 'MP3 320k', quality: '320', file: FILE_320 },
  { key: 'mp3_128', tier: 'standard', label: 'MP3 128k', quality: '128', file: FILE_128 },
]
const LOWEST = QUALITIES[QUALITIES.length - 1]
const PREVIEW_KEY = 'preview'
const NO_FILE = 35104 // 没有这个文件编号
// 普通格式。别的（kgm、mflac 这些）是加密的，不取。
const FORMATS = { mp3: ['mp3', 'mp3'], flac: ['flac', 'flac'], ogg: ['ogg', 'vorbis'], m4a: ['mp4', 'aac'] }

function resolve(q) {
  const ref = q.ref || {}
  if (ref.type !== 'track' || !ref.id) throw fail('unsupported', t('songs_only', '只能播放歌曲'))
  let song = readHint(q.hint), fresh = ''
  const renew = () => {
    const found = rawTracks([ref.id])[0]
    if (!found) throw fail('not_found', t('song_gone', '这首歌已经下架'))
    fresh = hintOf(filesOf(addRights(found)), found.base.album_id, durationOf(found)) || '{}'
    song = readHint(fresh)
  }
  if (!list(song.h).some(Boolean)) renew()
  ready()
  let found = askQualities(ref, song, q)
  // hint 可能是旧的，文件换过编号。查一次新的再问。
  if (found.missing && !fresh) {
    renew()
    found = askQualities(ref, song, q)
  }
  const result = { variants: found.variants, available: availableOf(song, found) }
  if (!found.variants.length) result.denied = deniedReason(found)
  const excluded = list(q.exclude).map(text)
  if (!found.variants.length && !found.missing && song.h[FILE_128] && !excluded.includes(PREVIEW_KEY)) {
    const preview = askPreview(ref, song)
    if (preview) result.variants.push(preview)
  }
  if (fresh) result.hint = fresh
  return result
}

function askQualities(ref, song, q) {
  const limit = Math.max(TIER_ORDER.indexOf(text(q.tier)), 0), excluded = list(q.exclude).map(text)
  const has = quality => song.h[quality.file] && !excluded.includes(quality.key)
  let wanted = QUALITIES.filter(quality => has(quality) && TIER_ORDER.indexOf(quality.tier) <= limit)
  if (!wanted.length) wanted = QUALITIES.filter(has).slice(-1) // 没有不超过想要的，就给最低的
  // 没登录时只有标着免费的才给，别的不用去问。
  if (!signedIn) wanted = wanted.filter(quality => rightOf(song, quality) === 0 || quality === LOWEST && rightOf(song, quality) !== MEMBERS_ONLY)
  const state = { variants: [], granted: null, missing: false, reasons: [] }
  let missing = 0, asked = 0
  for (let i = 0; i < wanted.length; i++) {
    const quality = wanted[i]
    const answer = askAddress(ref, song, quality, false)
    asked++
    if (codeOf(answer) === NO_FILE) { missing++; continue }
    const actual = client === LITE ? returnedQuality(answer, quality, song) : quality
    const made = actual && !excluded.includes(actual.key) && variant(answer, actual, song)
    if (made) {
      state.variants.push(made)
      state.granted = actual
      return state
    }
    state.reasons.push(...list(answer.fail_process).map(text))
    // 正式版沿用原来的降档规则。概念版每档单独判断。
    if (client !== LITE && quality !== LOWEST && quality.key !== 'hires' && wanted.includes(LOWEST)) i = wanted.length - 2
  }
  state.missing = asked > 0 && missing === asked
  if (!asked && QUALITIES.some(has)) state.reasons.push('pkg') // 有文件，只是没登录不用去问
  return state
}
function rightOf(song, quality) {
  const right = list(song.p)[quality.file]
  return right === undefined || right < 0 ? undefined : right
}

// 播放页的编号是客户端固定写的。
const PLAY_PAGE = { page_id: 151369488, ppage_id: '463467626,350369493,788954147', module: '' }
const LITE_PAGE = { page_id: 967177915, ppage_id: '356753938,823673182,967485191', module: '' }
function askAddress(ref, song, quality, freePart) {
  const hash = song.h[quality.file], login = !!signedIn, own = identity()
  const answer = ask('/v5/url', { router: 'trackercdn.kugou.com', bucket: 'play', login, codes: [NO_FILE], query: Object.assign({
    album_id: int(song.b), area_code: 1, hash, ssa_flag: 'is_fromtrack', version: 11430, clientver: 11430, quality: quality.quality, album_audio_id: int(ref.id),
    behavior: 'play', pid: client === LITE ? 411 : 2, cmd: 26, pidversion: 3001, IsFreePart: freePart ? 1 : 0, cdnBackup: 1,
    key: crypto.md5(hash + client.playSalt + client.id + own.mid + (login ? account().id : 0)),
  }, client === LITE ? LITE_PAGE : PLAY_PAGE) })
  return answer
}

// 概念版逐档看实际返回的文件。即使请求整首，也不能把试听当作整首缓存。
function returnedQuality(answer, requested, song) {
  const part = answer.hash_offset || {}
  if (int(part.end_ms) > int(part.start_ms)) return null
  const hash = text(answer.hash).toLowerCase()
  const match = hash && QUALITIES.find(item => song.h[item.file] === hash)
  if (match && match.file > requested.file) return null
  const ext = text(answer.extName).toLowerCase()
  if (ext === 'flac') {
    const quality = match || requested
    if (quality.file < FILE_FLAC || (hash && !match)) return null
    return quality
  }
  if (ext !== 'mp3') return null
  const rate = int(answer.bitRate)
  const kbps = rate > 1000 ? rate / 1000 : rate
  if (kbps) {
    if (kbps < 300) return LOWEST
    return requested === LOWEST ? null : QUALITIES.find(item => item.file === FILE_320)
  }
  const quality = match || requested
  return quality.file <= FILE_320 ? quality : null
}

// addressOf 挑第一个地址，前面几个是同一份文件的不同线路。
function addressOf(answer) { return https(list(answer.url).concat(list(answer.backupUrl)).find(address => /^https?:\/\//i.test(text(address)))) }

// 地址管多久酷狗没有写明。实测取到以后 60 分钟还能读，更久的没有测，就按 1 小时算。
const ADDRESS_LIFE = HOUR

function variant(answer, quality, song) {
  const url = int(answer.status) === 1 ? addressOf(answer) : ''
  const format = FORMATS[text(answer.extName).toLowerCase()]
  if (!url || !format) return null
  return compact({
    key: quality.key, tier: quality.tier, label: quality.label, url, expiresAt: Date.now() + ADDRESS_LIFE, delivery: { direct: false },
    media: compact({ container: format[0], codec: format[1], bitrate: int(answer.bitRate) || undefined, channels: 2, size: int(answer.fileSize) || undefined, durationMs: int(song.d) || int(answer.timeLength) * SECOND || undefined }),
    cache: AUDIO_CACHE,
  })
}

// askPreview 取官方试听。上游写的大小和时长是整首的，实际给的那一段要看 hash_offset。
function askPreview(ref, song) {
  const answer = askAddress(ref, song, LOWEST, true)
  const made = variant(answer, LOWEST, song), part = answer.hash_offset || {}
  const begin = int(part.start_ms), end = int(part.end_ms)
  if (!made || end <= begin) return null
  delete made.cache
  return Object.assign(made, {
    key: PREVIEW_KEY, label: t('preview', '试听片段'), preview: { startMs: begin, durationMs: end - begin },
    media: Object.assign(made.media, { size: int(part.end_byte) - int(part.start_byte) + 1, durationMs: end - begin }),
  })
}

// 两版会员不互通。概念版只列这次取到了整首的档位，不凭会员名称推断。
function availableOf(song, found) {
  if (!found.granted) return []
  if (client === LITE) {
    const { key, tier, label, media } = found.variants[0]
    return [compact({ key, tier, label, size: media.size })]
  }
  const top = QUALITIES.indexOf(found.granted), member = signedIn && store.get(memberKey())
  return QUALITIES.filter((quality, i) => song.h[quality.file] && (i >= top || member && quality.key !== 'hires' || rightOf(song, quality) === 0))
    .map(quality => compact({ key: quality.key, tier: quality.tier, label: quality.label, size: int(list(song.s)[quality.file]) || undefined }))
}

function deniedReason(found) {
  if (found.missing) return { reason: 'removed', message: t('song_gone', '这首歌已经下架') }
  const reasons = found.reasons
  if (!reasons.length) return { reason: 'other', message: client === LITE ? t('lite_no_address', '酷狗概念版没有返回可直接播放的完整音频') : t('no_address', '酷狗音乐没有给出这首歌的播放地址，可能是版权或地区限制') }
  if (!signedIn) return { reason: 'account', message: t('need_member', '这首歌要登录有会员的酷狗音乐账号才能听') }
  if (reasons.includes('buy') && !reasons.includes('pkg')) return { reason: 'purchase', message: t('purchase', '这首歌要在酷狗音乐单独购买才能听') }
  return { reason: 'vip', message: client === LITE ? t('lite_no_right', '当前概念版账号没有这首歌的完整播放权限') : t('vip', '这首歌要开通酷狗音乐会员才能听') }
}

// ---- 歌词 ----

const LYRIC_AGENT = { 'User-Agent': 'KuGou2012-9020-ExpandSearchManager' }
const KRC_KEY = [0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47, 0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e, 0x69]
const KRC_HEAD = 4 // 开头「krc1」四个字节

function lyrics(q) {
  const ref = q.ref || {}
  if (ref.type !== 'track') throw fail('unsupported', t('lyrics_songs_only', '只有歌曲才有歌词'))
  let song = readHint(q.hint)
  if (!list(song.h)[FILE_128]) {
    const found = rawTracks([ref.id])[0]
    if (!found) throw fail('not_found', t('song_gone', '这首歌已经下架'))
    song = readHint(hintOf(filesOf(found), 0, durationOf(found)))
  }
  const hash = list(song.h).find(Boolean)
  if (!hash) return { documents: [] }
  const found = read('https://lyrics.kugou.com/search?' + form({ ver: 1, man: 'yes', client: 'pc', keyword: '', hash, timelength: int(song.d), lrctxt: 1 }), { headers: LYRIC_AGENT })
  const candidate = pickLyric(list(found.candidates), int(song.d))
  if (!candidate) return { documents: [] }
  const krc = int(candidate.krctype) === 1 && int(candidate.contenttype) !== 1
  const file = read('https://lyrics.kugou.com/download?' + form({ ver: 1, client: 'pc', id: candidate.id, accesskey: candidate.accesskey, fmt: krc ? 'krc' : 'lrc', charset: 'utf8' }), { headers: LYRIC_AGENT })
  if (!text(file.content)) return { documents: [] }
  return text(file.fmt) === 'krc' ? readKRC(openKRC(file.content)) : readLRC(bytes.toText(bytes.fromBase64(file.content)))
}

// pickLyric 上游按把握排好了，取第一个；时长差得多的可能是别的版本，后面有对得上的就换。
const SAME_LENGTH = 3 * SECOND
function pickLyric(candidates, duration) {
  const usable = candidates.filter(item => item && item.id && item.accesskey)
  return duration && usable.find(item => Math.abs(int(item.duration) - duration) <= SAME_LENGTH) || usable[0]
}

function openKRC(content) {
  const data = bytes.fromBase64(content).slice(KRC_HEAD)
  for (let i = 0; i < data.length; i++) data[i] ^= KRC_KEY[i % KRC_KEY.length]
  try { return bytes.toText(compress.inflate(data, 'zlib')) } catch (e) { throw fail('unavailable', t('lyrics_unreadable', '酷狗音乐的歌词解不开，可能换了格式')) }
}

function readLRC(content) {
  if (INSTRUMENTAL.test(content.slice(0, 2000))) return { documents: [], instrumental: true }
  const lrc = cleanLRC(content)
  return { documents: lrc ? [{ role: 'original', lang: languageOf(lrc), timing: /^\[\d+:\d+/m.test(lrc) ? 'line' : 'none', lrc }] : [] }
}

function readKRC(content) {
  const lines = krcLines(content)
  if (lines.length < 8 && INSTRUMENTAL.test(lines.map(line => line.text).join('\n'))) return { documents: [], instrumental: true }
  if (!lines.some(line => line.text)) return { documents: [] }
  const lang = languageOf(lines.map(line => line.text).join('\n'))
  const shift = int((/^\[offset:\s*(-?\d+)\]/m.exec(content) || [])[1]) // 正数是歌词要早一点出现
  const make = (role, code, made) => compact({ role, lang: code, timing: role === 'original' ? 'word' : 'line', lines: made, offsetMs: shift ? -shift : undefined })
  const documents = [make('original', lang, lines.filter(line => line.text))]
  // 翻译和罗马音在 [language:…] 里，和歌词一行对一行。
  const extra = parseJSON(decoded((/^\[language:([\w=+/]+)\]/m.exec(content) || [])[1])) || {}
  for (const part of list(extra.content)) {
    const roman = int(part.type) === 0
    const made = lines.map((line, i) => ({ startMs: line.startMs, endMs: line.endMs, text: list(list(part.lyricContent)[i]).join(roman ? ' ' : '').replace(/\s+/g, ' ').trim() })).filter(line => line.text)
    if (made.length) documents.push(roman ? make('romanization', (lang || 'und') + '-Latn', made) : make('translation', 'zh', made))
  }
  return { documents }
}
function decoded(value) { return value ? bytes.toText(bytes.fromBase64(value)) : '' }

// ---- 粘贴链接 ----

const MAX_HOPS = 5
function parseLink(q) {
  let address = linkIn(q.url)
  for (let hop = 0; address && hop < MAX_HOPS; hop++) {
    if (!isOurs(hostOf(address))) return null
    const found = readLink(address)
    if (found) return { ref: found }
    // 手机网页的歌单页里没有编号，电脑网页的有。
    const special = /\/plist\/list\/(\d+)/.exec(pathOf(address))
    if (special) address = 'https://www.kugou.com/yy/special/single/' + special[1] + '.html'
    // 短链接和分享页：自己一跳一跳跟，每一跳都要还在 kugou.com 里。
    const response = http.fetch(https(address), { headers: { 'User-Agent': WEB_AGENT }, redirect: 'manual', timeoutMs: timeout(5 * SECOND, NAME) })
    const next = text(response.headers.Location)
    if (!next) return response.status === 200 ? refIn(response.body) : null
    address = url.resolve(address, next)
  }
  return null
}
function isOurs(host) { return host === 'kugou.com' || host.endsWith('.kugou.com') }

// readLink 从网址里认出类型和编号，认不出返回 null。
function readLink(address) {
  const path = pathOf(address), values = query(address)
  const collection = /collection_\d+_\d+_\d+_\d+/.exec(address), packed = /gcid_[0-9a-z]+/i.exec(address)
  if (collection) return { type: 'playlist', id: collection[0] }
  if (packed) return openGcid(packed[0])
  const plainId = /\/(album|singer)\/(\d+)\.html$/.exec(path) || /\/(album|singer)\/info\/(\w+)\/?$/.exec(path)
  if (plainId) return numbered(plainId[1] === 'album' ? 'album' : 'artist', path.includes('/info/') ? unpack(plainId[2]) : plainId[2])
  const song = /\/mixsong\/(\w+)\.html$/.exec(path)
  if (song) return numbered('track', unpack(song[1]))
  const rank = /\/yy\/rank\/home\/\d+-(\d+)\.html$/.exec(path)
  if (rank) return numbered('chart', rank[1])
  const mixed = values.album_audio_id || values.mixsongid || values.mixSongId
  if (int(mixed)) return numbered('track', mixed)
  if (/^[0-9a-f]{32}$/i.test(text(values.hash))) return numbered('track', askRights(values.hash).album_audio_id)
  return null
}
function numbered(type, id) { return /^[1-9]\d{0,15}$/.test(text(id)) ? { type, id: text(id) } : null }

// unpack：网页地址里的编号是 36 进制，最后两位是校验。
function unpack(value) { return parseInt(text(value).toLowerCase().slice(0, -2), 36) }

// openGcid 把网页歌单的编号换成我们用的那种。
function openGcid(value) {
  ready()
  const answer = ask('/v1/songlist/batch_decode', { base: 'https://t.kugou.com', body: { ret_info: 1, data: [{ id: value, id_type: 2 }] }, headers: { Referer: 'https://m.kugou.com/' } })
  const found = list(answer.data && answer.data.list)[0] || {}
  return COLLECTION.test(text(found.global_collection_id)) ? { type: 'playlist', id: found.global_collection_id } : null
}

// refIn 从分享页的内容里找编号。
function refIn(body) {
  const collection = /collection_\d+_\d+_\d+_\d+/.exec(body)
  if (collection) return { ref: { type: 'playlist', id: collection[0] } }
  const song = /["']?(?:mixsongid|album_audio_id)["']?\s*[:=]\s*["']?([1-9]\d*)/i.exec(body)
  if (song) return { ref: { type: 'track', id: song[1] } }
  const packed = /gcid_[0-9a-z]+/i.exec(body)
  const found = packed && openGcid(packed[0])
  return found ? { ref: found } : null
}

// ---- 写操作：收藏和自己的歌单 ----
//
// 只由用户点击触发。这里不重试：超时不代表没做成，由 FYMS 读一次再决定。

const AREA = 'gztx'
const FAVORITES = { track: favoriteTracks, artist: favoriteArtists, playlist: favoritePlaylists }

function targets(q, max) { return list(q.items).filter(item => item.ref && item.ref.id).slice(0, max) }
function idsOf(items) { return items.map(item => text(item.ref.id)) }

function favorite(q) {
  const items = targets(q, 50)
  if (!items.length) return { done: [] }
  const write = FAVORITES[items[0].ref.type]
  if (!write || items.some(item => item.ref.type !== items[0].ref.type)) throw fail('unsupported', t('no_favorite', '不支持收藏这种内容'))
  return write(items, !!q.on)
}

// change 发一个写请求。对方不接受时说清楚，登录过期照常抛出去。
function change(path, options) {
  try {
    return ask(path, Object.assign({ bucket: 'write' }, options, MINE))
  } catch (e) {
    if (e.code === 'unavailable' && e.upstream !== undefined) throw fail('forbidden', t('refused_change', '酷狗音乐没有接受这次修改（代码 {code}）', { code: e.upstream }))
    throw e
  }
}
function result(done, failed) { return failed.length ? { done, failed } : { done } }

function favoriteTracks(items, on) { return on ? addSongs(likedForWrite(), items) : removeSongs(likedForWrite(), items) }

// addSongs 往自己的歌单里加歌。要歌名和 128k 的文件编号，一起查一次。
function addSongs(listid, items) {
  const found = new Map(rawTracks(idsOf(items)).map(song => [text(song.base.album_audio_id), song]))
  const done = idsOf(items).filter(id => found.has(id) && filesOf(found.get(id))[FILE_128].hash)
  const failed = idsOf(items).filter(id => !done.includes(id)).map(id => ({ id, message: t('song_gone', '这首歌已经下架') }))
  if (done.length) {
    const now = Math.floor(Date.now() / SECOND)
    change('/cloudlist.service/v6/add_song', { query: { last_time: now, last_area: AREA }, body: {
      userid: int(account().id), token: account().token, listid, list_ver: 0, type: 0, slow_upload: 1, scene: 'false;null',
      data: done.map(id => {
        const { base } = found.get(id), file = filesOf(found.get(id))[FILE_128]
        return { number: 1, name: plain(base.author_name) + ' - ' + plain(base.songname), hash: file.hash, size: file.size, sort: 0, timelen: 0, bitrate: 0, album_id: int(base.album_id), mixsongid: int(id) }
      }),
    } })
  }
  return result(done, failed)
}

// lastPage 看自己的歌单读完了没有。总数说后面还有、这一页却是空的，是回答残缺。
function lastPage(songs, page, total) {
  if (!songs.length && (page - 1) * 100 < total) throw incomplete()
  return songs.length < 100 && page * 100 >= total
}

// removeSongs 从自己的歌单里删歌。删歌认的是歌在这张歌单里的编号，别处给的不能用，所以每次重新读这张歌单来找。
function removeSongs(listid, items) {
  const wanted = new Set(idsOf(items)), found = new Map()
  let finished = false
  for (let page = 1; found.size < wanted.size && !finished; page++) {
    if (remaining() < 2 * SECOND) break
    const { songs, total } = cloudSongs(listid, page, 100)
    for (const song of songs) {
      const id = text(first(song.mixsongid, song.album_audio_id, song.add_mixsongid))
      if (wanted.has(id) && int(song.fileid)) found.set(id, int(song.fileid))
    }
    finished = lastPage(songs, page, total)
  }
  const done = [...found.keys()]
  if (done.length) {
    change('/v4/delete_songs', { router: CLOUD, body: { listid, userid: int(account().id), data: done.map(id => ({ fileid: found.get(id) })), type: 0, token: account().token, list_ver: 0 } })
  }
  const left = [...wanted].filter(id => !found.has(id))
  if (finished) return { done: done.concat(left) } // 整张读完都没有，已经是删掉的样子了
  return result(done, left.map(id => ({ id, message: t('playlist_long', '歌单太长，没有找到这首歌，请再试一次') })))
}

function favoriteArtists(items, on) {
  return oneByOne(idsOf(items), id => {
    const now = Math.floor(Date.now() / SECOND), { key, hex } = locked({ singerid: int(id), token: account().token })
    change('/followservice/v3/' + (on ? 'follow_singer' : 'unfollow_singer'), { query: { clienttime: now }, body: {
      plat: 0, userid: int(account().id), singerid: int(id), source: 7, p: rsaEncrypt(JSON.stringify({ clienttime: now, key })), params: hex,
    } })
  })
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
  return result(done, failed)
}

// locked 用临时密钥加密一段内容，密钥另外用 RSA 传过去。given 是固定的密钥和 IV。
function locked(content, given) {
  const key = given ? '' : randomWord(16), secret = given ? given[0] : crypto.md5(key), iv = given ? given[1] : secret.slice(16)
  return { key, hex: bytes.toHex(crypto.encrypt('aes-cbc', bytes.fromText(secret), bytes.fromText(iv), bytes.fromText(JSON.stringify(content)))) }
}
function unlocked(hex, key) {
  const secret = crypto.md5(key)
  return bytes.toText(crypto.decrypt('aes-cbc', bytes.fromText(secret), bytes.fromText(secret.slice(16)), bytes.fromHex(hex)))
}

function favoritePlaylists(items, on) {
  return oneByOne(idsOf(items), id => {
    const mine = myLists().find(row => gidOf(row) === id)
    if (mine && isMine(mine)) throw fail('forbidden', t('own_playlist', '这是你自己建的歌单'))
    if (!mine && listsCut) throw fail('forbidden', t('too_many_lists', '账号里的歌单太多，查不清这一张收藏了没有，没有改动'))
    if (on && !mine) addList(playlist(readPlaylist(id, 0, 1).list_info).title, id)
    if (!on && mine) dropList(int(mine.listid))
  })
}

// addList 建一张歌单，source 有值时是收藏别人的那一张。
function addList(name, source) {
  const now = Math.floor(Date.now() / SECOND), [, , user, dir] = text(source).split('_')
  listsNow = null
  return change('/cloudlist.service/v5/add_list', { query: { last_time: now, last_area: AREA }, body: {
    userid: int(account().id), token: account().token, total_ver: 0, name, type: source ? 1 : 0, source: 1, is_pri: 0,
    list_create_userid: source ? int(user) : undefined, list_create_listid: source ? int(dir) : undefined, list_create_gid: text(source), from_shupinmv: 0,
  } })
}

function dropList(listid) {
  if (!signedIn) throw fail('auth_required', t('not_signed_in', '还没有登录酷狗音乐'))
  const now = Math.floor(Date.now() / SECOND)
  const { response, open } = sealed(GATEWAY + '/v2/delete_list', {
    query: { clienttime: now, key: stampKey(now), last_area: AREA, last_time: now }, body: { listid, total_ver: 0, type: 1 }, secret: randomWord(6),
    who: { uid: account().id, token: account().token }, own: identity(), router: CLOUD, upper: true, bucket: 'write',
  })
  const answer = open(), code = codeOf(answer)
  if (NOT_LOGGED.includes(code)) throw fail('auth_expired', t('login_expired', '酷狗音乐的登录过期了'))
  if (response.status !== 200 || int(answer.status) !== 1) throw fail('forbidden', t('refused_change', '酷狗音乐没有接受这次修改（代码 {code}）', { code }))
  listsNow = null
}

function isFavorite(q) {
  const items = targets(q, 50)
  if (!items.length) return { ids: [] }
  const ids = idsOf(items)
  switch (items[0].ref.type) {
    case 'track': {
      const { saved, finished } = likedIndex()
      if (!finished && ids.some(id => !saved.has(id))) throw fail('unavailable', t('liked_long', '「我喜欢」很长，还没有读完，请再试一次')) // 没读到的不能说成没有收藏
      return { ids: ids.filter(id => saved.has(id)) }
    }
    case 'artist': { const followed = new Set(follows().map(row => text(row.singerid))); return { ids: ids.filter(id => followed.has(id)) } }
    case 'playlist': {
      const saved = new Set(myLists().filter(row => !isMine(row)).map(gidOf))
      if (listsCut && ids.some(id => !saved.has(id))) throw fail('unavailable', t('lists_long', '账号里的歌单太多，没有读完'))
      return { ids: ids.filter(id => saved.has(id)) }
    }
  }
  throw fail('unsupported', t('no_favorite', '不支持收藏这种内容'))
}

// likedIndex 是「我喜欢」里全部歌的编号。没有按歌查的接口，只能整张读；存起来，歌单没变就不用再读。
// 歌单很长、一次读不完时，记住读到哪里，下次接着读。
function likedIndex() {
  const row = myLists().find(isLiked)
  if (!row) throw fail('unavailable', t('no_liked', '在酷狗音乐账号里找不到「我喜欢」'))
  const key = deviceKey('liked:') + crypto.md5(account().id).slice(0, 12), version = text(row.list_ver) + ':' + int(row.count)
  let saved = store.get(key)
  if (!saved || saved.version !== version) saved = { version, page: 1, ids: [], finished: false }
  const before = saved.page
  try {
    while (!saved.finished && remaining() > 2 * SECOND) {
      const { songs, total } = cloudSongs(int(row.listid), saved.page, 100)
      saved.ids.push(...songs.map(song => int(first(song.mixsongid, song.album_audio_id, song.add_mixsongid))).filter(Boolean))
      saved.finished = lastPage(songs, saved.page, total)
      saved.page++
    }
  } finally {
    if (saved.page !== before) store.set(key, saved, 7 * DAY / SECOND) // 中途出错也记下读到了哪里
  }
  if (!saved.finished) log('「我喜欢」很长，还没有读完，已经读了 ' + saved.ids.length + ' 首')
  return { saved: new Set(saved.ids.map(String)), finished: saved.finished }
}

// ownList 查自己建的歌单的目录编号，写操作只认它。不是自己建的不给改。
function ownList(ref, deleting) {
  const row = myLists().find(item => gidOf(item) === text(ref && ref.id))
  if (!row || !isMine(row)) throw fail('forbidden', deleting ? t('delete_own', '只能删除自己建的歌单') : t('edit_own', '只能修改自己建的歌单'))
  if (deleting && int(row.is_def)) throw fail('forbidden', t('keep_list', '「{name}」不能删除', { name: plain(row.name) }))
  return int(row.listid)
}

function playlistCreate(q) {
  const title = text(q.title)
  if (!title) throw fail('forbidden', t('title_needed', '歌单要有名称'))
  const data = addList(title).data || {}, made = data.info || data
  const id = text(first(made.global_collection_id, made.list_create_gid))
  if (COLLECTION.test(id)) return { ref: { type: 'playlist', id } }
  // 返回里没有编号时，从自己的歌单里找刚建的那张。只按名字找的要是这几分钟里建的，免得认成以前同名的。
  const row = myLists().filter(item => isMine(item) && (int(made.listid) ? int(item.listid) === int(made.listid) : plain(item.name) === title && Date.now() - int(item.create_time) * SECOND < 10 * MINUTE)).sort((a, b) => int(b.create_time) - int(a.create_time))[0]
  if (!row) throw fail('unavailable', t('created_not_ready', '歌单建好了，但还查不到，请稍后刷新'))
  return { ref: { type: 'playlist', id: gidOf(row) } }
}
function playlistDelete(q) { dropList(ownList(q.ref, true)); return null }
function playlistAdd(q) { return addSongs(ownList(q.ref), targets(q, 50)) }
function playlistRemove(q) { return removeSongs(ownList(q.ref), targets(q, 50)) }

// ---- 登录 ----
//
// 扫码和粘贴凭据两种。扫码的中间状态放在 state 里由 FYMS 保管，不写进 store。

const LOGIN_BASE = 'https://login-user.kugou.com'
const QR_APP = 1001, WEB_SOURCE = 2919
const LOGIN_METHODS = [
  { id: 'qrcode', label: t('kugou', '酷狗音乐'), kind: 'qrcode', help: t('way_kugou_help', '用酷狗音乐 App 扫码') },
  { id: 'lite', label: t('lite', '酷狗概念版'), kind: 'qrcode', help: t('way_lite_help', '请用酷狗概念版扫码。酷狗免费版（原大字版）是另一款应用，暂不支持。') },
  { id: 'paste', label: t('way_paste', '粘贴凭据'), kind: 'cookie', help: t('way_paste_help', '仅适用于酷狗音乐正式版。粘贴含有 token 和 userid 的 Cookie 或 JSON') },
]
function methods() { return { items: LOGIN_METHODS } }

function start(q) {
  if (q.method === 'paste') {
    return { step: 'form', state: JSON.stringify({ way: 'paste' }), form: [{ key: 'credential', label: t('credential', 'Cookie 或凭据 JSON'), type: 'secret', placeholder: 'token=…; userid=…' }] }
  }
  if (q.method !== 'qrcode' && q.method !== 'lite') throw fail('unsupported', t('no_method', '不支持这种登录方式'))
  selectClient(q.method)
  const data = ask('/v2/qrcode', { base: LOGIN_BASE, web: true, bucket: 'login', query: {
    appid: QR_APP, type: 1, plat: 4, srcappid: WEB_SOURCE, qrcode_txt: 'https://h5.kugou.com/apps/loginQRCode/html/index.html?appid=' + client.id + '&',
  } }).data || {}
  if (!text(data.qrcode) || !/^data:image\//.test(text(data.qrcode_img))) throw fail('unavailable', t('no_qr', '取不到酷狗音乐的二维码，请稍后再试'))
  const state = { way: 'qrcode', ticket: data.qrcode }
  if (client === LITE) Object.assign(state, { platform: 'lite', dev: randomWord(10).toUpperCase() })
  return { step: 'qrcode', state: JSON.stringify(state), message: t('scan', '请用{app} App 扫码', { app: client.name }), qr: { image: data.qrcode_img }, pollAfterMs: 2000 }
}

function poll(q) {
  const state = parseJSON(q.state) || {}
  if (state.way === 'qrcode') return pollQR(state)
  if (state.way === 'paste') return pollPaste(text(q.input && q.input.credential))
  return failed(t('login_cut', '登录已经中断，请重新开始'))
}
function failed(message) { return { step: 'failed', message } }
function waiting(state, message) { return { step: 'waiting', state: JSON.stringify(state), message, pollAfterMs: 2000 } }

function pollQR(state) {
  selectClient(state.platform)
  const values = { plat: 4, srcappid: WEB_SOURCE, qrcode: state.ticket }
  if (client === LITE) values.dev = state.dev
  const data = ask('/v2/get_userinfo_qrcode', { base: LOGIN_BASE, web: true, bucket: 'login', query: values }).data || {}
  if (data.status == null || !/^\d+$/.test(text(data.status))) throw incomplete()
  switch (int(data.status)) {
    case 0: return failed(t('qr_expired', '二维码已过期，请重新获取'))
    case 1: return waiting(state, t('scan', '请用{app} App 扫码', { app: client.name }))
    case 2: return waiting(state, t('scanned', '已扫码，请在手机上确认'))
    case 4: {
      const made = fromLogin(data)
      return made ? finish(made, data) : failed(t('no_login', '{app}没有给出登录信息，请重新扫码', { app: client.name }))
    }
  }
  return failed(t('login_refused', '酷狗音乐没有同意登录（代码 {code}）', { code: int(data.status) }))
}

// finish 用新凭据查一次账号信息。凭据已经到手，查不到也不能算登录失败。
function finish(made, login) {
  signedIn = made
  const step = { step: 'done', credential: made }
  try { step.profile = profile(client === LITE ? login : null) } catch (e) {
    if (client === LITE) step.profile = { id: made.userid, name: plain(login.nickname) || client.name + '用户', plan: t('lite_unknown', '酷狗概念版 · 会员信息暂不可用') }
    log('登录成功，但没查到账号信息')
  }
  return step
}

// 上游没有写凭据能用多久。每周续一次；真的失效时用的时候会知道，FYMS 会马上续期。
const REFRESH_AFTER = 7 * DAY, ASSUMED_LIFE = 30 * DAY
// fromLogin 换成我们保存的样子。缺编号或令牌时返回 null。
function fromLogin(data, old) {
  const userid = text(first(data.userid, data.KugooID, old && old.userid)), token = text(data.token || old && old.token)
  if (!/^[1-9]\d{0,15}$/.test(userid) || !/^[\w-]{16,512}$/.test(token)) return null
  if (client === LITE) return { userid, token, platform: 'lite', refreshAfter: Date.now() + REFRESH_AFTER }
  return { userid, token, expiresAt: Date.now() + ASSUMED_LIFE, refreshAfter: Date.now() + REFRESH_AFTER }
}

function pollPaste(value) {
  selectClient() // 粘贴只支持正式版，不沿用上次扫码的版本
  const made = fromLogin(readPasted(value))
  if (!made) return failed(t('paste_empty', '粘贴的内容里没有酷狗音乐的登录信息，要有 token 和 userid'))
  // 粘贴的不一定还能用，要先确认。连不上时照实报错，让用户再点一次。
  signedIn = made
  try {
    return { step: 'done', credential: made, profile: profile() }
  } catch (e) {
    if (e.code !== 'auth_expired') throw e
    return failed(t('paste_expired', '这份凭据已经过期，或者不是酷狗音乐 App 的，请重新登录后再复制'))
  }
}

// readPasted 认三种写法：JSON、Cookie、网页版 Cookie 里的 KuGoo（内容是另一串「名=值」，令牌叫 t）。
function readPasted(value) {
  const json = parseJSON(value)
  if (json && typeof json === 'object') return json.credential && typeof json.credential === 'object' ? json.credential : json
  const pairs = (content, split) => {
    const found = {}
    for (const part of content.split(split)) {
      const at = part.indexOf('=')
      if (at > 0) found[part.slice(0, at).trim()] = part.slice(at + 1).trim()
    }
    return found
  }
  const cookies = pairs(value.replace(/^cookie:\s*/i, ''), /[;\n]/)
  if (cookies.token) return cookies
  let packed = text(cookies.KuGoo)
  try { packed = decodeURIComponent(packed) } catch (e) { /* 本来就没有编码 */ }
  const web = pairs(packed, '&')
  return { userid: web.KugooID, token: web.t }
}

const REFRESH_KEY = ['90b8382a1bb4ccdcf063102053fd75b8', 'f063102053fd75b8']
function refresh() {
  if (!signedIn) throw fail('auth_required', t('not_signed_in', '还没有登录酷狗音乐'))
  // 概念版登录续期另需客户端固定的加密密钥。不内置这些密钥，也不把凭据交给正式版。
  // 定期复核当前登录，仅更新下次检查时间，不推算或延长令牌的有效期。
  if (client === LITE) {
    try { userInfo() } catch (e) {
      if (e.code === 'auth_expired') throw fail('auth_required', t('lite_dead', '酷狗概念版登录已失效，请重新扫码'))
      throw e
    }
    return { step: 'done', credential: fromLogin(signedIn) }
  }
  const now = Date.now(), old = signedIn, params = locked({})
  let answer
  try {
    answer = ask('/v5/login_by_token', { router: 'login.user.kugou.com', bucket: 'login', login: true, body: {
      dfid: identity().dfid, p3: locked({ clienttime: Math.floor(now / SECOND), token: old.token }, REFRESH_KEY).hex, plat: 1, t1: 0, t2: 0, t3: 'MCwwLDAsMCwwLDAsMCwwLDA=',
      pk: rsaPlain(JSON.stringify({ clienttime_ms: now, key: params.key })), params: params.hex, userid: int(old.userid), clienttime_ms: now,
    } })
  } catch (e) {
    if (e.code === 'auth_expired') throw fail('auth_required', t('login_dead', '酷狗音乐的登录已经失效，请重新登录'))
    throw e
  }
  const data = answer.data || {}
  let opened = {}
  if (text(data.secu_params)) {
    try {
      const content = unlocked(data.secu_params, params.key)
      opened = parseJSON(content) || { token: content }
    } catch (e) { throw fail('unavailable', t('renewal_unreadable', '酷狗音乐给的新凭据解不开，稍后再试')) }
  }
  const made = text(opened.token || data.token) && fromLogin(Object.assign({}, data, opened), old)
  if (!made || made.userid !== old.userid || answer.status !== 1) throw fail('unavailable', t('no_renewal', '酷狗音乐没有给出新的凭据，稍后再试'))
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

function memberKey() { return 'member:' + crypto.md5(account().id).slice(0, 12) }

function userInfo() {
  const now = Math.floor(Date.now() / SECOND)
  const info = ask('/v3/get_my_info', Object.assign({ router: 'usercenter.kugou.com', query: { plat: 1 }, body: {
    visit_time: now, usertype: 1, userid: int(account().id), p: rsaPlain(JSON.stringify({ token: account().token, clienttime: now })).toUpperCase(),
  } }, MINE)).data || {}
  if (client === LITE && !Object.keys(info).length) throw incomplete()
  return info
}

function profile(login) {
  let info
  try { info = userInfo() } catch (e) {
    if (!login || e.code === 'auth_expired' || e.code === 'rate_limited') throw e
    info = login
  }
  const { plan, until, unknown } = membership()
  if (client !== LITE) {
    if (plan) store.set(memberKey(), 1, 3 * DAY / SECOND)
    else store.delete(memberKey())
  }
  const none = client === LITE ? unknown ? t('lite_unknown', '酷狗概念版 · 会员信息暂不可用') : t('lite_free', '酷狗概念版 · 普通用户')
    : unknown ? t('plan_unknown', '会员信息暂不可用') : t('plan_free', '普通用户')
  return compact({
    id: account().id, name: plain(info.nickname) || plain(login && login.nickname) || client.name + '用户', avatar: https(first(info.pic, info.bg_pic)).replace('{size}', '165'),
    plan: plan || none, planExpiresAt: until, access: plan ? ['free', 'vip'] : ['free'],
  })
}

// 概念版的主会员在 busi_vip 中，顶层的正式版会员、附赠的 tvip 都不能替代它。
function liteMembership(data) {
  const products = list(data.busi_vip).concat(list(data.products))
  if (data.busi_type === 'concept' && data.product_type) products.push(data)
  for (const type of ['svip', 'wvip']) {
    for (const item of products) {
      if (!item || item.product_type !== type || item.busi_type && item.busi_type !== 'concept') continue
      if (item.is_vip != null && int(item.is_vip) !== 1) continue
      const until = [item.paid_vip_expire_time, item.vip_end_time, item.vip_endtime, item.vip_expire_time, item.end_time].map(memberEnd).find(end => end > 0)
      if (until ? until <= Date.now() : !int(item.is_vip)) continue
      const name = plain(first(item.product_name, item.vip_name)), unnamed = type === 'svip' ? t('lite_vip', '酷狗概念版 VIP') : t('lite_pack', '酷狗概念版 随心畅听包')
      return { plan: !name ? unnamed : name.includes('概念版') ? name : t('lite_plan', '酷狗概念版 {name}', { name }), until: until || undefined }
    }
  }
  return Array.isArray(data.busi_vip) || Array.isArray(data.products) || products.length ? {} : { unknown: true }
}
function memberEnd(value) { return beijing(value) || int(value) * (int(value) > 1e11 ? 1 : SECOND) }

function membership() {
  let data = {}
  try { data = ask('/v1/get_union_vip', Object.assign({ base: 'https://kugouvip.kugou.com', query: { busi_type: 'concept' } }, MINE)).data || {} } catch (e) {
    if (e.code === 'auth_expired') throw e
    log('没查到会员信息')
    if (client === LITE) return { unknown: true }
  }
  if (client === LITE) return liteMembership(data)
  if (data.busi_type === 'concept' && data.product_type) return {}
  const best = end => end > Date.now()
  const supreme = memberEnd(first(data.su_vip_end_time, data.su_vip_endtime)), normal = memberEnd(first(data.vip_end_time, data.vip_endtime))
  if (best(supreme)) return { plan: t('plan_super', '超级VIP'), until: supreme }
  if (best(normal)) return { plan: t('plan_luxury', '豪华VIP'), until: normal }
  const other = list(data.busi_vip).find(item => item && item.busi_type !== 'concept' && !['svip', 'tvip', 'wvip'].includes(item.product_type) && int(item.is_vip))
  return other ? { plan: t('plan_member', '会员'), until: memberEnd(first(other.vip_end_time, other.paid_vip_expire_time)) || undefined } : int(data.is_vip) ? { plan: t('plan_member', '会员') } : {}
}

// ---- 能存多久 ----
//
// 单位毫秒。歌手、列表这些变得慢的长一些；带账号取的只存 5 分钟；电台每次都换。

const CACHE = { search: 10 * MINUTE, searchAll: 10 * MINUTE, suggest: 10 * MINUTE, hot: 10 * MINUTE, getTracks: DAY, lyrics: 30 * DAY }
const FRESH_GET = { chart: 30 * MINUTE, playlist: HOUR, artist: 6 * HOUR, radio: 6 * HOUR }
const LASTING = {
  'album.tracks': DAY, 'artist.tracks': 6 * HOUR, 'artist.albums': 6 * HOUR, 'playlist.tracks': HOUR, 'chart.tracks': 30 * MINUTE, 'radio.tracks': 0, 'track.versions': DAY,
  home: HOUR, charts: 30 * MINUTE, playlists: HOUR, artists: DAY, albums: 6 * HOUR, tracks: 6 * HOUR, radios: 6 * HOUR,
  'my.liked': 5 * MINUTE, 'my.playlists': 5 * MINUTE, 'my.artists': 5 * MINUTE, 'my.daily': 5 * MINUTE,
}

definePlugin({
  music: methodsOf({
    search, searchAll, suggest, hot, get, getTracks, children, browse, resolve, lyrics, parseLink,
    favorite, isFavorite, playlistCreate, playlistDelete, playlistAdd, playlistRemove,
  }),
  account: methodsOf({ methods, start, poll, refresh, status }),
  test: method('test', () => {
    if (!hot().items.length) throw fail('unavailable', t('empty', '连上了，但什么都没有返回，可能被限制了'))
    const asked = renewing()
    ready() // 没有设备编号就放不了歌
    if (!signedIn) return { message: asked ? t('connected_renewed', '连接正常，已重新登记设备') : t('connected', '连接正常') }
    const { name, plan } = profile()
    return { message: asked ? t('connected_renewed_as', '连接正常，已重新登记设备，已登录：{name}（{plan}）', { name, plan }) : t('connected_as', '连接正常，已登录：{name}（{plan}）', { name, plan }) }
  }),
})
