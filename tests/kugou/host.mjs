// 在 Node 里模拟 FYMS 给插件的函数，请求由测试给出的回答代替，不联网。
import crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import zlib from 'node:zlib'
import { handed, plain, texts } from '../texts.mjs'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
export const fixture = name => JSON.parse(read(`./fixtures/${name}.json`))
export const manifestOf = name => JSON.parse(read(`../../plugins/${name}/plugin.json`))
export const md5 = value => crypto.createHash('md5').update(value).digest('hex')

export function allowed(address, manifest) {
  const host = new URL(address).hostname
  return manifest.permissions.http.flatMap(item => item.hosts).some(item => item.startsWith('*.') ? host.endsWith(item.slice(1)) : host === item)
}

// load 装好一份插件。reply(请求) 返回 { status?, headers?, body?, bytes? }，body 是对象时转成 JSON。
export function load(name, { credential = null, config = {}, reply = () => null, store = new Map(), instanceId = 'i-1', patch = code => code } = {}) {
  const manifest = manifestOf(name), requests = [], logs = []
  const sandbox = { ...texts(manifest), console, definePlugin: plugin => { sandbox.plugin = plugin }, credential, config, log: (...parts) => logs.push(plain(parts.join(' '))) }
  const fetch = (address, options = {}) => {
    const url = new URL(address)
    const request = { address, url, path: url.pathname, query: Object.fromEntries(url.searchParams), method: options.method || 'GET', headers: options.headers || {}, body: plain(options.body), options }
    if (!allowed(address, manifest)) throw new Error('清单里没有允许访问 ' + url.hostname)
    if (options.bucket && !manifest.limits.buckets[options.bucket]) throw new Error('清单里没有限速桶 ' + options.bucket)
    requests.push(request)
    const got = reply(request)
    if (!got) throw new Error('测试没有准备这个请求：' + address)
    if (got instanceof Error) throw got
    const body = got.bytes ? wrap(got.bytes) : typeof got.body === 'string' ? got.body : JSON.stringify(got.body ?? '')
    return { status: got.status || 200, url: address, headers: got.headers || {}, headers_all: {}, cookies: got.cookies || {}, body: options.encoding === 'bytes' && !got.bytes ? wrap(Buffer.from(body)) : body }
  }
  const aes = (make, algorithm, key, iv, data) => {
    const cipher = make(`aes-${key.length * 8}-${algorithm.slice(4)}`, Buffer.from(key), iv && Buffer.from(iv))
    return wrap(Buffer.concat([cipher.update(Buffer.from(data)), cipher.final()]))
  }
  Object.assign(sandbox, {
    http: { fetch },
    store: { get: key => store.has(key) ? JSON.parse(store.get(key)) : null, set: (key, value) => { store.set(key, JSON.stringify(value)) }, delete: key => { store.delete(key) } },
    crypto: { md5, encrypt: (algorithm, key, iv, data) => aes(crypto.createCipheriv, algorithm, key, iv, data), decrypt: (algorithm, key, iv, data) => aes(crypto.createDecipheriv, algorithm, key, iv, data) },
    url: { resolve: (base, href) => new URL(href, base).href },
  })
  const context = vm.createContext(sandbox)
  // Uint8Array 要用插件那个环境里的，和正式运行时一样。
  const wrap = vm.runInContext('data => Uint8Array.from(data)', context)
  sandbox.bytes = {
    fromText: value => wrap(Buffer.from(value)), toText: data => Buffer.from(data).toString(), fromHex: value => wrap(Buffer.from(value, 'hex')), toHex: data => Buffer.from(data).toString('hex'),
    fromBase64: value => wrap(Buffer.from(value, 'base64')), toBase64: data => Buffer.from(data).toString('base64'), random: length => wrap(crypto.randomBytes(length)),
  }
  sandbox.compress = { inflate: data => wrap(zlib.inflateSync(Buffer.from(data))) }
  vm.runInContext(patch(read(`../../plugins/${name}/main.js`)), context, { filename: name + '.js' })
  const run = (extension, method, args = {}, ctx = {}) => {
    const target = extension ? sandbox.plugin[extension] : sandbox.plugin
    const full = { purpose: 'interactive', attempt: 1, instanceId, callId: 'c1', deadlineMs: Date.now() + 20000, ...(credential ? { account: { id: 'a1', scope: 'site' } } : {}), ...ctx }
    return handed(() => target[method](args, full))
  }
  return {
    requests, logs, store, evaluate: code => vm.runInContext(code, context), raw: run,
    music: (method, args, ctx) => run('music', method, args, ctx).data, account: (method, args, ctx) => run('account', method, args, ctx).data,
  }
}

export function failure(run) {
  try { run() } catch (e) { return e }
  throw new Error('应该出错，却成功了')
}

// images 收集返回内容里的全部图片和音频地址。
export function addresses(value, found = []) {
  if (Array.isArray(value)) value.forEach(item => addresses(item, found))
  else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) key === 'url' || key === 'template' || key === 'avatar' ? found.push(item) : addresses(item, found)
  return found
}
