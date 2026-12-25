import assert from 'node:assert/strict'
import test from 'node:test'
import { failure, load } from './host.mjs'

// 样例都是编的，结构照 2026-12-24 的真实回答。
const ID = 'A'.repeat(22)
const embed = props => ({ body: '<html><script id="__NEXT_DATA__" type="application/json">' + JSON.stringify({ props: { pageProps: props } }) + '</script>' })
const spotify = entity => embed({ state: { data: { entity } } })
const song = (n, more) => ({ title: '歌' + n, subtitle: '甲,\u00a0Tyler, The Creator', duration: 1000 * n, entityType: 'track', ...more })
const open = answers => load('playlist-link', { reply: ({ url }) => { const got = answers[url]; return typeof got === 'function' ? got() : got } })
const read = (plugin, url, cursor) => { const got = plugin.data('music.parseLink', { url, cursor }); return got && got.list }

test('Spotify：歌手名自己带的逗号不拆，短的歌单不提示', () => {
  const plugin = open({ ['https://open.spotify.com/embed/playlist/' + ID]: spotify({ title: '跑步', subtitle: '某人', coverArt: { sources: [{ url: 'https://i.scdn.co/image/x' }] }, trackList: [song(1), song(2, { entityType: 'episode' })] }) })
  assert.deepEqual(read(plugin, '分享 https://open.spotify.com/intl-ja/playlist/' + ID + '?si=abc 给你'), {
    title: '跑步', owner: '某人', cover: { url: 'https://i.scdn.co/image/x' }, tracks: [{ title: '歌1', artists: ['甲', 'Tyler, The Creator'], durationMs: 1000 }], total: 1,
  })
})

test('Spotify：歌手的几种写法都带上，用哪种跟着歌名的文字', () => {
  const names = { 'zh-TW': ['周杰倫', '愛繆', '鬼束千尋', '周杰倫', '甲'], ja: ['ジェイ・チョウ', 'あいみょん', '鬼束ちひろ', 'Jay Chou', '甲'], ko: ['Jay Chou', 'Aimyon', 'Chihiro', 'Jay Chou', '갑'] }
  const titles = ['夜曲', '晴れた日', '月光', 'Mojito', '밤']
  const page = (list, more = {}) => spotify({ title: 'x', trackList: list.map((subtitle, i) => song(1, { title: titles[i], subtitle, ...more })) })
  const run = answer => { const plugin = load('playlist-link', { reply: ({ headers }) => answer(headers['Accept-Language']) }); return [plugin, read(plugin, 'https://open.spotify.com/playlist/' + ID).tracks.map(one => [one.artists.join(), (one.aliases || []).join()])] }
  const english = ['Jay Chou', 'Aimyon', 'Chihiro', 'Jay Chou', 'Gap']
  const [plugin, all] = run(language => page(names[language] || english))
  assert.deepEqual(all, [['周杰倫', 'Jay Chou,ジェイ・チョウ'], ['あいみょん', 'Aimyon,愛繆'], ['鬼束ちひろ', 'Chihiro,鬼束千尋'], ['Jay Chou', '周杰倫'], ['갑', 'Gap,甲']])
  assert.equal(plugin.requests.length, 4)
  // 别的语言读不到、中间歌单变了，都不影响导入。
  const [, alone] = run(language => names[language] ? { status: 503, body: '' } : page(english))
  assert.deepEqual(alone, english.map(name => [name, '']))
  const [, moved] = run(language => names[language] ? page(names[language], { title: '换了' }) : page(english))
  assert.deepEqual(moved, english.map(name => [name, '']))
})

test('Spotify：满 100 首时说明后面的没有导入', () => {
  const plugin = open({ ['https://open.spotify.com/embed/playlist/' + ID]: spotify({ title: '', trackList: Array.from({ length: 100 }, (_, i) => song(i + 1)) }) })
  const list = read(plugin, 'https://open.spotify.com/playlist/' + ID)
  assert.deepEqual([list.title, list.tracks.length, list.next], ['Spotify 歌单', 100, undefined])
  assert.match(list.note, /前 100 首/)
})

