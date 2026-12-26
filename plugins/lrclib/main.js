// LRCLIB 歌词。一个免费、开放的歌词库，接口说明 https://lrclib.net/docs。
// 只用来补歌词：FYMS 先用 match 找到同一首歌，再用 lyrics 取它的歌词。

// 给人看的话用 t(代码, 原文, 参数) 写，译文在 plugin.json 的 i18n 里。旧版 FYMS 没有 fyms，只显示原文。
const t = typeof fyms === 'undefined' ? (code, text, values) => text.replace(/\{(\w+)\}/g, (slot, name) => [].concat(values[name]).join('、')) : fyms.t

const DEFAULT_SERVER = 'https://lrclib.net'
const AGENT = 'FYMS-LRCLIB/0.1 (https://github.com/NovaFeiYue/fyms-plugins-music)' // 对方要求写明是什么程序
const CLOSE_MS = 3000    // 时长差得再多就不是同一个版本，歌词对不上
const MAX_FOUND = 5
const KEEP_SECONDS = 600 // 找歌时已经拿到了歌词，先存着，接着取时不用再问一次
const DAY = 86400

definePlugin({
  music: {
    match(q, ctx) {
      return { ok: true, data: { results: q.items.map(wanted => ({ items: findSong(wanted, ctx) })) }, cache: { store: 'disk', maxAgeSec: DAY } }
    },
    lyrics(q, ctx) {
      const record = store.get('record:' + q.ref.id) || slim(ask('/api/get/' + encodeURIComponent(q.ref.id), ctx))
      if (!record.id) throw fail('not_found', t('gone', 'LRCLIB 里没有这份歌词了'))
      const documents = documentsOf(record)
      return { ok: true, data: { documents, instrumental: record.instrumental }, cache: { store: 'disk', maxAgeSec: (documents.length || record.instrumental ? 30 : 1) * DAY } }
    },
  },
  test(q, ctx) {
    const found = findSong({ title: 'Creep', artists: ['Radiohead'], durationMs: 239000 }, ctx)
    if (!found.length) throw fail('unavailable', t('test_empty', '连上了，但找不到一定有的歌词'))
    return { ok: true, data: { message: t('connected', '连接正常') } }
  },
})

function fail(code, message, extra) { return Object.assign(new Error(message), { code }, extra) }
function text(value) { return value === undefined || value === null ? '' : String(value).trim() }

function ask(path, ctx) {
  const response = http.fetch(text(config.server || DEFAULT_SERVER).replace(/\/+$/, '') + path, {
    timeoutMs: Math.max(Math.min(ctx.deadlineMs - Date.now() - 300, 8000), 500), headers: { 'User-Agent': AGENT, Accept: 'application/json' },
  })
  if (response.status === 404) return {}
  if (response.status === 429 || response.status === 503) {
    const seconds = Math.min(Math.max(Number(response.headers['Retry-After']) || 60, 1), 600)
    throw fail('rate_limited', seconds > 90 ? t('busy_minutes', 'LRCLIB 正忙，约 {count} 分钟后再试', { count: Math.ceil(seconds / 60) }) : t('busy_seconds', 'LRCLIB 正忙，约 {count} 秒后再试', { count: seconds }), { retryAfterMs: seconds * 1000, notAsked: true })
  }
  let answer
  try { answer = JSON.parse(response.body) } catch (e) { answer = undefined }
  if (response.status !== 200 || !answer) throw fail('unavailable', t('bad_status', 'LRCLIB 没有正常回答（状态码 {status}）', { status: response.status }))
  return answer
}

// ---- 找歌 ----

