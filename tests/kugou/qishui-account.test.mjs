// 汽水音乐的登录、会员、续期、个人内容和收藏。假服务器按路径回答，字段照开源项目里真账号的记录写。
import assert from 'node:assert/strict'
import test from 'node:test'
import { failure, fixture, load as loadPlugin, manifestOf, md5 } from './host.mjs'

const samples = fixture('qishui'), manifest = manifestOf('qishui')
const SESSION = 'a1'.repeat(16), NEWER = 'b2'.repeat(16), UID = '1234567890123456', DAY = 86400000
const guard = (session, days = 60) => encodeURIComponent(`${session}|${Math.floor(Date.now() / 1000)}|${days * 86400}|Sat, 01-Jan-2028 00:00:00 GMT`)
const ACCOUNT = () => ({ cookies: { sessionid: SESSION, sid_guard: guard(SESSION) }, uid: UID, refreshAfter: Date.now() + DAY })
const NO_LOGIN = { status_code: 1000016, status_info: { status_msg: '登录状态已失效，请重新登录' } }
const ME = { my_info: { id: UID, nickname: '小汽水', is_vip: true, vip_stage: 'svip', medium_avatar_url: { urls: ['https://p3-luna.douyinpic.com/img/'], uri: 'face', template_prefix: 'tplv-x' } } }
const later = days => Math.floor((Date.now() + days * DAY) / 1000)
const SVIP = { subs_info: { is_vip: true, vip_stage: 'svip', expire_date: '2027-03-01', membership_detail_map: { vip: { expire_time: later(5) }, svip: { expire_time: later(90) } } } }
const VIP = { type: 'track', id: '6705003948140398594' }, FREE = { type: 'track', id: '7623708409731287057' }
const P = { qr: '/passport/web/get_qrcode/', check: '/passport/web/check_qrconnect/', beat: '/passport/token/beat/web/', me: '/luna/pc/me', plan: '/luna/pc/commerce/me/subscription', track: '/luna/h5/track_v2', lists: '/luna/pc/me/playlist', list: '/luna/playlist/detail', mixed: '/luna/pc/me/collection/mixed', artists: '/luna/me/collection/artist', device: '/service/2/desktop/device_register/' }

// 没写的路径一律出错；带 Cookie 的请求只许发到 api.qishui.com。
const flacHead = text => ({ reply: { bytes: Buffer.from(text.padEnd(200, '.')) } })
function load(routes = {}, options = {}) {
  routes = { '/a/lossless': flacHead('....ftypM4A moov fLaC'), ...routes }
  return loadPlugin('qishui', { ...options, reply: request => {
    if (request.options.bucket === 'login' && request.body) assert.equal(request.options.redirect, 'manual')
    if (request.headers.Cookie) {
      assert.equal(request.url.hostname, 'api.qishui.com')
      assert.equal(request.options.redirect, 'manual', request.path)
    }
    const found = routes[request.path], answer = typeof found === 'function' ? found(request) : found
    if (answer === undefined || answer === null) return null
    return answer instanceof Error || answer.reply ? answer.reply || answer : { body: answer }
  } })
}
const signed = (routes, options) => load({ [P.me]: ME, [P.plan]: SVIP, ...routes }, { credential: ACCOUNT(), ...options })
const sent = (plugin, path) => plugin.requests.filter(request => request.path === path)
const QR = { reply: { body: { message: 'success', data: { error_code: 0, qrcode: 'iVBORw0KGgo=', token: 'tok', expire_time: later(0) + 299 } }, cookies: { passport_csrf_token: 'csrf', 'reg-store-region': '' } } }
const DEVICE = { device_id_str: '1111111111111111', install_id_str: '2222222222222222' }
const full = (edit = () => {}) => { const copy = structuredClone(samples.vip), model = JSON.parse(copy.track_player.video_model); model.video_duration = copy.track.duration / 1000; edit(model, copy); copy.track_player.video_model = JSON.stringify(model); return copy }
const flac = extra => ({ main_url: 'https://v3-luna.douyinvod.com/a/lossless', video_meta: { quality: 'lossless', vtype: 'm4a', codec_type: 'flac', size: 3e7, bitrate: 900000, audio_sample_rate: '44100' }, ...extra })

function scan(status, routes = {}, options) {
  const plugin = load({ [P.device]: DEVICE, [P.qr]: QR, [P.check]: status, [P.me]: ME, [P.plan]: SVIP, ...routes }, options)
  const first = plugin.account('start', { method: 'qr' })
  return { plugin, first, next: (state = first.state) => plugin.account('poll', { state }) }
}
const answer = (data, cookies) => ({ reply: { body: { message: 'success', data: { error_code: 0, ...data } }, cookies } })

