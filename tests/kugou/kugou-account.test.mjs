import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'
import { failure, md5 } from './host.mjs'
import { ACCOUNT, load, openRSA, openSealed, samples } from './kugou-host.mjs'

// 账号内容的回答没有真实样本，照开源项目写的字段编的。
const ME = +ACCOUNT.userid, LOGIN = { credential: ACCOUNT }
const mine = (listid, name, more) => ({ listid, name, count: 3, type: 0, source: 1, is_def: 0, list_create_userid: ME, list_create_listid: listid, list_create_gid: `collection_3_${ME}_${listid}_0`, list_ver: 7, create_time: listid, ...more })
const LISTS = { status: 1, error_code: 0, data: { info: [mine(1, '默认收藏', { is_def: 1 }), mine(2, '我喜欢', { is_def: 2 }), mine(5, '跑步', { create_time: Math.floor(Date.now() / 1000) - 60 }), { ...mine(6, '别人的歌单'), type: 1, list_create_userid: 77, list_create_listid: 3, list_create_gid: 'collection_3_77_3_0' }, { ...mine(8, '一张专辑'), type: 1, source: 2, list_create_userid: 88 }] } }
const song = (id, fileid) => ({ ...samples.listsongs.data.songs[0], mixsongid: id, add_mixsongid: id, fileid })
const BASE = { '/v7/get_all_list': LISTS, '/v4/get_list_all_file_v3': (request, body) => ({ status: 1, error_code: 0, data: { count: 3, info: body.page === 1 ? [song(11, 901), song(12, 902), song(13, 903)] : [] } }) }
const signed = (routes = {}, options) => load({ ...LOGIN, ...options, routes: { ...BASE, ...routes } })
const track = id => ({ ref: { type: 'track', id: String(id) }, hint: JSON.stringify({ fileid: 1 }) })
const sent = (plugin, path) => plugin.requests.filter(request => request.path === path).map(request => JSON.parse(request.body))

test('我喜欢、自己的歌单、收藏的歌单', () => {
  const plugin = signed()
  assert.deepEqual(plugin.music('browse', { node: 'my.liked', limit: 40 }).items.map(item => item.ref.id), ['11', '12', '13'])
  assert.equal(sent(plugin, '/v4/get_list_all_file_v3')[0].listid, 2)
  const { sections } = plugin.music('browse', { node: 'my.playlists' })
  assert.deepEqual(sections.map(section => section.items.map(item => [item.title, item.editable])), [[['默认收藏', true], ['跑步', true]], [['别人的歌单', undefined]]])
  assert.equal(plugin.raw('music', 'browse', { node: 'my.liked' }).cache.scope, 'account')
})

test('账号里的内容缺页，浏览和回查都不能说已读完', () => {
  const partial = { status: 1, data: { count: 2, info: [mine(2, '测试')] } }
  const plugin = signed({ '/v7/get_all_list': partial, '/v4/follow_list': partial })
  assert.equal(failure(() => plugin.music('browse', { node: 'my.playlists' })).code, 'unavailable')
  assert.equal(failure(() => plugin.music('isFavorite', { items: [{ ref: { type: 'artist', id: '1' } }] })).code, 'unavailable')
})

test('每日推荐、关注的歌手', () => {
  const follow = { status: 1, error_code: 0, data: { lists: [{ singerid: 3520, nickname: '周杰伦', pic: 'http://singerimg.kugou.com/uploadpic/softhead/{size}/a.jpg' }] } }
  const plugin = signed({ '/everyday_song_recommend': samples.daily, '/v4/follow_list': (request, body) => { assert.equal(openRSA(body.p, true).token, ACCOUNT.token); return follow } })
  assert.equal(plugin.music('browse', { node: 'my.daily' }).items.length, 3)
  assert.deepEqual(plugin.music('browse', { node: 'my.artists' }).items.map(item => item.title), ['周杰伦'])
  assert.deepEqual(plugin.music('isFavorite', { items: [{ ref: { type: 'artist', id: '3520' } }, { ref: { type: 'artist', id: '1' } }] }), { ids: ['3520'] })
})

