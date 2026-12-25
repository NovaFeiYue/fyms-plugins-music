import assert from 'node:assert/strict'
import test from 'node:test'
import { failure, load } from './host.mjs'

// 样例都是编的，结构照 2026-12-24 的真实回答。
const runs = (...parts) => ({ runs: parts.map(part => typeof part === 'string' ? { text: part } : part) })
const link = (text, browseId, type) => ({ text, navigationEndpoint: { browseEndpoint: { browseId, browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_' + type } } } } })
const artist = (name, id = 'UCartist') => link(name, id, 'ARTIST')
const album = (name, id = 'MPREb_album') => link(name, id, 'ALBUM')
const image = { musicThumbnailRenderer: { thumbnail: { thumbnails: [{ url: 'https://yt3.googleusercontent.com/cover=w60-h60-l90-rj', width: 60 }] } } }
const row = (id, title, second, extra = {}) => ({ musicResponsiveListItemRenderer: {
  thumbnail: image, playlistItemData: id ? { videoId: id } : undefined, flexColumns: [runs(title), second, extra.third].filter(Boolean).map(text => ({ musicResponsiveListItemFlexColumnRenderer: { text } })), ...extra.more,
} })
const tile = (title, id, type, subtitle) => ({ musicTwoRowItemRenderer: { thumbnailRenderer: image, title: runs(title), subtitle, navigationEndpoint: link(title, id, type).navigationEndpoint } })
const shelf = contents => ({ contents: { tabs: [{ musicShelfRenderer: { contents, continuations: [{ nextContinuationData: { continuation: 'more==' } }] } }] } })
const carousel = (title, contents, more) => ({ musicCarouselShelfRenderer: { header: { musicCarouselShelfBasicHeaderRenderer: { title: runs(title), moreContentButton: more && { buttonRenderer: { navigationEndpoint: { browseEndpoint: more } } } } }, contents } })
const ID = n => String(n).padStart(11, 'v')

// open 按接口名准备回答。player 可以是一串，依次用。
function open(answers, options = {}) {
  return load('ytmusic', { ...options, reply(request) {
    const name = new URL(request.url).pathname.replace('/youtubei/v1/', '')
    let got = answers[name === 'browse' && request.json.browseId ? 'browse:' + request.json.browseId : name]
    if (typeof got === 'function') got = got(request)
    if (Array.isArray(got)) got = got.length > 1 ? got.shift() : got[0]
    if (name === '/sw.js_data' && !got) return { body: ")]}'\n" + JSON.stringify([[null, null, [[[...Array(13).fill(null), 'visitor-' + Math.random()]]]]]) }
    return got && (got.status ? got : { body: got })
  } })
}

test('搜歌：歌手、专辑、时长按链接和写法认，能翻页', () => {
  const plugin = open({ search: request => request.url.includes('ctoken=more%3D%3D')
    ? { continuationContents: { musicShelfContinuation: { contents: [row(ID(3), '第二页', runs(artist('甲'), ' • ', '3:00'))] } } }
    : shelf([
      row(ID(1), '晴れ', runs(artist('甲'), '、', artist('乙', 'UCb'), '和', '没有主页的丙', ' • ', album('某专辑'), ' • ', '4:30'), { third: runs('播放次数：2.1亿') }),
      row(ID(2), '合作（合作音乐人：A B、C D和E F）', runs('丁', ' • ', '1:02:03'), { more: { badges: [{ musicInlineBadgeRenderer: { icon: { iconType: 'MUSIC_EXPLICIT_BADGE' } } }], musicItemRendererDisplayPolicy: 'MUSIC_ITEM_RENDERER_DISPLAY_POLICY_GREY_OUT' } }),
    ]) })
  const page = plugin.data('music.search', { type: 'track', query: '晴', limit: 20 })
  assert.equal(page.next, 'more==')
  const [first, second] = page.items
  assert.deepEqual(first.artists, [{ id: 'UCartist', name: '甲' }, { id: 'UCb', name: '乙' }, { name: '没有主页的丙' }])
  assert.deepEqual([first.ref.id, first.album, first.durationMs, first.access], [ID(1), { id: 'MPREb_album', title: '某专辑' }, 270000, 'free'])
  assert.equal(first.cover.template, 'https://yt3.googleusercontent.com/cover=w{size}-h{size}-l90-rj')
  assert.deepEqual([second.title, second.artists, second.durationMs, second.explicit, second.access], ['合作 (feat. A B, C D & E F)', [{ name: '丁' }], 3723000, true, 'unavailable'])
  assert.equal(plugin.data('music.search', { type: 'track', query: '晴', limit: 20, cursor: 'more==' }).items[0].title, '第二页')
  assert.equal(plugin.requests[0].json.context.client.gl, undefined, '没设地区就不写')
})

test('搜专辑、歌单、歌手；用户主页和播客不要', () => {
  const nav = (title, id, type, second) => row(undefined, title, second, { more: { navigationEndpoint: link(title, id, type).navigationEndpoint } })
  const find = (type, rows) => open({ search: shelf(rows) }).data('music.search', { type, query: 'x', limit: 20 }).items
  assert.deepEqual(find('album', [nav('碟', 'MPREb_1', 'ALBUM', runs('单曲', ' • ', artist('甲'), ' • ', '2026年'))]).map(({ cover, ...item }) => item),
    [{ ref: { type: 'album', id: 'MPREb_1' }, title: '碟', artists: [{ id: 'UCartist', name: '甲' }], releaseDate: '2026', kind: 'single' }])
  const lists = find('playlist', [nav('精选', 'VLPL123', 'PLAYLIST', runs(link('某人', 'UCuser', 'USER_CHANNEL'), ' • ', '60 首歌曲')), nav('播客', 'MPSPx', 'PODCAST', runs('某人'))])
  assert.deepEqual(lists.map(item => [item.ref.id, item.owner, item.trackCount]), [['PL123', '某人', 60]])
  assert.deepEqual(find('artist', [nav('甲', 'UCartist', 'ARTIST', runs('音乐人')), nav('某人', 'UCuser', 'USER_CHANNEL', runs('个人资料'))]).map(item => item.ref.id), ['UCartist'])
  assert.deepEqual(open({ search: { contents: {} } }).data('music.search', { type: 'track', query: 'x', limit: 5 }), { items: [] })
})

test('专辑：歌曲补上专辑、歌手、曲号；没有的不能说成下架', () => {
  const page = { contents: [{ musicResponsiveHeaderRenderer: { title: runs('某专辑'), subtitle: runs('专辑', ' • ', '1993年'), secondSubtitle: runs('2 首歌曲', ' • ', '8分钟'), straplineTextOne: runs(artist('甲')), thumbnail: image } },
    { musicShelfRenderer: { contents: [1, 2].map(n => row(ID(n), '歌' + n, {}, { more: { index: runs(String(n)), fixedColumns: [{ musicResponsiveListItemFixedColumnRenderer: { text: runs('3:29') } }] } })) } }] }
  const plugin = open({ 'browse:MPREb_1': page, 'browse:MPREb_no': { microformat: { microformatDataRenderer: { noindex: true } } } })
  const got = plugin.data('music.get', { ref: { type: 'album', id: 'MPREb_1' } })
  assert.deepEqual([got.title, got.releaseDate, got.kind, got.trackCount, got.artists[0].name], ['某专辑', '1993', 'album', 2, '甲'])
  const { items } = plugin.data('music.children', { ref: { type: 'album', id: 'MPREb_1' }, relation: 'tracks', limit: 50 })
  assert.deepEqual(items.map(item => [item.trackNo, item.artists[0].name, item.album.title, item.durationMs]), [[1, '甲', '某专辑', 209000], [2, '甲', '某专辑', 209000]])
  assert.equal(failure(() => plugin.data('music.get', { ref: { type: 'album', id: 'MPREb_no' } })).code, 'region_blocked')
})

test('歌曲没了要另外确认', () => {
  const nothing = { next: { contents: { musicQueueRenderer: { hack: true } } } }
  const code = oembed => failure(() => open({ ...nothing, '/oembed': oembed }).data('music.get', { ref: { type: 'track', id: ID(1) } })).code
  assert.deepEqual([code({ status: 404 }), code({ status: 401 }), code({ status: 200 })], ['not_found', 'region_blocked', 'region_blocked'])
})

test('歌单和榜单翻页，榜单名次接着排', () => {
  const songs = [row(ID(1), '一', runs(artist('甲'))), row(ID(2), '二', runs(artist('甲')))]
  const more = token => ({ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token } } } })
  const plugin = open({
    'browse:VLPL1': { contents: [{ musicPlaylistShelfRenderer: { contents: [...songs, more('t|1')] } }] },
    browse: request => request.json.continuation === 't|1' && { onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: [row(ID(3), '三', runs(artist('甲')))] } }] },
  })
  const ask = cursor => plugin.data('music.children', { ref: { type: 'chart', id: 'PL1' }, relation: 'tracks', limit: 100, cursor })
  const first = ask()
  assert.deepEqual([first.items.map(item => item.rank), first.next], [[1, 2], '2|t|1'])
  assert.deepEqual([ask(first.next).items[0].rank, ask(first.next).next], [3, undefined])
})

