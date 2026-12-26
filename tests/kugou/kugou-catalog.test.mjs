import assert from 'node:assert/strict'
import test from 'node:test'
import { addresses, allowed, failure, manifestOf } from './host.mjs'
import { DFID, load, openSealed, samples } from './kugou-host.mjs'

const SEARCH = '/v2/search/song', REGISTER = '/risk/v3/r_register_dev'
const track = (id = '32100650') => ({ type: 'track', id })

test('搜歌：换成统一的样子，翻页', () => {
  const plugin = load({ routes: { [SEARCH]: samples.song } })
  const page = plugin.music('search', { query: '晴天', type: 'track', limit: 5 })
  const [first] = page.items
  assert.deepEqual(first.ref, track())
  assert.equal(first.title, '晴天')
  assert.deepEqual(first.artists, [{ name: '周杰伦' }].map(one => ({ ...one, ...first.artists[0] })))
  assert.equal(first.access, 'vip')
  assert.equal(first.durationMs, 269000)
  assert.deepEqual(first.tiers, ['standard', 'high', 'lossless', 'hires'])
  assert.equal(page.next, '2:5')
  assert.equal(page.total, 400)
  assert.ok(first.hint.length < 1000)
  assert.equal(load({ routes: { [SEARCH]: request => { assert.equal(request.query.page, '2'); return samples.song } } }).music('search', { query: 'x', type: 'track', cursor: '2:5', limit: 9 }).next, '3:5')
})

test('同一首歌，从哪里来都是同一个编号和文件', () => {
  const plugin = load()
  const read = (name, pick) => JSON.parse(plugin.evaluate(`JSON.stringify(track(${JSON.stringify(pick(samples[name]))}))`))
  const all = [read('song', x => x.data.lists[0]), read('s_lyric', x => x.data.lists[0]), read('artsongs', x => x.data[0])]
  for (const item of all) {
    assert.deepEqual(item.ref, track())
    assert.equal(JSON.parse(item.hint).h[0], 'b3a52a7a958bf0aed0ebfba2e9a818b7')
    assert.equal(JSON.parse(item.hint).h[2], '0a69169202de95aaf24a9944ccf0730d')
    assert.equal(item.durationMs, 269000)
  }
  for (const [name, pick] of [['audio', x => x.data[0]], ['albumsongs', x => x.data.songs[0]], ['ranksongs', x => x.data.songlist[0]], ['listsongs', x => x.data.songs[0]], ['newsongs', x => x.data[0]], ['fmsongs', x => x.data[0].songs[0]], ['daily', x => x.data.song_list[0]], ['related', x => x.data[0]]]) {
    const item = read(name, pick)
    assert.ok(item.title && item.artists.length && item.cover && item.durationMs > 60000 && item.durationMs < 600000, name + ' ' + JSON.stringify(item))
    assert.match(JSON.parse(item.hint).h[0], /^[0-9a-f]{32}$/, name)
    assert.ok(!item.title.includes(' - '), name)
  }
  assert.equal(read('ranksongs', x => x.data.songlist[0]).access, 'vip')
  assert.equal(read('listsongs', x => x.data.songs[0]).access, 'vip')
  assert.equal(read('newsongs', x => x.data[0]).access, 'free')
  assert.equal(read('audio', x => x.data[0]).access, undefined, '不知道就不写')
})

test('歌名后面的说明：去掉自带的括号，歌名里有的不重复', () => {
  const shown = (name, Suffix) => {
    const answer = structuredClone(samples.song)
    Object.assign(answer.data.lists[0], { SongName: name, OriSongName: name, FileName: '甲 - ' + name, Suffix })
    const [item] = load({ routes: { [SEARCH]: answer } }).music('search', { query: 'x', type: 'track', limit: 5 }).items
    return [item.title, item.version]
  }
  assert.deepEqual(shown('小熊', '(依然依然)'), ['小熊', '依然依然'])
  assert.deepEqual(shown('起风了 (DJ旋律)', '(DJ旋律)'), ['起风了 (DJ旋律)', undefined])
  assert.deepEqual(shown('倒带', 'Live'), ['倒带', 'Live'])
  assert.deepEqual(shown('倒带', ''), ['倒带', undefined])
})