test('扫码：出码、等待、扫过、确认，登录信息收齐', () => {
  let status = answer({ status: 'new' })
  const { plugin, first, next } = scan(() => status)
  assert.deepEqual([first.step, first.qr.image.slice(0, 22)], ['qrcode', 'data:image/png;base64,'])
  assert.ok(first.expiresAt > Date.now() + 200000 && first.expiresAt <= Date.now() + 300000)
  assert.deepEqual(JSON.parse(first.state).cookies, { passport_csrf_token: 'csrf' }, '空的 Cookie 是要求删掉')
  assert.equal(next().step, 'waiting')
  status = answer({ status: 'scanned' }, { ttwid: 'tt' })
  const scanned = next()
  assert.match(scanned.message, /手机上确认/)
  status = answer({ status: 'confirmed' }, { sessionid: SESSION, sid_guard: guard(SESSION) })
  const done = next(scanned.state)
  assert.equal(done.step, 'done')
  assert.deepEqual(Object.keys(done.credential.cookies).sort(), ['passport_csrf_token', 'sessionid', 'sid_guard', 'ttwid'])
  assert.deepEqual([done.credential.uid, done.profile.name, done.profile.plan, done.profile.access], [UID, '小汽水', 'SVIP', ['free', 'vip', 'svip']])
  assert.ok(Math.abs(done.credential.expiresAt - Date.now() - 60 * DAY) < 5000)
  assert.ok(done.credential.refreshAfter < Date.now() + 2 * DAY)
  assert.ok(Math.abs(done.profile.planExpiresAt - Date.now() - 90 * DAY) < 5000, '有 SVIP 的到期时间就用它')
  const [device, qr, check] = plugin.requests
  assert.deepEqual([device.path, qr.query.device_id, check.query.device_id, check.method], [P.device, DEVICE.device_id_str, DEVICE.device_id_str, 'POST'])
  assert.match(check.body, /token=tok/)
  assert.equal(sent(plugin, P.me)[0].query.device_id, DEVICE.device_id_str, '登录前后是同一台设备')
})

test('扫码：登录信息从别的地方给也认；没给时写明有什么', () => {
  const done = (data, cookies, routes) => scan(answer({ status: 'confirmed', ...data }, cookies), routes).next()
  assert.equal(done({ session_cookie: `sessionid=${SESSION}; uid_tt=u` }).credential.cookies.uid_tt, 'u')
  assert.equal(done({ auth: { sessionid: SESSION } }).credential.cookies.sessionid, SESSION)
  const followed = done({ redirect_url: 'https://api.qishui.com/passport/x?ticket=t' }, {}, { '/passport/x': { reply: { status: 302, headers: { Location: 'https://api.qishui.com/done' }, cookies: { sessionid: SESSION } } } })
  assert.equal(followed.credential.cookies.sessionid, SESSION)
  const lost = done({ redirect_url: 'https://evil.example/' }, { ttwid: 'secret-value' })
  assert.equal(lost.step, 'failed')
  assert.match(lost.message, /redirect_url/)
  assert.match(lost.message, /ttwid/)
  assert.doesNotMatch(lost.message, /secret-value|evil/)
})

test('扫码：过期、取消、报错、不认识的状态', () => {
  const at = data => scan(answer(data)).next()
  assert.match(at({ status: 'expired' }).message, /过期/)
  assert.match(at({ status: 'refused' }).message, /取消/)
  assert.match(at({ status: 'new', error_code: 7, description: '系统繁忙' }).message, /代码 7，系统繁忙/)
  const odd = at({ status: 'something' })
  assert.deepEqual([odd.step, /something/.test(odd.message)], ['waiting', true])
  assert.equal(failure(() => load({ [P.device]: DEVICE, [P.qr]: { message: 'error', data: { error_code: 4031, description: '版本过低' } } }).account('start', { method: 'qr' })).message.includes('4031'), true)
})

test('扫码：确认以后刚好断网，不用重扫', () => {
  let online = false
  const { next } = scan(answer({ status: 'confirmed' }, { sessionid: SESSION }), { [P.me]: () => online ? ME : { reply: { status: 502, body: 'x' } } })
  const step = next()
  assert.equal(step.step, 'waiting')
  online = true
  assert.equal(next(step.state).step, 'done')
  assert.equal(scan(answer({ status: 'confirmed' }, { sessionid: SESSION }), { [P.me]: NO_LOGIN }).next().step, 'failed')
})

test('登记设备失败照样出码；登记过的不再登记', () => {
  const { first } = scan(answer({ status: 'new' }), { [P.device]: new Error('断了') })
  assert.equal(first.step, 'qrcode')
  const store = new Map(), one = scan(answer({ status: 'new' }), {}, { store }), two = scan(answer({ status: 'new' }), {}, { store })
  assert.deepEqual([sent(one.plugin, P.device).length, sent(two.plugin, P.device).length], [1, 0])
})

