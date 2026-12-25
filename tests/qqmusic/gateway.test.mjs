import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'
import { ACCOUNT, expectedSign, failure, load, manifest, upstream } from './host.mjs'

const ref = { type: 'track', id: '003aAYrm3GE0Ac' }
const Q36 = 'a'.repeat(36)
const qimeiReply = request => request.url.includes('api.tencentmusic.com') ? { body: JSON.stringify({ code: 0, data: JSON.stringify({ code: 0, data: { q16: 'b'.repeat(32), q36: Q36 } }) }) } : null

test('签名：固定向量', () => {
  const plugin = load()
  const body = JSON.stringify({ comm: { ct: '24' }, req_0: { module: 'a', method: 'b', param: { query: '稻香' } } })
  assert.equal(plugin.evaluate(`sign(${JSON.stringify(body)})`), expectedSign(body))
  assert.match(expectedSign(body), /^zzc[0-9a-z]+$/)
  assert.equal(plugin.evaluate("hash33('fake')"), 3774839)
  assert.equal(plugin.evaluate("hash33('', 5381)"), 5381)
})

test('搜索编号是整数文字，不会变成科学计数法', () => {
  const plugin = load()
  for (let i = 0; i < 50; i++) assert.match(plugin.evaluate('searchID()'), /^[1-9]\d{16,18}$/)
})

test('匿名请求不带账号，登录请求带 Cookie 和校验数', () => {
  const anonymous = load()
  anonymous.music('hot')
  assert.equal(anonymous.requests[0].headers.Cookie, undefined)
  assert.equal(anonymous.asked()[0].comm.uin, '0')
  const signed = load({ credential: ACCOUNT, gateway: { IsSongFanByMid: { code: 0, data: { m_fan: { [ref.id]: true } } } } })
  assert.deepEqual(signed.music('isFavorite', { items: [{ ref }] }), { ids: [ref.id] })
  const { headers } = signed.requests[0], { comm } = signed.asked()[0]
  assert.equal(headers.Cookie, `uin=${ACCOUNT.musicid}; qm_keyst=${ACCOUNT.musickey}; qqmusic_key=${ACCOUNT.musickey}; tmeLoginType=2`)
  assert.equal(comm.uin, ACCOUNT.musicid)
  assert.notEqual(comm.g_tk, 5381)
})

test('设备信息每份配置固定，配置之间不同；粘贴的优先', () => {
  const guid = options => load(options).evaluate(`call = { instanceId: '${options.instanceId}' }; device().guid`)
  assert.equal(guid({ instanceId: 'a' }), guid({ instanceId: 'a' }))
  assert.notEqual(guid({ instanceId: 'a' }), guid({ instanceId: 'b' }))
  const given = '0'.repeat(32)
  assert.equal(guid({ instanceId: 'a', credential: { ...ACCOUNT, device: { guid: given } } }), given)
  const imei = load().evaluate('device().imei')
  assert.match(imei, /^\d{15}$/)
  const sum = [...imei].reduce((total, digit, i) => { const value = i % 2 ? digit * 2 : +digit; return total + (value > 9 ? value - 9 : value) }, 0)
  assert.equal(sum % 10, 0, 'IMEI 的校验位')
})

test('RSA 加密能用私钥解开', () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 1024 })
  const modulus = Buffer.from(publicKey.export({ format: 'jwk' }).n, 'base64url').toString('hex')
  const plugin = load({ patch: code => code.replace(/QIMEI_RSA_MODULUS = '[0-9a-f]+'/, `QIMEI_RSA_MODULUS = '${modulus}'`) })
  const sealed = Buffer.from(plugin.evaluate("bytes.toHex(rsaEncrypt(bytes.fromText('0123456789abcdef')))"), 'hex')
  assert.equal(sealed.length, 128)
  const block = crypto.privateDecrypt({ key: privateKey, padding: crypto.constants.RSA_NO_PADDING }, sealed)
  assert.deepEqual([...block.subarray(0, 2)], [0, 2])
  const end = block.indexOf(0, 2)
  assert.ok(end >= 10)
  assert.equal(block.subarray(end + 1).toString(), '0123456789abcdef')
})