test('按歌词找歌：写命中的那一句，不信它的权限', () => {
  const answer = structuredClone(samples.s_lyric)
  answer.data.lists[0].Lyric = '第一句在这里  第二句有 甲乙丙 三个字  第三句'
  const [first] = load({ routes: { '/v1/search/lyric': answer } }).music('search', { query: '甲乙丙', type: 'lyric', limit: 5 }).items
  assert.equal(first.matched, '第二句有 甲乙丙 三个字')
  assert.equal(first.access, undefined)
})

test('搜不到是空的；网关说要验证时先登记设备，再不行才算被限制', () => {
  assert.deepEqual(load({ routes: { [SEARCH]: samples.nothing } }).music('search', { query: 'zz', type: 'track', limit: 5 }), { items: [], total: 0 })
  let asked = 0
  const plugin = load({ registered: false, routes: { [SEARCH]: request => { asked++; return request.query.dfid === '-' ? { status: 0, error_code: 20028 } : samples.song }, [REGISTER]: request => openSealed(request).reply({ status: 1, error_code: 0, data: { dfid: DFID } }) } })
  assert.equal(plugin.music('search', { query: '晴天', type: 'track', limit: 5 }).items.length, 3)
  assert.equal(asked, 2)
  const store = new Map(), limited = load({ store, routes: { [SEARCH]: { status: 0, error_code: 20028 } } })
  const error = failure(() => limited.music('search', { query: '晴天', type: 'track', limit: 5 }))
  assert.equal(error.code, 'rate_limited')
  assert.equal(error.notAsked, true)
  assert.ok(error.retryAfterMs > 60000)
  const again = load({ store, routes: {} })
  assert.equal(failure(() => again.music('search', { query: '晴天', type: 'track', limit: 5 })).code, 'rate_limited')
  assert.equal(again.requests.length, 0, '冷却时不去问')
  assert.ok(load({ store, routes: { '/kmr/v2/audio': samples.audio } }).music('getTracks', { items: [{ id: '32155307' }] }).items.length, '别的照常')
})

test('登记过的设备被要求验证时，停下来等，不换设备重试', () => {
  const store = new Map([['device', JSON.stringify({ mid: '123', dfid: DFID, at: Date.now() - 30 * 86400000 })]])
  const plugin = load({ store, routes: { [SEARCH]: { status: 0, error_code: 20028 } } })
  assert.equal(failure(() => plugin.music('search', { query: '晴天', type: 'track', limit: 5 })).code, 'rate_limited')
  assert.deepEqual(plugin.requests.map(request => request.path), [SEARCH])
  assert.equal(JSON.parse(store.get('device')).mid, '123')
})

test('重新登记设备：管理员打开设置才换，只换一次，关掉再打开才会再换', () => {
  const store = new Map([['device', JSON.stringify({ mid: '123', dfid: DFID })], ['cool:search', JSON.stringify({ until: Date.now() + 600000, level: 3 })]])
  let given = 0
  const routes = { [SEARCH]: samples.song, '/kmr/v2/audio': samples.audio, '/v2/get_res_privilege/lite': samples.priv, '/v5/url': samples.playtry, [REGISTER]: request => openSealed(request).reply({ status: 1, error_code: 0, data: { dfid: DFID.slice(0, -1) + ++given } }) }
  const play = config => { const plugin = load({ store, routes, config }); plugin.music('resolve', { ref: track('32155307'), tier: 'high' }); return plugin.requests.filter(request => request.path === REGISTER).length }
  const device = () => JSON.parse(store.get('device')).mid
  assert.equal(play({}), 0)
  assert.equal(device(), '123')
  assert.equal(play({ renew_device: true }), 1)
  assert.notEqual(device(), '123')
  assert.ok(!store.has('cool:search'), '以前的限制不算了')
  const kept = device()
  assert.equal(play({ renew_device: true }), 0)
  assert.equal(play({}), 0)
  assert.equal(device(), kept)
  assert.equal(play({ renew_device: true }), 1)
  assert.notEqual(device(), kept)
})

