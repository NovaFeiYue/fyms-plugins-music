// QQ 音乐 App 扫码。服务器发来的包由现成的 mqtt-packet 库生成（fixtures/mqtt.json），不用自己写的编码互相证明。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { ACCOUNT, failure, load } from './host.mjs'

const P = JSON.parse(readFileSync(new URL('./fixtures/mqtt.json', import.meta.url), 'utf8'))
const ID = 'QR+id/1='
const USER = { GetLoginUserInfo: { code: 0, data: { info: { nick: '示例用户' } } }, vip_login_base: { code: 0, data: { identity: { vip: 1 } } } }
const FRESH = { str_musicid: '100000001', musicid: 100000001, musickey: 'Q_H_L_new_key', refresh_key: 'new_refresh', loginType: 2, musickeyCreateTime: 1900000000, keyExpiresIn: 259200 }
const CODE = { code: 0, data: { qrcodeID: ID, qrcode: 'data:image/png;base64,iVBORw0KGgo=', expiresIn: 900 } }
const SESSION = { code: 0, data: { session: { uid: 'u1', sid: 's1' } } }
const reply = request => request.url.includes('api.tencentmusic.com') ? { body: JSON.stringify({ data: JSON.stringify({ data: { q36: 'a'.repeat(36) } }) }) } : undefined

// broker 是假的通知服务器。hello 是每次连接时对 CONNECT 的回答；之后用 push 发消息，lose 断开。
function broker(hello = [P.ok], suback = P.suback) {
  const opened = [], sent = []
  let queue = [], closed = false, live = 0
  const api = {
    opened, sent, live: () => live,
    push: (...packets) => queue.push(...packets.map(hex => Buffer.from(hex, 'hex'))),
    raw: (...parts) => queue.push(...parts), lose: () => { closed = true },
    ws: (wrap, manifest) => ({
      open(url, options) {
        const host = new URL(url).hostname
        assert.ok(manifest.permissions.http.some(group => group.ws && group.hosts.includes(host)), '清单里没写 ws：' + host)
        assert.deepEqual(Array.from(options.protocols), ['mqtt'])
        opened.push(url); live++; queue = []; closed = false
        return 'c' + opened.length
      },
      send(id, data) {
        if (id !== 'c' + opened.length || closed) return false
        sent.push(Buffer.from(data))
        if (data[0] === 0x10) api.push(hello[Math.min(opened.length, hello.length) - 1])
        else if (data[0] === 0x82) api.push(...[suback].flat())
        return true
      },
      receive(id) {
        if (id !== 'c' + opened.length) return { data: null, closed: true, reason: 'gone' }
        const data = queue.shift()
        return data ? { data: wrap(data), closed: false, reason: '' } : { data: null, closed, reason: closed ? 'closed' : '' }
      },
      close() { live--; closed = true; queue = [] },
    }),
  }
  return api
}

function begin(server = broker(), gateway = {}, more = {}) {
  const plugin = load({ ws: server.ws, reply, gateway: { GetSession: SESSION, CreateQRCode: CODE, ...USER, ...gateway }, ...more })
  const poll = state => plugin.account('poll', { state })
  return { plugin, server, poll, start: () => plugin.account('start', { method: 'app' }) }
}

test('App 扫码排在第一个；旧版 FYMS 上不列出来，别的照常', () => {
  const labels = plugin => plugin.account('methods').items.map(item => item.label)
  assert.deepEqual(labels(load({ ws: broker().ws })), ['QQ 音乐扫码', 'QQ 扫码', '微信扫码', '粘贴凭据'])
  assert.deepEqual(labels(load()), ['QQ 扫码', '微信扫码', '粘贴凭据'])
  assert.equal(failure(() => load().account('start', { method: 'app' })).code, 'unsupported')
})