test('Spotify：专辑、单曲、没有的、改版了', () => {
  const at = type => 'https://open.spotify.com/embed/' + type + '/' + ID
  const plugin = open({ [at('album')]: spotify({ title: '碟', subtitle: '甲', trackList: [song(1)] }), [at('track')]: spotify({ title: '单', artists: [{ name: '甲' }], duration: 5000 }) })
  assert.equal(read(plugin, 'https://open.spotify.com/album/' + ID).tracks[0].album, '碟')
  assert.deepEqual(read(plugin, 'https://open.spotify.com/track/' + ID).tracks, [{ title: '单', artists: ['甲'], durationMs: 5000 }])
  const code = answer => { const e = failure(() => read(open({ [at('playlist')]: answer }), 'https://open.spotify.com/playlist/' + ID)); return [e.code, /Spotify/.test(e.message)] }
  assert.deepEqual([code(embed({ status: 404 })), code({ body: '<html>' }), code(embed({ state: {} })), code({ status: 503 })], [['not_found', true], ['unavailable', true], ['unavailable', true], ['unavailable', true]])
})

test('网站偶尔出错时再试一次', () => {
  let asked = 0
  const plugin = open({ ['https://open.spotify.com/embed/playlist/' + ID]: () => ++asked > 1 ? spotify({ title: '跑步', trackList: [song(1)] }) : { status: 504, body: '' } })
  assert.equal(read(plugin, 'https://open.spotify.com/playlist/' + ID).tracks.length, 1)
})

const apple = (header, ...discs) => ({ body: '<script type="application/json" id="serialized-server-data">' + JSON.stringify({ data: [{ data: { sections: [
  { itemKind: 'containerDetailHeaderLockup', items: [header] }, ...discs.map(items => ({ itemKind: 'trackLockup', items })), { itemKind: 'squareLockup', items: [{ title: '别的专辑' }] }] } }] }) + '</script>' })

test('Apple Music：歌单、几张碟的专辑、专辑里的一首', () => {
  const header = { title: '榜', subtitleLinks: [{ title: 'Apple Music' }], trackCount: 3, artwork: { dictionary: { url: 'https://is1-ssl.mzstatic.com/a/{w}x{h}bb.{f}' } } }
  const item = (n, more) => ({ title: '歌' + n, artistName: '甲 & 乙', duration: 1000, contentDescriptor: { identifiers: { storeAdamID: String(n) } }, ...more })
  const plugin = open({
    'https://music.apple.com/jp/playlist/pl.abc-1': apple(header, [item(1, { subtitleLinks: [{ title: '甲' }, { title: '乙' }], tertiaryLinks: [{ title: '碟' }] }), item(2)]),
    'https://music.apple.com/us/album/123': apple({ title: '碟', subtitleLinks: [{ title: '甲' }], trackCount: 2 }, [item(1)], [item(2, { artistName: '' })]),
  })
  const list = read(plugin, 'https://music.apple.com/jp/playlist/%E3%83%88/pl.abc-1')
  assert.deepEqual(list.tracks, [{ title: '歌1', artists: ['甲', '乙'], album: '碟', durationMs: 1000 }, { title: '歌2', artists: ['甲 & 乙'], durationMs: 1000 }])
  assert.deepEqual([list.cover.url, list.total], ['https://is1-ssl.mzstatic.com/a/600x600bb.jpg', 3])
  assert.match(list.note, /前 2 首，这张歌单一共有 3 首/)
  assert.deepEqual(read(plugin, 'https://music.apple.com/album/x/id123').tracks.map(one => [one.title, one.artists[0], one.album]), [['歌1', '甲 & 乙', '碟'], ['歌2', '甲', '碟']])
  const one = read(plugin, 'https://music.apple.com/us/album/x/123?i=2')
  assert.deepEqual([one.title, one.tracks.length, one.total, one.note], ['歌2', 1, 1, undefined])
})

test('Deezer：翻页，状态码 200 的错误也认得', () => {
  const api = 'https://api.deezer.com/playlist/7'
  const items = (from, n) => Array.from({ length: n }, (_, i) => ({ title: '歌' + (from + i), duration: 60, isrc: 'X' + (from + i), artist: { name: '甲' }, album: { title: '碟' } }))
  const plugin = open({ [api + '?limit=1']: { body: { title: '单', nb_tracks: 150, creator: { name: '某人' }, picture_xl: 'https://cdn-images.dzcdn.net/x.jpg' } },
    [api + '/tracks?index=0&limit=100']: { body: { data: items(0, 100), total: 150 } }, [api + '/tracks?index=100&limit=100']: { body: { data: items(100, 50), total: 150 } } })
  const first = read(plugin, 'https://www.deezer.com/en/playlist/7')
  assert.deepEqual([first.title, first.owner, first.total, first.next, first.tracks[0]], ['单', '某人', 150, '100', { title: '歌0', artists: ['甲'], album: '碟', durationMs: 60000, isrc: 'X0' }])
  const last = read(plugin, 'https://www.deezer.com/en/playlist/7', first.next)
  assert.deepEqual([last.tracks.length, last.next], [50, undefined])
  const code = number => failure(() => read(open({ [api + '?limit=1']: { body: { error: { code: number } } } }), 'https://deezer.com/playlist/7')).code
  assert.deepEqual([code(800), code(200), code(4)], ['not_found', 'forbidden', 'unavailable'])
})

