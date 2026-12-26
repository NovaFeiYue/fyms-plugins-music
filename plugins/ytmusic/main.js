// YouTube Music。不登录也能用；登录是可选的，见「账号」一段。接口都是网页和 App 自己用的，不是公开接口，来源见 NOTICE.md。

// ---- 身份：YouTube 改了规则时只改这一段 ----

// 查询用的两种身份。lyrics 是手机 App，只有它给带时间的歌词。

// 给人看的话用 t(代码, 原文, 参数) 写，译文在 plugin.json 的 i18n 里。旧版 FYMS 没有 fyms，只显示原文。
const t = typeof fyms === 'undefined' ? (code, text, values) => text.replace(/\{(\w+)\}/g, (slot, name) => [].concat(values[name]).join('、')) : fyms.t

const CLIENTS = {
  web: { clientName: 'WEB_REMIX', clientVersion: '1.20261214.03.00' },
  lyrics: { clientName: 'ANDROID_MUSIC', clientVersion: '7.21.50' },
}

// 手机登录得到的令牌只有电视 App 这个身份认，网页和手机音乐 App 都回答 400。
const TV = {
  agent: 'Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version',
  client: { clientName: 'TVHTML5', clientVersion: '7.20260707.07.00' },
}

// 播放用的身份，从上往下试。要满足两条：返回的地址不用运行网页脚本就能用；整首都能取到，不是只有开头。
// 2026-12-24 实测：visionOS 能用；iOS、Android VR 只给开头一段，电视和网页要运行脚本，手机音乐 App 要登录。
// YouTube 会不时收紧某一种。都不行时 播放会提示「换了播放方式」，这时在这里换上新的，改版本号发布。
const PLAYERS = [
  {
    name: 'visionOS', id: 101,
    agent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
    client: { clientName: 'VISIONOS', clientVersion: '1.02', deviceMake: 'Apple', deviceModel: 'RealityDevice17,1', osName: 'visionOS', osVersion: '26.5.23O471' },
  },
]

// 要哪几种声音，好的在前。AAC 放前面：能放它的播放器最多。
// 256k 只给会员，而且只有登录着的网页身份拿得到，见「256k」一段。
const BEST = { itag: 141, key: 'aac_256', tier: 'high', label: 'AAC 256k', container: 'm4a', codec: 'aac' }
const FORMATS = [
  { itag: 140, key: 'aac_128', tier: 'standard', label: 'AAC 128k', container: 'm4a', codec: 'aac' },
  { itag: 251, key: 'opus_128', tier: 'standard', label: 'Opus 128k', container: 'webm', codec: 'opus' },
  { itag: 250, key: 'opus_64', tier: 'low', label: 'Opus 64k', container: 'webm', codec: 'opus' },
  { itag: 139, key: 'aac_48', tier: 'low', label: 'AAC 48k', container: 'm4a', codec: 'aac' },
  { itag: 249, key: 'opus_48', tier: 'low', label: 'Opus 48k', container: 'webm', codec: 'opus' },
]

// ---- 小工具 ----

const MUSIC = 'https://music.youtube.com', SITE = 'https://www.youtube.com'
const MINUTE = 60, HOUR = 3600, DAY = 86400 // 秒

let call = {}    // 这次调用的 ctx
let warning = '' // 给用户的提醒，写了它，结果只存一小会儿
let changed = null // 对方这次给了新的 Cookie，和结果一起交给 FYMS 存

function fail(code, message, extra) { return Object.assign(new Error(message), { code }, extra) }
function list(value) { return Array.isArray(value) ? value : [] }
function text(value) { return value === undefined || value === null ? '' : String(value).trim() }
let reserve = 0 // 给后面的步骤留多少毫秒
function remaining() { return Math.max((call.deadlineMs || Date.now() + 8000) - Date.now() - 300 - reserve, 500) }
function unique(items, key) {
  const seen = new Set()
  return items.filter(item => item && !seen.has(key(item)) && seen.add(key(item)))
}
function compact(object) {
  for (const key of Object.keys(object)) {
    const value = object[key]
    if (value === undefined || value === null || value === '' || Array.isArray(value) && !value.length) delete object[key]
  }
  return object
}

// dig 按路径取值，中间断了是 undefined。find 不管藏在多深，找出全部叫这个名字的。
function dig(value, ...path) {
  for (const key of path) value = value === undefined || value === null ? undefined : value[key]
  return value
}
function find(value, name, found = []) {
  if (Array.isArray(value)) for (const item of value) find(item, name, found)
  else if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) {
      if (key === name) found.push(value[key])
      else find(value[key], name, found)
    }
  }
  return found
}
function runsOf(value) { return list(value && value.runs) }
function plain(value) { return runsOf(value).map(run => run.text).join('').trim() }
function milliseconds(clock) { return /^\d+(:\d\d)+$/.test(clock) ? clock.split(':').reduce((sum, part) => sum * 60 + Number(part), 0) * 1000 : 0 }

// ---- 查询 ----

function region() { return config.region && config.region !== 'auto' ? config.region : undefined }

function post(address, body, options) {
  const headers = { 'Content-Type': 'application/json', ...options.headers }
  const request = { method: 'POST', bucket: options.bucket, timeoutMs: remaining(), body: JSON.stringify(body), headers }
  // 登录和续期的凭据在正文里。
  if (headers.Cookie || headers.Authorization || options.bucket === 'login') request.redirect = 'manual'
  const response = http.fetch(address, request)
  let answer
  try { answer = JSON.parse(response.body) } catch (e) { answer = undefined }
  return { status: response.status, answer, cookies: response.cookies || {} }
}

// 连着问 200 次左右，YouTube 会对这一个接口回答 403，几分钟后恢复。这时只歇这个接口，播放和别的照常。
const REST = 100000
function rest(path) {
  const left = (store.get('rest:' + path) || 0) - Date.now()
  if (left > 0) throw fail('rate_limited', t('too_often_wait', 'YouTube Music 说问得太频繁了，约 {minutes} 分钟后再试', { minutes: Math.ceil(left / 60000) }), { retryAfterMs: left, notAsked: true })
}

// ask 问 YouTube Music 的一个接口，不登录。
function ask(path, body, query = '', client = 'web', language = 'zh-CN') {
  rest(path)
  const context = { client: compact({ ...CLIENTS[client], hl: language, gl: region() }) }
  const began = Date.now()
  let status, answer
  try { ({ status, answer } = post(MUSIC + '/youtubei/v1/' + path + '?prettyPrint=false' + query, { ...body, context }, { bucket: 'default', headers: { Origin: MUSIC } })) } catch (e) {
    // 平时搜一次 0.4 秒。被拦的时候它拖 9 秒多才回 403，等不到那时候就超时了。
    if (e.reason !== 'timeout' || path !== 'search' || Date.now() - began < 5000) throw e
    status = 403
  }
  if (status === 429 || status === 403) { store.set('rest:' + path, Date.now() + REST, REST / 1000); rest(path) }
  if (status === 404 || status === 400) return {} // 编号不对时有的接口这样回答，由调用的地方说明
  if (status !== 200 || !answer) throw fail('unavailable', t('bad_status', 'YouTube Music 没有正常回答（状态码 {status}）', { status }))
  return answer
}
function browseTo(id, params) { return ask('browse', compact({ browseId: id, params })) }
function next(id, playlist) { return ask('next', compact({ videoId: id, playlistId: playlist, isAudioOnly: true })) }
function continued(token) { return '&ctoken=' + encodeURIComponent(token) + '&continuation=' + encodeURIComponent(token) + '&type=next' }
function nextToken(shelf, current) {
  const old = list(shelf && shelf.continuations)[0] || {}
  const marker = find(shelf && shelf.contents, 'continuationItemRenderer')[0]
  const token = dig(old, 'nextContinuationData', 'continuation') || dig(old, 'nextRadioContinuationData', 'continuation') || dig(marker, 'continuationEndpoint', 'continuationCommand', 'token')
  if (token || marker || old.nextContinuationData || old.nextRadioContinuationData) {
    if (typeof token !== 'string' || !token.trim() || token === current) throw fail('unavailable', t('no_next', 'YouTube Music 没有给出下一页的位置，稍后再试'))
  }
  return token || ''
}

// missing 是页面里什么都没有。删掉的和这个地区不给看的，回答一模一样，所以不能说成「没有了」。
function missing(what) { return fail('region_blocked', t('missing', 'YouTube Music 没有给出{what}。可能已经删除，也可能不给服务器所在的地区看', { what })) }

// ---- 把一行内容转成 FYMS 的写法 ----

const KINDS = { 专辑: 'album', 单曲: 'single', 迷你专辑: 'ep', EP: 'ep' }
const TYPE_WORDS = ['专辑', '单曲', '迷你专辑', 'EP', '歌曲', '视频', '播放列表', '排行榜', '音乐人', '电台']
const COUNTED = /次观看|播放次数|人赞|订阅者|每月听众|首歌曲|首曲目|分钟|小时|\d\s*(views|plays|likes|songs)|再生回数|回視聴|回再生|조회수|재생/i
const SEPARATOR = /^\s*(•|、|,|，|&|和|与|及|and)\s*$/

function linkOf(run) { return dig(run, 'navigationEndpoint', 'browseEndpoint') || {} }
function pageType(endpoint) { return text(dig(endpoint, 'browseEndpointContextSupportedConfigs', 'browseEndpointContextMusicConfig', 'pageType')).replace('MUSIC_PAGE_TYPE_', '') }

// describe 读标题下面那一行「类型 • 歌手 • 专辑 • 时长」。看链接和写法认，不靠次序：各个页面写得不一样。
function describe(runs) {
  const info = { artists: [], others: [] }
  const groups = [[]]
  for (const run of runs) {
    if (text(run.text) === '•') groups.push([])
    else groups[groups.length - 1].push(run)
  }
  for (const group of groups) {
    const words = group.map(run => run.text).join('').trim()
    if (!words) continue
    const album = group.find(run => text(linkOf(run).browseId).startsWith('MPREb'))
    const linked = group.some(run => /^UC/.test(text(linkOf(run).browseId)))
    if (album) info.album = { id: linkOf(album).browseId, title: text(album.text) }
    else if (linked) info.artists.push(...credits(group))
    else if (milliseconds(words)) info.durationMs = milliseconds(words)
    else if (/^(19|20)\d\d年?$/.test(words)) info.year = words.slice(0, 4)
    else if (TYPE_WORDS.includes(words)) info.kind = words
    else if (COUNTED.test(words)) info.count = info.count || Number((/(\d+)\s*首/.exec(words.replace(/,/g, '')) || [])[1]) || undefined
    else info.others.push(group)
  }
  return info
}

function credits(group) {
  return group.filter(run => text(run.text) && !SEPARATOR.test(run.text)).map(run => {
    const link = linkOf(run)
    return compact({ id: pageType(link) === 'ARTIST' ? link.browseId : undefined, name: text(run.text) })
  })
}
function artistsOf(info) { return info.artists.length ? info.artists : info.others.length ? credits(info.others[0]) : [] }

