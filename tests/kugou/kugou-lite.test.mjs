// node --test tests/kugou-lite.test.mjs。假服务器只接受各用例列出的请求，模拟每次调用重新加载插件。
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'

const source = readFileSync(new URL('../../plugins/kugou/main.js', import.meta.url), 'utf8')
const md5 = value => createHash('md5').update(value).digest('hex')
const user = { userid: '42', token: randomBytes(24).toString('hex') }
const lite = { ...user, platform: 'lite' }
const ok = data => ({ status: 1, data })
const profile = '/v3/get_my_info', vip = '/v1/get_union_vip', tracker = '/v5/url'
const ticket = '/v2/qrcode', poll = '/v2/get_userinfo_qrcode'
const product = { busi_type: 'concept', product_type: 'svip', is_vip: 1, is_paid_vip: 1, paid_vip_expire_time: '2098-03-02 14:30:00' }
const both = { is_vip: 1, vip_end_time: '2099-05-11 00:00:00', busi_vip: [{ ...product, product_type: 'tvip' }, product] }

function server(routes, credential, store = new Map()) {
  const paths = [], errors = []
  store.set('device', { mid: '1', dfid: 'one' })
  store.set('lite:device', { mid: '2', dfid: 'two' })
  const run = (action, args = {}) => {
    let api
    const ctx = vm.createContext({
      config: {}, credential, store, definePlugin: p => { api = p }, crypto: { md5 },
      log: msg => { assert.ok(!msg.includes(user.token)) },
      bytes: { random: randomBytes, fromText: s => Buffer.from(s), toHex: b => Buffer.from(b).toString('hex') },
      http: { fetch(address, options) {
        const { pathname: path, searchParams } = new URL(address)
        const { signature, ...q } = Object.fromEntries(searchParams)
        paths.push(path)
        const web = path === ticket || path === poll
        const isLite = q.clientver === '11440' || q.appid === '3116'
        const app = vm.runInContext(isLite ? 'LITE' : 'STANDARD', ctx)
        const salt = web ? vm.runInContext('WEB_SALT', ctx) : app.salt
        const message = Object.keys(q).sort().map(k => k + '=' + q[k]).join('') + (options.body || '')
        try {
          assert.equal(options.redirect, 'manual')
          assert.equal(q.mid, isLite ? '2' : '1')
          assert.equal(q.dfid, isLite ? 'two' : 'one')
          assert.ok(md5(salt + message + salt) === signature, '签名不符')
          if (web) assert.ok(!q.token && !q.userid)
          if (path === tracker) assert.ok(q.key === md5(q.hash + app.playSalt + q.appid + q.mid + (q.userid || 0)))
          assert.ok(Object.hasOwn(routes, path), '意外请求 ' + path)
          const route = routes[path]
          const reply = typeof route === 'function' ? route(q, options.body && JSON.parse(options.body)) : route
          return { status: 200, body: JSON.stringify(reply) }
        } catch (e) {
          errors.push(e)
          throw e
        }
      } },
    })
    vm.runInContext(source, ctx)
    const [group, method] = action.split('.')
    const result = api[group][method](args, { instanceId: 'test' })
    if (errors.length) throw errors[0]
    return JSON.parse(JSON.stringify(result.data))
  }
  return { run, paths }
}