test('登记设备：没给编号就再来，存起来反复用', () => {
  const store = new Map(), mids = []
  const routes = {
    '/kmr/v2/audio': samples.audio, '/v2/get_res_privilege/lite': samples.priv, '/v5/url': samples.playtry,
    [REGISTER]: request => {
      const { who, body, reply } = openSealed(request)
      assert.deepEqual({ uid: who.uid, token: who.token }, { uid: 0, token: '' })
      assert.equal(body.imei, body.uuid)
      mids.push(request.query.mid)
      return reply({ status: 1, error_code: 0, data: mids.length < 3 ? [] : { dfid: DFID } })
    },
  }
  load({ registered: false, store, routes }).music('resolve', { ref: track('32155307'), tier: 'high' })
  assert.equal(new Set(mids).size, 3)
  assert.deepEqual([JSON.parse(store.get('device')).mid, JSON.parse(store.get('device')).dfid], [mids[2], DFID])
  const second = load({ registered: false, store, routes })
  second.music('resolve', { ref: track('32155307'), tier: 'high' })
  assert.ok(!second.requests.some(request => request.path === REGISTER))
  const never = load({ registered: false, routes: { ...routes, [REGISTER]: request => openSealed(request).reply({ status: 1, data: [] }) } })
  const error = failure(() => never.music('resolve', { ref: track('32155307'), tier: 'high' }))
  assert.deepEqual([error.code, error.notAsked], ['rate_limited', true], '不能算成网站坏了，否则整份配置会暂停')
})

test('各种详情和子项', () => {
  const routes = {
    '/kmr/v2/audio': samples.audio, '/v2/get_res_privilege/lite': samples.priv, '/kmr/v2/albums': samples.album, '/v1/album_audio/lite': samples.albumsongs, '/api/v5/singer/info': samples.authorinfo,
    '/kmr/v1/audio_group/author': samples.artsongs, '/kmr/v1/author/albums': samples.artalbums, '/pubsongs/v2/get_other_list_file_nofilt': samples.listsongs, '/ocean/v6/rank/info': samples.rankinfo,
    '/ocean/v6/rank/vol': samples.rankvol, '/openapi/kmr/v2/rank/audio': samples.ranksongs, '/v3/album_audio/related': samples.related, '/v1/rcmd_list': samples.fmrec, '/v1/app_song_list_offset': samples.fmsongs,
  }
  const plugin = load({ routes }), get = (type, id) => plugin.music('get', { ref: { type, id } })
  const song = get('track', '32155307')
  assert.equal(song.access, 'vip')
  assert.equal(song.language, 'yue')
  assert.deepEqual(song.artists.slice(1), [{ name: '黄家驹', role: 'composer' }, { name: '黄家驹', role: 'lyricist' }])
  assert.deepEqual([get('album', '979856').trackCount, get('album', '979856').kind], [10, 'album'])
  assert.deepEqual([get('artist', '3520').title, get('artist', '3520').albumCount], ['周杰伦', 49])
  assert.equal(get('playlist', 'collection_3_1000000001_287_0').tags[0], '流行')
  assert.equal(get('chart', '8888').preview.length, 3)
  assert.equal(get('radio', String(samples.fmrec.data[0].fmid)).ref.type, 'radio')
  const kids = (type, id, relation, more) => plugin.music('children', { ref: { type, id }, relation, limit: 20, ...more })
  const songs = kids('album', '979856', 'tracks')
  assert.deepEqual([songs.items[0].trackNo, songs.items[0].discNo, songs.total], [1, 1, 10])
  const works = kids('artist', '3520', 'tracks')
  assert.deepEqual(works.items[0].artists, [{ id: '3520', name: '周杰伦' }], '补上歌手编号')
  assert.equal(works.filters[0].value, 'hot')
  assert.equal(kids('playlist', 'collection_3_1000000001_287_0', 'tracks').next, '20')
  const chart = kids('chart', '6666', 'tracks')
  assert.deepEqual(chart.items.map(item => item.rank), [1, 2])
  assert.equal(chart.filters[0].options[0].value, '0')
  const old = kids('chart', '6666', 'tracks', { filters: { period: '235772' } })
  assert.equal(old.filters[0].value, '235772')
  assert.ok(kids('track', '32155307', 'versions').items.every(item => item.ref.id !== '32155307'))
  assert.equal(kids('radio', '11', 'tracks').next, '3')
  assert.equal(failure(() => kids('track', '1', 'similar')).code, 'unsupported')
})