test('查有没有收藏：读完存起来，歌单没变就不再读', () => {
  const store = new Map(), items = [track(11), track(99)]
  assert.deepEqual(signed({}, { store }).music('isFavorite', { items }), { ids: ['11'] })
  const again = signed({}, { store })
  assert.deepEqual(again.music('isFavorite', { items }), { ids: ['11'] })
  assert.equal(sent(again, '/v4/get_list_all_file_v3').length, 0)
  assert.deepEqual(signed().music('isFavorite', { items: [{ ref: { type: 'playlist', id: 'collection_3_77_3_0' } }] }), { ids: ['collection_3_77_3_0'] })
})

test('收藏和加歌：带歌名和文件编号，查不到的说明', () => {
  const plugin = signed({ '/kmr/v2/audio': { ...samples.audio, data: [samples.audio.data[0], {}] }, '/cloudlist.service/v6/add_song': { status: 1, error_code: 0 } })
  const result = plugin.music('favorite', { items: [track(32155307), track(404)], on: true })
  assert.deepEqual(result.done, ['32155307'])
  assert.equal(result.failed[0].id, '404')
  const [body] = sent(plugin, '/cloudlist.service/v6/add_song')
  assert.equal(body.listid, 2)
  assert.deepEqual([body.data.length, body.data[0].mixsongid, body.data[0].name, body.data[0].hash], [1, 32155307, 'BEYOND - 海阔天空', 'c41e80a18d1448fa47086372999c7f43'])
})

test('删歌：用这张歌单里现读的编号，不信 hint', () => {
  const routes = { '/v4/delete_songs': { status: 1, error_code: 0 } }
  const plugin = signed(routes)
  assert.deepEqual(plugin.music('playlistRemove', { ref: { type: 'playlist', id: `collection_3_${ME}_5_0` }, items: [track(12), track(99)] }), { done: ['12', '99'] }, '本来就没有的算做完')
  const [body] = sent(plugin, '/v4/delete_songs')
  assert.deepEqual([body.listid, body.data], [5, [{ fileid: 902 }]])
  const long = signed({ ...routes, '/v4/get_list_all_file_v3': () => ({ status: 1, data: { info: Array.from({ length: 100 }, (_, i) => song(1000 + i, i + 1)) } }) })
  const partial = long.music('favorite', { items: [track(1001), track(5)], on: false }, { deadlineMs: Date.now() + 2400 })
  assert.deepEqual([partial.done, partial.failed[0].id], [['1001'], '5'])
})

test('只能动自己建的歌单', () => {
  for (const [method, id] of [['playlistAdd', 'collection_3_77_3_0'], ['playlistRemove', 'collection_3_9_9_0'], ['playlistDelete', 'collection_3_77_3_0'], ['playlistDelete', `collection_3_${ME}_2_0`], ['playlistDelete', `collection_3_${ME}_1_0`]]) {
    const plugin = signed()
    assert.equal(failure(() => plugin.music(method, { ref: { type: 'playlist', id }, items: [track(11)] })).code, 'forbidden', method + id)
    assert.ok(plugin.requests.every(request => request.path === '/v7/get_all_list'), '没有发出修改')
  }
})

