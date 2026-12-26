import assert from 'node:assert/strict'
import test from 'node:test'
import { failure, load, upstream } from './host.mjs'

const song = { type: 'track', id: '003aAYrm3GE0Ac' }

test('搜歌：字段齐全，标题里没有标签', () => {
  const plugin = load()
  const page = plugin.music('search', { query: '稻香', type: 'track', limit: 3 })
  assert.equal(page.items.length, 3)
  assert.equal(page.next, '2:3')
  const [first] = page.items
  assert.deepEqual(first.ref, song)
  assert.equal(first.title, '稻香')
  assert.deepEqual(first.artists, [{ id: '0025NhlN2yWrP4', name: '周杰伦' }])
  assert.equal(first.durationMs, 223000)
  assert.equal(first.access, 'free')
  assert.deepEqual(first.tiers, ['low', 'standard', 'high', 'lossless'])
  assert.equal(first.cover.template, 'https://y.gtimg.cn/music/photo_new/T002R{size}x{size}M000002Neh8l0uciQZ.jpg')
  assert.ok(Buffer.byteLength(first.hint) <= 1024)
  assert.equal(JSON.parse(first.hint).t, undefined, '搜索结果里的 type 不是歌曲类型')
  assert.doesNotMatch(JSON.stringify(page), /<em>|http:\/\//)
  plugin.music('search', { query: '稻香', type: 'track', cursor: page.next, limit: 50 })
  assert.equal(plugin.asked()[1].req.param.page_num, 2)
  assert.equal(plugin.asked()[1].req.param.num_per_page, 3, '翻页时每页条数不变')
})

test('其他类型的搜索', () => {
  const plugin = load()
  const find = type => plugin.music('search', { query: '周杰伦', type, limit: 3 }).items
  assert.deepEqual(new Set(find('artist').map(item => item.ref.type)), new Set(['artist']))
  assert.deepEqual(find('album')[0].ref.type, 'album')
  assert.ok(find('album')[0].releaseDate)
  assert.match(find('playlist')[0].ref.id, /^\d+$/)
  assert.ok(find('playlist')[0].cover.url.startsWith('https://'))
  const lyric = plugin.music('search', { query: '找的那一句', type: 'lyric', limit: 3 }).items
  assert.equal(lyric[0].matched, '要找的那一句')
  assert.throws(() => find('radio'), { code: 'unsupported' })
})

test('搜不到返回空列表，只存 2 分钟', () => {
  const plugin = load({ gateway: { DoSearchForQQMusicMobile: upstream['DoSearchForQQMusicMobile:0:empty'] } })
  const result = plugin.raw('music', 'search', { query: '没有的歌', type: 'track', limit: 5 })
  assert.deepEqual(result.data, { items: [], total: 0 })
  assert.equal(result.cache.maxAgeSec, 120)
})

test('综合搜索合成一个请求，一种出错不影响别的', () => {
  const plugin = load()
  const all = plugin.music('searchAll', { query: '周杰伦', limit: 3 })
  assert.equal(plugin.requests.length, 1)
  assert.deepEqual(Object.keys(all).sort(), ['albums', 'artists', 'best', 'playlists', 'tracks'])
  assert.equal(all.best.title, '周杰伦')
  const partial = load({ gateway: { DoSearchForQQMusicMobile: param => param.search_type === 2 ? { code: 500 } : upstream['DoSearchForQQMusicMobile:' + param.search_type] } })
  assert.equal(partial.music('searchAll', { query: '周杰伦', limit: 3 }).albums, undefined)
})

test('匹配：一次请求，结果和参数一一对应', () => {
  const plugin = load({ gateway: { DoSearchForQQMusicMobile: param => param.query === '稻香 周杰伦' ? upstream['DoSearchForQQMusicMobile:0'] : upstream['DoSearchForQQMusicMobile:0:empty'] } })
  const { results } = plugin.music('match', { items: [{ title: '没有', artists: [] }, { title: '稻香', artists: ['周杰伦'] }, { title: '', artists: [] }] })
  assert.deepEqual(results.map(result => result.items.length), [0, 3, 0])
  assert.equal(plugin.requests.length, 1)
})

test('海外匿名时付费标记被抹掉，不能标成免费', () => {
  const plugin = load()
  const access = (pay, sw) => plugin.evaluate(`accessOf(${JSON.stringify({ pay, action: sw === undefined ? undefined : { switch: sw } })})`)
  const free = { pay_play: 0, pay_month: 0 }
  assert.deepEqual([access(free, 0x1), access(free, 0x301), access(free, 0x101b703), access(free)], [undefined, undefined, 'free', 'free'])
  assert.deepEqual([access({ pay_play: 1, pay_month: 1 }, 0x1019701), access({ pay_play: 1, pay_month: 0 }, 0x171f70f)], ['vip', 'paid'])
})

test('标题里的版本单独放', () => {
  const plugin = load()
  const split = (title, name) => plugin.evaluate(`JSON.stringify(splitTitle(${JSON.stringify(title)}, ${JSON.stringify(name)}))`)
  assert.equal(split('稻香 (吉他版)', '稻香'), '{"title":"稻香","version":"吉他版"}')
  assert.equal(split('Shape Of You (Remix)', ''), '{"title":"Shape Of You","version":"Remix"}')
  assert.equal(split('你好 (Hello)', '你好 (Hello)'), '{"title":"你好 (Hello)"}')
  assert.equal(split('Love', 'Love'), '{"title":"Love"}')
})

test('详情：五种都能读', () => {
  const plugin = load()
  const get = (type, id) => plugin.music('get', { ref: { type, id } })
  assert.equal(get('track', song.id).title, '稻香')
  const album = get('album', '002Neh8l0uciQZ')
  assert.deepEqual([album.title, album.kind, album.language, album.trackCount], ['魔杰座', 'album', 'zh', 11])
  const artist = get('artist', '0025NhlN2yWrP4')
  assert.equal(artist.trackCount, 1012)
  assert.deepEqual(artist.aliases, ['Jay Chou'])
  assert.equal(get('playlist', '7526057833').trackCount, 479)
  assert.equal(plugin.asked().at(-1).req.param.song_num, 1, '写 0 首会返回全部歌曲')
  const chart = get('chart', '26')
  assert.equal(chart.title, '热歌榜')
  assert.equal(chart.preview.length, 3)
  const [radio] = plugin.music('browse', { node: 'radios', limit: 50 }).sections[0].items
  assert.deepEqual(get('radio', radio.ref.id), radio)
})

test('明确没有时才说 not_found', () => {
  const get = (gateway, type, id = 'x') => failure(() => load({ gateway }).music('get', { ref: { type, id } })).code
  assert.equal(get({ get_song_detail_yqq: upstream['get_song_detail_yqq:missing'] }, 'track'), 'not_found')
  assert.equal(get({ GetSingerDetail: upstream['GetSingerDetail:missing'] }, 'artist'), 'not_found')
  assert.equal(get({ CgiGetDiss: upstream['CgiGetDiss:missing'] }, 'playlist', '1'), 'not_found')
  assert.equal(get({ GetDetail: { code: 10000, data: null } }, 'chart', '999'), 'not_found')
  assert.equal(get({ get_song_detail_yqq: { code: 500 } }, 'track'), 'unavailable')
  // 专辑不存在和登录失效是同一个代码，靠一张一定有的专辑分辨。
  const missing = upstream['GetAlbumSongList:missing']
  const known = param => param.albumMid === '002Neh8l0uciQZ' ? upstream.GetAlbumSongList : missing
  assert.equal(get({ GetAlbumDetail: upstream['GetAlbumDetail:missing'], GetAlbumSongList: known }, 'album'), 'not_found')
  assert.equal(get({ GetAlbumDetail: upstream['GetAlbumDetail:missing'], GetAlbumSongList: missing }, 'album'), 'unavailable')
})

test('批量查歌，查不到的单独列出', () => {
  const { items, missing } = load().music('getTracks', { items: [{ id: song.id }, { id: '000000000000aa' }] })
  assert.deepEqual(items.map(item => item.ref.id), [song.id])
  assert.deepEqual(missing, ['000000000000aa'])
})

test('子项：翻页按要了多少算', () => {
  const plugin = load()
  const read = (type, id, relation, more) => plugin.music('children', { ref: { type, id }, relation, limit: 3, ...more })
  const list = read('playlist', '7526057833', 'tracks')
  assert.equal(list.next, '3')
  assert.equal(list.total, 479)
  assert.equal(read('playlist', '7526057833', 'tracks', { cursor: '477' }).next, undefined)
  assert.equal(read('artist', 'x', 'albums').items[0].kind, 'album')
  assert.equal(read('artist', 'x', 'similar').items[0].ref.type, 'artist')
  assert.equal(read('artist', 'x', 'tracks').filters[0].options.length, 5)
  assert.ok(read('track', song.id, 'versions').items.some(item => item.version))
  assert.ok(read('track', song.id, 'similar', { hint: '{"i":449205}' }).items.length)
  assert.equal(plugin.asked().at(-1).req.param.vecSong[0], 449205)
  assert.match(read('track', song.id, 'playlists', { hint: '{"i":449205}', cursor: '5,6' }).next, /^5,6,\d+/)
  assert.equal(read('radio', '199', 'tracks').next, '1')
  assert.throws(() => read('album', 'x', 'nothing'), { code: 'unsupported' })
})

test('榜单：名次、升降和往期', () => {
  const plugin = load()
  const daily = plugin.music('children', { ref: { type: 'chart', id: '26' }, relation: 'tracks', limit: 3 })
  assert.deepEqual(daily.items.map(item => item.rank), [1, 2, 3])
  assert.equal(daily.items[0].rankChange, 0)
  assert.equal(daily.filters[0].options.length, 30)
  const weekly = load({ gateway: { GetDetail: upstream['GetDetail:week'] } }).raw('music', 'children', { ref: { type: 'chart', id: '3' }, relation: 'tracks', limit: 3, filters: { period: '2026_40' } })
  assert.equal(weekly.data.filters[0].value, '2026_40')
  assert.match(weekly.data.filters[0].options.at(-1).value, /^\d{4}_\d{2}$/)
  assert.equal(weekly.cache.maxAgeSec, 86400)
  assert.deepEqual(plugin.evaluate("JSON.stringify([1, 2, 3, 4, 6].map(rankType => rankChange({ rankType, rankValue: '5' })))"), '[5,-5,0,null,null]')
  assert.throws(() => plugin.music('children', { ref: { type: 'chart', id: '26' }, relation: 'tracks', limit: 3, filters: { period: '../x' } }), { code: 'unsupported' })
})

test('浏览入口', () => {
  const plugin = load()
  const browse = (node, more) => plugin.music('browse', { node, limit: 3, ...more })
  const home = browse('home')
  assert.deepEqual(home.sections.map(section => section.title), ['推荐歌单', '新歌', '新碟'])
  assert.equal(plugin.requests.length, 1, '首页只发一个请求')
  assert.ok(browse('charts').sections.length >= 3)
  assert.ok(!JSON.stringify(browse('charts')).includes('"201"'), 'MV 榜里没有歌')
  const square = browse('playlists')
  assert.equal(square.filters[0].options[0].label, '推荐')
  assert.equal(browse('playlists', { cursor: square.next }).filters, undefined, '翻页时不再取分类')
  assert.equal(browse('playlists', { filters: { category: '3152' } }).next, '1')
  assert.deepEqual(browse('artists').filters.map(filter => filter.key), ['area', 'sex', 'genre', 'index'])
  assert.equal(browse('albums').items[0].ref.type, 'album')
  browse('albums', { cursor: '60' })
  assert.equal(plugin.asked().at(-1).req.param.start, 60, '写成 sin 会一直返回第一页')
  assert.equal(browse('tracks').filters[0].value, '5')
  assert.ok(!browse('radios').sections.some(section => section.items.some(item => item.ref.id === '99')), '猜你喜欢不在电台里')
  assert.throws(() => browse('constructor'), { code: 'unsupported' })
})

test('首页少一栏照常显示，全坏了才出错', () => {
  const some = load({ gateway: { get_new_album_info: { code: 500 } } }).music('browse', { node: 'home', limit: 10 })
  assert.equal(some.sections.length, 2)
  const bad = { code: 500 }
  assert.equal(failure(() => load({ gateway: { GetRecommendFeed: bad, get_new_song_info: bad, get_new_album_info: bad } }).music('browse', { node: 'home', limit: 10 })).code, 'unavailable')
})

test('链接', () => {
  const plugin = load({
    gateway: { GetAlbumDetail: param => param.albumId === 36062 ? upstream.GetAlbumDetail : { code: 104400, data: {} } },
    reply: request => request.url.includes('/base/fcgi-bin/u?__=old') ? { status: 404 } : request.url.includes('/base/fcgi-bin/u?__=good') ? { status: 302, headers: { Location: 'https://i.y.qq.com/n2/m/share/details/taoge.html?id=123' } }
      : { status: 302, headers: { Location: 'http://192.168.1.1/n/ryqq/playlist/1' } },
  })
  const parse = url => plugin.music('parseLink', { url })
  const cases = {
    'https://y.qq.com/n/ryqq/playlist/7526057833': ['playlist', '7526057833'], 'https://y.qq.com/n/ryqq_v2/playlist/1?a=1#b': ['playlist', '1'],
    'https://i.y.qq.com/n2/m/share/details/taoge.html?id=22': ['playlist', '22'], 'https://y.qq.com/n3/other/pages/details/playlist.html?id=23': ['playlist', '23'],
    'https://i2.y.qq.com/a/playlist/24': ['playlist', '24'], '分享歌单《x》 https://y.qq.com/playlist.html?id=25 (@QQ音乐)': ['playlist', '25'],
    'https://y.qq.com/n/ryqq/songDetail/003aAYrm3GE0Ac': ['track', '003aAYrm3GE0Ac'], 'https://i2.y.qq.com/a/song/449205': ['track', '003aAYrm3GE0Ac'],
    'https://i.y.qq.com/v8/playsong.html?songmid=003aAYrm3GE0Ac&type=0': ['track', '003aAYrm3GE0Ac'], 'https://y.qq.com/n/ryqq/albumDetail/002Neh8l0uciQZ': ['album', '002Neh8l0uciQZ'],
    'https://i2.y.qq.com/a/album/36062': ['album', '002Neh8l0uciQZ'], 'https://y.qq.com/n/ryqq/singer/0025NhlN2yWrP4': ['artist', '0025NhlN2yWrP4'],
    'https://i.y.qq.com/v8/playsong.html?ADTAG=x&songid=449205&songtype=0&source=wkframe#wechat_redirect': ['track', '003aAYrm3GE0Ac'],
    'https://y.qq.com/n/ryqq/toplist/26': ['chart', '26'], 'https://c6.y.qq.com/base/fcgi-bin/u?__=good': ['playlist', '123'],
  }
  for (const [url, [type, id]] of Object.entries(cases)) assert.deepEqual(parse(url), { ref: { type, id } }, url)
  const before = plugin.requests.length
  for (const url of ['https://y.qq.com.evil.com/n/ryqq/playlist/1', 'https://evil.com/?u=https://y.qq.com/n/ryqq/playlist/1', 'https://y.qq.com@example.com/n/ryqq/playlist/1', 'https://evil.com\\@y.qq.com/playlist/1', 'https://y.qq.com/', '随便写的', '']) assert.equal(parse(url), null, url)
  assert.equal(plugin.requests.length, before, '不是 QQ 音乐的网址不会去访问')
  assert.equal(parse('https://c6.y.qq.com/base/fcgi-bin/u?__=bad'), null, '短链接跳到内网时不跟')
  assert.equal(parse('https://c.y.qq.com/base/fcgi-bin/u?__=old'), null, '短链接过期')
})

test('热搜：不带广告词，歌名不会被挤掉', () => {
  const vec_hotkey = [
    { query: '第一首', description: '正在热搜' }, { query: '第二首', description: '新专辑' }, { query: '第三首', description: '点击体验：看一段很长的广告' },
  ]
  const plugin = load({ gateway: { GetHotkeyForQQMusicMobile: { code: 0, data: { vec_hotkey } } } })
  assert.deepEqual(plugin.music('hot').items, [{ text: '第一首' }, { text: '第二首', note: '新专辑' }, { text: '第三首' }])
})

// 「没有」的样子照 2026-12-24 的真实回答；残缺的是编的。
test('回答残缺是暂时取不到：不标下架，不当成歌单到底了', () => {
  const ok = data => ({ code: 0, data }), at = (type, relation) => ({ ref: { type, id: type === 'playlist' || type === 'chart' ? '7' : 'abc' }, relation, limit: 60 })
  const code = (method, args, gateway) => failure(() => load({ gateway }).music(method, args)).code
  assert.equal(code('get', at('track'), { get_song_detail_yqq: { code: 404, data: {} } }), 'not_found')
  assert.equal(code('get', at('playlist'), { CgiGetDiss: ok({ code: -100006 }) }), 'not_found')
  assert.equal(code('get', at('artist'), { GetSingerDetail: ok({ singer_list: [] }), GetSingerSongList: ok({}), GetAlbumList: ok({}) }), 'not_found')
  for (const [type, gateway] of [['track', { get_song_detail_yqq: ok({}) }], ['playlist', { CgiGetDiss: ok({}) }], ['artist', { GetSingerDetail: ok({}), GetSingerSongList: ok({}), GetAlbumList: ok({}) }],
    ['album', { GetAlbumDetail: ok({}), GetAlbumSongList: ok({}) }], ['chart', { GetDetail: ok({}) }]]) assert.equal(code('get', at(type), gateway), 'unavailable', type)
  const songs = Array.from({ length: 60 }, (_, i) => ({ id: i + 1, mid: 'm' + i, name: '歌' + i }))
  for (const data of [{ songlist: songs }, { total_song_num: 100 }, { total_song_num: 100, songlist: [] }, { total_song_num: 100, songlist: null }, { total_song_num: null, songlist: songs }]) assert.equal(code('children', at('playlist', 'tracks'), { CgiGetDiss: ok(data) }), 'unavailable', Object.keys(data).join())
  assert.deepEqual(load({ gateway: { CgiGetDiss: ok({ total_song_num: 0, songlist: null }) } }).music('children', at('playlist', 'tracks')).items, [], '写明是 0 的才是空的')
  assert.equal(load({ gateway: { CgiGetDiss: ok({ total_song_num: 100, songlist: songs }) } }).music('children', at('playlist', 'tracks')).next, '60')
  assert.equal(code('children', at('album', 'tracks'), { GetAlbumSongList: ok({}) }), 'unavailable')
  assert.equal(code('children', at('artist', 'tracks'), { GetSingerSongList: ok({}) }), 'unavailable')
  assert.equal(failure(() => load({ gateway: { CgiGetTrackInfo: ok({}) } }).music('getTracks', { items: [{ id: 'abc' }] })).code, 'unavailable')
})
