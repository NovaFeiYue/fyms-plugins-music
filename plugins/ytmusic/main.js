// YouTube Music，不登录。接口都是网页和 App 自己用的，不是公开接口，来源见 NOTICE.md。

// ---- 身份：YouTube 改了规则时只改这一段 ----

// 查询用的两种身份。lyrics 是手机 App，只有它给带时间的歌词。
const CLIENTS = {
  web: { clientName: 'WEB_REMIX', clientVersion: '1.20261214.03.00' },
  lyrics: { clientName: 'ANDROID_MUSIC', clientVersion: '7.21.50' },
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

function fail(code, message, extra) { return Object.assign(new Error(message), { code }, extra) }
function list(value) { return Array.isArray(value) ? value : [] }
function text(value) { return value === undefined || value === null ? '' : String(value).trim() }
function remaining() { return Math.max((call.deadlineMs || Date.now() + 8000) - Date.now() - 300, 500) }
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
  const response = http.fetch(address, {
    method: 'POST', bucket: options.bucket, timeoutMs: remaining(), body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...options.headers },
  })
  let answer
  try { answer = JSON.parse(response.body) } catch (e) { answer = undefined }
  return { status: response.status, answer }
}

// 连着问 200 次左右，YouTube 会对这一个接口回答 403，几分钟后恢复。这时只歇这个接口，播放和别的照常。
const REST = 100000
function rest(path) {
  const left = (store.get('rest:' + path) || 0) - Date.now()
  if (left > 0) throw fail('rate_limited', 'YouTube Music 说问得太频繁了，约 ' + Math.ceil(left / 60000) + ' 分钟后再试', { retryAfterMs: left, notAsked: true })
}

// ask 问 YouTube Music 的一个接口。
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
  if (status !== 200 || !answer) throw fail('unavailable', 'YouTube Music 没有正常回答（状态码 ' + status + '）')
  return answer
}
function browseTo(id, params) { return ask('browse', compact({ browseId: id, params })) }
function next(id, playlist) { return ask('next', compact({ videoId: id, playlistId: playlist, isAudioOnly: true })) }
function continued(token) { return '&ctoken=' + encodeURIComponent(token) + '&continuation=' + encodeURIComponent(token) + '&type=next' }
function nextToken(shelf) {
  const old = list(shelf && shelf.continuations)[0] || {}
  return dig(old, 'nextContinuationData', 'continuation') || dig(old, 'nextRadioContinuationData', 'continuation') || dig(find(shelf && shelf.contents, 'continuationItemRenderer')[0], 'continuationEndpoint', 'continuationCommand', 'token') || ''
}

// missing 是页面里什么都没有。删掉的和这个地区不给看的，回答一模一样，所以不能说成「没有了」。
function missing(what) { return fail('region_blocked', 'YouTube Music 没有给出' + what + '。可能已经删除，也可能不给服务器所在的地区看') }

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
  if (!FILTERS[q.type]) throw fail('unsupported', '不支持搜这种内容')
  const language = q.type === 'track' ? languageOf(q.query) : 'zh-CN'
  const page = q.cursor ? ask('search', {}, continued(q.cursor), 'web', language) : ask('search', { query: q.query, params: FILTERS[q.type] }, '', 'web', language)
  const shelf = q.cursor ? dig(page, 'continuationContents', 'musicShelfContinuation') : find(page.contents, 'musicShelfRenderer')[0]
  if (!shelf && !q.cursor && !page.contents) throw fail('unavailable', 'YouTube Music 的搜索没有正常回答')
  const items = entries(shelf && shelf.contents).filter(item => item.ref.type === q.type), token = nextToken(shelf)
  return token ? { items, next: token } : { items }
}