function cover(value) {
  const images = find(value, 'thumbnails').flat().filter(image => image && image.url)
  if (!images.length) return undefined
  const best = images.reduce((a, b) => (b.width || 0) > (a.width || 0) ? b : a)
  const address = best.url.replace(/^\/\//, 'https://')
  const sized = /^(https:\/\/[a-z0-9]+\.(?:googleusercontent|ggpht)\.com\/[^=]+)=(?:w\d+-h\d+|s\d+)/.exec(address)
  if (sized) return { url: sized[1] + '=w544-h544-l90-rj', template: sized[1] + '=w{size}-h{size}-l90-rj', sizes: [226, 544, 1080] }
  const video = /^https:\/\/i\.ytimg\.com\/vi\/([\w-]{11})\//.exec(address)
  return { url: video ? 'https://i.ytimg.com/vi/' + video[1] + '/hqdefault.jpg' : address }
}

function explicit(value) { return find([value.badges, value.subtitleBadges, value.subtitleBadge], 'iconType').includes('MUSIC_EXPLICIT_BADGE') || undefined }

// original 把界面翻译过的「合作音乐人」还原成原来的写法，不然和别的来源对不上。
function original(title) { return title.replace(/（合作音乐人：(.+?)）/, (all, names) => ' (feat. ' + names.replace(/、/g, ', ').replace(/(\S)和(?=[A-Z])/, '$1 & ') + ')') }

function track(id, title, info, extra) {
  return compact({
    ref: { type: 'track', id }, title: original(title), artists: artistsOf(info), album: info.album, durationMs: info.durationMs, releaseDate: info.year, access: 'free', tiers: ['standard'], ...extra,
  })
}

// entityFor 按链接的编号认出是什么。播客、用户主页这些不要。
function entityFor(endpoint, title, runs, extra) {
  const id = text(endpoint.browseId), info = describe(runs)
  if (!title) return undefined
  if (id.startsWith('MPREb')) return compact({ ref: { type: 'album', id }, title, artists: artistsOf(info), releaseDate: info.year, kind: KINDS[info.kind], ...extra })
  if (id.startsWith('UC')) return pageType(endpoint) === 'ARTIST' ? compact({ ref: { type: 'artist', id }, title, ...extra }) : undefined
  if (!id.startsWith('VL')) return undefined
  const owner = info.kind || info.artists.length ? artistsOf(info).map(one => one.name).join('') : ''
  const type = info.kind === '排行榜' ? 'chart' : /^VLRD(AMVM|EM|AMPL|AO)/.test(id) ? 'radio' : 'playlist'
  return compact({
    ref: { type, id: id.slice(2) }, title, subtitle: runs.map(run => run.text).join('').replace(/^(播放列表|排行榜)\s*•\s*/, '').trim(), owner, trackCount: info.count, ...extra,
  })
}

// row 读列表里的一行，card 读一张卡片，queued 读播放队列里的一行。
function row(value) {
  if (!value) return undefined
  const columns = list(value.flexColumns).map(column => runsOf(dig(column, 'musicResponsiveListItemFlexColumnRenderer', 'text')))
  const title = columns.length ? columns[0].map(run => run.text).join('').trim() : ''
  const rest = columns.slice(1).filter(runs => runs.length).flatMap((runs, i) => i ? [{ text: ' • ' }, ...runs] : runs)
  const id = dig(value, 'playlistItemData', 'videoId') || dig(columns[0], 0, 'navigationEndpoint', 'watchEndpoint', 'videoId')
  const extra = { cover: cover(value.thumbnail) }
  if (!id) return value.navigationEndpoint ? entityFor(value.navigationEndpoint.browseEndpoint || {}, title, rest, extra) : undefined
  const info = describe(rest)
  info.durationMs = info.durationMs || milliseconds(plain(dig(list(value.fixedColumns)[0], 'musicResponsiveListItemFixedColumnRenderer', 'text'))) || undefined
  const videoType = text(find(columns[0], 'musicVideoType')[0]).replace('MUSIC_VIDEO_TYPE_', '')
  if (!title || videoType.startsWith('PODCAST')) return undefined
  const found = track(id, title, info, { ...extra, explicit: explicit(value), trackNo: Number(plain(value.index)) || undefined })
  if (value.musicItemRendererDisplayPolicy === 'MUSIC_ITEM_RENDERER_DISPLAY_POLICY_GREY_OUT') found.access = 'unavailable'
  return found
}
function card(value) {
  if (!value) return undefined
  const title = plain(value.title), runs = runsOf(value.subtitle), extra = { cover: cover(value.thumbnailRenderer || value.thumbnail) }
  const endpoint = value.navigationEndpoint || dig(value, 'title', 'runs', 0, 'navigationEndpoint') || {}
  const id = dig(endpoint, 'watchEndpoint', 'videoId')
  if (id && title) return track(id, title, describe(runs), extra)
  return endpoint.browseEndpoint ? entityFor(endpoint.browseEndpoint, title, runs, extra) : undefined
}
function queued(value) {
  if (!value || !value.videoId || value.unplayableText) return undefined
  const info = describe(runsOf(value.longBylineText))
  info.durationMs = milliseconds(plain(value.lengthText)) || undefined
  return track(value.videoId, plain(value.title), info, { cover: cover(value.thumbnail) })
}
function entry(item) { return row(item.musicResponsiveListItemRenderer) || card(item.musicTwoRowItemRenderer) }
function entries(contents) { return unique(list(contents).map(entry), item => item.ref.type + item.ref.id) }

// ---- 搜索 ----

const FILTERS = { track: 'EgWKAQIIAWoKEAkQBRAKEAMQBA==', album: 'EgWKAQIYAWoKEAkQChAFEAMQBA==', artist: 'EgWKAQIgAWoKEAkQChAFEAMQBA==', playlist: 'EgeKAQQoAEABagoQAxAEEAkQChAF' }

// 歌手和歌名怎么写跟着语言走：中文界面里 あいみょん 是 Aimyon、「帰ろう」是「帰ろう - Kaerou」。
// 英文乐队有的还被译成中文，fun. 是「欢娱乐队」。按搜索词的文字选语言，得到的就是原来的写法，
// 和歌单、本地歌曲才对得上。只用在搜歌上：别的页面靠中文认内容。
function languageOf(query) {
  if (/[\u3040-\u30ff]/.test(query)) return 'ja'
  if (/[\uac00-\ud7af]/.test(query)) return 'ko'
  return /[\u3400-\u9fff]/.test(query) ? 'zh-CN' : 'en'
}

function search(q) {
  if (!FILTERS[q.type]) throw fail('unsupported', t('no_search', '不支持搜这种内容'))
  const language = q.type === 'track' ? languageOf(q.query) : 'zh-CN'
  const page = q.cursor ? ask('search', {}, continued(q.cursor), 'web', language) : ask('search', { query: q.query, params: FILTERS[q.type] }, '', 'web', language)
  const shelf = q.cursor ? dig(page, 'continuationContents', 'musicShelfContinuation') : find(page.contents, 'musicShelfRenderer')[0]
  if (!shelf && (q.cursor || !page.contents) || shelf && !Array.isArray(shelf.contents)) throw fail('unavailable', t('search_failed', 'YouTube Music 的搜索没有正常回答'))
  const items = entries(shelf && shelf.contents).filter(item => item.ref.type === q.type), token = nextToken(shelf, q.cursor)
  return token ? { items, next: token } : { items }
}

function searchAll(q) {
  const page = ask('search', { query: q.query })
  if (!page.contents) throw fail('unavailable', t('search_failed', 'YouTube Music 的搜索没有正常回答'))
  const top = find(page.contents, 'musicCardShelfRenderer')[0], best = card(top)
  // 最上面是歌手时，下面几首是他的歌，页面上不再写歌手。
  const under = find(top && top.contents, 'musicResponsiveListItemRenderer').map(row).filter(Boolean)
  const his = best && best.ref.type === 'artist' ? under.map(item => item.artists ? item : { ...item, artists: [{ id: best.ref.id, name: best.title }] }) : under
  const found = unique([best, ...his, ...find(page.contents, 'musicResponsiveListItemRenderer').map(row)], item => item.ref.type + item.ref.id).filter(item => item.ref.type !== 'track' || item.artists)
  const of = type => found.filter(item => item.ref.type === type).slice(0, q.limit)
  return compact({ best, tracks: of('track'), albums: of('album'), artists: of('artist'), playlists: of('playlist') })
}

function suggest(q) {
  return { items: find(ask('music/get_search_suggestions', { input: q.query }), 'searchSuggestionRenderer').map(item => text(dig(item, 'navigationEndpoint', 'searchEndpoint', 'query'))).filter(Boolean) }
}

// ---- 详情 ----

function get(q) {
  const { type, id } = q.ref
  if (type === 'track') return trackDetail(id)
  if (type === 'album') return albumPage(id).album
  if (type === 'artist') return artistDetail(id, artistPage(id))
  if (type === 'playlist' || type === 'chart') return openPlaylist(id, as => as === 'tv' ? tvPlaylist(type, id) : playlistDetail(type, id, as('browse', { browseId: 'VL' + id })))
  if (type === 'radio') {
    const first = radioPage(id).items[0]
    return compact({ ref: q.ref, title: first ? t('radio_of', '{title} 电台', { title: first.title }) : t('radio', '电台'), cover: first && first.cover })
  }
  throw fail('unsupported', t('unsupported', '不支持这种内容'))
}

function trackDetail(id) {
  const found = find(next(id).contents, 'playlistPanelVideoRenderer').map(queued).find(item => item && item.ref.id === id)
  if (found) return found
  throw gone(id) || missing(t('this_song', '这首歌'))
}

// gone 另外问一次，明确说没有这个视频才算没有了。
function gone(id) {
  const { status } = http.fetch(SITE + '/oembed?format=json&url=' + encodeURIComponent(SITE + '/watch?v=' + id), { bucket: 'default', timeoutMs: Math.min(remaining(), 4000) })
  return status === 404 || status === 400 ? fail('not_found', t('song_gone', 'YouTube 上已经没有这首歌了')) : undefined
}

function headerOf(page) { return find([page.header, page.contents], 'musicResponsiveHeaderRenderer')[0] || find(page.header, 'musicDetailHeaderRenderer')[0] || dig(page, 'header', 'musicHeaderRenderer') || {} }
function descriptionOf(header) { return plain(dig(header, 'description', 'musicDescriptionShelfRenderer', 'description') || header.description) }

function albumPage(id) {
  const page = browseTo(id), header = headerOf(page), title = plain(header.title)
  if (!title) throw missing(t('this_album', '这张专辑'))
  const info = describe([...runsOf(header.subtitle), { text: ' • ' }, ...runsOf(header.secondSubtitle)])
  const album = compact({
    ref: { type: 'album', id }, title, artists: credits(runsOf(header.straplineTextOne)), releaseDate: info.year, kind: KINDS[info.kind], trackCount: info.count,
    cover: cover(header.thumbnail), description: descriptionOf(header),
  })
  const shelf = find(page.contents, 'musicShelfRenderer')[0]
  const tracks = entries(shelf && shelf.contents).filter(item => item.ref.type === 'track').map((item, i) => compact({
    ...item, artists: item.artists || album.artists, album: { id, title, cover: album.cover }, cover: album.cover, trackNo: item.trackNo || i + 1, releaseDate: album.releaseDate,
  }))
  return { album, tracks }
}

function artistPage(id) {
  const page = browseTo(id)
  if (!plain(dig(page, 'header', 'musicImmersiveHeaderRenderer', 'title') || dig(page, 'header', 'musicVisualHeaderRenderer', 'title'))) throw missing(t('this_artist', '这位歌手'))
  return page
}
function artistDetail(id, page) {
  const header = page.header.musicImmersiveHeaderRenderer || page.header.musicVisualHeaderRenderer
  return compact({ ref: { type: 'artist', id }, title: plain(header.title), cover: cover(header.thumbnail), description: descriptionOf(header) })
}

function playlistDetail(type, id, page) {
  const header = headerOf(page), title = plain(header.title)
  if (!title) throw missing(t('this_playlist', '这张歌单'))
  const info = describe([...runsOf(header.subtitle), { text: ' • ' }, ...runsOf(header.secondSubtitle)])
  return compact({
    ref: { type, id }, title, owner: text(dig(header, 'facepile', 'avatarStackViewModel', 'text', 'content')) || artistsOf(info).map(one => one.name).join(''),
    description: descriptionOf(header), trackCount: info.count, cover: cover(header.thumbnail) || cover(find(page.contents, 'musicPlaylistShelfRenderer')[0]),
  })
}

// ---- 子项 ----

function children(q) {
  const { type, id } = q.ref, what = type + '.' + q.relation
  if (what === 'album.tracks') return { items: albumPage(id).tracks }
  if (what === 'playlist.tracks') return openPlaylist(id, (as, cursor) => as === 'tv' ? tvTracks(id, cursor) : playlistTracks(id, cursor, as), q.cursor)
  if (what === 'chart.tracks') return ranked(id, q.cursor)
  if (what === 'radio.tracks') return radioPage(id, q.cursor)
  if (what === 'track.similar') {
    const page = radioPage('RDAMVM' + id, q.cursor)
    return { ...page, items: page.items.filter(item => item.ref.id !== id) }
  }
  if (what === 'artist.tracks') return artistTracks(id, q.cursor)
  if (what === 'artist.albums') return artistAlbums(id, dig(q, 'filters', 'kind') === 'single')
  if (what === 'artist.similar') return { items: carousels(artistPage(id).contents).map(shelf => shelf.items).find(items => items.length && items.every(item => item.ref.type === 'artist')) || [] }
  throw fail('unsupported', t('unsupported', '不支持这种内容'))
}

// as 是用哪种身份去问：ask 不登录，signed 用账号的 Cookie。
function playlistTracks(id, cursor, as = ask) {
  let shelf
  if (cursor) {
    shelf = { contents: find(as('browse', { continuation: cursor }).onResponseReceivedActions, 'continuationItems')[0] }
    if (!Array.isArray(shelf.contents)) throw fail('unavailable', t('no_more_songs', 'YouTube Music 没有给出后面的歌，稍后再试')) // 不能当成到底了
  } else {
    const page = as('browse', { browseId: 'VL' + id })
    shelf = find(page.contents, 'musicPlaylistShelfRenderer')[0]
    if (!shelf && !plain(headerOf(page).title)) throw missing(t('this_playlist', '这张歌单'))
    if (!shelf && playlistDetail('playlist', id, page).trackCount) throw fail('unavailable', t('no_playlist_songs', 'YouTube Music 没有给出歌单里的歌，稍后再试'))
  }
  if (shelf && !Array.isArray(shelf.contents)) throw fail('unavailable', t('no_playlist_songs', 'YouTube Music 没有给出歌单里的歌，稍后再试'))
  const items = entries(shelf && shelf.contents).filter(item => item.ref.type === 'track')
  const token = nextToken(shelf, cursor)
  return token ? { items, next: token } : { items }
}

// ranked 是榜单，要写名次，所以翻页时带着前面有几首。
function ranked(id, cursor) {
  const [, before, token] = /^(\d+)\|(.+)$/.exec(cursor || '') || [undefined, '0', '']
  const page = playlistTracks(id, token), start = Number(before)
  const items = page.items.map((item, i) => ({ ...item, rank: start + i + 1 }))
  return page.next ? { items, next: start + items.length + '|' + page.next } : { items }
}

// radioPage 是一批接着放的歌。RDAMVM 加歌曲编号，就是从这首歌开始的电台。
function radioPage(id, cursor) {
  const seed = (/^RDAMVM([\w-]{11})$/.exec(id) || [])[1]
  const page = cursor ? ask('next', { isAudioOnly: true, playlistId: id }, continued(cursor)) : next(seed, id)
  const panel = cursor ? dig(page, 'continuationContents', 'playlistPanelContinuation') : find(page.contents, 'playlistPanelRenderer')[0]
  if (!panel) throw missing(t('this_radio', '这个电台'))
  const items = unique(find(panel.contents, 'playlistPanelVideoRenderer').map(queued), item => item.ref.id)
  const token = nextToken(panel, cursor)
  return token ? { items, next: token } : { items }
}

// 歌手页很大，里面「全部歌曲」「全部专辑」去哪里先记着，翻页时就不用再读。
function artistLinks(id) {
  const saved = store.get('artist:' + id)
  if (saved) return saved
  const page = artistPage(id), songs = find(page.contents, 'musicShelfRenderer')[0], links = { name: artistDetail(id, page).title, albums: [] }
  links.songs = text(dig(songs, 'bottomEndpoint', 'browseEndpoint', 'browseId')).replace(/^VL/, '')
  for (const shelf of carousels(page.contents)) {
    if (!shelf.items.length || shelf.items.some(item => item.ref.type !== 'album')) continue
    links.albums.push({ more: shelf.more, single: links.albums.length > 0, items: shelf.more ? [] : shelf.items })
  }
  if (!links.songs) links.top = entries(songs && songs.contents)
  store.set('artist:' + id, links, DAY)
  return links
}
function artistTracks(id, cursor) {
  const links = artistLinks(id)
  return links.songs ? playlistTracks(links.songs, cursor) : { items: links.top || [] }
}

// 歌手页上先是专辑，再是单曲和 EP，各占一栏。
function artistAlbums(id, single) {
  const { name, albums } = artistLinks(id)
  const shelf = albums.find(one => one.single === single)
  let items = []
  if (shelf) items = shelf.more ? unique(find(browseTo(shelf.more.id, shelf.more.params).contents, 'musicTwoRowItemRenderer').map(card), item => item.ref.id) : shelf.items
  return {
    items: items.filter(item => item.ref.type === 'album').map(item => ({ ...item, artists: [{ id, name }] })),
    filters: [{ key: 'kind', label: t('kind', '类型'), options: [{ value: 'album', label: t('albums', '专辑') }, { value: 'single', label: t('singles', '单曲和 EP') }], value: single ? 'single' : 'album' }],
  }
}

function carousels(contents) {
  return find(contents, 'musicCarouselShelfRenderer').map(shelf => {
    const header = dig(shelf, 'header', 'musicCarouselShelfBasicHeaderRenderer') || {}
    const more = dig(header, 'moreContentButton', 'buttonRenderer', 'navigationEndpoint', 'browseEndpoint')
    return { title: plain(header.title), items: entries(shelf.contents), more: more && { id: more.browseId, params: more.params } }
  })
}

// ---- 浏览 ----

const COUNTRIES = [
  ['ZZ', t('country_zz', '全球')], ['US', t('country_us', '美国')], ['JP', t('country_jp', '日本')], ['KR', t('country_kr', '韩国')], ['TW', t('country_tw', '台湾')], ['HK', t('country_hk', '香港')], ['SG', t('country_sg', '新加坡')], ['MY', t('country_my', '马来西亚')], ['TH', t('country_th', '泰国')], ['VN', t('country_vn', '越南')],
  ['ID', t('country_id', '印尼')], ['PH', t('country_ph', '菲律宾')], ['IN', t('country_in', '印度')], ['GB', t('country_gb', '英国')], ['DE', t('country_de', '德国')], ['FR', t('country_fr', '法国')], ['IT', t('country_it', '意大利')], ['ES', t('country_es', '西班牙')], ['NL', t('country_nl', '荷兰')], ['SE', t('country_se', '瑞典')],
  ['CA', t('country_ca', '加拿大')], ['AU', t('country_au', '澳大利亚')], ['NZ', t('country_nz', '新西兰')], ['BR', t('country_br', '巴西')], ['MX', t('country_mx', '墨西哥')], ['AR', t('country_ar', '阿根廷')], ['RU', t('country_ru', '俄罗斯')], ['TR', t('country_tr', '土耳其')], ['ZA', t('country_za', '南非')],
]

function browse(q) {
  if (q.node.startsWith('my.')) return mine(q)
  if (q.node === 'home') return home()
  if (q.node === 'charts') return charts(dig(q, 'filters', 'country'))
  if (q.node === 'playlists') return moods(dig(q, 'filters', 'mood'))
  if (q.node === 'albums') return pageOf(find(browseTo('FEmusic_new_releases_albums').contents, 'musicTwoRowItemRenderer').map(card).filter(item => item && item.ref.type === 'album'), q)
  throw fail('unsupported', t('no_entry', '不支持这个入口'))
}

// pageOf 把一次给全的长列表分几页返回。
function pageOf(all, q) {
  const start = Number(q.cursor) || 0, items = all.slice(start, start + q.limit), end = start + items.length
  return end < all.length ? { items, next: String(end), total: all.length } : { items, total: all.length }
}

function home() {
  const sections = carousels(browseTo('FEmusic_home').contents)
  const fresh = carousels(browseTo('FEmusic_new_releases').contents).find(shelf => shelf.items.length && shelf.items.every(item => item.ref.type === 'album'))
  const shown = sections.filter(shelf => shelf.items.length).map(shelf => ({ title: shelf.title || t('recommended', '推荐'), items: shelf.items }))
  if (fresh) shown.push({ title: t('new_releases', '新发行'), items: fresh.items, more: { node: 'albums' } })
  if (!shown.length) throw fail('unavailable', t('home_empty', 'YouTube Music 的首页是空的'))
  const blocked = store.get('blocked')
  if (blocked && blocked.until > Date.now()) warning = blocked.message
  return { sections: shown }
}

function charts(country) {
  const wanted = COUNTRIES.some(([code]) => code === country) ? country : region()
  const page = ask('browse', compact({ browseId: 'FEmusic_charts', formData: wanted && { selectedValues: [wanted] } }))
  const sections = carousels(page.contents).filter(shelf => shelf.items.length).map(shelf => ({ title: shelf.title, items: shelf.items }))
  if (!sections.length) throw fail('unavailable', t('no_charts', 'YouTube Music 没有给出排行榜'))
  const current = wanted || text(dig(find(page.frameworkUpdates, 'musicFormBooleanChoice').find(choice => choice.selected), 'opaqueToken'))
  return { sections, filters: [compact({ key: 'country', label: t('area', '地区'), options: COUNTRIES.map(([value, label]) => ({ value, label })), value: current })] }
}

// moods 是按心情、场景、流派分的官方歌单。
function moods(chosen) {
  let options = store.get('moods:' + (region() || ''))
  if (!options) {
    options = find(browseTo('FEmusic_moods_and_genres').contents, 'musicNavigationButtonRenderer').map(button => ({
      value: text(dig(button, 'clickCommand', 'browseEndpoint', 'params')), label: plain(button.buttonText),
    })).filter(option => option.value && option.label)
    if (!options.length) throw fail('unavailable', t('no_moods', 'YouTube Music 没有给出歌单分类'))
    store.set('moods:' + (region() || ''), options, DAY)
  }
  const value = options.some(option => option.value === chosen) ? chosen : options[0].value
  const page = browseTo('FEmusic_moods_and_genres_category', value)
  const items = unique(find(page.contents, 'musicTwoRowItemRenderer').map(card), item => item.ref.id).filter(item => item.ref.type === 'playlist')
  return { items, filters: [{ key: 'mood', label: t('category', '分类'), options, value }] }
}

// ---- 歌词 ----

function lyrics(q) {
  const page = find(next(q.ref.id).contents, 'browseId').find(id => text(id).startsWith('MPLYt'))
  if (!page) return { documents: [] }
  const answer = ask('browse', { browseId: page }, '', 'lyrics')
  const lines = list(find(answer.contents, 'timedLyricsData')[0])
  const timed = lines.filter(line => line.cueRange).map(line => ({
    startMs: Number(line.cueRange.startTimeMilliseconds) || 0, endMs: Number(line.cueRange.endTimeMilliseconds) || undefined, text: text(line.lyricLine).replace(/^♪$/, ''),
  }))
  if (timed.length > 1) return { documents: [{ role: 'original', timing: 'line', lines: timed }] }
  // 有的歌词没有时间，只能整篇显示。
  const words = lines.length ? lines.map(line => text(line.lyricLine)) : plain(dig(find(answer.contents, 'musicDescriptionShelfRenderer')[0], 'description')).split('\n')
  return { documents: words.some(Boolean) ? [{ role: 'original', timing: 'none', lines: words.map(line => ({ startMs: 0, text: line.trim() })) }] : [] }
}

// ---- 播放 ----

const SAY = {
  blocked: t('say_blocked', 'YouTube Music 拦住了这台服务器的网络，搜索、榜单、歌词都能用，就是放不了歌。给这份插件配置设一个代理，再点「测试连接」'),
  broken: t('say_broken', 'YouTube Music 换了播放方式，这个版本的插件取不到声音。请更新插件；已经是最新的，就要等下一个版本。搜索和浏览不受影响'),
  lost: t('say_lost', 'YouTube Music 给了播放地址，但文件下不下来。用了代理的话，要换成出口固定不变的；没用代理就是它换了播放方式，请更新插件'),
  region: t('say_region', '这首歌不在服务器所在的地区提供，可以给这份插件配置设一个别的地区的代理'),
  account: t('say_account', '这首歌要登录 YouTube 才能放（通常是有年龄限制）。粘贴账号的 Cookie，再在设置里填「解算服务」以后可以放'),
  removed: t('say_removed', '这首歌现在放不了，可能被上传的人设成了私密'),
}

function resolve(q) {
  const id = q.ref.id, exclude = list(q.exclude), tried = exclude.filter(key => key !== BEST.key)
  const wantBest = !['low', 'standard'].includes(q.tier) && !exclude.includes(BEST.key)
  if (wantBest && !tried.length && canSign()) {
    reserve = 2500 // 解算服务卡住时，也要来得及照不登录的方式放
    const found = signedPlayer(id, false, exclude)
    reserve = 0
    if (found) return { variants: [variant(BEST, found.formats[BEST.itag], found.expiresAt)], available: qualities(found.formats) }
  }
  const got = plainResolve(id, q.tier, tried)
  if (!got.verdict) return got
  // 不登录放不了的，用账号再试一次：有年龄限制的，或者这台服务器被拦了。
  if (!['removed', 'lost'].includes(got.verdict) && canSign()) {
    const found = signedPlayer(id, true, exclude)
    const variants = found ? pick(found.formats, q.tier, exclude, found.expiresAt, wantBest) : []
    if (variants.length) return { variants, available: qualities(found.formats) }
  }
  return refuse(got.verdict)
}

// plainResolve 不登录取播放地址。放不了时返回 { verdict }。
function plainResolve(id, tier, tried) {
  const blocked = store.get('blocked')
  if (blocked && blocked.until > Date.now()) return { verdict: 'blocked' }
  if (tried.length) store.delete('visitor') // 上次给的地址下不来，换一份访客信息再要
  const found = player(id)
  if (found.verdict !== 'ok') {
    if (found.verdict === 'gone') { const error = gone(id); if (error) throw error; return { verdict: 'removed' } }
    return { verdict: found.verdict }
  }
  const variants = pick(found.formats, tier, tried, found.expiresAt, false)
  return variants.length ? { variants, available: qualities(found.formats) } : { verdict: 'lost' }
}

// pick 挑出要的那一档，去掉试过不行的。
function pick(formats, tier, exclude, expiresAt, withBest) {
  const wanted = (withBest ? [BEST, ...FORMATS] : FORMATS).filter(format => formats[format.itag])
  const low = tier === 'low' && wanted.some(format => format.tier === 'low')
  return wanted.filter(format => (format.tier === 'low') === low || !low && exclude.length > 0)
    .filter(format => !exclude.includes(format.key)).map(format => variant(format, formats[format.itag], expiresAt))
}
function qualities(formats) {
  return [BEST, ...FORMATS].filter(format => formats[format.itag]).map(format => ({ key: format.key, tier: format.tier, label: format.label, size: Number(formats[format.itag].contentLength) || undefined }))
}

// refuse 说明为什么放不了。是这首歌的问题时写 denied；是服务器或插件的问题时抛错，FYMS 会把说明显示给用户。
// 用 forbidden 而不用 unavailable：后者连着几次会让整份配置暂停，搜索和浏览也跟着不能用。
function refuse(verdict) {
  if (['region', 'account', 'removed'].includes(verdict)) return { variants: [], denied: { reason: verdict, message: SAY[verdict] } }
  if (verdict !== 'blocked') log('放不了：' + SAY[verdict])
  throw fail('forbidden', SAY[verdict])
}

function variant(format, source, expiresAt) {
  const size = Number(source.contentLength)
  return compact({
    key: format.key, tier: format.tier, label: format.label, expiresAt,
    url: source.url + '&range=0-' + (size - 1), // 不写明范围会被限速到比播放还慢
    delivery: { direct: false, boundTo: 'ip' },
    media: compact({
      container: format.container, codec: format.codec, bitrate: source.averageBitrate || source.bitrate, sampleRate: Number(source.audioSampleRate) || undefined,
      channels: source.audioChannels, size, durationMs: Number(source.approxDurationMs) || undefined,
    }),
    cache: { store: 'disk', maxAgeSec: 30 * DAY },
  })
}

// player 依次用各种身份要播放地址。被当成机器人时换一份新的访客信息再试一次，还不行就歇一阵：接着问只会被拦得更久。
function player(id) {
  let worst = { verdict: 'broken' }
  for (const identity of PLAYERS) {
    let found = askPlayer(identity, id, visitor(false))
    if (found.verdict === 'blocked') found = askPlayer(identity, id, visitor(true))
    if (found.verdict === 'ok') {
      store.delete('blocked')
      return found
    }
    if (found.verdict !== 'broken') worst = found
    log(identity.name + ' 身份没有给地址：' + found.why)
    if (['gone', 'region', 'account'].includes(found.verdict)) break // 是这首歌的问题，换身份没有用
  }
  if (worst.verdict === 'blocked') {
    const times = Math.min((dig(store.get('blocked'), 'times') || 0) + 1, 5)
    store.set('blocked', { times, until: Date.now() + Math.min(2 ** times, 30) * MINUTE * 1000, message: SAY.blocked }, 2 * HOUR)
  }
  return worst
}

function askPlayer(identity, id, visitorData) {
  const client = { ...identity.client, hl: 'en', userAgent: identity.agent, visitorData }
  const { status, answer } = post(SITE + '/youtubei/v1/player?prettyPrint=false', { videoId: id, contentCheckOk: true, racyCheckOk: true, context: { client } }, {
    bucket: 'play',
    headers: {
      'User-Agent': identity.agent, 'X-Youtube-Client-Name': String(identity.id), 'X-Youtube-Client-Version': identity.client.clientVersion,
      'X-Goog-Visitor-Id': visitorData, Origin: SITE,
    },
  })
  if (status >= 500) throw fail('unavailable', t('youtube_bad_status', 'YouTube 没有正常回答（状态码 {status}）', { status }))
  if (status === 429) return { verdict: 'blocked', why: '状态码 429' }
  if (status !== 200 || !answer) return { verdict: 'broken', why: '状态码 ' + status }
  const play = answer.playabilityStatus || {}, why = text(play.reason) || text(play.status) || '没有说明'
  if (play.status !== 'OK') return { verdict: verdictOf(play.status, why), why }
  const formats = {}
  for (const format of list(dig(answer, 'streamingData', 'adaptiveFormats'))) {
    if (format.url && Number(format.contentLength) > 0 && !list(format.drmFamilies).length) formats[format.itag] = format
  }
  if (!FORMATS.some(format => formats[format.itag])) return { verdict: 'broken', why: '没有能直接用的地址' }
  // 地址约 6 小时后失效，提前 10 分钟当成过期。
  return { verdict: 'ok', formats, expiresAt: Date.now() + (Number(answer.streamingData.expiresInSeconds) || 6 * HOUR) * 1000 - 10 * MINUTE * 1000 }
}

function verdictOf(status, why) {
  if (/bot|unusual traffic/i.test(why)) return 'blocked'
  if (/country|region|territor/i.test(why)) return 'region'
  if (/\bage\b|inappropriate/i.test(why)) return 'account'
  if (status === 'ERROR' || /private|removed|terminated|deleted|no longer/i.test(why)) return 'gone'
  if (status === 'LOGIN_REQUIRED') return 'account'
  return 'broken'
}

// visitor 是访客编号，没有它一定会被当成机器人。
function visitor(renew) {
  const saved = !renew && store.get('visitor')
  if (saved) return saved
  const response = http.fetch(SITE + '/sw.js_data', { bucket: 'play', timeoutMs: Math.min(remaining(), 5000), headers: { Referer: SITE + '/sw.js' } })
  let id
  try { id = JSON.parse(response.body.slice(response.body.indexOf('\n') + 1))[0][2][0][0][13] } catch (e) { id = undefined }
  if (response.status !== 200 || typeof id !== 'string' || !id) throw fail('unavailable', t('no_visitor', 'YouTube 没有给出访客信息，可能是服务器连不上 YouTube'))
  store.set('visitor', id, 6 * HOUR)
  return id
}

// ---- 账号 ----
//
// 凭据是 { tv?, cookies?, identity?, lost?, refreshAfter }，核对过身份的两种登录可以并存：
//   tv      手机扫码登录得到的令牌。长期有效，能读写账号里的内容，不能放歌。
//   cookies 从浏览器粘贴的。能读写账号里的内容，也能要 256k，但说不准什么时候失效。
// lost 是失效了、已经去掉的那一种，用来提醒管理员。

const LOST = {
  tv: t('lost_tv', '手机登录失效了，请重新扫码'),
  cookies: t('lost_cookies', 'Cookie 失效了，请重新粘贴。最好用 Firefox 或 Safari 的无痕窗口取，Chrome 里取的常常几小时就失效'),
}
const LOGIN_AGAIN = t('login_again', 'YouTube Music 的登录失效了')

function saved(kind) { return credential && credential[kind] || null }
function accountKey(name) { return name + ':' + text(call.account && call.account.id) }

// 登录后才有的 Cookie。粘贴的内容里还有广告、统计用的，不留。
const COOKIES = /^(SID|HSID|SSID|APISID|SAPISID|SIDCC|LOGIN_INFO|YSC|VISITOR_INFO1_LIVE|VISITOR_PRIVACY_METADATA|__Secure-(1P|3P)(SID|APISID|SIDTS|SIDCC)|__Secure-(ROLLOUT_TOKEN|YNID|YEC))$/
// 这些跟着每次回答变，丢了也不要紧，隔一阵存一次就够。
const MINOR = /SIDCC$|^YSC$|^__Secure-(ROLLOUT_TOKEN|YNID|YEC)$/

function cookieHeader(jar) { return Object.keys(jar).map(name => name + '=' + jar[name]).join('; ') }

// signature 是网页登录后每个请求都带的签名，由 Cookie 里的 SAPISID 算出来。
function signature(jar) {
  const at = Math.floor(Date.now() / 1000), fallback = jar.SAPISID || jar['__Secure-3PAPISID']
  return [['SAPISIDHASH', fallback], ['SAPISID1PHASH', jar['__Secure-1PAPISID']], ['SAPISID3PHASH', jar['__Secure-3PAPISID']]]
    .filter(([, key]) => key).map(([scheme, key]) => scheme + ' ' + at + '_' + crypto.sha1(at + ' ' + key + ' ' + MUSIC)).join(' ')
}

// loggedIn 是对方在回答里写明的：'1' 登录着，'0' 没有，有的接口不写。
function loggedIn(answer) { return text(dig(find(answer && answer.responseContext, 'params').flat().find(item => item && item.key === 'logged_in'), 'value')) }

// withCookies 带着账号的 Cookie 去问。登录已经失效时 live 是假，回答和没登录一样。
function withCookies(jar, path, body, query = '', bucket = 'default') {
  const context = { client: compact({ ...CLIENTS.web, hl: 'zh-CN', gl: region() }) }
  const got = post(MUSIC + '/youtubei/v1/' + path + '?prettyPrint=false' + query, { ...body, context }, {
    bucket, headers: { Origin: MUSIC, 'X-Origin': MUSIC, 'X-Goog-AuthUser': '0', Cookie: cookieHeader(jar), Authorization: signature(jar) },
  })
  if (got.status === 429) throw fail('rate_limited', t('too_often', 'YouTube Music 说问得太频繁了，过几分钟再试'), { retryAfterMs: 5 * MINUTE * 1000, notAsked: true })
  if (got.status >= 500) throw fail('unavailable', t('bad_status', 'YouTube Music 没有正常回答（状态码 {status}）', { status: got.status }))
  const live = got.status !== 401 && got.status !== 403 && loggedIn(got.answer) !== '0' && got.cookies.LOGIN_INFO !== ''
  const accepted = live && got.status === 200 && got.answer && !got.answer.error && loggedIn(got.answer) === '1'
  return { ...got, answer: got.answer || {}, live, jar: accepted ? merged(jar, got.cookies) : jar }
}

// merged 收下对方换过的 Cookie。没有变化时返回原来的那一份。
function merged(jar, fresh) {
  const names = Object.keys(fresh).filter(name => COOKIES.test(name) && fresh[name] && fresh[name] !== jar[name])
  return names.length ? names.reduce((all, name) => ({ ...all, [name]: fresh[name] }), { ...jar }) : jar
}

// remember 把换过的 Cookie 交给 FYMS 存（要接口 1.6，旧版会忽略）。不要紧的那几种一小时存一次。
function remember(jar) {
  const old = saved('cookies')
  const names = Object.keys(jar).filter(name => jar[name] !== old[name])
  if (names.some(name => !MINOR.test(name)) || names.length && Date.now() - (credential.savedAt || 0) > HOUR * 1000) {
    log('YouTube 换了 Cookie：' + names.join('、')) // 只写名字
    changed = { ...credential, cookies: jar, savedAt: Date.now() }
  }
}

// signed 和 ask 一样，带着账号的 Cookie。登录失效时抛 auth_expired，FYMS 会去检查登录、提醒管理员。
function signed(path, body, query, bucket) {
  const got = withCookies(saved('cookies'), path, body, query, bucket)
  if (!got.live) throw fail('auth_expired', LOGIN_AGAIN)
  remember(got.jar)
  if (got.status === 404 || got.status === 400) return {}
  if (got.status !== 200) throw fail('unavailable', t('bad_status', 'YouTube Music 没有正常回答（状态码 {status}）', { status: got.status }))
  return got.answer
}

// tv 用手机登录的令牌去问，回答是电视 App 的写法。
function tvAccounts(login) {
  return find(tv('account/accounts_list', { accountReadMask: { returnOwner: true } }, '', 'login', login), 'accountItem')
}

function tv(path, body, query = '', bucket = 'default', login = saved('tv')) {
  const got = post(MUSIC + '/youtubei/v1/' + path + '?prettyPrint=false' + query, { ...body, context: { client: compact({ ...TV.client, hl: 'zh-CN', gl: region() }) } }, {
    bucket, headers: { 'User-Agent': TV.agent, Authorization: 'Bearer ' + login.access },
  })
  if (got.status === 401) throw fail('auth_expired', LOGIN_AGAIN)
  if (got.status === 429) throw fail('rate_limited', t('too_often', 'YouTube Music 说问得太频繁了，过几分钟再试'), { retryAfterMs: 5 * MINUTE * 1000, notAsked: true })
  if (got.status === 404) return {}
  if (got.status !== 200 || !got.answer) throw fail('unavailable', got.status === 400 ? t('youtube_outdated', 'YouTube 没有正常回答（状态码 {status}），可能要更新插件', { status: got.status }) : t('youtube_bad_status', 'YouTube 没有正常回答（状态码 {status}）', { status: got.status }))
  return got.answer
}

// openPlaylist 打开一张歌单。公开的不登录就能看；看不到时再用账号，可能是自己的私密歌单。
// run(as, cursor)：as 是 ask、signed，或者 'tv'。翻页要接着用第一页那一种，所以用账号读的，续页前面写着是哪种。
function openPlaylist(id, run, cursor) {
  const [, way, token] = /^(tv|my)\|([\s\S]*)$/.exec(cursor || '') || []
  const mark = (kind, page) => page.next ? { ...page, next: kind + '|' + page.next } : page
  const ways = { my: () => mark('my', run(signed, way ? token : '')), tv: () => mark('tv', run('tv', way ? token : '')) }
  if (way) {
    if (!saved(way === 'my' ? 'cookies' : 'tv')) throw fail('auth_required', t('not_signed_in', '还没有登录 YouTube Music'))
    return ways[way]()
  }
  let problem = missing(t('this_playlist', '这张歌单'))
  if (id !== 'LM') {
    try { return run(ask, cursor) } catch (e) { if (cursor || e.code !== 'region_blocked') throw e }
  }
  for (const [kind, name] of [['cookies', 'my'], ['tv', 'tv']]) {
    if (!saved(kind)) continue
    try { return ways[name]() } catch (e) {
      if (e.code !== 'auth_expired' && e.code !== 'region_blocked') throw e
      if (e.code !== 'region_blocked') problem = e
    }
  }
  if (!credential) problem.code = 'forbidden' // 可能是别人账号里的私密歌单，不能说成删掉了
  throw problem
}

// either 先用 Cookie 问，内容更全；它失效了或没有时用手机登录的。
function either(byCookies, byTV) {
  if (!saved('cookies') && !saved('tv')) throw fail('auth_required', t('not_signed_in', '还没有登录 YouTube Music'))
  if (saved('cookies')) {
    try { return byCookies() } catch (e) { if (e.code !== 'auth_expired' || !saved('tv')) throw e }
  }
  return byTV()
}

// ---- 账号里的内容 ----

function mine(q) {
  switch (q.node) {
    case 'my.liked': return openPlaylist('LM', (as, cursor) => as === 'tv' ? tvTracks('LM', cursor) : playlistTracks('LM', cursor, as), q.cursor)
    case 'my.playlists': return library('FEmusic_liked_playlists', 'playlist', q.cursor)
    case 'my.albums': return library('FEmusic_liked_albums', 'album', q.cursor)
    case 'my.artists': return library('FEmusic_library_corpus_artists', 'artist', q.cursor)
    case 'my.daily': return either(myHome, similarToLiked)
    case 'my.radio': return myRadio()
  }
  throw fail('unsupported', t('no_entry', '不支持这个入口'))
}

// 「我赞过的音乐」有单独的入口，编号还是每个账号都一样的，不能当成一张歌单；播客的两张也不要。
const NOT_LISTS = ['LM', 'SE', 'RDPN']

function library(page, type, cursor) {
  const kept = item => item && (item.ref.type === type || type === 'album' && item.ref.type === 'playlist') && !NOT_LISTS.includes(item.ref.id)
  return either(() => {
    const answer = cursor ? signed('browse', {}, continued(cursor)) : signed('browse', { browseId: page })
    const box = cursor ? find(answer.continuationContents, 'gridContinuation')[0] || find(answer.continuationContents, 'musicShelfContinuation')[0]
      : find(answer.contents, 'gridRenderer')[0] || find(answer.contents, 'musicShelfRenderer')[0]
    if (box ? !Array.isArray(box.items || box.contents) : cursor || !answer.contents) throw fail('unavailable', t('no_library', 'YouTube Music 没有给出账号里的内容，稍后再试'))
    return paged(unique(list(box && (box.items || box.contents)).map(entry), item => item.ref.id).filter(kept), nextToken(box, cursor))
  }, () => {
    const answer = cursor ? tv('browse', {}, continued(cursor)) : tv('browse', { browseId: page })
    const box = cursor ? find(answer.continuationContents, 'gridContinuation')[0] : tvTab(answer)
    if (box ? !Array.isArray(box.items) : cursor || !answer.contents) throw fail('unavailable', t('no_library', 'YouTube Music 没有给出账号里的内容，稍后再试'))
    return paged(unique(list(box && box.items).map(tvEntry), item => item.ref.id).filter(kept), nextToken(box, cursor))
  })
}
function paged(items, token) { return token ? { items, next: token } : { items } }

// myHome 是登录后的首页，按这个账号听过的推荐。一次只给几栏，多读一页。
function myHome() {
  const first = signed('browse', { browseId: 'FEmusic_home' })
  const token = nextToken(find(first.contents, 'sectionListRenderer')[0])
  const more = token ? find(signed('browse', {}, continued(token)).continuationContents, 'sectionListContinuation')[0] : undefined
  const sections = [...carousels(first.contents), ...carousels(more && more.contents)].filter(shelf => shelf.items.length).map(shelf => ({ title: shelf.title || t('recommended', '推荐'), items: shelf.items }))
  if (!sections.length) throw fail('unavailable', t('no_recommendations', 'YouTube Music 没有给出推荐，稍后再试'))
  return { sections }
}

function likedSongs() { return either(() => playlistTracks('LM', '', signed), () => tvTracks('LM')).items }

// similarToLiked 给只有手机登录的：电视 App 没有音乐首页，用最近喜欢的几首找相似的。
function similarToLiked() {
  const sections = []
  for (const song of likedSongs().slice(0, 4)) {
    if (sections.length && remaining() < 2500) break
    let items = []
    try { items = radioPage('RDAMVM' + song.ref.id).items.filter(item => item.ref.id !== song.ref.id) } catch (e) { log('找相似的歌没有成功：' + e.message) }
    if (items.length) sections.push({ title: t('similar_to', '和《{title}》相似', { title: song.title }), items: items.slice(0, 20) })
  }
  return { sections }
}

// myRadio 从喜欢的歌里随便挑一首，放和它相似的。每次都不一样。
function myRadio() {
  const songs = likedSongs()
  if (!songs.length) return { items: [] }
  const seed = songs[Math.floor(Math.random() * songs.length)].ref.id
  return { items: radioPage('RDAMVM' + seed).items }
}

// ---- 电视 App 的写法 ----

function words(node) { return node ? text(node.simpleText || node.content || plain(node)) : '' }
function tvTab(answer) {
  const tab = find(answer.contents, 'tabRenderer').find(item => item.selected)
  return find(tab ? tab.content : answer.contents, 'gridRenderer')[0]
}
function tvLines(meta) { return list(meta.lines).map(line => find(line, 'lineItemRenderer').map(item => words(item.text)).filter(part => part && part !== '•')).filter(line => line.length) }

function tvEntry(item) {
  const tile = item && item.tileRenderer, meta = dig(tile, 'metadata', 'tileMetadataRenderer')
  if (!meta) return undefined
  const title = words(meta.title), lines = tvLines(meta), picture = cover(tile.header), command = tile.onSelectCommand || {}
  const video = dig(command, 'watchEndpoint', 'videoId') || (tile.contentType === 'TILE_CONTENT_TYPE_VIDEO' ? tile.contentId : '')
  if (!title) return undefined
  if (video) {
    const clock = find(tile.header, 'thumbnailOverlayTimeStatusRenderer').map(one => words(one.text)).find(milliseconds)
    const names = lines[0] ? [{ name: lines[0][0] }] : undefined
    return track(video, title, { artists: names || [], others: [], durationMs: clock ? milliseconds(clock) : undefined }, { cover: picture })
  }
  const id = text(dig(command, 'browseEndpoint', 'browseId')), all = lines.flat()
  if (id.startsWith('VL')) return compact({ ref: { type: 'playlist', id: id.slice(2) }, title, owner: lines.length > 1 ? lines[0][0] : undefined, trackCount: Number((/(\d+)\s*(首|songs|tracks|videos|个视频|部视频)/.exec(all.join(' ').replace(/,/g, '')) || [])[1]) || undefined, cover: picture })
  const channel = [id, text(tile.contentId)].find(one => /^UC/.test(one))
  return channel ? compact({ ref: { type: 'artist', id: channel }, title, cover: picture }) : undefined
}

function tvPage(id, token) {
  const answer = token ? tv('browse', {}, continued(token)) : tv('browse', { browseId: 'VL' + id })
  const box = token ? find(answer.continuationContents, 'playlistVideoListContinuation')[0] : find(answer.contents, 'playlistVideoListRenderer')[0]
  if (!box && token) throw fail('unavailable', t('no_more_songs', 'YouTube Music 没有给出后面的歌，稍后再试'))
  if (!box && !find(answer.contents, 'entityMetadataRenderer').length) throw missing(t('this_playlist', '这张歌单'))
  return { answer, box }
}

// tvTracks 一页只有 15 首左右，一次多读几页。
function tvTracks(id, cursor) {
  let token = text(cursor)
  const seen = new Set()
  const items = []
  for (let i = 0; i < 6; i++) {
    seen.add(token)
    let box
    try { box = tvPage(id, token).box } catch (e) {
      if (!items.length) throw e
      break // 前面几页已经有了，从这里接着读
    }
    if (!box || !Array.isArray(box.contents)) throw fail('unavailable', t('youtube_no_songs', 'YouTube 没有给出歌单里的歌，稍后再试'))
    items.push(...box.contents.map(tvEntry).filter(item => item && item.ref.type === 'track'))
    token = nextToken(box)
    if (token && seen.has(token)) throw fail('unavailable', t('same_page', 'YouTube 重复返回了同一页，稍后再试'))
    if (!token || remaining() < 2500) break
  }
  return paged(unique(items, item => item.ref.id), token)
}

function tvPlaylist(type, id) {
  const { answer, box } = tvPage(id), head = find(answer.contents, 'entityMetadataRenderer')[0] || {}
  const parts = tvLines({ lines: head.bylines }).flat()
  return compact({
    ref: { type, id }, title: words(head.title) || '歌单', description: words(head.description), cover: cover(head.thumbnail) || cover(list(box && box.contents)[0]),
    trackCount: Number((/(\d+)\s*(首|songs|tracks|videos|个视频|部视频)/.exec(parts.join(' ').replace(/,/g, '')) || [])[1]) || undefined,
  })
}

// ---- 收藏 ----

function write(path, body) { return either(() => signed(path, body, '', 'write'), () => tv(path, body, '', 'write')) }

// targetOf 是收藏时写给对方的编号。专辑要用它对应的歌单编号，打开专辑页才知道。
function targetOf(ref) {
  if (ref.type === 'track') return { videoId: ref.id }
  if (ref.type === 'playlist') return { playlistId: ref.id }
  const key = 'album-list:' + ref.id, known = store.get(key)
  const id = known || find(browseTo(ref.id), 'playlistId').find(one => /^OLAK5uy_/.test(one))
  if (!id) throw missing(t('this_album', '这张专辑'))
  if (!known) store.set(key, id, 30 * DAY)
  return { playlistId: id }
}

function favorite(q) {
  const done = [], failed = [], items = list(q.items)
  for (let i = 0; i < items.length; i++) {
    const ref = items[i].ref
    if (i && remaining() < 2000) { failed.push(...items.slice(i).map(item => ({ id: item.ref.id, message: t('no_time', '来不及写完'), later: true }))); break }
    let sent = false
    try {
      const body = ref.type === 'artist' ? { channelIds: [ref.id] } : { target: targetOf(ref) }
      sent = true
      const answer = write(ref.type === 'artist' ? 'subscription/' + (q.on ? 'subscribe' : 'unsubscribe') : 'like/' + (q.on ? 'like' : 'removelike'), body)
      if (answer.responseContext) done.push(ref.id)
      else throw fail('unavailable', t('favorite_unconfirmed', 'YouTube Music 没有确认收藏结果'))
    } catch (e) {
      if (e.code === 'rate_limited') return { done, failed: [...failed, ...items.slice(i).map(item => ({ id: item.ref.id, message: e.message, later: true }))], retryAfterMs: e.retryAfterMs || 5 * MINUTE * 1000 }
      if (sent && (e.code === 'unavailable' || e.code === 'timeout') || !done.length && (e.code === 'auth_expired' || items.length === 1 && sent)) throw e
      failed.push({ id: ref.id, message: e.message })
    }
  }
  return { done, failed }
}

// isFavorite 只在写完没有收到回应时问。查不清就说查不清，不猜。
function isFavorite(q) {
  const ids = []
  for (const { ref } of list(q.items)) {
    if (ref.type !== 'track' || remaining() < 1000) throw fail('unavailable', t('favorite_unknown', '查不清有没有收藏成功'))
    const answer = either(() => signed('next', { videoId: ref.id }), () => tv('next', { videoId: ref.id }))
    const state = find(answer, 'likeButtonRenderer').find(button => dig(button, 'target', 'videoId') === ref.id)
    if (!state || !state.likeStatus) throw fail('unavailable', t('favorite_unknown', '查不清有没有收藏成功'))
    if (state.likeStatus === 'LIKE') ids.push(ref.id)
  }
  return { ids }
}

// ---- 256k ----
//
// 只有「登录着的网页身份」会给 256k，给的地址要用 YouTube 当天的播放器脚本解开才能用。脚本有 3 MB，几天一换，
// 插件里跑不动，所以交给管理员自己装的解算服务。它只收到两段要解开的文字和脚本的版本，收不到 Cookie 和歌名。
// 任何一步不行，都照不登录的方式放。

function canSign() { return !!(config.solver && saved('cookies') && !(store.get(accountKey('sign-rest')) || {}).until) }
function restSigning(why, seconds) {
  log('用账号取播放地址没有成功：' + why)
  store.set(accountKey('sign-rest'), { until: Date.now() + seconds * 1000, why }, seconds)
}

function solver(path, body) {
  const address = config.solver.replace(/\/+$/, '') + path
  let answer
  try {
    answer = post(address, body, { bucket: 'solver', headers: config.solver_token ? { Authorization: config.solver_token } : {} })
  } catch (e) {
    throw fail('solver', t('solver_unreachable', '连不上解算服务：{reason}', { reason: e.message }))
  }
  if (answer.status === 401 || answer.status === 403) throw fail('solver', t('solver_password', '解算服务说密码不对'))
  if (answer.status !== 200 || !answer.answer) throw fail('solver', t('solver_bad_status', '解算服务没有正常回答（状态码 {status}），可能要更新它', { status: answer.status }))
  return answer.answer
}

// script 是 YouTube 现在用的播放器脚本。sts 是它的版本，要地址时要写对，否则对方不给。
function script() {
  const known = store.get('script')
  if (known) return known
  const response = http.fetch(SITE + '/iframe_api', { bucket: 'play', timeoutMs: Math.min(remaining(), 4000) })
  const version = (/player\\?\/([0-9a-zA-Z_-]{8})\\?\//.exec(response.body) || [])[1]
  if (!version) throw fail('solver', t('no_player', '看不出 YouTube 现在用的是哪个播放器'))
  const address = SITE + '/s/player/' + version + '/player_ias.vflset/en_US/base.js'
  const sts = Number(solver('/get_sts', { player_url: address }).sts)
  if (!sts) throw fail('solver', t('solver_no_version', '解算服务没有给出播放器的版本，可能要更新它'))
  const found = { address, sts }
  store.set('script', found, HOUR)
  return found
}

// unlock 解开一个地址。
function unlock(format, address) {
  const cipher = params(format.signatureCipher || format.cipher || ''), source = cipher.url || format.url
  if (!source) return undefined
  const n = (/[?&]n=([^&]+)/.exec(source) || [])[1]
  const answer = solver('/decrypt_signature', { player_url: address, encrypted_signature: cipher.s || '', n_param: n ? decodeURIComponent(n) : '' })
  if (cipher.s && !answer.decrypted_signature || n && !answer.decrypted_n_sig) throw fail('solver', t('solver_failed', '解算服务没有解开地址，可能要更新它'))
  let url = source
  if (n) url = url.replace(/([?&]n=)[^&]+/, (all, before) => before + encodeURIComponent(answer.decrypted_n_sig))
  return cipher.s ? url + '&' + (cipher.sp || 'signature') + '=' + encodeURIComponent(answer.decrypted_signature) : url
}
function params(query) {
  return Object.fromEntries(text(query).split('&').filter(Boolean).map(part => { const at = part.indexOf('='); return [part.slice(0, at), decodeURIComponent(part.slice(at + 1).replace(/\+/g, ' '))] }))
}

// complete 取结尾的一小段。有的账号开头能取，过了 1 MB 就是 403，要先看清楚，不然放到一半会断。
function complete(url, size) {
  const response = http.fetch(url + '&range=' + Math.max(size - 1000, 0) + '-' + (size - 1), { bucket: 'play', timeoutMs: Math.min(remaining(), 3000), encoding: 'bytes' })
  return response.status === 200 || response.status === 206
}

// signedPlayer 用账号要播放地址。all 为假时只要 256k，为真时普通音质也要。拿不到返回 undefined，不抛错。
function signedPlayer(id, all, exclude) {
  if (!all && store.get(accountKey('no-best'))) return undefined
  try {
    const { address, sts } = script()
    const got = withCookies(saved('cookies'), 'player', {
      videoId: id, contentCheckOk: true, racyCheckOk: true, playbackContext: { contentPlaybackContext: { signatureTimestamp: sts } },
    }, '', 'play')
    if (!got.live) { restSigning(t('cookie_dead', 'Cookie 失效了'), HOUR); return undefined }
    remember(got.jar)
    const play = got.answer.playabilityStatus || {}
    if (play.status !== 'OK') { log('用账号也放不了：' + (text(play.reason) || text(play.status))); return undefined }
    const offered = list(dig(got.answer, 'streamingData', 'adaptiveFormats')).filter(format => Number(format.contentLength) > 0 && !list(format.drmFamilies).length)
    const best = offered.find(format => format.itag === BEST.itag && !exclude.includes(BEST.key))
    // 官方歌曲没有 256k，说明这个账号没有会员，先不用每首都问。
    if (!offered.some(format => format.itag === BEST.itag) && text(dig(got.answer, 'videoDetails', 'musicVideoType')) === 'MUSIC_VIDEO_TYPE_ATV') store.set(accountKey('no-best'), true, 6 * HOUR)
    const chosen = best || all && FORMATS.filter(format => !exclude.includes(format.key)).map(format => offered.find(one => one.itag === format.itag)).find(Boolean)
    if (!chosen) return undefined
    const url = unlock(chosen, address)
    if (!url) return undefined
    if (!complete(url, Number(chosen.contentLength))) {
      if (best) restSigning(t('best_cut', '256k 只给了开头，后面取不到'), 10 * MINUTE)
      return undefined
    }
    return { formats: { [chosen.itag]: { ...chosen, url } }, expiresAt: Date.now() + (Number(got.answer.streamingData.expiresInSeconds) || 6 * HOUR) * 1000 - 10 * MINUTE * 1000 }
  } catch (e) {
    if (e.code === 'solver') store.delete('script')
    restSigning(e.message, 5 * MINUTE)
    return undefined
  }
}

// accountNote 是「测试连接」里关于账号的那几句。plays 表示用账号放得了。
function accountNote(id) {
  if (!saved('cookies') && !saved('tv')) return { note: '' }
  if (!saved('cookies')) return { note: t('note_cookie', '。已登录。要听 256k 的话，再用「粘贴 Cookie」登录一次') }
  if (!config.solver) return { note: t('note_solver', '。已登录。要听 256k 的话，在设置里填「解算服务」') }
  store.delete(accountKey('sign-rest'))
  store.delete(accountKey('no-best'))
  store.delete('script')
  const found = signedPlayer(id, true, [])
  if (found && found.formats[BEST.itag]) return { note: t('note_best', '。256k 可以用'), plays: true }
  const why = (store.get(accountKey('sign-rest')) || {}).why
  return { note: t('note_no_best', '。256k 用不了：{reason}', { reason: why || (found ? t('no_premium', '这个账号没有 Premium 会员') : t('no_address', 'YouTube Music 没有给出地址')) }), plays: !!found }
}

// ---- 登录 ----

function methods() {
  return { items: [
    { id: 'tv', label: t('way_tv', '手机扫码'), kind: 'qrcode', help: t('way_tv_help', '最省事，长期有效。能用我喜欢的歌、我的歌单、猜你喜欢，收藏能同步过去。不能放 256k') },
    { id: 'cookie', label: t('way_cookie', '粘贴 Cookie'), kind: 'cookie', help: t('way_cookie_help', '有 Premium 会员、要听 256k 时用，还要在设置里填「解算服务」。请用 Firefox 或 Safari 的无痕窗口登录 music.youtube.com，按 F12 打开「网络」，随便点一个 browse 请求，复制请求头里的 Cookie，然后马上关掉那个窗口。Chrome 里取的常常几小时就失效。无法确认是同一个账号和频道时，只保留这次登录') },
  ] }
}

function start(q) {
  if (q.method === 'tv') return startTV()
  if (q.method === 'cookie') return { step: 'form', state: JSON.stringify({ way: 'cookie' }), form: [{ key: 'cookie', label: 'Cookie', type: 'secret', placeholder: 'SID=…; __Secure-3PAPISID=…; LOGIN_INFO=…' }] }
  throw fail('unsupported', t('no_method', '不支持这种登录方式'))
}
function poll(q) {
  let state
  try { state = JSON.parse(q.state) } catch (e) { state = {} }
  if (state.way === 'tv') return pollTV(state)
  if (state.way === 'cookie') return pollCookie(text(dig(q, 'input', 'cookie')))
  return { step: 'failed', message: t('login_cut', '登录已经中断，请重新开始') }
}

// 只认当前选中的账号和频道，昵称、头像都不能证明两次登录属于同一个人。
function loginAs(more, selected) {
  const { accountId, channelId } = selected || {}
  const identity = [accountId, channelId].every(id => typeof id === 'string' && id.trim()) ? JSON.stringify([accountId, channelId]) : ''
  const kept = identity && credential && credential.identity === identity ? credential : {}
  return scheduled({ ...kept, ...more, identity, lost: [] })
}

function scheduled(next) {
  if (!list(next.lost).length) delete next.lost
  // 令牌约一小时换一次；Cookie 没有续期的办法，也一小时看一次还在不在。
  next.refreshAfter = Math.min(Date.now() + HOUR * 1000, next.tv ? next.tv.until - 10 * MINUTE * 1000 : Infinity)
  return next
}

// tvApp 是电视 App 自己的编号，写在它的网页脚本里。每次从那里取，不写在插件里。
function tvApp() {
  const known = store.get('tv-app')
  if (known) return known
  const page = http.fetch(SITE + '/tv', { bucket: 'login', headers: { 'User-Agent': TV.agent, Referer: SITE + '/tv', 'Accept-Language': 'en-US' } })
  const tag = (/<script[^>]*\bid="base-js"[^>]*>/.exec(page.body) || [''])[0], path = (/\bsrc="(\/[^"]+)"/.exec(tag) || [])[1]
  if (!path) throw fail('unavailable', t('no_tv_page', 'YouTube 没有给出电视登录的页面，请稍后再试'))
  const found = /clientId:"([^"]+)",[^"]*?:"([^"]+)"/.exec(http.fetch(SITE + path.replace(/&amp;/g, '&'), { bucket: 'login' }).body)
  if (!found) throw fail('unavailable', t('tv_changed', 'YouTube 换了电视登录的写法，请更新插件'))
  const app = { id: found[1], key: found[2] }
  store.set('tv-app', app, DAY)
  return app
}
function oauth(path, body) {
  const got = post(SITE + '/o/oauth2/' + path, body, { bucket: 'login', headers: { 'User-Agent': TV.agent } })
  if (!got.answer || (got.status !== 200 && !([400, 403, 428].includes(got.status) && got.answer.error))) throw fail('unavailable', t('login_no_answer', 'YouTube 的登录暂时没有回应（状态码 {status}），请稍后再试', { status: got.status }))
  return got.answer
}