test('粘贴 Cookie：几种写法都认，核对过才算', () => {
  const paste = (cookie, routes = {}) => {
    const plugin = load({ [P.device]: DEVICE, [P.me]: ME, [P.plan]: SVIP, ...routes }), first = plugin.account('start', { method: 'paste' })
    assert.equal(first.form[0].type, 'secret')
    return plugin.account('poll', { state: first.state, input: { cookie } })
  }
  const good = [SESSION, ` ${SESSION}\n`, `sessionid=${SESSION}; sid_guard=${guard(SESSION)}`, `Cookie: ttwid=1; sessionid=${SESSION}`, `sessionid=${SESSION}\nuid_tt=x`, `sid_guard=${guard(SESSION)}`,
    JSON.stringify([{ name: 'sessionid', value: SESSION, domain: '.qishui.com' }]), JSON.stringify({ sessionid: SESSION }), `.qishui.com\tTRUE\t/\tTRUE\t0\tsessionid\t${SESSION}`]
  for (const cookie of good) assert.equal(paste(cookie).credential?.cookies.sessionid, SESSION, cookie)
  assert.equal(paste(SESSION).credential.expiresAt, undefined, '不知道到期时间就不写')
  const bad = paste('ttwid=abc; foo=bar')
  assert.deepEqual([bad.step, /ttwid/.test(bad.message), /abc|foo/.test(bad.message)], ['failed', true, false])
  assert.equal(paste('你好').step, 'failed')
  const stale = paste(SESSION, { [P.me]: NO_LOGIN })
  assert.deepEqual([stale.step, stale.message.includes(SESSION), stale.message.includes('1000016')], ['failed', false, true])
  const long = paste(`sessionid=${SESSION}; junk=${'x'.repeat(12000)}`)
  assert.deepEqual(Object.keys(long.credential.cookies), ['sessionid'])
  const help = load().account('methods').items.find(item => item.id === 'paste').help
  assert.match(help, /SodaMusic/)
})

test('导入多站点 Cookie 时，第一次核对账号前就过滤域名、路径和无关字段', () => {
  const own = { name: 'sessionid', value: SESSION, domain: 'api.qishui.com', path: '/', secure: true }
  const other = { ...own, value: NEWER }
  for (const cookie of [
    JSON.stringify([own, { ...other, domain: 'elsewhere.example' }, { ...other, domain: 'qishui.com', hostOnly: true }, { ...other, path: '/other' }]),
    ['#HttpOnly_.qishui.com\tTRUE\t/\tTRUE\t0\tsessionid\t' + SESSION, '.elsewhere.example\tTRUE\t/\tTRUE\t0\tsessionid\t' + NEWER].join('\n'),
    'sessionid=' + SESSION + '; unrelated=discard',
  ]) {
    const plugin = load({ [P.device]: DEVICE, [P.me]: ME, [P.plan]: SVIP })
    const step = plugin.account('poll', { state: plugin.account('start', { method: 'paste' }).state, input: { cookie } })
    assert.deepEqual(step.credential.cookies, { sessionid: SESSION })
    assert.equal(sent(plugin, P.me)[0].headers.Cookie, 'sessionid=' + SESSION)
  }
})

test('平常的回答里换了登录信息，就交回去存', () => {
  const ask = cookies => signed({ [P.track]: { reply: { body: full(), cookies } } }).raw('music', 'resolve', { ref: VIP, tier: 'high' }).credential
  const fresh = ask({ sessionid: NEWER, sid_guard: guard(NEWER), ttwid: 't' })
  assert.deepEqual([fresh.cookies.sessionid, fresh.cookies.ttwid, fresh.uid], [NEWER, 't', UID])
  assert.equal(ask({ ttwid: 'x' }), undefined, '不要紧的变了不交')
  assert.equal(ask({ sessionid: SESSION }), undefined)
  assert.equal(ask({ sessionid: '' }), undefined, '要求删掉的不当成新的')
  const status = signed({ [P.beat]: { message: 'success' }, [P.me]: { reply: { body: ME, cookies: { sessionid: NEWER } } } })
  assert.equal(status.account('refresh').credential.cookies.sessionid, NEWER, '续期时核对账号的回答也算')
  assert.equal(status.raw('account', 'refresh').credential, undefined)
  const anonymous = load({ [P.track]: { reply: { body: full(), cookies: { sessionid: NEWER } } } }).raw('music', 'resolve', { ref: VIP, tier: 'high' })
  assert.equal(anonymous.credential, undefined)
})