function searchAll(q) {
  const page = ask('search', { query: q.query })
  if (!page.contents) throw fail('unavailable', 'YouTube Music 的搜索没有正常回答')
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
  if (type === 'playlist' || type === 'chart') return playlistDetail(type, id, browseTo('VL' + id))
  if (type === 'radio') {
    const first = radioPage(id).items[0]
    return compact({ ref: q.ref, title: first ? first.title + ' 电台' : '电台', cover: first && first.cover })
  }
  throw fail('unsupported', '不支持这种内容')
}

function trackDetail(id) {
  const found = find(next(id).contents, 'playlistPanelVideoRenderer').map(queued).find(item => item && item.ref.id === id)
  if (found) return found
  throw gone(id) || missing('这首歌')
}

// gone 另外问一次，明确说没有这个视频才算没有了。
function gone(id) {
  const { status } = http.fetch(SITE + '/oembed?format=json&url=' + encodeURIComponent(SITE + '/watch?v=' + id), { bucket: 'default', timeoutMs: Math.min(remaining(), 4000) })
  return status === 404 || status === 400 ? fail('not_found', 'YouTube 上已经没有这首歌了') : undefined
}

function headerOf(page) { return find([page.header, page.contents], 'musicResponsiveHeaderRenderer')[0] || find(page.header, 'musicDetailHeaderRenderer')[0] || dig(page, 'header', 'musicHeaderRenderer') || {} }
function descriptionOf(header) { return plain(dig(header, 'description', 'musicDescriptionShelfRenderer', 'description') || header.description) }

function albumPage(id) {
  const page = browseTo(id), header = headerOf(page), title = plain(header.title)
  if (!title) throw missing('这张专辑')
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
  if (!plain(dig(page, 'header', 'musicImmersiveHeaderRenderer', 'title') || dig(page, 'header', 'musicVisualHeaderRenderer', 'title'))) throw missing('这位歌手')
  return page
}
function artistDetail(id, page) {
  const header = page.header.musicImmersiveHeaderRenderer || page.header.musicVisualHeaderRenderer
  return compact({ ref: { type: 'artist', id }, title: plain(header.title), cover: cover(header.thumbnail), description: descriptionOf(header) })
}

function playlistDetail(type, id, page) {
  const header = headerOf(page), title = plain(header.title)
  if (!title) throw missing('这张歌单')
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
  if (what === 'playlist.tracks') return playlistTracks(id, q.cursor)
  if (what === 'chart.tracks') return ranked(id, q.cursor)
  if (what === 'radio.tracks') return radioPage(id, q.cursor)
  if (what === 'track.similar') {
    const page = radioPage('RDAMVM' + id, q.cursor)
    return { ...page, items: page.items.filter(item => item.ref.id !== id) }
  }
  if (what === 'artist.tracks') return artistTracks(id, q.cursor)
  if (what === 'artist.albums') return artistAlbums(id, dig(q, 'filters', 'kind') === 'single')
  if (what === 'artist.similar') return { items: carousels(artistPage(id).contents).map(shelf => shelf.items).find(items => items.length && items.every(item => item.ref.type === 'artist')) || [] }
  throw fail('unsupported', '不支持这种内容')
}