test('App 扫码：取码、扫过、确认、换登录信息', () => {
  const asked = {}
  const { server, start, poll } = begin(broker([P.ok]), {
    CreateQRCode: (param, comm) => { asked.create = { param, comm }; return CODE },
    Login: (param, comm) => { asked.login = { param, comm }; return { code: 0, data: FRESH } },
  })
  const first = start()
  assert.equal(first.step, 'qrcode')
  assert.equal(first.qr.image, CODE.data.qrcode)
  assert.ok(first.expiresAt - Date.now() > 3.9 * 60e3 && first.expiresAt - Date.now() <= 4 * 60e3, '比连接的 5 分钟短')
  assert.deepEqual([asked.create.param.tmeAppID, asked.create.param.ct, asked.create.comm.ct, asked.create.comm.uid], ['qqmusic', 11, 23, 'u1'])
  assert.deepEqual(server.opened, ['wss://mu.y.qq.com/ws/handshake'])
  assert.ok(server.sent[0].includes('hashTag') && server.sent[0].includes(ID))
  assert.ok(server.sent[1].includes('management.qrcode_login/' + ID))

  let step = poll(first.state)
  assert.deepEqual([step.step, step.message], ['waiting', '请用 QQ 音乐 App 扫码'])
  server.push(P.scanned)
  step = poll(step.state)
  assert.match(step.message, /已扫码/)
  assert.match(poll(step.state).message, /已扫码/, '下一次还记得')
  server.push(P.cookies)
  step = poll(step.state)
  assert.deepEqual([step.step, step.message, server.live(), asked.login], ['waiting', '已确认，正在登录', 0, undefined])
  step = poll(step.state)
  assert.equal(step.step, 'done')
  assert.deepEqual(asked.login.param, { musicid: 100000001, qrCodeID: ID, token: 'ONE-TIME-TOKEN' })
  assert.deepEqual([asked.login.comm.tmeLoginType, asked.login.comm.uid, asked.login.comm.sid, asked.login.comm.ct], ['6', 'u1', 's1', '11'])
  assert.deepEqual([step.credential.musicid, step.credential.musickey, step.credential.loginType, step.credential.refreshKey, step.credential.way, step.credential.expiresAt],
    ['100000001', 'Q_H_L_new_key', '2', 'new_refresh', 'app', (1900000000 + 259200) * 1000])
  assert.equal(step.profile.name, '示例用户')
})

test('服务器要求换一台时跟过去，一直换就停下', () => {
  const moved = begin(broker([P.moved, P.okAll]))
  assert.equal(moved.start().step, 'qrcode')
  assert.deepEqual(moved.server.opened, ['wss://mu.y.qq.com/ws/handshake', 'wss://mu.y.qq.com/ws/handshake/11.0.0.3:29001'])
  assert.equal(moved.server.live(), 1, '旧的要关掉')
  const loop = begin(broker([P.moved]))
  assert.match(failure(loop.start).message, /换服务器/)
  assert.equal(loop.server.opened.length, 4)
})

test('连不上、不让连、没有回应时说清楚是哪一步', () => {
  assert.match(failure(begin(broker([P.refused])).start).message, /没有接受.*135/)
  assert.match(failure(begin(broker([P.ok], P.subno)).start).message, /没有同意接收扫码通知/)
  const silent = broker(); silent.ws = (ws => (...args) => ({ ...ws(...args), send: () => true }))(silent.ws)
  assert.match(failure(begin(silent, {}, {}).start).message, /等不到/)
  const refused = broker(); refused.ws = (ws => (...args) => ({ ...ws(...args), open: () => { throw Object.assign(new Error('连接 mu.y.qq.com 超时'), { code: 'unavailable', reason: 'timeout' }) } }))(refused.ws)
  assert.match(failure(begin(refused).start).message, /二维码取到了，但连不上/)
  assert.match(failure(begin(broker(), { CreateQRCode: { code: 104610, data: {} } }).start).message, /取二维码失败（代码 104610）/)
})

