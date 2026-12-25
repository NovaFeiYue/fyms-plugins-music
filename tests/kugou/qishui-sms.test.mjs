// 汽水音乐的两种短信：扫码后的二次验证，手机号登录。假服务器照公开项目里记录的形状回答。
import assert from 'node:assert/strict'
import test from 'node:test'
import { load as loadPlugin } from './host.mjs'

const SESSION = 'a1'.repeat(16), UID = '1234567890123456', PHONE = '13800001234', CODE = '428917', MASKED = '138******34'
const P = { device: '/service/2/desktop/device_register/', qr: '/passport/web/get_qrcode/', check: '/passport/web/check_qrconnect/', send: '/passport/web/send_code/', validate: '/passport/web/validate_code/', login: '/passport/web/sms_login/', me: '/luna/pc/me', plan: '/luna/pc/commerce/me/subscription' }
const xor = value => Array.from(Buffer.from(value), byte => (byte ^ 5).toString(16).padStart(2, '0')).join('')
const ok = (data = {}, cookies) => ({ body: { message: 'success', data: { error_code: 0, ...data } }, cookies })
const bad = (error_code, description, extra = {}) => ({ body: { message: 'error', data: { captcha: '', desc_url: '', description, error_code, ...extra } } })
const WAYS = [{ verify_way: 'face_verify' }, { verify_way: 'mobile_sms_verify', mobile: MASKED, is_safe_mobile: true }, { verify_way: 'pwd_verify' }]
const NEED = { encrypt_uid: 'enc-uid', verify_ways: WAYS, verify_ticket: 'vt', std_verify_token: 'std-token', biz_params: { passport_biz: 'b1' } }
const needs = (extra = {}) => ({ ...bad(2046, '为保证账号安全，请完成身份验证', { ...NEED, ...extra }), cookies: { passport_mfa_token: 'mfa' }, headers: { 'X-Tt-Verify-Passport-Decision': '{}' } })
const DONE = () => ok({ status: 'confirmed' }, { sessionid: SESSION })

const seen = [] // 每次调用交出来的东西、日志和 store，最后统一查有没有漏出号码
function setup(routes = {}, options = {}) {
  const table = {
    [P.device]: { body: { device_id_str: '1111111111111111', install_id_str: '2222222222222222' } },
    [P.qr]: ok({ qrcode: 'iVBORw0KGgo=', token: 'tok', expire_time: Math.floor(Date.now() / 1000) + 299 }, { passport_csrf_token: 'csrf' }),
    [P.check]: request => new URLSearchParams(request.body).get('std_verify_token') ? DONE() : needs(), [P.send]: ok({ mobile_ticket: 'mt', retry_time: 60 }), [P.validate]: ok({ ticket: 't' }), [P.login]: DONE(),
    [P.me]: { body: { my_info: { id: UID, nickname: '小汽水', is_vip: true, vip_stage: 'svip' } } }, [P.plan]: { body: { subs_info: { is_vip: true, vip_stage: 'svip' } } }, ...routes,
  }
  const plugin = loadPlugin('qishui', { ...options, reply: request => { const found = table[request.path]; return typeof found === 'function' ? found(request) : found } })
  const count = path => plugin.requests.filter(request => request.path === path).length
  const last = path => { const request = plugin.requests.filter(one => one.path === path).at(-1); return { ...Object.fromEntries(new URLSearchParams(request.body)), headers: request.headers, query: request.query } }
  let step
  const ctx = options.host ? { host: options.host } : {}
  const note = got => { seen.push(plugin, got); step = got; return got }
  return { plugin, table, count, last, start: method => note(plugin.account('start', { method }, ctx)), poll: input => note(plugin.account('poll', input ? { state: step.state, input } : { state: step.state }, ctx)) }
}
const scanned = (routes, options) => { const one = setup(routes, options); one.start('qr'); one.asked = one.poll(); return one }
const phoned = (routes, options) => { const one = setup(routes, options); one.start('sms'); one.asked = one.poll({ phone: PHONE }); return one }
// 60 秒的间隔：把记下的时间改到过去
const wait = one => one.plugin.store.clear()