test('建歌单、删歌单、收藏歌单', () => {
  const made = signed({ '/cloudlist.service/v5/add_list': { status: 1, error_code: 0, data: { info: { listid: 9, global_collection_id: `collection_3_${ME}_9_0` } } } })
  assert.equal(made.music('playlistCreate', { title: '新的' }).ref.id, `collection_3_${ME}_9_0`)
  assert.deepEqual([sent(made, '/cloudlist.service/v5/add_list')[0].type, sent(made, '/cloudlist.service/v5/add_list')[0].name], [0, '新的'])
  const found = signed({ '/cloudlist.service/v5/add_list': { status: 1, error_code: 0, data: {} } })
  assert.equal(found.music('playlistCreate', { title: '跑步' }).ref.id, `collection_3_${ME}_5_0`)
  let dropped
  const remove = { '/v2/delete_list': request => { const { who, body, reply } = openSealed(request); dropped = { who, body }; return reply({ status: 1, error_code: 0 }) } }
  assert.equal(signed(remove).music('playlistDelete', { ref: { type: 'playlist', id: `collection_3_${ME}_5_0` } }), null)
  assert.deepEqual([dropped.who.uid, dropped.who.token, dropped.body.listid], [ACCOUNT.userid, ACCOUNT.token, 5])
  assert.deepEqual(signed(remove).music('favorite', { items: [{ ref: { type: 'playlist', id: 'collection_3_77_3_0' } }], on: false }), { done: ['collection_3_77_3_0'] })
  assert.equal(dropped.body.listid, 6)
  const like = signed({ '/pubsongs/v2/get_other_list_file_nofilt': samples.listsongs, '/cloudlist.service/v5/add_list': { status: 1, error_code: 0 } })
  like.music('favorite', { items: [{ ref: { type: 'playlist', id: 'collection_3_1000000001_287_0' } }], on: true })
  const [body] = sent(like, '/cloudlist.service/v5/add_list')
  assert.deepEqual([body.type, body.list_create_userid, body.list_create_listid], [1, 1000000001, 287])
  const refused = signed({ '/v2/delete_list': request => openSealed(request).reply({ status: 0, error_code: 31234 }) })
  assert.equal(failure(() => refused.music('playlistDelete', { ref: { type: 'playlist', id: `collection_3_${ME}_5_0` } })).code, 'forbidden')
})

test('关注歌手：内容和密钥都加密', () => {
  const plugin = signed({ '/followservice/v3/follow_singer': (request, body) => {
    const { key } = openRSA(body.p), secret = md5(key)
    const cipher = crypto.createDecipheriv('aes-256-cbc', secret, secret.slice(16))
    assert.deepEqual(JSON.parse(cipher.update(body.params, 'hex', 'utf8') + cipher.final('utf8')), { singerid: 3520, token: ACCOUNT.token })
    return { status: 1, error_code: 0, data: {} }
  } })
  assert.deepEqual(plugin.music('favorite', { items: [{ ref: { type: 'artist', id: '3520' } }], on: true }), { done: ['3520'] })
})

test('写操作不重试，登录过期照实说', () => {
  let times = 0
  const plugin = signed({ '/kmr/v2/audio': samples.audio, '/cloudlist.service/v6/add_song': () => { times++; return new Error('超时') } })
  assert.throws(() => plugin.music('favorite', { items: [track(32155307)], on: true }))
  assert.equal(times, 1)
  const refused = code => failure(() => signed({ '/kmr/v2/audio': samples.audio, '/cloudlist.service/v6/add_song': { status: 0, error_code: code } }).music('favorite', { items: [track(32155307)], on: true })).code
  assert.equal(refused(20018), 'auth_expired')
  assert.equal(refused(30001), 'forbidden')
})