test('会员名称和到期时间照接口写', () => {
  const plan = (subs, me = {}) => { const { profile } = signed({ [P.me]: { my_info: { ...ME.my_info, is_vip: undefined, vip_stage: '', ...me } }, [P.plan]: subs === null ? new Error('断了') : { subs_info: subs } }).account('status'); return [profile.plan, profile.planExpiresAt, profile.access] }
  assert.deepEqual(plan({ is_vip: false, vip_stage: 'free' }), ['没有会员', undefined, ['free']])
  assert.deepEqual(plan({ is_vip: true, vip_stage: 'vip', expire_date: '2099-03-01' }), ['VIP', Date.UTC(2099, 2, 1, 4), undefined])
  assert.deepEqual(plan({ is_vip: true, vip_stage: 'vip', expire_date: '4080000000' }).slice(0, 2), ['VIP', 4080000000000])
  assert.equal(plan({ is_vip: true, vip_stage: 'lite_vip' })[0], 'VIP（lite_vip）')
  assert.equal(plan({ is_vip: true, vip_stage: 'svip', expire_date: '2099年3月1日' })[1], Date.UTC(2099, 2, 1, 4))
  assert.deepEqual(plan(null, { is_vip: true, vip_stage: 'vip' }), ['VIP', undefined, undefined], '会员接口断了，用账号资料里的')
  assert.deepEqual(signed({ [P.me]: NO_LOGIN }).account('status'), { state: 'expired' })
})

test('会员歌：登录后整首；搜索不带登录信息', () => {
  const plugin = signed({ [P.track]: full(), '/api/luna/v1/platform/search/': samples.s_track })
  const result = plugin.music('resolve', { ref: VIP, tier: 'lossless' })
  assert.deepEqual([result.variants[0].key, result.variants[0].preview, result.denied], ['aac_128', undefined, undefined])
  assert.match(sent(plugin, P.track)[0].headers.Cookie, new RegExp('sessionid=' + SESSION))
  assert.equal(sent(plugin, P.me).length, 0, '拿到整首就不用核对登录')
  plugin.music('search', { query: '海阔天空', type: 'track' })
  assert.equal(plugin.requests.at(-1).headers.Cookie, undefined)
})

test('无损：普通 FLAC 就取，加密的不取并写明', () => {
  const at = (row, tier = 'lossless') => signed({ [P.track]: full(model => { model.video_list.unshift(row) }) }).music('resolve', { ref: VIP, tier })
  const [best] = at(flac()).variants
  assert.deepEqual([best.key, best.tier, best.media.codec, best.media.container, best.media.sampleRate], ['flac', 'lossless', 'flac', 'mp4', 44100])
  assert.equal(at(flac({ video_meta: { ...flac().video_meta, vtype: 'flac' } })).variants[0].media.container, 'flac')
  assert.equal(at(flac(), 'high').variants[0].key, 'aac_128')
  for (const mark of [{ encrypt: true }, { encrypt_info: { spade_a: 'k' } }, { encrypt_info: { kid: 'k' } }, { play_auth: 'x' }, { main_url: 'https://v3-luna.douyinvod.com/a#auth=x' }]) {
    const result = at(flac(mark))
    assert.deepEqual([result.variants.map(one => one.key), result.available.map(one => one.key)], [['aac_128'], ['aac_128']], JSON.stringify(mark))
  }
  const only = signed({ [P.track]: full(model => { model.video_list = [flac({ encrypt: true })] }) }).music('resolve', { ref: VIP, tier: 'lossless' })
  assert.deepEqual([only.variants, /加密/.test(only.denied.message)], [[], true])
})

test('没标加密、内容却加密的 FLAC 不给；看过的不再看', () => {
  const at = (head, store = new Map()) => { const plugin = signed({ [P.track]: full(model => { model.video_list.unshift(flac()) }), '/a/lossless': head }, { store }); return { plugin, store, keys: () => plugin.music('resolve', { ref: VIP, tier: 'lossless' }).variants.map(one => one.key) } }
  const locked = at(flacHead('....moov enca sinf frma fLaC'))
  assert.deepEqual([locked.keys(), locked.keys(), sent(locked.plugin, '/a/lossless').length], [['aac_128'], ['aac_128'], 1])
  assert.equal(sent(locked.plugin, '/a/lossless')[0].headers.Cookie, undefined)
  const good = at(flacHead('fLaC'))
  assert.deepEqual([good.keys(), good.keys(), sent(good.plugin, '/a/lossless').length], [['flac', 'aac_128'], ['flac', 'aac_128'], 1])
  const broken = at(new Error('断了'))
  assert.deepEqual([broken.keys(), [...broken.store.keys()].filter(key => key.startsWith('flac:'))], [['aac_128'], []], '没读到就先给低一档的，下次再看')
  assert.deepEqual(at(flacHead('什么都不是')).keys(), ['aac_128'])
})