test('扫码后要短信：先问，填 0 才发，填验证码，接着登录成功', () => {
  const one = scanned(), { asked, count, last, poll } = one
  assert.equal(asked.step, 'form')
  assert.match(asked.form[0].label, /填 0 发到 138\*{6}34/)
  assert.equal(count(P.send), 0, '没有点之前不发')
  assert.match(one.plugin.logs.join('\n'), /要求验证：face_verify、mobile_sms_verify、pwd_verify；回答里有：.*encrypt_uid/)
  assert.doesNotMatch(one.plugin.logs.join('\n'), /enc-uid|std-token/)
  const form = poll({ code: '0' })
  assert.deepEqual([form.step, form.message, count(P.send)], ['form', undefined, 1])
  assert.match(form.form[0].label, /已发到 138\*{6}34/)
  const sent = last(P.send)
  assert.deepEqual([sent.type, sent.mix_mode, sent.encrypt_uid, sent.verify_ticket, sent.std_verify_way, sent.std_verify_token, sent.is6Digits], ['3737', '1', 'enc-uid', 'vt', 'mobile_sms_verify', 'std-token', '1'])
  assert.match(sent.headers.Cookie, /passport_mfa_token=mfa/)
  assert.equal(sent.headers['x-tt-passport-csrf-token'], 'csrf')
  const passed = poll({ code: ` ${CODE} ` })
  assert.deepEqual([passed.step, last(P.validate).code, last(P.validate).type], ['waiting', xor(CODE), '3737'])
  const done = poll()
  assert.equal(done.step, 'done')
  assert.deepEqual([done.credential.cookies.sessionid, done.profile.name], [SESSION, '小汽水'])
  const again = last(P.check)
  assert.deepEqual([again.query.isResend, again.token, again.passport_biz], ['true', 'tok', 'b1'])
  assert.deepEqual([count(P.send), count(P.validate), count(P.check)], [1, 1, 2])
})

test('验证要求放在哪里都认：外层、响应头、再包一层的文字', () => {
  const outer = { body: { message: 'error', ...NEED, data: { error_code: 2046 } } }
  const header = { body: { message: 'error', data: { error_code: 2046 } }, headers: { 'x-tt-verify-passport-decision': JSON.stringify(NEED) } }
  const encoded = { ...header, headers: { 'X-Tt-Verify-Passport-Decision': encodeURIComponent(JSON.stringify(NEED)) } }
  const wrapped = bad(2046, 'x', { decision: JSON.stringify(NEED) })
  const pairs = bad(2046, 'x', { ...NEED, std_verify_token: undefined, extra: 'std_verify_token=std-token&std_verify_type=2' })
  const listed = bad(2046, 'x', { ...NEED, verify_ways: JSON.stringify(WAYS), biz_params: 'passport_biz=b1&x=2' })
  for (const [name, reply] of Object.entries({ outer, header, encoded, wrapped, listed, pairs })) {
    const one = scanned({ [P.check]: reply })
    assert.equal(one.asked.step, 'form', name)
    one.poll({ code: '0' })
    assert.deepEqual([one.last(P.send).encrypt_uid, one.last(P.send).std_verify_token], ['enc-uid', 'std-token'], name)
  }
})

test('没有短信这一项、要滑块：说明是什么，不发短信', () => {
  const face = scanned({ [P.check]: needs({ verify_ways: [{ verify_way: 'face_verify' }, { verify_way: 'mobile_up_sms_verify' }, { verify_way: 'odd_one' }] }) })
  assert.equal(face.asked.step, 'failed')
  assert.match(face.asked.message, /刷脸、用手机发短信到指定号码、别的方式 odd_one.*粘贴 Cookie/)
  for (const reply of [{ ...bad(0, ''), headers: { 'Bdturing-Verify': '{}' } }, bad(1105, 'x', { captcha: 'abc' })]) {
    const one = scanned({ [P.check]: reply })
    assert.equal(one.asked.step, 'failed')
    assert.match(one.asked.message, /滑块.*粘贴 Cookie/)
    assert.deepEqual([one.count(P.check), one.count(P.send)], [1, 0])
  }
})