const USER = { status: 1, error_code: 0, data: { nickname: '假名', pic: 'http://imge.kugou.com/kugouicon/165/a.jpg' } }
const VIP = { status: 1, error_code: 0, data: { is_vip: 1, vip_end_time: '2099-01-01 00:00:00' } }
const PROFILE = { '/v3/get_my_info': USER, '/v1/get_union_vip': VIP }
test('扫码登录全过程', () => {
  const step = status => ({ status: 1, error_code: 0, data: { status, ...(status === 4 ? { token: ACCOUNT.token, userid: ME, nickname: '假名' } : {}) } })
  const plugin = load({ routes: { '/v2/qrcode': { status: 1, error_code: 0, data: { qrcode: 'Q1', qrcode_img: 'data:image/png;base64,AAAA' } } } })
  const begin = plugin.account('start', { method: 'qrcode' })
  assert.deepEqual([begin.step, begin.qr.image], ['qrcode', 'data:image/png;base64,AAAA'])
  const poll = (status, more) => load({ routes: { '/v2/get_userinfo_qrcode': request => { assert.equal(request.query.qrcode, 'Q1'); return step(status) }, ...more } }).account('poll', { state: begin.state })
  assert.equal(poll(1).step, 'waiting')
  assert.match(poll(2).message, /确认/)
  assert.match(poll(0).message, /过期/)
  const done = poll(4, PROFILE)
  assert.deepEqual([done.step, done.credential.userid, done.credential.token], ['done', ACCOUNT.userid, ACCOUNT.token])
  assert.ok(done.credential.expiresAt > done.credential.refreshAfter && done.credential.refreshAfter > Date.now())
  assert.deepEqual([done.profile.name, done.profile.plan, done.profile.access], ['假名', '豪华VIP', ['free', 'vip']])
  const blind = poll(4, { '/v3/get_my_info': new Error('断了') })
  assert.deepEqual([blind.step, blind.profile], ['done', undefined], '查不到账号信息也算登录成功')
})

test('粘贴凭据：三种写法；过期的不收', () => {
  const lite = signed(PROFILE, { credential: { ...ACCOUNT, platform: 'lite' } })
  const pasted = lite.account('poll', { state: '{"way":"paste"}', input: { credential: JSON.stringify(ACCOUNT) } })
  assert.equal(pasted.step, 'done')
  assert.equal(pasted.credential.platform, undefined)
  assert.ok(pasted.credential.expiresAt)
  const paste = (value, routes = PROFILE) => load({ routes }).account('poll', { state: '{"way":"paste"}', input: { credential: value } })
  for (const value of [JSON.stringify({ token: ACCOUNT.token, userid: ME }), `userid=${ME}; token=${ACCOUNT.token}; dfid=x`, `kg_mid=1; KuGoo=${encodeURIComponent(`KugooID=${ME}&KugooPwd=x&t=${ACCOUNT.token}&a_id=1014`)}`]) assert.equal(paste(value).credential.token, ACCOUNT.token, value)
  for (const value of ['', 'abc', 'token=1; userid=2', '{"token":"' + ACCOUNT.token + '"}']) assert.equal(paste(value).step, 'failed', value)
  assert.match(paste(`userid=${ME}; token=${ACCOUNT.token}`, { '/v3/get_my_info': { status: 0, error_code: 20018 } }).message, /过期/)
  assert.throws(() => paste(`userid=${ME}; token=${ACCOUNT.token}`, { '/v3/get_my_info': new Error('断了') }))
})

test('续期：解开新的令牌；失效要重新登录，断网不算', () => {
  const fresh = 'e'.repeat(64)
  const seal = (key, content) => { const secret = md5(key), cipher = crypto.createCipheriv('aes-256-cbc', secret, secret.slice(16)); return cipher.update(content, 'utf8', 'hex') + cipher.final('hex') }
  const renew = answer => signed({ '/v5/login_by_token': (request, body) => {
    assert.equal(request.headers['x-router'], 'login.user.kugou.com')
    assert.equal(request.url.protocol, 'https:', '令牌不能走不加密的地址')
    return typeof answer === 'function' ? answer(openRSA(body.pk, true).key) : answer
  } }).account('refresh')
  assert.equal(renew(key => ({ status: 1, error_code: 0, data: { userid: ME, secu_params: seal(key, JSON.stringify({ token: fresh })) } })).credential.token, fresh)
  assert.equal(renew(key => ({ status: 1, error_code: 0, data: { userid: ME, secu_params: seal(key, fresh) } })).credential.token, fresh)
  assert.equal(failure(() => renew({ status: 0, error_code: 20018 })).code, 'auth_required')
  assert.equal(failure(() => renew({ status: 1, error_code: 0, data: {} })).code, 'unavailable')
  for (const answer of [{ data: { token: fresh } }, { status: 1, data: { token: fresh, userid: ME + 1 } }]) {
    assert.equal(failure(() => renew(answer)).code, 'unavailable')
  }
  assert.equal(failure(() => load().account('refresh')).code, 'auth_required')
})

