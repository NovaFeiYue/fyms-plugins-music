import assert from 'node:assert/strict'
import test from 'node:test'
import { ACCOUNT, failure, load } from './host.mjs'

const USER = { GetLoginUserInfo: { code: 0, data: { info: { nick: '示例用户', logo: 'http://thirdqq.qlogo.cn/x' } } }, vip_login_base: { code: 0, data: { identity: { vip: 1, eight: 1, HugeVip: 0, eightEnd: '2030-01-02 03:04:05' } } } }
const FRESH = { str_musicid: '100000001', musicid: 100000001, musickey: 'Q_H_L_new_key', refresh_key: 'new_refresh', encryptUin: 'oNew**', openid: 'OPEN', loginType: 2, musickeyCreateTime: 1900000000, keyExpiresIn: 259200 }
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47])
const LINK = 'https://ssl.ptlogin2.graph.qq.com/check_sig?pttype=1&uin=100000001&service=ptqrlogin&ptsigx=abc&s_url=https%3A%2F%2Fgraph.qq.com%2Foauth2.0%2Flogin_jump'

// 模拟 QQ 登录的几个网页。scan 是扫码状态。
const qq = scan => request => {
  const { url } = request
  if (url.includes('/ptqrshow')) return { headers: { 'Content-Type': 'image/png' }, cookies: { qrsig: 'fake-ticket' }, body: Uint8Array.from(PNG) }
  if (url.includes('/ptqrlogin')) return { body: scan(request) }
  if (url.includes('/check_sig')) return { status: 302, headers: { Location: 'https://graph.qq.com/oauth2.0/login_jump' }, cookies: { p_skey: 'fake-pskey', p_uin: 'o0100000001', pt4_token: 'tok', clear: '' } }
  if (url.endsWith('/oauth2.0/authorize')) return { status: 302, headers: { Location: 'https://y.qq.com/portal/wx_redirect.html?login_type=1&surl=https://y.qq.com/&code=AUTHCODE&state=state' } }
}

test('QQ 扫码：取码、等待、确认、换凭据', () => {
  let answer = "ptuiCB('66','0','','0','二维码未失效。', '')"
  const plugin = load({ gateway: { ...USER, QQLogin: (param, comm) => { assert.equal(param.code, 'AUTHCODE'); assert.equal(comm.tmeLoginType, '2'); return { code: 0, data: FRESH } } }, reply: request => qq(() => answer)(request) ?? qimei(request) })
  const begin = plugin.account('start', { method: 'qq' })
  assert.equal(begin.step, 'qrcode')
  assert.equal(begin.qr.image, 'data:image/png;base64,' + PNG.toString('base64'))
  assert.equal(plugin.store.size, 0, '扫码的中间状态不进 store')
  const waiting = plugin.account('poll', { state: begin.state })
  assert.equal(waiting.step, 'waiting')
  assert.equal(new URL(plugin.requests.at(-1).url).searchParams.get('ptqrtoken'), String(plugin.evaluate("hash33('fake-ticket')")))
  assert.equal(plugin.requests.at(-1).headers.Cookie, 'qrsig=fake-ticket')
  answer = "ptuiCB('67','0','','0','二维码认证中。', '')"
  assert.match(plugin.account('poll', { state: waiting.state }).message, /手机上确认/)
  answer = `ptuiCB('0','0','${LINK}','0','登录成功！', '示例\\'用户')`
  const done = plugin.account('poll', { state: waiting.state })
  assert.equal(done.step, 'done')
  assert.equal(done.credential.musickey, 'Q_H_L_new_key')
  assert.equal(done.credential.expiresAt, (1900000000 + 259200) * 1000)
  assert.equal(done.credential.refreshAfter, (1900000000 + 259200 * 2 / 3) * 1000)
  assert.deepEqual(done.profile, { id: '100000001', name: '示例用户', avatar: 'https://thirdqq.qlogo.cn/x', plan: '豪华绿钻', planExpiresAt: Date.parse('2030-01-02T03:04:05+08:00'), access: ['free', 'vip'] })
  const authorize = plugin.requests.find(request => request.url.endsWith('/oauth2.0/authorize'))
  assert.equal(authorize.headers.Cookie, 'p_skey=fake-pskey; p_uin=o0100000001; pt4_token=tok')
  assert.equal(new URLSearchParams(authorize.body).get('g_tk'), String(plugin.evaluate("hash33('fake-pskey', 5381)")))
  assert.ok(plugin.requests.filter(request => !request.url.includes('y.qq.com') && !request.url.includes('tencentmusic')).every(request => request.options.redirect === 'manual'))
})

