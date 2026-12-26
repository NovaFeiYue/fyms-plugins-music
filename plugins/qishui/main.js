// 汽水音乐。用到的常量从哪里来，见 NOTICE.md。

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
  return { store: 'disk', maxAgeSec: seconds, scope: name === 'browse' && q.node.startsWith('my.') ? 'account' : 'instance' }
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

// ---- 接口 ----
//
// 三种身份：搜索用车机的开放接口，歌曲和播放地址用分享网页的接口，专辑、歌手、歌单用手机和电脑客户端的接口。
// 都不用签名。登录是可选的：登录信息只在读账号内容、取播放地址和改收藏时带上，只发给 api.qishui.com。

const API = 'https://api.qishui.com/luna/', SEARCH_API = 'https://open.douyin.com/api/luna/v1/platform/search/'
const WEB_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const NAME = t('qishui', '汽水音乐'), LIMITED = t('limited', '汽水音乐暂时不回应这类请求，稍后会自动恢复')
const GONE = 1000005, LOGIN_NEEDED = 1000016
const EXPIRED = t('login_expired', '汽水音乐的登录失效了，请重新登录')

// signedIn 是登录信息：{ cookies: { 名字: 值 }, uid, expiresAt?, refreshAfter }，没有登录时是 null。
// usedAccount 记下这次有没有带着它去问：带过的，结果只能给这个账号用。
// renewed 是对方在平常的回答里换了登录信息，要交回给 FYMS 存下来。
let signedIn = null, usedAccount = false, renewed = false
function cookieLine(cookies) { return Object.keys(cookies).map(name => name + '=' + cookies[name]).join('; ') }

const APP_HEADERS = {
  'User-Agent': 'com.luna.music/100221030 (Linux; U; Android 15; zh_CN_#Hans; AOSP on Intel Platform; Build/SQ1A.220205.002;tt-ok/3.12.13.19)',
  'X-SS-App-Version': '22.1.0', 'X-SS-App-Version-Code': '100221030', 'x-luna-api-version': '2023-01-04', 'x-luna-is-background-req': '0',
  'x-luna-personal-recommend-status': '1', 'x-luna-base-mode': '0', 'x-luna-teen-mode': '0', 'x-luna-is-login': '0', 'X-Luna-Is-Android-Pad': '0', 'sdk-version': '2',
  'Content-Type': 'application/json; charset=utf-8',
}
const PC_HEADERS = { 'User-Agent': 'LunaPC/3.7.0(official)', 'Content-Type': 'application/json; charset=utf-8' }
const CAR_HEADERS = { 'User-Agent': 'com.luna.music.car/1.1.33', 'Content-Type': 'application/json' }

function pcQuery() {
  const own = device()
  return {
    aid: 386088, app_name: 'luna_pc', region: 'cn', geo_region: 'cn', os_region: 'cn', device_id: own.device, iid: own.install, version_name: '3.7.0', version_code: '3.7.0',
    channel: 'official', build_mode: 'master', ac: 'wifi', tz_name: 'Asia/Shanghai', device_platform: 'windows', device_type: 'Windows', os_version: 'Windows 10 Pro', fp: own.device,
  }
}
function carQuery() {
  return {
    aid: 765213, app_id: 765213, app_name: 'luna_music_car', version_code: 101035, version_name: '1.1.35', channel: 'byd', sdk_aid: 753999, caller_name: 'luna_open_sdk',
    luna_sdk_version_code: 101033, sdk_version_name: '1.1.33', sdk_channel: 'byd', device_platform: 'android', _timestamp: Math.floor(Date.now() / SECOND), _nonce: Math.floor(Math.random() * 65535),
  }
}
// device 是设备编号，每份配置固定，配置之间不同。登录过的用登记来的，没登录过的是编出来的。
function device() {
  const own = store.get('device')
  if (own && own.device && own.install) return own
  const digits = (seed, length) => '1' + BigInt('0x' + crypto.md5(seed + ' ' + text(call.instanceId))).toString().slice(0, length - 1)
  return { device: digits('device', 16), install: digits('install', 15) }
}

function web(path, values, options) { return ask(API + path + '?' + form(values), Object.assign({ headers: { 'User-Agent': WEB_AGENT, Accept: 'application/json' } }, options)) }
function app(path, values, body) { return ask(API + path + (values ? '?' + form(values) : ''), { headers: APP_HEADERS, body }) }
// pc 的 options：account 带上登录信息，query 是另外的参数，bucket 是用哪个限速桶。
function pc(path, body, options = {}) { return ask(API + path + '?' + form(Object.assign(pcQuery(), options.query)), Object.assign({ headers: PC_HEADERS, body }, options)) }
function car(path, body) { return ask(SEARCH_API + path + '?' + form(carQuery()), { headers: CAR_HEADERS, body, bucket: 'search' }) }

// ask 发一次请求，返回解析好的内容。搜索和榜单一次有 400 KB 左右，不要在解析前对整段文字做替换：
// 几个调用同时进行时会超过内存上限。偶尔会成功却什么都没有，再试一次。
function ask(address, { headers, body, bucket = 'default', account = false, maxMs = 10 * SECOND }) {
  const known = account && !!signedIn, lane = known ? 'account:' + bucket : bucket // 账号被限制时，不带账号的照常
  checkCooling(lane, LIMITED)
  if (known) {
    usedAccount = true
    headers = Object.assign({}, headers, { Cookie: cookieLine(signedIn.cookies) })
  }
  const options = { headers, bucket }
  if (known) options.redirect = 'manual'
  if (body !== undefined) Object.assign(options, { method: 'POST', body: JSON.stringify(body) })
  let response
  for (let i = 0; i < 2; i++) {
    response = http.fetch(address, { ...options, timeoutMs: timeout(maxMs, NAME) })
    if (bucket === 'write' || response.status !== 200 || text(response.body)) break
  }
  if (response.status === 429 || response.status === 403) throw coolDown(lane, LIMITED)
  if (known && wantsCheck(response)) throw coolDown(lane, t('human_check', '汽水音乐要求人工验证，这里做不了。过一会儿再试，一直这样就重新登录'))
  const answer = response.status === 200 ? parseJSON(response.body) : undefined
  if (!answer || typeof answer !== 'object') throw fail('unavailable', t('bad_answer', '汽水音乐返回了看不懂的内容（状态码 {status}）', { status: response.status }))
  const code = int(answer.status_code || answer.err_no)
  if (code === GONE) throw fail('not_found', t('gone', '汽水音乐里已经没有这一项了'))
  if (known && !code && (answer.status_code === 0 || answer.err_no === 0 || answer.my_info || answer.track)) adopt(response)
  if (code === LOGIN_NEEDED) throw known ? fail('auth_expired', EXPIRED) : fail('auth_required', t('login_needed', '这项内容要登录汽水音乐才能看'))
  if (code) {
    const reason = plain((answer.status_info || {}).status_msg).slice(0, 60)
    throw fail('unavailable', reason ? t('bad_code_note', '汽水音乐没有正常回答（代码 {code}，{reason}）', { code, reason }) : t('bad_code', '汽水音乐没有正常回答（代码 {code}）', { code }), { upstream: code })
  }
  return answer
}

// adopt 换上回答里给的新登录信息。只看要紧的两个，别的 Cookie 每次都可能变，不管。
function adopt(response) {
  const got = response.cookies || {}, own = signedIn.cookies
  if (!['sessionid', 'sid_guard'].some(name => text(got[name]) && text(got[name]) !== own[name])) return
  signedIn = Object.assign({}, signedIn, { cookies: merged(Object.assign({}, own), response) })
  renewed = true
}

// wantsCheck：对方要人做滑块、短信这类验证。不代做，由调用的地方说明怎么办。
function wantsCheck(response) { return Object.keys(response.headers || {}).some(name => /^(?:bdturing-verify|x-tt-verify-passport-decision)$/i.test(name) && text(response.headers[name])) }

// idOf：编号有 19 位，超过 JavaScript 能精确表示的整数。我们用到的都写成文字；万一有一天没加引号，
// 数字已经变样了，宁可不要，也不能认错歌。
function idOf(value) { return typeof value === 'string' && /^[1-9]\d{5,19}$/.test(value) ? value : '' }

function wantID(ref) {
  const id = idOf(ref && ref.id)
  if (!id) throw fail('not_found', t('not_found', '汽水音乐里没有这一项'))
  return id
}

// ---- 把汽水音乐的数据换成 FYMS 的实体 ----