test('App 身份：先申请设备标识，存起来反复用', () => {
  const store = new Map()
  const args = { ref: { type: 'artist', id: '0025NhlN2yWrP4' }, relation: 'tracks', limit: 5, filters: { role: 'song_composing' } }
  const first = load({ store, reply: qimeiReply })
  const page = first.music('children', args)
  assert.ok(page.items.length > 0)
  assert.equal(page.filters[0].value, 'song_composing')
  assert.equal(first.asked()[0].comm.QIMEI36, Q36)
  assert.equal(first.asked()[0].comm.ct, '11')
  assert.equal(first.requests[1].headers['User-Agent'].startsWith('QQMusic '), true)
  const sent = JSON.parse(first.requests[0].body).qimeiParams
  assert.equal(sent.sign, crypto.createHash('md5').update(sent.key + sent.params + sent.time + '000' + sent.nonce + 'ZdJqM15EeO2zWc08' + sent.extra).digest('hex'))
  const second = load({ store })
  second.music('children', args)
  assert.equal(second.requests.length, 1, '第二次不用再申请')
})

test('设备标识不被承认时换一个再试一次', () => {
  let n = 0
  const store = new Map([['qimei', JSON.stringify({ q36: 'c'.repeat(36), guid: load().evaluate("call = { instanceId: 'i-1' }; device().guid"), at: Date.now() })]])
  const plugin = load({ store, reply: qimeiReply, gateway: { GetHomepageTabDetail: () => n++ ? upstream.GetHomepageTabDetail : { code: 104403, data: null } } })
  plugin.music('children', { ref: { type: 'artist', id: 'x' }, relation: 'tracks', limit: 5, filters: { role: 'song_lyric' } })
  assert.deepEqual(plugin.asked().map(body => body.comm.QIMEI36[0]), ['c', 'a'])
})

test('搜索被风控：先换 App 身份，都不行才冷却，不影响播放', () => {
  const store = new Map()
  const risky = (param, comm) => comm.ct === '11' ? upstream['DoSearchForQQMusicMobile:0'] : { code: 2001, data: { feedbackURL: 'x' } }
  const saved = load({ store, reply: qimeiReply, gateway: { DoSearchForQQMusicMobile: risky } }).music('search', { query: '稻香', type: 'track', limit: 3 })
  assert.equal(saved.items.length, 3)

  const blocked = load({ store: new Map(), reply: qimeiReply, gateway: { DoSearchForQQMusicMobile: { code: 2001 } } })
  const error = failure(() => blocked.music('search', { query: '稻香', type: 'track', limit: 3 }))
  assert.equal(error.code, 'rate_limited')
  assert.equal(error.notAsked, true)
  assert.ok(error.retryAfterMs > 60000)
  const again = load({ store: blocked.store })
  assert.equal(failure(() => again.music('search', { query: '别的', type: 'track', limit: 3 })).code, 'rate_limited')
  assert.equal(again.requests.length, 0, '冷却时不再去问')
  assert.ok(again.music('hot').items.length, '别的请求照常')
})

test('带账号的请求被拦，不影响匿名浏览', () => {
  const store = new Map()
  const plugin = load({ store, credential: ACCOUNT, gateway: { IsSongFanByMid: { code: 2001 } } })
  assert.equal(failure(() => plugin.music('isFavorite', { items: [{ ref }] })).notAsked, true)
  assert.ok(load({ store }).music('browse', { node: 'charts', limit: 5 }).sections.length)
})