test('没有的内容是 not_found，分不清的是 unavailable', () => {
  const missing = { '/kmr/v2/audio': { status: 1, error_code: 0, data: [{}] }, '/kmr/v2/albums': { status: 1, error_code: 0, data: [{}] }, '/pubsongs/v2/get_other_list_file_nofilt': samples.listgone, '/ocean/v6/rank/info': { status: 1, errcode: 0, data: { timestamp: 1 } } }
  for (const [type, id] of [['track', '1'], ['album', '1'], ['playlist', 'collection_3_1_9_0'], ['chart', '1']]) assert.equal(failure(() => load({ routes: missing }).music('get', { ref: { type, id } })).code, 'not_found', type)
  const wrong = { status: 0, errcode: 0, error: '参数不合法' }
  const one = load({ routes: { '/api/v5/singer/info': request => request.query.singerid === '3520' ? samples.authorinfo : wrong } })
  assert.equal(failure(() => one.music('get', { ref: { type: 'artist', id: '9' } })).code, 'not_found')
  assert.equal(failure(() => load({ routes: { '/api/v5/singer/info': wrong } }).music('get', { ref: { type: 'artist', id: '9' } })).code, 'unavailable')
  assert.equal(failure(() => load({ routes: { [SEARCH]: { status: 502, body: '<html>' } } }).music('search', { query: 'a', type: 'track' })).code, 'unavailable')
})

test('浏览入口；首页少一栏时说明，不长存', () => {
  const routes = {
    '/v2/special_recommend': samples.square, '/pubsongs/v1/get_tags_by_type': samples.tags, '/musicadservice/container/v1/newsong_publish': samples.newsongs, '/api/v3/album/list': samples.newalb,
    '/api/v5/singer/list': samples.singerlist, '/ocean/v6/rank/list': samples.ranks, '/v1/rcmd_list': samples.fmrec,
  }
  const plugin = load({ routes })
  for (const { node, auth } of manifestOf('kugou').provides[0].options.browse) {
    if (auth) { assert.equal(failure(() => plugin.music('browse', { node })).code, 'auth_required', node); continue }
    const page = plugin.music('browse', { node, limit: 30 })
    assert.ok((page.items || page.sections.flatMap(section => section.items)).length, node)
    for (const address of addresses(page)) assert.ok(allowed(address.replace('{size}', '480'), manifestOf('kugou')), address)
  }
  const { '/api/v3/album/list': _, ...fewer } = routes
  const partial = load({ routes: { ...fewer, '/api/v3/album/list': new Error('断了') } }).raw('music', 'browse', { node: 'home' })
  assert.equal(partial.data.sections.length, 2)
  assert.equal(partial.degraded, true)
  assert.equal(partial.cache.store, 'none')
})

test('综合搜索、补全、热搜', () => {
  const routes = { [SEARCH]: samples.song, '/v1/search/album': samples.s_album, '/v1/search/author': samples.s_author, '/v1/search/special': samples.s_special, '/v2/getSearchTip': samples.tip, '/api/v3/search/hot_tab': samples.hot }
  const found = load({ routes }).music('searchAll', { query: '周杰伦', limit: 5 })
  assert.equal(found.best.ref.type, 'artist')
  assert.match(found.playlists[0].cover.template, /\{size\}/)
  assert.equal(load({ routes }).music('suggest', { query: '周' }).items[0], '周杰伦')
  assert.ok(load({ routes }).music('hot').items[0].text)
  const broken = load({ routes: { ...routes, [SEARCH]: new Error('断了') } }).raw('music', 'searchAll', { query: '周杰伦', limit: 5 })
  assert.ok(broken.degraded && broken.data.albums.length)
})