function playlistTracks(id, cursor) {
  let shelf
  if (cursor) {
    shelf = { contents: find(ask('browse', { continuation: cursor }).onResponseReceivedActions, 'continuationItems')[0] }
    if (!Array.isArray(shelf.contents)) throw fail('unavailable', 'YouTube Music 没有给出后面的歌，稍后再试') // 不能当成到底了
  } else {
    const page = browseTo('VL' + id)
    shelf = find(page.contents, 'musicPlaylistShelfRenderer')[0]
    if (!shelf && !plain(headerOf(page).title)) throw missing('这张歌单')
    if (!shelf && playlistDetail('playlist', id, page).trackCount) throw fail('unavailable', 'YouTube Music 没有给出歌单里的歌，稍后再试')
  }
  const items = entries(shelf && shelf.contents).filter(item => item.ref.type === 'track')
  const token = nextToken(shelf)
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
  if (!panel) throw missing('这个电台')
  const items = unique(find(panel.contents, 'playlistPanelVideoRenderer').map(queued), item => item.ref.id)
  const token = nextToken(panel)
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
    filters: [{ key: 'kind', label: '类型', options: [{ value: 'album', label: '专辑' }, { value: 'single', label: '单曲和 EP' }], value: single ? 'single' : 'album' }],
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
  ['ZZ', '全球'], ['US', '美国'], ['JP', '日本'], ['KR', '韩国'], ['TW', '台湾'], ['HK', '香港'], ['SG', '新加坡'], ['MY', '马来西亚'], ['TH', '泰国'], ['VN', '越南'],
  ['ID', '印尼'], ['PH', '菲律宾'], ['IN', '印度'], ['GB', '英国'], ['DE', '德国'], ['FR', '法国'], ['IT', '意大利'], ['ES', '西班牙'], ['NL', '荷兰'], ['SE', '瑞典'],
  ['CA', '加拿大'], ['AU', '澳大利亚'], ['NZ', '新西兰'], ['BR', '巴西'], ['MX', '墨西哥'], ['AR', '阿根廷'], ['RU', '俄罗斯'], ['TR', '土耳其'], ['ZA', '南非'],
]

function browse(q) {
  if (q.node === 'home') return home()
  if (q.node === 'charts') return charts(dig(q, 'filters', 'country'))
  if (q.node === 'playlists') return moods(dig(q, 'filters', 'mood'))
  if (q.node === 'albums') return pageOf(find(browseTo('FEmusic_new_releases_albums').contents, 'musicTwoRowItemRenderer').map(card).filter(item => item && item.ref.type === 'album'), q)
  throw fail('unsupported', '不支持这个入口')
}

// pageOf 把一次给全的长列表分几页返回。
function pageOf(all, q) {
  const start = Number(q.cursor) || 0, items = all.slice(start, start + q.limit), end = start + items.length
  return end < all.length ? { items, next: String(end), total: all.length } : { items, total: all.length }
}

function home() {
  const sections = carousels(browseTo('FEmusic_home').contents)
  const fresh = carousels(browseTo('FEmusic_new_releases').contents).find(shelf => shelf.items.length && shelf.items.every(item => item.ref.type === 'album'))
  const shown = sections.filter(shelf => shelf.items.length).map(shelf => ({ title: shelf.title || '推荐', items: shelf.items }))
  if (fresh) shown.push({ title: '新发行', items: fresh.items, more: { node: 'albums' } })
  if (!shown.length) throw fail('unavailable', 'YouTube Music 的首页是空的')
  const blocked = store.get('blocked')
  if (blocked && blocked.until > Date.now()) warning = blocked.message
  return { sections: shown }
}

function charts(country) {
  const wanted = COUNTRIES.some(([code]) => code === country) ? country : region()
  const page = ask('browse', compact({ browseId: 'FEmusic_charts', formData: wanted && { selectedValues: [wanted] } }))
  const sections = carousels(page.contents).filter(shelf => shelf.items.length).map(shelf => ({ title: shelf.title, items: shelf.items }))
  if (!sections.length) throw fail('unavailable', 'YouTube Music 没有给出排行榜')
  const current = wanted || text(dig(find(page.frameworkUpdates, 'musicFormBooleanChoice').find(choice => choice.selected), 'opaqueToken'))
  return { sections, filters: [compact({ key: 'country', label: '地区', options: COUNTRIES.map(([value, label]) => ({ value, label })), value: current })] }
}

