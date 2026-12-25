import assert from 'node:assert/strict'
import test from 'node:test'
import { failure, load } from './host.mjs'

// 样例都是编的，结构照 2026-12-24 的真实回答。
const art = host => ({ '150x150': `https://${host}/content/baeaaa-1/150x150.jpg`, '480x480': `https://${host}/content/baeaaa-1/480x480.jpg` })
const user = { id: 'U1', name: '林一', track_count: 3, profile_picture: art('a.example.com') }
const song = (id, more) => ({
  id, title: '夜航', user, duration: 200, genre: 'House', release_date: '2026-12-14T20:01:30Z', tags: 'a, b', artwork: art('node-18.example.io'),
  access: { stream: true, download: false }, stream_conditions: null, is_available: true, ...more,
})
const paid = { access: { stream: false }, stream_conditions: { usdc_purchase: { price: 100 } } }
// answers 的键是接口路径，值是 data。
const open = answers => load('audius', { reply: ({ url }) => {
  const { pathname } = new URL(url), data = answers[pathname.replace('/v1', '')]
  return data === undefined ? { status: 404, body: '{}' } : data.status ? data : { body: { data } }
} })
const asked = (plugin, at = 0) => Object.fromEntries(new URL(plugin.requests[at].url).searchParams)

test('搜歌：去掉歌名前自己的名字，封面换成固定的域名，付费的标出来', () => {
  const plugin = open({ '/tracks/search': [song('A', { title: '林一 - 夜航', album_backlink: { playlist_name: '碟' } }), song('B', paid), song('C', { is_unlisted: true }), song('D', { title: '别人 - 夜航 (林一 Remix)' })] })
  const page = plugin.data('music.search', { type: 'track', query: 'R&B 夜', limit: 4 })
  assert.deepEqual(page.items.map(item => [item.ref.id, item.title, item.access]), [['A', '夜航', 'free'], ['B', '夜航', 'paid'], ['D', '别人 - 夜航 (林一 Remix)', 'free']])
  const [one] = page.items
  assert.deepEqual([one.artists, one.album, one.durationMs, one.releaseDate, one.tags], [[{ id: 'U1', name: '林一' }], { title: '碟' }, 200000, '2026-12-14', ['a', 'b']])
  assert.equal(one.cover.url, 'https://creatornode.audius.co/content/baeaaa-1/480x480.jpg')
  assert.deepEqual(asked(plugin), { query: 'R&B 夜', limit: '4', offset: '0', app_name: 'FYMS' })
  assert.equal(page.next, '4', '少了一首，下一页仍然从第 5 条开始')
})

test('没有结果是空列表；没有歌的歌手不列', () => {
  const plugin = open({ '/tracks/search': [], '/users/search': [user, { ...user, id: 'U2', track_count: 0 }] })
  assert.deepEqual(plugin.data('music.search', { type: 'track', query: 'x', limit: 5 }), { items: [] })
  assert.deepEqual(plugin.data('music.search', { type: 'artist', query: 'x', limit: 5 }).items.map(item => item.ref.id), ['U1'])
})

test('歌单和专辑是同一个接口；专辑里的歌带上曲号和专辑，自己分页', () => {
  const list = { id: 'P1', playlist_name: '碟', user, track_count: 3, is_album: true, release_date: '2025-01-02T00:00:00Z', artwork: art('x.example.com') }
  const plugin = open({ '/playlists/P1': [list], '/playlists/P2': [{ ...list, id: 'P2', is_album: false }], '/playlists/P1/tracks': ['A', 'B', 'C'].map(id => song(id, { album_backlink: { playlist_name: '碟' } })) })
  const album = plugin.data('music.get', { ref: { type: 'album', id: 'P1' } })
  assert.deepEqual([album.ref, album.artists[0].name, album.kind], [{ type: 'album', id: 'P1' }, '林一', 'album'])
  assert.equal(plugin.data('music.get', { ref: { type: 'playlist', id: 'P2' } }).owner, '林一')
  const rows = (cursor, type = 'album') => plugin.data('music.children', { ref: { type, id: 'P1' }, relation: 'tracks', limit: 2, cursor })
  assert.deepEqual([rows().items.map(item => item.trackNo), rows().next, rows().total], [[1, 2], '2', 3])
  assert.deepEqual([rows('2').items[0].trackNo, rows('2').items[0].album, rows('2').next], [3, { title: '碟', id: 'P1' }, undefined])
})