test('两种扫码同时进行，出码、等待、待确认、过期、完成各自沿用选中的版本', () => {
  let status = 1
  const { run } = server({
    [ticket]: q => {
      assert.equal(q.appid, '1001')
      assert.equal(q.srcappid, '2919')
      return ok({ qrcode: new URL(q.qrcode_txt).searchParams.get('appid'), qrcode_img: 'data:image/png;base64,AAAA' })
    },
    [poll]: q => {
      assert.equal(q.appid, q.qrcode)
      assert.equal(!!q.dev, q.appid === '3116')
      return ok({ status, ...user })
    },
    [profile]: (q, body) => {
      assert.equal(body.userid, 42)
      assert.equal(body.p.length, 256)
      return ok({ nickname: '小雨' })
    },
    [vip]: q => {
      assert.equal(q.busi_type, 'concept')
      assert.ok(q.token === user.token)
      return ok(both)
    },
  })
  const methods = run('account.methods').items
  assert.deepEqual(methods.map(m => m.label), ['酷狗音乐', '酷狗概念版', '粘贴凭据'])
  const begin = method => run('account.start', { method })
  const a = begin('qrcode'), b = begin('lite')
  assert.equal(b.step, 'qrcode')
  assert.ok(!b.state.includes(user.token))
  const next = step => run('account.poll', { state: step.state })
  const wait = next(b)
  assert.match(wait.message, /酷狗概念版/)
  assert.match(next(a).message, /酷狗音乐/)
  status = 2
  const confirming = next(wait)
  assert.match(confirming.message, /确认/)
  status = 0
  assert.match(next(begin('lite')).message, /过期/)
  status = 4
  const done = next(confirming)
  assert.equal(done.credential.platform, 'lite')
  assert.equal(done.profile.name, '小雨')
  assert.equal(done.profile.plan, '酷狗概念版 VIP')
  assert.equal(done.profile.planExpiresAt, Date.UTC(2098, 2, 2, 6, 30))
  assert.equal(next(a).profile.plan, '豪华VIP')
})

test('两版会员互不冒用，过期、附赠、失效和未查到都有区别', () => {
  const read = (data, who = lite) => server({ [profile]: ok({ nickname: '小雨' }), [vip]: ok(data) }, who).run('account.status').profile
  assert.equal(read({ busi_vip: [product] }, user).plan, '普通用户')
  assert.equal(read({ ...product, vip_end_time: '2099-04-01' }, user).plan, '普通用户')
  for (const item of [{ is_vip: 0 }, { product_type: 'tvip' }, { busi_type: 'other' }, { paid_vip_expire_time: '2020-01-01' }]) {
    const value = read({ ...both, busi_vip: [{ ...product, ...item }] })
    assert.match(value.plan, /普通用户/)
    assert.equal(value.planExpiresAt, undefined)
  }
  assert.match(read({}).plan, /暂不可用/)
  assert.match(read({ products: [{ ...product, product_type: 'wvip' }] }).plan, /随心畅听包/)
  assert.equal(read({ busi_vip: [{ ...product, paid_vip_expire_time: 4050000000 }] }).planExpiresAt, 4050000000000)
  const verify = server({ [profile]: q => { assert.equal(q.appid, '3116'); return ok({ nickname: '小雨' }) } }, lite)
  assert.equal(verify.run('account.refresh').credential.platform, 'lite')
  const expired = server({ [profile]: { status: 0, error_code: 20018 } }, lite)
  assert.throws(() => expired.run('account.refresh'), { code: 'auth_required' })
})

test('登录后资料暂时不可用时保留扫码昵称，不把上游错误写入日志', () => {
  const { run } = server({
    [poll]: () => ok({ ...user, status: 4, nickname: '阿南' }),
    [profile]: () => ({ status: 0, error_code: 500 }),
    [vip]: () => ({ status: 0, error_code: 500, message: user.token }),
  })
  const result = run('account.poll', { state: JSON.stringify({ way: 'qrcode', platform: 'lite', ticket: 'test' }) })
  assert.equal(result.step, 'done')
  assert.equal(result.profile.name, '阿南')
  assert.match(result.profile.plan, /暂不可用/)
  assert.equal(result.profile.planExpiresAt, undefined)
})

const hashes = ['a', 'b', 'c', 'd'].map(v => v.repeat(32))
const ref = { type: 'track', id: '17' }
const hint = JSON.stringify({ h: hashes, p: [10, 10, 10, 10], d: 180000 })
const allowed = (extName, bitRate) => ({ status: 1, url: ['https://example.com/audio'], extName, bitRate })
const denied = { status: 2, fail_process: ['pkg'] }
const clip = { ...allowed('mp3', 128000), hash_offset: { start_ms: 0, end_ms: 60000, start_byte: 0, end_byte: 499 } }
const levels = ['128', '320', 'flac', 'high']
function resolve(tier, reply, who = lite) {
  const asked = []
  const { run } = server({ [tracker]: q => {
    const concept = who?.platform === 'lite'
    assert.equal(q.appid, concept ? '3116' : '1005')
    assert.equal(q.pid, concept ? '411' : '2')
    assert.equal(q.page_id, concept ? '967177915' : '151369488')
    assert.equal(q.clientver, '11430')
    assert.ok(q.token === who?.token)
    assert.equal(q.hash, hashes[levels.indexOf(q.quality)])
    asked.push(q.quality)
    return q.IsFreePart === '1' ? clip : reply(q)
  } }, who)
  return { data: run('music.resolve', { ref, hint, tier }), asked }
}

