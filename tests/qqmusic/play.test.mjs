import assert from 'node:assert/strict'
import test from 'node:test'
import { ACCOUNT, load, upstream } from './host.mjs'

const ref = { type: 'track', id: '003aAYrm3GE0Ac' }
const MEDIA = '0020wJDo3cx0j3', TRY = '0643ANK71H36gh'
const hint = (more = {}) => JSON.stringify({ i: 449205, m: MEDIA, s: [26012257, 19518494, 8941053, 8990532, 5136737, 3576668, 2743154, 1370511], v: TRY, b: [53951, 77968], d: 223000, a: 'free', ...more })
const PAID = { a: 'vip' }
const info = pay => ({ CgiGetTrackInfo: { code: 0, data: { tracks: [{ ...upstream.CgiGetTrackInfo.data.tracks[0], pay, action: { switch: 0x171f70f } }] } } })
const VIP = info({ pay_play: 1, pay_month: 1 })

// vkey 模拟取地址的接口：granted 是能拿到的前缀，field 是地址放在哪个字段。
const vkey = (granted, { field = 'purl', denied = 104003 } = {}) => param => ({ code: 0, data: {
  expiration: 7200, midurlinfo: param.filename.map((filename, i) => {
    const ok = granted.includes(filename.slice(0, 4))
    return { songmid: param.songmid[i], filename, result: ok ? 0 : denied, purl: '', wifiurl: '', ...(ok ? { [field]: filename + '?guid=g&vkey=v&uin=1' } : {}) }
  }),
} })
const ALL = ['F000', 'O801', 'M800', 'O800', 'O600', 'M500', 'C400', 'C200', 'RS02']
const LOGIN = { credential: ACCOUNT }
const keys = result => result.variants.map(variant => variant.key)
function resolve(granted, args = {}, options = LOGIN, more) {
  const plugin = load({ ...options, gateway: { UrlGetVkey: vkey(granted, more), GetLoginUserInfo: { code: 0, data: { info: {} } }, ...options.gateway } })
  return { result: plugin.music('resolve', { ref, tier: 'lossless', hint: hint(), ...args }), plugin }
}

test('会员：有 hint 时一个请求拿到全部档位，从好到差', () => {
  const { result, plugin } = resolve(ALL)
  assert.equal(plugin.requests.length, 1)
  assert.deepEqual(keys(result), ['flac', 'ogg_640', 'mp3_320', 'ogg_320'])
  assert.equal(result.available.length, 8)
  assert.equal(result.denied, undefined)
  const [best] = result.variants
  assert.equal(best.url, `https://isure.stream.qqmusic.qq.com/F000${MEDIA}.flac?guid=g&vkey=v&uin=1`)
  assert.equal(best.media.size, 26012257)
  assert.equal(best.delivery.direct, false, '地址里有 QQ 号，不能直接给播放器')
  assert.ok(best.expiresAt > Date.now() + 7000e3)
  assert.equal(plugin.asked()[0].req.param.songtype.at(-1), 1, '试听的类型是 1')
})

test('不超过想要的档位', () => {
  assert.deepEqual(keys(resolve(ALL, { tier: 'high' }).result), ['ogg_640', 'mp3_320', 'ogg_320', 'ogg_192'])
  assert.deepEqual(keys(resolve(ALL, { tier: 'standard' }).result), ['ogg_192', 'mp3_128', 'aac_96', 'aac_48'])
  assert.deepEqual(keys(resolve(ALL, { tier: 'low' }).result), ['aac_96', 'aac_48'])
  assert.deepEqual(keys(resolve(ALL, { tier: 'hires' }).result)[0], 'flac')
  assert.deepEqual(keys(resolve(['F000', 'M800'], { tier: 'low' }).result), ['mp3_320'], '没有更低的就给高一档里最低的')
})

test('排除试过失败的', () => {
  assert.deepEqual(keys(resolve(ALL, { exclude: ['flac', 'ogg_640'] }).result), ['mp3_320', 'ogg_320', 'ogg_192', 'mp3_128'])
})

