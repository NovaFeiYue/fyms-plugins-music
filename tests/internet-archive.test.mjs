import assert from 'node:assert/strict'
import test from 'node:test'
import { failure, load } from './host.mjs'

// 样例都是编的，结构照 2026-12-24 的真实回答。
const mp3 = (name, more) => ({ name: name + '.mp3', source: 'derivative', format: 'VBR MP3', original: name + '.flac', bitrate: '186', length: '04:40', size: '6000000', title: name.toUpperCase(), ...more })
const flac = (name, more) => ({ name: name + '.flac', source: 'original', format: '24bit Flac', length: '280.28', size: '56000000', title: name.toUpperCase(), artist: '录音的人', ...more })
const show = (files, more) => ({ files, metadata: { mediatype: 'etree', title: 'The Band Live at Hall on 2025-09-05', creator: 'The Band', date: '2025-09-05', venue: 'Hall', description: '<div>第一行</div>A &amp; B', collection: ['TheBand', 'etree'], ...more } })
const open = (items, options = {}) => load('internet-archive', { ...options, reply: ({ url }) => {
  const id = (/\/metadata\/(.+)$/.exec(url) || [])[1]
  return id ? { body: items[id] || {} } : { body: { response: { numFound: 250, docs: items.docs || [] } } }
} })
const ref = (id, type = 'album') => ({ type, id })
const tracks = (plugin, id, more) => plugin.data('music.children', { ref: ref(id), relation: 'tracks', limit: 50, ...more })
const query = (plugin, at = 0) => new URL(plugin.requests[at].url).searchParams.get('q')