test('没认出要怎么验证：不说成滑块，也不说短信做不了，写出有哪些字段', () => {
  const plain = scanned({ [P.check]: bad(2046, '需要验证', { odd_field: 'odd-value' }) }), lost = scanned({ [P.check]: { ...needs({ encrypt_uid: undefined }), headers: { 'X-Tt-Verify-Passport-Decision': '{"head_key":"head-value"}' } } })
  for (const one of [plain, lost]) {
    assert.equal(one.asked.step, 'failed')
    assert.match(one.asked.message, /没有认出.*粘贴 Cookie/)
    assert.doesNotMatch(one.asked.message, /滑块|做不了|undefined/)
    assert.equal(one.count(P.send), 0)
  }
  assert.match(plain.asked.message, /odd_field/)
  assert.match(lost.plugin.logs.join(), /外层 message、data；验证头 head_key/)
  assert.doesNotMatch(plain.asked.message + lost.plugin.logs.join(), /odd-value|head-value|std-token/)
})

test('短信只在点了的时候发：没有输入不发，60 秒内不重复，换一次登录也算', () => {
  const store = new Map(), one = scanned({}, { store })
  one.poll(); one.poll({ code: '' }); one.poll({ code: '123456' })
  assert.equal(one.count(P.send), 0)
  one.poll({ code: '０' }) // 全角的 0 也认
  assert.equal(one.count(P.send), 1)
  one.poll()
  assert.match(one.poll({ code: '0' }).message, /再等 \d+ 秒/)
  assert.equal(one.count(P.send), 1)
  const other = phoned({}, { store })
  assert.deepEqual([other.asked.form[0].key, other.count(P.send)], ['phone', 0])
  store.delete('sms')
  one.poll({ code: '0' })
  assert.equal(one.count(P.send), 2, '过了 60 秒可以重发')
})

test('对方说要等更久就等更久；没说就是 60 秒', () => {
  for (const [retry_time, expected] of [[undefined, 60], [5, 60], [120, 120], [99999, 600]]) {
    const one = phoned({ [P.send]: ok({ retry_time }) }), left = (one.plugin.store.get('sms')?.until ?? JSON.parse(one.plugin.store.get('sms')).until) - Date.now()
    assert.ok(Math.abs(left - expected * 1000) < 2000, `${retry_time} → ${left}`)
  }
})

test('发不出去：只发一次，写出原话，不写代码和号码', () => {
  const said = scanned({ [P.send]: bad(1206, `发送次数过多（错误码 1206），${PHONE} 请明天再试 https://x.example/a`) })
  const got = said.poll({ code: '0' })
  assert.equal(got.step, 'form')
  assert.match(got.message, /短信没有发出去。汽水音乐说：发送次数过多/)
  assert.doesNotMatch(got.message, /1206|13800|https/)
  const cut = scanned({ [P.send]: Object.assign(new Error('超时'), { code: 'unavailable', reason: 'timeout' }) }), maybe = cut.poll({ code: '0' })
  assert.match(maybe.message, /可能已经发了/)
  assert.match(maybe.form[0].label, /已发到/)
  const off = scanned({ [P.send]: Object.assign(new Error('连不上'), { code: 'unavailable', reason: 'connect_failed' }) }), none = off.poll({ code: '0' })
  assert.match(none.message, /没有发出去：连不上/)
  assert.match(none.form[0].label, /填 0 发到/)
  for (const one of [said, cut, off]) { one.poll({ code: '0' }); one.poll(); assert.equal(one.count(P.send), 1) }
  const wall = scanned({ [P.send]: { status: 429, body: 'x' } })
  assert.match(wall.poll({ code: '0' }).message, /没有发出去/)
  assert.equal(scanned({ [P.send]: bad(1, '会话过期，请重新登录') }).poll({ code: '0' }).step, 'failed')
})