test('QQ 扫码：过期、取消、换不到', () => {
  const poll = (body, more = {}) => load({ reply: request => qq(() => body)(request) ?? qimei(request), ...more }).account('poll', { state: '{"way":"qq","ticket":"t"}' })
  assert.match(poll("ptuiCB('65','0','','0','二维码已失效。', '')").message, /过期/)
  assert.match(poll("ptuiCB('68','0','','0','本次登录已被拒绝', '')").message, /取消/)
  assert.equal(poll("ptuiCB('0','0','https://evil.com/check_sig?a=1','0','登录成功', '')").step, 'failed', '只认 QQ 自己的地址')
  assert.equal(poll("ptuiCB('0','0','https://evil.com/ptlogin2.qq.com/check_sig?a=1','0','登录成功', '')").step, 'failed')
  assert.throws(() => poll('<html>502</html>'), { code: 'unavailable' })
  assert.match(poll(`ptuiCB('0','0','${LINK}','0','登录成功', '')`, { gateway: { QQLogin: { code: 20279, data: {} } } }).message, /设备太多/)
})

test('微信扫码', () => {
  let answer = 'window.wx_errcode=408;window.wx_code=\'\';'
  const reply = request => {
    if (request.url.includes('/connect/qrconnect?')) return { body: '<img class="web_qrcode_img" src="/connect/qrcode/021abcDEF"/>' }
    if (request.url.endsWith('/connect/qrcode/021abcDEF')) return { headers: { 'Content-Type': 'image/jpeg' }, body: Uint8Array.from([0xff, 0xd8]) }
    if (request.url.includes('/connect/l/qrconnect?')) return answer instanceof Error ? answer : { body: answer }
    return qimei(request)
  }
  const plugin = load({ reply, gateway: { ...USER, Login: (param, comm) => { assert.deepEqual(param, { code: 'WXCODE', strAppid: 'wx48db31d50e334801' }); assert.equal(comm.tmeLoginType, '1'); return { code: 0, data: { ...FRESH, loginType: 1 } } } } })
  const begin = plugin.account('start', { method: 'wechat' })
  assert.equal(begin.qr.image, 'data:image/jpeg;base64,/9g=')
  assert.equal(plugin.account('poll', { state: begin.state }).step, 'waiting')
  answer = Object.assign(new Error('超时'), { code: 'unavailable', reason: 'timeout' })
  assert.equal(plugin.account('poll', { state: begin.state }).step, 'waiting', '长轮询没动静不算出错')
  answer = 'window.wx_errcode=404;window.wx_code=\'\';'
  const scanned = plugin.account('poll', { state: begin.state })
  assert.match(scanned.message, /手机上确认/)
  plugin.account('poll', { state: scanned.state })
  assert.equal(new URL(plugin.requests.at(-1).url).searchParams.get('last'), '404')
  answer = 'window.wx_errcode=403;window.wx_code=\'\';'
  assert.equal(plugin.account('poll', { state: scanned.state }).step, 'failed')
  answer = 'window.wx_errcode=405;window.wx_code=\'WXCODE\';'
  const done = plugin.account('poll', { state: scanned.state })
  assert.equal(done.step, 'done')
  assert.equal(done.credential.loginType, '1')
})