test('账号被限制，不连累不登录的：免费歌、歌单照常', () => {
  for (const wall of [{ reply: { status: 403, body: 'x' } }, { reply: { body: {}, headers: { 'Bdturing-Verify': '{}' } } }]) {
    const store = new Map(), routes = song => ({ [P.track]: request => request.headers.Cookie ? wall : song, [P.list]: liked() })
    const plugin = signed(routes(samples.track), { store }), ask = one => one.music('resolve', { ref: FREE, tier: 'high' }).variants[0].key
    assert.deepEqual([ask(plugin), ask(plugin), sent(plugin, P.track).length], ['aac_256', 'aac_256', 3], '第二次不再带着账号去碰')
    assert.equal(ask(load(routes(samples.track), { store })), 'aac_256', '不登录的不受影响')
    const list = { ref: { type: 'playlist', id: '7000000000000000002' }, relation: 'tracks', limit: 20 }
    assert.equal(load(routes(), { store }).music('children', list).items.length, 2)
    const member = signed(routes(samples.vip), { store }).music('resolve', { ref: VIP, tier: 'high' })
    assert.deepEqual([member.variants[0].key, /没有登录取的/.test(member.denied.message)], ['preview', true])
    const again = load({ [P.device]: DEVICE, [P.me]: ME, [P.plan]: SVIP }, { store })
    assert.equal(again.account('poll', { state: again.account('start', { method: 'paste' }).state, input: { cookie: NEWER } }).step, 'done')
    assert.ok(![...store.keys()].some(key => key.startsWith('cool:account:')), '重新登录以后，旧账号的限制不跟着')
  }
})

test('只给试听：说明会员是哪一档；会员一分钟、没有会员十分钟内只核对一次', () => {
  const store = new Map(), me = { my_info: { ...ME.my_info, vip_stage: 'vip' } }
  const plugin = signed({ [P.track]: samples.vip, [P.me]: me }, { store }), ask = () => plugin.music('resolve', { ref: VIP, tier: 'high' })
  const first = ask()
  assert.equal(first.variants[0].key, 'preview')
  assert.deepEqual([first.denied.reason, /VIP/.test(first.denied.message), /SVIP/.test(first.denied.message)], ['vip', true, true])
  ask()
  assert.equal(sent(plugin, P.me).length, 1)
  const later = (minutes, member) => {
    const [key] = [...store.keys()].filter(name => name.startsWith('seen:')), before = sent(plugin, P.me).length
    store.set(key, JSON.stringify({ ...JSON.parse(store.get(key)), member, at: Date.now() - minutes * 60000 }))
    ask()
    return sent(plugin, P.me).length - before
  }
  assert.deepEqual([later(0.5, true), later(2, true), later(2, false), later(11, false)], [0, 1, 0, 1])
  const none = signed({ [P.track]: samples.vip, [P.me]: { my_info: { ...ME.my_info, is_vip: false, vip_stage: 'free' } } }).music('resolve', { ref: VIP, tier: 'high' })
  assert.match(none.denied.message, /没有会员/)
  assert.match(load({ [P.track]: samples.vip }).music('resolve', { ref: VIP, tier: 'high' }).denied.message, /插件页登录/)
})

test('登录失效：上游悄悄给试听，要认出来；没登录和核对时断网照常', () => {
  const expired = signed({ [P.track]: samples.vip, [P.me]: NO_LOGIN })
  assert.equal(failure(() => expired.music('resolve', { ref: VIP, tier: 'high' })).code, 'auth_expired')
  assert.equal(signed({ [P.track]: samples.track, [P.me]: NO_LOGIN }).music('resolve', { ref: FREE, tier: 'high' }).variants[0].key, 'aac_256', '免费歌不受影响')
  assert.equal(signed({ [P.track]: samples.vip, [P.me]: new Error('断了') }).music('resolve', { ref: VIP, tier: 'high' }).variants[0].key, 'preview')
  const anonymous = load({ [P.track]: samples.vip })
  assert.equal(anonymous.music('resolve', { ref: VIP, tier: 'high' }).variants[0].key, 'preview')
  assert.equal(anonymous.requests.length, 1)
  assert.equal(anonymous.requests[0].headers.Cookie, undefined)
})