test('粘贴链接', () => {
  const page = '<script>var data = {"mixsongid":"32113016"}</script>'
  const routes = {
    '/v2/get_res_privilege/lite': samples.priv, '/v1/songlist/batch_decode': samples.decode, '/yy/special/single/6409645.html': { status: 200, body: 'x "collection_3_1000000001_287_0" y' },
    '/short1': { status: 302, headers: { Location: 'https://m.kugou.com/share/?chain=abc' } }, '/share/': { status: 200, body: page }, '/out': { status: 302, headers: { Location: 'https://evil.example/collection_3_1_1_0' } }, '/loop': { status: 302, headers: { Location: '/loop' } },
  }
  const link = url => load({ routes }).music('parseLink', { url })
  const list = { ref: { type: 'playlist', id: 'collection_3_1000000001_287_0' } }
  assert.deepEqual(link('分享歌单 https://m.kugou.com/songlist/x?global_collection_id=collection_3_1000000001_287_0&a=1 来自酷狗'), list)
  assert.deepEqual(link('https://www.kugou.com/yy/special/single/6409645.html'), list)
  assert.deepEqual(link('https://m.kugou.com/plist/list/6409645'), list)
  assert.deepEqual(link('https://www.kugou.com/songlist/gcid_3zjy761gz1maz03e/').ref.id, 'collection_3_1000000002_2005_0')
  assert.deepEqual(link('https://www.kugou.com/mixsong/j4ak806.html'), { ref: { type: 'track', id: '32113016' } })
  assert.deepEqual(link('https://www.kugou.com/album/info/l0286f/'), { ref: { type: 'album', id: '979856' } })
  assert.deepEqual(link('https://www.kugou.com/singer/3520.html'), { ref: { type: 'artist', id: '3520' } })
  assert.deepEqual(link('https://www.kugou.com/yy/rank/home/1-8888.html'), { ref: { type: 'chart', id: '8888' } })
  assert.deepEqual(link('https://www.kugou.com/song/#hash=C41E80A18D1448FA47086372999C7F43&album_id=973001'), { ref: { type: 'track', id: '32155307' } })
  assert.deepEqual(link('https://t1.kugou.com/short1'), { ref: { type: 'track', id: '32113016' } })
  for (const url of ['https://t1.kugou.com/out', 'https://t1.kugou.com/loop', 'https://kugou.com.evil.example/album/1.html', '没有链接']) assert.equal(link(url), null, url)
})

// 「没有」的样子照 2026-12-24 的真实回答；残缺的是编的。
test('回答残缺是暂时取不到，明确没有的才是没有了', () => {
  const ok = data => ({ status: 1, error_code: 0, data }), code = (method, ref, routes, more) => failure(() => load({ routes }).music(method, { ref, limit: 30, ...more })).code
  const song = { type: 'track', id: '9' }, album = { type: 'album', id: '9' }, chart = { type: 'chart', id: '9' }, list = { type: 'playlist', id: 'collection_3_1_9_0' }, inside = { relation: 'tracks' }
  const gone = [
    ['get', song, { '/kmr/v2/audio': ok([{ __status: 1 }]) }], ['get', album, { '/kmr/v2/albums': ok([{}]) }],
    ['get', list, { '/pubsongs/v2/get_other_list_file_nofilt': ok({}) }], ['get', chart, { '/ocean/v6/rank/info': ok({ timestamp: 1798174658 }) }],
  ]
  for (const [method, ref, routes] of gone) assert.equal(code(method, ref, routes), 'not_found', ref.type)
  const broken = [
    ['children', list, { '/pubsongs/v2/get_other_list_file_nofilt': ok({ list_info: { name: 'x' }, count: 80, songs: [] }) }, inside],
    ['get', song, { '/kmr/v2/audio': { status: 1 } }], ['get', song, { '/kmr/v2/audio': ok([]) }], ['get', album, { '/kmr/v2/albums': { status: 1 } }], ['get', album, { '/kmr/v2/albums': ok([]) }],
    ['get', list, { '/pubsongs/v2/get_other_list_file_nofilt': { status: 1 } }], ['get', list, { '/pubsongs/v2/get_other_list_file_nofilt': ok({ songs: [] }) }], ['get', chart, { '/ocean/v6/rank/info': { status: 1 } }],
    ['children', list, { '/pubsongs/v2/get_other_list_file_nofilt': ok({ list_info: { name: 'x' }, songs: [] }) }, inside], ['children', list, { '/pubsongs/v2/get_other_list_file_nofilt': ok({ list_info: { name: 'x' }, count: 80 }) }, inside],
    ['children', album, { '/v1/album_audio/lite': { status: 1 } }, inside], ['children', chart, { '/openapi/kmr/v2/rank/audio': { status: 1 } }, inside],
  ]
  for (const [method, ref, routes, more] of broken) assert.equal(code(method, ref, routes, more), 'unavailable', method + ' ' + JSON.stringify(routes))
  assert.equal(failure(() => load({ routes: { '/kmr/v2/audio': ok([{ __status: 1 }]) } }).music('getTracks', { items: [{ id: '1' }, { id: '2' }] })).code, 'unavailable', '少回了一行')
})
