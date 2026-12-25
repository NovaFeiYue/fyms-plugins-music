// 汽水音乐。用到的常量从哪里来，见 NOTICE.md。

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
  if (left < 300) throw fail('unavailable', name + '回应太慢，时间用完了')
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
// 都不用登录，也不用签名。

const API = 'https://api.qishui.com/luna/', SEARCH_API = 'https://open.douyin.com/api/luna/v1/platform/search/'
const WEB_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const NAME = '汽水音乐', LIMITED = '汽水音乐暂时不回应这类请求，稍后会自动恢复'
const GONE = 1000005, LOGIN_NEEDED = 1000016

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
// device 是编出来的设备编号，每份配置固定，配置之间不同。
function device() {
  const digits = (seed, length) => '1' + BigInt('0x' + crypto.md5(seed + ' ' + text(call.instanceId))).toString().slice(0, length - 1)
  return { device: digits('device', 16), install: digits('install', 15) }
}

function web(path, values) { return ask(API + path + '?' + form(values), { headers: { 'User-Agent': WEB_AGENT, Accept: 'application/json' } }) }
function app(path, values, body) { return ask(API + path + (values ? '?' + form(values) : ''), { headers: APP_HEADERS, body }) }
function pc(path, body) { return ask(API + path + '?' + form(pcQuery()), { headers: PC_HEADERS, body }) }
function car(path, body) { return ask(SEARCH_API + path + '?' + form(carQuery()), { headers: CAR_HEADERS, body, bucket: 'search' }) }

// ask 发一次请求，返回解析好的内容。搜索和榜单一次有 400 KB 左右，不要在解析前对整段文字做替换：
// 几个调用同时进行时会超过内存上限。偶尔会成功却什么都没有，再试一次。
function ask(address, { headers, body, bucket = 'default' }) {
  checkCooling(bucket, LIMITED)
  let response
  for (let i = 0; i < 2; i++) {
    response = http.fetch(address, Object.assign({ headers, bucket, timeoutMs: timeout(10 * SECOND, NAME) }, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }))
    if (response.status !== 200 || text(response.body)) break
  }
  if (response.status === 429 || response.status === 403) throw coolDown(bucket, LIMITED)
  const answer = response.status === 200 ? parseJSON(response.body) : undefined
  if (!answer || typeof answer !== 'object') throw fail('unavailable', '汽水音乐返回了看不懂的内容（状态码 ' + response.status + '）')
  const code = int(answer.status_code || answer.err_no)
  if (code === GONE) throw fail('not_found', '汽水音乐里已经没有这一项了')
  if (code === LOGIN_NEEDED) throw fail('unsupported', '这项内容要登录才能看，这个插件还不能登录')
  if (code) throw fail('unavailable', '汽水音乐没有正常回答（代码 ' + code + '）')
  return answer
}

// idOf：编号有 19 位，超过 JavaScript 能精确表示的整数。我们用到的都写成文字；万一有一天没加引号，
// 数字已经变样了，宁可不要，也不能认错歌。
function idOf(value) { return typeof value === 'string' && /^[1-9]\d{5,19}$/.test(value) ? value : '' }

