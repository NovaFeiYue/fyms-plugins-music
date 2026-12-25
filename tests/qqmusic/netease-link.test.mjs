import assert from 'node:assert/strict'
import test from 'node:test'
import { failure, load } from './host.mjs'

const IDS = Array.from({ length: 450 }, (_, i) => i + 1)
const reply = request => {
  const { url } = request, form = new URLSearchParams(request.body)
  if (url === 'https://163cn.tv/good') return { status: 302, headers: { Location: 'https://y.music.163.com/m/playlist?id=7&userid=1' } }
  if (url === 'https://163cn.tv/bad') return { status: 302, headers: { Location: 'http://10.0.0.1/playlist?id=7' } }
  if (url.endsWith('/api/v6/playlist/detail')) {
    if (form.get('id') === '404') return { body: '{"code":404,"message":"歌单不存在"}' }
    return { body: JSON.stringify({ code: 200, playlist: { name: '示例歌单', creator: { nickname: '示例用户' }, coverImgUrl: 'http://p1.music.126.net/x.jpg', trackIds: IDS.map(id => ({ id })), tracks: [] } }) }
  }
  if (url.endsWith('/api/v3/song/detail')) {
    // 次序打乱，少一首。没有了的歌照真实接口的样子，仍在 privileges 里
    const asked = JSON.parse(form.get('c')), songs = asked.filter(item => item.id !== 3).map(({ id }) => ({ id, name: '歌' + id, ar: [{ name: '甲' }, { name: '乙' }], al: { name: '专辑' }, dt: 1000 * id }))
    return { body: JSON.stringify({ code: 200, songs: songs.reverse(), privileges: asked.map(({ id }) => ({ id })) }) }
  }
}
const open = (options = {}) => load({ name: 'netease-link', reply, ...options })

test('网易云：读歌单，翻页，次序不变', () => {
  const plugin = open()
  const first = plugin.music('parseLink', { url: 'https://music.163.com/#/playlist?id=7' }).list
  assert.deepEqual([first.title, first.owner, first.cover.url, first.total, first.next, first.tracks.length], ['示例歌单', '示例用户', 'https://p1.music.126.net/x.jpg', 450, '100', 99])
  assert.deepEqual(first.tracks[0], { title: '歌1', artists: ['甲', '乙'], album: '专辑', durationMs: 1000 })
  const last = plugin.music('parseLink', { url: 'https://music.163.com/#/playlist?id=7', cursor: '400' }).list
  assert.deepEqual([last.next, last.tracks.length], [undefined, 50])
  assert.equal(plugin.requests.length, 3, '歌单本身只读一次')
})

test('网易云：认链接', () => {
  const plugin = open()
  const total = url => plugin.music('parseLink', { url })?.list.total
  for (const url of ['https://music.163.com/playlist?id=7&uct2=x', 'https://music.163.com/playlist/7/123/?userid=1', 'https://y.music.163.com/m/playlist?app=1&id=7', 'https://music.163.com/#/my/m/music/playlist?id=7', '分享歌单: https://163cn.tv/good (@网易云音乐)']) assert.equal(total(url), 450, url)
  const before = plugin.requests.length
  for (const url of ['https://music.163.com.evil.com/playlist?id=7', 'https://music.163.com/song?id=7', 'https://y.qq.com/n/ryqq/playlist/7', '没有链接', '']) assert.equal(total(url), undefined, url)
  assert.equal(plugin.requests.length, before)
  assert.equal(total('https://163cn.tv/bad'), undefined, '短链接跳到别处不跟')
})

test('网易云：歌单不存在和网站出错分开', () => {
  assert.equal(failure(() => open().music('parseLink', { url: 'https://music.163.com/playlist?id=404' })).code, 'not_found')
  assert.equal(failure(() => open({ reply: () => ({ status: 502, body: '<html>' }) }).music('parseLink', { url: 'https://music.163.com/playlist?id=7' })).code, 'unavailable')
})

test('网易云：回答残缺是暂时取不到，不能让歌单变短', () => {
  const broken = body => failure(() => open({ reply: request => request.url.endsWith('/song/detail') === !body.playlist ? { body: JSON.stringify(body) } : reply(request) }).music('parseLink', { url: 'https://music.163.com/playlist?id=7' })).code
  assert.deepEqual([{ code: 200 }, { code: 200, songs: [], privileges: [] }, { code: 200, playlist: { name: 'x' } }, { code: 200, playlist: { name: 'x', trackIds: [], trackCount: 9 } }].map(broken), Array(4).fill('unavailable'))
})
