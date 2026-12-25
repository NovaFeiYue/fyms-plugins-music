// 把这里的 SVG 转成各插件的 icon.png（192×192）。要有 Node 22 以上，在 icons 目录运行：
//   npm install
//   node build.mjs
// 图标叫「目录名.svg」，对应 plugins/目录名/icon.png；template.svg 是全部模板用的默认图标。
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Resvg } from '@resvg/resvg-js'

const root = join(import.meta.dirname, '..')
const folders = name => existsSync(join(root, name)) ? readdirSync(join(root, name), { withFileTypes: true }).filter(item => item.isDirectory()).map(item => join(root, name, item.name)) : []

for (const file of readdirSync(join(root, 'icons')).filter(name => name.endsWith('.svg')).sort()) {
  const name = file.slice(0, -4)
  const png = new Resvg(readFileSync(join(root, 'icons', file), 'utf8'), { fitTo: { mode: 'width', value: 192 }, font: { loadSystemFonts: false } }).render().asPng()
  const targets = name === 'template' ? folders('templates') : [join(root, 'plugins', name)]
  for (const target of targets) {
    if (!existsSync(target)) throw new Error(`${file} 没有对应的目录 ${target}`)
    writeFileSync(join(target, 'icon.png'), png)
  }
  console.log(`${name}  ${png.length} 字节`)
}