function startTV() {
  const hex = bytes.toHex(bytes.random(16))
  const answer = oauth('device/code', {
    client_id: tvApp().id, scope: 'http://gdata.youtube.com https://www.googleapis.com/auth/youtube-paid-content',
    device_id: [hex.slice(0, 8), hex.slice(8, 12), '4' + hex.slice(13, 16), 'a' + hex.slice(17, 20), hex.slice(20)].join('-'), device_model: 'ytlr::',
  })
  if (!answer.device_code || !answer.user_code) { store.delete('tv-app'); throw fail('unavailable', t('no_code', 'YouTube 没有给出登录码，请稍后再试')) }
  const page = /^https:\/\//.test(answer.verification_url) ? answer.verification_url : 'https://www.google.com/device'
  const wait = Math.max(Number(answer.interval) || 5, 3) * 1000, until = Date.now() + (Number(answer.expires_in) || 1800) * 1000
  return {
    step: 'qrcode', message: scanText(page, answer.user_code), qr: { text: page, link: page }, pollAfterMs: wait, expiresAt: until,
    state: JSON.stringify({ way: 'tv', code: answer.device_code, page, typed: answer.user_code, wait, until }),
  }
}

// scanText 每次现写：放进 state 的文字带不了几种语言。
function scanText(page, code) { return t('scan', '用手机扫码，或者打开 {page}，输入 {code}', { page: page.replace(/^https:\/\/(www\.)?/, ''), code }) }