test('账号状态', () => {
  assert.equal(signed(PROFILE).account('status').state, 'ok')
  assert.deepEqual(signed({ '/v3/get_my_info': { status: 0, error_code: 20017 } }).account('status'), { state: 'expired' })
  assert.deepEqual(signed({ '/v3/get_my_info': { status: 0, error_code: 20028 } }).account('status'), { state: 'limited' })
  assert.equal(signed({ ...PROFILE, '/v1/get_union_vip': new Error('断了') }).account('status').profile.plan, '普通用户')
})

test('令牌不进日志和错误文字；没登录时不带', () => {
  const plugin = signed({ '/v3/get_my_info': USER, '/v1/get_union_vip': { status: 0, error_code: 1 }, '/v5/url': { status: 0, error_code: 999 } })
  plugin.account('status')
  const error = failure(() => plugin.music('resolve', { ref: { type: 'track', id: '1' }, tier: 'low', hint: JSON.stringify({ h: ['a'.repeat(32)] }) }))
  assert.ok(!(plugin.logs.join() + error.message + [...plugin.store.values()].join()).includes(ACCOUNT.token))
  const anonymous = signed({ '/v2/search/song': samples.song })
  anonymous.music('search', { query: 'a', type: 'track' })
  assert.equal(anonymous.requests[0].query.token, undefined, '不要账号的方法不带账号')
})

const incomplete = run => assert.equal(failure(run).code, 'unavailable')
const LIKED_ROW = LISTS.data.info[1]
const lists = (...info) => ({ '/v7/get_all_list': { status: 1, error_code: 0, data: { info } } })
const WRITES = { '/v4/delete_songs': { status: 1, error_code: 0 }, '/cloudlist.service/v6/add_song': { status: 1, error_code: 0 }, '/kmr/v2/audio': samples.audio }
const written = plugin => plugin.requests.filter(request => /delete_songs|add_song|add_list|delete_list|follow_singer/.test(request.path)).length

test('写「我喜欢」只认系统标志：有同名的普通歌单时不会改到它', () => {
  const fake = mine(9, '我喜欢')
  const plugin = signed({ ...WRITES, ...lists(fake, LIKED_ROW) })
  plugin.music('favorite', { items: [track(12)], on: false })
  assert.equal(sent(plugin, '/v4/delete_songs')[0].listid, 2)
  for (const rows of [[fake], [LIKED_ROW, mine(10, '另一张', { is_def: 2 })]]) for (const on of [true, false]) {
    const unsure = signed({ ...WRITES, ...lists(...rows) })
    incomplete(() => unsure.music('favorite', { items: [track(32155307)], on }))
    assert.equal(written(unsure), 0, '分不清就一个也不写')
  }
})

test('「我喜欢」没读完：没找到的不能说成没有收藏', () => {
  const page = () => ({ status: 1, data: { count: 1000, info: Array.from({ length: 100 }, (_, i) => song(1000 + i, i + 1)) } })
  const long = () => signed({ '/v4/get_list_all_file_v3': page })
  const soon = () => ({ deadlineMs: Date.now() + 2200 })
  incomplete(() => long().music('isFavorite', { items: [track(5)] }, soon()))
  const store = new Map([['liked:' + md5(ACCOUNT.userid).slice(0, 12), JSON.stringify({ version: '7:3', page: 2, ids: [5], finished: false })]])
  assert.deepEqual(signed({ '/v4/get_list_all_file_v3': page }, { store }).music('isFavorite', { items: [track(5)] }, soon()), { ids: ['5'] }, '已经找着的可以说')
  // 总数说有三首，这一页却是空的。
  incomplete(() => signed({ '/v4/get_list_all_file_v3': { status: 1, data: { count: 3, info: [] } } }).music('isFavorite', { items: [track(5)] }))
})

