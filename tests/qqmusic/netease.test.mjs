import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { test } from 'node:test'
import { failure, load } from './host.mjs'
import { fakeUpstream } from './netease-upstream.mjs'

// 用另一种写法拆开请求：解密、核对摘要。
function opened(body) {
  const cipher = crypto.createDecipheriv('aes-128-ecb', 'e82ckenh8dichen8', null), sealed = Buffer.from(new URLSearchParams(body).get('params'), 'hex')
  const [path, json, digest] = Buffer.concat([cipher.update(sealed), cipher.final()]).toString().split('-36cd479b6b5-')
  assert.equal(digest, crypto.createHash('md5').update(`nobody${path}use${json}md5forencrypt`).digest('hex'))
  const { header, e_r: encrypted, ...param } = JSON.parse(json)
  assert.equal(encrypted, false)
  return { path: path.replace(/^\/api/, ''), param, device: JSON.parse(header) }
}

function open({ login = false, credential, override, instanceId } = {}) {
  const fake = fakeUpstream(), calls = []
  const plugin = load({
    name: 'netease', credential: credential || (login ? fake.credential : null), instanceId,
    reply: request => {
      if (request.url === 'https://163cn.tv/good') return { status: 302, headers: { Location: 'https://y.music.163.com/m/song?id=7&userid=1' } }
      if (request.url === 'https://163cn.tv/bad') return { status: 302, headers: { Location: 'http://10.0.0.1/song?id=7' } }
      const { path, param, device } = opened(request.body)
      assert.equal(new URL(request.url).pathname, '/eapi' + path)
      const cookies = Object.fromEntries(request.headers.Cookie.split('; ').map(pair => pair.split('=').map(decodeURIComponent)))
      calls.push({ path, param, device, cookies, request })
      const got = override && override(path, param) || fake.answer(path, param, cookies)
      if (!got) throw new Error('假上游没有 ' + path)
      if (got instanceof Error) throw got
      return { body: typeof got.body === 'string' ? got.body : JSON.stringify(got.body), cookies: got.cookies, headersAll: got.setCookie && { 'Set-Cookie': got.setCookie } }
    },
  })
  return Object.assign(plugin, { calls, state: fake.state, paths: () => calls.map(call => call.path) })
}
const ref = (type, id) => ({ type, id: String(id) })
const ids = data => data.items.map(item => item.ref.id)

test('请求：不带伪造的 IP，设备编号固定而且每份配置不同，匿名时没有登录信息', () => {
  const a = open(), b = open({ instanceId: 'i-2' })
  a.music('search', { query: '歌', type: 'track' }); a.music('get', { ref: ref('album', 21) }); b.music('search', { query: '歌', type: 'track' })
  for (const { request, cookies } of a.calls) {
    assert.deepEqual(Object.keys(request.headers).sort(), ['Content-Type', 'Cookie', 'User-Agent'])
    assert.equal(cookies.MUSIC_U, undefined)
  }
  assert.equal(a.calls[0].device.deviceId, a.calls[1].device.deviceId)
  assert.notEqual(a.calls[0].device.deviceId, b.calls[0].device.deviceId)
})

test('搜索：分页、音质、歌词命中的那一句', () => {
  const plugin = open(), found = plugin.music('search', { query: '歌', type: 'track', limit: 2 })
  assert.deepEqual([ids(found), found.next, found.total], [['1', '2'], '2', 3])
  assert.deepEqual([found.items[0].tiers, found.items[0].access, found.items[0].cover.url, found.items[0].releaseDate], [['standard', 'high', 'lossless'], 'free', 'https://p1.music.126.net/a.jpg?param=600y600', '2023-11-15'])
  assert.deepEqual(found.items[0].artists, [{ id: '11', name: '甲' }, { name: '乙' }])
  assert.equal(plugin.music('search', { query: '命中', type: 'lyric' }).items[0].matched, '命中的一句')
  assert.equal(plugin.music('search', { query: '专辑', type: 'album' }).items[0].kind, 'ep')
  assert.deepEqual(plugin.music('search', { query: '无', type: 'playlist' }).items, [])
})