const paste = (credential, more = {}, device = '') => load({ gateway: USER, ...more }).account('poll', { state: '{"way":"paste"}', input: { credential, device } })

test('粘贴：凭据 JSON、Cookie、带设备信息', () => {
  const json = paste(JSON.stringify(FRESH), {}, JSON.stringify({ guid: 'f'.repeat(32), q36: 'e'.repeat(36), evil: '<x>', sid: '1' }))
  assert.equal(json.step, 'done')
  assert.deepEqual(json.credential.device, { guid: 'f'.repeat(32), q36: 'e'.repeat(36) })
  const cookie = paste('pgv_pvid=1; uin=o0100000001; qm_keyst=Q_H_L_cookie; tmeLoginType=2; euin=oC**; psrf_qqopenid=OP; psrf_musickey_createtime=1900000000')
  assert.deepEqual([cookie.credential.musicid, cookie.credential.musickey, cookie.credential.euin, cookie.credential.openid], ['100000001', 'Q_H_L_cookie', 'oC**', 'OP'])
  assert.equal(paste(JSON.stringify(ACCOUNT)).credential.expiresAt, ACCOUNT.expiresAt, '自己的格式也认，到期时间照旧')
  for (const bad of ['', '随便写的', '{}', 'uin=1', '{"musicid":1}']) assert.equal(paste(bad).step, 'failed', bad)
})

test('粘贴的凭据过期了：能刷新就刷新', () => {
  let asked = 0
  const gateway = { GetLoginUserInfo: () => asked++ ? USER.GetLoginUserInfo : { code: 1000 }, vip_login_base: USER.vip_login_base, Login: { code: 0, data: FRESH } }
  assert.equal(paste(JSON.stringify({ ...FRESH, musickey: 'old' }), { gateway }).credential.musickey, 'Q_H_L_new_key')
  asked = 0
  assert.match(paste('uin=100000001; qm_keyst=old', { gateway }).message, /已经过期/)
})

test('刷新：沿用没变的字段，失效时要求重新登录', () => {
  const device = { guid: 'f'.repeat(32) }
  const plugin = load({ credential: { ...ACCOUNT, device }, gateway: { ...USER, Login: { code: 0, data: { musicid: 100000001, musickey: 'k2', musickeyCreateTime: 1900000000, keyExpiresIn: 259200 } } } })
  const done = plugin.account('refresh')
  assert.equal(done.credential.musickey, 'k2')
  assert.equal(done.credential.refreshKey, ACCOUNT.refreshKey)
  assert.deepEqual(done.credential.device, device)
  const { param } = plugin.asked()[0].req
  assert.deepEqual([param.loginMode, param.refresh_key, param.musicid], [2, ACCOUNT.refreshKey, 100000001])
  assert.equal(plugin.asked()[0].comm.tmeLoginType, undefined)
  const wechat = load({ credential: { ...ACCOUNT, loginType: '1' }, gateway: { ...USER, Login: { code: 0, data: FRESH } } })
  wechat.account('refresh')
  assert.equal(wechat.asked()[0].comm.tmeLoginType, '1')
  const code = answer => failure(() => load({ credential: ACCOUNT, gateway: { Login: answer } }).account('refresh')).code
  assert.equal(code({ code: 0, data: { ...FRESH, str_musicid: '100000002' } }), 'unavailable')
  assert.equal(code({ code: 1000 }), 'auth_required')
  assert.equal(code({ code: 20450 }), 'auth_required')
  for (const temporary of [500, 20261, 104604]) assert.equal(code({ code: temporary }), 'unavailable', String(temporary))
  assert.equal(code({ code: 0, data: {} }), 'unavailable')
  assert.equal(code(Object.assign(new Error('连不上'), { code: 'unavailable', reason: 'connect_failed' })), 'unavailable')
  assert.equal(failure(() => load().account('refresh')).code, 'auth_required')
})