test('验证码不对、核对时断网：留在这一步再填，不重发短信', () => {
  const one = scanned({ [P.validate]: bad(1202, '验证码错误') })
  one.poll({ code: '0' })
  const wrong = one.poll({ code: '111111' })
  assert.deepEqual([wrong.step, wrong.message], ['form', '汽水音乐说：验证码错误'])
  assert.match(one.poll({ code: 'abc' }).message, /几位数字/)
  one.table[P.validate] = Object.assign(new Error('断了'), { code: 'unavailable', reason: 'timeout' })
  assert.match(one.poll({ code: CODE }).message, /再填一次/)
  one.table[P.validate] = ok()
  assert.equal(one.poll({ code: CODE }).step, 'waiting')
  assert.equal(one.poll().step, 'done')
  assert.equal(one.count(P.send), 1)
})

test('短信验证过了还要验证：停下来，不循环', () => {
  const one = scanned({ [P.check]: needs() })
  one.poll({ code: '0' }); one.poll({ code: CODE })
  const stop = one.poll()
  assert.deepEqual([stop.step, one.count(P.send), one.count(P.check)], ['failed', 1, 2])
  assert.match(stop.message, /还要再验证（刷脸、短信、登录密码）/)
})

test('验证过后断网：接着问，不用重新收短信', () => {
  const one = scanned()
  one.poll({ code: '0' }); const passed = one.poll({ code: CODE }), good = one.table[P.check]
  one.table[P.check] = Object.assign(new Error('断了'), { code: 'unavailable' })
  assert.throws(() => one.plugin.account('poll', { state: passed.state }))
  one.table[P.check] = good
  assert.equal(one.plugin.account('poll', { state: passed.state }).step, 'done')
})

test('手机号登录：填号码才发，填验证码就登录', () => {
  const one = setup(), first = one.start('sms')
  assert.deepEqual([first.step, first.form[0].key, one.plugin.requests.length], ['form', 'phone', 0])
  const form = one.poll({ phone: ' 138 0000-1234 ' })
  assert.match(form.form[0].label, /已发到 138\*{4}1234/)
  assert.deepEqual([one.last(P.send).mobile, one.last(P.send).type, one.last(P.send).encrypt_uid], [xor('+86 ' + PHONE), '3731', undefined])
  const done = one.poll({ code: CODE })
  assert.equal(done.step, 'done')
  assert.deepEqual([one.last(P.login).mobile, one.last(P.login).code, one.count(P.send)], [xor('+86 ' + PHONE), xor(CODE), 1])
  assert.deepEqual(Object.keys(done.credential.cookies), ['sessionid'])
})

test('手机号的写法', () => {
  for (const [typed, expected] of [['+86 13800001234', '+86 13800001234'], ['+8613800001234', '+86 13800001234'], ['+852 9123 4567', '+852 91234567'], ['１３８００００１２３４', '+86 13800001234']]) {
    const one = setup(); one.start('sms'); one.poll({ phone: typed })
    assert.equal(one.last(P.send).mobile, xor(expected), typed)
  }
  for (const typed of ['', '1380000123', '12800001234', 'abc', '+86 12345']) {
    const one = setup(); one.start('sms')
    assert.deepEqual([one.poll({ phone: typed }).form[0].key, one.count(P.send)], ['phone', 0], typed)
  }
})

test('手机号登录：平台不肯发时指到扫码；号码不对留在原处；验证码不对再填', () => {
  const often = phoned({ [P.send]: bad(7, '访问太频繁，请稍后再试') })
  assert.equal(often.asked.step, 'failed')
  assert.match(often.asked.message, /访问太频繁，请稍后再试。.*「扫码」/)
  const number = phoned({ [P.send]: bad(1003, '手机号错误，请重新填写') })
  assert.deepEqual([number.asked.form[0].key, number.asked.message], ['phone', '短信没有发出去。汽水音乐说：手机号错误，请重新填写'])
  assert.match(phoned({ [P.send]: bad(1105, 'x', { captcha: 'abc' }) }).asked.message, /滑块/)
  const wrong = phoned({ [P.login]: bad(1203, '错误次数过多或验证码过期，请稍后重试') })
  assert.deepEqual([wrong.poll({ code: CODE }).step, wrong.count(P.send)], ['form', 1])
  assert.match(phoned({ [P.login]: ok({ redirect_url: '' }) }).poll({ code: CODE }).message, /^验证码对了，但是/)
})