// findSong 找时长对得上的。同一首常有好几份，每种歌名和歌手只留时间最细的一份：
// 是不是同一首由 FYMS 判断，它挑的时候只看时长，看不到哪份歌词更好。
function findSong(wanted, ctx) {
  const title = text(wanted.title), bare = title.replace(/\s*[（(【\[][^（(【\[]*[）)】\]]\s*/g, ' ').trim()
  const artist = text(wanted.artists && wanted.artists[0])
  if (!title) return []
  let records = searchFor(title, artist, wanted.durationMs, ctx)
  if (!records.length && bare && bare !== title) records = searchFor(bare, artist, wanted.durationMs, ctx)
  const best = new Map()
  for (const record of records) {
    const key = (record.trackName + '\n' + record.artistName).toLowerCase()
    if (!best.has(key) || quality(record) > quality(best.get(key))) best.set(key, record)
  }
  return [...best.values()].sort((a, b) => quality(b) - quality(a)).slice(0, MAX_FOUND).map(record => {
    store.set('record:' + record.id, slim(record), KEEP_SECONDS)
    const track = { ref: { type: 'track', id: String(record.id) }, title: text(record.trackName), artists: [{ name: text(record.artistName) }], durationMs: Math.round(record.duration * 1000) }
    if (text(record.albumName)) track.album = { title: text(record.albumName) }
    return track
  })
}

function searchFor(title, artist, durationMs, ctx) {
  const query = 'track_name=' + encodeURIComponent(title) + (artist ? '&artist_name=' + encodeURIComponent(artist) : '')
  const answer = ask('/api/search?' + query, ctx)
  return (Array.isArray(answer) ? answer : []).filter(record => record && record.id && text(record.trackName) && text(record.artistName) && record.duration > 0 &&
    quality(record) > 0 && (!durationMs || Math.abs(record.duration * 1000 - durationMs) <= CLOSE_MS))
}

function quality(record) { return record.hasWordSync ? 4 : record.syncedLyrics ? 3 : record.instrumental ? 2 : record.plainLyrics ? 1 : 0 }

// slim 只留用得着的一份歌词，存的时候少占地方。
function slim(record) {
  const kept = { id: record.id, instrumental: !!record.instrumental }
  if (record.hasWordSync) kept.lyricsfile = record.lyricsfile
  if (record.syncedLyrics) kept.syncedLyrics = record.syncedLyrics
  else if (record.plainLyrics) kept.plainLyrics = record.plainLyrics
  return kept
}

// ---- 歌词 ----

function documentsOf(record) {
  if (record.instrumental) return []
  const lines = record.lyricsfile && wordLines(record.lyricsfile)
  if (lines) return [{ role: 'original', timing: 'word', lines }]
  if (record.syncedLyrics) return [{ role: 'original', timing: 'line', lrc: record.syncedLyrics }]
  if (record.plainLyrics) return [{ role: 'original', timing: 'none', lines: record.plainLyrics.split('\n').map(line => ({ startMs: 0, text: line.trim() })) }]
  return []
}

// wordLines 读逐字歌词。格式是 YAML，这里只认 LRCLIB 实际用的那一种写法；有看不懂的就返回空，改用逐行的。
//
//   lines:
//   - text: 一行
//     start_ms: 100
//     end_ms: 900
//     words:
//     - text: 一
//       start_ms: 100
function wordLines(file) {
  const lines = []
  let inside = false, line, word
  for (const raw of file.split(/\r?\n/)) {
    if (!inside) { inside = raw === 'lines:'; continue }
    if (/^[a-z_]+:/.test(raw)) break // 后面是别的部分
    if (!raw.trim() || raw === '  words:' || raw === '  words: []') continue
    const [, indent, dash, name, value] = /^( *)(- )?(text|start_ms|end_ms): ?(.*)$/.exec(raw) || []
    if (!name) return null
    const deep = indent.length + (dash ? 2 : 0) > 2
    if (dash && deep) line && line.words.push(word = { text: '', startMs: 0 })
    else if (dash) lines.push(line = { startMs: 0, text: '', words: [] })
    const target = deep ? word : line
    if (!target) return null
    if (name === 'text') {
      const content = scalar(value)
      if (content === undefined) return null
      target.text = content
    } else if (/^\d+$/.test(value)) target[name === 'start_ms' ? 'startMs' : 'endMs'] = Number(value)
    else return null
  }
  if (!lines.some(one => one.words.length)) return null
  return lines.map(finish)
}

// scalar 读一个 YAML 文字：不带引号、单引号、双引号三种。
function scalar(value) {
  if (value.startsWith("'")) return /^'(?:[^']|'')*'$/.test(value) ? value.slice(1, -1).replace(/''/g, "'") : undefined
  if (value.startsWith('"')) { try { return JSON.parse(value) } catch (e) { return undefined } }
  return /^[|>&*!%@`]/.test(value) ? undefined : value
}

// finish 把每个字「到下一个字为止」算成时长。字拼起来和整行对不上的，那一行只按行显示。
function finish(line) {
  const words = line.words.filter(word => word.text), whole = words.map(word => word.text).join('')
  const result = { startMs: line.startMs, text: line.text.trim() }
  if (line.endMs > line.startMs) result.endMs = line.endMs
  const ordered = words.every((word, i) => word.startMs >= (i ? words[i - 1].startMs : line.startMs))
  if (!words.length || !ordered || whole.replace(/\s+/g, '') !== line.text.replace(/\s+/g, '')) return result
  result.words = words.map((word, i) => ({
    startMs: word.startMs, durationMs: Math.max((i + 1 < words.length ? words[i + 1].startMs : line.endMs || word.startMs + 300) - word.startMs, 0), text: word.text,
  }))
  return result
}