test('Deezer：写明语言，日本歌手用原名，片假名译名不用', () => {
  const list = language => [['1', 'Jet', 'Paul McCartney'], ['2', 'Shinigami', 'Kenshi Yonezu']].map(([id, title, name], i) => language === 'ja' ? { id, title: ['ジェット', '死神'][i], duration: 60, artist: { name: ['ポール・マッカートニー', '米津玄師'][i] } } : { id, title, duration: 60, artist: { name } })
  const run = broken => { const plugin = load('playlist-link', { reply: ({ url, headers }) => { const language = headers['Accept-Language']; assert.ok(language, '不写语言会跟着服务器所在的国家变'); return url.includes('/tracks') ? language === 'ja' && broken ? { status: 503, body: '' } : { body: { data: list(language), total: 2 } } : { body: { title: '单' } } } }); return read(plugin, 'https://www.deezer.com/playlist/7').tracks.map(one => [one.title, one.artists[0], one.aliases]) }
  assert.deepEqual(run(), [['Jet', 'Paul McCartney', undefined], ['死神', '米津玄師', ['Kenshi Yonezu']]])
  assert.deepEqual(run(true), [['Jet', 'Paul McCartney', undefined], ['Shinigami', 'Kenshi Yonezu', undefined]])
})

test('短链接一跳一跳跟，只跟到这三家', () => {
  const plugin = open({
    'https://link.deezer.com/s/good': { status: 302, headers: { Location: 'https://www.deezer.com/track/9?utm=1' } }, 'https://api.deezer.com/track/9': { body: { title: '单', duration: 60, artist: { name: '甲' } } },
    'https://link.deezer.com/s/bad': { status: 302, headers: { Location: 'http://10.0.0.1/playlist/9' } }, 'https://spotify.link/page': { body: '<a href="https://open.spotify.com/album/' + ID + '">' }, 'https://spotify.link/loop': { status: 302, headers: { Location: '/loop' } },
    ['https://open.spotify.com/embed/album/' + ID]: spotify({ title: '碟', trackList: [song(1)] }),
  })
  assert.equal(read(plugin, 'http://link.deezer.com/s/good').title, '单')
  assert.equal(read(plugin, 'https://spotify.link/page').title, '碟')
  assert.equal(read(plugin, 'https://link.deezer.com/s/bad'), null)
  assert.equal(read(plugin, 'https://spotify.link/loop'), null)
  const before = plugin.requests.length
  for (const url of ['https://open.spotify.com.evil.com/playlist/' + ID, 'https://open.spotify.com/artist/' + ID, 'https://music.apple.com/us/artist/x/1', 'https://y.qq.com/n/ryqq/playlist/7', '没有链接', '']) assert.equal(read(plugin, url), null, url)
  assert.equal(plugin.requests.length, before)
})

test('Deezer：少了歌或总数是暂时取不到，不能当成到底了', () => {
  const api = 'https://api.deezer.com/playlist/7', head = { [api + '?limit=1']: { body: { title: '单', nb_tracks: 150 } } }
  const second = body => failure(() => read(open({ ...head, [api + '/tracks?index=100&limit=100']: { body } }), 'https://www.deezer.com/playlist/7', '100')).code
  assert.deepEqual([{ total: 150 }, { data: [], total: 150 }, { data: [{ title: 'x' }] }, {}].map(second), Array(4).fill('unavailable'))
  const empty = open({ [api + '?limit=1']: { body: { title: '单', nb_tracks: 0 } }, [api + '/tracks?index=0&limit=100']: { body: { data: [], total: 0 } } })
  assert.deepEqual(read(empty, 'https://www.deezer.com/playlist/7').tracks, [])
})