test('歌单：按编号分页，次序不变，私密的才用账号读', () => {
  const plugin = open(), first = plugin.music('children', { ref: ref('playlist', 7), relation: 'tracks', limit: 50 })
  assert.deepEqual([first.items.length, first.items[0].ref.id, first.next, first.total], [50, '1000', '50', 250])
  assert.equal(plugin.music('children', { ref: ref('playlist', 7), relation: 'tracks', limit: 50, cursor: '200' }).next, undefined)
  assert.equal(failure(() => plugin.music('get', { ref: ref('playlist', 103) })).code, 'forbidden')
  assert.equal(failure(() => plugin.music('get', { ref: ref('playlist', 404) })).code, 'not_found')
  const mine = open({ login: true })
  mine.music('get', { ref: ref('playlist', 7) })
  assert.equal(mine.calls[0].cookies.MUSIC_U, undefined, '公开的不带账号')
  assert.equal(mine.raw('music', 'get', { ref: ref('playlist', 103) }).cache.scope, 'account')
  assert.equal(failure(() => mine.music('get', { ref: ref('chart', 103) })).code, 'forbidden', '把私密歌单写成榜单，也不用账号去读')
})

test('查歌：查不到的列出来', () => {
  const got = open().music('getTracks', { items: [{ id: '2' }, { id: '404' }, { id: '1' }] })
  assert.deepEqual([ids(got), got.missing], [['2', '1'], ['404']])
  assert.deepEqual(open().music('getTracks', { items: [{ id: '404' }] }), { items: [], missing: ['404'] })
})

test('播放：按档位给，给低了不重复，换过文件指纹跟着变', () => {
  const plugin = open(), play = (id, tier, more) => plugin.music('resolve', { ref: ref('track', id), tier, ...more })
  const lossless = play(72, 'lossless')
  assert.deepEqual(lossless.variants.map(one => [one.tier, one.label, one.media.container]), [['lossless', 'FLAC', 'flac'], ['high', 'MP3 320k', 'mp3']])
  assert.ok(lossless.variants.every(one => one.url.startsWith('https://') && one.expiresAt > Date.now() && one.delivery.direct === false))
  assert.equal(play(1, 'lossless').variants.length, 1, '没有无损时两次拿到同一个')
  assert.deepEqual(play(1, 'high', { exclude: [play(1, 'high').variants[0].key, play(1, 'high').variants[1].key] }), { variants: [], denied: { reason: 'other' } })
  const hint = plugin.music('get', { ref: ref('track', 1) }).hint
  assert.deepEqual(play(1, 'high', { hint }).available.map(one => one.tier), ['lossless', 'high', 'standard'])
})

test('播放：放不了时说清原因，不存', () => {
  const plugin = open(), denied = id => plugin.music('resolve', { ref: ref('track', id), tier: 'high' }).denied
  assert.equal(denied(60).reason, 'region')
  assert.match(denied(60).message, /「代理」里填一个中国大陆的代理/)
  assert.deepEqual([61, 62, 63, 404].map(id => denied(id).reason), ['vip', 'purchase', 'other', 'removed'])
  const locked = plugin.music('resolve', { ref: ref('track', 71), tier: 'high' })
  assert.deepEqual([locked.variants, locked.denied.reason], [[], 'other'])
  assert.match(locked.denied.message, /加密/)
  assert.deepEqual(plugin.raw('music', 'resolve', { ref: ref('track', 60), tier: 'high' }).cache, { store: 'none' })
})

test('播放：只有试听时标出哪一段，不当成整首', () => {
  const got = open().music('resolve', { ref: ref('track', 70), tier: 'high', hint: '{"f":1,"q":[0,0,1,1]}' })
  assert.deepEqual(got.variants[0].preview, { startMs: 60000, durationMs: 30000 })
  assert.deepEqual([got.denied.reason, got.variants[0].media.durationMs, got.variants[0].cache], ['vip', undefined, undefined])
})