test('备用地址和试听也要检查加密标记，换地址重新核对文件头', () => {
  const store = new Map()
  const check = (edit, routes) => signed({ [P.track]: full(edit), ...routes }, { store }).music('resolve', { ref: VIP, tier: 'lossless' })
  const address = flac().main_url
  for (const mark of ['auth', 'spade_a']) {
    const got = check(model => {
      const row = model.video_list[0]
      row.main_url = ''
      row.backup_url = address + '?' + mark + '=x'
    })
    assert.ok(got.variants.every(one => !one.url.includes(mark + '=')))
  }
  assert.equal(check(model => model.video_list.unshift(flac())).variants[0].key, 'flac')
  const clip = check(model => {
    model.video_duration = 30
    model.video_list.unshift(flac({ main_url: address + '-other' }))
  }, { '/a/lossless-other': flacHead('....ftypM4A moov enca sinf frma fLaC') })
  assert.equal(clip.variants[0].media.codec, 'aac')
  assert.ok(clip.variants[0].preview)
})

test('续期：给了新的就换上，没给照旧，失效才要重新登录', () => {
  const renewed = signed({ [P.beat]: { reply: { body: { message: 'success', data: {} }, cookies: { sessionid: NEWER, sid_guard: guard(NEWER, 30) } } } }).account('refresh')
  assert.deepEqual([renewed.step, renewed.credential.cookies.sessionid, renewed.credential.uid], ['done', NEWER, UID])
  assert.ok(Math.abs(renewed.credential.expiresAt - Date.now() - 30 * DAY) < 5000)
  const same = signed({ [P.beat]: { message: 'error', data: { error_code: 401, name: 'session_expired' } } }).account('refresh')
  assert.equal(same.credential.cookies.sessionid, SESSION, '报到的接口不认，但是账号资料读得到，就还有效')
  assert.ok(same.credential.refreshAfter > Date.now() + DAY / 2)
  assert.equal(failure(() => signed({ [P.beat]: { message: 'error', data: {} }, [P.me]: NO_LOGIN }).account('refresh')).code, 'auth_required')
  assert.equal(failure(() => signed({ [P.beat]: new Error('断了'), [P.me]: { reply: { status: 502, body: '' } } }).account('refresh')).code, 'unavailable')
  const beat = (status, body) => ({ reply: { status, body, cookies: { sessionid: NEWER } } })
  for (const response of [beat(500, { message: 'success' }), beat(200, { message: 'error' }), beat(200, { message: 'success', data: { error_code: 1 } })]) {
    const plugin = signed({ [P.beat]: response })
    assert.equal(plugin.account('refresh').credential.cookies.sessionid, SESSION)
    assert.ok(!sent(plugin, P.me)[0].headers.Cookie.includes(NEWER))
  }
  const fresh = beat(200, { message: 'success' })
  for (const refused of [NO_LOGIN, { my_info: { id: 'other' } }]) {
    const plugin = signed({ [P.beat]: fresh, [P.me]: request => request.headers.Cookie.includes(NEWER) ? refused : ME })
    assert.equal(plugin.account('refresh').credential.cookies.sessionid, SESSION)
    assert.equal(sent(plugin, P.me).length, 2)
  }
  assert.equal(failure(() => signed({ [P.beat]: fresh, [P.me]: { reply: { status: 502, body: 'x' } } }).account('refresh')).code, 'unavailable')
})

const LISTS = { playlists: [{ id: '7000000000000000001', title: '我喜欢的音乐', type: 1, count_tracks: 2, owner: { id: UID } }, { id: '7000000000000000002', title: '开车听', type: 2, count_tracks: 1, owner: { id: UID } }, { id: '7000000000000000003', title: '抖音收藏的音乐', type: 4, owner: { id: UID } }], has_more: false }
const liked = (extra = {}) => ({ playlist: { id: '7000000000000000001', title: '我喜欢的音乐' }, media_resources: [samples.track.track, samples.vip.track].map(track => ({ type: 'track', entity: { track_wrapper: { track } } })), ...extra })

test('我喜欢、账号里的歌单、收藏的专辑、关注的歌手', () => {
  const plugin = signed({
    [P.lists]: LISTS, [P.list]: request => liked(JSON.parse(request.body).cursor === '0' ? { has_more: true, next_cursor: '40' } : {}),
    [P.mixed]: request => request.query.item_types === 'album' ? { mixed_collections: [{ item_type: 'album', album: samples.album.album_info }] }
      : { mixed_collections: [{ item_type: 'playlist', playlist: { id: '7000000000000000009', title: '别人的歌单' } }, { item_type: 'playlist', playlist: LISTS.playlists[1] }] },
    [P.artists]: { artists: [samples.artist.artist_info], has_more: false },
  })
  const browse = (node, cursor) => plugin.raw('music', 'browse', { node, cursor, limit: 40 })
  const first = browse('my.liked')
  assert.deepEqual([first.data.items.length, first.data.total, first.data.next, first.cache.scope], [2, 2, '7000000000000000001:40', 'account'])
  const before = sent(plugin, P.lists).length
  assert.equal(browse('my.liked', first.data.next).data.next, undefined)
  assert.equal(sent(plugin, P.lists).length, before, '翻页时不用再找「我喜欢」')
  const own = browse('my.playlists').data
  assert.deepEqual([own.items.map(item => item.title), own.next], [['开车听', '抖音收藏的音乐'], 'saved:0'])
  assert.deepEqual(browse('my.playlists', own.next).data.items.map(item => item.title), ['别人的歌单'], '自己建的不重复列')
  assert.equal(browse('my.albums').data.items[0].label, '太合麥田')
  assert.equal(browse('my.artists').data.items[0].title, '周深')
  assert.ok(plugin.requests.every(request => request.headers.Cookie))
  for (const { node, auth } of manifest.provides[0].options.browse) if (node.startsWith('my.')) assert.equal(auth, 'required')
})

