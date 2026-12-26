// 匿名读取音乐区。每次调用是独立的，跨调用只暂存匿名标识、签名素材、冷却时间和少量目录数据。

// 给人看的话用 t(代码, 原文, 参数) 写，译文在 plugin.json 的 i18n 里。旧版 FYMS 没有 fyms，只显示原文。
const t = typeof fyms === 'undefined' ? (code, text, values) => text.replace(/\{(\w+)\}/g, (slot, name) => [].concat(values[name]).join('、')) : fyms.t

const API = 'https://api.bilibili.com/x/'
const HEADERS = {
  Referer: 'https://www.bilibili.com/',
  'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
}
const BV = /^BV[0-9A-Za-z]{10}$/
const NUMBER = /^[1-9]\d{0,18}$/
let call = {}

function fail(code, message, extra) { return Object.assign(new Error(message), { code }, extra) }
function unavailable() { return fail('unavailable', t('unavailable', '暂时取不到内容，请稍后再试')) }
function unsupported() { return fail('unsupported', t('unsupported', '暂不支持这项操作')) }
function text(value) { return value == null ? '' : String(value).trim() }
function list(value) { return Array.isArray(value) ? value : [] }
function cached(key, seconds, load) {
  const found = store.get(key)
  if (found) return found
  const value = load()
  if (value) store.set(key, value, seconds)
  return value
}

function limited(until) {
  return fail('rate_limited', t('too_often', '请求太频繁，请稍后再试'), { retryAfterMs: Math.max(1000, until - Date.now()), notAsked: true })
}
function check(lane) {
  const until = store.get('cool:' + lane)
  if (until > Date.now()) throw limited(until)
}
function cool(lane, headers) {
  const value = text(headers && headers['Retry-After'])
  const delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()
  const ms = Math.max(1000, Math.min(delay || 300000, 86400000))
  const until = Date.now() + ms
  store.set('cool:' + lane, until, Math.ceil(ms / 1000))
  throw limited(until)
}

function request(lane, target, cookie) {
  check(lane)
  const timeoutMs = Math.min(10000, (call.deadlineMs || Date.now() + 10500) - Date.now() - 250)
  if (timeoutMs < 250) throw unavailable()
  const headers = cookie ? { ...HEADERS, Cookie: cookie } : HEADERS
  const res = http.fetch(target, { headers, timeoutMs, redirect: 'manual', bucket: 'default' })
  if ([412, 429, 509].includes(res.status)) cool(lane, res.headers)
  return res
}

function read(lane, path, query, cookie) {
  const res = request(lane, API + path + (query ? '?' + query : ''), cookie)
  let body
  try { body = JSON.parse(res.body) } catch (_) { throw unavailable() }
  if (!body || typeof body.code !== 'number') throw unavailable()
  const code = body.code
  if ([-352, -412, -509, -799, -401, -1202].includes(code) || body.data && body.data.v_voucher) cool(lane, res.headers)
  if (code === -403) store.delete('wbi') // 下次再取，当前调用不重发。
  if (code === -404 || code === 62002) throw fail('not_found', t('gone', '内容已不存在'))
  if (code === -101 && path !== 'web-interface/nav' || code === -40003 || code === 62012) throw fail('forbidden', t('private', '这项内容没有公开'))
  if (res.status !== 200 || code !== 0 && !(code === -101 && path === 'web-interface/nav') || !body.data) throw unavailable()
  return body.data
}

function visitor() {
  return cached('visitor', 86400, () => {
    const data = read('visitor', 'frontend/finger/spi')
    if (![data.b_3, data.b_4].every(value => typeof value === 'string' && /^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]+$/.test(value))) throw unavailable()
    return 'buvid3=' + data.b_3 + '; buvid4=' + data.b_4
  })
}

// WBI 的混排表只用前 32 位。文件名随时间更换，不把签名材料写进插件。
function mixin(cookie) {
  return cached('wbi', 10800, () => {
    const img = read('wbi', 'web-interface/nav', '', cookie).wbi_img || {}
    const file = address => (/\/([a-f0-9]{32})\./i.exec(text(address)) || [])[1] || ''
    const base = file(img.img_url) + file(img.sub_url)
    if (base.length !== 64) throw unavailable()
    return [46,47,18,2,53,8,23,32,15,50,10,31,58,3,45,35,27,43,5,49,33,9,42,19,29,28,14,39,12,38,41,13].map(i => base[i]).join('')
  })
}