function wantID(ref) {
  const id = idOf(ref && ref.id)
  if (!id) throw fail('not_found', '汽水音乐里没有这一项')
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
  { id: '7036274230471712007', title: '热歌榜', subtitle: '每天更新' }, { id: '7060812597884869927', title: '新歌榜', subtitle: '每天更新' },
  { id: '7061475546400005410', title: '欧美榜', subtitle: '每天更新' },
]
function plainChart(known) { return { ref: { type: 'chart', id: known.id }, title: known.title, subtitle: known.subtitle } }
function chart(row) {
  const songs = list(row.track_ranks).map(rank => rank.track)
  return compact({
    ref: { type: 'chart', id: text(row.id) }, title: plain(row.title), subtitle: (CHARTS.find(known => known.id === text(row.id)) || {}).subtitle, cover: picture((list(songs)[0] || {}).album && songs[0].album.url_cover),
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
  return { items, next: rows.length && group.has_more && /^\d+$/.test(text(group.next_cursor)) ? text(group.next_cursor) : undefined }
}

function search(q) {
  const keyword = text(q.query), type = text(q.type)
  if (!Object.prototype.hasOwnProperty.call(SEARCH_TYPES, type)) throw fail('unsupported', '不支持搜索这种内容')
  if (!keyword) return { items: [] }
  return askSearch(type, keyword, /^\d+$/.test(q.cursor) ? q.cursor : '0')
}

const ALL_TYPES = { tracks: 'track', artists: 'artist', playlists: 'playlist' }
const SOME_MISSING = '有一部分没有搜到，稍后再试'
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
  if (!getter) throw fail('unsupported', '不支持这种内容')
  const found = getter(q.ref)
  if (!found || !found.title) throw fail('unavailable', '汽水音乐没有给出这一项的内容')
  return found
}

// askTrack 一次拿到歌曲资料、歌词和播放地址。
function askTrack(ref) {
  const answer = web('h5/track_v2', { track_id: wantID(ref), device_platform: 'web' })
  if (!answer.track || !answer.track.id) throw fail('unavailable', '汽水音乐没有给出这首歌的内容')
  return answer
}
function askPlaylist(ref, cursor, count) {
  const answer = pc('playlist/detail', { playlist_id: wantID(ref), cursor, count })
  if (!answer.playlist) throw fail('unavailable', '汽水音乐没有给出这张歌单的内容')
  return answer
}
function askChart(ref) {
  const answer = pc('charts/' + wantID(ref))
  if (!answer.chart) throw fail('unavailable', '汽水音乐没有给出这个榜单的内容')
  return answer.chart
}

const RELATIONS = {
  'album.tracks': albumTracks, 'artist.tracks': artistTracks, 'artist.albums': artistAlbums, 'playlist.tracks': playlistTracks, 'chart.tracks': chartTracks,
}
function children(q) {
  const ref = q.ref || {}
  const read = RELATIONS[ref.type + '.' + q.relation]
  if (!read) throw fail('unsupported', '汽水音乐没有这项内容')
  return read(ref, q)
}

// rowsIn 读一定该有的列表。少了就是没有取到，不能当成空的：FYMS 会以为歌单里的歌都删了。
function rowsIn(answer, field) {
  if (!Array.isArray(answer[field])) throw fail('unavailable', '汽水音乐的回答缺了一部分，稍后再试')
  return answer[field]
}

function albumTracks(ref) {
  const items = tracks(rowsIn(app('albums/' + wantID(ref), { ignore_tracks: false }), 'tracks')).map((item, i) => Object.assign(item, { trackNo: i + 1 }))
  return { items, total: items.length }
}

// more 是下一页的游标，没有下一页或没有前进时没有。
function more(answer, cursor) {
  const next = text(answer.next_cursor)
  return answer.has_more && /^\d+$/.test(next) && next !== cursor ? next : undefined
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
    items.push(...tracks(answer.tracks))
    cursor = next
    next = more(answer, cursor)
  }
  return { items, next }
}

function artistAlbums(ref, q) {
  const cursor = startAt(q)
  const answer = app('artists/' + wantID(ref) + '/albums', { cursor, count: clamp(q.limit, 1, 30) })
  return { items: list(answer.albums).map(album).filter(Boolean).map(item => { delete item.description; return item }), next: more(answer, cursor) }
}

// playlistTracks：下架的歌不给，所以常常比要的少，按游标翻。
const PLAYLIST_PAGE = 40
function playlistTracks(ref, q) {
  const cursor = startAt(q)
  const answer = askPlaylist(ref, cursor, clamp(q.limit, 1, PLAYLIST_PAGE))
  const songs = rowsIn(answer, 'media_resources').filter(row => row.type === 'track').map(row => row.entity && (row.entity.track || row.entity.track_wrapper && row.entity.track_wrapper.track))
  return { items: tracks(songs), next: more(answer, cursor) }
}

function chartTracks(ref) {
  const items = rowsIn(askChart(ref), 'track_ranks').map((row, i) => track(row.track, { rank: i + 1, rankChange: int(row.rank && row.rank.rank_delta) || undefined })).filter(Boolean)
  return { items, total: items.length }
}

// ---- 浏览入口 ----

const NODES = { home, charts, playlists: playlistSquare }
function browse(q) {
  const read = Object.prototype.hasOwnProperty.call(NODES, q.node) && NODES[q.node]
  if (!read) throw fail('unsupported', '没有这个入口')
  return read(q)
}

// home 不用上游的发现页：那个一次有 1.4 MB。
function home() {
  let lists = [], songs = []
  try { lists = playlistSquare({}).items } catch (e) { warning = '推荐歌单没有读到' }
  const items = officialCharts(first => { songs = tracks(list(first.track_ranks).slice(0, 12).map(row => row.track)) })
  return {
    sections: [
      { title: '推荐歌单', layout: 'cards', items: lists, more: { node: 'playlists' } }, { title: '排行榜', layout: 'cards', items, more: { node: 'charts' } },
      { title: '热歌', layout: 'tracks', items: songs },
    ].filter(section => section.items.length),
  }
}