test('每档用对应的文件和概念版播放参数，取到整首后停止', () => {
  for (const [i, tier] of ['standard', 'high', 'lossless', 'hires'].entries()) {
    const { data, asked } = resolve(tier, q => ({ ...allowed(i < 2 ? 'mp3' : 'flac', i === 0 ? 128000 : 320000), hash: q.hash }))
    assert.deepEqual(asked, [levels[i]])
    assert.deepEqual(data.available.map(v => v.tier), [tier])
    assert.equal(data.variants[0].tier, tier)
  }
  assert.equal(resolve('standard', () => allowed('mp3', 128000), user).data.variants[0].tier, 'standard')
  assert.equal(resolve('hires', assert.fail, null).data.denied.reason, 'account')
})

test('无损不通仍试 320k，返回降档、加密文件、仅给试听都不能标成无损', () => {
  const { data, asked } = resolve('hires', q => q.quality === '320' ? allowed('mp3', 320000) : denied)
  assert.deepEqual(asked, ['high', 'flac', '320'])
  assert.deepEqual(data.available.map(v => v.tier), ['high'])
  assert.equal(resolve('hires', () => allowed('mp3', 128000)).data.variants[0].tier, 'standard')
  for (const answer of [denied, clip, allowed('kgm'), allowed('mflac')]) {
    const { data } = resolve('lossless', () => answer)
    assert.equal(data.denied.reason, answer === denied ? 'vip' : 'other')
    assert.deepEqual(data.available, [])
    assert.equal(data.variants[0].preview.durationMs, 60000)
    assert.equal(data.variants[0].cache, undefined)
  }
})

test('提示登录失效、风控或单独购买时不换版本', () => {
  for (const [error_code, code] of [[20018, 'auth_expired'], [20028, 'rate_limited']]) {
    const { run, paths } = server({ [tracker]: { status: 0, error_code } }, lite)
    assert.throws(() => run('music.resolve', { ref, tier: 'lossless', hint }), { code })
    assert.deepEqual(paths, [tracker])
  }
  assert.equal(resolve('standard', () => ({ status: 2, fail_process: ['buy'] })).data.denied.reason, 'purchase')
})

test('云歌单、我喜欢、取消收藏仅使用概念版账号下的目录和歌曲编号', () => {
  const own = { list_create_userid: 42, type: 0, name: '自己的歌单', list_create_listid: 3, listid: 13 }
  const liked = { ...own, name: '我喜欢', listid: 14, is_def: 2, list_create_listid: 4 }
  const song = { mixsongid: 17, fileid: 73, name: '小雨 - 湖边' }
  const routes = {
    '/v7/get_all_list': q => {
      assert.equal(q.appid, '3116')
      assert.ok(q.token === user.token)
      return ok({ info: [own, liked] })
    },
    '/v4/get_list_all_file_v3': (q, body) => {
      assert.equal(q.appid, '3116')
      assert.ok([13, 14].includes(body.listid))
      return ok({ songs: [song], count: 1 })
    },
    '/v4/delete_songs': (q, body) => {
      assert.equal(q.appid, '3116')
      assert.equal(body.listid, 14)
      assert.deepEqual(body.data, [{ fileid: 73 }])
      return ok({})
    },
  }
  const { run } = server(routes, lite)
  const item = run('music.browse', { node: 'my.playlists' }).sections[0].items[0]
  assert.equal(item.ref.id, 'collection_3_42_3_0')
  assert.equal(run('music.children', { ref: item.ref, relation: 'tracks' }).items[0].ref.id, '17')
  assert.equal(run('music.browse', { node: 'my.liked' }).items[0].ref.id, '17')
  assert.deepEqual(run('music.favorite', { items: [{ ref }], on: false }).done, ['17'])
  const anonymous = server({ '/pubsongs/v2/get_other_list_file_nofilt': q => { assert.ok(!q.token); return ok({}) } })
  assert.throws(() => anonymous.run('music.get', { ref: item.ref }), { code: 'not_found' })
})