// moods 是按心情、场景、流派分的官方歌单。
function moods(chosen) {
  let options = store.get('moods:' + (region() || ''))
  if (!options) {
    options = find(browseTo('FEmusic_moods_and_genres').contents, 'musicNavigationButtonRenderer').map(button => ({
      value: text(dig(button, 'clickCommand', 'browseEndpoint', 'params')), label: plain(button.buttonText),
    })).filter(option => option.value && option.label)
    if (!options.length) throw fail('unavailable', 'YouTube Music 没有给出歌单分类')
    store.set('moods:' + (region() || ''), options, DAY)
  }
  const value = options.some(option => option.value === chosen) ? chosen : options[0].value
  const page = browseTo('FEmusic_moods_and_genres_category', value)
  const items = unique(find(page.contents, 'musicTwoRowItemRenderer').map(card), item => item.ref.id).filter(item => item.ref.type === 'playlist')
  return { items, filters: [{ key: 'mood', label: '分类', options, value }] }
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
  blocked: 'YouTube Music 拦住了这台服务器的网络，搜索、榜单、歌词都能用，就是放不了歌。给这份插件配置设一个代理，再点「测试连接」',
  broken: 'YouTube Music 换了播放方式，这个版本的插件取不到声音。请更新插件；已经是最新的，就要等下一个版本。搜索和浏览不受影响',
  lost: 'YouTube Music 给了播放地址，但文件下不下来。用了代理的话，要换成出口固定不变的；没用代理就是它换了播放方式，请更新插件',
  region: '这首歌不在服务器所在的地区提供，可以给这份插件配置设一个别的地区的代理',
  account: '这首歌要登录 YouTube 才能放（通常是有年龄限制），这个插件不登录',
  removed: '这首歌现在放不了，可能被上传的人设成了私密',
}

function resolve(q) {
  const id = q.ref.id, exclude = list(q.exclude)
  const blocked = store.get('blocked')
  if (blocked && blocked.until > Date.now()) return refuse('blocked')
  if (exclude.length) store.delete('visitor') // 上次给的地址下不来，换一份访客信息再要
  const found = player(id)
  if (found.verdict !== 'ok') {
    if (found.verdict === 'gone') { const error = gone(id); if (error) throw error; return refuse('removed') }
    return refuse(found.verdict)
  }
  const wanted = FORMATS.filter(format => found.formats[format.itag])
  const low = q.tier === 'low' && wanted.some(format => format.tier === 'low')
  const fit = wanted.filter(format => (format.tier === 'low') === low || !low && exclude.length > 0)
  const variants = fit.filter(format => !exclude.includes(format.key)).map(format => variant(format, found.formats[format.itag], found.expiresAt))
  if (!variants.length) return refuse('lost')
  return { variants, available: wanted.map(format => ({ key: format.key, tier: format.tier, label: format.label, size: Number(found.formats[format.itag].contentLength) || undefined })) }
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
  if (status >= 500) throw fail('unavailable', 'YouTube 没有正常回答（状态码 ' + status + '）')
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
  if (response.status !== 200 || typeof id !== 'string' || !id) throw fail('unavailable', 'YouTube 没有给出访客信息，可能是服务器连不上 YouTube')
  store.set('visitor', id, 6 * HOUR)
  return id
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
    const data = run(q || {}), cache = cacheFor(name, q, data)
    return { ok: true, data, ...(cache ? { cache } : {}), ...(warning ? { degraded: true, warnings: [warning] } : {}) }
  }
}

definePlugin({
  music: Object.fromEntries(Object.entries({ search, searchAll, suggest, get, children, browse, resolve, lyrics, parseLink }).map(([name, run]) => [name, method(name, run)])),
  // 分开说：能不能查，能不能放。放不了时查询照常能用，所以错误里要写清楚。
  test: method('test', () => {
    store.delete('rest:search')
    const song = search({ type: 'track', query: 'Never Gonna Give You Up Rick Astley', limit: 5 }).items[0]
    if (!song) throw fail('unavailable', '连上了 YouTube Music，但什么也搜不到')
    store.delete('blocked')
    const found = player(song.ref.id)
    if (found.verdict === 'ok') return { message: '能搜索，也能播放' }
    throw fail('forbidden', SAY[found.verdict] || SAY.removed)
  }),
})
