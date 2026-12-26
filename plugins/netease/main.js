// 网易云音乐。接口用的常量从哪里来，见 NOTICE.md。

// 给人看的话用 t(代码, 原文, 参数) 写，译文在 plugin.json 的 i18n 里。旧版 FYMS 没有 fyms，只显示原文。
const t = typeof fyms === 'undefined' ? (code, text, values) => text.replace(/\{(\w+)\}/g, (slot, name) => [].concat(values[name]).join('、')) : fyms.t

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR
const PAGE = 60 // 一页最多几首。一首的资料约 2 KB，太多会碰到插件的内存上限

let call = {} // 这次调用的 ctx
let usedAccount = false // 这次用了账号，结果不能和别的配置共用
let signedIn = typeof credential === 'undefined' ? null : credential

function fail(code, message, extra) { return Object.assign(new Error(message), { code }, extra) }
function text(value) { return value === undefined || value === null ? '' : String(value).trim() }
function int(value) {
  const n = Math.trunc(Number(value))
  return Number.isFinite(n) ? n : 0
}
function list(value) { return Array.isArray(value) ? value : [] }
// rowsOf 读一定该有的列表。少了就是没有取到，不能当成空的：FYMS 会以为歌单里的歌都删了。
function rowsOf(answer, field) {
  if (!answer || !Array.isArray(answer[field])) throw incomplete()
  return answer[field]
}
function incomplete() { return fail('unavailable', t('incomplete', '网易云音乐的回答缺了一部分，稍后再试')) }
function https(address) { return text(address).replace(/^http:\/\//i, 'https://') }
function parseJSON(value) {
  try { return JSON.parse(text(value)) } catch (e) { return undefined }
}
function remaining() { return (call.deadlineMs || Date.now() + 10 * SECOND) - Date.now() - 300 }
function limitOf(q) { return Math.min(Math.max(int(q.limit) || PAGE, 1), PAGE) }

// compact 去掉没有值的字段：空文字、null、undefined、空数组。0 和 false 留着。
function compact(object) {
  for (const key of Object.keys(object)) {
    const value = object[key]
    if (value === undefined || value === null || value === '' || Array.isArray(value) && !value.length) delete object[key]
  }
  return object
}

// ---- 请求 ----
//
// 全部用电脑客户端的 eapi 方式。网页的 weapi 在海外常被判成网络有风险。

const API = 'https://interface.music.163.com/eapi'
const EAPI_KEY = 'e82ckenh8dichen8'
const APP_VERSION = '3.0.18.203152'
const AGENT = 'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Safari/537.36 Chrome/91.0.4472.164 NeteaseMusicDesktop/' + APP_VERSION

// 设备编号由配置的编号推算出来，不用保存，每次都一样，不同的 FYMS 各不相同。
function deviceId() {
  const seed = 'fyms.netease device ' + text(call.instanceId)
  return (crypto.sha256(seed) + crypto.sha256(seed + ' 2')).slice(0, 52).toUpperCase()
}

function identity(account) {
  const now = Date.now()
  return Object.assign({
    os: 'pc', appver: APP_VERSION, versioncode: '140', osver: 'Microsoft-Windows-10-Professional-build-19045-64bit', deviceId: deviceId(),
    buildver: String(Math.floor(now / SECOND)), requestId: now + '_' + String(Math.floor(Math.random() * 10000)).padStart(4, '0'),
    channel: 'netease', resolution: '1920x1080', mobilename: '', __csrf: account ? text(account.csrf) : '',
  }, account ? { MUSIC_U: account.token } : {})
}

function sealed(path, param, device) {
  const target = '/api' + path, body = JSON.stringify(Object.assign({}, param, { e_r: false, header: JSON.stringify(device) }))
  const digest = crypto.md5('nobody' + target + 'use' + body + 'md5forencrypt')
  const plain = [target, body, digest].join('-36cd479b6b5-')
  return bytes.toHex(crypto.encrypt('aes-ecb', bytes.fromText(EAPI_KEY), null, bytes.fromText(plain))).toUpperCase()
}

// send 发一个请求，返回 { answer, response }，不看返回码。account 为真时带上登录信息。
function send(path, param, options) {
  const settings = options || {}, account = settings.account ? signedIn : null
  if (account) usedAccount = true
  const device = identity(account)
  const response = http.fetch(API + path, {
    method: 'POST', body: 'params=' + sealed(path, param, device), bucket: settings.bucket, redirect: 'manual', // 请求里有登录信息，不能跟着跳到别的网站
    timeoutMs: Math.max(Math.min(remaining(), 10 * SECOND), 500),
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': AGENT,
      Cookie: Object.keys(device).map(name => name + '=' + encodeURIComponent(device[name])).join('; '),
    },
  })
  const answer = parseJSON(response.body)
  if (response.status !== 200 || !answer) throw fail('unavailable', t('bad_status', '网易云音乐没有正常回答（状态码 {status}）', { status: response.status }))
  return { answer, response }
}

// ask 发请求并核对返回码。没有登录就问要登录的内容时，由 FYMS 提示用户去登录。
function ask(path, param, options) {
  const { answer } = send(path, param, options)
  if (int(answer.code) === 200) return answer
  throw refused(int(answer.code), text(answer.message || answer.msg), options && options.account && signedIn)
}

function refused(code, message, account) {
  switch (code) {
    case 301: case 302: return account ? fail('auth_expired', t('login_expired', '网易云音乐的登录失效了，请重新登录')) : fail('auth_required', t('login_needed', '要先登录网易云音乐'))
    case 404: return fail('not_found', t('not_found', '网易云音乐里没有这项内容'))
    case 401: case 20001: return fail('forbidden', t('private', '这项内容设成了私密'))
    case 405: case 429: return fail('rate_limited', t('too_often', '网易云音乐说请求太频繁，请稍后再试'), { retryAfterMs: 2 * MINUTE })
    case -460: case -462: return fail('rate_limited', t('risky', '网易云音乐认为服务器的网络有风险，暂时不回应'), { retryAfterMs: 5 * MINUTE })
  }
  return fail('unavailable', message ? t('bad_code_note', '网易云音乐没有正常回答（代码 {code}，{note}）', { code, note: message.slice(0, 60) }) : t('bad_code', '网易云音乐没有正常回答（代码 {code}）', { code }))
}

// ---- 换成 FYMS 的实体 ----

function cover(address) {
  const url = https(address)
  return url ? { url: url + '?param=600y600' } : undefined
}
function credits(items) { return list(items).filter(one => text(one.name)).map(one => compact({ id: int(one.id) > 0 ? String(one.id) : '', name: text(one.name) })) }
function day(ms) { return int(ms) > 0 ? new Date(int(ms) + 8 * HOUR).toISOString().slice(0, 10) : undefined } // 上游按北京时间算日期

const ACCESS = { 0: 'free', 8: 'free', 1: 'vip', 4: 'paid' }
const LEVELS = [ // 从好到差。field 是歌曲资料里新旧两种写法的字段名
  { level: 'hires', tier: 'hires', field: ['hr', 'hrMusic'], label: 'Hi-Res' },
  { level: 'lossless', tier: 'lossless', field: ['sq', 'sqMusic'], label: t('lossless', '无损') },
  { level: 'exhigh', tier: 'high', field: ['h', 'hMusic'], label: 'MP3 320k' },
  { level: 'standard', tier: 'standard', field: ['l', 'lMusic'], label: 'MP3 128k' },
]

// track 认两种写法：新接口的 ar / al / dt，旧接口的 artists / album / duration。
function track(song) {
  const album = song.al || song.album || {}
  const qualities = LEVELS.map(one => song[one.field[0]] || song[one.field[1]]).map(one => one ? int(one.size) || 1 : 0)
  const extra = list(song.tns || song.transNames).concat(list(song.alia || song.alias)).map(text).filter(Boolean)
  return compact({
    ref: { type: 'track', id: String(song.id) }, title: text(song.name), subtitle: extra[0], artists: credits(song.ar || song.artists),
    album: text(album.name) ? compact({ id: int(album.id) > 0 ? String(album.id) : '', title: text(album.name), cover: cover(album.picUrl) }) : undefined,
    cover: cover(album.picUrl), durationMs: int(song.dt || song.duration) || undefined, trackNo: int(song.no) || undefined, discNo: int(song.cd || song.disc) || undefined,
    releaseDate: day(song.publishTime), tiers: LEVELS.filter((one, i) => qualities[i]).map(one => one.tier).reverse(), access: ACCESS[song.fee],
    mv: int(song.mv || song.mvid) > 0 ? String(int(song.mv || song.mvid)) : undefined,
    hint: JSON.stringify({ f: int(song.fee), q: qualities }), // 有哪几档、各多大，放歌时给页面列出来
  })
}
function tracks(songs) { return songs.filter(song => song && int(song.id) && text(song.name)).map(track) }

const ALBUM_KINDS = { 专辑: 'album', 'EP/Single': 'ep', EP: 'ep', Single: 'single', 单曲: 'single', 精选集: 'compilation', 合集: 'compilation', 现场版: 'live', Live: 'live', 原声带: 'soundtrack' }
function album(item) {
  return compact({
    ref: { type: 'album', id: String(item.id) }, title: text(item.name), subtitle: text(list(item.transNames)[0] || list(item.alias)[0]),
    artists: credits(list(item.artists).length ? item.artists : [item.artist || {}]), cover: cover(item.picUrl), releaseDate: day(item.publishTime),
    kind: item.subType === '现场版' ? 'live' : ALBUM_KINDS[item.type], label: text(item.company), trackCount: int(item.size) || undefined, description: text(item.description),
  })
}
function artist(item) {
  return compact({
    ref: { type: 'artist', id: String(item.id) }, title: text(item.name), cover: cover(item.picUrl || item.img1v1Url), aliases: list(item.alias || item.alia).concat(list(item.transNames)).map(text).filter(Boolean),
    albumCount: int(item.albumSize) || undefined, trackCount: int(item.musicSize) || undefined, description: text(item.briefDesc),
  })
}
function playlist(item, type) {
  return compact({
    ref: { type: type || 'playlist', id: String(item.id) }, title: text(item.name), cover: cover(item.coverImgUrl || item.picUrl), description: text(item.description),
    owner: text(item.creator && item.creator.nickname), tags: list(item.tags).map(text), trackCount: int(item.trackCount) || undefined, playCount: int(item.playCount) || undefined,
    updatedAt: int(item.trackUpdateTime || item.updateTime) || undefined,
  })
}
// mv 认三种写法：搜索的 cover，歌手页的 imgurl16v9，详情的 cover。
function mv(item) {
  const singers = list(item.artists).length ? item.artists : item.artist ? [item.artist] : [{ id: item.artistId, name: item.artistName }]
  return compact({
    ref: { type: 'mv', id: String(item.id) }, title: text(item.name), artists: credits(singers), cover: https(item.cover || item.imgurl16v9 || item.imgurl) ? { url: https(item.cover || item.imgurl16v9 || item.imgurl) + '?param=640y360' } : undefined,
    durationMs: int(item.duration) || undefined, releaseDate: /^\d{4}-\d{2}-\d{2}/.test(text(item.publishTime)) ? text(item.publishTime).slice(0, 10) : undefined, playCount: int(item.playCount) || undefined,
  })
}
const some = make => items => items.filter(item => item && int(item.id) && text(item.name)).map(item => make(item))
const albums = some(album), artists = some(artist), playlists = some(playlist), mvs = some(mv)

// ---- 分页 ----

function offsetOf(q) { return Math.max(int(q.cursor), 0) }
// paged：more 是上游说还有没有，没说时按有没有给满算。
function paged(items, q, got, total, more) {
  const next = offsetOf(q) + got
  if (!got && (more || next < total)) throw incomplete()
  if (more === false && next < total) throw incomplete()
  const further = more === undefined ? total ? next < total : got >= limitOf(q) : more
  return Object.assign({ items }, compact({ next: got && further ? String(next) : undefined, total: total || undefined }))
}
function slice(items, q) {
  const from = offsetOf(q)
  return paged(items.slice(from, from + limitOf(q)), q, Math.min(limitOf(q), Math.max(items.length - from, 0)), items.length)
}

// ---- 搜索 ----

const KINDS = { track: [1, 'songs', 'songCount', tracks], lyric: [1006, 'songs', 'songCount', tracks], album: [10, 'albums', 'albumCount', albums], artist: [100, 'artists', 'artistCount', artists], playlist: [1000, 'playlists', 'playlistCount', playlists], mv: [1004, 'mvs', 'mvCount', mvs] }

function look(words, kind, limit, offset) {
  const [type, field, count] = kind
  const found = ask('/cloudsearch/pc', { s: words, type, limit, offset, total: true }).result || {}
  // 没有命中时有时只给总数，不给列表。不能把缺少总数也当成零。
  const rows = found[field] === undefined && (found[count] === 0 || found[count] === '0') ? [] : rowsOf(found, field)
  return { rows, total: int(found[count]) }
}

function search(q) {
  const kind = KINDS[q.type]
  if (!kind) throw fail('unsupported', t('no_search', '不支持这种搜索'))
  const [, , , make] = kind
  const { rows, total } = look(text(q.query), kind, limitOf(q), offsetOf(q))
  const items = make(rows)
  // 按歌词找到的，标出命中的那一句。
  if (q.type === 'lyric') for (const item of items) {
    const row = rows.find(one => String(one.id) === item.ref.id), hit = list(row && row.lyrics).find(line => /<b>/.test(line))
    if (hit) item.matched = text(hit.replace(/<\/?b>/g, ''))
  }
  return paged(items, q, rows.length, total)
}

function suggest(q) {
  const found = ask('/search/suggest/web', { s: text(q.query), limit: 8 }).result
  if (!found || typeof found !== 'object' || Array.isArray(found)) throw incomplete()
  // 提示可以只给一类，列在 order 里的类别才一定要有。
  const order = found.order === undefined ? [] : rowsOf(found, 'order')
  const group = key => found[key] === undefined && !order.includes(key) ? [] : rowsOf(found, key)
  const words = group('songs').map(song => text(song.name) + ' ' + text((list(song.artists)[0] || {}).name)).concat(group('artists').map(one => text(one.name)), group('albums').map(one => text(one.name)))
  return { items: [...new Set(words.map(text).filter(Boolean))].slice(0, 10) }
}
function hot() { return { items: rowsOf(ask('/search/hot', { type: 1111 }).result, 'hots').map(one => ({ text: text(one.first) })).filter(one => one.text) } }

function match(q) {
  return { results: list(q.items).slice(0, 10).map(wanted => {
    const words = text(wanted.title) + ' ' + text(list(wanted.artists)[0])
    return { items: words.trim() ? tracks(look(words.trim(), KINDS.track, 8, 0).rows) : [] }
  }) }
}

// ---- 详情 ----

// songsOf 按编号查歌曲资料。没有了的歌不在 songs 里，但 privileges 里照样有它；两边都没有，就是回答残缺。
function songsOf(ids, account) {
  const got = ask('/v3/song/detail', { c: JSON.stringify(ids.map(id => ({ id: int(id) }))) }, { account })
  const told = new Set(rowsOf(got, 'songs').concat(rowsOf(got, 'privileges')).map(one => one && int(one.id)))
  if (ids.some(id => !told.has(int(id)))) throw incomplete()
  return got
}
// inOrder 按编号的次序排好，查不到的跳过。
function inOrder(ids, songs) {
  const known = new Map(tracks(songs).map(item => [item.ref.id, item]))
  return ids.map(id => known.get(String(id))).filter(Boolean)
}

function getTracks(q) {
  const ids = list(q.items).slice(0, 50).map(item => text(item.id))
  const items = inOrder(ids, songsOf(ids).songs)
  return Object.assign({ items }, compact({ missing: ids.filter(id => !items.some(item => item.ref.id === id)) }))
}

// headOf 读歌单本身和里面有哪些歌，不带歌曲资料。先匿名读，说是私密的再用账号读。榜单都是公开的，不用账号。
function headOf(id, type) {
  const read = account => ask('/v6/playlist/detail', { id: int(id), n: 0, s: 0 }, { account }).playlist
  let found
  try { found = read(false) } catch (e) {
    if (!signedIn || type === 'chart' || e.code !== 'forbidden' && e.code !== 'not_found' && e.code !== 'auth_required') throw e
    found = read(true)
  }
  if (!found || !text(found.name)) throw fail('unavailable', t('no_playlist_content', '网易云音乐没有给出歌单内容'))
  return found
}

function get(q) {
  const id = text(q.ref.id)
  switch (q.ref.type) {
    case 'track': {
      const { songs } = songsOf([id]), [item] = tracks(songs)
      if (!item) throw songs.length ? incomplete() : fail('not_found', t('song_gone', '这首歌已经下架'))
      return item
    }
    case 'album': return album(whole(ask('/v1/album/' + int(id), {}).album))
    case 'artist': return artist(whole(ask('/v1/artist/' + int(id), {}).artist))
    case 'playlist': case 'chart': return playlist(headOf(id, q.ref.type), q.ref.type)
    case 'mv': return mv(mvInfo(id))
  }
  throw fail('unsupported', t('unsupported', '不支持这种内容'))
}

function whole(item) {
  if (!item || !int(item.id) || !text(item.name)) throw incomplete()
  return item
}

const ORDERS = [{ value: 'hot', label: t('by_hot', '最热') }, { value: 'time', label: t('by_time', '最新') }]

function children(q) {
  const id = int(q.ref.id), limit = limitOf(q), offset = offsetOf(q)
  switch (q.ref.type + ' ' + q.relation) {
    case 'album tracks': return slice(tracks(rowsOf(ask('/v1/album/' + id, {}), 'songs')), q)
    case 'playlist tracks': case 'chart tracks': return listed(headOf(id, q.ref.type), q)
    case 'artist tracks': {
      const order = q.filters && q.filters.order === 'time' ? 'time' : 'hot'
      const got = ask('/v1/artist/songs', { id, order, limit, offset, work_type: 1, private_cloud: true })
      const data = paged(tracks(rowsOf(got, 'songs')), q, got.songs.length, int(got.total), !!got.more)
      if (!q.cursor) data.filters = [{ key: 'order', label: t('order', '排列'), value: order, options: ORDERS }]
      return data
    }
    case 'artist albums': {
      const got = ask('/artist/albums/' + id, { limit, offset, total: true })
      return paged(albums(rowsOf(got, 'hotAlbums')), q, got.hotAlbums.length, int(got.artist && got.artist.albumSize), !!got.more)
    }
    case 'artist mvs': {
      const got = ask('/artist/mvs', { artistId: id, limit, offset, total: true })
      return paged(mvs(rowsOf(got, 'mvs')), q, got.mvs.length, 0, !!got.hasMore)
    }
    case 'artist similar': return { items: signedIn ? artists(rowsOf(ask('/discovery/simiArtist', { artistid: id }, { account: true }), 'artists')) : [] } // 不登录不给
    case 'track similar': return { items: tracks(rowsOf(ask('/v1/discovery/simiSong', { songid: id, limit, offset: 0 }), 'songs')) }
    case 'track playlists': return { items: playlists(rowsOf(ask('/discovery/simiPlaylist', { songid: id, limit, offset: 0 }), 'playlists')) }
  }
  throw fail('unsupported', t('no_content', '网易云音乐没有这项内容'))
}

// listed 按编号一页页查歌单里歌曲的资料。
function listed(found, q) {
  const all = rowsOf(found, 'trackIds').map(one => String(one.id || one))
  if (all.length < int(found.trackCount)) throw incomplete()
  const from = offsetOf(q), ids = all.slice(from, from + limitOf(q))
  return paged(ids.length ? inOrder(ids, songsOf(ids).songs) : [], q, ids.length, all.length)
}

// ---- 浏览 ----

function filter(key, label, pairs, picked) {
  return { key, label, value: picked || '', options: pairs.map(([value, name]) => ({ value: String(value), label: name })) }
}
const ALL = t('all', '全部')
const AREAS = [[-1, ALL], [7, t('chinese', '华语')], [96, t('western', '欧美')], [8, t('japan', '日本')], [16, t('korea', '韩国')], [0, t('other', '其他')]]
const TYPES = [[-1, ALL], [1, t('male', '男歌手')], [2, t('female', '女歌手')], [3, t('band', '乐队')]]
const SONG_AREAS = [[0, ALL], [7, t('chinese', '华语')], [96, t('western', '欧美')], [8, t('japan', '日本')], [16, t('korea', '韩国')]]
const ALBUM_AREAS = [['ALL', ALL], ['ZH', t('chinese', '华语')], ['EA', t('western', '欧美')], ['JP', t('japan', '日本')], ['KR', t('korea', '韩国')]]
const LETTERS = [['-1', ALL], ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(letter => [String(letter.charCodeAt(0)), letter]), ['0', '#']]
const GROUPS = ['语种', '风格', '场景', '情感', '主题']

function pick(q, key, pairs) {
  const wanted = q.filters && q.filters[key]
  return pairs.some(([value]) => String(value) === wanted) ? wanted : String(pairs[0][0])
}

function browse(q) {
  switch (q.node) {
    case 'home': return home()
    case 'charts': return charts()
    case 'playlists': return square(q)
    case 'artists': {
      const area = pick(q, 'area', AREAS), type = pick(q, 'type', TYPES), initial = pick(q, 'initial', LETTERS)
      const got = ask('/v1/artist/list', { type: int(type), area: int(area), initial: int(initial), limit: limitOf(q), offset: offsetOf(q), total: true })
      const data = paged(artists(rowsOf(got, 'artists')), q, got.artists.length, 0, !!got.more)
      if (!q.cursor) data.filters = [filter('area', t('area', '地区'), AREAS, area), filter('type', t('type', '类型'), TYPES, type), filter('initial', t('initial', '首字母'), LETTERS, initial)]
      return data
    }
    case 'albums': {
      const area = pick(q, 'area', ALBUM_AREAS)
      const got = ask('/album/new', { area, limit: limitOf(q), offset: offsetOf(q), total: true })
      const data = paged(albums(rowsOf(got, 'albums')), q, got.albums.length, int(got.total))
      if (!q.cursor) data.filters = [filter('area', t('area', '地区'), ALBUM_AREAS, area)]
      return data
    }
    case 'tracks': {
      const area = pick(q, 'area', SONG_AREAS), data = slice(newSongs(int(area)), q)
      if (!q.cursor) data.filters = [filter('area', t('area', '地区'), SONG_AREAS, area)]
      return data
    }
  }
  return mine(q)
}

function newSongs(areaId) { return tracks(rowsOf(ask('/v1/discovery/new/songs', { areaId, total: true }), 'data')) }

// home 拼几个分区，一个取不到不影响别的，都取不到才算出错。
function home() {
  const sections = []
  let failure
  const add = (title, layout, node, load) => {
    try {
      const items = load()
      if (items.length) sections.push({ title, layout, items, more: { node } })
    } catch (e) { failure = failure || e }
  }
  add(t('home_playlists', '推荐歌单'), 'cards', 'playlists', () => playlists(rowsOf(ask('/personalized/playlist', { limit: 20, n: 1000, total: true }), 'result')))
  add(t('home_songs', '新歌'), 'tracks', 'tracks', () => newSongs(0).slice(0, 12))
  add(t('home_albums', '新碟'), 'cards', 'albums', () => albums(rowsOf(ask('/album/new', { area: 'ALL', limit: 20, offset: 0, total: true }), 'albums')))
  if (!sections.length) throw failure || fail('unavailable', t('home_empty', '网易云音乐没有给出内容'))
  return { sections }
}

function charts() {
  const rows = rowsOf(ask('/toplist/detail', {}), 'list'), official = row => list(row.tracks).length > 0
  const make = row => Object.assign(playlist(row, 'chart'), compact({
    subtitle: text(row.updateFrequency), preview: list(row.tracks).slice(0, 3).map(line => ({ title: text(line.first), artist: text(line.second) })),
  }))
  return { sections: [[t('official_charts', '官方榜'), rows.filter(official)], [t('more_charts', '更多榜单'), rows.filter(row => !official(row))]].filter(([, items]) => items.length)
    .map(([title, items]) => ({ title, layout: 'cards', items: items.map(make) })) }
}

function square(q) {
  const cat = text(q.filters && q.filters.cat) || '全部', first = !q.cursor
  const got = ask('/playlist/list', { cat, order: 'hot', limit: limitOf(q), offset: offsetOf(q), total: true })
  const data = paged(playlists(rowsOf(got, 'playlists')), q, got.playlists.length, int(got.total), !!got.more)
  if (first) {
    const names = rowsOf(ask('/playlist/catalogue', {}), 'sub').sort((a, b) => int(a.category) - int(b.category)).filter(one => GROUPS[one.category])
    data.filters = [filter('cat', t('category', '分类'), [['全部', ALL], ...names.map(one => [text(one.name), text(one.name)])], cat)]
  }
  return data
}

// ---- 账号自己的内容 ----

const MINE = { account: true }
function uid() {
  if (!signedIn) throw fail('auth_required', t('login_needed', '要先登录网易云音乐'))
  return int(signedIn.uid)
}
function ownRows(limit, offset) { return ask('/user/playlist', { uid: uid(), limit, offset, includeVideo: true }, MINE) }
// likedList 是「我喜欢」：账号歌单里的第一张。
function likedList() {
  const row = rowsOf(ownRows(1, 0), 'playlist')[0]
  if (!row) throw fail('unavailable', t('no_liked', '没有找到「我喜欢」'))
  return row
}

function mine(q) {
  const limit = limitOf(q), offset = offsetOf(q)
  switch (q.node) {
    case 'my.daily': uid(); return { items: tracks(rowsOf(ask('/v3/discovery/recommend/songs', {}, MINE).data, 'dailySongs')) }
    case 'my.radio': { // 一次只给几首，多要两次
      uid()
      const songs = [0, 1, 2].flatMap(() => rowsOf(ask('/v1/radio/get', {}, MINE), 'data')), seen = new Set()
      return { items: tracks(songs).filter(item => !seen.has(item.ref.id) && seen.add(item.ref.id)) }
    }
    case 'my.liked': return listed(ask('/v6/playlist/detail', { id: int(likedList().id), n: 0, s: 0 }, MINE).playlist, q)
    case 'my.playlists': {
      const got = ownRows(limit, offset), rows = rowsOf(got, 'playlist')
      // 第一张是「我喜欢」，它有自己的入口。
      const shown = rows.filter((row, i) => offset + i > 0).map(row => Object.assign(playlist(row), int(row.creator && row.creator.userId) === uid() ? { editable: true } : {}))
      return paged(shown, q, rows.length, 0, !!got.more)
    }
    case 'my.albums': {
      const got = ask('/album/sublist', { limit, offset, total: true }, MINE)
      return paged(albums(rowsOf(got, 'data')), q, got.data.length, int(got.count), got.hasMore === undefined ? undefined : !!got.hasMore)
    }
    case 'my.artists': {
      const got = ask('/artist/sublist', { limit, offset, total: true }, MINE)
      return paged(artists(rowsOf(got, 'data')), q, got.data.length, int(got.count), got.hasMore === undefined ? undefined : !!got.hasMore)
    }
  }
  throw fail('unsupported', t('no_entry', '没有这个入口'))
}

// ---- 播放 ----

// 用户要的档位 → 问上游要什么。
const WANTED = { low: 'standard', standard: 'standard', high: 'exhigh', lossless: 'lossless', hires: 'hires', spatial: 'sky' }
const GIVEN = { standard: 'standard', higher: 'standard', exhigh: 'high', lossless: 'lossless', hires: 'hires', jymaster: 'hires', jyeffect: 'spatial', sky: 'spatial', dolby: 'spatial' }
const PLAIN = { mp3: ['mp3', 'mp3'], flac: ['flac', 'flac'], m4a: ['m4a', 'aac'], aac: ['m4a', 'aac'] } // 只取普通格式，别的多半是加密的
const REGION_HELP = t('region', '网易云音乐不让服务器所在的地区播放这首歌。服务器在海外时，要在插件设置的「代理」里填一个中国大陆的代理')

function resolve(q) {
  const id = int(q.ref.id), exclude = list(q.exclude), hint = parseJSON(q.hint) || {}
  const variants = []
  let trial, locked = false
  // 要的那一档，加一档 320k 备用。没有权限时上游不报错，直接给低一档的，所以两次可能得到同样的。
  const first = WANTED[q.tier] || 'lossless', levels = first === 'exhigh' ? ['exhigh', 'standard'] : first === 'standard' ? ['standard'] : [first, 'exhigh']
  for (const level of levels) {
    const [row] = rowsOf(ask('/song/enhance/player/url/v1', { ids: '[' + id + ']', level, encodeType: 'flac', ...level === 'sky' ? { immerseType: 'c51' } : {} }, { account: true, bucket: 'play' }), 'data')
    if (!row || !text(row.url)) break // 这一档没有，低的也不会有
    const plain = PLAIN[text(row.type).toLowerCase()]
    if (!plain) { locked = true; continue }
    const variant = variantOf(row, plain)
    if (variant.preview) { trial = trial || variant; break }
    if (!exclude.includes(variant.key) && !variants.some(one => one.key === variant.key)) variants.push(variant)
  }
  const available = LEVELS.filter((one, i) => list(hint.q)[i]).map(one => compact({ key: one.level, tier: one.tier, label: one.label, size: hint.q[LEVELS.indexOf(one)] > 1 ? hint.q[LEVELS.indexOf(one)] : undefined }))
  if (variants.length) return compact({ variants, available })
  if (trial) return { variants: exclude.includes(trial.key) ? [] : [trial], denied: needs(hint.f) }
  if (exclude.length) return { variants: [], denied: { reason: 'other' } }
  if (locked) return { variants: [], denied: { reason: 'other', message: t('encrypted', '网易云音乐只给了加密的文件，放不了') } }
  return { variants: [], denied: why(id) }
}

function needs(fee) {
  return int(fee) === 4 ? { reason: 'purchase', message: t('purchase', '这首歌要在网易云音乐单独购买') } : { reason: 'vip', message: t('vip', '这首歌要网易云音乐的会员') }
}

// why 说明为什么没有地址。歌曲资料里的 st 小于 0 表示这次请求不让放，它跟着地区和账号变，不能存。
function why(id) {
  const got = songsOf([id], true), privilege = got.privileges[0] || {}, song = got.songs[0]
  if (!song) return { reason: 'removed', message: t('removed', '这首歌在网易云音乐已经下架') }
  if (int(privilege.st) === -100) return { reason: 'region', message: REGION_HELP }
  if (int(privilege.st) < 0) return { reason: 'other', message: t('song_paused', '网易云音乐暂时不提供这首歌') }
  return int(song.fee) === 1 || int(song.fee) === 4 ? needs(song.fee) : { reason: 'other', message: t('no_address', '网易云音乐没有给出播放地址') }
}

function variantOf(row, [container, codec]) {
  const level = text(row.level) || 'standard', tier = GIVEN[level] || 'standard', bitrate = int(row.br)
  const lossless = codec === 'flac', trial = row.freeTrialInfo
  const label = lossless ? (tier === 'hires' ? 'Hi-Res' : 'FLAC') : container.toUpperCase().replace('M4A', 'AAC') + ' ' + Math.round(bitrate / 1000) + 'k'
  const peak = Number(row.peak), gain = Number(row.gain)
  return compact({
    key: (trial ? 'trial_' : '') + level + '_' + (text(row.md5).slice(0, 8) || int(row.size)), // 同一档换过文件时，指纹跟着变
    tier, label, url: https(row.url), expiresAt: Date.now() + Math.max(int(row.expi) * SECOND - MINUTE, MINUTE), delivery: { direct: false },
    media: compact({ container, codec, bitrate: bitrate || undefined, sampleRate: int(row.sr) || undefined, size: int(row.size) || undefined, durationMs: trial ? undefined : int(row.time) || undefined }),
    gain: gain ? compact({ trackDb: gain, peak: peak > 0 ? peak : undefined }) : undefined,
    preview: trial ? { startMs: int(trial.start) * SECOND, durationMs: Math.max(int(trial.end) - int(trial.start), 1) * SECOND } : undefined,
    cache: trial ? undefined : { store: 'disk', maxAgeSec: 30 * DAY / SECOND },
  })
}

// ---- MV ----

const MV_LABELS = { 240: t('mv_240', '流畅'), 480: t('mv_480', '标清'), 720: t('mv_720', '高清'), 1080: t('mv_1080', '蓝光') }

// mvInfo：真的没有，和不让这个地区看，上游都答 404，分不清。
function mvInfo(id) {
  try { return whole(ask('/v1/mv/detail', { id: int(id) }).data) } catch (e) {
    throw e.code === 'not_found' ? fail('region_blocked', MV_REGION_HELP) : e
  }
}

function resolveMv(q) {
  const id = int(q.ref.id), excluded = list(q.exclude)
  let info
  try { info = mvInfo(id) } catch (e) {
    if (e.code !== 'region_blocked') throw e
    return { variants: [], denied: { reason: 'region', message: MV_REGION_HELP } }
  }
  const all = rowsOf(info, 'brs').map(one => ({ height: int(one.br), size: int(one.size) || undefined })).filter(one => one.height).sort((a, b) => b.height - a.height)
  const available = all.map(({ height, size }) => compact({ height, label: MV_LABELS[height], size }))
  const usable = all.filter(one => !excluded.includes('mp4_' + one.height))
  const wanted = usable.find(one => one.height <= int(q.height)) || usable[usable.length - 1]
  if (!wanted) return { variants: [], available, denied: { reason: 'other' } }
  // 没有权限时上游不报错，直接给低一档的，所以清晰度以它答的为准。
  const got = ask('/song/enhance/play/mv/url', { id, r: wanted.height }, { account: true, bucket: 'play' }).data || {}
  if (!text(got.url)) return { variants: [], available, denied: int(got.mvFee || got.fee) ? { reason: 'vip', message: t('mv_vip', '这个 MV 要网易云音乐的会员') } : { reason: 'region', message: MV_REGION_HELP } }
  const height = int(got.r) || wanted.height
  return { available, variants: [compact({
    key: 'mp4_' + wanted.height, height, label: MV_LABELS[height], url: https(got.url), codec: 'h264', size: int(got.size) || undefined,
    expiresAt: Date.now() + Math.max((int(got.expi) || 3600) * SECOND - MINUTE, MINUTE),
  })] }
}
const MV_REGION_HELP = t('mv_region', '网易云音乐不让服务器所在的地区放这个 MV。服务器在海外时，要在插件设置的「代理」里填一个中国大陆的代理')

// ---- 歌词 ----

function lyrics(q) {
  const got = ask('/song/lyric/v1', { id: int(q.ref.id), cp: false, tv: 0, lv: 0, rv: 0, kv: 0, yv: 0, ytv: 0, yrv: 0 })
  const of = name => withoutCredits(got[name] && got[name].lyric)
  const words = karaoke(of('yrc')), lines = of('lrc')
  if (!words.length && (got.pureMusic || /^\[[\d:.]+\]\s*纯音乐，请欣赏\s*$/.test(lines))) return { documents: [], instrumental: true }
  const documents = []
  if (words.length) documents.push({ role: 'original', timing: 'word', lines: words })
  else if (lines) documents.push({ role: 'original', timing: /^\[\d+:\d+/m.test(lines) ? 'line' : 'none', lrc: lines })
  if (!documents.length) return { documents }
  // 和逐字版对应的翻译、罗马音单独一份，没有就用普通的。
  for (const [role, names] of [['translation', ['ytlrc', 'tlyric']], ['romanization', ['yromalrc', 'romalrc']]]) {
    const lrc = names.map(name => of(name).split('\n').filter(line => /^\[\d+:\d+[^\]]*\]\s*\S/.test(line)).join('\n')).find(Boolean) // 有的整份只有时间没有字
    if (lrc) documents.push({ role, timing: 'line', lrc })
  }
  return { documents }
}

// withoutCredits 去掉前几行的制作人员：每行是一段 JSON，不是歌词。
function withoutCredits(value) { return text(value).split('\n').filter(line => !/^\s*\{/.test(line)).join('\n').trim() }

// karaoke 读逐字歌词：[行开始,行时长](字开始,字时长,0)字…，单位毫秒，都从歌曲开头算。
function karaoke(value) {
  return value.split('\n').map(line => {
    const head = /^\[(\d+),(\d+)\]/.exec(line)
    if (!head) return null
    const words = []
    for (const part of line.slice(head[0].length).matchAll(/\((\d+),(\d+),-?\d+\)((?:(?!\(\d+,\d+,-?\d+\)).)*)/g)) words.push({ startMs: int(part[1]), durationMs: int(part[2]), text: part[3] })
    return words.length ? { startMs: int(head[1]), endMs: int(head[1]) + int(head[2]), text: words.map(word => word.text).join(''), words } : null
  }).filter(Boolean)
}

// ---- 粘贴链接 ----

const LINK_TYPES = { playlist: 'playlist', song: 'track', album: 'album', artist: 'artist', 'discover/toplist': 'chart', toplist: 'chart' }

// parseLink 认网易云的网页地址和手机分享的短链接。短链接一跳一跳自己跟，只跟到网易云自己的网址。
function parseLink(q) {
  let address = (/https?:\/\/[^\s<>"'，。）)]+/i.exec(text(q.url)) || [])[0]
  for (let hop = 0; address && hop < 5; hop++) {
    const host = (/^https?:\/\/([^/?#:@]+)(?=[/?#:]|$)/i.exec(address) || ['', ''])[1].toLowerCase()
    if (host !== '163cn.tv' && host !== 'music.163.com' && !host.endsWith('.music.163.com')) return null
    const found = /[/#](?:my\/m\/music\/)?(playlist|song|album|artist|discover\/toplist|toplist)\/?(?:\/(\d+)|\?(?:[^#]*&)?id=(\d+))/.exec(address)
    if (found) return { ref: { type: LINK_TYPES[found[1]], id: found[2] || found[3] } }
    if (host !== '163cn.tv') return null
    const response = http.fetch(https(address), { redirect: 'manual', timeoutMs: Math.max(Math.min(remaining(), 5 * SECOND), 500) })
    address = response.headers.Location ? url.resolve(address, response.headers.Location) : ''
  }
  return null
}

// ---- 写操作 ----
//
// 只由用户点击触发。不重试：超时不代表没做成，由 FYMS 读一次再决定。

const WRITE = { account: true, bucket: 'write' }

function targets(q) {
  const items = list(q.items).filter(item => item.ref && item.ref.id).slice(0, 50), type = items.length ? items[0].ref.type : ''
  if (items.some(item => item.ref.type !== type)) throw fail('unsupported', t('one_kind', '一次只能改同一种内容'))
  return { type, ids: items.map(item => text(item.ref.id)) }
}

// limited 只停写操作：带 notAsked，听歌、看歌单照常。
function limited(until) { return fail('rate_limited', t('write_too_often', '网易云音乐说操作太频繁，请过几分钟再试'), { notAsked: true, retryAfterMs: Math.max(until - Date.now(), SECOND) }) }

// change 发一个写请求。上游不接受时抛 forbidden，登录失效这类照原样抛。
function change(path, param) {
  uid()
  const rest = int(store.get('cool:write'))
  if (rest > Date.now()) throw limited(rest)
  const { answer } = send(path, param, WRITE), code = int(answer.code)
  if (!code) throw incomplete()
  if (code === 200) return answer
  if (code === 405 || code === 429) {
    const until = Date.now() + 5 * MINUTE
    store.set('cool:write', until, 5 * MINUTE / SECOND) // 这几分钟里再要改的都不发，接着发只会被限制得更久
    throw limited(until)
  }
  if ([301, 302, -460, -462].includes(code)) throw refused(code, '', true)
  throw fail('forbidden', text(answer.message || answer.msg) || t('refused_change', '网易云音乐没有接受这次修改（代码 {code}）', { code }), { upstream: code })
}

const FAVORITES = {
  track: (id, on) => change('/song/like', { trackId: id, like: String(on), time: '3' }),
  album: (id, on) => change(on ? '/album/sub' : '/album/unsub', { id }),
  artist: (id, on) => on ? change('/artist/sub', { artistId: id, artistIds: '[' + id + ']' }) : change('/artist/unsub', { artistIds: '[' + id + ']' }),
  playlist: (id, on) => change(on ? '/playlist/subscribe' : '/playlist/unsubscribe', { id }),
}

function favorite(q) {
  const { type, ids } = targets(q), done = [], failed = []
  if (!ids.length) return { done }
  if (!FAVORITES[type]) throw fail('unsupported', t('no_favorite', '不支持收藏这种内容'))
  // 时间不够，或对方说太频繁，就停下来，剩下的标上 later：没有做，FYMS 可以放心接着要。
  const stop = (message, extra) => Object.assign({ done, failed: failed.concat(ids.slice(done.length + failed.length).map(id => ({ id, message, later: true }))) }, extra)
  for (const id of ids) {
    if (remaining() < WRITE_TIME) return stop(t('no_time', '时间不够，还没有轮到，请再试一次'))
    try { FAVORITES[type](id, !!q.on); done.push(id) } catch (e) {
      if (e.code === 'rate_limited') return stop(e.message, { retryAfterMs: e.retryAfterMs })
      if (e.code !== 'forbidden') throw e // 登录失效、连不上，后面的也不用试了
      failed.push({ id, message: e.message })
    }
  }
  return Object.assign({ done }, compact({ failed }))
}
const WRITE_TIME = 2500 // 等限速加上一个请求。剩下的比这少就不发，免得发到一半断了，不知道做成没有

// savedIn 翻账号里收藏的内容，直到要找的都找着了，或者翻完。没翻完又没找着的不能说成没有收藏。
const SAVED_PAGE = 1000
function savedIn(ids, field, read) {
  const found = new Set()
  for (let offset = 0; ;) {
    const got = read(SAVED_PAGE, offset), rows = rowsOf(got, field), told = got.hasMore === undefined ? got.more : got.hasMore
    for (const row of rows) if (field !== 'playlist' || int(row.creator && row.creator.userId) !== uid()) found.add(String(row.id)) // 自己建的歌单不算收藏
    offset += rows.length
    if (told === false && offset < int(got.count)) throw incomplete()
    const more = told === undefined ? int(got.count) ? offset < int(got.count) : rows.length >= SAVED_PAGE : !!told
    if (!more || ids.every(id => found.has(id))) return found
    if (!rows.length || remaining() < SECOND) throw fail('unavailable', t('too_many_saved', '网易云音乐账号里收藏的太多，没有读完'))
  }
}

function isFavorite(q) {
  const { type, ids } = targets(q)
  if (!ids.length) return { ids }
  let saved
  uid()
  switch (type) {
    case 'track': saved = new Set(rowsOf(ask('/song/like/get', { uid: uid() }, MINE), 'ids').map(String)); break
    case 'album': case 'artist': saved = savedIn(ids, 'data', (limit, offset) => ask('/' + type + '/sublist', { limit, offset, total: true }, MINE)); break
    case 'playlist': saved = savedIn(ids, 'playlist', ownRows); break
    default: throw fail('unsupported', t('no_favorite', '不支持收藏这种内容'))
  }
  return { ids: ids.filter(id => saved.has(id)) }
}

function playlistCreate(q) {
  const title = text(q.title)
  if (!title) throw fail('forbidden', t('title_needed', '歌单要有名称'))
  const made = change('/playlist/create', { name: title, privacy: '0', type: 'NORMAL' })
  const id = int(made.id || made.playlist && made.playlist.id)
  if (!id) throw fail('unavailable', t('created_not_ready', '歌单建好了，但还查不到，请稍后刷新'))
  return { ref: { type: 'playlist', id: String(id) } }
}

// ownList 核对是自己建的歌单，不是的不给改。
function ownList(ref, notOwn) {
  const rows = rowsOf(ownRows(1000, 0), 'playlist'), at = rows.findIndex(row => String(row.id) === text(ref && ref.id))
  if (at < 0 || int(rows[at].creator && rows[at].creator.userId) !== uid()) throw fail('forbidden', notOwn)
  return { id: int(rows[at].id), liked: at === 0 || int(rows[at].specialType) === 5 }
}

function playlistDelete(q) {
  const own = ownList(q.ref, t('delete_own', '只能删除自己建的歌单'))
  if (own.liked) throw fail('forbidden', t('keep_liked', '「我喜欢」不能删除'))
  change('/playlist/remove', { ids: '[' + own.id + ']' })
  return null
}

function editList(q, op) {
  const own = ownList(q.ref, t('edit_own', '只能修改自己建的歌单')), { ids } = targets(q)
  if (!ids.length) return { done: [] }
  try { change('/playlist/manipulate/tracks', { op, pid: own.id, trackIds: '[' + ids.join(',') + ']', imme: true }) } catch (e) {
    if (e.upstream === 502) return { done: ids } // 已经在里面了
    if (e.code !== 'forbidden') throw e
    return { done: [], failed: ids.map(id => ({ id, message: e.message })) }
  }
  return { done: ids }
}

// ---- 登录 ----

function methods() {
  return { items: [
    { id: 'qr', label: t('qr', '扫码'), kind: 'qrcode', help: t('qr_help', '用手机上的网易云音乐扫码') },
    { id: 'paste', label: t('paste', '粘贴 Cookie'), kind: 'cookie', help: t('paste_help', '粘贴网页版登录后的 Cookie（里面要有 MUSIC_U），或者只粘贴 MUSIC_U 的值') },
  ] }
}

function start(q) {
  if (q.method === 'paste') return { step: 'form', state: JSON.stringify({ way: 'paste' }), form: [{ key: 'cookie', label: t('cookie', 'Cookie 或 MUSIC_U'), type: 'secret', placeholder: 'MUSIC_U=…; __csrf=…' }] }
  if (q.method !== 'qr') throw fail('unsupported', t('no_method', '不支持这种登录方式'))
  const key = text(ask('/login/qrcode/unikey', { type: 3 }, { bucket: 'login' }).unikey)
  if (!key) throw fail('unavailable', t('no_qr', '取不到二维码，请稍后再试'))
  return { step: 'qrcode', state: JSON.stringify({ way: 'qr', key }), message: t('scan', '请用网易云音乐扫码'), qr: { text: 'https://music.163.com/login?codekey=' + key }, pollAfterMs: 2000 }
}

function poll(q) {
  const state = parseJSON(q.state) || {}
  if (state.way === 'paste') return pollPaste(q.input || {})
  if (state.way !== 'qr') return failed(t('login_cut', '登录已经中断，请重新开始'))
  const { answer, response } = send('/login/qrcode/client/login', { key: state.key, type: 3 }, { bucket: 'login' })
  const waiting = message => ({ step: 'waiting', state: JSON.stringify(state), message, pollAfterMs: 2000 })
  switch (int(answer.code)) {
    case 801: return waiting(t('scan', '请用网易云音乐扫码'))
    case 802: return waiting(t('scanned', '已扫码，请在手机上确认'))
    case 800: return failed(t('qr_expired', '二维码已过期，请重新获取'))
    case 803: return finish(given(response), t('no_login', '网易云音乐没有给出登录信息，请重新扫码'))
  }
  throw refused(int(answer.code), text(answer.message))
}
function failed(message) { return { step: 'failed', message } }

function pollPaste(input) {
  const pasted = text(input.cookie), pairs = Object.fromEntries(pasted.split(/;\s*|\n/).map(part => part.split(/=(.*)/s).slice(0, 2).map(text)).filter(pair => pair.length === 2))
  const token = pairs.MUSIC_U || (/^[\w%+/=.-]{60,}$/.test(pasted) && !/^\w+=[^=]/.test(pasted) ? pasted : '')
  if (!token) return failed(t('no_music_u', '里面没有找到 MUSIC_U，请从登录后的网页版重新复制'))
  return finish({ token: decodeSafe(token), csrf: text(pairs.__csrf) }, '')
}
function decodeSafe(value) {
  try { return decodeURIComponent(value) } catch (e) { return value }
}

// given 从 Set-Cookie 里取出登录信息和有效期。上游没有说有效期时不写，由 FYMS 用到失效再提醒。
function given(response) {
  const token = text(response.cookies.MUSIC_U)
  if (!token) return null
  const raw = Object.keys(response.headers_all || {}).filter(name => name.toLowerCase() === 'set-cookie').flatMap(name => list(response.headers_all[name])).find(line => /^MUSIC_U=[^;]/.test(line)) || ''
  const age = int((/;\s*max-age=(\d+)/i.exec(raw) || [])[1]), until = Date.parse((/;\s*expires=([^;]+)/i.exec(raw) || [])[1] || '')
  return compact({ token: decodeSafe(token), csrf: text(response.cookies.__csrf), expiresAt: age ? Date.now() + age * SECOND : until > Date.now() ? until : undefined })
}

function finish(found, reason) {
  if (!found) return failed(reason)
  signedIn = found
  const user = whoami()
  if (!user) return failed(t('bad_login', '登录信息不对，或者已经失效，请重新登录'))
  signedIn = Object.assign({}, found, { uid: String(user.id) })
  return { step: 'done', credential: signedIn, profile: profileOf(user) }
}

function whoami() {
  const got = ask('/w/nuser/account/get', {}, { account: true, bucket: 'login' })
  if (!got.account || !int(got.account.id) || got.account.anonimousUser) return null
  const shown = got.profile || {}
  return { id: got.account.id, name: text(shown.nickname) || '网易云用户', avatar: https(shown.avatarUrl) }
}

// profileOf 加上会员信息。会员信息查不到时照样算登录成功，只是不写能听哪些。
function profileOf(user) {
  let vip
  try { vip = ask('/music-vip-membership/front/vip/info', { userId: '' }, { account: true, bucket: 'login' }).data } catch (e) { /* 只是显示用 */ }
  const until = part => int(vip && vip[part] && vip[part].expireTime)
  const [plan, expires] = until('redplus') > Date.now() ? [t('plan_svip', '黑胶 SVIP'), until('redplus')] : until('associator') > Date.now() ? [t('plan_vip', '黑胶 VIP'), until('associator')]
    : until('musicPackage') > Date.now() ? [t('plan_pack', '音乐包'), until('musicPackage')] : [t('plan_none', '没有会员'), 0]
  return compact({ name: user.name, avatar: user.avatar, plan: vip ? plan : undefined, planExpiresAt: expires || undefined, access: vip ? expires ? ['free', 'vip'] : ['free'] : undefined })
}

// refresh 续期。上游没有给新的就接着用原来的；明确说失效时才要求重新登录。
function refresh() {
  const { answer, response } = send('/login/token/refresh', {}, { account: true, bucket: 'login' }), code = int(answer.code)
  if (code === 301 || code === 302) throw fail('auth_required', t('login_expired', '网易云音乐的登录失效了，请重新登录'))
  if (code !== 200) throw refused(code, text(answer.message))
  const fresh = given(response)
  // 上一次写的时间不能留到新凭据上。没有给新的，就不知道有没有延长：到期时间照旧，早一点再来。
  const until = fresh ? 0 : int(signedIn.expiresAt), left = until - Date.now()
  const times = fresh ? { expiresAt: undefined, refreshAfter: undefined } : { refreshAfter: Date.now() + (until ? Math.min(Math.max(left / 3, HOUR), DAY) : 7 * DAY) }
  return { step: 'done', credential: compact(Object.assign({}, signedIn, times, fresh)) }
}

function status() {
  const user = whoami()
  return user ? { state: 'ok', profile: profileOf(user) } : { state: 'expired' }
}

// ---- 接到 FYMS ----

// 各种内容能存多久，单位秒。没写的由 FYMS 定。
const LASTING = {
  search: 600, suggest: 600, hot: 600, match: 86400, getTracks: 86400, lyrics: 30 * 86400, parseLink: 0, resolve: 0, resolveMv: 0,
  'get track': 86400, 'get album': 86400, 'get artist': 21600, 'get playlist': 1800, 'get chart': 1800, 'get mv': 86400,
  'album tracks': 86400, 'artist tracks': 21600, 'artist albums': 21600, 'artist similar': 86400, 'artist mvs': 21600, 'playlist tracks': 1800, 'chart tracks': 1800, 'track similar': 3600, 'track playlists': 3600,
  home: 1800, charts: 1800, playlists: 3600, artists: 86400, albums: 21600, tracks: 21600,
  'my.daily': 1800, 'my.radio': 0, 'my.liked': 300, 'my.playlists': 300, 'my.albums': 300, 'my.artists': 300,
}

function lasting(name, q, data) {
  const kind = name === 'get' ? 'get ' + q.ref.type : name === 'children' ? q.ref.type + ' ' + q.relation : name === 'browse' ? q.node : name
  if (name === 'lyrics' && !data.documents.length && !data.instrumental) return 21600
  if (name === 'children' && kind === 'artist similar' && !signedIn) return 0
  return LASTING[kind]
}

function method(name, run) {
  return (q, ctx) => {
    call = ctx || {}
    const args = q || {}, data = run(args), seconds = lasting(name, args, data)
    const result = { ok: true, data: data === undefined ? null : data }
    if (seconds !== undefined) result.cache = seconds ? { store: 'disk', maxAgeSec: seconds, scope: usedAccount ? 'account' : 'instance' } : { store: 'none' }
    return result
  }
}
function methodsOf(table) { return Object.fromEntries(Object.entries(table).map(([name, run]) => [name, method(name, run)])) }

// test 除了看连不连得上，还拿热歌榜前 50 首看有多少首因为地区放不了，免得用户装好才发现。
function test() {
  const user = signedIn ? whoami() : null
  if (signedIn && !user) throw fail('auth_required', t('login_expired', '网易云音乐的登录失效了，请重新登录'))
  const ids = rowsOf(headOf('3778678', 'chart'), 'trackIds').slice(0, 50).map(one => one.id)
  if (!ids.length) throw fail('unavailable', t('hot_empty', '连上了，但热歌榜是空的，可能被限制了，请稍后再试'))
  const blocked = songsOf(ids, true).privileges.filter(one => int(one.st) === -100).length
  const name = user && user.name
  if (blocked * 2 < ids.length) return { message: user ? t('connected_as', '连接正常，已登录：{name}', { name }) : t('connected', '连接正常') }
  return { message: user ? t('blocked_as', '连上了，已登录：{name}，但热歌榜前 {all} 首里有 {blocked} 首不让这个地区播放。要放这些歌，请在这份配置的「代理」里填一个中国大陆的代理', { name, all: ids.length, blocked })
    : t('blocked', '连上了，但热歌榜前 {all} 首里有 {blocked} 首不让这个地区播放。要放这些歌，请在这份配置的「代理」里填一个中国大陆的代理', { all: ids.length, blocked }) }
}

definePlugin({
  music: methodsOf({
    search, suggest, hot, get, getTracks, children, browse, resolve, resolveMv, lyrics, match, parseLink,
    favorite, isFavorite, playlistCreate, playlistDelete, playlistAdd: q => editList(q, 'add'), playlistRemove: q => editList(q, 'del'),
  }),
  account: methodsOf({ methods, start, poll, refresh, status }),
  test: method('test', test),
})