test('账号的回答残缺：不当成空的，不写，不报成功', () => {
  const broken = { status: 1, error_code: 0, data: {} }
  const noSongs = signed({ ...WRITES, '/v4/get_list_all_file_v3': broken })
  incomplete(() => noSongs.music('favorite', { items: [track(12)], on: false }))
  incomplete(() => noSongs.music('browse', { node: 'my.liked' }))
  assert.equal(written(noSongs), 0)
  const noLists = signed({ ...WRITES, '/v7/get_all_list': broken, '/v4/follow_list': broken })
  for (const on of [true, false]) incomplete(() => noLists.music('favorite', { items: [{ ref: { type: 'playlist', id: 'collection_3_77_3_0' } }], on }))
  for (const [type, id] of [['playlist', 'collection_3_77_3_0'], ['artist', '1'], ['track', '1']]) incomplete(() => noLists.music('isFavorite', { items: [{ ref: { type, id } }] }))
  assert.equal(written(noLists), 0)
  assert.deepEqual(signed({ '/v4/follow_list': { status: 1, error_code: 0, data: { total: 0, lists: null } } }).music('browse', { node: 'my.artists' }).items, [], '写明是 0 的才是真的没有')
})

test('一批写不完：剩下的标 later；说太频繁就停下', () => {
  const stars = Array.from({ length: 4 }, (_, i) => ({ ref: { type: 'artist', id: String(i + 1) } })), ok = { status: 1, error_code: 0, data: {} }
  let now = 0
  const slow = signed({ '/followservice/v3/follow_singer': () => { while (Date.now() < now + 250); now = Date.now(); return ok } })
  now = Date.now()
  const partial = slow.music('favorite', { items: stars, on: true }, { deadlineMs: Date.now() + 3200 })
  assert.ok(partial.done.length >= 1 && partial.done.length < 4)
  assert.deepEqual(partial.failed.map(item => item.later), Array(4 - partial.done.length).fill(true))
  let asked = 0
  const limited = signed({ '/followservice/v3/follow_singer': () => ++asked === 2 ? { status: 0, error_code: 20028 } : ok })
  const got = limited.music('favorite', { items: stars, on: true })
  assert.deepEqual([got.done, got.failed.map(item => [item.id, item.later]), asked], [['1'], [['2', true], ['3', true], ['4', true]], 2])
  assert.ok(got.retryAfterMs > 0)
})

test('带登录信息的请求都不跟随跳转', () => {
  const plugin = signed({ '/v7/get_all_list': { status: 307, headers: { Location: 'https://imge.kgimg.com/' }, body: '' } })
  incomplete(() => plugin.music('browse', { node: 'my.playlists' }))
  assert.equal(plugin.requests.length, 1)
  assert.ok(plugin.requests.every(request => request.options.redirect === 'manual'))
})

test('建好的歌单没有编号时，不把以前同名的当成刚建的', () => {
  incomplete(() => signed({ ...lists(LIKED_ROW, mine(5, '跑步', { create_time: 1700000000 })), '/cloudlist.service/v5/add_list': { status: 1, error_code: 0, data: {} } }).music('playlistCreate', { title: '跑步' }))
})

test('「我喜欢」读到一半出错，下次从断开的地方接着读', () => {
  const store = new Map(), full = Array.from({ length: 100 }, (_, i) => song(1000 + i, i + 1))
  const read = second => signed({ '/v4/get_list_all_file_v3': (request, body) => body.page === 1 ? { status: 1, data: { count: 101, info: full } } : second }, { store })
  incomplete(() => read({ status: 1, data: {} }).music('isFavorite', { items: [track(5)] }))
  const again = read({ status: 1, data: { count: 101, info: [song(5, 9)] } })
  assert.deepEqual(again.music('isFavorite', { items: [track(5)] }), { ids: ['5'] })
  assert.deepEqual(sent(again, '/v4/get_list_all_file_v3').map(body => body.page), [2])
})