test('歌词：逐字、去掉制作人员、空翻译不算、纯音乐', () => {
  const plugin = open(), of = id => plugin.music('lyrics', { ref: ref('track', id) })
  const word = of(8).documents[0]
  assert.deepEqual([word.timing, word.lines.length, word.lines[0]], ['word', 1, { startMs: 1000, endMs: 1900, text: '第一句(笑)', words: [{ startMs: 1000, durationMs: 300, text: '第' }, { startMs: 1300, durationMs: 300, text: '一' }, { startMs: 1600, durationMs: 300, text: '句(笑)' }] }])
  assert.deepEqual(of(1).documents, [{ role: 'original', timing: 'line', lrc: '[00:01.00]第一句\n[00:02.00]第二句' }, { role: 'romanization', timing: 'line', lrc: '[00:01.00]di yi ju' }])
  assert.deepEqual(of(5), { documents: [], instrumental: true })
  assert.equal(of(6).documents[0].timing, 'none')
  assert.deepEqual(of(7), { documents: [] })
})

test('链接：各种写法，短链接只跟到网易云自己的网址', () => {
  const plugin = open(), of = url => plugin.music('parseLink', { url })?.ref
  assert.deepEqual(of('https://music.163.com/#/playlist?id=7&userid=1'), ref('playlist', 7))
  assert.deepEqual(of('分享《歌》 https://163cn.tv/good (@网易云音乐)'), ref('track', 7))
  assert.deepEqual(of('https://music.163.com/#/discover/toplist?id=19723756'), ref('chart', 19723756))
  for (const url of ['https://163cn.tv/bad', 'https://music.163.com.evil.com/song?id=7', 'https://y.qq.com/n/ryqq/playlist/7', '没有链接']) assert.equal(of(url), undefined, url)
})

test('扫码登录：等待、确认、完成，有效期看上游给的', () => {
  const plugin = open(), begin = plugin.account('start', { method: 'qr' })
  assert.deepEqual([begin.step, begin.qr.text], ['qrcode', 'https://music.163.com/login?codekey=fake-key'])
  const next = () => plugin.account('poll', { state: begin.state })
  assert.equal(next().message, '请用网易云音乐扫码')
  assert.equal(next().message, '已扫码，请在手机上确认')
  const done = next()
  assert.deepEqual([done.step, done.credential.uid, done.credential.csrf, done.profile.name, done.profile.plan, done.profile.access], ['done', '9001', 'fakecsrf', '示例用户', '黑胶 VIP', ['free', 'vip']])
  assert.ok(Math.abs(done.credential.expiresAt - Date.now() - 1296000000) < 5000)
  assert.equal(plugin.account('poll', { state: '{"way":"qr","key":"old"}' }).step, 'failed')
})

test('粘贴登录：整段 Cookie 或只有 MUSIC_U，失效的不收', () => {
  const plugin = open(), token = plugin.state.token, paste = cookie => plugin.account('poll', { state: '{"way":"paste"}', input: { cookie } })
  assert.equal(plugin.account('start', { method: 'paste' }).form[0].type, 'secret')
  for (const cookie of [`_ntes_nuid=abc; MUSIC_U=${token}; __csrf=fakecsrf`, `MUSIC_U=${token}`, token]) assert.equal(paste(cookie).step, 'done', cookie.slice(0, 20))
  for (const cookie of ['', '__csrf=abc', 'MUSIC_U=' + 'x'.repeat(90)]) assert.equal(paste(cookie).step, 'failed', cookie.slice(0, 20))
})