test('会话申请不到也能取码', () => {
  const { start } = begin(broker(), { GetSession: { code: 500, data: null } })
  assert.equal(start().step, 'qrcode')
})

test('取消、过期、没同意、断开', () => {
  const after = (...packets) => { const run = begin(); const first = run.start(); run.server.push(...packets); return [run, run.poll(first.state)] }
  assert.match(after(P.canceled)[1].message, /取消/)
  assert.deepEqual([after(P.timeout)[1].step, after(P.timeout)[1].expired], ['failed', true])
  assert.match(after(P.loginFailed)[1].message, /没有同意登录/)
  assert.match(after(P.empty)[1].message, /通知里没有登录信息/)
  assert.equal(after(P.bye)[1].expired, true)
  // 没扫过就断了，换一张就好；扫过才断的要告诉用户。
  const idle = begin(), first = idle.start()
  idle.server.lose()
  assert.equal(idle.poll(first.state).expired, true)
  const [run, scanned] = after(P.scanned)
  run.server.lose()
  const lost = run.poll(scanned.state)
  assert.deepEqual([lost.step, lost.expired], ['failed', undefined])
  assert.match(lost.message, /已经扫过，但没等到/)
})

test('自己计时过期：对方到点不通知。扫过的不因为到点就换', () => {
  const run = begin(), late = state => JSON.stringify({ ...JSON.parse(state), until: Date.now() - 1 })
  const first = run.start()
  run.server.push(P.scanned)
  const scanned = run.poll(late(first.state))
  assert.match(scanned.message, /已扫码/, '最后一刻扫的也算')
  assert.match(run.poll(late(scanned.state)).message, /已扫码/)
  const idle = begin()
  assert.equal(idle.poll(late(idle.start().state)).expired, true)
})

test('一条消息里有几个包、一个包拆成几条、带着各种属性，都读得对', () => {
  const together = begin(), first = together.start()
  together.server.push(P.suback + P.scannedMore + P.cookies)
  assert.equal(together.poll(first.state).message, '已确认，正在登录')
  const split = begin(broker([P.ok], [P.suback + P.scanned.slice(0, 20), P.scanned.slice(20)])), begun = split.start()
  assert.match(split.poll(begun.state).message, /已扫码/, '订阅成功的回应后面跟着半个包')
  const bytes = begin(), state = bytes.start().state
  bytes.server.raw(...Array.from(Buffer.from(P.cookies, 'hex'), value => Buffer.from([value])))
  assert.equal(bytes.poll(state).message, '已确认，正在登录')
  const junk = begin(), other = junk.start()
  junk.server.raw(Buffer.alloc(9000, 0xff))
  assert.equal(junk.poll(other.state).step, 'failed', '乱七八糟的内容不会一直转圈')
})

test('微信账号：19 位编号一位都不能变，类型照对方说的', () => {
  let body = ''
  const run = begin(broker(), { Login: param => ({ code: 0, data: { ...FRESH, musicid: 0, str_musicid: '1152921504612345679', musickey: 'W_X_key', loginType: 1, param } }) })
  const first = run.start()
  run.server.push(P.wechat)
  const step = run.poll(run.poll(first.state).state)
  body = run.plugin.requests.filter(request => request.body && request.body.includes('"Login"')).at(-1).body
  assert.match(body, /"musicid":1152921504612345679,/)
  assert.deepEqual([step.credential.musicid, step.credential.loginType], ['1152921504612345679', '1'])
  // 回答里只有数字、已经读不准时，用通知里的那个。
  const only = begin(broker(), { Login: { code: 0, data: { musicid: 1152921504612345679, musickey: 'W_X_key' } } })
  const start = only.start()
  only.server.push(P.wechat)
  const done = only.poll(only.poll(start.state).state)
  assert.deepEqual([done.credential.musicid, done.credential.loginType], ['1152921504612345679', '1'])
})

