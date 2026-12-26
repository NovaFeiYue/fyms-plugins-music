import assert from 'node:assert/strict'
import test from 'node:test'
import { ACCOUNT, failure, load, upstream } from './host.mjs'

// 写操作只在这里用假数据测，从来没有对真实账号调用过。
const item = (id, type = 'track', hint) => ({ ref: { type, id }, hint })
const OWN = { code: 0, data: { v_playlist: [
  { dirId: 201, dirName: '我喜欢', tid: 9001, songNum: 3, nick: '示例用户' }, { dirId: 5, dirName: '跑步', tid: 9005, songNum: 2, nick: '示例用户', updateTime: 1800000000, picUrl: 'http://y.gtimg.cn/a.jpg' },
] } }
const FAVORITE = { code: 0, data: { total: 1, v_list: [{ tid: 7001, name: '别人的歌单', nickname: '某人', songnum: 9, logo: 'https://y.gtimg.cn/b.jpg' }] } }
const done = { code: 0, data: { result: { updateTime: 1 } } }
const signedIn = gateway => load({ credential: ACCOUNT, gateway: { GetPlaylistByUin: OWN, CgiGetPlaylistFavInfo: FAVORITE, ...gateway } })
const sent = plugin => plugin.asked().map(body => body.req)

test('我的歌单分成自己建的和收藏的，「我喜欢」不在里面', () => {
  const plugin = signedIn()
  const { sections } = plugin.music('browse', { node: 'my.playlists', limit: 50 })
  assert.deepEqual(sections.map(section => [section.title, section.items.map(entry => [entry.ref.id, entry.editable])]), [['我建的', [['9005', true]]], ['我收藏的', [['7001', undefined]]]])
  assert.equal(plugin.requests.length, 1)
})

test('账号里的歌单和我喜欢还没读完时，不能把空页当成到底了', () => {
  const empty = { code: 0, data: { total: 2, v_list: [] } }
  const partial = { code: 0, data: { total: 2, v_list: FAVORITE.data.v_list } }
  const open = page => signedIn({ CgiGetPlaylistFavInfo: q => q.offset ? page : partial }).music('browse', { node: 'my.playlists' })
  assert.equal(failure(() => open(empty)).code, 'unavailable')
  assert.equal(open({ code: 0, data: { total: 2, v_list: [{ tid: 7002, name: '第二页' }] } }).sections[1].items.length, 2)
  const liked = signedIn({ CgiGetDiss: { code: 0, data: { total_song_num: 3, songlist: [] } } })
  assert.equal(failure(() => liked.music('browse', { node: 'my.liked' })).code, 'unavailable')
})

test('我喜欢、收藏的专辑、关注的歌手', () => {
  const plugin = signedIn({
    CgiGetAlbumFavInfo: { code: 0, data: { total: 1, v_list: [{ mid: 'albummid', name: '专辑', v_singer: [{ mid: 's', name: '歌手' }], songnum: 9, pubtime: 1245254400 }] } },
    GetFollowSingerList: { code: 0, data: { Total: 2, List: [{ MID: 'singermid', Name: '歌手' }] } },
  })
  const liked = plugin.raw('music', 'browse', { node: 'my.liked', limit: 3 })
  assert.equal(liked.data.items.length, 3)
  assert.deepEqual(liked.cache, { store: 'disk', maxAgeSec: 300, scope: 'account' })
  assert.deepEqual([sent(plugin)[0].param.dirid, sent(plugin)[0].param.enc_host_uin], [201, ACCOUNT.euin])
  const [album] = plugin.music('browse', { node: 'my.albums', limit: 3 }).items
  assert.deepEqual([album.releaseDate, album.artists[0].name], ['2009-06-18', '歌手'])
  assert.deepEqual(plugin.music('browse', { node: 'my.artists', limit: 1 }).next, '1')
})