const IMAGE_SIZES = [150, 240, 480, 720]
function picture(image) {
  if (!image) return undefined
  const base = text(list(image.urls)[0]), uri = text(image.uri), prefix = text(image.template_prefix)
  if (!/^https?:\/\//.test(base)) return undefined
  if (image.need_complete_url || !uri || !prefix) return base.endsWith('/') ? undefined : { url: https(base) }
  const template = https(base) + uri + '~' + prefix + '-crop-center:{size}:{size}.jpg'
  return { url: template.replace(/\{size\}/g, '480'), template, sizes: IMAGE_SIZES }
}

// day 把秒数换成日期。发行时间是北京时间零点。
function day(seconds) { return int(seconds) > 0 ? new Date(int(seconds) * SECOND + 8 * HOUR).toISOString().slice(0, 10) : undefined }

function credits(rows) { return list(rows).map(row => compact({ id: idOf(row.id), name: plain(row.name || row.simple_display_name) })).filter(item => item.name) }

const TIERS = { medium: 'low', higher: 'standard', highest: 'high' }

// track 换一首歌。搜索给的和别处的写法不一样，先收成一种。
// 榜单和歌单里，有的会员歌没有标会员，只是带着试听片段。这种说不准，不写。
function track(song, extra) {
  if (!song) return null
  const row = song.base_info ? fromSearch(song) : song
  const id = idOf(row.id), full = plain(row.name)
  if (!id || !full) return null
  const { title, version } = splitTitle(full)
  const album = row.album || {}, cover = picture(album.url_cover), label = row.label_info || {}
  const qualities = list(row.bit_rates).map(rate => TIERS[rate.quality])
  return compact(Object.assign({
    ref: { type: 'track', id }, title, version, artists: credits(row.artists), album: plain(album.name) ? compact({ id: idOf(album.id), title: plain(album.name), cover }) : undefined, cover,
    durationMs: int(row.duration) || undefined, releaseDate: day(album.release_date), language: languageCode(list(row.lang_codes)[0]), genres: genresOf(row.tags),
    tiers: TIER_ORDER.filter(tier => qualities.includes(tier)), access: label.only_vip_playable ? 'vip' : song.preview ? undefined : 'free',
  }, extra))
}
function tracks(songs, extra) { return list(songs).map(song => track(song, extra)).filter(Boolean) }

function fromSearch(song) {
  const base = song.base_info, related = song.related_info || {}, pay = song.commerce_info || {}, play = song.player_info || {}, show = song.display_info || {}
  return {
    id: base.id, name: base.name, duration: base.duration_ms, artists: related.artist_links, album: Object.assign({ url_cover: show.cover_url }, related.album_link),
    label_info: { only_vip_playable: int(pay.payment_type) === MEMBERS_ONLY }, bit_rates: list(play.full && play.full.bit_rates), tags: show.label_info && show.label_info.tags,
  }
}
const MEMBERS_ONLY = 3 // 2 是能免费听

function languageCode(code) { return { ZH: 'zh', EN: 'en', JA: 'ja', KO: 'ko', YUE: 'yue' }[text(code).split('-')[0].toUpperCase()] }
function genresOf(tags) {
  const names = list(tags).filter(tag => tag.category && tag.category.tag_name === 'Genre').map(tag => plain((tag.second_level_tag || {}).tag_name || (tag.first_level_tag || {}).tag_name))
  return [...new Set(names.filter(Boolean))]
}

function album(row) {
  const id = idOf(row && row.id)
  if (!id) return null
  return compact({
    ref: { type: 'album', id }, title: plain(row.name), cover: picture(row.url_cover), artists: credits(row.artists), releaseDate: day(row.release_date),
    trackCount: int(row.count_tracks) || undefined, label: plain(row.company), description: plain(row.intro),
  })
}

function artist(row) {
  const id = idOf(row && row.id)
  if (!id) return null
  const more = row.artist_profile || row
  return compact({
    ref: { type: 'artist', id }, title: plain(row.name || row.simple_display_name), cover: picture(row.url_avatar), aliases: [more.name_translation, ...list(more.alias)].map(plain).filter(Boolean),
    description: plain(more.intro), region: plain(more.nationality), trackCount: int(row.count_tracks) || undefined, albumCount: int(row.count_albums) || undefined,
  })
}

// playlist：搜索给的分成几块，别处是平的。
function playlist(row) {
  const base = row && row.base_info || row || {}, id = idOf(base.id)
  if (!id) return null
  const show = row.display_info || row, owner = row.relation_info ? row.relation_info.owner : row.owner
  return compact({
    ref: { type: 'playlist', id }, title: plain(base.title || base.public_title), cover: picture(show.url_cover), owner: plain(owner && owner.nickname), description: plain(base.desc),
    trackCount: int(row.resource_cnt && row.resource_cnt.track_cnt) || int(row.count_tracks) || undefined, updatedAt: int(base.update_time) * SECOND || undefined,
  })
}

// 官方只有这三个榜。
const CHARTS = [
  { id: '7036274230471712007', name: '热歌榜', title: t('chart_hot', '热歌榜'), subtitle: t('daily', '每天更新') }, { id: '7060812597884869927', name: '新歌榜', title: t('chart_new', '新歌榜'), subtitle: t('daily', '每天更新') },
  { id: '7061475546400005410', name: '欧美榜', title: t('chart_western', '欧美榜'), subtitle: t('daily', '每天更新') },
]
function plainChart(known) { return { ref: { type: 'chart', id: known.id }, title: known.title, subtitle: known.subtitle } }
function chart(row) {
  const songs = list(row.track_ranks).map(rank => rank.track), known = CHARTS.find(one => one.id === text(row.id)) || {}, title = plain(row.title)
  return compact({
    ref: { type: 'chart', id: text(row.id) }, title: title === known.name ? known.title : title, subtitle: known.subtitle, cover: picture((list(songs)[0] || {}).album && songs[0].album.url_cover),
    description: plain(row.style && row.style.desc), updatedAt: int(row.release_time) * SECOND || undefined, trackCount: int(row.count_tracks) || undefined,
    preview: songs.slice(0, 3).filter(Boolean).map(song => ({ title: plain(song.name), artist: credits(song.artists).map(one => one.name).join('、') })),
  })
}

// ---- 搜索 ----

const SEARCH_TYPES = { track: 'track', artist: 'artist', playlist: 'playlist' } // 上游搜专辑总是空的

function askSearch(type, keyword, cursor) {
  const answer = car('', {
    common_params: { user_id: '' }, q: keyword, search_type: SEARCH_TYPES[type], cursor, search_method: 'input', search_id: crypto.md5(keyword + Date.now()), from_search_id: '', search_scene: 'main', scene_name: 'search',
  })
  const group = list(answer.data && answer.data.result_groups)[0] || {}
  const rows = list(group.data).map(row => row.entity || {})
  const items = rows.map(row => type === 'track' ? track(row.track) : type === 'artist' ? artist(row.artist && row.artist.base_info) : playlist(row.playlist)).filter(Boolean)
  return { items, next: more(group, cursor) }
}

function search(q) {
  const keyword = text(q.query), type = text(q.type)
  if (!Object.prototype.hasOwnProperty.call(SEARCH_TYPES, type)) throw fail('unsupported', t('no_search', '不支持搜索这种内容'))
  if (!keyword) return { items: [] }
  return askSearch(type, keyword, /^\d+$/.test(q.cursor) ? q.cursor : '0')
}

const ALL_TYPES = { tracks: 'track', artists: 'artist', playlists: 'playlist' }
const SOME_MISSING = t('some_missing', '有一部分没有搜到，稍后再试')
function searchAll(q) {
  const keyword = text(q.query)
  if (!keyword) return {}
  const size = clamp(q.limit, 1, 20), result = {}
  let failure = null
  for (const name of Object.keys(ALL_TYPES)) {
    if (remaining() < SECOND && Object.keys(result).length) { warning = SOME_MISSING; break }
    try { result[name] = askSearch(ALL_TYPES[name], keyword, '0').items.slice(0, size) } catch (e) { failure = e }
  }
  if (!Object.keys(result).length) throw failure
  if (failure) warning = SOME_MISSING
  result.best = bestOf(result, keyword)
  return compact(result)
}

function suggest(q) {
  const keyword = text(q.query)
  if (!keyword) return { items: [] }
  const answer = car('sug/', { common_params: { user_id: '' }, q: keyword, sug_scene: 'main', sug_search_id: crypto.md5(keyword + Date.now()) })
  return { items: [...new Set(list(answer.data && answer.data.sugs).map(row => plain(row.suggestion)).filter(Boolean))].slice(0, 20) }
}

// ---- 详情和子项 ----

const GETTERS = {
  track: ref => { const song = askTrack(ref).track; return track(song, song.label_info && song.label_info.only_vip_playable ? undefined : { access: 'free' }) }, // 单独查时标得准
  album: ref => album(app('albums/' + wantID(ref), { ignore_tracks: false }).album_info),
  artist: ref => artist(app('artists/' + wantID(ref), { locate_item_id: '' }).artist_info), playlist: ref => playlist(askPlaylist(ref, '0', 1).playlist), chart: ref => chart(askChart(ref)),
}
function get(q) {
  const getter = GETTERS[q.ref && q.ref.type]
  if (!getter) throw fail('unsupported', t('unsupported', '不支持这种内容'))
  const found = getter(q.ref)
  if (!found || !found.title) throw fail('unavailable', t('no_item', '汽水音乐没有给出这一项的内容'))
  return found
}

// askTrack 一次拿到歌曲资料、歌词和播放地址。
function askTrack(ref, account) {
  const answer = web('h5/track_v2', { track_id: wantID(ref), device_platform: 'web' }, { account })
  if (!answer.track || !answer.track.id) throw fail('unavailable', t('no_song', '汽水音乐没有给出这首歌的内容'))
  return answer
}
// askPlaylist 先不带登录信息问，公开的歌单大家共用一份结果。读不到、又登录了的，再带上问一次：可能是自己的私密歌单。
// mine 是已经知道是自己的，直接带上。
function askPlaylist(ref, cursor, count, mine) {
  const body = { playlist_id: wantID(ref), cursor, count }
  const read = account => {
    const answer = pc('playlist/detail', body, { account })
    if (!answer.playlist) throw fail('unavailable', t('no_playlist', '汽水音乐没有给出这张歌单的内容'))
    return answer
  }
  if (!signedIn || mine) return read(!!mine)
  try {
    const answer = read(false)
    if (Array.isArray(answer.media_resources)) return answer
  } catch (e) {
    if (e.code === 'rate_limited') throw e
  }
  return read(true)
}
function askChart(ref) {
  const answer = pc('charts/' + wantID(ref))
  if (!answer.chart) throw fail('unavailable', t('no_chart', '汽水音乐没有给出这个榜单的内容'))
  return answer.chart
}

const RELATIONS = {
  'album.tracks': albumTracks, 'artist.tracks': artistTracks, 'artist.albums': artistAlbums, 'playlist.tracks': playlistTracks, 'chart.tracks': chartTracks,
}
function children(q) {
  const ref = q.ref || {}
  const read = RELATIONS[ref.type + '.' + q.relation]
  if (!read) throw fail('unsupported', t('no_content', '汽水音乐没有这项内容'))
  return read(ref, q)
}

// rowsIn 读一定该有的列表。少了就是没有取到，不能当成空的：FYMS 会以为歌单里的歌都删了。
function rowsIn(answer, field) {
  if (!Array.isArray(answer[field])) throw fail('unavailable', t('incomplete', '汽水音乐的回答缺了一部分，稍后再试'))
  return answer[field]
}

function albumTracks(ref) {
  const items = tracks(rowsIn(app('albums/' + wantID(ref), { ignore_tracks: false }), 'tracks')).map((item, i) => Object.assign(item, { trackNo: i + 1 }))
  return { items, total: items.length }
}

// 游标可能超过安全整数。明确说还有下一页时，不能把坏游标当成已经读完。
function more(answer, cursor) {
  if (!answer.has_more) return undefined
  const next = text(answer.next_cursor)
  if (!/^\d{1,20}$/.test(next) || BigInt(next) <= BigInt(cursor || 0)) throw fail('unavailable', t('no_next', '汽水音乐没有给出下一页的位置，稍后再试'))
  return next
}
function startAt(q) { return /^\d+$/.test(q.cursor) ? q.cursor : '0' }

// artistTracks 上游一次只给 10 首，要得多就多问两次。
const ARTIST_ROUNDS = 3
function artistTracks(ref, q) {
  const id = wantID(ref), wanted = clamp(q.limit, 1, 10 * ARTIST_ROUNDS), items = []
  let cursor = startAt(q), next = cursor
  for (let i = 0; i < ARTIST_ROUNDS && items.length < wanted && next && remaining() > 1.5 * SECOND; i++) {
    let answer
    try { answer = app('artists/' + id + '/tracks', { cursor: next, count: 50 }) } catch (e) {
      if (!items.length) throw e
      break // 前面读到的照给，下次从这里接着读
    }
    items.push(...tracks(rowsIn(answer, 'tracks')))
    cursor = next
    next = more(answer, cursor)
  }
  return { items, next }
}

function artistAlbums(ref, q) {
  const cursor = startAt(q)
  const answer = app('artists/' + wantID(ref) + '/albums', { cursor, count: clamp(q.limit, 1, 30) })
  return { items: rowsIn(answer, 'albums').map(album).filter(Boolean).map(item => { delete item.description; return item }), next: more(answer, cursor) }
}

// playlistTracks：下架的歌不给，所以常常比要的少，按游标翻。
const PLAYLIST_PAGE = 40
function playlistTracks(ref, q) {
  const cursor = startAt(q)
  const answer = askPlaylist(ref, cursor, clamp(q.limit, 1, PLAYLIST_PAGE))
  return { items: songsIn(answer), next: more(answer, cursor) }
}
function songsIn(answer) {
  const rows = rowsIn(answer, 'media_resources')
  if (!rows.length && (answer.has_more || int(answer.playlist.count_tracks))) throw fail('unavailable', t('no_playlist_songs', '汽水音乐没有给出歌单里的歌，稍后再试'))
  return tracks(rows.filter(row => row.type === 'track').map(row => row.entity && (row.entity.track || row.entity.track_wrapper && row.entity.track_wrapper.track)))
}

function chartTracks(ref) {
  const items = rowsIn(askChart(ref), 'track_ranks').map((row, i) => track(row.track, { rank: i + 1, rankChange: int(row.rank && row.rank.rank_delta) || undefined })).filter(Boolean)
  return { items, total: items.length }
}

// ---- 浏览入口 ----

const NODES = { home, charts, playlists: playlistSquare, 'my.liked': myLiked, 'my.playlists': myPlaylists, 'my.albums': myAlbums, 'my.artists': myArtists }
function browse(q) {
  const read = Object.prototype.hasOwnProperty.call(NODES, q.node) && NODES[q.node]
  if (!read) throw fail('unsupported', t('no_entry', '没有这个入口'))
  return read(q)
}

// home 不用上游的发现页：那个一次有 1.4 MB。
function home() {
  let lists = [], songs = []
  try { lists = playlistSquare({}).items } catch (e) { warning = t('playlists_unread', '推荐歌单没有读到') }
  const items = officialCharts(first => { songs = tracks(list(first.track_ranks).slice(0, 12).map(row => row.track)) })
  return {
    sections: [
      { title: t('home_playlists', '推荐歌单'), layout: 'cards', items: lists, more: { node: 'playlists' } }, { title: t('home_charts', '排行榜'), layout: 'cards', items, more: { node: 'charts' } },
      { title: t('home_hot', '热歌'), layout: 'tracks', items: songs },
    ].filter(section => section.items.length),
  }
}

function charts() {
  return { sections: [{ title: t('official_charts', '官方榜'), layout: 'cards', items: officialCharts() }] }
}
// officialCharts 读三个榜，读不到的只写名字。onFirst 拿到第一个榜的内容。
function officialCharts(onFirst) {
  return CHARTS.map((known, i) => {
    try {
      const found = askChart(known)
      if (!i && onFirst) onFirst(found)
      return chart(found)
    } catch (e) {
      warning = t('charts_unread', '有的榜单没有读到')
      return plainChart(known)
    }
  })
}

// 歌单广场每次给的不一样，也没有尽头，翻到第 8 页为止。
const SQUARE_PAGES = 8
function playlistSquare(q) {
  const page = Math.max(int(q.cursor), 0)
  const answer = app('feed/playlist-square', undefined, Object.assign({ category_id: 0 }, page ? { cursor: String(page * 10), count: 10 } : {}))
  const items = list(answer.items).map(row => row.entity && row.entity.playlist && playlist(row.entity.playlist)).filter(Boolean)
  if (answer.has_more && !items.length) throw fail('unavailable', t('no_square', '汽水音乐没有给出这一页的歌单，稍后再试'))
  return { items, next: items.length && answer.has_more && page + 1 < SQUARE_PAGES ? String(page + 1) : undefined }
}

// ---- 账号自己的内容 ----

const MINE = { account: true }
const LIKED = 1 // 歌单的 type：1 是「我喜欢的音乐」，2 是自己建的。只按它认，不看名字

function needLogin() { if (!signedIn) throw fail('auth_required', t('sign_in_first', '要先登录汽水音乐')) }

// rowsOf 读账号里的一页列表。上游在一项都没有时常常连这个字段也不给，写明还有内容的才算没读到。
function rowsOf(answer, field) {
  if (answer[field] === undefined && !answer.has_more && !int(answer.total_num)) return []
  const rows = rowsIn(answer, field)
  if (!rows.length && (answer.has_more || int(answer.total_num))) throw fail('unavailable', t('no_page', '汽水音乐没有给出这一页的内容，稍后再试'))
  return rows
}

const LIST_PAGE = 50
function ownLists(cursor) {
  const answer = pc('pc/me/playlist', undefined, Object.assign({ query: { cursor, count: LIST_PAGE } }, MINE))
  return { rows: rowsOf(answer, 'playlists'), next: more(answer, cursor) }
}

// likedList 找到「我喜欢的音乐」这张歌单。
function likedList() {
  for (let cursor = '0', i = 0; cursor && i < 6; i++) {
    const page = ownLists(cursor), row = page.rows.find(one => int(one.type) === LIKED && idOf(one.id))
    if (row) return { id: row.id, total: int(row.count_tracks) || undefined }
    cursor = page.next
  }
  throw fail('unavailable', t('no_liked', '账号的歌单里没有找到「我喜欢的音乐」'))
}

// myLiked 的游标是「歌单编号:位置」，翻页时不用再找一遍。
function myLiked(q) {
  needLogin()
  const [, known, at] = /^(\d+):(\d+)$/.exec(text(q.cursor)) || []
  const liked = known ? { id: known } : likedList(), cursor = at || '0'
  const answer = askPlaylist(liked, cursor, clamp(q.limit, 1, PLAYLIST_PAGE), true), next = more(answer, cursor)
  return { items: songsIn(answer), next: next && liked.id + ':' + next, total: liked.total }
}

// savedPage 读收藏的歌单或专辑。kind 是 playlist 或 album，上游把它们混在一个列表里。
function savedPage(kind, cursor) {
  const answer = pc('pc/me/collection/mixed', undefined, Object.assign({ query: { cursor, count: LIST_PAGE, item_types: kind } }, MINE))
  const rows = rowsOf(answer, 'mixed_collections')
  const inside = row => row && (row[kind] || row.entity && row.entity[kind] || row.item && row.item[kind])
  if (rows.length && !rows.some(row => row && (row.item_type || row.type || inside(row)))) throw fail('unavailable', t('saved_unreadable', '读到了收藏，但是看不懂（里面有：{names}）', { names: names(rows[0]) }))
  return { rows: rows.map(inside).filter(Boolean), next: more(answer, cursor) }
}

// names 列出一项里有哪些字段，用在错误说明里。只有名字，没有内容。
function names(value) {
  const found = Object.keys(value || {}).slice(0, 12)
  return found.length ? found : [t('nothing', '什么都没有')]
}

// myPlaylists 先列自己建的，再列收藏的。游标是「own:位置」或「saved:位置」。「我喜欢」另有入口，不放在这里。
function myPlaylists(q) {
  needLogin()
  const [, part, at] = /^(own|saved):(\d+)$/.exec(text(q.cursor)) || [0, 'own', '0']
  if (part === 'own') {
    const page = ownLists(at)
    return { items: page.rows.filter(row => int(row.type) !== LIKED).map(playlist).filter(Boolean), next: page.next ? 'own:' + page.next : 'saved:0' }
  }
  const page = savedPage('playlist', at)
  return { items: page.rows.filter(row => !ownedByMe(row)).map(playlist).filter(Boolean), next: page.next && 'saved:' + page.next }
}
function ownedByMe(row) { return !!signedIn.uid && text(row.owner && row.owner.id) === signedIn.uid }

function myAlbums(q) {
  needLogin()
  const page = savedPage('album', startAt(q))
  return { items: page.rows.map(album).filter(Boolean), next: page.next }
}

function artistPage(cursor) {
  const answer = pc('me/collection/artist', undefined, Object.assign({ query: { cursor, count: LIST_PAGE } }, MINE))
  return { rows: rowsOf(answer, 'artists'), next: more(answer, cursor) }
}
function myArtists(q) {
  needLogin()
  const page = artistPage(startAt(q))
  return { items: page.rows.map(artist).filter(Boolean), next: page.next }
}

// ---- 播放地址和歌词 ----

// 不登录时，分享网页的接口最高给到 256k 的 AAC。会员能不能多拿到无损，看它给不给普通格式的：加密的一律不取。
const FLAC = /flac/i, AAC = /aac/i
const QUALITIES = [
  { key: 'flac_hires', tier: 'hires', label: 'Hi-Res FLAC', name: 'hi_res', codec: FLAC }, { key: 'flac', tier: 'lossless', label: t('lossless', '无损 FLAC'), name: 'lossless', codec: FLAC },
  { key: 'aac_256', tier: 'high', label: 'AAC 256k', name: 'highest' }, { key: 'aac_128', tier: 'standard', label: 'AAC 128k', name: 'higher' },
  { key: 'aac_64', tier: 'low', label: 'AAC 64k', name: 'medium' },
]
const PREVIEW_KEY = 'preview'
const SHORTER = 3 * SECOND // 文件比歌短这么多就是试听

function resolve(q) {
  const ref = q.ref || {}
  if (ref.type !== 'track') throw fail('unsupported', t('songs_only', '只能播放歌曲'))
  const { answer, song, player, length, whole, files, sealed, clipped, refused } = askPlayer(ref)
  const expiresAt = int(player.expire_at || answer.expire_at) * SECOND || Date.now() + HOUR
  const excluded = list(q.exclude).map(text), limit = Math.max(TIER_ORDER.indexOf(text(q.tier)), 0)
  if (!files.length) return { variants: [], available: [], denied: deniedReason(song, sealed, refused) }
  if (clipped) {
    const denied = deniedReason(song, sealed, refused) // 先看登录还有没有效：失效时要抛出去，续上以后再来
    const best = files[0], begin = int(song.preview && song.preview.start)
    const variants = excluded.includes(PREVIEW_KEY) ? [] : [Object.assign(variant(best, length, expiresAt), { key: PREVIEW_KEY, label: t('preview', '试听片段'), preview: { startMs: begin, durationMs: length }, cache: undefined })]
    return { variants, available: [], denied }
  }
  const usable = files.filter(file => !excluded.includes(file.quality.key))
  let wanted = usable.filter(file => TIER_ORDER.indexOf(file.quality.tier) <= limit)
  if (!wanted.length) wanted = usable.slice(-1)
  const result = { variants: wanted.map(file => variant(file, length || whole, expiresAt)), available: files.map(({ quality, size }) => compact({ key: quality.key, tier: quality.tier, label: quality.label, size: size || undefined })) }
  if (!wanted.length) result.denied = { reason: 'other', message: t('bad_addresses', '汽水音乐给的播放地址都用不了，稍后再试') }
  return result
}

// askPlayer 取一首歌的播放信息。带着账号被限制时，这一次不带账号取，免费的歌照常放，refused 是当时的说明。
function askPlayer(ref) {
  let got, refused = ''
  try { got = playerOf(askTrack(ref, true)) } catch (e) {
    if (!signedIn || e.code !== 'rate_limited') throw e
    refused = e.message
    got = playerOf(askTrack(ref, false))
  }
  const kept = [], sealed = got.sealed.slice(), unread = []
  for (const file of got.files) {
    const plain = file.quality.codec ? isPlainFlac(ref.id, file) : true
    if (plain) kept.push(file)
    else (plain === false ? sealed : unread).push(file.quality.label)
  }
  return Object.assign(got, { refused, files: kept, sealed, unread })
}

// isPlainFlac 读文件开头，确认真的是普通 FLAC：上游可能没写明加密，内容却是加密的。看过的记一个月。
// 没读到时返回 undefined：这一次先给低一档的，也不记，下次再看。
function isPlainFlac(id, file) {
  const key = 'flac:' + id + ':' + file.quality.key + ':' + crypto.md5(file.address), seen = store.get(key)
  if (seen !== null && seen !== undefined) return !!seen.plain
  try {
    const { body } = http.fetch(file.address, { headers: { Range: 'bytes=0-16383' }, encoding: 'bytes', timeoutMs: timeout(3.5 * SECOND, NAME) })
    const head = Array.from(body.subarray(0, 16384), one => String.fromCharCode(one)).join('')
    if (head.length < 100) return undefined
    const plain = head.includes('fLaC') && !/enca|sinf|pssh/.test(head)
    store.set(key, { plain }, 30 * DAY / SECOND)
    return plain
  } catch (e) {
    log('没有读到无损文件的开头，先放低一档的：' + e.message)
    return undefined
  }
}

// playerOf 整理一首歌的播放信息。files 是能放的，sealed 是上游给了、但是加密的几档的名字，clipped 是只给了试听。
function playerOf(answer) {
  const song = answer.track, player = answer.track_player || {}
  const model = typeof player.video_model === 'string' ? parseJSON(player.video_model) || {} : player.video_model || {}
  const length = Math.round(Number(model.video_duration) * SECOND) || 0, whole = int(song.duration)
  const rows = list(model.video_list).filter(row => row && row.video_meta).flatMap(row =>
    [row.main_url, row.backup_url].map(text).filter(address => /^https?:\/\//.test(address)).map(address => ({ ...row, address })))
  const sealed = QUALITIES.filter(quality => rows.some(row => row.video_meta.quality === quality.name && isSealed(row))).map(quality => quality.label)
  return { answer, song, player, length, whole, files: filesOf(rows), sealed, clipped: !!length && !!whole && length < whole - SHORTER }
}

// isSealed：加密的文件，各处的写法不一样，有一处写了就算。
function isSealed(row) {
  const info = row.encrypt_info || {}, meta = row.video_meta || {}
  return !!(row.encrypt || info.encrypt || info.spade_a || info.kid || row.spade_a || row.play_auth || meta.encrypt || meta.encryption_method || /[#&?](?:auth|spade_a)=/i.test(row.address))
}

// filesOf 从好到差排好，只留普通格式的。
function filesOf(rows) {
  return QUALITIES.map(quality => {
    const row = rows.find(one => one.video_meta.quality === quality.name && !isSealed(one))
    if (!row) return null
    const { vtype, codec_type: codec, size, bitrate, real_bitrate: real, audio_sample_rate: rate } = row.video_meta
    const address = row.address, format = text(vtype).toLowerCase()
    if (!address || !(quality.codec || AAC).test(text(codec)) || !(format === 'm4a' || format === 'mp4' || quality.codec && format === 'flac')) return null
    return { quality, address: https(address), size: int(size), bitrate: int(real || bitrate), container: format === 'flac' ? 'flac' : 'mp4', sampleRate: int(rate) }
  }).filter(Boolean)
}

function variant({ quality, address, size, bitrate, container, sampleRate }, durationMs, expiresAt) {
  return {
    key: quality.key, tier: quality.tier, label: quality.label, url: address, expiresAt, delivery: { direct: false },
    media: compact({ container, codec: quality.codec ? 'flac' : 'aac', bitrate: bitrate || undefined, sampleRate: sampleRate || undefined, channels: 2, size: size || undefined, durationMs: durationMs || undefined }), cache: AUDIO_CACHE,
  }
}

// deniedReason 说明为什么没有完整版。登录失效时上游不报错，照样给试听，所以登录过的要先核对一次，失效就抛出去。
function deniedReason(song, sealed, refused) {
  if (refused) return { reason: 'other', message: t('refused_guest', '{reason}。这一次按没有登录取的', { reason: refused }) }
  const seen = signedIn ? checkSession() : null
  if (sealed.length) return { reason: 'other', message: t('encrypted', '汽水音乐给这首歌的是加密文件（{files}），这个插件不取加密的', { files: sealed }) }
  if (song.label_info && song.label_info.only_vip_playable) {
    if (!seen) return { reason: 'vip', message: t('vip', '这首歌要汽水音乐会员才能听完整的。有会员的话，在插件页登录') }
    const plan = seen.plan || t('plan_unclear', '不清楚有没有会员')
    return { reason: 'vip', message: seen.member && !seen.svip ? t('vip_higher', '这首歌要会员才能听完整的。登录的账号：{plan}，汽水音乐只给了试听，可能要更高一档的 SVIP', { plan })
      : t('vip_preview', '这首歌要会员才能听完整的。登录的账号：{plan}，汽水音乐只给了试听', { plan }) }
  }
  return { reason: 'other', message: t('no_address', '汽水音乐没有给出这首歌的播放地址，可能是版权或地区限制') }
}

function lyrics(q) {
  const ref = q.ref || {}
  if (ref.type !== 'track') throw fail('unsupported', t('lyrics_songs_only', '只有歌曲才有歌词'))
  const found = askTrack(ref).lyric || {}, content = text(found.content)
  if (!content) return { documents: [] }
  if (INSTRUMENTAL.test(content.replace(/<[\d,]+>/g, '').slice(0, 300))) return { documents: [], instrumental: true }
  const documents = []
  const lines = found.type === 'krc' ? krcLines(content).filter(line => line.text) : []
  if (lines.length) documents.push(compact({ role: 'original', lang: languageOf(lines.map(line => line.text).join('\n')), timing: lines.some(line => line.words.length) ? 'word' : 'line', lines }))
  else if (cleanLRC(content)) documents.push(compact({ role: 'original', lang: languageOf(content), timing: /^\[\d+:\d+/m.test(content) ? 'line' : 'none', lrc: cleanLRC(content) }))
  const other = found.translations && typeof found.translations === 'object' ? text(found.translations.cn || Object.values(found.translations).find(value => typeof value === 'string' && value)) : ''
  if (documents.length && cleanLRC(other)) documents.push({ role: 'translation', lang: 'zh', timing: 'line', lrc: cleanLRC(other) })
  return { documents }
}

// ---- 收藏 ----
//
// 只由用户点击触发。不重试：超时不代表没做成，由 FYMS 读一次再决定。

const WRITE = { account: true, bucket: 'write' }

function targets(q) {
  const items = list(q.items).filter(item => item.ref && idOf(item.ref.id)).slice(0, 50), type = items.length ? items[0].ref.type : ''
  if (items.some(item => item.ref.type !== type)) throw fail('unsupported', t('one_kind', '一次只能改同一种内容'))
  return { type, ids: items.map(item => item.ref.id) }
}

// 每一种的路径和请求内容。取消收藏是同一个路径后面加 /delete。
const songs = ids => ids.map(id => ({ id, type: 'track' }))
const FAVORITES = {
  track: { path: 'media', body: (ids, on) => on ? { scene: 'track', collect_action: 1, media: songs(ids) } : { media: songs(ids) } },
  album: { path: 'album', body: ids => ({ album_ids: ids }) }, artist: { path: 'artist', body: ids => ({ artist_ids: ids }) }, playlist: { path: 'playlist', body: ids => ({ playlist_ids: ids }) },
}

function favorite(q) {
  needLogin()
  const { type, ids } = targets(q), kind = FAVORITES[type]
  if (!ids.length) return { done: [] }
  if (!kind) throw fail('unsupported', t('no_favorite', '不支持收藏这种内容'))
  try { pc('pc/me/collection/' + kind.path + (q.on ? '' : '/delete'), kind.body(ids, !!q.on), WRITE) } catch (e) {
    if (e.code === 'rate_limited' && e.notAsked) return { done: [], failed: ids.map(id => ({ id, message: e.message, later: true })), retryAfterMs: e.retryAfterMs }
    if (!e.upstream) throw e
    return { done: [], failed: ids.map(id => ({ id, message: t('refused_favorite', '汽水音乐没有接受这次收藏：{reason}', { reason: e.message }) })) }
  }
  return { done: ids }
}

// savedIn 翻账号里收藏的内容，直到要找的都找着了，或者翻完。没翻完又没找着的，不能说成没有收藏。
function savedIn(ids, read) {
  const found = new Set()
  for (let cursor = '0'; ;) {
    const page = read(cursor)
    for (const id of page.ids) found.add(id)
    if (!page.next || ids.every(id => found.has(id))) return found
    if (remaining() < 1.5 * SECOND) throw fail('unavailable', t('too_many_saved', '汽水音乐账号里收藏的太多，没有读完'))
    cursor = page.next
  }
}

const LIKED_PAGE = 100
function isFavorite(q) {
  needLogin()
  const { type, ids } = targets(q)
  if (!ids.length) return { ids }
  let read
  if (type === 'track') {
    const liked = likedList()
    read = cursor => {
      const answer = askPlaylist(liked, cursor, LIKED_PAGE, true)
      return { ids: songsIn(answer).map(item => item.ref.id), next: more(answer, cursor) }
    }
  } else if (type === 'artist') read = cursor => { const page = artistPage(cursor); return { ids: page.rows.map(row => row.id), next: page.next } }
  else if (type === 'album' || type === 'playlist') read = cursor => { const page = savedPage(type, cursor); return { ids: page.rows.map(row => row.id), next: page.next } }
  else throw fail('unsupported', t('no_favorite', '不支持收藏这种内容'))
  const saved = savedIn(ids, read)
  return { ids: ids.filter(id => saved.has(id)) }
}

// ---- 粘贴链接 ----

const LINK_KEYS = { track_id: 'track', album_id: 'album', artist_id: 'artist', playlist_id: 'playlist' }
const LINK_HOSTS = ['qishui.com', 'www.qishui.com', 'music.douyin.com', 'qishui.douyin.com']
const MAX_HOPS = 4
function parseLink(q) {
  let address = linkIn(q.url)
  for (let hop = 0; address && hop < MAX_HOPS; hop++) {
    if (!LINK_HOSTS.includes(hostOf(address))) return null
    const values = query(address)
    const key = Object.keys(LINK_KEYS).find(name => /^[1-9]\d{5,19}$/.test(text(values[name])))
    if (key) return { ref: { type: LINK_KEYS[key], id: text(values[key]) } }
    // App 分享的是短链接，跳一次到带编号的网页。
    const response = http.fetch(https(address), { headers: { 'User-Agent': WEB_AGENT }, redirect: 'manual', timeoutMs: timeout(5 * SECOND, NAME) })
    const next = text(response.headers.Location)
    address = next ? url.resolve(address, next) : ''
  }
  return null
}

// ---- 登录 ----
//
// 三种方式：扫码，手机号加短信，粘贴 Cookie。扫码时对方要求再验证短信的，在同一个窗口里发、填（86-sms.js）。
// 滑块、刷脸这类不代做，也不绕过，请管理员改用粘贴 Cookie。
// 出错时的说明里写上代码、字段名和 Cookie 的名字，方便对照，不写值。

const PASSPORT = 'https://api.qishui.com/passport/'
const PC_VERSION = '3.7.0'
const HOW_TO_PASTE = [
  t('paste_1', '汽水音乐没有能登录的网页版，Cookie 要从官方电脑客户端里取：'),
  t('paste_2', '1. 在 Windows 电脑上装官方的「汽水音乐」，登录有会员的账号。要做滑块、短信验证时，就在那里做。然后完全退出客户端，不要点「退出登录」。'),
  t('paste_3', '2. 按 Win+R，粘贴 %AppData%\\SodaMusic\\Network，回车，会打开一个文件夹，里面有一个叫 Cookies 的文件。'),
  t('paste_4', '3. 用免费的 DB Browser for SQLite（sqlitebrowser.org）打开它，点「浏览数据」，表选 cookies。'),
  t('paste_5', '4. 找到 host_key 是 .qishui.com、name 是 sessionid 的那一行，复制 value 那一格，粘贴到下面。同样位置的 sid_guard 也有时，写成 sessionid=…; sid_guard=… 更好，能看出登录管到哪天。'),
].join('\n')
const USE_PASTE = t('use_paste', '请换成「粘贴 Cookie」，那里写了怎么取')

function methods() {
  return { items: [
    { id: 'qr', label: t('way_qr', '扫码'), kind: 'qrcode', help: t('way_qr_help', '用手机上的汽水音乐或抖音扫，要用有会员的那个账号。确认以后可能还要短信验证，就在这个窗口里发、填。') },
    { id: 'sms', label: t('way_sms', '短信验证码'), kind: 'sms', help: t('way_sms_help', '填账号绑定的手机号。汽水音乐不一定肯发，发不出来就用「扫码」。') },
    { id: 'paste', label: t('way_paste', '粘贴 Cookie'), kind: 'cookie', help: HOW_TO_PASTE },
  ] }
}

// register 像官方客户端第一次启动那样登记一次设备，以后一直用它。登记不上就用编出来的编号，照样能试。
function register() {
  if (store.get('device')) return
  const cdid = uuid()
  const header = {
    device_id: '', install_id: '', os: 'Windows', device_platform: 'PC', sdk_version: '1.0', sdk_version_code: 1, aid: 386088, mc: '00:00:00:00:00:00', channel: 'official', package: 'com.soda.music',
    language: 'zh-CN', app_version: PC_VERSION, os_version: 'Windows 10: 10.0', device_model: 'no detected', time_zone: 'Asia/Shanghai', tz_name: 'Asia/Shanghai', tz_offset: 0, resolution: 'no detected',
    app_region: 'cn', app_language: 'zh-CN', display_name: '汽水音乐', pc_uuid: cdid, pc_serial: '',
  }
  const query = { aid: 386088, channel: 'official', os: 'Windows', os_version: header.os_version, device_platform: 'PC', app_version: PC_VERSION }
  try {
    const response = http.fetch('https://api.qishui.com/service/2/desktop/device_register/?' + form(query), {
      method: 'POST', headers: { 'User-Agent': PC_HEADERS['User-Agent'], 'Content-Type': 'application/json' }, body: JSON.stringify({ header, gen_time: Date.now(), magic_tag: 'ss_app_log' }),
      bucket: 'login', redirect: 'manual', timeoutMs: timeout(4 * SECOND, NAME),
    })
    const got = parseJSON(response.body) || {}, own = { device: text(got.device_id_str), install: text(got.install_id_str), cdid }
    if (/^[1-9]\d{9,19}$/.test(own.device) && /^[1-9]\d{9,19}$/.test(own.install)) store.set('device', own)
  } catch (e) { /* 用编出来的 */ }
}
function uuid() {
  const hex = crypto.md5(text(call.instanceId) + ' ' + Date.now() + ' ' + Math.random())
  return [hex.slice(0, 8), hex.slice(8, 12), '4' + hex.slice(13, 16), 'a' + hex.slice(17, 20), hex.slice(20)].join('-')
}

// passport 问一次登录用的接口。values 有就用表单 POST。
function passport(path, { cookies, values, query: extra } = {}) {
  checkCooling('login', LIMITED)
  const own = device()
  const common = {
    aid: 386088, device_id: own.device, iid: own.install, cdid: text(own.cdid), device_platform: 'PC', version_code: PC_VERSION, version_name: PC_VERSION, channel: 'official', os: 'Windows', language: 'zh',
    passport_jssdk_version: '4.2.3', passport_jssdk_type: 'lite', is_from_ttaccountsdk: 1, account_sdk_source: 'web',
  }
  const headers = compact({ 'User-Agent': PC_HEADERS['User-Agent'], Accept: 'application/json', Cookie: cookies && cookieLine(cookies), 'x-tt-passport-csrf-token': cookies && cookies.passport_csrf_token, 'x-tt-passport-verify-portrait': own.cdid && own.cdid + '.login', 'Content-Type': values && 'application/x-www-form-urlencoded' })
  const response = http.fetch(PASSPORT + path + '?' + form(Object.assign(common, extra)), Object.assign({ headers, bucket: 'login', redirect: 'manual', timeoutMs: timeout(8 * SECOND, NAME) }, values ? { method: 'POST', body: form(values) } : {}))
  if (response.status === 429 || response.status === 403) throw coolDown('login', LIMITED)
  const answer = parseJSON(response.body)
  if (!answer || typeof answer !== 'object') throw fail('unavailable', t('login_bad_answer', '汽水音乐的登录接口返回了看不懂的内容（状态码 {status}）', { status: response.status }))
  return { answer, data: answer.data || {}, response }
}

const NEXT = { next: 'https://api.qishui.com', need_logo: false, need_short_url: false, is_new_login: 1 }
const QR_TEXT = t('scan', '用汽水音乐或抖音 App 扫码')

function start(q) {
  if (q.method === 'paste') return { step: 'form', state: JSON.stringify({ way: 'paste' }), form: [{ key: 'cookie', label: t('cookie', 'Cookie 或 sessionid'), type: 'secret', placeholder: 'sessionid=…; sid_guard=…' }] }
  if (q.method === 'sms') return phoneForm()
  if (q.method !== 'qr') throw fail('unsupported', t('no_method', '不支持这种登录方式'))
  register()
  const { answer, data, response } = passport('web/get_qrcode/', { query: NEXT })
  if (wantsPerson(answer, response)) return failed(cannot(answer, response))
  const token = text(data.token), image = text(data.qrcode)
  if (!token || !image) throw fail('unavailable', t('no_qr', '取不到二维码（{reason}），稍后再试，或者换成「粘贴 Cookie」', { reason: troubleOf(answer) }))
  return {
    step: 'qrcode', state: JSON.stringify({ way: 'qr', token, cookies: merged({}, response) }), message: QR_TEXT, qr: { image: image.startsWith('data:') ? image : 'data:image/png;base64,' + image }, pollAfterMs: 2000,
    expiresAt: Math.min(int(data.expire_time) * SECOND || Infinity, Date.now() + 5 * MINUTE),
  }
}

function failed(message) { return { step: 'failed', message } }

// troubleOf 写出对方的代码和说明，没有就写回答里有哪些字段。
function troubleOf(answer) {
  const data = answer.data || {}, code = int(data.error_code || answer.status_code), said = plain(data.description).slice(0, 60)
  if (!code && !said) return t('trouble_fields', '回答里有：{names}', { names: names(data) })
  return !code ? said : said ? t('trouble_both', '代码 {code}，{said}', { code, said }) : t('trouble_code', '代码 {code}', { code })
}

function poll(q) {
  const state = parseJSON(q.state) || {}
  if (state.way === 'paste') return pollPaste(q.input || {})
  if (state.way === 'phone') return pollPhone(q.input)
  if (state.way === 'code') return pollCode(state, q.input)
  if (state.way === 'login') return loginBySms(state)
  if (state.way === 'check') return finish(state.cookies, state.from, int(state.tries))
  if (state.way !== 'qr') return failed(t('login_cut', '登录已经中断，请重新开始'))
  const { answer, data, response } = passport('web/check_qrconnect/', { cookies: state.cookies, query: state.verified && { isResend: true }, values: Object.assign({ is_frontier: true, token: state.token }, state.verified, NEXT) })
  const cookies = merged(state.cookies, response), at = text(data.status).toLowerCase()
  if (wantsPerson(answer, response)) return verify(answer, response, cookies, { way: 'qr', token: state.token, verified: state.verified })
  if (int(data.error_code)) return failed(t('login_failed', '没有登录成功（{reason}）。重新获取二维码再试一次，还不行，{paste}', { reason: troubleOf(answer), paste: USE_PASTE }))
  const waiting = message => ({ step: 'waiting', state: JSON.stringify(Object.assign({}, state, { cookies })), message, pollAfterMs: 2000 })
  if (/^(?:confirm(?:ed)?|3)$/.test(at) || data.session_cookie || data.auth || sessionOf(cookies)) return collect(data, cookies)
  if (/^(?:scan(?:ned)?|2)$/.test(at)) return waiting(t('scanned', '已扫码，请在手机上确认'))
  if (/^(?:expired|4)$/.test(at)) return Object.assign(failed(t('qr_expired', '二维码已过期，请重新获取')), state.verified ? {} : { expired: true })
  if (/^(?:refused|rejected|cancel(?:l?ed)?|5)$/.test(at)) return failed(t('canceled', '手机上取消了登录'))
  if (/^(?:new|waiting|1)$/.test(at)) return waiting(QR_TEXT)
  return waiting(t('still_waiting', '还在等手机确认（状态：{status}）', { status: at.slice(0, 20) || names(data) }))
}

// collect 在确认以后把登录信息收齐。几个地方都可能给：Set-Cookie、session_cookie、auth.sessionid，或者要再打开一个地址。
function collect(data, cookies, done = t('done_phone', '手机上确认了')) {
  if (data.session_cookie) Object.assign(cookies, pairsOf(text(data.session_cookie)))
  if (data.auth && data.auth.sessionid) cookies.sessionid = text(data.auth.sessionid)
  let next = text(data.redirect_url)
  for (let hop = 0; hop < 3 && !sessionOf(cookies) && hostOf(next) === 'api.qishui.com'; hop++) {
    const response = http.fetch(https(next), { headers: { 'User-Agent': PC_HEADERS['User-Agent'], Cookie: cookieLine(cookies) }, redirect: 'manual', bucket: 'login', timeoutMs: timeout(5 * SECOND, NAME) })
    merged(cookies, response)
    const target = text((response.headers || {}).Location)
    next = target ? url.resolve(next, target) : ''
  }
  const from = { answer: names(data), cookies: names(cookies) }
  if (!sessionOf(cookies)) return failed(t('no_session', '{done}，但是汽水音乐没有给登录信息（{from}）。{paste}', { done, from: fromText(from), paste: USE_PASTE }))
  return finish(cookies, from, 0)
}

// fromText 写出登录信息从哪里来。from 要放进 state，那里带不了几种语言，所以只放名字，用到时再写成话。
function fromText(from) {
  return from.pasted ? t('from_paste', '粘贴的有：{names}', { names: from.pasted }) : t('from_answer', '回答里有：{names}；Cookie 有：{cookies}', { names: from.answer, cookies: from.cookies })
}

// merged 把回答里的 Set-Cookie 并进去。空的是要求删掉。
function merged(cookies, response) {
  const got = response.cookies || {}
  for (const name of Object.keys(got)) if (text(got[name])) cookies[name] = text(got[name]); else delete cookies[name]
  return cookies
}

// 登录凭据就是 sessionid，别的几个名字里是同一个值。
function sessionOf(cookies) { return text(cookies.sessionid || cookies.sessionid_ss || cookies.sid_tt) || decodeSafe(text(cookies.sid_guard)).split('|')[0] }
function decodeSafe(value) {
  try { return decodeURIComponent(value) } catch (e) { return value }
}

// pairsOf 认几种写法：「a=1; b=2」、一行一个、浏览器插件导出的 JSON、cookies.txt，前面带着 Cookie: 也行。
function pairsOf(pasted) {
  const found = {}, set = (name, value) => { if (LOGIN_COOKIE.test(name) && value && !/[\s;,"]/.test(value)) found[name] = value }
  const accepts = (domain, hostOnly, path) => {
    const host = text(domain).toLowerCase().replace(/^\./, '')
    return (!path || path === '/') && (host === 'api.qishui.com' || host === 'qishui.com' && !hostOnly)
  }
  const json = /^\s*[[{]/.test(pasted) ? parseJSON(pasted) : undefined
  if (Array.isArray(json)) {
    for (const row of json) {
      if (!row || !accepts(row.domain, row.hostOnly, row.path) || row.secure !== undefined && typeof row.secure !== 'boolean') continue
      set(text(row.name), text(row.value))
    }
  } else if (json) {
    if (json.domain === undefined) Object.keys(json).forEach(name => typeof json[name] === 'string' && set(name, text(json[name])))
  } else {
    if (/^\s*[[{]/.test(pasted)) return found
    for (const part of pasted.replace(/^\s*cookie\s*:/i, '').split(/[;\r\n]+/)) {
      const cells = part.replace(/^#HttpOnly_/, '').split('\t')
      if (cells.length >= 7) {
        if (accepts(cells[0], cells[1] !== 'TRUE', cells[2]) && /^(TRUE|FALSE)$/.test(cells[3])) set(text(cells[5]), text(cells[6]))
        continue
      }
      const at = part.indexOf('=')
      if (at > 0) set(text(part.slice(0, at)), text(part.slice(at + 1)).replace(/^"|"$/g, ''))
    }
  }
  return found
}

function pollPaste(input) {
  const pasted = text(input.cookie), cookies = /^[0-9a-f]{20,64}$/i.test(pasted) ? { sessionid: pasted } : pairsOf(pasted), session = sessionOf(cookies)
  if (!session) return failed(Object.keys(cookies).length ? t('paste_no_session', '里面没有 sessionid（只有：{names}）', { names: names(cookies) }) : t('paste_unknown', '没有认出来。请只粘贴 sessionid 那一行的 value，是一串字母和数字'))
  if (!cookies.sessionid) cookies.sessionid = session
  register()
  return finish(cookies, { pasted: names(cookies) }, 0)
}

// 只留登录用的字段，旧版导入的也在发出前过滤。目标始终是 HTTPS。
const LOGIN_COOKIE = /^(?:sessionid|sessionid_ss|sid_tt|sid_guard|sid_ucp_v1|ssid_ucp_v1|uid_tt|uid_tt_ss|passport_csrf_token|passport_csrf_token_default|passport_mfa_token|odin_tt|ttwid|n_mh|d_ticket|session_tlb_tag|multi_sids)$/
function trimmed(cookies) {
  return Object.fromEntries(Object.entries(cookies).filter(([name, value]) => LOGIN_COOKIE.test(name) && value.length < 2000))
}

// finish 问一次账号资料，确认能用才算登录成功。刚确认完就断网时不能让人重扫：把登录信息留在 state 里，下一次接着问。
const CHECK_TRIES = 5
function finish(found, from, tries) {
  let cookies = trimmed(found)
  signedIn = { cookies }
  for (const lane of tries ? [] : ['default', 'login', 'write']) store.delete('cool:account:' + lane) // 上一个账号被限制，和这一个无关
  let user
  try { user = whoami() } catch (e) {
    if (e.code === 'auth_expired') return failed(t('login_rejected', '汽水音乐不认这份登录信息（代码 {code}；{from}）。可能已经失效，请重新取一次', { code: LOGIN_NEEDED, from: fromText(from) }))
    if (tries + 1 >= CHECK_TRIES) throw e
    return { step: 'waiting', state: JSON.stringify({ way: 'check', cookies, from, tries: tries + 1 }), message: t('checking', '已经拿到登录信息，正在核对账号'), pollAfterMs: 3000 }
  }
  cookies = trimmed(signedIn.cookies) // 刚才那一问可能又换了新的
  signedIn = compact({ cookies, uid: user.id, expiresAt: expiryOf(cookies), refreshAfter: Date.now() + RENEW_EVERY })
  return { step: 'done', credential: signedIn, profile: profileOf(user) }
}

// expiryOf 看登录管到什么时候。sid_guard 是「编号|签发时间|有效秒数|到期日期」。没有它就不写，不猜。
function expiryOf(cookies) {
  const [, from, seconds] = decodeSafe(text(cookies.sid_guard)).split('|').map(int), until = (from + seconds) * SECOND
  return from > 1e9 && seconds > 0 && until > Date.now() ? until : undefined
}

// ---- 账号和会员 ----

function whoami(maxMs) {
  const answer = pc('pc/me', undefined, { account: true, bucket: 'login', maxMs })
  const info = answer.my_info || answer.data && answer.data.my_info || {}, id = text(info.id || info.user_id)
  if (!id) throw fail('unavailable', t('no_account', '汽水音乐没有给出账号资料（回答里有：{names}）', { names: names(answer) }))
  const face = info.medium_avatar_url || info.larger_avatar_url
  return { id, name: plain(info.nickname) || '汽水音乐用户', avatar: typeof face === 'string' ? https(face) : (picture(face) || {}).url, vip: info.is_vip === true, stage: text(info.vip_stage).toLowerCase() }
}

// moment 读时间：秒、毫秒，或「2027-03-01 12:00:00」这样的北京时间。只有日期的算那天中午，免得换时区显示成前一天。
function moment(value) {
  const raw = text(value)
  if (/^\d{10}$/.test(raw)) return int(raw) * SECOND
  if (/^\d{13}$/.test(raw)) return int(raw)
  if (/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:?\d\d)$/.test(raw)) return Date.parse(raw) || 0
  const [, y, m, d, hh, mm = 0, ss = 0] = /^(\d{4})[-./年](\d{1,2})[-./月](\d{1,2})日?(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(raw) || []
  return y ? Date.UTC(+y, m - 1, +d, hh === undefined ? 12 : +hh, +mm, +ss) - 8 * HOUR : 0
}

// membershipOf 读会员。名称照接口给的写：认不出的档位把原文带上，不猜。
function membershipOf(user) {
  let info = {}
  try { info = pc('pc/commerce/me/subscription', undefined, { account: true, bucket: 'login' }).subs_info || {} } catch (e) { if (e.code === 'auth_expired') throw e }
  const now = Date.now(), details = info.membership_detail_map || {}, stage = text(info.vip_stage || user.stage).toLowerCase()
  const alive = Object.keys(details).map(name => ({ name: name.toLowerCase(), until: moment(details[name] && details[name].expire_time) })).filter(one => one.until > now).sort((a, b) => b.until - a.until)
  const top = alive.find(one => one.name.includes('svip')), svip = !!top || stage.includes('svip')
  const member = svip || !!alive.length || info.is_vip === true || user.vip
  if (!member) return { plan: t('plan_none', '没有会员'), member, svip }
  const known = !stage || stage === 'vip' || stage === 'free'
  return { plan: svip ? 'SVIP' : known ? 'VIP' : t('plan_vip_stage', 'VIP（{stage}）', { stage: stage.slice(0, 20) }), member, svip, until: (top || {}).until || moment(info.expire_date) || (alive[0] || {}).until || undefined, free: moment((info.play_entitlements || {}).expire_at) > now }
}

// profileOf：普通 VIP 能听哪些，歌曲上标得不准，不写 access，以播放时为准。
function profileOf(user) {
  const { plan, until, member, svip, free } = membershipOf(user)
  remember(user, { plan, member, svip })
  return compact({ name: user.name, avatar: user.avatar, plan, planExpiresAt: until, access: svip ? ['free', 'vip', 'svip'] : member || free ? undefined : ['free'] })
}

// ---- 登录还有没有效 ----
//
// 登录失效时，取播放地址的接口不报错，照样给试听。所以登录着却只拿到试听时，问一次账号资料。
// 没有会员的本来就只有试听，十分钟问一次；有会员还这样就不对劲，一分钟后再问。

const SESSION_CHECK = 10 * MINUTE, MEMBER_CHECK = MINUTE
function seenKey(uid) { return 'seen:' + crypto.md5('qishui ' + uid).slice(0, 16) }
function remember(user, plan) { store.set(seenKey(user.id), Object.assign({ at: Date.now() }, plan), 7 * DAY / SECOND) }

function checkSession() {
  const seen = store.get(seenKey(signedIn.uid)) || {}
  if (seen.at && Date.now() - seen.at < (seen.member ? MEMBER_CHECK : SESSION_CHECK) || remaining() < 1.5 * SECOND) return seen
  try {
    const user = whoami(3 * SECOND), svip = user.stage.includes('svip')
    const now = seen.member === user.vip ? seen : { plan: svip ? 'SVIP' : user.vip ? 'VIP' : t('plan_none', '没有会员'), member: user.vip || svip, svip }
    remember(user, { plan: now.plan, member: now.member, svip: now.svip })
    return now
  } catch (e) {
    if (e.code === 'auth_expired') throw e
    return seen // 没问到，下次再说
  }
}

// ---- 续期 ----

const RENEW_EVERY = DAY // 每天续一次，也顺便看登录还有没有效

// refresh 像官方客户端那样报一次到，对方给了新的登录信息就换上，再用账号资料核对。
// 只有账号资料说没有登录才算失效：报到的接口不认，不代表登录没用了。
function refresh() {
  let cookies = Object.assign({}, signedIn.cookies)
  try {
    const { response, answer, data } = passport('token/beat/web/', { cookies })
    const got = response.cookies || {}
    if (response.status === 200 && answer.message === 'success' && !int(answer.error_code || data.error_code || answer.status_code) &&
        ['sessionid', 'sid_tt', 'sid_guard'].some(name => text(got[name]))) merged(cookies, response)
  } catch (e) { if (e.code === 'rate_limited') throw e }
  const old = signedIn
  if (!cookies.sessionid) cookies.sessionid = sessionOf(cookies)
  // 新的被拒绝或账号不对，先用原来的再核对。核对超时让宿主保留旧凭据。
  const verify = () => {
    if (whoami().id !== old.uid) throw fail('unavailable', t('account_changed', '汽水音乐返回的账号不一致，请稍后再试'))
  }
  try {
    if (cookieLine(cookies) !== cookieLine(old.cookies)) {
      signedIn = { cookies, uid: old.uid }
      try { verify() } catch (e) {
        if (e.code === 'rate_limited') throw e
        signedIn = old
        verify()
      }
    } else verify()
  } catch (e) {
    if (e.code === 'auth_expired') throw fail('auth_required', t('login_dead', '汽水音乐的登录失效了。免费的歌照常能放，会员歌暂时只有试听。'))
    throw e
  }
  cookies = signedIn.cookies
  return { step: 'done', credential: compact({ cookies: trimmed(cookies), uid: old.uid, expiresAt: expiryOf(cookies), refreshAfter: Date.now() + RENEW_EVERY }) }
}

function status() {
  try { return { state: 'ok', profile: profileOf(whoami()) } } catch (e) {
    if (e.code === 'auth_expired') return { state: 'expired' }
    throw e
  }
}

// ---- 短信 ----
//
// 两处用到：手机号加短信登录；扫码确认以后，对方要求再验证一次短信。
// - 只在用户点「发送验证码」「重新发送」的那一次发（旧版 FYMS 没有这两个按钮，改成填 0），一分钟最多一次，发不出去不自动再试。
// - 手机号和验证码只在 state 里，FYMS 把它放在内存，登录结束就没了。不写进 store、日志和说明。

const SMS_GAP = MINUTE
const SMS_WAY = 'mobile_sms_verify', WAYS = { face_verify: t('check_face', '刷脸'), pwd_verify: t('check_password', '登录密码'), mobile_up_sms_verify: t('check_send', '用手机发短信到指定号码'), oauth_douyin_verify: t('check_douyin', '在抖音里确认'), qr_code_verify: t('check_qr', '再扫一次码'), push_verify: t('check_push', '在手机上点确认') }
const SEND = 'web/send_code/', CHECK_CODE = 'web/validate_code/', SMS_LOGIN = 'web/sms_login/'
const SESSION_GONE = 1, TOO_OFTEN = 7
const HOME = 'https://api.qishui.com'

// hidden 是登录接口传手机号、验证码、短信用途的写法：每个字节异或 5，写成十六进制，同时带上 mix_mode。
function hidden(value) { return Array.from(text(value), char => (char.charCodeAt(0) ^ 5).toString(16).padStart(2, '0')).join('') }

// phoneOf 认 11 位大陆号码，和「+国家码 号码」。认不出返回空的。
function phoneOf(typed) {
  const value = text(typed).normalize('NFKC'), local = value.replace(/^(?:\+|00)86/, '').replace(/[\s-]/g, '')
  if (/^1[3-9]\d{9}$/.test(local)) return '+86 ' + local
  const [, code, rest] = /^\+([1-9]\d{0,2})[\s-]+([\d\s-]{5,16})$/.exec(value) || []
  return code && code !== '86' ? '+' + code + ' ' + rest.replace(/[\s-]/g, '') : ''
}
// maskedPhone 只留前三位和后四位。对方给的多半已经带星号。
function maskedPhone(value) {
  const shown = text(value).replace(/^\+86\s*/, '').replace(/[^\d*+ ]/g, '').slice(0, 24)
  return /\*/.test(shown) || !shown ? shown : shown.length < 8 ? '' : shown.slice(0, 3) + '****' + shown.slice(-4)
}

// saidOf 是对方的原话，去掉代码、网址和长数字：数字可能是手机号。
function saidOf(data) {
  const said = plain(data.description).replace(/https?:\/\/\S+/g, '').replace(/[（(]?(?:错误码|代码|code)\s*[:：=]?\s*\d+[)）]?/gi, '').replace(/\d{5,}/g, '…').replace(/[。，,\s]+$/, '').slice(0, 80)
  return said ? t('said', '汽水音乐说：{said}', { said }) : t('no_reason', '汽水音乐没有说明原因')
}

// ---- 对方要求再验证一次 ----

function wantsPerson(answer, response) {
  const data = answer.data || {}
  return int(data.error_code) === 2046 || !!text(data.captcha) || text(data.account_flow).toLowerCase() === 'verify' || wantsCheck(response)
}

// decisionOf 把验证要求收齐：可能在 data 里、外层，或者一个响应头里，有的再包一层，是 JSON 或 a=1&b=2 的文字。
function headOf(response, name) { return text((response.headers || {})[Object.keys(response.headers || {}).find(one => one.toLowerCase() === name)]) }
function decisionHead(response) {
  const raw = headOf(response, 'x-tt-verify-passport-decision')
  return parseJSON(raw) || parseJSON(decodeSafe(raw))
}
function decisionOf(answer, response) {
  const sources = [answer.data, answer, decisionHead(response)]
  const look = (value, name, depth) => {
    if (typeof value === 'string') value = /^\s*[[{]/.test(value) ? parseJSON(value) : /^[\w.-]+=[^\s]*&/.test(value) ? query('?' + value) : undefined
    if (!value || typeof value !== 'object' || depth > 4) return undefined
    if (!Array.isArray(value) && value[name]) return value[name]
    for (const one of Object.values(value)) { const found = look(one, name, depth + 1); if (found) return found }
    return undefined
  }
  return name => { for (const source of sources) { const found = look(source, name, 0); if (found) return found } return undefined }
}

// flat 把 biz_params 换成一层的参数：可能是对象、JSON 文字，或者 a=1&b=2。
function flat(value) {
  const object = typeof value === 'string' ? parseJSON(value) || query('?' + value) : value
  if (!object || typeof object !== 'object' || Array.isArray(object)) return {}
  return Object.fromEntries(Object.entries(object).filter(([, one]) => one !== undefined && one !== null).map(([name, one]) => [name, typeof one === 'object' ? JSON.stringify(one) : String(one)]))
}

const CARRY = ['std_verify_flow_id', 'std_verify_scene', 'std_verify_template', 'std_verify_token', 'std_verify_type', 'passport_mfa_retry_tag']

function waysIn(find) { return list(parseJSON(find('verify_ways')) || find('verify_ways')).filter(one => one && one.verify_way) }
function namesOf(ways) { return ways.map(one => WAYS[one.verify_way] || (one.verify_way === SMS_WAY ? t('way_sms_check', '短信') : t('way_other', '别的方式 {way}', { way: text(one.verify_way).slice(0, 30) }))) }
// shapeOf 写出回答里有哪些字段，只有名字。对方的写法变了时，靠它才知道该改哪里。most 是每一处最多写几个。
function shapeOf(answer, response, most) {
  const keys = value => Object.keys(value || {}).slice(0, most), head = decisionHead(response)
  return [t('shape_data', '{names}', { names: keys(answer.data) }), t('shape_outer', '外层 {names}', { names: keys(answer) }), head && t('shape_head', '验证头 {names}', { names: keys(head) }), headOf(response, 'bdturing-verify') && t('shape_slider', '滑块头')].filter(Boolean).join(t('semicolon', '；'))
}
// cannot 说明为什么做不了。只有看到滑块的证据才说是滑块。
function cannot(answer, response) {
  const ways = waysIn(decisionOf(answer, response)), slider = text((answer.data || {}).captcha) || headOf(response, 'bdturing-verify')
  if (ways.length && !ways.some(one => one.verify_way === SMS_WAY)) return t('cannot_ways', '汽水音乐这次要求的验证是：{ways}，这里做不了。{paste}（代码 2046）', { ways: namesOf(ways), paste: USE_PASTE })
  if (slider) return t('cannot_slider', '汽水音乐要求拖滑块或点图。它的验证页只把结果交给官方客户端，这里收不到，所以做不了。过一会儿再扫码试一次，还不行，{paste}', { paste: USE_PASTE })
  return t('cannot_unknown', '汽水音乐要求再验证一次，这一版没有认出要怎么验证（代码 2046；{shape}）。请把这段话发给插件作者，里面没有登录信息。现在先换成「粘贴 Cookie」，那里写了怎么取', { shape: shapeOf(answer, response, 8) })
}

// verify 在对方要求验证时决定怎么办。能发短信就在这个窗口里继续，别的做不了，说清楚。
// back 是验证完接着走的那一步：扫码的再问一次，手机号登录的再登一次。
function verify(answer, response, cookies, back) {
  const find = decisionOf(answer, response), ways = waysIn(find), wanted = namesOf(ways), uid = text(find('encrypt_uid'))
  log('汽水音乐要求验证：' + (ways.map(one => text(one.verify_way).slice(0, 30)).join('、') || '没有写方式') + '；回答里有：' + shapeOf(answer, response, 40))
  if (back.verified) return failed(wanted.length ? t('verify_again_way', '短信验证通过了，但是汽水音乐还要再验证（{ways}）。过一会儿再试，或者{paste}', { ways: wanted, paste: USE_PASTE }) : t('verify_again', '短信验证通过了，但是汽水音乐还要再验证。过一会儿再试，或者{paste}', { paste: USE_PASTE }))
  const sms = ways.find(one => one.verify_way === SMS_WAY)
  if (!uid || ways.length && !sms) return failed(cannot(answer, response))
  const carry = { std_verify_way: SMS_WAY }
  for (const name of CARRY) { const value = text(find(name)); if (value && value.length < 2000) carry[name] = value }
  const state = { way: 'code', cookies, to: maskedPhone((sms || {}).mobile || find('mobile')), sent: false, back, biz: flat(find('biz_params')), carry, who: compact({ encrypt_uid: uid, verify_ticket: text((sms || {}).verify_ticket || find('verify_ticket')), type: hidden(int((sms || {}).act_type) || 22) }) }
  if (JSON.stringify(state).length > 7000) state.cookies = Object.fromEntries(Object.entries(cookies).filter(([name]) => LOGIN_COOKIE.test(name)))
  return codeForm(state)
}

// ---- 两张表单 ----

// hasButtons：FYMS 能不能自己写按钮文字（插件接口 1.7）。旧版只有一个「登录」按钮，也不能没有输入框。
function hasButtons() { return !!call.host }
function phoneForm(message) {
  const placeholder = hasButtons() ? t('phone_hint', '大陆号码填 11 位') : t('phone_hint_old', '点「登录」后，会给它发一条短信')
  return compact({ step: 'form', state: JSON.stringify({ way: 'phone' }), message, submit: t('send_code', '发送验证码'), form: [{ key: 'phone', label: t('phone', '手机号'), type: 'text', placeholder }] })
}
// codeForm 没发过时只有一个「发送验证码」，发过以后填验证码，可以重新发送。旧版没有按钮：填 0 发，再填 0 重发。
function codeForm(state, message) {
  const to = state.to || t('bound_phone', '账号绑定的手机')
  if (hasButtons()) {
    const step = { step: 'form', state: JSON.stringify(state) }
    if (!state.sent) return Object.assign(step, { message: message ? t('need_sms_after', '{message}。还要短信验证，会发到 {to}', { message, to }) : t('need_sms', '还要短信验证，会发到 {to}', { to }), form: [], submit: t('send_code', '发送验证码') })
    return compact(Object.assign(step, { message, form: [{ key: 'code', label: t('code_label', '短信验证码（已发到 {to}）', { to }), type: 'text', placeholder: t('code_hint', '填短信里的数字') }], submit: t('sign_in', '登录'), action: { key: 'resend', label: t('resend', '重新发送'), waitMs: smsWait() } }))
  }
  const field = state.sent ? { label: t('code_label', '短信验证码（已发到 {to}）', { to }), placeholder: t('code_hint_old', '填短信里的数字。没收到，填 0 重发') } : { label: t('need_sms_zero', '还要短信验证，填 0 发到 {to}', { to }), placeholder: t('zero_hint', '填 0，再点「登录」') }
  return compact({ step: 'form', state: JSON.stringify(state), message, form: [Object.assign({ key: 'code', type: 'text' }, field)] })
}

// 没有 input 的是平常的轮询，什么都不做；空的 input 是点了没有输入框的那张表单。
function pollPhone(input) {
  if (!input || input.phone === undefined) return phoneForm()
  const phone = phoneOf(input.phone)
  if (!phone) return phoneForm(t('bad_phone', '手机号不对。大陆号码填 11 位，别的地区写成「+852 号码」'))
  register()
  return sendCode({ way: 'code', cookies: {}, to: maskedPhone(phone), sent: false, who: { mobile: hidden(phone), type: hidden(24) } })
}

function pollCode(state, input) {
  if (!input) return codeForm(state)
  if (input.resend || input.code === undefined && !state.sent) return sendCode(state)
  if (input.code === undefined) return codeForm(state)
  const typed = text(input.code).normalize('NFKC').replace(/\s/g, '')
  if (typed === '0') return sendCode(state)
  if (!state.sent) return codeForm(state, t('not_sent_yet', '短信还没有发。填 0，再点「登录」，就会发'))
  if (!/^\d{4,8}$/.test(typed)) return codeForm(state, t('bad_code_typed', '验证码是短信里的那几位数字'))
  return state.back ? checkCode(state, typed) : loginBySms({ way: 'login', cookies: state.cookies, to: state.to, values: { mobile: state.who.mobile, code: hidden(typed) } }, state)
}

// passportSms 问一次。values 都已经是要发的样子。
function passportSms(path, values, cookies, extra) {
  const got = passport(path, { cookies, query: extra, values: Object.assign({ mix_mode: 1, fixed_mix_mode: 1 }, values) }), code = int(got.data.error_code || got.answer.error_code)
  merged(cookies, got.response)
  const good = !code && /^(?:success|ok)?$/i.test(text(got.answer.message))
  if (!good) log('汽水音乐短信：' + path + ' 没有成功，代码 ' + code)
  return Object.assign(got, { code, good })
}

// ---- 发短信 ----

// 没有连上，请求肯定没有到对方那里。别的错误说不准，可能已经发了。
function neverSent(e) { return e.code === 'rate_limited' || ['dns_failed', 'connect_failed', 'host_not_allowed', 'lan_blocked', 'rate_limited'].includes(e.reason) }

// smsWait 是离下一次能发还有多久，毫秒。
function smsWait() { return Math.max(0, int((store.get('sms') || {}).until) - Date.now()) }

function sendCode(state) {
  const again = message => state.sent || state.back ? codeForm(state, message) : phoneForm(message)
  const wait = Math.ceil(smsWait() / SECOND)
  if (wait > 0) return again(t('wait', '一分钟只能发一次，再等 {seconds} 秒', { seconds: wait }))
  const gap = ms => store.set('sms', { until: Date.now() + ms }, Math.ceil(ms / SECOND)) // 先记下再发：发到一半断了，也算发过
  gap(SMS_GAP)
  let got
  try { got = passportSms(SEND, Object.assign({ is6Digits: 1 }, state.carry, state.back && { copywriting_key: 'qr_connect', ies_safety_diversion_tag: 'mfa' }, state.who), state.cookies) } catch (e) {
    if (neverSent(e)) return again(t('not_sent_error', '短信没有发出去：{reason}', { reason: e.message }))
    state.sent = true
    return codeForm(state, t('maybe_sent', '没有等到汽水音乐的回应，短信可能已经发了。收到就填；一分钟后还没有，再发一次'))
  }
  if (got.good) {
    gap(Math.min(Math.max(int(got.data.retry_time) * SECOND, SMS_GAP), 10 * MINUTE))
    const to = maskedPhone(got.data.mobile)
    if (/\*/.test(to)) state.to = to
    state.sent = true
    return codeForm(state)
  }
  if (wantsPerson(got.answer, got.response)) return failed(t('not_sent_check', '短信没有发出去。{reason}', { reason: cannot(got.answer, got.response) }))
  if (state.back && got.code === SESSION_GONE) return failed(t('scan_again', '这次登录已经过期，请重新扫码'))
  if (!state.back && got.code === TOO_OFTEN) return failed(t('not_sent_first', '短信没有发出去。{reason}。第一次发就这样，多半是它不让服务器用手机号登录。请换成「扫码」：在手机上确认以后，它要短信验证时，也是在这个窗口里发、填。', { reason: saidOf(got.data) }))
  return again(t('not_sent', '短信没有发出去。{reason}', { reason: saidOf(got.data) }))
}

// ---- 填验证码 ----

// checkCode 核对二次验证的短信。通过后不在这一次里接着登录：下一次再问，断网时 FYMS 会自己接着问，不用重新收短信。
function checkCode(state, typed) {
  let got
  try { got = passportSms(CHECK_CODE, Object.assign({}, state.carry, state.who, { code: hidden(typed) }), state.cookies) } catch (e) { return codeForm(state, t('enter_again', '{reason}。请再填一次', { reason: e.message })) }
  if (!got.good) {
    if (got.code === SESSION_GONE) return failed(t('start_again', '这次登录已经过期，请重新开始'))
    return codeForm(state, saidOf(got.data))
  }
  const verified = Object.assign({}, state.biz, state.carry)
  return { step: 'waiting', state: JSON.stringify(Object.assign({}, state.back, { cookies: state.cookies, verified })), message: t('verified', '验证通过，正在登录'), pollAfterMs: 1000 }
}

// loginBySms 用手机号和验证码登录。form 是填验证码的那张表单，不对时退回去；验证过第二次短信再来的没有。
function loginBySms(state, form) {
  const { cookies, values, verified } = state
  let got
  try { got = passportSms(SMS_LOGIN, Object.assign({ service: HOME }, NEXT, verified, values), cookies, verified && { isResend: true }) } catch (e) {
    if (form) return codeForm(form, t('enter_again', '{reason}。请再填一次', { reason: e.message }))
    throw e
  }
  if (wantsPerson(got.answer, got.response)) return verify(got.answer, got.response, cookies, { way: 'login', to: state.to, values, verified })
  if (!got.good) return form && got.code !== SESSION_GONE ? codeForm(form, saidOf(got.data)) : failed(t('sms_login_failed', '没有登录成功。{reason}。请换成「扫码」', { reason: saidOf(got.data) }))
  return collect(got.data, cookies, t('done_code', '验证码对了'))
}

// 各种内容能存多久，单位毫秒。
const CACHE = { search: 10 * MINUTE, searchAll: 10 * MINUTE, suggest: 10 * MINUTE, lyrics: 30 * DAY }
const FRESH_GET = { chart: HOUR, playlist: HOUR, artist: 6 * HOUR }
const LASTING = {
  'album.tracks': DAY, 'artist.tracks': 6 * HOUR, 'artist.albums': 6 * HOUR, 'playlist.tracks': HOUR, 'chart.tracks': HOUR, home: HOUR, charts: HOUR, playlists: HOUR,
  'my.liked': 5 * MINUTE, 'my.playlists': 5 * MINUTE, 'my.albums': 5 * MINUTE, 'my.artists': 5 * MINUTE,
}

// signed 在每次调用前读好登录信息，并把带着它问来的结果标成只给这个账号用。
function signed(table) {
  return Object.fromEntries(Object.entries(table).map(([name, run]) => [name, (q, ctx) => {
    signedIn = typeof credential === 'undefined' ? null : credential
    if (signedIn) signedIn = { ...signedIn, cookies: trimmed(signedIn.cookies) }
    usedAccount = renewed = false
    warning = ''
    const result = run(q, ctx)
    if (result.cache && result.cache.scope) result.cache.scope = usedAccount ? 'account' : 'instance'
    if (renewed && result.ok && name !== 'poll' && name !== 'refresh') result.credential = Object.assign({}, signedIn, { cookies: trimmed(signedIn.cookies) })
    return result
  }]))
}

// test 登录过的还拿一首会员歌真的取一次，看会员有没有用上、给不给普通格式的无损。
const MEMBER_SONG = { type: 'track', id: '6705003948140398594' } // Beyond《海阔天空》
function test() {
  if (!suggest({ query: '周' }).items.length) throw fail('unavailable', t('empty', '连上了，但什么都没有返回，可能被限制了'))
  if (!playlistSquare({}).items.length) throw fail('unavailable', t('no_playlists', '能搜索，但读不到歌单'))
  if (!signedIn) return { message: t('connected_guest', '连接正常，没有登录，或者登录已经失效') }
  let user
  try { user = whoami() } catch (e) { throw e.code === 'auth_expired' ? fail('auth_required', EXPIRED) : e }
  const { plan, planExpiresAt: until } = profileOf(user), name = user.name, result = tryMember()
  return { message: until ? t('connected_until', '连接正常，已登录：{name}（{plan}，{date} 到期）。{result}', { name, plan, date: day(until / SECOND), result }) : t('connected_as', '连接正常，已登录：{name}（{plan}）。{result}', { name, plan, result }) }
}

function tryMember() {
  let got
  try { got = askPlayer(MEMBER_SONG) } catch (e) { return t('try_failed', '会员歌没有试成：{reason}', { reason: e.message }) }
  const { files, sealed, unread = [], clipped, refused } = got, best = files[0]
  if (refused) return t('try_failed', '会员歌没有试成：{reason}', { reason: refused })
  const lossless = files.some(file => file.quality.codec)
  const note = lossless ? '' : unread.length ? t('note_unread', '。有无损，但是没有读到文件，过一会儿再测一次') : sealed.length ? t('note_sealed', '。无损是加密文件（{files}），不取', { files: sealed }) : t('note_none', '。没有给无损')
  if (!best) return t('try_no_address', '试了一首会员歌，没有能放的地址') + note
  if (clipped) return t('try_preview', '试了一首会员歌，只给了试听')
  return t('try_full', '试了一首会员歌，能放完整的，最高 {quality}', { quality: best.quality.label }) + note
}

definePlugin({
  music: signed(methodsOf({ search, searchAll, suggest, get, children, browse, resolve, lyrics, parseLink, favorite, isFavorite })),
  account: signed(methodsOf({ methods, start, poll, refresh, status })),
  test: signed({ test: method('test', test) }).test,
})