test('手机号登录以后又要短信验证：再发一次，接着登录', () => {
  const one = phoned({ [P.login]: request => new URLSearchParams(request.body).get('std_verify_token') ? DONE() : needs() })
  const asked = one.poll({ code: CODE })
  assert.match(asked.form[0].label, /还要短信验证/)
  wait(one)
  one.poll({ code: '0' })
  assert.equal(one.last(P.send).encrypt_uid, 'enc-uid')
  assert.equal(one.poll({ code: '654321' }).step, 'waiting')
  assert.equal(one.poll().step, 'done')
  assert.deepEqual([one.last(P.login).code, one.last(P.login).query.isResend, one.count(P.login)], [xor(CODE), 'true', 2])
})

test('state 放得下：要求很长时只留登录用的 Cookie', () => {
  const one = scanned({ [P.check]: { ...needs({ std_verify_token: 's'.repeat(1500), junk: 'j'.repeat(9000) }), cookies: { passport_mfa_token: 'mfa', other: 'o'.repeat(6000) } } })
  assert.ok(Buffer.byteLength(one.asked.state) < 8192)
  assert.match(one.asked.state, /passport_mfa_token/)
})

const NEW = { host: '1.7' }
test('有按钮的 FYMS：扫码后点「发送验证码」才发，不用填 0', () => {
  const one = scanned({}, NEW), { asked, count, poll } = one
  assert.deepEqual([asked.step, asked.form, asked.submit, asked.action], ['form', [], '发送验证码', undefined])
  assert.match(asked.message, /会发到 138\*{6}34/)
  poll()
  assert.equal(count(P.send), 0, '平常的轮询不发')
  const form = poll({})
  assert.deepEqual([count(P.send), form.form.length, form.submit, form.action.key, form.action.label], [1, 1, '登录', 'resend', '重新发送'])
  assert.ok(form.action.waitMs > 58000 && form.action.waitMs <= 60000)
  assert.doesNotMatch(form.form[0].label + form.form[0].placeholder, /填 0/)
  assert.equal(poll().step, 'form')
  assert.match(poll({ resend: '1' }).message, /再等 \d+ 秒/)
  assert.equal(count(P.send), 1, '没到时间，重新发送也不发')
  one.plugin.store.delete('sms')
  assert.equal(poll().action.waitMs, 0)
  poll({ resend: '1' })
  assert.equal(count(P.send), 2)
  assert.equal(poll({ code: CODE }).step, 'waiting')
  assert.equal(poll().step, 'done')
})

test('有按钮的 FYMS：手机号登录，和发不出去的时候', () => {
  const one = setup({}, NEW)
  assert.equal(one.start('sms').submit, '发送验证码')
  const form = one.poll({ phone: PHONE })
  assert.deepEqual([form.submit, form.action.label, one.count(P.send)], ['登录', '重新发送', 1])
  assert.equal(one.poll({ code: CODE }).step, 'done')
  const off = scanned({ [P.send]: Object.assign(new Error('连不上'), { code: 'unavailable', reason: 'connect_failed' }) }, NEW), none = off.poll({})
  assert.deepEqual([none.submit, none.form], ['发送验证码', []])
  assert.match(none.message, /没有发出去：连不上。还要短信验证，会发到/)
  off.poll(); off.poll({})
  assert.equal(off.count(P.send), 1)
  const soon = phoned({}, { ...NEW, store: off.plugin.store })
  assert.deepEqual([soon.asked.form[0].key, soon.count(P.send)], ['phone', 0])
})

test('旧版 FYMS：每张表单都有要填的，不用新的写法', () => {
  const one = scanned()
  for (const step of [one.asked, one.poll({ code: '0' }), one.poll({ code: '0' })]) assert.deepEqual([step.form.length, step.submit, step.action], [1, undefined, undefined])
})

test('号码和验证码不出现在日志、store、凭据和说明里', () => {
  assert.ok(seen.length > 50)
  for (const one of seen) {
    const shown = one.requests ? JSON.stringify([one.logs, [...one.store]]) : JSON.stringify({ ...one, state: undefined })
    for (const secret of [PHONE, CODE, xor(PHONE), xor(CODE)]) assert.ok(!shown.includes(secret), shown.slice(0, 300))
  }
})
