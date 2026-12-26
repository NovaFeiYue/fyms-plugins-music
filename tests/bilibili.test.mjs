// node --test tests/bilibili.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import vm from 'node:vm'

const source = readFileSync(new URL('../plugins/bilibili/main.js', import.meta.url), 'utf8')
const bv = 'BV1234567890'
const owner = { name: '小林', mid: 42 }
const row = { owner, bvid: bv, title: '合辑', pages: [
  { cid: 101, page: 1, duration: 120, part: '小林 - 新雨' },
  { cid: 99, page: 2, duration: 200, part: '冬夜' },
] }

function setup(answer = () => assert.fail('不应联网')) {
  const data = new Map([['visitor', 'anonymous'], ['wbi', 'test']])
  const ctx = vm.createContext({
    store: { get: k => data.get(k), set: (k, v) => data.set(k, v), delete: k => data.delete(k) },
    definePlugin: plugin => { ctx.music = plugin.music },
    crypto: { md5: s => createHash('md5').update(s).digest('hex') },
    http: { fetch: (target, opts) => {
      const value = answer(new URL(target), opts)
      if (value.status) return value
      return { status: 200, body: JSON.stringify({ code: 0, data: value }) }
    } },
  })
  vm.runInContext(source, ctx)
  return ctx
}

test('拆标题和演唱者，保留不确定的原标题和上传者编号', () => {
  const { track } = setup()
  for (const [title, song, artist] of [
    ['【官方MV】小林《清晨》', '清晨', '小林'],
    ['歌手甲 - <em class="keyword">新雨</em> (Live)', '新雨', '歌手甲'],
    ['《回家》— 甲', '回家', '甲'],
    ['小林-归去', '归去', '小林'],
    ['【翻唱】甲 - 故事', '【翻唱】甲 - 故事', '小林'],
    ['《甲》《乙》合集', '《甲》《乙》合集', '小林'],
    ['今晚听什么？', '今晚听什么？', '小林'],
    ['Singer - Alive', 'Alive', 'Singer'],
  ]) {
    const item = track({ ...row, title })
    assert.equal(item.title, song)
    assert.equal(item.artists[0].name, artist)
    assert.equal(item.artists[0].id, artist === '小林' ? '42' : undefined)
  }
})

test('分 P 用 cid 定位，分页不重叠，指定 p 只取这一首', () => {
  let count = 0
  const { music } = setup(() => { count++; return row })
  const url = 'https://www.bilibili.com/video/' + bv
  const ref = music.parseLink({ url }).data.ref
  const first = music.children({ ref, relation: 'tracks', limit: 1 }).data
  const second = music.children({ ref, relation: 'tracks', limit: 1, cursor: first.next }).data
  assert.equal(first.items[0].ref.id, bv + '.101')
  assert.equal(second.items[0].ref.id, bv + '.99')
  assert.equal(second.items[0].durationMs, 200000)
  assert.equal(second.next, undefined)
  const song = music.parseLink({ url: url + '?p=2' }).data
  assert.equal(music.get(song).data.title, '冬夜')
  assert.throws(() => music.get({ ref: { type: 'track', id: bv + '.88' } }), { code: 'not_found' })
  assert.equal(count, 1)
})

test('短链只读一次跳转，收藏夹和新旧合集链接都认，拒绝陌生域名', () => {
  const { music } = setup((url, opts) => {
    assert.equal(url.hostname, 'b23.tv')
    assert.equal(opts.redirect, 'manual')
    return { status: 302, headers: { Location: 'https://www.bilibili.com/medialist/play/ml123' } }
  })
  const link = url => music.parseLink({ url }).data?.ref.id
  assert.equal(link('https://b23.tv/abc'), 'fav.123')
  assert.equal(link('https://space.bilibili.com/123/favlist?fid=456&ftype=create'), 'fav.456')
  assert.equal(link('https://space.bilibili.com/123/lists/456?type=season'), 'season.456')
  assert.equal(link('https://space.bilibili.com/123/channel/collectiondetail?sid=456'), 'season.456')
  assert.equal(link('https://space.bilibili.com/123/lists/456?type=series'), undefined)
  assert.equal(link('https://www.bilibili.com.example.com/video/' + bv), undefined)
})

test('搜索共用同一页，按上传者编号筛选，不把同名者的歌算进来', () => {
  let count = 0
  const { music } = setup(url => {
    if (url.pathname.endsWith('/card')) return { card: owner }
    assert.equal(url.searchParams.get('tids'), '3')
    assert.ok(url.searchParams.get('w_rid'))
    count++
    return { numPages: 2, result: [42, 43].map((mid, i) => ({ mid, author: '小林', bvid: i ? 'BV1234567891' : bv, title: '合集中' + i, duration: '3:02' })) }
  })
  const found = music.searchAll({ query: '小林', limit: 10 }).data
  assert.equal(found.artists.length, 2)
  assert.equal(found.tracks[0].durationMs, 182000)
  const result = music.children({ ref: found.artists[0].ref, relation: 'tracks', limit: 10 }).data
  assert.equal(result.items.length, 1)
  assert.equal(result.next, '2.0')
  assert.equal(count, 1)
})