test('个人内容：空的、看不懂的、失效的、没登录的分得清', () => {
  const albums = answer => signed({ [P.mixed]: answer }).music('browse', { node: 'my.albums' })
  assert.deepEqual(albums({ status_info: {} }), { items: [] })
  assert.equal(failure(() => albums({ total_num: 3 })).code, 'unavailable', '写着有 3 个却没有给，不能当成空的')
  assert.equal(failure(() => albums({ total_num: 3, mixed_collections: [] })).code, 'unavailable')
  assert.match(failure(() => albums({ mixed_collections: [{ odd: 1, other: 2 }] })).message, /odd、other/)
  assert.equal(failure(() => albums(NO_LOGIN)).code, 'auth_expired')
  assert.equal(failure(() => load().music('browse', { node: 'my.liked' })).code, 'auth_required')
  assert.equal(failure(() => signed({ [P.lists]: { playlists: [{ id: '7000000000000000002', title: '我喜欢的音乐', type: 2 }] } }).music('browse', { node: 'my.liked' })).code, 'unavailable', '只按 type 认，同名的自建歌单不算')
})

test('歌单：公开的不带登录信息；读不到的再带上问', () => {
  const ref = { type: 'playlist', id: '7000000000000000002' }, kids = plugin => plugin.raw('music', 'children', { ref, relation: 'tracks', limit: 20 })
  const open = signed({ [P.list]: liked() }), shared = kids(open)
  assert.deepEqual([shared.cache.scope, open.requests.length, open.requests[0].headers.Cookie], ['instance', 1, undefined])
  const secret = signed({ [P.list]: request => request.headers.Cookie ? liked() : { status_code: 1000022 } }), mine = kids(secret)
  assert.deepEqual([mine.data.items.length, mine.cache.scope, secret.requests.length], [2, 'account', 2])
  assert.equal(failure(() => kids(load({ [P.list]: NO_LOGIN }))).code, 'auth_required')
})

test('声称还有下一页时，游标必须前进，收藏回查也一样', () => {
  for (const next_cursor of [undefined, 'bad', '40', '040', '20']) {
    const plugin = signed({ [P.list]: liked({ has_more: true, next_cursor }) })
    const q = { ref: { type: 'playlist', id: LISTS.playlists[0].id }, relation: 'tracks', cursor: '40' }
    assert.equal(failure(() => plugin.music('children', q)).code, 'unavailable')
  }
  const check = signed({ [P.lists]: LISTS, [P.list]: liked({ has_more: true }) })
  assert.equal(failure(() => check.music('isFavorite', { items: [{ ref: VIP }] })).code, 'unavailable')
})

test('收藏响应为空只发一次，交给 FYMS 回查', () => {
  const path = '/luna/pc/me/collection/media'
  const plugin = signed({ [path]: { reply: { status: 200, body: '' } } })
  assert.equal(failure(() => plugin.music('favorite', { items: [{ ref: VIP }], on: true })).code, 'unavailable')
  assert.equal(sent(plugin, path).length, 1)
})

