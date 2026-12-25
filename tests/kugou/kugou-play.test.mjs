import assert from 'node:assert/strict'
import test from 'node:test'
import { failure, md5 } from './host.mjs'
import { ACCOUNT, DFID, load, samples, sealKRC } from './kugou-host.mjs'

const ref = { type: 'track', id: '32155307' }
const H = ['a', 'b', 'c', 'd'].map(letter => letter.repeat(32))
const hint = (more = {}) => JSON.stringify({ h: H, s: [100, 200, 300, 400], p: [10, 10, 10, 10], b: 9, d: 200000, ...more })
const FREE = { p: [0, 0, 0, 0] }, LOGIN = { credential: ACCOUNT }
const URL = '/v5/url', denied = (...why) => ({ status: 2, fail_process: why, priv_status: 0 })
const granted = (ext = 'mp3') => ({ ...samples.playfree, extName: ext, fileSize: 1000 })

// play 模拟取地址：allow 是给得出的音质，没有写的按 no 回答。
function play(allow, args = {}, options = {}, no = denied('pkg', 'buy')) {
  const asked = []
  const plugin = load({ ...options, routes: { '/kmr/v2/audio': samples.audio, '/v2/get_res_privilege/lite': samples.priv, [URL]: request => {
    const { quality, IsFreePart, hash, key, mid, userid } = request.query
    assert.equal(key, md5(hash + '57ae12eb6890223e355ccfcb74edf70d1005' + mid + (userid || 0)))
    assert.equal(request.query.dfid, DFID)
    asked.push(quality + (IsFreePart === '1' ? ':试听' : ''))
    if (IsFreePart === '1') return samples.playtry
    return allow[quality] || no
  }, ...options.routes } })
  return { result: plugin.music('resolve', { ref, tier: 'lossless', hint: hint(), ...args }), asked, plugin }
}
const keys = result => result.variants.map(variant => variant.key)

