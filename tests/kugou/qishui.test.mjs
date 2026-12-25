import assert from 'node:assert/strict'
import test from 'node:test'
import { addresses, allowed, failure, fixture, load as loadPlugin, manifestOf } from './host.mjs'

const samples = fixture('qishui'), manifest = manifestOf('qishui')
const SEARCH = '/api/luna/v1/platform/search/'
const load = (routes = {}, options) => loadPlugin('qishui', { ...options, reply: request => {
  const found = routes[request.path]
  const answer = typeof found === 'function' ? found(request, request.body && JSON.parse(request.body)) : found
  return answer === undefined ? null : answer instanceof Error || answer.status > 99 || answer.headers ? answer : { body: answer }
} })
const FREE = { type: 'track', id: '7623708409731287057' }, VIP = { type: 'track', id: '6705003948140398594' }
const TRACK = '/luna/h5/track_v2'
const change = (sample, edit) => { const copy = structuredClone(sample), model = JSON.parse(copy.track_player.video_model); edit(copy, model); copy.track_player.video_model = JSON.stringify(model); return copy }
const resolve = (sample, args) => load({ [TRACK]: sample }).music('resolve', { ref: FREE, tier: 'lossless', ...args })
const keys = result => result.variants.map(variant => variant.key)

test('免费歌：三档齐全，不超过想要的', () => {
  const result = resolve(samples.track)
  assert.deepEqual(keys(result), ['aac_256', 'aac_128', 'aac_64'])
  assert.deepEqual(result.available.map(item => item.tier), ['high', 'standard', 'low'])
  assert.equal(result.variants[0].expiresAt, samples.track.track_player.expire_at * 1000)
  assert.deepEqual([result.variants[0].media.container, result.variants[0].media.codec, result.denied], ['mp4', 'aac', undefined])
  assert.deepEqual(keys(resolve(samples.track, { tier: 'standard' })), ['aac_128', 'aac_64'])
  assert.deepEqual(keys(resolve(samples.track, { exclude: ['aac_256'] })), ['aac_128', 'aac_64'])
  assert.deepEqual(keys(resolve(samples.track, { tier: 'low', exclude: ['aac_64'] })), ['aac_128'])
  for (const address of addresses(result)) assert.ok(allowed(address, manifest), address)
})

test('会员歌：标明是试听，起止对，不存盘', () => {
  const result = resolve(samples.vip, { ref: VIP })
  assert.deepEqual(keys(result), ['preview'])
  const [preview] = result.variants
  assert.deepEqual(preview.preview, { startMs: samples.vip.track.preview.start, durationMs: 30001 })
  assert.deepEqual([preview.cache, result.denied.reason, result.available], [undefined, 'vip', []])
  assert.deepEqual(resolve(samples.vip, { exclude: ['preview'] }).variants, [])
})

test('加密的、不认识的格式不给', () => {
  const locked = change(samples.track, (copy, model) => { model.video_list.forEach((row, i) => { if (i) row.encrypt_info = { encrypt: true }; else row.encrypt = true }) })
  assert.deepEqual([resolve(locked).variants, resolve(locked).denied.reason], [[], 'other'])
  const lossless = change(samples.track, (copy, model) => { model.video_list.push({ main_url: 'https://v3-luna.douyinvod.com/x', video_meta: { quality: 'lossless', vtype: 'mp4', codec_type: 'ec-3' } }) })
  assert.ok(!keys(resolve(lossless)).some(key => /lossless|flac/.test(key)), '不是 FLAC 的无损不认识，不给')
  assert.deepEqual(resolve(change(samples.track, (copy, model) => { model.video_list = [] })).variants, [])
})