test('收藏：四种都写对地方，对方不接受时写明', () => {
  const bodies = {}, note = request => { bodies[request.path] = JSON.parse(request.body); return {} }, base = '/luna/pc/me/collection/'
  const routes = Object.fromEntries(['media', 'album', 'artist', 'playlist'].flatMap(kind => [[base + kind, note], [base + kind + '/delete', note]]))
  const plugin = signed(routes), id = '7623708409731287057', set = (type, on) => plugin.music('favorite', { items: [{ ref: { type, id } }], on })
  for (const type of ['track', 'album', 'artist', 'playlist']) for (const on of [true, false]) assert.deepEqual(set(type, on), { done: [id] })
  assert.deepEqual(bodies[base + 'media'], { scene: 'track', collect_action: 1, media: [{ id, type: 'track' }] })
  assert.deepEqual(bodies[base + 'media/delete'], { media: [{ id, type: 'track' }] })
  assert.deepEqual([bodies[base + 'album'], bodies[base + 'artist/delete'], bodies[base + 'playlist']], [{ album_ids: [id] }, { artist_ids: [id] }, { playlist_ids: [id] }])
  assert.equal(plugin.requests.length, 8, '一次操作只发一个请求')
  const one = { items: [{ ref: FREE }], on: true }
  const refused = signed({ [base + 'media']: { status_code: 1000062, status_info: { status_msg: '应用版本有风险' } } }).music('favorite', one)
  assert.deepEqual([refused.done, /1000062，应用版本有风险/.test(refused.failed[0].message), refused.failed[0].later], [[], true, undefined])
  const busy = signed({ [base + 'media']: { reply: { status: 429, body: '' } } }).music('favorite', one)
  assert.deepEqual([busy.failed[0].later, busy.retryAfterMs > 0], [true, true])
  assert.equal(failure(() => signed({ [base + 'media']: NO_LOGIN }).music('favorite', one)).code, 'auth_expired')
  assert.equal(failure(() => signed({ [base + 'media']: new Error('断了') }).music('favorite', one)).message, '断了', '不知道成没成，交给 FYMS 核对')
  assert.equal(failure(() => load().music('favorite', one)).code, 'auth_required')
})

test('查收藏：找到就停；没读完不能说没收藏', () => {
  let pages = 0
  const routes = { [P.lists]: LISTS, [P.list]: () => { pages++; return liked({ has_more: true, next_cursor: String(pages * 100) }) } }
  assert.deepEqual(signed(routes).music('isFavorite', { items: [{ ref: FREE }] }), { ids: [FREE.id] })
  assert.equal(pages, 1)
  assert.equal(failure(() => signed(routes).raw('music', 'isFavorite', { items: [{ ref: { type: 'track', id: '7000000000000000099' } }] }, { deadlineMs: Date.now() + 1900 })).code, 'unavailable')
  const artists = { [P.artists]: { artists: [samples.artist.artist_info] } }
  assert.deepEqual(signed(artists).music('isFavorite', { items: [{ ref: { type: 'artist', id: samples.artist.artist_info.id } }, { ref: { type: 'artist', id: '7000000000000000098' } }] }), { ids: [samples.artist.artist_info.id] })
})

test('测试连接：写出会员、会员歌和无损的情况', () => {
  const routes = { '/api/luna/v1/platform/search/sug/': samples.sug, '/luna/feed/playlist-square': samples.square }
  const run = (track, more) => signed({ ...routes, [P.track]: track, ...more }).raw('', 'test').data.message
  assert.match(run(full()), /小汽水（SVIP，\d{4}-\d\d-\d\d 到期）.*能放完整的，最高 AAC 128k。没有给无损/)
  assert.match(run(full(model => model.video_list.unshift(flac({ encrypt: true })))), /无损是加密文件（无损 FLAC），不取/)
  const plainFlac = full(model => model.video_list.unshift(flac()))
  assert.match(run(plainFlac), /最高 无损 FLAC$/)
  assert.match(run(plainFlac, { '/a/lossless': flacHead('....ftypM4A moov enca sinf frma fLaC') }), /最高 AAC 128k。无损是加密文件（无损 FLAC），不取/)
  assert.match(run(plainFlac, { '/a/lossless': new Error('断了') }), /有无损，但是没有读到文件/)
  assert.match(run(samples.vip), /只给了试听$/)
  assert.equal(failure(() => run(full(), { [P.me]: NO_LOGIN })).code, 'auth_required')
  assert.match(load(routes).raw('', 'test').data.message, /没有登录/)
})

test('登录信息不进说明、日志和存储', () => {
  const store = new Map(), plugin = signed({ [P.track]: samples.vip, [P.me]: NO_LOGIN, [P.lists]: { reply: { status: 500, body: SESSION } } }, { store })
  const errors = [() => plugin.music('resolve', { ref: VIP, tier: 'high' }), () => plugin.music('browse', { node: 'my.liked' }), () => plugin.account('refresh')].map(run => failure(run).message)
  for (const secret of [SESSION, UID]) assert.ok(![...errors, ...plugin.logs, ...store.values(), ...store.keys()].some(text => text.includes(secret)))
  assert.ok(!md5(UID).includes(UID))
})

test('人工验证的提示头：停一会儿，不当成登录失效', () => {
  const blocked = failure(() => signed({ [P.lists]: { reply: { body: {}, headers: { 'Bdturing-Verify': '{}' } } } }).music('browse', { node: 'my.playlists' }))
  assert.deepEqual([blocked.code, blocked.notAsked], ['rate_limited', true])
})