test('确认后换登录信息：断网接着换，拒绝了说清楚，一直不行就停', () => {
  const offline = Object.assign(new Error('连接 u.y.qq.com 超时'), { code: 'unavailable', reason: 'timeout' })
  let answer = offline
  const run = begin(broker(), { Login: () => answer })
  const first = run.start()
  run.server.push(P.cookies)
  const { state } = run.poll(first.state)
  assert.equal(failure(() => run.poll(state)).code, 'unavailable', 'FYMS 会当成还在等，下次接着问')
  answer = { code: 0, data: FRESH }
  assert.equal(run.poll(state).step, 'done')
  answer = offline
  assert.match(run.poll(JSON.stringify({ ...JSON.parse(state), since: Date.now() - 61e3 })).message, /换登录信息时失败：连接/)
  answer = { code: 20279, data: {} }
  assert.match(run.poll(state).message, /设备太多.*代码 20279/)
  answer = { code: 1000, data: {} }
  assert.match(run.poll(state).message, /换登录信息时失败（代码 1000）$/)
  assert.ok(!run.plugin.logs.join().includes('ONE-TIME-TOKEN'))
})

test('没说账号类型时，按密钥猜，查不到资料再按扫码登录的类型试', () => {
  const { loginType, ...bare } = FRESH
  const types = []
  const run = begin(broker(), { Login: { code: 0, data: bare }, GetLoginUserInfo: (param, comm, item) => { types.push(1); return types.length > 1 ? USER.GetLoginUserInfo : { code: 1000 } } })
  const first = run.start()
  run.server.push(P.cookies)
  const step = run.poll(run.poll(first.state).state)
  assert.deepEqual([step.step, step.credential.loginType, step.profile.name], ['done', '6', '示例用户'])
})

test('续期：App 扫来的按 App 续，不行再按电脑版，两边都不行才算失效', () => {
  const credential = { ...ACCOUNT, loginType: '6', way: 'app', device: { guid: 'f'.repeat(32), q36: 'e'.repeat(36) } }
  const calls = []
  const refresh = (answers, more = {}) => {
    calls.length = 0
    const plugin = load({ credential: { ...credential, ...more }, reply, gateway: { ...USER, Login: (param, comm) => { calls.push({ param, comm }); return answers[Math.min(calls.length, answers.length) - 1] } } })
    return plugin.account('refresh')
  }
  const good = { code: 0, data: { ...FRESH, loginType: 6, musickey: 'k2' } }
  let done = refresh([good])
  assert.deepEqual([done.credential.musickey, done.credential.loginType, done.credential.way, calls.length], ['k2', '6', 'app', 1])
  assert.deepEqual([calls[0].comm.ct, calls[0].comm.qq, calls[0].comm.authst, calls[0].comm.tmeLoginType, calls[0].param.loginMode, calls[0].param.refresh_key, calls[0].param.str_musicid],
    ['11', ACCOUNT.musicid, ACCOUNT.musickey, '6', 2, ACCOUNT.refreshKey, ACCOUNT.musicid])
  done = refresh([{ code: 1000 }, good])
  assert.deepEqual([done.credential.musickey, calls.length, calls[1].comm.ct, calls[1].comm.tmeLoginType], ['k2', 2, '19', '6'])
  assert.equal(failure(() => refresh([{ code: 1000 }])).code, 'auth_required')
  assert.equal(calls.length, 2)
  assert.equal(failure(() => refresh([{ code: 500 }])).code, 'unavailable', '一时出错不算失效，也不换另一边')
  assert.equal(calls.length, 1)
  const wechat = { way: undefined, loginType: '1', musicid: '1152921504612345679' }
  assert.equal(failure(() => refresh([good], wechat)).code, 'unavailable', '续期不能换到另一个账号')
  refresh([{ code: 0, data: { ...good.data, str_musicid: wechat.musicid, loginType: 1 } }], wechat)
  assert.deepEqual([calls[0].comm.ct, calls[0].comm.tmeLoginType, calls[0].param.str_musicid], ['19', '1', '1152921504612345679'])
})