test('歌词：逐字、翻译、纯音乐、没有', () => {
  const words = (content, translations) => load({ [TRACK]: { ...samples.track, lyric: { type: 'krc', content, translations } } }).music('lyrics', { ref: FREE })
  const { documents } = words('[1000,900]<0,400,0>假<400,500,0>词\n[3000,500]<0,500,0>二', { cn: '[00:01.00]翻译一\n[00:03.00]' })
  assert.deepEqual(documents[0].lines[0].words, [{ startMs: 1000, durationMs: 400, text: '假' }, { startMs: 1400, durationMs: 500, text: '词' }])
  assert.deepEqual([documents[0].timing, documents[1]], ['word', { role: 'translation', lang: 'zh', timing: 'line', lrc: '[00:01.00]翻译一' }])
  assert.deepEqual(words('[0,900]<0,900,0>纯音乐，请欣赏'), { documents: [], instrumental: true })
  assert.deepEqual(words(''), { documents: [] })
})

test('搜索：两种写法收成一样，会员标对', () => {
  const plugin = load({ [SEARCH]: (request, body) => samples['s_' + body.search_type] })
  const page = plugin.music('search', { query: '海阔天空', type: 'track', limit: 20 })
  const [first, second] = page.items
  assert.deepEqual([first.ref, first.access, first.artists[0].name, second.access, page.next], [VIP, 'vip', 'Beyond', 'free', '20'])
  const detail = load({ [TRACK]: samples.vip }).music('get', { ref: VIP })
  assert.deepEqual([detail.title, detail.durationMs, detail.album.id, detail.access], [first.title, first.durationMs, first.album.id, first.access])
  const unsure = access => JSON.parse(plugin.evaluate(`JSON.stringify(track(${JSON.stringify(access)}))`)).access
  const { track: song } = samples.track, { track: member } = samples.vip
  assert.equal(unsure({ ...song, preview: undefined }), 'free')
  assert.equal(unsure({ ...song, preview: { start: 1 } }), undefined, '榜单里带试听又没标会员的，说不准')
  assert.equal(unsure(member), 'vip')
  assert.equal(load({ [TRACK]: samples.track }).music('get', { ref: FREE }).access, 'free')
  assert.equal(plugin.music('search', { query: '周深', type: 'artist' }).items[0].title, '周深')
  const [list] = plugin.music('search', { query: '周深', type: 'playlist' }).items
  assert.deepEqual([list.ref.id, list.trackCount], ['7590229753400410154', 218])
  assert.equal(failure(() => plugin.music('search', { query: 'a', type: 'album' })).code, 'unsupported')
})

test('没加引号的 19 位编号会变样，宁可不要', () => {
  const plugin = load()
  const song = JSON.stringify(samples.track.track)
  const read = body => JSON.parse(plugin.evaluate(`JSON.stringify(track(JSON.parse(${JSON.stringify(body)})))`))
  assert.equal(read(song).ref.id, FREE.id)
  assert.equal(read(song.replace(`"id":"${FREE.id}"`, `"id":${FREE.id}`)), null)
})

test('详情、子项、浏览', () => {
  const routes = {
    '/luna/albums/7623708409731270673': samples.album, '/luna/artists/6799901283898624002': samples.artist, '/luna/artists/6799901283898624002/tracks': samples.arttracks, '/luna/artists/6799901283898624002/albums': samples.artalbums,
    '/luna/playlist/detail': samples.pl, '/luna/feed/playlist-square': samples.square, '/luna/charts/7036274230471712007': samples.chart, '/luna/charts/7060812597884869927': samples.chart, '/luna/charts/7061475546400005410': new Error('断了'),
  }
  const plugin = load(routes), kids = (type, id, relation, more) => plugin.music('children', { ref: { type, id }, relation, limit: 20, ...more })
  assert.equal(plugin.music('get', { ref: { type: 'album', id: '7623708409731270673' } }).label, '太合麥田')
  assert.equal(plugin.music('get', { ref: { type: 'artist', id: '6799901283898624002' } }).albumCount, 125)
  assert.equal(plugin.music('get', { ref: { type: 'playlist', id: '7590229753400410154' } }).trackCount, 234)
  assert.equal(kids('album', '7623708409731270673', 'tracks').items[0].trackNo, 1)
  assert.equal(kids('artist', '6799901283898624002', 'albums').next, '52')
  assert.equal(kids('playlist', '7590229753400410154', 'tracks').next, '30')
  assert.deepEqual(kids('chart', '7036274230471712007', 'tracks').items.map(item => item.rank), [1, 2, 3])
  const home = plugin.raw('music', 'browse', { node: 'home' })
  assert.deepEqual(home.data.sections.map(section => section.title), ['推荐歌单', '排行榜', '热歌'])
  assert.deepEqual([home.data.sections[1].items.length, home.degraded, home.cache.store], [3, true, 'none'], '有一个榜读不到时还是三个，但不存')
  for (const address of addresses(home.data)) assert.ok(allowed(address.replaceAll('{size}', '480'), manifest), address)
})

