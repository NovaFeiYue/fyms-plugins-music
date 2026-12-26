// Internet Archive（互联网档案馆）的开放接口，不要密钥。文档：https://archive.org/developers/

// 给人看的话用 t(代码, 原文, 参数) 写，译文在 plugin.json 的 i18n 里。旧版 FYMS 没有 fyms，只显示原文。
const t = typeof fyms === 'undefined' ? (code, text, values) => text.replace(/\{(\w+)\}/g, (slot, name) => [].concat(values[name]).join('、')) : fyms.t

const SITE = 'https://archive.org'
const AGENT = 'FYMS-InternetArchive/0.1'

// 只找这三类。全站的音频里混着讲座、广播和乱传的内容。
const KINDS = {
  live: { label: t('live', '现场录音'), query: 'mediatype:etree' },
  netlabel: { label: t('netlabel', '网络厂牌'), query: 'mediatype:audio AND collection:netlabels' },
  shellac: { label: t('shellac', '78 转老唱片'), query: 'mediatype:audio AND collection:78rpm' },
}
const SORTS = { week: { label: t('week', '本周常听'), by: 'week desc' }, downloads: { label: t('downloads', '听得最多'), by: 'downloads desc' }, added: { label: t('added', '最近上传'), by: 'publicdate desc' } }
const TIERS = ['low', 'standard', 'high', 'lossless', 'hires', 'spatial']
const LONGEST = 111 // 歌曲的编号是「条目编号/16 位」，一共不能超过 128 个字节
const DAY = 86400

let call = {}

function fail(code, message, extra) { return Object.assign(new Error(message), { code }, extra) }
function list(value) { return Array.isArray(value) ? value : value === undefined || value === null || value === '' ? [] : [value] }
function text(value) { const [first = ''] = list(value); return String(first).trim() }
function remaining() { return Math.max((call.deadlineMs || Date.now() + 8000) - Date.now() - 300, 500) }
function compact(object) {
  for (const key of Object.keys(object)) {
    const value = object[key]
    if (value === undefined || value === null || value === '' || Array.isArray(value) && !value.length) delete object[key]
  }
  return object
}

function ask(address) {
  const response = http.fetch(address, { bucket: 'default', timeoutMs: remaining(), headers: { 'User-Agent': AGENT } })
  if (response.status === 429) throw fail('rate_limited', t('too_often', 'archive.org 说请求太频繁了，过两分钟再试'), { retryAfterMs: 120000 })
  let answer
  try { answer = JSON.parse(response.body) } catch (e) { answer = undefined }
  if (response.status !== 200 || !answer) throw fail('unavailable', t('bad_status', 'archive.org 没有正常回答（状态码 {status}）', { status: response.status }))
  return answer
}

// ---- 搜索和浏览：一个条目当成一张专辑 ----

const FIELDS = ['identifier', 'title', 'creator', 'date', 'mediatype', 'collection', 'downloads']

function find(query, sort, q) {
  const page = Math.max(Number(q.cursor) || 1, 1), rows = Math.min(Math.max(q.limit || 50, 1), 100)
  const answer = ask(SITE + '/advancedsearch.php?output=json&rows=' + rows + '&page=' + page + '&q=' + encodeURIComponent(query) +
    '&sort%5B%5D=' + encodeURIComponent(sort) + FIELDS.map(field => '&fl%5B%5D=' + field).join(''))
  if (!answer.response) throw fail('unavailable', t('search_down', 'archive.org 的搜索暂时用不了'))
  const total = answer.response.numFound || 0
  const items = list(answer.response.docs).filter(doc => doc.identifier && doc.identifier.length <= LONGEST).map(doc => albumOf(doc.identifier, doc))
  return { items, ...compact({ total, next: page * rows < Math.min(total, 10000) ? String(page + 1) : undefined }) }
}