test('续期：换成新的，失效时要求重新登录，不带出登录信息', () => {
  const plugin = open({ login: true }), fresh = plugin.account('refresh').credential
  assert.deepEqual([fresh.token.startsWith('NEW_'), fresh.csrf, fresh.uid, fresh.expiresAt], [true, 'newcsrf', '9001', Date.parse('2030-01-01T00:00:00Z')])
  const old = open({ credential: { token: 'old', uid: '9001' } })
  assert.equal(failure(() => old.account('refresh')).code, 'auth_required')
  assert.deepEqual(old.account('status'), { state: 'expired' })
  const kept = open({ login: true, override: path => path === '/login/token/refresh' && { body: { code: 200 } } }).account('refresh').credential
  assert.equal(kept.uid, '9001')
  assert.ok(kept.refreshAfter > Date.now())
  const down = failure(() => open({ login: true, override: () => ({ body: '<html>502</html>' }) }).account('refresh'))
  assert.equal(down.code, 'unavailable', '连不上不能当成失效')
})

test('我的内容：没有登录时提示登录，登录后每日推荐、私人漫游、我喜欢、歌单', () => {
  const guest = open()
  for (const node of ['my.daily', 'my.radio', 'my.liked', 'my.playlists', 'my.albums', 'my.artists']) assert.equal(failure(() => guest.music('browse', { node })).code, 'auth_required', node)
  const plugin = open({ login: true }), of = node => plugin.music('browse', { node })
  assert.deepEqual(ids(of('my.daily')), ['31', '32'])
  assert.deepEqual(ids(of('my.radio')), ['41', '42', '43'], '几次拿到一样的不重复')
  assert.deepEqual(ids(of('my.liked')), ['1', '2', '3'])
  assert.deepEqual(of('my.playlists').items.map(item => [item.title, item.editable]), [['自己的歌单', true], ['收藏的歌单', undefined]])
  assert.deepEqual([ids(of('my.albums')), ids(of('my.artists'))], [['21'], ['11']])
  assert.equal(plugin.raw('music', 'browse', { node: 'my.daily' }).cache.scope, 'account')
  assert.deepEqual(ids(plugin.music('children', { ref: ref('artist', 11), relation: 'similar' })), ['12'])
  assert.equal(failure(() => open({ credential: { token: 'old', uid: '9001' } }).music('browse', { node: 'my.daily' })).code, 'auth_expired')
})

test('收藏：逐个改，被拒绝的说明原因，类型不能混', () => {
  const plugin = open({ login: true }), items = (type, ...list) => list.map(id => ({ ref: ref(type, id) }))
  assert.deepEqual(plugin.music('isFavorite', { items: items('track', 1, 9) }), { ids: ['1'] })
  assert.deepEqual(plugin.music('favorite', { on: true, items: items('track', 9, 66) }), { done: ['9'], failed: [{ id: '66', message: '喜欢失败' }] })
  assert.deepEqual(plugin.music('isFavorite', { items: items('track', 9) }), { ids: ['9'] })
  plugin.music('favorite', { on: false, items: items('track', 9) })
  assert.deepEqual(plugin.music('favorite', { on: true, items: items('track', 66) }).done, [], '全部失败时也有 done')
  assert.deepEqual(plugin.music('isFavorite', { items: items('track', 9) }), { ids: [] })
  for (const type of ['album', 'artist', 'playlist']) for (const on of [true, false]) assert.deepEqual(plugin.music('favorite', { on, items: items(type, 5) }).done, ['5'])
  assert.deepEqual(plugin.state.writes.slice(-6).map(([path]) => path), ['/album/sub', '/album/unsub', '/artist/sub', '/artist/unsub', '/playlist/subscribe', '/playlist/unsubscribe'])
  assert.deepEqual(plugin.music('isFavorite', { items: items('playlist', 101, 102) }), { ids: ['102'] }, '自己建的不算收藏')
  assert.equal(failure(() => plugin.music('favorite', { on: true, items: [...items('track', 1), ...items('album', 1)] })).code, 'unsupported')
  assert.equal(failure(() => open().music('favorite', { on: true, items: items('track', 1) })).code, 'auth_required')
})