test('凭据里没有加密标识时查一次并记住', () => {
  const store = new Map(), { euin, ...credential } = ACCOUNT
  const gateway = { CgiGetDiss: { code: 0, data: { ...upstream.CgiGetDiss.data, encrypt_login: 'oFound**' } } }
  load({ credential, store, gateway }).music('browse', { node: 'my.liked', limit: 3 })
  const second = load({ credential, store, gateway })
  second.music('browse', { node: 'my.liked', limit: 3 })
  assert.equal(second.requests.length, 1)
  assert.equal(sent(second)[0].param.enc_host_uin, 'oFound**')
  assert.ok(euin && ![...store.keys()].join().includes(credential.musicid), 'store 的键里没有 QQ 号')
})

test('收藏歌曲：用 hint 里的数字编号，没有的查一次', () => {
  const plugin = signedIn({ AddSonglist: done })
  const result = plugin.music('favorite', { on: true, items: [item('aaa', 'track', '{"i":11,"t":0}'), item('003aAYrm3GE0Ac'), item('gone')] })
  assert.deepEqual(result, { done: ['aaa', '003aAYrm3GE0Ac'], failed: [{ id: 'gone', message: '这首歌已经下架' }] })
  const write = sent(plugin).at(-1)
  assert.deepEqual([write.method, write.param.dirId, write.param.v_songInfo], ['AddSonglist', 201, [{ songId: 11, songType: 0 }, { songId: 449205, songType: 0 }]])
  const off = signedIn({ DelSonglist: done })
  off.music('favorite', { on: false, items: [item('aaa', 'track', '{"i":11}')] })
  assert.equal(sent(off)[0].method, 'DelSonglist')
})

test('收藏专辑、歌单、歌手', () => {
  const plugin = signedIn({ FavAlbum: done, CancelFavPlaylist: done, cgi_concern_user_v2: param => param.userinfo.userid === 'bad' ? { code: 5, data: { msg: '不行' } } : done })
  assert.deepEqual(plugin.music('favorite', { on: true, items: [item('m1', 'album')] }), { done: ['m1'] })
  assert.deepEqual(plugin.music('favorite', { on: false, items: [item('7001', 'playlist')] }), { done: ['7001'] })
  assert.deepEqual(sent(plugin).at(-1).param, { uin: ACCOUNT.musicid, v_playlistId: [7001] })
  assert.deepEqual(plugin.music('favorite', { on: true, items: [item('s1', 'artist'), item('bad', 'artist')] }), { done: ['s1'], failed: [{ id: 'bad', message: 'QQ 音乐没有接受这次修改（代码 5，不行）' }] })
  assert.throws(() => plugin.music('favorite', { on: true, items: [item('s1', 'artist'), item('m1', 'album')] }), { code: 'unsupported' })
})

test('查是否已收藏', () => {
  const plugin = signedIn({ IsAlbumFan: { code: 0, data: { m_fan: { a: true, b: false } } }, cgi_qry_concern_status: { code: 0, data: { map_singer_status: { a: 1, b: 0 } } } })
  for (const type of ['album', 'artist']) assert.deepEqual(plugin.music('isFavorite', { items: [item('a', type), item('b', type)] }), { ids: ['a'] })
  assert.deepEqual(plugin.music('isFavorite', { items: [item('7001', 'playlist'), item('1', 'playlist')] }), { ids: ['7001'] })
})

test('建歌单：返回歌单编号，没给时自己找', () => {
  assert.deepEqual(signedIn({ AddPlaylist: { code: 0, data: { result: { tid: 9100, dirId: 8 } } } }).music('playlistCreate', { title: '新的' }).ref, { type: 'playlist', id: '9100' })
  assert.deepEqual(signedIn({ AddPlaylist: { code: 0, data: { result: { dirId: 5 } } } }).music('playlistCreate', { title: '跑步' }).ref, { type: 'playlist', id: '9005' })
})

