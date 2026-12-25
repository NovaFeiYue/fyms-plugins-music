// 假的酷狗：按路径回答，并核对签名和加密。
import crypto from 'node:crypto'
import zlib from 'node:zlib'
import { fixture, load as loadPlugin, md5 } from './host.mjs'

export const samples = fixture('kugou')
export const ACCOUNT = Object.freeze({ userid: '100000001', token: 'f'.repeat(64), expiresAt: Date.parse('2030-01-01T00:00:00Z') })
const APP_SALT = 'OIlwieks28dk2k092lksi2UIkp', WEB_SALT = 'NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt'

// 换成测试自己的 RSA 密钥，这样能解开插件加密的内容。
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 1024 })
const modulus = Buffer.from(publicKey.export({ format: 'jwk' }).n, 'base64url').toString('hex')
export function openRSA(hex, plain) {
  const block = crypto.privateDecrypt({ key: privateKey, padding: crypto.constants.RSA_NO_PADDING }, Buffer.from(hex, 'hex'))
  if (plain) return JSON.parse(block.toString().replace(/\0+$/, ''))
  if (block[0] !== 0 || block[1] !== 2) throw new Error('RSA 的补齐不对')
  return JSON.parse(block.subarray(block.indexOf(0, 2) + 1).toString())
}
const swap = code => code.replace(/RSA_MODULUS = '[0-9a-f]+'\s*\+ '[0-9a-f]+'/, `RSA_MODULUS = '${modulus}'`)

function sealedKey(secret) { const mixed = md5(secret); return [Buffer.from(mixed.slice(0, 16)), Buffer.from(mixed.slice(16))] }
export function openSealed(request) {
  const { p } = request.query, who = openRSA(p), [key, iv] = sealedKey(who.aes)
  const cipher = crypto.createDecipheriv('aes-128-cbc', key, iv)
  const body = JSON.parse(Buffer.concat([cipher.update(Buffer.from(request.body, 'base64')), cipher.final()]).toString())
  const reply = answer => { const out = crypto.createCipheriv('aes-128-cbc', key, iv); return { bytes: Buffer.concat([out.update(JSON.stringify(answer)), out.final()]) } }
  return { who, body, reply }
}

// checkSign 用另一种写法核对签名。
function checkSign(request) {
  const { signature, ...values } = request.query
  if (!signature) return
  const joined = Object.keys(values).sort().map(key => `${key}=${values[key]}`).join('') + (request.body || '')
  if (![APP_SALT, WEB_SALT].some(salt => md5(salt + joined + salt) === signature)) throw new Error('签名不对：' + request.path)
  const names = Object.keys(request.query).filter(name => name !== 'signature')
  if (request.options.encoding !== 'bytes' && names.join() !== [...names].sort().join()) throw new Error('参数没有按名字排：' + request.path)
}

const DEVICE = { mid: '123456789', dfid: 'd'.repeat(24), at: Date.now() }
export const DFID = DEVICE.dfid
// load 默认已经登记过设备。routes 的键是路径，值是回答或 (请求, 请求体) => 回答。
export function load({ routes = {}, registered = true, store = new Map(), ...options } = {}) {
  if (registered && !store.has('device')) store.set('device', JSON.stringify(DEVICE))
  return loadPlugin('kugou', { store, ...options, patch: swap, reply: request => {
    checkSign(request)
    const found = routes[request.path] ?? routes[request.url.hostname + request.path]
    if (found === undefined) return null
    const body = typeof request.body === 'string' && request.body.startsWith('{') ? JSON.parse(request.body) : undefined
    const answer = typeof found === 'function' ? found(request, body) : found
    return answer && (answer.bytes || answer.status > 99 || answer instanceof Error || answer.headers) ? answer : { body: answer }
  } })
}

const KRC_KEY = [0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47, 0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e, 0x69]
export function sealKRC(content) {
  const packed = zlib.deflateSync(Buffer.from(content)).map((value, i) => value ^ KRC_KEY[i % 16])
  return Buffer.concat([Buffer.from('krc1'), packed]).toString('base64')
}