test('歌手的歌一次多问几页；空回答再试一次', () => {
  let n = 0
  const page = cursor => ({ ...samples.arttracks, has_more: true, next_cursor: String(+cursor + 10) })
  const plugin = load({ '/luna/artists/6799901283898624002/tracks': request => ++n === 1 ? { status: 200, body: '' } : page(request.query.cursor) })
  const result = plugin.music('children', { ref: { type: 'artist', id: '6799901283898624002' }, relation: 'tracks', limit: 30 })
  assert.deepEqual([n, result.next, result.items.length], [4, '30', 9])
  assert.equal(failure(() => load({ '/luna/artists/6799901283898624002/tracks': { status: 200, body: '' } }).music('children', { ref: { type: 'artist', id: '6799901283898624002' }, relation: 'tracks', limit: 10 })).code, 'unavailable')
})

test('错误怎么对应', () => {
  const code = answer => failure(() => load({ [TRACK]: answer }).music('get', { ref: FREE })).code
  assert.equal(code(samples.gone), 'not_found')
  assert.equal(code({ status: 502, body: '<html>' }), 'unavailable')
  assert.equal(code({ status_code: 1000099 }), 'unavailable')
  const store = new Map(), blocked = failure(() => load({ [TRACK]: { status: 429, body: 'x' } }, { store }).music('get', { ref: FREE }))
  assert.deepEqual([blocked.code, blocked.notAsked], ['rate_limited', true])
  assert.equal(failure(() => load().music('get', { ref: { type: 'track', id: 'abc' } })).code, 'not_found')
})

test('链接：网页的、短链接、别的网站', () => {
  const routes = { '/s/iAbc/': { status: 302, headers: { Location: 'https://music.douyin.com/qishui/share/track?track_id=7623708409731287057&x=1' } }, '/s/out/': { status: 302, headers: { Location: 'https://evil.example/?track_id=7623708409731287057' } } }
  const link = url => load(routes).music('parseLink', { url })
  assert.deepEqual(link('https://www.qishui.com/share/playlist?playlist_id=7590229753400410154'), { ref: { type: 'playlist', id: '7590229753400410154' } })
  assert.deepEqual(link('《等晴天》@汽水音乐 https://qishui.douyin.com/s/iAbc/ 复制'), { ref: FREE })
  for (const url of ['https://qishui.douyin.com/s/out/', 'https://www.douyin.com/video/1', '']) assert.equal(link(url), null, url)
})

test('少了歌曲列表是暂时取不到，不能当成空歌单', () => {
  const without = (sample, field) => { const copy = structuredClone(sample); delete (field === 'track_ranks' ? copy.chart : copy)[field]; return copy }
  const kids = (routes, type) => failure(() => load(routes).music('children', { ref: { type, id: '7590229753400410154' }, relation: 'tracks', limit: 30 })).code
  assert.equal(kids({ '/luna/playlist/detail': without(samples.pl, 'media_resources') }, 'playlist'), 'unavailable')
  assert.equal(kids({ '/luna/charts/7590229753400410154': without(samples.chart, 'track_ranks') }, 'chart'), 'unavailable')
  assert.equal(kids({ '/luna/albums/7590229753400410154': { status_code: 0 } }, 'album'), 'unavailable')
})