test('凭据到手后断网，不会丢掉', () => {
  const offline = Object.assign(new Error('连不上'), { code: 'unavailable', reason: 'connect_failed' })
  const gateway = { Login: { code: 0, data: FRESH }, QQLogin: { code: 0, data: FRESH }, GetLoginUserInfo: offline, vip_login_base: offline }
  assert.equal(load({ credential: ACCOUNT, gateway }).account('refresh').credential.musickey, 'Q_H_L_new_key')
  const link = `ptuiCB('0','0','${LINK}','0','登录成功', '')`
  const scanned = load({ gateway, reply: request => qq(() => link)(request) ?? qimei(request) }).account('poll', { state: '{"way":"qq","ticket":"t"}' })
  assert.deepEqual([scanned.step, scanned.credential.musickey, scanned.profile], ['done', 'Q_H_L_new_key', undefined])
  assert.equal(failure(() => paste(JSON.stringify(FRESH), { gateway })).code, 'unavailable', '粘贴的没确认过，不能当成能用')
})

test('账号状态', () => {
  assert.equal(load({ credential: ACCOUNT, gateway: USER }).account('status').state, 'ok')
  assert.deepEqual(load({ credential: ACCOUNT, gateway: { ...USER, GetLoginUserInfo: { code: 1000 } } }).account('status'), { state: 'expired' })
  assert.deepEqual(load({ credential: ACCOUNT, gateway: { ...USER, GetLoginUserInfo: { code: 2001 } } }).account('status'), { state: 'limited' })
  const plan = identity => load({ credential: ACCOUNT, gateway: { ...USER, vip_login_base: { code: 0, data: { identity } } } }).account('status').profile
  assert.deepEqual([plan({ HugeVip: 1, eight: 1 }).plan, plan({ HugeVip: 1 }).access], ['超级会员', ['free', 'vip', 'svip']])
  assert.deepEqual([plan({}).plan, plan({}).access], ['普通用户', ['free']])
})

test('猜你喜欢：带会话，会话失效换一个再试', () => {
  const store = new Map()
  let sessions = 0, tries = 0
  const gateway = {
    GetSession: () => ({ code: 0, data: { session: { uid: 'u' + ++sessions, sid: 's' } } }),
    get_radio_track: (param, comm) => tries++ === 0 ? { code: 1000 } : { code: 0, data: { tracks: [{ mid: 'm' + comm.uid, name: '歌' }] } },
  }
  const credential = { ...ACCOUNT, device: { guid: 'f'.repeat(32), q36: 'e'.repeat(36) } }
  const plugin = load({ credential, store, gateway })
  assert.equal(plugin.music('browse', { node: 'my.radio', limit: 5 }).items[0].ref.id, 'mu2')
  const comm = plugin.asked().at(-1).comm
  assert.deepEqual([comm.qq, comm.authst, comm.QIMEI36], [ACCOUNT.musicid, ACCOUNT.musickey, 'e'.repeat(36)])
  const next = load({ credential, store, gateway })
  next.music('browse', { node: 'my.radio', limit: 5 })
  assert.equal(next.requests.length, 1, '会话存着，不用再要')
  gateway.get_radio_track = { code: 1000 }
  assert.equal(failure(() => load({ credential, store, gateway }).music('browse', { node: 'my.radio', limit: 5 })).code, 'auth_expired')
})

test('测试连接，日志和结果里没有凭据', () => {
  const plugin = load({ credential: ACCOUNT, gateway: USER })
  const result = JSON.stringify(plugin.raw('', 'test'))
  assert.match(result, /豪华绿钻/)
  for (const secret of [ACCOUNT.musickey, ACCOUNT.refreshKey, ACCOUNT.musicid]) assert.ok(!(result + plugin.logs.join()).includes(secret))
})

function qimei(request) {
  if (request.url.includes('api.tencentmusic.com')) return { body: JSON.stringify({ data: JSON.stringify({ data: { q36: 'a'.repeat(36) } }) }) }
}
