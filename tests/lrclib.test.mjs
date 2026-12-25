import assert from 'node:assert/strict'
import test from 'node:test'
import { failure, load } from './host.mjs'

// 样例都是编的，结构照 2026-12-24 的真实回答。
const file = (body, more = '') => "version: '1.0'\nmetadata:\n  title: 夜航\n  duration_ms: 200000\nlines:\n" + body + more
const WORDS = file(`- text: It's 夜
  start_ms: 100
  end_ms: 900
  words:
  - text: 'It''s '
    start_ms: 100
  - text: 夜
    start_ms: 500
- text: "引号 \\"x\\""
  start_ms: 1000
  end_ms: 2000
  words:
  - text: 对不上
    start_ms: 1000
- text: ''
  start_ms: 2100
`, 'plain: |-\n  不是歌词行\n')
const record = (id, more) => ({ id, trackName: '夜航', artistName: '林一', albumName: '碟', duration: 200, instrumental: false, hasWordSync: false, plainLyrics: '词', syncedLyrics: '[00:01.00]词', ...more })
const open = (records, options = {}) => load('lrclib', { ...options, reply: options.reply || (({ url }) => {
  const got = /\/api\/get\/(\d+)/.exec(url)
  if (got) return { ...(records.find(one => String(one.id) === got[1]) ? { body: records.find(one => String(one.id) === got[1]) } : { status: 404, body: '{}' }) }
  return { body: records }
}) })
const wanted = more => ({ items: [{ title: '夜航', artists: ['林一', '林二'], durationMs: 200000, ...more }] })
const match = (plugin, more) => plugin.data('music.match', wanted(more)).results[0].items
const lyrics = (plugin, id) => plugin.data('music.lyrics', { ref: { type: 'track', id } })

test('找歌：时长对得上的才要，同一首留时间最细的一份', () => {
  const plugin = open([record(1), record(2, { hasWordSync: true, lyricsfile: WORDS, duration: 201.4 }), record(3, { trackName: '夜航 (Live)' }), record(4, { duration: 210, artistName: '别人' }), record(5, { artistName: '林二', syncedLyrics: null, plainLyrics: null })])
  assert.deepEqual(match(plugin).map(item => [item.ref.id, item.title, item.durationMs]), [['2', '夜航', 201400], ['3', '夜航 (Live)', 200000]])
  assert.match(plugin.requests[0].url, /track_name=%E5%A4%9C%E8%88%AA&artist_name=%E6%9E%97%E4%B8%80$/)
  assert.match(plugin.requests[0].headers['User-Agent'], /^FYMS-LRCLIB\//)
})

test('歌名带说明的找不到时，去掉说明再找一次', () => {
  const asked = []
  const plugin = open([], { reply: ({ url }) => { asked.push(new URL(url).searchParams.get('track_name')); return { body: asked.length > 1 ? [record(1)] : [] } } })
  assert.equal(match(plugin, { title: '夜航 (2024 Remaster)' }).length, 1)
  assert.deepEqual(asked, ['夜航 (2024 Remaster)', '夜航'])
  assert.equal(match(open([])).length, 0)
})

test('逐字歌词：时间算到下一个字，拼起来对不上的行只按行显示', () => {
  const plugin = open([record(2, { hasWordSync: true, lyricsfile: WORDS })])
  match(plugin)
  const { documents } = lyrics(plugin, '2')
  assert.equal(plugin.requests.length, 1, '找歌时已经拿到，不再问一次')
  assert.deepEqual(documents, [{ role: 'original', timing: 'word', lines: [
    { startMs: 100, endMs: 900, text: "It's 夜", words: [{ startMs: 100, durationMs: 400, text: "It's " }, { startMs: 500, durationMs: 400, text: '夜' }] },
    { startMs: 1000, endMs: 2000, text: '引号 "x"' }, { startMs: 2100, text: '' }] }])
})

test('看不懂的写法改用逐行的；纯音乐、只有文字、没有了', () => {
  const plugin = open([
    record(1, { hasWordSync: true, lyricsfile: file('- text: |-\n    折行\n  start_ms: 1\n') }), record(2, { instrumental: true, syncedLyrics: null, plainLyrics: null }), record(3, { syncedLyrics: null, plainLyrics: '一\n二' }),
  ])
  assert.deepEqual(lyrics(plugin, '1').documents, [{ role: 'original', timing: 'line', lrc: '[00:01.00]词' }])
  assert.deepEqual(lyrics(plugin, '2'), { documents: [], instrumental: true })
  assert.deepEqual(lyrics(plugin, '3').documents[0].lines.map(line => line.text), ['一', '二'])
  assert.equal(failure(() => lyrics(plugin, '9')).code, 'not_found')
})

test('限流时按对方说的等，不停掉整份配置；自己搭的服务器', () => {
  const busy = failure(() => match(open([], { reply: () => ({ status: 429, headers: { 'Retry-After': '120' }, body: '{}' }) })))
  assert.deepEqual([busy.code, busy.retryAfterMs, busy.notAsked], ['rate_limited', 120000, true])
  assert.match(busy.message, /2 分钟/)
  assert.equal(failure(() => match(open([], { reply: () => ({ status: 500, body: '' }) }))).code, 'unavailable')
  const own = open([record(1)], { config: { server: 'https://lrclib.net/' } })
  match(own)
  assert.match(own.requests[0].url, /^https:\/\/lrclib\.net\/api\/search/)
})