test('歌手的歌、专辑、单曲、相似歌手；入口记下来，翻页不重读歌手页', () => {
  const page = { header: { musicImmersiveHeaderRenderer: { title: runs('甲') } }, contents: [
    { musicShelfRenderer: { contents: [], bottomEndpoint: { browseEndpoint: { browseId: 'VLOLAKall' } } } },
    carousel('专辑', [tile('旧', 'MPREb_1', 'ALBUM', runs('2001年'))], { browseId: 'MPADx', params: 'p' }), carousel('单曲和迷你专辑', [tile('单', 'MPREb_2', 'ALBUM', runs('单曲', ' • ', '2002年'))]),
    carousel('粉丝可能还会喜欢', [tile('乙', 'UCb', 'ARTIST', runs('音乐人'))]),
  ] }
  const plugin = open({ 'browse:UCartist': page, 'browse:VLOLAKall': { contents: { musicPlaylistShelfRenderer: { contents: [row(ID(1), '一', runs(artist('甲')))] } } }, 'browse:MPADx': { contents: { gridRenderer: { items: [tile('旧', 'MPREb_1', 'ALBUM', runs('专辑', ' • ', '2001年')), tile('新', 'MPREb_3', 'ALBUM', runs('专辑', ' • ', '2020年'))] } } } })
  const child = (relation, filters) => plugin.data('music.children', { ref: { type: 'artist', id: 'UCartist' }, relation, limit: 50, filters })
  assert.equal(child('tracks').items[0].title, '一')
  assert.deepEqual(child('albums').items.map(item => [item.title, item.artists[0].name]), [['旧', '甲'], ['新', '甲']])
  assert.deepEqual(child('albums', { kind: 'single' }).items.map(item => item.title), ['单'])
  assert.equal(plugin.requests.filter(request => request.json.browseId === 'UCartist').length, 1)
  assert.deepEqual(child('similar').items.map(item => item.title), ['乙'])
})

