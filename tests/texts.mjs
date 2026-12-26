// fyms.t 的替身。和 FYMS 一样，返回的文字里用标记带着几种语言，插件交出去以后才换回原文，所以拿它比较、截断的写法在这里会出错。
// 设 FYMS_OLD=1 时没有 fyms，和旧版 FYMS 一样。
const MARKED = /\uFDD0([^\uFDD0-\uFDD2]*)(?:\uFDD1[^\uFDD0-\uFDD2]*)*\uFDD2/g

// plain 只留原文。
export const plain = value => typeof value === 'string' ? value.replace(MARKED, '$1') : value

const fill = (text, values, lang) => text.replace(/\{(\w+)(?:\|([^|}]*)\|([^|}]*)|:\w+)?\}/g, (slot, name, one, many) => {
  if (values[name] === undefined) throw new Error('没有给参数 ' + name)
  if (many !== undefined) return Number(values[name]) === 1 ? one : many
  const parts = [].concat(values[name]).map(value => lang ? String(value).replace(MARKED, all => all.slice(1, -1).split('\uFDD1').find(part => part.startsWith(lang))?.slice(1) ?? plain(all)) : plain(String(value)))
  return parts.join(lang === '2' ? ', ' : '、')
})

// texts 给脚本用的 fyms。译文没写全就报错。
export function texts(manifest) {
  if (process.env.FYMS_OLD) return {}
  return { fyms: { t(code, text, values = {}) {
    const all = ['zh-TW', 'en'].map(lang => manifest.i18n[lang].messages[code])
    if (all.some(one => !one)) throw new Error('没有译文 ' + code)
    return '\uFDD0' + fill(text, values) + all.map((one, i) => '\uFDD1' + (i + 1) + fill(one, values, String(i + 1))).join('') + '\uFDD2'
  } } }
}

// handed 是 FYMS 收到的样子：返回内容、错误说明都换回原文。
export function handed(run) {
  try { return JSON.parse(plain(JSON.stringify(run()))) } catch (e) {
    e.message = plain(e.message)
    throw e
  }
}