test('搜索：每个词都要出现在标题或作者里，符号不会变成查询语法', () => {
  const plugin = open({ docs: [
    { identifier: 'a1', title: 'The Band - 碟', creator: 'The Band', date: '1959-01-01T00:00:00Z', mediatype: 'audio', collection: ['78rpm'] },
    { identifier: 'a2', title: 'The Band Live at Hall on 2025-09-05', creator: ['The Band', 'B'], date: '2025-09-05T00:00:00Z', mediatype: 'etree' },
    { identifier: 'x'.repeat(112), title: '太长' }, { identifier: 'a3', title: '无名', date: '0000-01-01T00:00:00Z', mediatype: 'audio' },
  ] })
  const page = plugin.data('music.search', { type: 'album', query: '周璇 st. "Louis": (A OR B)', limit: 100 })
  const words = query(plugin).split(') AND ').slice(-6).join(' ')
  assert.deepEqual([...words.matchAll(/title:"([^"]+)"/g)].map(found => found[1]), ['周璇', 'st', 'louis', 'a', 'or', 'b'])
  assert.match(query(plugin), /^\(\(mediatype:etree\) OR \(mediatype:audio AND collection:netlabels\) OR \(mediatype:audio AND collection:78rpm\)\) AND \(title:/)
  assert.deepEqual(page.items.map(item => [item.ref.id, item.title, item.kind, item.releaseDate]), [['a1', '碟', 'single', '1959'], ['a2', 'Live at Hall on 2025-09-05', 'live', '2025-09-05'], ['a3', '无名', 'album', undefined]])
  assert.deepEqual([page.total, page.next, page.items[1].artists], [250, '2', [{ name: 'The Band' }, { name: 'B' }]])
  assert.deepEqual(plugin.data('music.search', { type: 'album', query: ' "?! ', limit: 5 }), { items: [] })
  assert.equal(plugin.requests.length, 1)
  assert.equal(failure(() => plugin.data('music.search', { type: 'track', query: 'x', limit: 5 })).code, 'unsupported')
})

test('浏览：分类和排序', () => {
  const plugin = open({ docs: [{ identifier: 'a1', title: 't' }] })
  assert.deepEqual(plugin.data('music.browse', { node: 'home', limit: 20 }).sections.map(section => [section.title, section.more.filters.kind]), [['现场录音', 'live'], ['网络厂牌', 'netlabel'], ['78 转老唱片', 'shellac']])
  const page = plugin.data('music.browse', { node: 'albums', limit: 100, cursor: '3', filters: { kind: 'shellac', sort: 'added' } }), sent = new URL(plugin.requests[3].url).searchParams
  assert.deepEqual([sent.get('q'), sent.get('sort[]'), sent.get('page'), page.next], ['mediatype:audio AND collection:78rpm', 'publicdate desc', '3', undefined])
  assert.deepEqual(page.filters.map(filter => filter.value), ['shellac', 'added'])
})

test('一首歌的几种格式归在一起；两张盘的按文件名排；只读一次', () => {
  const plugin = open({ s: show([flac('d2t1', { track: '1' }), mp3('d2t1'), mp3('d1t1', { title: 'Down >', track: '1/2' }), flac('d1t1', { title: 'Down >', track: '1/2' }), { name: 'x.png', format: 'PNG' }, { name: 'd1t1_sample.mp3', format: 'MP3 Sample', original: 'd1t1.flac' }]) })
  const page = tracks(plugin, 's')
  assert.deepEqual(page.items.map(item => [item.title, item.trackNo, item.durationMs, item.tiers]), [['Down', 1, 280000, ['standard', 'hires']], ['D2T1', 2, 280280, ['standard', 'hires']]])
  assert.deepEqual([page.items[0].artists, page.items[0].album.title], [[{ name: 'The Band' }], 'Live at Hall on 2025-09-05'])
  const again = tracks(plugin, 's', { limit: 1, cursor: '1' })
  assert.deepEqual([again.items[0].ref.id, again.items[0].trackNo, again.next], [page.items[1].ref.id, 2, undefined])
  assert.deepEqual(plugin.data('music.get', { ref: page.items[1].ref }), page.items[1])
  assert.equal(plugin.data('music.get', { ref: ref('s') }).description, 'Hall\n第一行\nA & B')
  assert.equal(plugin.requests.length, 1)
})

test('播放：默认放 MP3，打开设置才给无损，不超过要的档位', () => {
  const items = { s: show([flac('a'), mp3('a'), flac('b', { format: 'Flac' }), mp3('b'), flac('目录/c #1')]) }
  const play = (index, tier, config) => { const plugin = open(items, { config }); return plugin.data('music.resolve', { ref: tracks(plugin, 's').items[index].ref, tier }) }
  const keys = got => got.variants.map(one => one.key)
  assert.deepEqual(keys(play(0, 'hires')), ['mp3'])
  assert.deepEqual([keys(play(0, 'hires', { lossless: true })), keys(play(0, 'lossless', { lossless: true })), keys(play(1, 'lossless', { lossless: true }))], [['flac24', 'mp3'], ['mp3'], ['flac', 'mp3']])
  const only = play(2, 'standard')
  assert.deepEqual([keys(only), only.variants[0].url], [['flac24'], 'https://archive.org/download/s/%E7%9B%AE%E5%BD%95/c%20%231.flac'], '只有无损的照样能放')
  assert.deepEqual([play(0, 'high').variants[0].media.bitrate, play(0, 'high').variants[0].cache.store], [186000, 'disk'])
})

test('只许在线听的不缓存，取不到的文件不列出来', () => {
  const plugin = open({
    stream: show([mp3('a', { original: 'a.shn' }), { name: 'a.shn', source: 'original', format: 'Shorten', length: '99', private: 'true' }], { 'access-restricted-item': 'true' }),
    locked: show([flac('a', { private: 'true' }), mp3('a', { private: 'true' })], { mediatype: 'audio' }),
  })
  const [song] = tracks(plugin, 'stream').items
  assert.equal(song.durationMs, 280000, '用能放的那份的时长')
  assert.equal(plugin.data('music.resolve', { ref: song.ref, tier: 'high' }).variants[0].cache, undefined)
  assert.deepEqual(tracks(plugin, 'locked').items, [])
  assert.equal(plugin.data('music.parseLink', { url: 'https://archive.org/details/locked' }), null)
})

test('没有码率时按大小算；没有歌名时用文件名；多位作者拆开', () => {
  const plugin = open({ n: { files: [
    { name: '01 - 夜_航.mp3', source: 'original', format: 'VBR MP3', length: '200', size: '8000000', artist: '甲;乙' }, { name: '02 B.mp3', source: 'original', format: '64Kbps MP3', length: '100', title: 'B (restored)', size: '1' },
  ], metadata: { mediatype: 'audio', title: '碟', creator: ['甲', '丙'], collection: ['netlabels'] } } })
  const [a, b] = tracks(plugin, 'n').items
  assert.deepEqual([a.title, a.artists, a.tiers, b.title, b.artists, b.tiers], ['夜 航', [{ name: '甲' }, { name: '乙' }], ['high'], 'B', [{ name: '甲' }, { name: '丙' }], ['low']])
})

test('没有了、出故障、链接', () => {
  const plugin = open({ s: show([mp3('a')]), movie: show([mp3('a')], { mediatype: 'movies' }) })
  assert.equal(failure(() => plugin.data('music.get', { ref: ref('none') })).code, 'not_found')
  assert.equal(failure(() => plugin.data('music.get', { ref: ref('s/0000000000000000', 'track') })).code, 'not_found')
  assert.equal(failure(() => load('internet-archive', { reply: () => ({ status: 503, body: 'busy' }) }).data('music.get', { ref: ref('s') })).code, 'unavailable')
  const link = url => plugin.data('music.parseLink', { url })
  assert.deepEqual(link('https://www.archive.org/details/s?tab=1').ref, ref('s'))
  assert.deepEqual([link('https://archive.org/details/movie'), link('https://archive.org/details/none'), link('https://archive.org/about')], [null, null, null])
})

test('少了文件列表是暂时取不到，不存，里面的歌不算没有了', () => {
  const whole = show([mp3('a')])
  for (const { files, ...rest } of [{ ...whole }, { ...whole, rest: 1 }]) for (const answer of [rest, { ...rest, files: [], files_count: 3 }, { files }]) {
    const plugin = open({ s: answer })
    for (const one of [ref('s'), ref('s/0000000000000000', 'track')]) assert.equal(failure(() => plugin.data('music.get', { ref: one })).code, 'unavailable')
    assert.equal(plugin.store.size, 0)
  }
})