test('相似歌曲就是电台，去掉自己，能一直往下', () => {
  const song = (n, more) => ({ playlistPanelVideoRenderer: { videoId: ID(n), title: runs('歌' + n), longBylineText: runs(artist('甲'), ' • ', '9837万次观看', ' • ', '18万 人赞'), lengthText: runs('5:19'), ...more } })
  const plugin = open({ next: request => request.url.includes('ctoken')
    ? { continuationContents: { playlistPanelContinuation: { contents: [song(4)] } } }
    : { contents: { playlistPanelRenderer: { contents: [song(1), song(2), song(3, { unplayableText: runs('不能放') })], continuations: [{ nextRadioContinuationData: { continuation: 'go' } }] } } } })
  const page = plugin.data('music.children', { ref: { type: 'track', id: ID(1) }, relation: 'similar', limit: 50 })
  assert.deepEqual([page.items.map(item => item.ref.id), page.items[0].durationMs, page.next], [[ID(2)], 319000, 'go'])
  assert.equal(plugin.requests[0].json.playlistId, 'RDAMVM' + ID(1))
  assert.equal(plugin.data('music.children', { ref: { type: 'radio', id: 'RDAMVM' + ID(1) }, relation: 'tracks', limit: 50, cursor: 'go' }).items[0].title, '歌4')
})