test('有会员：只问想要的那一档，一个请求', () => {
  const { result, asked, plugin } = play({ flac: granted('flac') }, {}, LOGIN)
  assert.deepEqual([keys(result), asked], [['flac'], ['flac']])
  assert.equal(plugin.requests.length, 1)
  assert.equal(plugin.requests[0].query.token, ACCOUNT.token)
  const [best] = result.variants
  assert.match(best.url, /^https:\/\//)
  assert.deepEqual([best.media.container, best.media.size, best.delivery.direct], ['flac', 1000, false])
  assert.deepEqual(result.available.map(item => item.key), ['flac', 'mp3_320', 'mp3_128'])
  assert.equal(result.denied, undefined)
})

test('不超过想要的档位，没有更低的就给最低的', () => {
  const all = { high: granted('flac'), flac: granted('flac'), 320: granted(), 128: granted() }
  for (const [tier, key] of [['spatial', 'hires'], ['hires', 'hires'], ['lossless', 'flac'], ['high', 'mp3_320'], ['standard', 'mp3_128'], ['low', 'mp3_128']]) assert.deepEqual(keys(play(all, { tier }, LOGIN).result), [key], tier)
  assert.deepEqual(keys(play(all, { exclude: ['flac'] }, LOGIN).result), ['mp3_320'])
  assert.deepEqual(keys(play({ 320: granted() }, { tier: 'low', hint: hint({ h: ['', H[1], H[2], H[3]] }) }, LOGIN).result), ['mp3_320'])
})

test('没有权限时往下找：Hi-Res 试无损，无损直接到 128k', () => {
  const hires = play({ flac: granted('flac') }, { tier: 'hires' }, LOGIN)
  assert.deepEqual([keys(hires.result), hires.asked], [['flac'], ['high', 'flac']])
  const low = play({ 128: granted() }, { hint: hint(FREE) }, LOGIN)
  assert.deepEqual([keys(low.result), low.asked], [['mp3_128'], ['flac', '128']])
})

test('加密的格式不给', () => {
  for (const ext of ['kgm', 'mflac', 'kgma', '']) {
    const { result } = play({ flac: granted(ext), 128: granted() }, {}, LOGIN)
    assert.deepEqual(keys(result), ['mp3_128'], ext)
  }
})

test('没登录：会员歌不去问，直接给试听；免费歌按标着的给', () => {
  const member = play({})
  assert.deepEqual([keys(member.result), member.asked, member.result.denied.reason], [['preview'], ['128:试听'], 'account'])
  const [preview] = member.result.variants
  assert.deepEqual(preview.preview, { startMs: 0, durationMs: 60000 })
  assert.deepEqual([preview.media.size, preview.media.durationMs, preview.cache], [960126, 60000, undefined], '大小是试听那一段的')
  assert.deepEqual(keys(play({ flac: granted('flac') }, { hint: hint(FREE) }).result), ['flac'])
  const eight = play({ 128: granted() }, { hint: hint({ p: [8, 10, 10, 10] }) })
  assert.deepEqual([keys(eight.result), eight.asked], [['mp3_128'], ['128']])
  assert.deepEqual(eight.result.available.map(item => item.key), ['mp3_128'])
})

test('原因说清楚', () => {
  assert.equal(play({}, {}, LOGIN).result.denied.reason, 'vip')
  assert.equal(play({}, {}, LOGIN, denied('buy')).result.denied.reason, 'purchase')
  assert.equal(play({}, {}, LOGIN, denied()).result.denied.reason, 'other')
  assert.equal(play({}, { exclude: ['hires', 'flac', 'mp3_320', 'mp3_128', 'preview'] }, LOGIN).result.denied.reason, 'other')
  assert.throws(() => play({}, {}, LOGIN, { status: 2, error_code: 20018 }), { code: 'auth_expired' })
})

test('没有 hint 或文件换了编号：查一次新的', () => {
  const fresh = play({ 128: granted() }, { hint: undefined, tier: 'standard' }, LOGIN)
  assert.ok(JSON.parse(fresh.result.hint).h[0].startsWith('c41e80a1'))
  assert.equal(fresh.plugin.requests.length, 3)
  const routes = { [URL]: request => request.query.hash === H[0] ? samples.playbad : granted() }
  const stale = play({}, { tier: 'standard' }, { ...LOGIN, routes })
  assert.deepEqual(keys(stale.result), ['mp3_128'])
  assert.ok(stale.result.hint)
  const gone = play({}, { tier: 'standard' }, { ...LOGIN, routes: { [URL]: samples.playbad } })
  assert.deepEqual([gone.result.variants, gone.result.denied.reason], [[], 'removed'])
  assert.throws(() => play({}, { hint: '' }, { routes: { '/kmr/v2/audio': { status: 1, data: [{}] } } }), { code: 'not_found' })
})

const lyric = (content, more = {}) => load({ routes: { '/search': { status: 200, body: { status: 200, errcode: 200, candidates: [{ id: '1', accesskey: 'K', krctype: 1, contenttype: 0, duration: 200000, ...more }] } }, '/download': { status: 200, body: { status: 200, error_code: 0, fmt: 'krc', content: sealKRC(content) } } } })
test('逐字歌词：时间从歌曲开头算，带翻译和罗马音', () => {
  const language = Buffer.from(JSON.stringify({ version: 1, content: [{ type: 0, lyricContent: [['a ', 'i '], ['u ']] }, { type: 1, lyricContent: [['爱'], ['']] }] })).toString('base64')
  const { documents } = lyric(`[ti:假歌]\r\n[language:${language}]\r\n[1000,500]<0,200,0>あ<200,300,0>い\r\n[2000,400]<0,400,0>う\r\n`).music('lyrics', { ref, hint: hint() })
  assert.deepEqual(documents.map(doc => [doc.role, doc.lang, doc.timing]), [['original', 'ja', 'word'], ['romanization', 'ja-Latn', 'line'], ['translation', 'zh', 'line']])
  assert.deepEqual(documents[0].lines[0], { startMs: 1000, endMs: 1500, text: 'あい', words: [{ startMs: 1000, durationMs: 200, text: 'あ' }, { startMs: 1200, durationMs: 300, text: 'い' }] })
  assert.deepEqual(documents[1].lines.map(line => line.text), ['a i', 'u'])
  assert.deepEqual(documents[2].lines, [{ startMs: 1000, endMs: 1500, text: '爱' }], '没有翻译的行不要')
})
test('纯音乐、没有歌词、挑时长对得上的', () => {
  assert.deepEqual(lyric('[0,2000]<0,1000,0>纯<1000,500,0>音<1500,500,0>乐，请欣赏').music('lyrics', { ref, hint: hint() }), { documents: [], instrumental: true })
  assert.deepEqual(load({ routes: { '/search': { status: 200, body: { errcode: 200, candidates: [] } } } }).music('lyrics', { ref, hint: hint() }), { documents: [] })
  assert.equal(load().evaluate("pickLyric([{ id: 1, accesskey: 'a', duration: 90000 }, { id: 2, accesskey: 'b', duration: 201000 }], 200000).id"), 2)
  assert.equal(failure(() => load({ routes: { '/search': { errcode: 200, candidates: [{ id: 1, accesskey: 'a', krctype: 1 }] }, '/download': { fmt: 'krc', content: 'AAAAAAAA' } } }).music('lyrics', { ref, hint: hint() })).code, 'unavailable')
})