test('榜单：编号能查回来，名次接着上一页', () => {
  const plugin = open({ '/tracks/trending': [song('A'), song('B')] })
  const { sections } = plugin.data('music.browse', { node: 'charts', limit: 20 })
  assert.deepEqual(sections[0].items.map(item => item.title), ['本周热门', '本月热门', '历史热门'])
  const { ref, title } = sections[1].items[6]
  assert.deepEqual([title, plugin.data('music.get', { ref }).title], ['本周 Drum & Bass 热门', '本周 Drum & Bass 热门'])
  assert.equal(sections[1].items[0].title, '本周电子热门')
  const page = plugin.data('music.children', { ref, relation: 'tracks', limit: 2, cursor: '2' })
  assert.deepEqual([page.items.map(item => item.rank), page.next], [[3, 4], '4'])
  assert.deepEqual([asked(plugin).genre, asked(plugin).time], ['Drum & Bass', 'week'])
  assert.equal(failure(() => plugin.data('music.get', { ref: { type: 'chart', id: 'week.99' } })).code, 'not_found')
})

test('播放：付费的说明原因，不去要地址', () => {
  const plugin = open({ '/tracks/A': song('A'), '/tracks/A/stream': 'https://creatornode.audius.co/tracks/cidstream/x?signature=1', '/tracks/B': song('B', paid), '/tracks/C': song('C', { access: { stream: false }, stream_conditions: { follow_user_id: 1 } }) })
  const play = id => plugin.data('music.resolve', { ref: { type: 'track', id }, tier: 'lossless' })
  assert.deepEqual([play('A').variants[0].key, play('A').variants[0].cache.store, play('A').denied], ['mp3', 'disk', undefined])
  assert.equal(asked(plugin, 1).no_redirect, 'true')
  const before = plugin.requests.length
  assert.deepEqual([play('B').variants, play('B').denied.reason, play('C').denied.reason], [[], 'purchase', 'account'])
  assert.ok(plugin.requests.slice(before).every(one => !one.url.includes('/stream')))
})

test('没有了和出故障分得清', () => {
  const plugin = open({ '/tracks/bad': { status: 400, body: '{"code":400,"error":"invalid trackId"}' }, '/tracks/busy': { status: 503, body: 'x' }, '/tracks/odd': { status: 400, body: '{"error":"bad app_name"}' }, '/tracks/many': { status: 429, body: '' }, '/tracks/gone': song('gone', { is_delete: true }) })
  const code = id => failure(() => plugin.data('music.get', { ref: { type: 'track', id } })).code
  assert.deepEqual(['bad', 'none', 'gone', 'busy', 'odd', 'many'].map(code), ['not_found', 'not_found', 'not_found', 'unavailable', 'unavailable', 'rate_limited'])
})

test('链接：认出是哪一种，别的网站和不存在的不认', () => {
  const answers = { '/resolve': { status: 200, body: { data: [{ id: 'P2', playlist_name: '单', is_album: false }] } } }
  const link = (data, url = 'https://audius.co/a/b/?x=1') => { if (data) answers['/resolve'] = { status: 200, body: { data } }; return open(answers).data('music.parseLink', { url }) }
  assert.deepEqual(link().ref, { type: 'playlist', id: 'P2' })
  assert.deepEqual(link(song('A')).ref, { type: 'track', id: 'A' })
  assert.deepEqual(link(user).ref, { type: 'artist', id: 'U1' })
  assert.equal(link(undefined, 'https://example.com/a'), null)
  assert.equal(open({}).data('music.parseLink', { url: 'https://audius.co/none' }), null)
})

test('回答里没有内容是暂时取不到，不是没有了', () => {
  const plugin = load('audius', { reply: ({ url }) => ({ body: { data: /\/playlists\/p\/tracks/.test(url) ? null : [] } }) })
  assert.equal(failure(() => plugin.data('music.get', { ref: { type: 'track', id: 't' } })).code, 'unavailable')
  assert.equal(failure(() => plugin.data('music.children', { ref: { type: 'playlist', id: 'p' }, relation: 'tracks', limit: 50 })).code, 'unavailable')
})