test('限流后不重试，保留 Retry-After，不妨碍其他接口', () => {
  for (const refusal of [{ status: 429, headers: { 'Retry-After': '93' } }, { status: 412 }, { status: 200, body: '{"code":-352}' }]) {
    let count = 0
    const { music } = setup(url => {
      if (url.pathname.endsWith('/view')) return row
      count++
      return refusal
    })
    for (let i = 0; i < 2; i++) {
      assert.throws(() => music.search({ query: '小林', type: 'track' }), e => e.code === 'rate_limited' && e.retryAfterMs >= 92000 && e.notAsked)
    }
    assert.equal(count, 1)
    assert.equal(music.get({ ref: { type: 'playlist', id: bv } }).data.trackCount, 2)
  }
})

test('匿名只选三档 AAC，按上限和排除列表取地址，不把标识交给音频服务器', () => {
  const { music } = setup(url => {
    assert.equal(url.searchParams.get('cid'), '99')
    const audio = [30216, 30251, 30232, 30280].map(id => ({
      id, bandwidth: 110000, baseUrl: 'https://a.bilivideo.com/audio?deadline=4000000000', backupUrl: ['https://b.akamaized.net/audio'],
    }))
    return { dash: { audio } }
  })
  const play = (tier, exclude) => music.resolve({ ref: { type: 'track', id: bv + '.99' }, tier, exclude }).data
  const full = play('lossless')
  assert.equal(full.available.length, 3)
  assert.equal(full.variants.map(v => v.key).join(), '30280,30232,30216')
  assert.equal(full.variants[0].expiresAt, 4000000000000)
  assert.equal(full.variants[0].headers.Cookie, undefined)
  assert.equal(full.variants[0].headers.Range, 'bytes=0-')
  assert.equal(play('low').variants.length, 1)
  assert.equal(play('standard', ['30232']).variants[0].key, '30232.1')
})

test('首次访问允许标识带等号，拒绝额外的 Cookie', () => {
  for (const valid of [true, false]) {
    const ctx = setup((url, opts) => {
      if (url.pathname.endsWith('/spi')) return { b_3: 'a', b_4: valid ? 'b=' : 'b;c' }
      assert.equal(opts.headers.Cookie, 'buvid3=a; buvid4=b=')
      return row
    })
    ctx.store.delete('visitor')
    const get = () => ctx.music.get({ ref: { type: 'playlist', id: bv } })
    if (valid) assert.equal(get().data.trackCount, 2)
    else assert.throws(get, { code: 'unavailable' })
  }
})

test('收藏夹跳过失效项，翻到下一页仍按上游页码', () => {
  const { music } = setup(url => {
    const first = url.searchParams.get('pn') === '1'
    return {
      info: { title: '收藏', media_count: 21 },
      medias: [...Array(first ? 19 : 0).fill({ ...row, type: 2, attr: 1 }), { ...row, type: 2, bvid: first ? bv : 'BV1234567891' }],
      has_more: first,
    }
  })
  const q = { ref: { type: 'playlist', id: 'fav.999' }, relation: 'tracks', limit: 200 }
  const first = music.children(q).data
  assert.equal(first.items.length, 1)
  assert.equal(first.next, '2.0')
  const second = music.children({ ...q, cursor: first.next }).data
  assert.equal(second.items[0].ref.id, 'BV1234567891')
  assert.equal(second.next, undefined)
})

test('收藏夹和合集缺页、短页不能当成已经读完', () => {
  const page = (id, data, cursor = '2.0') => setup(() => data).music.children({ ref: { type: 'playlist', id }, relation: 'tracks', cursor })
  for (const rows of [undefined, null, [], [row]]) {
    assert.throws(() => page('fav.999', { info: { title: '收藏', media_count: 25 }, medias: rows, has_more: false }), { code: 'unavailable' })
    assert.throws(() => page('season.999', { meta: { name: '合集', mid: 1, total: 25 }, archives: rows }), { code: 'unavailable' })
  }
  assert.throws(() => page('fav.999', { info: { title: '收藏', media_count: 0 }, medias: [], has_more: true }, ''), { code: 'unavailable' })
  assert.equal(page('fav.999', { info: { title: '收藏', media_count: 0 }, medias: [] }, '').data.items.length, 0)
})

test('热歌榜不依赖年份顺序，优先 MV，缺少 MV 时使用关联视频', () => {
  const { music } = setup(url => {
    if (url.pathname.endsWith('/all_period')) return { list: { 2020: [{ ID: 4, publish_time: 10 }], 2021: [{ ID: 3, publish_time: 20 }] } }
    assert.equal(url.searchParams.get('list_id'), '3')
    return { list: [
      { music_title: '蓝', singer: '甲、乙', mv_bvid: bv, creation_bvid: 'BV1000000000', rank: 1 },
      { music_title: '红', singer: '丙', creation_bvid: 'BV1000000001', rank: 2 },
    ] }
  })
  const songs = music.children({ ref: { type: 'chart', id: 'hot' }, relation: 'tracks' }).data.items
  assert.equal(songs[0].ref.id, bv)
  assert.equal(songs[0].artists.length, 2)
  assert.equal(songs[1].ref.id, 'BV1000000001')
})