function ask(lane, path, params, signed = false) {
  check(lane)
  const cookie = visitor()
  const key = signed && mixin(cookie)
  const fields = signed ? { ...params, wts: Math.floor(Date.now() / 1000) } : params
  let query = Object.keys(fields).sort().map(name => name + '=' + encodeURIComponent(text(fields[name]).replace(/[!'()*]/g, ''))).join('&')
  if (signed) query += '&w_rid=' + crypto.md5(query + key)
  return read(lane, path, query, cookie)
}

// ---- 标题和封面 ----

function plain(value) {
  return text(value).replace(/<\/?em\b[^>]*>/gi, '').replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g,
    entity => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' })[entity]).trim()
}
function image(address) {
  const url = text(address).replace(/^(?:http:)?\/\//i, 'https://')
  if (/^https:\/\/[\w.-]+\.(?:hdslb|biliimg)\.com\//i.test(url)) return { url, headers: { Referer: HEADERS.Referer } }
}
function seconds(value) {
  const parts = text(value).split(':')
  return parts.length <= 3 && parts.every(part => /^\d+$/.test(part)) ? parts.reduce((s, part) => s * 60 + Number(part), 0) : 0
}

function names(value) {
  return text(value).split(/\s*(?:、|，|,|＆| & | feat\.? )\s*/i).map(name => name.trim()).filter(Boolean)
}
function splitTitle(original, owner) {
  const fallback = { title: original, artists: [{ name: owner.name, id: owner.id }] }
  const version = /翻唱|\bcover\b/i.test(original) ? '翻唱' : /现场|\blive\b/i.test(original) ? 'Live' : /伴奏/.test(original) ? '伴奏' : ''
  const title = original.replace(/^(?:【(?:官方|高清|中字|纯享|翻唱|现场|完整版|4K|MV|Live|音乐)[^】]{0,8}】\s*)+/i, '')
    .replace(/(?:\s*[（(【\[]|\s+|(?=现场|翻唱|伴奏|完整版))(?:官方|高清|中字|完整版|4K|MV|Live|现场|翻唱|伴奏|Official Music Video)[）)】\]]?$/i, '').trim()
  // 有书名号时优先用它。多首串烧和宣传语不猜，明确标明翻唱的也不把原唱当成演唱者。
  const quoted = /^([^《》]*)《([^《》]+)》([^《》]*)$/.exec(title)
  const pair = /^(.+?)(?:\s+[-–—]\s+|[－—])(.+)$/.exec(title) || /^([\u3400-\u9fff]+)-([\u3400-\u9fff].*)$/.exec(title)
  let song, credit
  if (quoted) {
    song = quoted[2]
    const before = quoted[1].replace(/[-—：:·\s]+$/, '').trim()
    const after = quoted[3].replace(/^[-—：:·\s]+/, '').trim()
    if (before && after || !before && !/^[-—：:]/.test(quoted[3].trim()) && after) return fallback
    credit = before || after || owner.name
  } else if (pair && !/[《》]|(?:\s+[-–—]\s+|[－—])/.test(pair[2])) {
    credit = pair[1].trim()
    song = pair[2].trim()
  } else return fallback
  song = song.trim()
  if (!song || !credit || credit.length > 36 || /[【】《》!?！？：:|丨。~～]|首发|合集|盘点|演唱会|经典|最好听|原唱|挑战|翻唱|一首|歌曲|必听|超好听|完整版/.test(credit)) return fallback
  if (version === '翻唱' && credit !== owner.name) return fallback
  const artists = names(credit).map(name => ({ name, id: name === owner.name ? owner.id : undefined }))
  return artists.length ? { title: song, artists, version: version || undefined } : fallback
}

function uploader(row) {
  const user = row.owner || row.upper || row
  return { name: plain(user.name || user.uname || user.author), id: NUMBER.test(user.mid) ? text(user.mid) : undefined }
}

function track(row, part) {
  const original = plain(part && part.part || row.title)
  const owner = uploader(row)
  if (!BV.test(row.bvid) || !original || !owner.name || original === '已失效视频') return
  const cid = part && part.cid
  const duration = part ? part.duration : row.videos > 1 || row.page > 1 ? 0 : row.duration || row.length
  return {
    ref: { type: 'track', id: row.bvid + (cid ? '.' + cid : '') },
    ...splitTitle(original, owner), cover: image(row.pic || row.cover), durationMs: seconds(duration) * 1000 || undefined,
    trackNo: part && part.page, hint: !cid && NUMBER.test(row.cid) ? text(row.cid) : undefined,
    tiers: ['low', 'standard', 'high'],
  }
}

// ---- 分页和搜索 ----
// 上游页长固定。游标记录上游页和页内偏移，FYMS 请求 5、20 或 200 条都不会跳过半页。
function position(q) {
  const [, page, offset] = /^([1-9]\d{0,5})\.(\d{1,5})$/.exec(q.cursor) || []
  return { page: Number(page) || 1, offset: Number(offset) || 0, limit: Math.min(200, Math.max(1, q.limit || 50)) }
}
function slice(q, all, more = false, total) {
  const { page, offset, limit } = position(q)
  const end = offset + limit
  const next = end < all.length ? page + '.' + end : more ? (page + 1) + '.0' : undefined
  return { items: all.slice(offset, end), next, total }
}

// 同一页的歌曲、上传者和多 P 共用一次搜索。只留最近一页，避免关键词累积。
function hits(query, page) {
  const key = crypto.md5(query + '\n' + page)
  const last = store.get('hits')
  if (last && last.key === key) return last
  const data = ask('search', 'web-interface/wbi/search/type', { keyword: query, page, search_type: 'video', tids: 3 }, true)
  if (page < data.numPages && !list(data.result).length) throw unavailable()
  const rows = list(data.result).filter(r => BV.test(r.bvid) && r.author && r.title).map(r => ({
    bvid: r.bvid, title: plain(r.title), author: plain(r.author), mid: r.mid, pic: r.pic, face: r.upic,
    duration: r.duration, videos: Number((/(\d+)\s*[Pp集]/.exec(r.episode_count_text) || [])[1] || r.videos),
  }))
  const value = { key, rows, more: page < data.numPages }
  store.set('hits', value, 180)
  return value
}
function fromHits(rows) {
  const artists = [], playlists = [], tracks = []
  for (const row of rows) {
    const owner = uploader(row)
    if (owner.id && !artists.some(a => a.ref.id === owner.id)) {
      artists.push({ ref: { type: 'artist', id: owner.id }, title: owner.name, cover: image(row.face) })
    }
    if (row.videos > 1 || /多[Pp]|分[Pp]|合集|[2-9]\d*\s*[Pp集]/.test(row.title)) playlists.push(partsInfo(row))
    const item = track(row)
    if (item) tracks.push(item)
  }
  return { tracks, artists, playlists }
}
function searchAll(q) {
  const groups = fromHits(hits(q.query, 1).rows)
  for (const key of Object.keys(groups)) groups[key] = groups[key].slice(0, q.limit)
  return groups
}
function search(q) {
  if (!['track', 'artist', 'playlist'].includes(q.type)) throw unsupported()
  const found = hits(q.query, position(q).page)
  return slice(q, fromHits(found.rows)[q.type + 's'], found.more)
}

function artist(id) {
  if (!NUMBER.test(id)) throw unsupported()
  const saved = store.get('artist')
  if (saved && saved.ref.id === id) return saved
  const card = ask('artist', 'web-interface/card', { mid: id }).card
  if (!card || !card.name || text(card.mid) !== id) throw unavailable()
  const item = { ref: { type: 'artist', id }, title: plain(card.name), cover: image(card.face) }
  store.set('artist', item, 1800)
  return item
}
function uploads(q) {
  // 匿名看空间投稿常要求验证。只查音乐区，再按 mid 核对，避免同名、转载和提及。
  const id = q.ref.id
  const found = hits(artist(id).title, position(q).page)
  return slice(q, found.rows.filter(row => text(row.mid) === id).map(row => track(row)).filter(Boolean), found.more)
}

// ---- 视频、分 P 和歌单 ----

function video(bvid) {
  if (!BV.test(bvid)) throw unsupported()
  const last = store.get('video')
  if (last && last.bvid === bvid) return last
  const data = ask('view', 'web-interface/view', { bvid })
  const pages = list(data.pages).map(({ cid, page, part, duration }) => ({ cid, page, part, duration }))
  if (!pages.length || !data.owner || data.bvid !== bvid) throw unavailable()
  const row = { bvid, title: data.title, pic: data.pic, owner: data.owner, cid: pages[0].cid, videos: pages.length, pages, duration: pages[0].duration }
  store.set('video', row, 180)
  return row
}
function videoOf(id) {
  const [, bvid, cid] = /^(BV[A-Za-z0-9]{10})(?:\.([1-9]\d{0,18}))?$/.exec(id) || []
  if (!bvid) throw unsupported()
  return { bvid, cid }
}
function detail(id) {
  const { bvid, cid } = videoOf(id)
  const row = video(bvid)
  const part = cid && row.pages.find(p => text(p.cid) === cid)
  if (cid && !part) throw fail('not_found', t('part_gone', '这一段已被移除'))
  const item = track(row, part)
  if (!item) throw unavailable()
  if (!cid) item.durationMs = seconds(row.duration) * 1000
  return item
}
function partsInfo(row) {
  return { ref: { type: 'playlist', id: row.bvid }, title: plain(row.title), owner: uploader(row).name, cover: image(row.pic), trackCount: row.videos || undefined }
}

// 先按上游原始条数核对，再过滤失效视频，避免残页被跟随更新当成删歌。
function collectionRows(rows, total, page, more) {
  const remaining = total - (page - 1) * 20
  if (!Number.isSafeInteger(total) || total < 0 || !Array.isArray(rows) ||
      rows.length < Math.min(20, remaining) || more && !rows.length || !more && remaining > rows.length) throw unavailable()
  return rows
}

function collection(id, page) {
  const [, type, number] = /^(fav|season)\.([1-9]\d{0,18})$/.exec(id) || []
  if (!number) throw unsupported()
  const saved = store.get('collection-v2')
  if (saved && saved.info.ref.id === id && saved.page === page) return saved
  const ref = { type: 'playlist', id }
  let info, rows, more
  if (type === 'fav') {
    const data = ask('fav', 'v3/fav/resource/list', { media_id: number, pn: page, ps: 20, platform: 'web' })
    const meta = data.info
    if (!meta || !meta.title) throw unavailable()
    info = { ref, title: plain(meta.title), owner: uploader(meta).name, cover: image(meta.cover), trackCount: meta.media_count }
    more = !!data.has_more
    rows = collectionRows(data.medias, meta.media_count, page, more).filter(row => row.type === 2 && !(row.attr & 1))
  } else {
    // 合集号已能唯一定位。用实际返回的创建者，不信分享链接里的用户号。
    const data = ask('season', 'polymer/web-space/seasons_archives_list', { season_id: number, mid: 0, page_num: page, page_size: 20 })
    const meta = data.meta
    if (!meta || !meta.name || !meta.mid) throw unavailable()
    more = page * 20 < meta.total
    const archives = collectionRows(data.archives, meta.total, page, more)
    const owner = { mid: meta.mid, name: artist(text(meta.mid)).title }
    info = { ref, title: plain(meta.name), owner: owner.name, cover: image(meta.cover), trackCount: meta.total }
    rows = archives.map(row => ({ ...row, owner: row.owner || owner }))
  }
  const value = { info, rows: rows.map(row => track(row)).filter(Boolean), more, page }
  store.set('collection-v2', value, 180)
  return value
}

// ---- 排行 ----

const CHARTS = { hot: t('hot', '音乐热歌榜'), videos: t('videos', '音乐区热门') }
function chart(id) {
  if (!Object.prototype.hasOwnProperty.call(CHARTS, id)) throw unsupported()
  return { ref: { type: 'chart', id }, title: CHARTS[id] }
}
function ranking(id) {
  chart(id)
  return cached('chart:' + id, 900, () => {
    let items
    if (id === 'videos') {
      const data = ask('ranking', 'web-interface/ranking/v2', { rid: 3, type: 'all' })
      items = list(data.list).map(row => track(row)).filter(Boolean).map((item, i) => ({ ...item, rank: i + 1 }))
    } else {
      const path = 'copyright-music-publicity/toplist/'
      const periods = ask('hot', path + 'all_period', { list_type: 1 }).list
      const latest = Object.values(periods || {}).flat().filter(p => p.ID && p.publish_time * 1000 <= Date.now()).sort((a, b) => b.publish_time - a.publish_time)[0]
      if (!latest) throw unavailable()
      const songs = ask('hot', path + 'music_list', { list_id: latest.ID })
      items = list(songs.list).map(song => {
        const mv = BV.test(song.mv_bvid)
        const id = mv ? song.mv_bvid : song.creation_bvid
        if (!BV.test(id) || !song.music_title || !song.singer) return
        return {
          ref: { type: 'track', id }, title: plain(song.music_title), artists: names(song.singer).map(name => ({ name })),
          cover: image(mv && song.mv_cover || song.creation_cover), rank: song.rank,
          hint: !mv && NUMBER.test(song.creation_first_cid) ? text(song.creation_first_cid) : undefined,
        }
      }).filter(Boolean)
    }
    if (!items.length) throw unavailable()
    return items
  })
}
function browse(q) {
  if (q.node === 'charts') return { items: Object.keys(CHARTS).map(chart) }
  if (q.node !== 'home') throw unsupported()
  const items = ranking('videos')
  return { sections: [{ title: CHARTS.videos, layout: 'tracks', items: items.slice(0, 12), more: { node: 'charts' } }] }
}

function get(q) {
  const { type, id } = q.ref
  if (type === 'artist') return artist(id)
  if (type === 'track') return detail(id)
  if (type === 'chart') return chart(id)
  if (type === 'playlist') return BV.test(id) ? partsInfo(video(id)) : collection(id, 1).info
  throw unsupported()
}
function children(q) {
  if (q.relation !== 'tracks') throw unsupported()
  const { type, id } = q.ref
  if (type === 'artist') return uploads(q)
  if (type === 'chart') {
    const rows = ranking(id)
    return slice(q, rows, false, rows.length)
  }
  if (type !== 'playlist') throw unsupported()
  if (BV.test(id)) {
    const row = video(id)
    const items = row.pages.map(part => track(row, row.videos === 1 ? undefined : part)).filter(Boolean)
    return slice(q, items, false, items.length)
  }
  const group = collection(id, position(q).page)
  return slice(q, group.rows, group.more, group.info.trackCount)
}

// ---- 分享链接 ----

function parseLink(q) {
  let address = text(q.url)
  const short = /^https?:\/\/b23\.tv\/([a-zA-Z0-9_-]{1,64})(?:[/?#]|$)/i.exec(address)
  if (short) {
    // 只发一次到固定短链域名，重定向目标只解析，不跟随。
    const res = request('short', 'https://b23.tv/' + short[1])
    if (res.status === 404) return null
    if (res.status < 300 || res.status >= 400) throw unavailable()
    address = text(res.headers.Location)
  }
  const [, path, query] = /^https?:\/\/(?:www\.|m\.|space\.)?bilibili\.com(\/[^?#]*)(?:\?([^#]*))?/i.exec(address) || []
  if (!path) return null
  const param = name => (new RegExp('(?:^|&)' + name + '=([^&]+)').exec(query) || [])[1]
  const playlist = id => ({ ref: { type: 'playlist', id } })
  let match = /^\/(?:medialist\/play\/ml|list\/ml|favlist\/ml)([1-9]\d{0,18})(?:\/|$)/.exec(path)
  if (match) return playlist('fav.' + match[1])
  if (/^\/\d+\/favlist\/?$/.test(path) && NUMBER.test(param('fid'))) return playlist('fav.' + param('fid'))
  match = /^\/\d+\/lists\/([1-9]\d{0,18})\/?$/.exec(path)
  if (match && param('type') === 'season') return playlist('season.' + match[1])
  if (/^\/\d+\/channel\/collectiondetail\/?$/.test(path) && NUMBER.test(param('sid'))) return playlist('season.' + param('sid'))
  if (/^\/(?:medialist\/play\/\d+|list\/\d+)\/?$/.test(path) && param('business') === 'space_collection' && NUMBER.test(param('business_id'))) return playlist('season.' + param('business_id'))
  match = /^\/video\/(BV[A-Za-z0-9]{10})\/?$/.exec(path)
  if (!match) return null
  if (!param('p')) return playlist(match[1])
  const row = video(match[1])
  const part = row.pages.find(p => text(p.page) === param('p'))
  if (!part) return null
  return { ref: { type: 'track', id: row.bvid + (row.videos > 1 ? '.' + part.cid : '') } }
}

// ---- 播放 ----

const QUALITY = [[30280, 'high'], [30232, 'standard'], [30216, 'low']]
function audioURL(value) {
  const address = text(value).replace(/^http:\/\//i, 'https://')
  if (/^https:\/\/[\w.-]+\.(?:bilivideo\.(?:com|cn)|akamaized\.net)(?::443)?\//i.test(address)) return address
}

function resolve(q) {
  check('play')
  const { bvid, cid } = videoOf(q.ref.id)
  const part = cid || (NUMBER.test(q.hint) ? q.hint : text(video(bvid).cid))
  let data
  try {
    data = ask('play', 'player/wbi/playurl', { bvid, cid: part, fnval: 4048, fourk: 1 }, true)
  } catch (e) {
    if (e.code === 'forbidden') return { variants: [], denied: { reason: 'account', message: t('no_anonymous', '当前无法匿名播放') } }
    throw e
  }
  const variants = [], available = [], dash = data.dash || {}
  const max = Math.max(0, QUALITY.findIndex(([, tier]) => tier === q.tier))
  for (const [i, [id, tier]] of QUALITY.entries()) {
    const audio = list(dash.audio).find(row => row.id === id)
    if (!audio) continue
    const key = String(id), bitrate = Number(audio.bandwidth) || undefined
    const quality = { key, tier, label: 'AAC' + (bitrate ? ' ' + Math.round(bitrate / 1000) + 'k' : '') }
    available.push(quality)
    if (i < max) continue
    const addresses = [audio.baseUrl || audio.base_url, ...list(audio.backupUrl || audio.backup_url)]
    // 仅在主地址曾失败时交给 FYMS 备用地址。插件不下载音频，也不逐一探测。
    for (const [n, raw] of addresses.entries()) {
      const url = audioURL(raw)
      const name = n ? key + '.' + n : key
      if (!url || list(q.exclude).includes(name)) continue
      const deadline = Number((/[?&]deadline=(\d+)/.exec(url) || [])[1]) * 1000
      if (deadline && deadline <= Date.now()) continue
      // 部分 CDN 拒绝不带 Range 的整段请求。拖动时 FYMS 会用播放器给的范围覆盖它。
      variants.push({
        ...quality, key: name, url, headers: { ...HEADERS, Range: 'bytes=0-' },
        delivery: { direct: false }, expiresAt: deadline || undefined,
        media: { container: 'm4a', codec: 'aac', bitrate, durationMs: Number(data.timelength) || Number(dash.duration) * 1000 || undefined },
      })
      break
    }
  }
  if (variants.length) return { variants, available, hint: part }
  if (available.length) throw unavailable()
  return { variants, denied: { reason: data.accept_quality ? 'other' : 'account', message: t('not_playable', '这首歌暂时放不了') } }
}

function method(run) {
  return (q, ctx) => {
    call = ctx || {}
    const result = { ok: true, data: run(q || {}) }
    if (run === resolve || run === parseLink) result.cache = { store: 'none' }
    else result.cache = { store: 'disk', scope: 'instance', maxAgeSec: run === get ? 3600 : 600 }
    return result
  }
}

definePlugin({
  music: Object.fromEntries(Object.entries({ search, searchAll, get, children, browse, parseLink, resolve }).map(([name, run]) => [name, method(run)])),
  test: method(() => {
    const first = ranking('videos')[0]
    if (!resolve(first).variants.length) throw unavailable()
    return { message: t('connected', '连接正常，可以读取榜单和播放地址') }
  }),
})