test('收藏：操作太频繁只算没成功，不让整份配置停下来', () => {
  const plugin = open({ login: true, override: path => path === '/song/like' && { body: { code: 405 } } })
  const items = [9, 10, 11].map(id => ({ ref: ref('track', id) })), got = plugin.music('favorite', { on: true, items })
  assert.deepEqual([got.done, got.failed.map(one => [one.id, one.later]), got.failed[0].message], [[], [['9', true], ['10', true], ['11', true]], '网易云音乐说操作太频繁，请过几分钟再试'])
  assert.ok(got.retryAfterMs > 0)
  assert.equal(plugin.music('favorite', { on: true, items }).failed.length, 3)
  assert.equal(plugin.paths().filter(path => path === '/song/like').length, 1, '被限制以后不再发')
  const refused = failure(() => plugin.music('playlistCreate', { title: 'x' }))
  assert.deepEqual([refused.code, refused.notAsked], ['rate_limited', true])
  assert.equal(plugin.music('search', { query: '歌', type: 'track' }).items.length, 2, '听歌照常')
})

test('歌单：只能改自己建的，我喜欢不能删，重复加歌算成功', () => {
  const plugin = open({ login: true }), track = id => ({ ref: ref('track', id) }), writes = () => plugin.state.writes.length
  assert.deepEqual(plugin.music('playlistCreate', { title: '新歌单' }).ref, ref('playlist', 110))
  assert.deepEqual(plugin.music('playlistAdd', { ref: ref('playlist', 101), items: [track(1)] }), { done: ['1'] })
  assert.deepEqual(plugin.music('playlistRemove', { ref: ref('playlist', 101), items: [track(1), track(2)] }), { done: ['1', '2'] })
  const before = writes()
  assert.equal(failure(() => plugin.music('playlistAdd', { ref: ref('playlist', 102), items: [track(1)] })).code, 'forbidden')
  assert.equal(failure(() => plugin.music('playlistDelete', { ref: ref('playlist', 100) })).code, 'forbidden')
  assert.equal(failure(() => plugin.music('playlistDelete', { ref: ref('playlist', 102) })).code, 'forbidden')
  assert.equal(writes(), before, '不该发出写请求')
  plugin.music('playlistDelete', { ref: ref('playlist', 101) })
  assert.equal(writes(), before + 1)
})

test('出错：限流、风控、连不上分得清，都不算没有找到', () => {
  const of = code => failure(() => open({ override: () => ({ body: { code } }) }).music('search', { query: '歌', type: 'track' })).code
  assert.deepEqual([405, -460, -462, 500].map(of), ['rate_limited', 'rate_limited', 'rate_limited', 'unavailable'])
})

test('测试连接：说清有多少首因为地区放不了', () => {
  const guest = open().raw('', 'test'), user = open({ login: true }).raw('', 'test')
  assert.match(guest.data.message, /前 50 首里有 25 首不让这个地区播放.*代理/)
  assert.match(user.data.message, /已登录：示例用户/)
  const empty = open({ override: path => path === '/v6/playlist/detail' && { body: { code: 200, playlist: { id: 1, name: '热歌榜', trackIds: [] } } } })
  assert.equal(failure(() => empty.raw('', 'test')).code, 'unavailable')
})

const only = (at, body, options) => open({ ...options, override: path => path === at && { body } })
const code = run => failure(run).code