test('登录后用账号搜歌，账号被限时改匿名；没登录只匿名搜', () => {
  const store = new Map(), gateway = {}
  const query = { query: '稻香', type: 'track', limit: 3 }
  const search = (credential = ACCOUNT) => { const plugin = load({ store, credential, gateway, reply: qimeiReply }); return { plugin, result: plugin.raw('music', 'search', query), by: plugin.asked().map(body => body.comm.uin) } }
  const signed = search()
  assert.deepEqual([signed.by, signed.result.cache.scope], [[ACCOUNT.musicid], 'account'])
  const anonymous = search(null)
  assert.deepEqual([anonymous.by, anonymous.result.cache.scope], [['0'], 'instance'])
  gateway.DoSearchForQQMusicMobile = (param, comm) => comm.uin === '0' ? upstream['DoSearchForQQMusicMobile:0'] : { code: 2001 }
  assert.deepEqual(search().by, [ACCOUNT.musicid, '0'])
  assert.deepEqual(search().by, ['0'], '账号冷却时不再用账号')
  assert.equal(search().result.cache.scope, 'instance')
  store.clear()
  gateway.DoSearchForQQMusicMobile = { code: 1000 }
  assert.equal(failure(search).code, 'auth_expired')
  gateway.DoSearchForQQMusicMobile = { code: 2001 }
  const error = failure(search)
  assert.deepEqual([error.code, error.notAsked, error.message], ['rate_limited', true, '歌曲搜索暂时受限，约几分钟后恢复'])
})

test('搜歌被限时，搜别的照常；综合搜索少了歌曲要说明', () => {
  const store = new Map()
  const gateway = { DoSearchForQQMusicMobile: param => param.search_type === 0 ? { code: 2001 } : upstream['DoSearchForQQMusicMobile:' + param.search_type] }
  const all = load({ store, gateway, reply: qimeiReply }).raw('music', 'searchAll', { query: '周杰伦', limit: 3 })
  assert.deepEqual(Object.keys(all.data).sort(), ['albums', 'artists', 'best', 'playlists'])
  assert.deepEqual([all.degraded, all.warnings.length, all.cache.maxAgeSec], [true, 1, undefined])
  assert.equal(load({ store, gateway }).music('search', { query: '周杰伦', type: 'artist', limit: 3 }).items.length, 3)
})

test('App 身份返回空时不能当成搜不到', () => {
  const plugin = load({ reply: qimeiReply, gateway: { DoSearchForQQMusicMobile: (param, comm) => comm.ct === '11' ? upstream['DoSearchForQQMusicMobile:0:empty'] : { code: 2001 } } })
  assert.equal(failure(() => plugin.music('search', { query: '稻香', type: 'track', limit: 3 })).code, 'rate_limited')
})

test('返回码对应的错误', () => {
  const codeOf = (code, credential) => failure(() => load({ credential, gateway: { GetProbe: { code }, IsSongFanByMid: { code } } }).music(credential ? 'isFavorite' : 'hot', { items: [{ ref }] })).code
  assert.equal(codeOf(1000, ACCOUNT), 'auth_expired')
  assert.equal(codeOf(104401, ACCOUNT), 'auth_expired')
  assert.equal(codeOf(500, ACCOUNT), 'unavailable')
  assert.equal(failure(() => load({ gateway: { GetHotkeyForQQMusicMobile: { code: 1000 } } }).music('hot')).code, 'auth_required')
  assert.equal(failure(() => load({ gateway: { outer: { code: 500 } } }).music('hot')).code, 'unavailable')
  assert.equal(failure(() => load().music('isFavorite', { items: [{ ref }] })).code, 'auth_required')
})

test('清单里的入口和写操作都有对应的方法', () => {
  const plugin = load()
  const options = manifest.provides.find(item => item.type === 'music').options
  const keys = name => [...plugin.evaluate(`Object.keys(${name})`)].sort()
  assert.deepEqual(options.browse.map(item => item.node).sort(), keys('NODES'))
  // MV 单独写在清单的 mv 一项，不写进 types 和 search：旧版 FYMS 不认识这一种
  assert.deepEqual([...options.search, 'mv'].sort(), keys('SEARCH_TYPES'))
  assert.deepEqual([...options.types, 'mv'].sort(), keys('GETTERS'))
  for (const relation of plugin.evaluate('Object.keys(RELATIONS)')) assert.ok(plugin.evaluate(`LASTING['${relation}']`) !== undefined, relation + ' 没写能存多久')
  for (const { node } of options.browse) assert.ok(plugin.evaluate(`LASTING['${node}']`) !== undefined, node + ' 没写能存多久')
})