function pollTV(state) {
  const app = tvApp(), answer = oauth('token', { client_id: app.id, client_secret: app.key, code: state.code, grant_type: 'http://oauth.net/grant_type/device/1.0' })
  if (answer.error === 'slow_down') state.wait = Math.min(state.wait + 5000, 30000)
  if (answer.error === 'authorization_pending' || answer.error === 'slow_down') return { step: 'qrcode', message: scanText(state.page, state.typed), qr: { text: state.page, link: state.page }, pollAfterMs: state.wait, expiresAt: state.until, state: JSON.stringify(state) }
  if (answer.error === 'access_denied') return { step: 'failed', message: t('canceled', '你在手机上取消了登录') }
  if (answer.error === 'expired_token') return { step: 'failed', message: t('code_expired', '登录码过期了，请重新开始') }
  if (answer.error || !answer.access_token || !answer.refresh_token) return { step: 'failed', message: t('login_refused', 'YouTube 没有同意登录，请重新开始') }
  const fresh = tokens(answer, answer.refresh_token)
  let selected
  try { selected = tvAccounts(fresh).find(item => item.isSelected === true) } catch (e) { /* 资料缺失时只保留本次登录 */ }
  credential = loginAs({ tv: fresh }, selected)
  return { step: 'done', credential, profile: profile(undefined, selected || {}) }
}
function tokens(answer, lasting) { return { access: answer.access_token, lasting, until: Date.now() + (Number(answer.expires_in) || 3600) * 1000 } }