function charts() {
  return { sections: [{ title: '官方榜', layout: 'cards', items: officialCharts() }] }
}
// officialCharts 读三个榜，读不到的只写名字。onFirst 拿到第一个榜的内容。
function officialCharts(onFirst) {
  return CHARTS.map((known, i) => {
    try {
      const found = askChart(known)
      if (!i && onFirst) onFirst(found)
      return chart(found)
    } catch (e) {
      warning = '有的榜单没有读到'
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
  return { items, next: items.length && answer.has_more && page + 1 < SQUARE_PAGES ? String(page + 1) : undefined }
}

// ---- 播放地址和歌词 ----

// 分享网页的接口最高给到 256k 的 AAC。无损在别的接口里，是加密的，不取。
const QUALITIES = [
  { key: 'aac_256', tier: 'high', label: 'AAC 256k', name: 'highest' }, { key: 'aac_128', tier: 'standard', label: 'AAC 128k', name: 'higher' },
  { key: 'aac_64', tier: 'low', label: 'AAC 64k', name: 'medium' },
]
const PREVIEW_KEY = 'preview'
const SHORTER = 3 * SECOND // 文件比歌短这么多就是试听

function resolve(q) {
  const ref = q.ref || {}
  if (ref.type !== 'track') throw fail('unsupported', '只能播放歌曲')
  const answer = askTrack(ref), song = answer.track, player = answer.track_player || {}
  const model = typeof player.video_model === 'string' ? parseJSON(player.video_model) || {} : player.video_model || {}
  const length = Math.round(Number(model.video_duration) * SECOND) || 0, whole = int(song.duration)
  const files = filesOf(model), expiresAt = int(player.expire_at || answer.expire_at) * SECOND || Date.now() + HOUR
  const excluded = list(q.exclude).map(text), limit = Math.max(TIER_ORDER.indexOf(text(q.tier)), 0)
  if (!files.length) return { variants: [], available: [], denied: deniedReason(song) }
  if (length && whole && length < whole - SHORTER) {
    const best = files[0], begin = int(song.preview && song.preview.start)
    const variants = excluded.includes(PREVIEW_KEY) ? [] : [Object.assign(variant(best, length, expiresAt), { key: PREVIEW_KEY, label: '试听片段', preview: { startMs: begin, durationMs: length }, cache: undefined })]
    return { variants, available: [], denied: deniedReason(song) }
  }
  const usable = files.filter(file => !excluded.includes(file.quality.key))
  let wanted = usable.filter(file => TIER_ORDER.indexOf(file.quality.tier) <= limit)
  if (!wanted.length) wanted = usable.slice(-1)
  const result = { variants: wanted.map(file => variant(file, length || whole, expiresAt)), available: files.map(({ quality, size }) => compact({ key: quality.key, tier: quality.tier, label: quality.label, size: size || undefined })) }
  if (!wanted.length) result.denied = { reason: 'other', message: '汽水音乐给的播放地址都用不了，稍后再试' }
  return result
}

// filesOf 从好到差排好，只留普通格式的。
function filesOf(model) {
  const rows = list(model.video_list)
  return QUALITIES.map(quality => {
    const row = rows.find(one => one.video_meta && one.video_meta.quality === quality.name)
    if (!row || row.encrypt || row.encrypt_info && row.encrypt_info.encrypt) return null
    const { vtype, codec_type: codec, size, bitrate, real_bitrate: real } = row.video_meta
    const address = [row.main_url, row.backup_url].map(text).find(value => /^https?:\/\//.test(value))
    if (!address || !/^(?:m4a|mp4)$/.test(text(vtype)) || !/aac/i.test(text(codec))) return null
    return { quality, address: https(address), size: int(size), bitrate: int(real || bitrate) }
  }).filter(Boolean)
}

function variant({ quality, address, size, bitrate }, durationMs, expiresAt) {
  return {
    key: quality.key, tier: quality.tier, label: quality.label, url: address, expiresAt, delivery: { direct: false },
    media: compact({ container: 'mp4', codec: 'aac', bitrate: bitrate || undefined, channels: 2, size: size || undefined, durationMs: durationMs || undefined }), cache: AUDIO_CACHE,
  }
}

function deniedReason(song) {
  if (song.label_info && song.label_info.only_vip_playable) return { reason: 'vip', message: '这首歌要汽水音乐会员才能听完整的，这个插件还不能登录' }
  return { reason: 'other', message: '汽水音乐没有给出这首歌的播放地址，可能是版权或地区限制' }
}

function lyrics(q) {
  const ref = q.ref || {}
  if (ref.type !== 'track') throw fail('unsupported', '只有歌曲才有歌词')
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

// 各种内容能存多久，单位毫秒。
const CACHE = { search: 10 * MINUTE, searchAll: 10 * MINUTE, suggest: 10 * MINUTE, lyrics: 30 * DAY }
const FRESH_GET = { chart: HOUR, playlist: HOUR, artist: 6 * HOUR }
const LASTING = {
  'album.tracks': DAY, 'artist.tracks': 6 * HOUR, 'artist.albums': 6 * HOUR, 'playlist.tracks': HOUR, 'chart.tracks': HOUR, home: HOUR, charts: HOUR, playlists: HOUR,
}

definePlugin({
  music: methodsOf({ search, searchAll, suggest, get, children, browse, resolve, lyrics, parseLink }),
  test: method('test', () => {
    if (!suggest({ query: '周' }).items.length) throw fail('unavailable', '连上了，但什么都没有返回，可能被限制了')
    if (!playlistSquare({}).items.length) throw fail('unavailable', '能搜索，但读不到歌单')
    return { message: '连接正常' }
  }),
})