// termsOf 把用户输入的词变成查询条件：每个词要在标题或作者里出现。符号去掉，否则会变成查询语法。
function termsOf(input) {
  const words = text(input).toLowerCase().split(/[\s\u0000-\u002f:-@[-`{-\u00bf\u2000-\u206f\u3000-\u303f\uff00-\uff0f\uff1a-\uff20]+/).filter(Boolean).slice(0, 10)
  return words.map(word => '(title:"' + word + '" OR creator:"' + word + '")').join(' AND ')
}

function search(q) {
  if (q.type !== 'album') throw fail('unsupported', t('albums_only', 'archive.org 只能搜专辑和演出，不能搜单曲'))
  const terms = termsOf(q.query)
  if (!terms) return { items: [] }
  return find('(' + Object.values(KINDS).map(kind => '(' + kind.query + ')').join(' OR ') + ') AND ' + terms, SORTS.downloads.by, q)
}

function browse(q) {
  if (q.node === 'home') {
    const sections = Object.entries(KINDS).map(([kind, { label, query }]) => (
      { title: label, layout: 'cards', items: find(query, SORTS.week.by, { limit: 12 }).items, more: { node: 'albums', filters: { kind } } }))
    return { sections: sections.filter(section => section.items.length) }
  }
  if (q.node !== 'albums') throw fail('unsupported', t('no_entry', '没有这个入口'))
  const wanted = q.filters || {}, kind = KINDS[wanted.kind] ? wanted.kind : 'live', sort = SORTS[wanted.sort] ? wanted.sort : 'week'
  const options = all => Object.entries(all).map(([value, { label }]) => ({ value, label }))
  return { ...find(KINDS[kind].query, SORTS[sort].by, q), filters: [
    { key: 'kind', label: t('kind', '类型'), options: options(KINDS), value: kind }, { key: 'sort', label: t('sort', '排序'), options: options(SORTS), value: sort },
  ] }
}

// ---- 条目 ----

function creditsOf(value) { return list(value).flatMap(name => String(name).split(';')).map(name => name.trim()).filter(Boolean).slice(0, 10).map(name => ({ name })) }

// 只知道年份的，接口补成 1 月 1 日；完全不知道的写成 0000 年。
function dateOf(value) {
  const [, year, rest] = /^(\d{4})(-\d\d-\d\d)?/.exec(text(value)) || []
  return !year || year < '1850' ? undefined : rest && rest !== '-01-01' ? year + rest : year
}

// titleOf 去掉标题开头的作者名：「某某 - 专辑」「某某 Live at 某地」。
function titleOf(meta) {
  const title = text(meta.title), name = text(meta.creator)
  if (!name || !title.toLowerCase().startsWith(name.toLowerCase())) return title
  const rest = title.slice(name.length)
  return /^\s+[-–—]\s+\S|^\s+live\s/i.test(rest) ? rest.replace(/^\s+([-–—]\s+)?/, '') : title
}

function coverOf(id, live) { // 现场大多没有图，给放大的反而是波形
  return { url: SITE + '/services/img/' + encodeURIComponent(id) + (live ? '' : '/full/pct:400/0/default.jpg') }
}

function albumOf(id, meta) {
  const collections = list(meta.collection), live = text(meta.mediatype) === 'etree'
  return compact({
    ref: { type: 'album', id }, title: titleOf(meta) || id, artists: creditsOf(meta.creator), releaseDate: dateOf(meta.date), cover: coverOf(id, live),
    kind: live ? 'live' : collections.includes('78rpm') ? 'single' : 'album', playCount: Number(meta.downloads) || undefined,
  })
}

function plain(markup) {
  return list(markup).join('\n').replace(/<(br|\/p|\/div|\/li)\b[^>]*>/gi, '\n').replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .split('\n').map(line => line.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 3000)
}

// open 读一个条目，整理成一张专辑和里面的歌。资料可能有 2 MB，整理好的存一天。
function open(id) {
  if (!/^[\w.-]+$/.test(id) || id.length > LONGEST) throw fail('not_found', t('no_item', 'archive.org 上没有这一项'))
  const saved = store.get('item:' + id)
  if (saved) return saved
  const answer = ask(SITE + '/metadata/' + id), meta = answer.metadata
  if (!Object.keys(answer).length || answer.is_dark) throw fail('not_found', t('gone', 'archive.org 上没有这一项了')) // 没有的项回一个空的 {}
  // 少了资料或文件列表就是没有取到。存下来的话，里面的歌一整天都会被当成没有了。
  if (!meta || !Array.isArray(answer.files) || !answer.files.length && answer.files_count > 0) throw fail('unavailable', t('incomplete', 'archive.org 的回答缺了一部分，稍后再试'))
  const item = {
    album: compact({ ...albumOf(id, meta), description: [text(meta.venue), text(meta.coverage), plain(meta.description)].filter(line => line.length > 1).join('\n'), genres: list(meta.genre).map(String).slice(0, 5) }),
    audio: /^(etree|audio)$/.test(text(meta.mediatype)),
    keep: text(meta['access-restricted-item']) !== 'true', // 乐队只允许在线听的，不能存下来
    songs: songsOf(list(answer.files), text(meta.mediatype) === 'etree' && creditsOf(meta.creator)),
  }
  item.album.trackCount = item.songs.length || undefined
  try { store.set('item:' + id, item, DAY) } catch (e) { log('条目太大，没有缓存：' + id) }
  return item
}

// 能放的格式。Shorten 播放器放不了，Ogg 和 MP3 是同一份转出来的，都不要。
function formatOf(file) {
  const format = text(file.format), seconds = clockOf(file.length)
  const rate = Number(file.bitrate) || Number((/^(\d+)Kbps/.exec(format) || [])[1]) || (seconds ? Math.min(Math.round(Number(file.size) * 8 / seconds / 1000), 320) : 0) || 0
  if (format === '24bit Flac') return { key: 'flac24', tier: 'hires', label: t('flac24', 'FLAC 24 位') }
  if (format === 'Flac') return { key: 'flac', tier: 'lossless', label: 'FLAC' }
  if (/^((VBR|\d+Kbps) )?MP3$/.test(format)) return compact({ key: 'mp3', tier: rate >= 256 ? 'high' : rate && rate < 96 ? 'low' : 'standard', label: rate ? t('mp3', 'MP3 约 {rate}k', { rate }) : 'MP3', rate })
  return undefined
}
function clockOf(value) { // 240.9 或 06:21
  const length = text(value)
  return /^\d+(:\d\d)+(\.\d+)?$/.test(length) ? length.split(':').reduce((sum, part) => sum * 60 + Number(part), 0) : Number(length) || 0
}

// songsOf 把同一首歌的几种格式归到一起。转出来的文件用 original 指回原来的那份。
function songsOf(files, performers) {
  const songs = new Map()
  for (const file of files) {
    const format = formatOf(file), original = text(file.source === 'original' ? file.name : file.original) || text(file.name)
    if (!format || !original || text(file.private) === 'true') continue // private 的取不到
    const song = songs.get(original) || { original, files: [], length: 0 }
    songs.set(original, song)
    const size = Number(file.size) || 0, same = song.files.find(one => one.key === format.key)
    if (!same) song.files.push({ ...format, name: text(file.name), size })
    else if ((format.rate || 0) > (same.rate || 0)) Object.assign(same, format, { name: text(file.name), size }) // 几种码率的 MP3 留最好的
    song.title = song.title || text(file.title)
    song.artists = song.artists || text(file.artist) || text(file.creator)
    song.track = song.track || parseInt(text(file.track), 10) || 0
    song.length = song.length || clockOf(file.length)
  }
  const all = [...songs.values()].sort((a, b) => a.original < b.original ? -1 : 1)
  // 分成两张盘的，两边都从 1 数起，那时按文件名排。
  if (all.every(song => song.track) && new Set(all.map(song => song.track)).size === all.length) all.sort((a, b) => a.track - b.track)
  return all.map(song => compact({
    key: crypto.sha1(song.original).slice(0, 16), title: nameOf(song), artists: performers && performers.length ? undefined : creditsOf(song.artists),
    ms: Math.round(song.length * 1000) || undefined, files: song.files.sort((a, b) => TIERS.indexOf(b.tier) - TIERS.indexOf(a.tier)),
  }))
}
// 现场的歌名末尾用 > 表示接着下一首，老唱片标着「restored」，都不是歌名。
function nameOf(song) {
  const title = text(song.title).replace(/\s*[-~]*>+\s*$/, '').replace(/\s*\((restored|digitally restored)\)$/i, '')
  return title || song.original.replace(/^.*\//, '').replace(/\.\w+$/, '').replace(/_+/g, ' ').replace(/^\d{1,3}[\s.-]+(?=\S)/, '').trim() || song.original
}

function trackOf(item, song, index) {
  const { ref, title, artists, cover, releaseDate } = item.album
  return compact({
    ref: { type: 'track', id: ref.id + '/' + song.key }, title: song.title, artists: song.artists || artists, album: { id: ref.id, title, cover }, cover, releaseDate,
    durationMs: song.ms, trackNo: index + 1, tiers: song.files.map(file => file.tier).reverse(), access: 'free',
  })
}

function songAt(id) {
  const slash = id.lastIndexOf('/'), item = open(id.slice(0, Math.max(slash, 0))), index = item.songs.findIndex(song => song.key === id.slice(slash + 1))
  if (index < 0) throw fail('not_found', t('song_gone', 'archive.org 上这一项里没有这首歌了'))
  return { item, index, song: item.songs[index] }
}

function get(q) {
  if (q.ref.type === 'album') return open(q.ref.id).album
  if (q.ref.type !== 'track') throw fail('unsupported', t('no_type', '不支持这种内容'))
  const { item, song, index } = songAt(q.ref.id)
  return trackOf(item, song, index)
}

function children(q) {
  if (q.ref.type !== 'album' || q.relation !== 'tracks') throw fail('unsupported', t('no_type', '不支持这种内容'))
  const item = open(q.ref.id), start = Math.max(Number(q.cursor) || 0, 0), end = start + (q.limit || 50)
  const items = item.songs.slice(start, end).map((song, i) => trackOf(item, song, start + i))
  return { items, ...compact({ total: item.songs.length, next: end < item.songs.length ? String(end) : undefined }) }
}

// ---- 播放 ----

function resolve(q) {
  const { item, song } = songAt(q.ref.id), wanted = TIERS.indexOf(q.tier)
  const lossy = song.files.filter(file => file.key === 'mp3'), files = config.lossless || !lossy.length ? song.files : lossy
  const within = files.filter(file => wanted < 0 || TIERS.indexOf(file.tier) <= wanted)
  const variants = (within.length ? within : files.slice(-1)).map(file => compact({
    key: file.key, tier: file.tier, label: file.label, url: SITE + '/download/' + item.album.ref.id + '/' + file.name.split('/').map(encodeURIComponent).join('/'),
    media: compact({ container: file.key === 'mp3' ? 'mp3' : 'flac', codec: file.key === 'mp3' ? 'mp3' : 'flac', bitrate: file.rate ? file.rate * 1000 : undefined, bitDepth: file.key === 'flac24' ? 24 : undefined, size: file.size || undefined, durationMs: song.ms }),
    cache: item.keep ? { store: 'disk', maxAgeSec: 30 * DAY } : undefined,
  }))
  return { variants, available: files.map(({ key, tier, label, size }) => compact({ key, tier, label, size: size || undefined })) }
}

// ---- 链接 ----

function parseLink(q) {
  const id = (/^https?:\/\/(?:www\.)?archive\.org\/(?:details|download|embed)\/([\w.-]+)/i.exec(q.url) || [])[1]
  if (!id) return null
  try {
    const item = open(id)
    return item.audio && item.songs.length ? { ref: item.album.ref } : null
  } catch (e) {
    if (e.code === 'not_found') return null
    throw e
  }
}

// ---- 登记 ----

function method(run) { return (q, ctx) => { call = ctx || {}; return { ok: true, data: run(q || {}) } } }

definePlugin({
  music: Object.fromEntries(Object.entries({ search, get, children, browse, resolve, parseLink }).map(([name, run]) => [name, method(run)])),
  test: method(() => {
    if (!find(KINDS.live.query, SORTS.week.by, { limit: 1 }).items.length) throw fail('unavailable', t('test_empty', '连上了 archive.org，但什么也读不到'))
    return { message: t('connected', '连接正常') }
  }),
})