test('歌词：有时间的、没有时间的、没有的', () => {
  const page = { contents: { tab: { browseId: 'MPLYt_1' } } }
  const lyric = answer => open({ next: page, 'browse:MPLYt_1': answer }).data('music.lyrics', { ref: { type: 'track', id: ID(1) } }).documents
  const cue = (start, end) => ({ startTimeMilliseconds: String(start), endTimeMilliseconds: String(end) })
  assert.deepEqual(lyric({ contents: { timedLyricsData: [{ lyricLine: '♪', cueRange: cue(0, 900) }, { lyricLine: '词', cueRange: cue(900, 2000) }] } }),
    [{ role: 'original', timing: 'line', lines: [{ startMs: 0, endMs: 900, text: '' }, { startMs: 900, endMs: 2000, text: '词' }] }])
  assert.deepEqual(lyric({ contents: { timedLyricsData: [{ lyricLine: '词' }, { lyricLine: '句' }] } })[0].timing, 'none')
  assert.deepEqual(open({ next: { contents: {} } }).data('music.lyrics', { ref: { type: 'track', id: ID(1) } }), { documents: [] })
})

const format = (itag, more) => ({ itag, url: 'https://rr1---sn-x.googlevideo.com/videoplayback?itag=' + itag, mimeType: 'audio/x', contentLength: '1000', averageBitrate: 129000, approxDurationMs: '270000', ...more })
const playable = (...formats) => ({ playabilityStatus: { status: 'OK' }, streamingData: { expiresInSeconds: '21540', adaptiveFormats: formats } })
const refused = (status, reason) => ({ playabilityStatus: { status, reason } })
const play = (plugin, more) => plugin.data('music.resolve', { ref: { type: 'track', id: ID(1) }, tier: 'lossless', ...more })

test('播放：AAC 在前，地址写明范围，低音质另挑', () => {
  const plugin = open({ player: playable(format(139), format(140), format(251), format(250, { drmFamilies: ['WIDEVINE'] })) })
  const got = play(plugin)
  assert.deepEqual(got.variants.map(item => item.key), ['aac_128', 'opus_128'])
  assert.match(got.variants[0].url, /&range=0-999$/)
  assert.deepEqual([got.variants[0].media.container, got.variants[0].media.size, got.variants[0].delivery], ['m4a', 1000, { direct: false, boundTo: 'ip' }])
  assert.ok(got.variants[0].expiresAt < Date.now() + 21540 * 1000 && got.variants[0].expiresAt > Date.now() + 5 * 3600 * 1000)
  assert.deepEqual(got.available.map(item => item.key), ['aac_128', 'opus_128', 'aac_48'], '有版权加密的不要')
  assert.deepEqual(play(plugin, { tier: 'low' }).variants.map(item => item.key), ['aac_48'])
  assert.equal(plugin.requests.filter(request => request.url.includes('sw.js_data')).length, 1, '访客信息反复用')
})