test('单曲没有的档位不问', () => {
  const { plugin } = resolve(ALL, { hint: hint({ s: [0, 0, 0, 0, 0, 3576668, 0, 0] }) })
  assert.deepEqual(plugin.asked()[0].req.param.filename, [`M500${MEDIA}.mp3`, `RS02${TRY}.mp3`])
})

test('付费歌没有权限：只给试听，不用 OGG 640k 的漏洞', () => {
  for (const options of [{}, LOGIN]) {
    const { result } = resolve(['O801', 'RS02'], { hint: hint(PAID) }, { ...options, gateway: VIP })
    assert.deepEqual(keys(result), ['preview'])
    assert.deepEqual(result.variants[0].preview, { startMs: 53951, durationMs: 24017 })
    assert.deepEqual(result.available, [])
    assert.equal(result.denied.reason, options === LOGIN ? 'vip' : 'account')
  }
})

test('账号有权限时 OGG 640k 是普通档位；只剩它时不算，不管标没标付费', () => {
  assert.ok(keys(resolve(ALL, { hint: hint(PAID) }).result).includes('ogg_640'))
  assert.ok(keys(resolve(ALL).result).includes('ogg_640'))
  assert.deepEqual(keys(resolve(['O801']).result), [])
})

test('要单独购买的说清楚', () => {
  assert.equal(resolve([], {}, { ...LOGIN, gateway: info({ pay_play: 1, pay_month: 0 }) }).result.denied.reason, 'purchase')
  assert.equal(resolve([], { hint: hint({ a: undefined }) }, { ...LOGIN, gateway: VIP }).result.denied.reason, 'vip', '匿名时留下的 hint 不知道要会员，用账号重新查')
  assert.equal(resolve([]).result.denied.reason, 'other')
  assert.deepEqual(resolve([]).result.variants, [])
})

test('匿名：地址在另一个字段里，不带账号', () => {
  const { result, plugin } = resolve(['M500', 'RS02'], { tier: 'high' }, {}, { field: 'wifiurl' })
  assert.deepEqual(keys(result), ['mp3_128'])
  assert.equal(plugin.requests[0].headers.Cookie, undefined)
})

test('登录过期时上游什么都不给，要认出来', () => {
  const options = { ...LOGIN, gateway: { GetLoginUserInfo: { code: 1000 } } }
  assert.throws(() => resolve([], {}, options), { code: 'auth_expired' })
})

test('没有 hint 时查一次，并把新的带回来', () => {
  const { result, plugin } = resolve(ALL, { hint: undefined })
  assert.equal(plugin.requests.length, 2)
  assert.equal(JSON.parse(result.hint).m, MEDIA)
  assert.deepEqual(keys(resolve(ALL, { hint: '不是 JSON' }).result)[0], 'flac')
})

test('hint 里的媒体编号过时了，重新查一次再问', () => {
  const fresh = vkey(ALL), stale = vkey([], { denied: 101404 })
  const plugin = load({ ...LOGIN, gateway: { UrlGetVkey: (param) => (param.filename[0].includes(MEDIA) ? fresh : stale)(param) } })
  const result = plugin.music('resolve', { ref, tier: 'lossless', hint: hint({ m: 'old' }) })
  assert.equal(keys(result)[0], 'flac')
  assert.equal(JSON.parse(result.hint).m, MEDIA)
})

test('试听的起止和实际给的文件一致', () => {
  const file = { media_mid: 'm', size_128mp3: 1, b_30s: 0, e_30s: 60000, try_begin: 70881, try_end: 113988 }
  assert.deepEqual(JSON.parse(load().evaluate(`hintOf(${JSON.stringify({ id: 1, file })})`)).b, [0, 60000])
})

test('歌曲下架', () => {
  const gone = { CgiGetTrackInfo: { code: 0, data: { tracks: [] } } }
  assert.throws(() => resolve([], { hint: undefined }, { ...LOGIN, gateway: gone }), { code: 'not_found' })
  const result = resolve([], {}, LOGIN, { denied: 101404 }).result
  assert.equal(result.denied.reason, 'removed')
  assert.ok(upstream.CgiGetTrackInfo)
})
