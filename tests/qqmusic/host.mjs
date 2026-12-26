// 在 Node 里模拟 FYMS 给插件的函数，请求由测试给出的回答代替，不联网。
import crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import zlib from 'node:zlib'
import { handed, plain, texts } from '../texts.mjs'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const pluginFile = (name, file) => read(`../../plugins/${name}/${file}`)
export const upstream = JSON.parse(read('./fixtures/upstream.json'))
export const manifest = manifestOf('qqmusic')
function manifestOf(name) { return JSON.parse(pluginFile(name, 'plugin.json')) }

const hash = (name, value) => crypto.createHash(name).update(value).digest('hex')

// 假凭据，每一项都是编出来的。
export const ACCOUNT = Object.freeze({
  musicid: '100000001', musickey: 'Q_H_L_fake_music_key', loginType: '2', euin: 'oFakeEuin**', openid: 'FAKEOPENID', refreshKey: 'fake_refresh_key',
  expiresAt: Date.parse('2030-01-01T00:00:00Z'),
})

// load 装好一份插件。reply(请求) 返回 { status?, headers?, body?, cookies? }；gateway 是给统一网关用的简写，见 answers。
export function load({ credential = null, gateway = {}, reply, store = new Map(), instanceId = 'i-1', patch = code => code, name = 'qqmusic', ws } = {}) {
  const source = pluginFile(name, 'main.js'), limits = manifestOf(name)
  const requests = [], logs = []
  const sandbox = { ...texts(limits), console, definePlugin: plugin => { sandbox.plugin = plugin }, credential, config: {}, log: (...parts) => logs.push(plain(parts.join(' '))) }
  if (ws) sandbox.ws = ws(data => sandbox.wrap(data), limits) // 不给就是没有 ws 的旧版 FYMS
  const fetch = (address, options = {}) => {
    const request = { url: address, method: options.method || 'GET', headers: options.headers || {}, body: plain(options.body), options }
    checkAllowed(address, options, limits)
    requests.push(request)
    const got = address.startsWith('https://u.y.qq.com/cgi-bin/musics.fcg') ? answers(request, gateway) : reply && reply(request)
    if (!got) throw new Error('测试没有准备这个请求：' + address)
    if (got instanceof Error) throw got
    const headers = got.headers || {}
    return { status: got.status || 200, url: address, headers, headers_all: got.headersAll || {}, cookies: got.cookies || {}, body: got.body ?? '' }
  }
  Object.assign(sandbox, {
    http: { fetch },
    store: {
      get: key => store.has(key) ? JSON.parse(store.get(key)) : null, set: (key, value) => { store.set(key, JSON.stringify(value)) }, delete: key => { store.delete(key) },
    },
    crypto: {
      md5: value => hash('md5', value), sha1: value => hash('sha1', value), sha256: value => hash('sha256', value),
      aesEncrypt: (value, key, iv) => { const c = crypto.createCipheriv('aes-128-cbc', key, iv); return c.update(value, 'utf8', 'base64') + c.final('base64') },
      encrypt: (mode, key, iv, data) => { const c = crypto.createCipheriv({ 'aes-ecb': 'aes-128-ecb' }[mode], Buffer.from(key), iv); return wrap(Buffer.concat([c.update(Buffer.from(data)), c.final()])) },
    },
    url: { resolve: (base, href) => new URL(href, base).href, queryEscape: encodeURIComponent },
  })
  const context = vm.createContext(sandbox)
  // Uint8Array 要用插件那个环境里的，和正式运行时一样。
  const wrap = vm.runInContext('data => Uint8Array.from(data)', context)
  sandbox.wrap = wrap
  sandbox.bytes = {
    fromText: value => wrap(Buffer.from(value)), toText: data => Buffer.from(data).toString(), fromHex: value => wrap(Buffer.from(value, 'hex')),
    toHex: data => Buffer.from(data).toString('hex'), fromBase64: value => wrap(Buffer.from(value, 'base64')), toBase64: data => Buffer.from(data).toString('base64'),
    random: length => wrap(crypto.randomBytes(length)),
  }
  sandbox.compress = { inflate: data => wrap(zlib.inflateSync(Buffer.from(data))) }
  vm.runInContext(patch(source), context, { filename: 'main.js' })
  const run = (extension, method, args = {}, ctx = {}) => {
    const target = extension ? sandbox.plugin[extension] : sandbox.plugin
    const full = { purpose: 'interactive', attempt: 1, instanceId, callId: 'c1', deadlineMs: Date.now() + 20000, ...(credential ? { account: { id: 'a1', scope: 'site' } } : {}), ...ctx }
    return handed(() => target[method](args, full))
  }
  return {
    requests, logs, store, context, evaluate: code => vm.runInContext(code, context),
    music: (method, args, ctx) => run('music', method, args, ctx).data, account: (method, args, ctx) => run('account', method, args, ctx).data,
    raw: run, asked: () => requests.filter(request => request.body && request.url.includes('musics.fcg')).map(request => JSON.parse(request.body)),
  }
}

function checkAllowed(address, options, manifest) {
  const host = new URL(address).hostname
  const allowed = manifest.permissions.http.flatMap(item => item.hosts).some(item => item.startsWith('*.') ? host.endsWith(item.slice(1)) : host === item)
  if (!allowed) throw new Error('清单里没有允许访问 ' + host)
  if (options.bucket && !manifest.limits.buckets[options.bucket]) throw new Error('清单里没有限速桶 ' + options.bucket)
}

// answers 按方法名回答统一网关的请求，并核对签名。gateway 的键是方法名，值是 { code, data }，或者 (参数, 公共参数) => 前者。
// 没写的从录下的响应里找。
function answers(request, gateway) {
  const body = JSON.parse(request.body)
  const given = new URL(request.url).searchParams.get('sign')
  if (given !== expectedSign(request.body)) throw new Error('签名不对')
  const result = { code: 0 }
  for (const [name, item] of Object.entries(body)) {
    if (name === 'comm') continue
    const found = gateway[item.method] ?? recorded(item)
    const answer = typeof found === 'function' ? found(item.param, body.comm, item) : found
    if (!answer) throw new Error('测试没有准备 ' + item.method)
    if (answer instanceof Error) return answer
    result[name] = answer
  }
  if (gateway.outer) Object.assign(result, gateway.outer)
  return { body: JSON.stringify(result) }
}
function recorded({ method, param }) { return upstream[method === 'DoSearchForQQMusicMobile' ? method + ':' + param.search_type : method] }

// 用另一种写法照文档第 2.5 节算签名，核对插件的结果。
export function expectedSign(body) {
  const digest = hash('sha1', body).toUpperCase()
  const mask = [89, 39, 179, 150, 218, 82, 58, 252, 177, 52, 186, 123, 120, 64, 242, 133, 143, 161, 121, 179]
  const middle = Buffer.from(Buffer.from(digest, 'hex').map((value, i) => value ^ mask[i])).toString('base64').replace(/[\\/+=]/g, '')
  const head = [23, 14, 6, 36, 16, 7, 19].map(i => digest[i]).join(''), tail = [16, 1, 32, 12, 19, 27, 8, 5].map(i => digest[i]).join('')
  return ('zzc' + head + middle + tail).toLowerCase()
}

export function failure(run) {
  try { run() } catch (e) { return e }
  throw new Error('应该出错，却成功了')
}
