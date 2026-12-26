// 在 Node 里模拟 FYMS 给插件的函数。请求由测试给出的 reply 回答，不联网。
import crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { handed, plain, texts } from './texts.mjs'

const read = path => readFileSync(new URL('../plugins/' + path, import.meta.url), 'utf8')

// load 装好一份插件。reply(请求) 返回 { status?, headers?, body? }，body 可以是对象。
export function load(name, { reply = () => undefined, config = {}, store = new Map(), hosts: more = [], credential = null } = {}) {
  const manifest = JSON.parse(read(name + '/plugin.json')), requests = [], logs = []
  const hosts = (manifest.permissions.http || []).flatMap(item => item.hosts).concat(more)
  const sandbox = { ...texts(manifest), config, credential, log: (...parts) => logs.push(plain(parts.join(' '))), definePlugin: plugin => { sandbox.plugin = plugin } }
  sandbox.http = {
    fetch(url, options = {}) {
      const host = new URL(url).hostname
      if (!hosts.some(item => item.startsWith('*.') ? host.endsWith(item.slice(1)) : host === item)) throw new Error('清单里没有允许访问 ' + host)
      if (options.bucket && !manifest.limits.buckets[options.bucket]) throw new Error('清单里没有限速桶 ' + options.bucket)
      const request = { url, redirect: options.redirect, method: options.method || 'GET', headers: options.headers || {}, body: plain(options.body), json: options.body && /^\{/.test(options.body) ? JSON.parse(options.body) : undefined }
      requests.push(request)
      const got = reply(request)
      if (!got) throw new Error('测试没有准备这个请求：' + url)
      if (got instanceof Error) throw got
      return { status: 200, url, headers: {}, cookies: {}, ...got, body: typeof got.body === 'string' ? got.body : JSON.stringify(got.body ?? '') }
    },
  }
  sandbox.store = {
    get: key => { const saved = store.get(key); return saved === undefined ? null : JSON.parse(saved) },
    set: (key, value) => { store.set(key, JSON.stringify(value)) }, delete: key => { store.delete(key) },
  }
  sandbox.url = { resolve: (base, href) => new URL(href, base).href, queryEscape: encodeURIComponent }
  const hash = name => value => crypto.createHash(name).update(value).digest('hex')
  sandbox.crypto = { sha1: hash('sha1'), md5: hash('md5'), sha256: hash('sha256') }
  sandbox.bytes = { random: size => new Uint8Array(crypto.randomBytes(size)), toHex: data => Buffer.from(data).toString('hex') }
  vm.createContext(sandbox)
  const script = new vm.Script(read(name + '/main.js'), { filename: name + '/main.js' })
  // 正式运行时每次调用都从头执行一遍，变量不会留到下一次。
  const run = (path, q = {}, ctx = {}) => {
    script.runInContext(vm.createContext({ ...sandbox, definePlugin: plugin => { sandbox.plugin = plugin } }))
    const method = path.split('.').reduce((value, key) => value[key], sandbox.plugin)
    const result = handed(() => method(q, { purpose: 'interactive', attempt: 1, instanceId: 'i1', callId: 'c1', deadlineMs: Date.now() + 8000, ...ctx }))
    if (result.ok !== true || result.data === undefined) throw new Error('返回值不是 { ok: true, data }')
    return result
  }
  return { requests, logs, store, manifest, run, login: value => { sandbox.credential = value }, data: (path, q, ctx) => run(path, q, ctx).data }
}

export function failure(run) {
  try { run() } catch (e) { return e }
  throw new Error('应该出错，却成功了')
}