test('回答残缺是暂时取不到：不标下架，不跳过歌单里的歌', () => {
  const broken = { code: 200 }, detail = '/v3/song/detail', list = '/v6/playlist/detail'
  const kids = (plugin, type, id, relation = 'tracks') => plugin.music('children', { ref: ref(type, id), relation, limit: 60 })
  assert.equal(code(() => open().music('get', { ref: ref('track', 404) })), 'not_found')
  for (const body of [broken, { code: 200, songs: [], privileges: [] }, { code: 200, songs: [] }]) {
    assert.equal(code(() => only(detail, body).music('get', { ref: ref('track', 1) })), 'unavailable')
    assert.equal(code(() => kids(only(detail, body), 'playlist', 7)), 'unavailable')
    assert.equal(code(() => only(detail, body).music('getTracks', { items: [{ id: '1' }] })), 'unavailable')
  }
  const partly = open({ override: (path, param) => path === detail && { body: { code: 200, songs: [], privileges: JSON.parse(param.c).slice(1).map(({ id }) => ({ id, st: -200 })) } } })
  assert.equal(code(() => kids(partly, 'playlist', 7)), 'unavailable', '少了一首也不行')
  for (const playlist of [{ id: 7, name: 'x' }, { id: 7, name: 'x', trackCount: 9, trackIds: [] }]) assert.equal(code(() => kids(only(list, { code: 200, playlist }), 'playlist', 7)), 'unavailable')
  assert.deepEqual(kids(only(list, { code: 200, playlist: { id: 7, name: 'x', trackCount: 0, trackIds: [] } }), 'playlist', 7).items, [])
  assert.equal(code(() => only('/v1/album/21', broken).music('get', { ref: ref('album', 21) })), 'unavailable')
  assert.equal(code(() => kids(only('/v1/album/21', broken), 'album', 21)), 'unavailable')
})

test('搜索、匹配和提示分清没有结果和回答残缺', () => {
  const find = result => only('/cloudsearch/pc', { code: 200, result })
  const search = result => find(result).music('search', { query: '歌', type: 'track' })
  const match = result => find(result).music('match', { items: [{ title: '歌' }] })
  for (const result of [undefined, {}, { songCount: 1 }, { songs: {} }, { songs: null }]) {
    assert.equal(code(() => search(result)), 'unavailable')
    assert.equal(code(() => match(result)), 'unavailable')
  }
  assert.deepEqual(search({ songs: [] }).items, [])
  assert.deepEqual(match({ songCount: 0 }).results, [{ items: [] }])
  const suggest = result => only('/search/suggest/web', { code: 200, result }).music('suggest', { query: '歌' })
  assert.equal(code(() => suggest(undefined)), 'unavailable')
  assert.equal(code(() => suggest({ order: ['songs'] })), 'unavailable')
  assert.deepEqual(suggest({ artists: [{ name: '甲' }] }).items, ['甲'])
  assert.equal(code(() => only('/search/hot', { code: 200, result: {} }).music('hot', {})), 'unavailable')
})

test('浏览、相似内容和播放缺少列表时不能当成空', () => {
  const broken = () => ({ body: { code: 200 } })
  const plugin = open({ login: true, override: broken })
  for (const node of ['charts', 'playlists', 'artists', 'albums', 'tracks', 'my.daily', 'my.radio']) {
    assert.equal(code(() => plugin.music('browse', { node })), 'unavailable', node)
  }
  for (const [type, relation] of [['track', 'similar'], ['artist', 'similar'], ['track', 'playlists']]) {
    assert.equal(code(() => plugin.music('children', { ref: ref(type, 1), relation })), 'unavailable', relation)
  }
  assert.equal(code(() => plugin.music('resolve', { ref: ref('track', 1), tier: 'standard' })), 'unavailable')
  const square = open({ override: () => ({ body: { code: 200, playlists: [] } }) })
  assert.equal(code(() => square.music('browse', { node: 'playlists' })), 'unavailable', '缺分类')
  assert.deepEqual(square.music('browse', { node: 'playlists', cursor: '10' }).items, [])
  const home = open({ override: path => path === '/album/new' ? { body: { code: 200, albums: [{ id: 1, name: '新碟' }] } } : broken() })
  assert.equal(home.music('browse', { node: 'home' }).sections.length, 1, '保留能取到的栏目')
  assert.match(failure(() => plugin.music('browse', { node: 'home' })).message, /回答缺了一部分/)
})