test('播放：服务器被拦，换一次访客信息，还不行就说清楚、歇一阵，浏览照常', () => {
  const bot = refused('LOGIN_REQUIRED', 'Sign in to confirm you’re not a bot')
  const once = open({ player: [bot, playable(format(140))] })
  assert.equal(play(once).variants.length, 1, '换了访客信息就好了')
  const plugin = open({ player: bot, 'browse:FEmusic_home': { contents: carousel('推荐', [tile('单', 'VLPL1', 'PLAYLIST', runs('某人'))]) }, 'browse:FEmusic_new_releases': {} })
  const refusal = failure(() => play(plugin))
  assert.equal(refusal.code, 'forbidden', '用 unavailable 会让整份配置暂停')
  assert.match(refusal.message, /^YouTube Music .*设一个代理/)
  const asked = plugin.requests.length
  assert.match(failure(() => play(plugin)).message, /设一个代理/)
  assert.equal(plugin.requests.length, asked, '歇着的时候不再问')
  const home = plugin.run('music.browse', { node: 'home', limit: 50 })
  assert.deepEqual([home.data.sections.length, home.degraded], [1, true])
  assert.match(home.warnings[0], /放不了歌/)
})

test('播放：放不了的几种原因分开说', () => {
  const reason = (player, oembed = { status: 200 }) => play(open({ player, '/oembed': oembed })).denied
  assert.equal(reason(refused('UNPLAYABLE', 'The uploader has not made this video available in your country')).reason, 'region')
  assert.equal(reason(refused('LOGIN_REQUIRED', 'Sign in to confirm your age')).reason, 'account')
  assert.equal(reason(refused('ERROR', 'This video is unavailable')).reason, 'removed')
  for (const player of [refused('UNPLAYABLE', 'The page needs to be reloaded.'), playable(format(140, { url: undefined })), { status: 400, body: '{}' }]) assert.match(failure(() => reason(player)).message, /请更新插件/)
  assert.equal(failure(() => play(open({ player: refused('ERROR', 'This video is unavailable'), '/oembed': { status: 404 } }))).code, 'not_found')
  assert.equal(failure(() => play(open({ player: { status: 502, body: '' } }))).code, 'unavailable')
})

test('播放：给过的地址都下不来', () => {
  const plugin = open({ player: playable(format(140), format(251), format(139)) })
  play(plugin)
  assert.deepEqual(play(plugin, { exclude: ['aac_128'] }).variants.map(item => item.key), ['opus_128', 'aac_48'])
  assert.match(failure(() => play(plugin, { exclude: ['aac_128', 'opus_128', 'aac_48'] })).message, /文件下不下来/)
  assert.equal(plugin.requests.filter(request => request.url.includes('sw.js_data')).length, 3, '换新的访客信息')
})

test('测试连接：能查不能放时要报出来', () => {
  const song = shelf([row(ID(1), '一', runs(artist('甲')))])
  assert.equal(open({ search: song, player: playable(format(140)) }).run('test').data.message, '能搜索，也能播放')
  assert.match(failure(() => open({ search: song, player: refused('UNPLAYABLE', 'not a bot') }).run('test')).message, /设一个代理/)
})

test('榜单能选地区，默认的由 YouTube 定', () => {
  const plugin = open({ 'browse:FEmusic_charts': { contents: carousel('视频排行榜', [tile('榜', 'VLPL1', 'PLAYLIST', runs('排行榜', ' • ', 'YouTube Charts'))]), frameworkUpdates: { musicFormBooleanChoice: { selected: true, opaqueToken: 'US' } } } }, { config: { region: 'JP' } })
  const page = plugin.data('music.browse', { node: 'charts', limit: 50, filters: { country: 'KR' } })
  assert.deepEqual([page.sections[0].items[0].ref, page.filters[0].value], [{ type: 'chart', id: 'PL1' }, 'KR'])
  assert.deepEqual([plugin.requests[0].json.formData.selectedValues, plugin.requests[0].json.context.client.gl], [['KR'], 'JP'])
  plugin.data('music.browse', { node: 'charts', limit: 50 })
  assert.deepEqual(plugin.requests[1].json.formData.selectedValues, ['JP'], '没选时用设置里的地区')
  assert.equal(open({ 'browse:FEmusic_charts': { contents: carousel('榜', [tile('榜', 'VLPL1', 'PLAYLIST', runs('排行榜'))]), frameworkUpdates: { musicFormBooleanChoice: { selected: true, opaqueToken: 'US' } } } }).data('music.browse', { node: 'charts', limit: 50 }).filters[0].value, 'US')
})

