import assert from 'node:assert/strict'
import test from 'node:test'
import zlib from 'node:zlib'
import { load, upstream } from './host.mjs'

// seal 用插件自己的密钥表反过来加密，造出逐字歌词的测试数据。解密对不对由下面那段真实的密文证明。
function seal(plugin, content) {
  const packed = zlib.deflateSync(Buffer.from(content))
  const padded = Buffer.concat([packed, Buffer.alloc((8 - packed.length % 8) % 8)])
  return plugin.evaluate(`(hex => {
    const [first, second, third] = [0, 8, 16].map(at => desKeys(LYRIC_KEY.slice(at, at + 8)))
    const data = desCipher([first, backward(second), third])(bytes.fromHex(hex))
    return bytes.toHex(data).toUpperCase()
  })`)(padded.toString('hex'))
}
const wrap = lines => `<?xml version="1.0" encoding="utf-8"?>\n<QrcInfos>\n<LyricInfo LyricCount="1">\n<Lyric_1 LyricType="1" LyricContent="${lines}"/>\n</LyricInfo>\n</QrcInfos>`
const ask = plugin => plugin.music('lyrics', { ref: { type: 'track', id: '000000000000aa' } })
function withLyrics(make) {
  const gateway = {}
  const plugin = load({ gateway })
  gateway.GetPlayLyricInfo = { code: 0, data: make(content => seal(plugin, content)) }
  return ask(plugin)
}

test('解开上游真实的密文：纯音乐', () => {
  const plugin = load({ gateway: { GetPlayLyricInfo: upstream.GetPlayLyricInfo } })
  const hex = upstream.GetPlayLyricInfo.data.lyric
  assert.match(hex, /^[0-9A-F]{144}$/)
  assert.equal(plugin.evaluate(`openLyric('${hex}', lyricCipher())`), '[00:00:00]此歌曲为没有填词的纯音乐，请您欣赏')
  assert.deepEqual(ask(plugin), { documents: [], instrumental: true })
})

test('逐字歌词：时间从歌曲开头算，括号和引号不会认错', () => {
  const { documents } = withLyrics(seal => ({
    lyric: seal(wrap('[ti:歌名]\n[kana:1よ(10,20)]\n[0,900]测(0,300)试(300,300)\n[1000,2000]说(1000,200)"(1200,100)好(1300,200)"(1500,100)((1600,50)hi)(1650,100) (1750,0)\n[4000,500]は(4000,250)い(3900,250)\n[5000,10]か(5000,10)')), trans: '', roma: '',
  }))
  assert.equal(documents.length, 1)
  const [doc] = documents
  assert.equal(doc.timing, 'word')
  assert.equal(doc.lines.length, 4)
  assert.deepEqual(doc.lines[0], { startMs: 0, endMs: 900, text: '测试', words: [{ startMs: 0, durationMs: 300, text: '测' }, { startMs: 300, durationMs: 300, text: '试' }] })
  assert.equal(doc.lines[1].text, '说"好"(hi)')
  assert.deepEqual(doc.lines[2].words.map(word => word.startMs), [4000, 4000], '倒退的时间要拉平')
  for (const line of doc.lines) line.words.reduce((last, word) => { assert.ok(word.startMs >= last); return word.startMs }, 0)
})

test('翻译和罗马音各是一份，// 和说明行去掉', () => {
  const { documents } = withLyrics(seal => ({
    lyric: seal(wrap('[0,100]一(0,100)\n[100,100]二(100,100)\n[200,100]三(200,100)\n[1000,500]こ(1000,200)ん(1200,300)')),
    trans: seal('[ti:歌名]\n[00:00.00]//\n[00:01.00]你好\n[00:02.00]\n'), roma: seal(wrap('[1000,500]ko (1000,200)n (1200,300)')),
  }))
  assert.deepEqual(documents.map(doc => [doc.role, doc.lang, doc.timing]), [['original', 'ja', 'word'], ['translation', 'zh', 'line'], ['romanization', 'ja-Latn', 'word']])
  assert.equal(documents[1].lrc, '[00:01.00]你好')
  assert.equal(documents[2].lines[0].text, 'ko n')
})

test('没加密的歌词是 base64，照样能读', () => {
  const { documents } = withLyrics(() => ({ lyric: Buffer.from('[ar:x]\n[00:01.00]第一句\n[00:02.00]第二句').toString('base64'), trans: '', roma: '' }))
  assert.deepEqual(documents, [{ role: 'original', lang: 'zh', timing: 'line', lrc: '[00:01.00]第一句\n[00:02.00]第二句' }])
})

test('没有歌词返回空列表，不算出错', () => {
  assert.deepEqual(ask(load({ gateway: { GetPlayLyricInfo: upstream['GetPlayLyricInfo:missing'] } })), { documents: [] })
  assert.deepEqual(withLyrics(() => ({ lyric: '', trans: '', roma: '' })), { documents: [] })
})

test('解不开时算暂时失败，不能当成没有歌词', () => {
  const plugin = load({ gateway: { GetPlayLyricInfo: { code: 0, data: { lyric: 'AB'.repeat(32) } } } })
  assert.throws(() => ask(plugin), { code: 'unavailable' })
})