test('歌单缺部分编号、总数或下一页说明没读完时不能报成功', () => {
  const write = only('/song/like', {}, { login: true })
  assert.equal(code(() => write.music('favorite', { items: [{ ref: ref('track', 2) }], on: true })), 'unavailable')
  assert.equal(write.calls.length, 1)
  const playlist = { id: 3, name: '歌单', trackCount: 2, trackIds: [{ id: 1 }] }
  assert.equal(code(() => only('/v6/playlist/detail', { code: 200, playlist }).music('children', { ref: ref('playlist', 3), relation: 'tracks' })), 'unavailable')
  for (const answer of [{ artists: [], more: true }, { artists: null }]) {
    assert.equal(code(() => only('/v1/artist/list', { code: 200, ...answer }).music('browse', { node: 'artists' })), 'unavailable')
  }
})

test('MV 详情 404 不能标下架，解析播放仍提示地区受限', () => {
  const plugin = only('/v1/mv/detail', { code: 404 }), q = { ref: ref('mv', 2) }
  assert.equal(code(() => plugin.music('get', q)), 'region_blocked')
  assert.equal(plugin.music('resolveMv', q).denied.reason, 'region')
})

test('查收藏：没翻完、没查到的不能说成没有收藏', () => {
  const ask = (override, type, id) => open({ login: true, override }).music('isFavorite', { items: [{ ref: ref(type, id) }] })
  const pages = (at, field, last) => (path, p) => path === at && { body: { code: 200, [field === 'data' ? 'hasMore' : 'more']: !p.offset, [field]: p.offset ? last : Array.from({ length: 1000 }, (_, i) => ({ id: i + 1, creator: { userId: 5 } })) } }
  assert.deepEqual(ask(pages('/album/sublist', 'data', [{ id: 1001 }]), 'album', 1001), { ids: ['1001'] }, '排在第 1001 位')
  assert.deepEqual(ask(pages('/user/playlist', 'playlist', [{ id: 1001, creator: { userId: 5 } }]), 'playlist', 1001), { ids: ['1001'] })
  assert.deepEqual(ask(pages('/artist/sublist', 'data', []), 'artist', 1001), { ids: [] }, '翻完了才算没有')
  assert.equal(code(() => ask((path, p) => path === '/album/sublist' && { body: { code: 200, hasMore: true, data: p.offset ? [] : [{ id: 1 }] } }, 'album', 9)), 'unavailable')
  for (const [at, type] of [['/song/like/get', 'track'], ['/album/sublist', 'album'], ['/artist/sublist', 'artist'], ['/user/playlist', 'playlist']]) assert.equal(code(() => ask(path => path === at && { body: { code: 200 } }, type, 1)), 'unavailable', at)
})

test('续期：没给新的就保留原来的到期时间，早一点再来；给了新的不受上次影响', () => {
  const DAY = 86400000, base = { ...fakeUpstream().credential, expiresAt: Date.now() + DAY }
  const kept = only('/login/token/refresh', { code: 200 }, { credential: base }).account('refresh').credential
  assert.equal(kept.expiresAt, base.expiresAt)
  assert.ok(kept.refreshAfter > Date.now() && kept.refreshAfter < base.expiresAt)
  const next = open({ credential: kept, override: path => path === '/login/token/refresh' && { body: { code: 200 }, cookies: { MUSIC_U: kept.token }, setCookie: ['MUSIC_U=' + kept.token + '; Max-Age=86400; Path=/'] } }).account('refresh').credential
  assert.ok(Math.abs(next.expiresAt - Date.now() - DAY) < 5000)
  assert.equal(next.refreshAfter, undefined, '由 FYMS 按新的到期时间算')
})

test('一批写不完剩下的标 later；带登录信息的请求不跟随跳转', () => {
  let last = Date.now()
  const plugin = open({ login: true, override: path => { if (path !== '/song/like') return; while (Date.now() < last + 250); last = Date.now(); return { body: { code: 200 } } } })
  const got = plugin.music('favorite', { on: true, items: [1, 2, 3, 4].map(id => ({ ref: ref('track', id) })) }, { deadlineMs: Date.now() + 3200 })
  assert.ok(got.done.length >= 1 && got.done.length < 4 && got.failed.every(one => one.later))
  assert.ok(plugin.calls.every(({ request }) => request.options.redirect === 'manual'))
})