// readCookies 认三种写法：请求头里的一行、「复制为 cURL」的整条命令、cookies.txt。
function readCookies(input) {
  const jar = {}, keep = (name, value) => { if (COOKIES.test(name) && value) jar[name] = value }
  if (/^[^\t\n]*youtube\.com\t/m.test(input)) {
    for (const line of input.split(/\r?\n/)) {
      const parts = line.replace(/^#HttpOnly_/, '').split('\t')
      const domain = parts[0].toLowerCase().replace(/^\./, '')
      if (parts.length >= 7 && parts[2] === '/' && (domain === 'music.youtube.com' || domain === 'youtube.com' && parts[1] === 'TRUE')) keep(parts[5], parts[6].trim())
    }
    return jar
  }
  const quoted = /(?:-b|--cookie)\s+\$?(['"])([\s\S]*?)\1/.exec(input) || /-H\s+\$?(['"])cookie:\s*([\s\S]*?)\1/i.exec(input)
  for (const part of (quoted ? quoted[2] : input).replace(/^\s*cookie:\s*/i, '').split(/;|\r?\n/)) {
    const at = part.indexOf('=')
    if (at > 0) keep(part.slice(0, at).trim(), part.slice(at + 1).trim())
  }
  return jar
}

function pollCookie(input) {
  const jar = readCookies(input)
  if (!jar['__Secure-3PAPISID'] && !jar.SAPISID) return { step: 'failed', message: t('paste_empty', '里面没有登录信息。要在登录以后的 music.youtube.com 里取，复制整行 Cookie') }
  const got = withCookies(jar, 'account/account_menu', {}, '', 'login')
  if (got.status !== 200 || got.answer.error || !got.live || loggedIn(got.answer) !== '1') return { step: 'failed', message: t('paste_dead', 'YouTube Music 说这个 Cookie 没有登录。请重新登录以后再取，取完马上关掉那个窗口') }
  credential = loginAs({ cookies: got.jar, savedAt: Date.now() }, find(got.answer, 'activeAccountHeaderRenderer')[0])
  return { step: 'done', credential, profile: profile(got.answer) }
}

// profile 是账号的名字、头像和会员。读不出来不要紧。
function profile(menu, selected) {
  const about = { name: 'YouTube 账号' }
  try {
    if (!selected && saved('cookies')) {
      const answer = menu || signed('account/account_menu', {}, '', 'login'), head = find(answer, 'activeAccountHeaderRenderer')[0] || {}
      about.name = words(head.accountName) || about.name
      about.avatar = dig(find(head.accountPhoto, 'thumbnails')[0], 0, 'url')
      // 没有会员的菜单里有一项「订阅 Music Premium」。
      if (find(answer, 'iconType').length && !find(answer, 'iconType').includes('UNLIMITED')) about.plan = 'Premium'
    } else if (saved('tv')) {
      const one = selected || tvAccounts(saved('tv')).find(item => item.isSelected) || {}
      about.name = words(one.accountName) || about.name
      about.avatar = dig(find(one.accountPhoto, 'thumbnails')[0], 0, 'url')
    }
  } catch (e) { log('读不到账号的名字：' + e.message) }
  const lost = list(credential && credential.lost)
  if (lost.length) about.plan = lost.map(kind => LOST[kind]).join(t('semicolon', '；'))
  return compact(about)
}

// refresh 换新令牌，看 Cookie 还在不在。一种失效了就去掉它，另一种照常用；都失效了才算登录失效。
// 不主动去换 Cookie：那样不会活得更久，还会让同一个 Cookie 的别的副本失效。
function refresh() {
  const next = { ...credential }, lost = new Set(list(next.lost))
  // 先核对 Cookie，避免令牌轮换后因另一次请求失败而丢掉新令牌。
  if (next.cookies) {
    const got = withCookies(next.cookies, 'account/account_menu', {}, '', 'login')
    if (got.status === 200 && !got.answer.error && got.live && loggedIn(got.answer) === '1') { next.cookies = got.jar; next.savedAt = Date.now(); store.delete(accountKey('sign-rest')) }
    else if (got.status === 401 || got.status === 200 && loggedIn(got.answer) === '0') { delete next.cookies; lost.add('cookies') }
    else throw fail('unavailable', t('bad_status_later', 'YouTube Music 没有正常回答（状态码 {status}），稍后再试', { status: got.status }))
  }
  if (next.tv) {
    const app = tvApp(), answer = oauth('token', { client_id: app.id, client_secret: app.key, refresh_token: next.tv.lasting, grant_type: 'refresh_token' })
    if (!answer.error && answer.access_token) next.tv = tokens(answer, answer.refresh_token || next.tv.lasting)
    else if (answer.error === 'invalid_grant') { delete next.tv; lost.add('tv') }
    else { store.delete('tv-app'); throw fail('unavailable', t('no_token', 'YouTube 没有给出新的登录令牌，稍后再试')) }
  }
  if (!next.tv && !next.cookies) throw fail('auth_required', [...lost].map(kind => LOST[kind]).join(t('semicolon', '；')) || LOGIN_AGAIN)
  next.lost = [...lost]
  credential = next
  return { step: 'done', credential: scheduled(next) }
}

function status() {
  if (!saved('cookies') && !saved('tv')) return { state: 'expired' }
  return { state: list(credential.lost).length ? 'limited' : 'ok', profile: profile() }
}

function logout() {
  if (saved('tv')) {
    const response = http.fetch('https://oauth2.googleapis.com/revoke', {
      method: 'POST', bucket: 'login', redirect: 'manual', timeoutMs: Math.min(remaining(), 5000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'token=' + encodeURIComponent(saved('tv').lasting),
    })
    if (response.status !== 200) throw fail('unavailable', t('revoke_unconfirmed', 'YouTube 没有确认撤销登录，请在账号设置里核对授权'))
  }
  return null
}

// ---- 链接 ----

function parseLink(q) {
  const [, host, path, search = ''] = /^https?:\/\/([^/?#:@]+)(\/[^?#]*)?(?:\?([^#]*))?/i.exec(text(q.url)) || []
  if (!host) return null
  const site = host.toLowerCase(), params = {}
  for (const part of search.split('&')) {
    const at = part.indexOf('=')
    if (at > 0) params[part.slice(0, at)] = part.slice(at + 1)
  }
  if (site !== 'youtu.be' && site !== 'youtube.com' && !['www', 'm', 'music'].includes(site.replace(/\.youtube\.com$/, ''))) return null
  const video = site === 'youtu.be' ? text(path).slice(1) : path === '/watch' ? params.v : (/^\/(?:shorts|live|embed)\/([\w-]{11})/.exec(path) || [])[1]
  const playlist = text(params.list)
  if (path === '/playlist' && /^[\w-]{10,}$/.test(playlist)) return { ref: { type: 'playlist', id: playlist.replace(/^VL/, '') } }
  if (/^RD[\w-]+$/.test(playlist)) return { ref: { type: 'radio', id: playlist } }
  if (/^[\w-]{11}$/.test(text(video))) return { ref: { type: 'track', id: video } }
  const page = (/^\/(?:browse|channel)\/([\w-]+)/.exec(path) || [])[1] || ''
  if (page.startsWith('MPREb')) return { ref: { type: 'album', id: page } }
  if (page.startsWith('UC')) return { ref: { type: 'artist', id: page } }
  if (page.startsWith('VL')) return { ref: { type: 'playlist', id: page.slice(2) } }
  return null
}

// ---- 接到 FYMS ----

const KEEP = {
  search: 10 * MINUTE, searchAll: 10 * MINUTE, suggest: 10 * MINUTE, lyrics: 30 * DAY,
  'get.track': DAY, 'get.album': DAY, 'get.artist': 6 * HOUR, 'get.playlist': HOUR, 'get.chart': HOUR, 'get.radio': 6 * HOUR,
  'album.tracks': DAY, 'artist.tracks': 6 * HOUR, 'artist.albums': 6 * HOUR, 'artist.similar': DAY, 'playlist.tracks': HOUR, 'chart.tracks': HOUR, 'track.similar': HOUR, 'radio.tracks': 0,
  home: HOUR, charts: HOUR, playlists: 6 * HOUR, albums: 6 * HOUR,
  'my.liked': 5 * MINUTE, 'my.playlists': 5 * MINUTE, 'my.albums': 5 * MINUTE, 'my.artists': 5 * MINUTE, 'my.daily': 30 * MINUTE, 'my.radio': 0,
}

function cacheFor(name, q, data) {
  const seconds = KEEP[name === 'get' ? 'get.' + q.ref.type : name === 'children' ? q.ref.type + '.' + q.relation : name === 'browse' ? q.node : name]
  if (seconds === undefined) return undefined
  if (name === 'lyrics' && !data.documents.length) return { store: 'disk', maxAgeSec: 6 * HOUR }
  return seconds ? { store: 'disk', maxAgeSec: seconds } : { store: 'none' }
}

function method(name, run) {
  return (q, ctx) => {
    call = ctx || {}
    // 旧版混存的两种登录没有核对过身份，只使用原先优先显示的 Cookie。
    if (credential && credential.tv && credential.cookies && !credential.identity && name !== 'logout') credential = { cookies: credential.cookies, savedAt: credential.savedAt }
    const data = run(q || {}), cache = cacheFor(name, q, data)
    return { ok: true, data, ...(cache ? { cache } : {}), ...(warning ? { degraded: true, warnings: [warning] } : {}), ...(changed ? { credential: changed } : {}) }
  }
}

definePlugin({
  music: Object.fromEntries(Object.entries({ search, searchAll, suggest, get, children, browse, resolve, lyrics, parseLink, favorite, isFavorite }).map(([name, run]) => [name, method(name, run)])),
  account: Object.fromEntries(Object.entries({ methods, start, poll, refresh, status, logout }).map(([name, run]) => [name, method(name, run)])),
  // 分开说：能不能查，能不能放。放不了时查询照常能用，所以错误里要写清楚。
  test: method('test', () => {
    store.delete('rest:search')
    const song = search({ type: 'track', query: 'Never Gonna Give You Up Rick Astley', limit: 5 }).items[0]
    if (!song) throw fail('unavailable', t('nothing_found', '连上了 YouTube Music，但什么也搜不到'))
    store.delete('blocked')
    const found = player(song.ref.id)
    const extra = accountNote(song.ref.id)
    if (found.verdict === 'ok') return { message: t('works', '能搜索，也能播放') + extra.note }
    if (extra.plays) return { message: t('works_account', '能搜索。不登录放不了，用账号能放') + extra.note }
    throw fail('forbidden', SAY[found.verdict] || SAY.removed)
  }),
})