test('链接', () => {
  const plugin = open({}), parse = url => { const got = plugin.data('music.parseLink', { url }); return got && got.ref.type + ':' + got.ref.id }
  for (const [url, want] of Object.entries({
    'https://music.youtube.com/watch?v=SJKoWAd5ySo&si=x': 'track:SJKoWAd5ySo', 'https://youtu.be/SJKoWAd5ySo?t=3': 'track:SJKoWAd5ySo', 'https://www.youtube.com/shorts/SJKoWAd5ySo': 'track:SJKoWAd5ySo',
    'https://music.youtube.com/playlist?list=PLabcdefghij': 'playlist:PLabcdefghij', 'https://music.youtube.com/watch?v=SJKoWAd5ySo&list=RDAMVMSJKoWAd5ySo': 'radio:RDAMVMSJKoWAd5ySo',
    'https://www.youtube.com/watch?v=SJKoWAd5ySo&list=PLabcdefghij': 'track:SJKoWAd5ySo', 'https://music.youtube.com/browse/MPREb_abc': 'album:MPREb_abc', 'https://music.youtube.com/channel/UCabc': 'artist:UCabc',
    'https://evil.com/watch?v=SJKoWAd5ySo': null, 'https://www.youtube.com.evil.com/watch?v=SJKoWAd5ySo': null, 'https://www.youtube.com/feed/trending': null, '': null,
  })) assert.equal(parse(url), want, url)
  assert.equal(plugin.requests.length, 0)
})

test('搜歌按搜索词的文字选语言，别的页面一直是中文', () => {
  const plugin = open({ search: { contents: {} } })
  const language = (type, query) => { plugin.data('music.search', { type, query, limit: 5 }); return plugin.requests.at(-1).json.context.client.hl }
  assert.deepEqual([language('track', '帰ろう 藤井 風'), language('track', '밤편지'), language('track', '夜曲 周杰倫'), language('track', 'Some Nights fun.'), language('artist', 'あいみょん')], ['ja', 'ko', 'zh-CN', 'en', 'zh-CN'])
})

test('问得太频繁时只歇那一个接口，不再去问，也不停掉整份配置', () => {
  let busy = true
  const plugin = load('ytmusic', { reply: () => busy ? { status: 403, body: '' } : { body: { contents: {} } } })
  const ask = () => failure(() => plugin.data('music.search', { type: 'track', query: 'x', limit: 5 }))
  const first = ask()
  assert.deepEqual([first.code, first.notAsked, first.retryAfterMs > 90000], ['rate_limited', true, true])
  busy = false
  assert.equal(ask().code, 'rate_limited')
  assert.equal(plugin.requests.length, 1)
  plugin.store.delete('rest:search')
  assert.deepEqual(plugin.data('music.search', { type: 'track', query: 'x', limit: 5 }), { items: [] })
})

test('搜歌拖到超时也是被拦了；别的接口超时照常报', () => {
  const slow = () => { const until = Date.now() + 5100; while (Date.now() < until); return Object.assign(new Error('连接超时'), { code: 'unavailable', reason: 'timeout' }) }
  assert.equal(failure(() => load('ytmusic', { reply: slow }).data('music.search', { type: 'track', query: 'x', limit: 5 })).code, 'rate_limited')
  const quick = () => Object.assign(new Error('连接超时'), { code: 'unavailable', reason: 'timeout' })
  assert.equal(failure(() => load('ytmusic', { reply: quick }).data('music.search', { type: 'track', query: 'x', limit: 5 })).code, 'unavailable')
})

test('歌单后面几页没给出来时是暂时取不到，不能当成到底了', () => {
  const plugin = load('ytmusic', { reply: () => ({ body: { responseContext: {} } }) })
  assert.equal(failure(() => plugin.data('music.children', { ref: { type: 'playlist', id: 'PLx' }, relation: 'tracks', cursor: 'tok' })).code, 'unavailable')
})