test('只能改自己建的歌单', () => {
  const plugin = signedIn({ AddSonglist: done, DelSonglist: done, DelPlaylist: done })
  plugin.music('playlistAdd', { ref: { type: 'playlist', id: '9005' }, items: [item('aaa', 'track', '{"i":11}')] })
  assert.deepEqual([sent(plugin).at(-1).param.dirId, sent(plugin).at(-1).param.tid], [5, 9005])
  assert.equal(plugin.music('playlistDelete', { ref: { type: 'playlist', id: '9005' } }), null)
  assert.deepEqual(sent(plugin).at(-1), { module: 'music.musicasset.PlaylistBaseWrite', method: 'DelPlaylist', param: { dirId: 5 } })
  for (const id of ['7001', '9001']) assert.equal(failure(() => plugin.music('playlistDelete', { ref: { type: 'playlist', id } })).code, 'forbidden', id)
  assert.equal(failure(() => plugin.music('playlistRemove', { ref: { type: 'playlist', id: '7001' }, items: [item('aaa', 'track', '{"i":11}')] })).code, 'forbidden')
})

test('写操作失败不重试，登录过期单独报', () => {
  const refused = signedIn({ AddSonglist: { code: 80092 } })
  assert.equal(failure(() => refused.music('favorite', { on: true, items: [item('aaa', 'track', '{"i":11}')] })).code, 'forbidden')
  assert.equal(refused.requests.length, 1)
  assert.equal(failure(() => signedIn({ AddSonglist: { code: 1000 } }).music('favorite', { on: true, items: [item('aaa', 'track', '{"i":11}')] })).code, 'auth_expired')
  assert.equal(failure(() => load().music('favorite', { on: true, items: [item('aaa', 'track', '{"i":11}')] })).code, 'auth_required')
})

test('查收藏：没查到不能说成没有收藏，歌单翻到底才算', () => {
  const ok = data => ({ code: 0, data }), code = (type, gateway) => failure(() => signedIn(gateway).music('isFavorite', { items: [item('a', type)] })).code
  assert.deepEqual([code('track', { IsSongFanByMid: ok({}) }), code('album', { IsAlbumFan: ok({}) }), code('artist', { cgi_qry_concern_status: ok({}) }), code('playlist', { CgiGetPlaylistFavInfo: ok({}) })], Array(4).fill('unavailable'))
  assert.deepEqual(signedIn({ IsAlbumFan: ok({ m_fan: null }) }).music('isFavorite', { items: [item('a', 'album')] }), { ids: [] })
  const page = rows => param => ok({ total: 1001, v_list: param.offset ? rows : Array.from({ length: 1000 }, (_, i) => ({ tid: i + 1 })) })
  assert.deepEqual(signedIn({ CgiGetPlaylistFavInfo: page([{ tid: 7777 }]) }).music('isFavorite', { items: [item('7777', 'playlist')] }), { ids: ['7777'] })
  assert.equal(code('playlist', { CgiGetPlaylistFavInfo: page([]) }), 'unavailable', '说还有却没给')
})

test('一批写不完：剩下的标 later；说太频繁就停下', () => {
  const stars = [1, 2, 3, 4].map(id => item('s' + id, 'artist'))
  let last = Date.now()
  const slow = signedIn({ cgi_concern_user_v2: () => { while (Date.now() < last + 250); last = Date.now(); return done } })
  const partial = slow.music('favorite', { on: true, items: stars }, { deadlineMs: Date.now() + 3200 })
  assert.ok(partial.done.length >= 1 && partial.done.length < 4)
  assert.ok(partial.failed.length === 4 - partial.done.length && partial.failed.every(one => one.later))
  let asked = 0
  const got = signedIn({ cgi_concern_user_v2: () => ++asked === 2 ? { code: 2001 } : done }).music('favorite', { on: true, items: stars })
  assert.deepEqual([got.done, got.failed.map(one => [one.id, one.later]), asked], [['s1'], [['s2', true], ['s3', true], ['s4', true]], 2])
  assert.ok(got.retryAfterMs > 0)
})

test('带登录信息的请求不跟随跳转；建好的歌单不认成以前同名的', () => {
  const plugin = signedIn({})
  plugin.music('browse', { node: 'my.playlists', limit: 50 })
  assert.ok(plugin.requests.every(request => request.options.redirect === 'manual'))
  assert.equal(failure(() => signedIn({ AddPlaylist: { code: 0, data: {} } }).music('playlistCreate', { title: '跑步' })).code, 'unavailable')
})
