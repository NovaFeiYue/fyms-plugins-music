// Audius 的官方开放接口，不要密钥。文档：https://docs.audius.co/api

// 给人看的话用 t(代码, 原文, 参数) 写，译文在 plugin.json 的 i18n 里。旧版 FYMS 没有 fyms，只显示原文。
const t = typeof fyms === 'undefined' ? (code, text, values) => text.replace(/\{(\w+)\}/g, (slot, name) => [].concat(values[name]).join('、')) : fyms.t

const API = 'https://api.audius.co/v1'
const NODE = 'https://creatornode.audius.co'

// 流派的写法要和接口的完全一样，前面是给人看的名字。
const GENRES = [
  ['Electronic', t('electronic', '电子')], ['House', 'House'], ['Deep House', 'Deep House'], ['Techno', 'Techno'], ['Trance', 'Trance'], ['Dubstep', 'Dubstep'], ['Drum & Bass', 'Drum & Bass'], ['Trap', 'Trap'],
  ['Hip-Hop/Rap', t('hip_hop', '嘻哈')], ['R&B/Soul', 'R&B'], ['Pop', t('pop', '流行')], ['Alternative', t('alternative', '另类')], ['Rock', t('rock', '摇滚')], ['Metal', t('metal', '金属')], ['Lo-Fi', 'Lo-Fi'], ['Ambient', t('ambient', '氛围')],
  ['Experimental', t('experimental', '实验')], ['Folk', t('folk', '民谣')], ['Jazz', t('jazz', '爵士')], ['Latin', t('latin', '拉丁')], ['Soundtrack', t('soundtrack', '原声')],
]
const PERIODS = [['week', t('week', '本周')], ['month', t('month', '本月')], ['allTime', t('all_time', '历史')]]
const MOST = 100 // 接口一页最多给这么多

let call = {}

function fail(code, message, extra) { return Object.assign(new Error(message), { code }, extra) }
function list(value) { return Array.isArray(value) ? value : [] }
function text(value) { return value === undefined || value === null ? '' : String(value).trim() }
function remaining() { return Math.max((call.deadlineMs || Date.now() + 8000) - Date.now() - 300, 500) }
function compact(object) {
  for (const key of Object.keys(object)) {
    const value = object[key]
    if (value === undefined || value === null || value === '' || Array.isArray(value) && !value.length) delete object[key]
  }
  return object
}

// ask 问一个接口，返回里面的 data。
function ask(path, params = {}) {
  const query = Object.entries({ ...params, app_name: 'FYMS' }).filter(([, value]) => value !== undefined && value !== '').map(([key, value]) => key + '=' + url.queryEscape(String(value)))
  const response = http.fetch(API + path + '?' + query.join('&'), { bucket: 'default', timeoutMs: remaining() })
  if (response.status === 429) throw fail('rate_limited', t('too_often', 'Audius 说请求太频繁了，过一分钟再试'), { retryAfterMs: 60000 })
  if (response.status === 404 || response.status === 410 || response.status === 400 && /invalid \w*id/i.test(response.body)) throw fail('not_found', t('gone', 'Audius 上没有这一项了'))
  if (response.status === 403) throw fail('forbidden', t('refused', 'Audius 不让听这一首'))
  let answer
  try { answer = JSON.parse(response.body) } catch (e) { answer = undefined }
  if (response.status !== 200 || !answer || answer.data === undefined) throw fail('unavailable', t('bad_status', 'Audius 没有正常回答（状态码 {status}）', { status: response.status }))
  return answer.data
}
function one(data) {
  const item = Array.isArray(data) ? data[0] : data
  if (!item || !item.id) throw incomplete() // 真的没有时是 404，见 ask
  if (item.is_delete || item.is_deactivated) throw fail('not_found', t('gone', 'Audius 上没有这一项了'))
  return item
}

// rows 读一定该有的列表。不是列表就是没有取到，不能当成空的。
function rows(data) {
  if (!Array.isArray(data)) throw incomplete()
  return data
}
function incomplete() { return fail('unavailable', t('incomplete', 'Audius 的回答缺了一部分，稍后再试')) }

// ---- 把 Audius 的写法换成 FYMS 的 ----

// 封面分散在很多节点上，域名没有规律。官方节点能取到全部，只换域名。
function image(sizes) {
  const path = (/^https?:\/\/[^/]+(\/content\/[\w-]+\/)\d+x\d+\.jpg$/.exec(text(sizes && (sizes['480x480'] || sizes['1000x1000'] || sizes['150x150']))) || [])[1]
  return path && { url: NODE + path + '480x480.jpg', template: NODE + path + '{size}x{size}.jpg', sizes: [150, 480, 1000] }
}
function day(value) { return (/^\d{4}-\d\d-\d\d/.exec(text(value)) || [])[0] }
function tagsOf(value) { return text(value).split(',').map(tag => tag.trim()).filter(Boolean).slice(0, 10) }
function creditOf(user) { return user && text(user.name) ? [{ id: user.id, name: text(user.name) }] : [] }

// titleOf 去掉上传的人写在歌名前面的自己的名字：「某某 - 歌名」。
function titleOf(value, user) {
  const title = text(value), name = text(user && user.name)
  const [head, ...rest] = title.split(/\s+[-–—]\s+/)
  return name && rest.length && head.toLowerCase() === name.toLowerCase() ? title.slice(head.length).replace(/^\s+[-–—]\s+/, '') : title
}

// locked 是要付钱、关注或打赏才能听的。
function locked(item) { return !!(item.access && item.access.stream === false) }

function track(item) {
  if (!item || !item.id || item.is_delete || item.is_unlisted || item.is_available === false) return undefined
  const album = item.album_backlink && text(item.album_backlink.playlist_name)
  return compact({
    ref: { type: 'track', id: item.id }, title: titleOf(item.title, item.user), artists: creditOf(item.user), album: album ? { title: album } : undefined,
    durationMs: item.duration > 0 ? item.duration * 1000 : undefined, cover: image(item.artwork), description: text(item.description), genres: item.genre ? [item.genre] : undefined,
    tags: tagsOf(item.tags), releaseDate: day(item.release_date), isrc: text(item.isrc), explicit: /explicit/i.test(text(item.parental_warning_type)) || undefined,
    playCount: item.play_count, tiers: ['high'], access: !locked(item) ? 'free' : item.stream_conditions && item.stream_conditions.usdc_purchase ? 'paid' : 'unavailable',
  })
}
function collection(item) {
  if (!item || !item.id || item.is_delete || item.is_private) return undefined
  const shared = {
    title: text(item.playlist_name), cover: image(item.artwork), description: text(item.description),
    trackCount: item.track_count || undefined, playCount: item.total_play_count,
  }
  if (item.is_album) return compact({ ref: { type: 'album', id: item.id }, ...shared, artists: creditOf(item.user), releaseDate: day(item.release_date), kind: 'album' })
  return compact({ ref: { type: 'playlist', id: item.id }, ...shared, owner: text(item.user && item.user.name), updatedAt: Date.parse(item.updated_at) || undefined })
}
function artist(item) {
  if (!item || !item.id || item.is_deactivated || item.is_available === false) return undefined
  return compact({ ref: { type: 'artist', id: item.id }, title: text(item.name), cover: image(item.profile_picture), description: text(item.bio), trackCount: item.track_count || undefined, albumCount: item.album_count || undefined })
}

// page 取一页。下一页按这一页要了多少往后数：有的项会被去掉，不能按剩下的数。
function page(path, params, q, convert, keep = () => true) {
  const offset = Math.max(Number(q.cursor) || 0, 0), limit = Math.min(Math.max(q.limit || 50, 1), MOST)
  const got = rows(ask(path, { ...params, limit, offset }))
  return { items: got.filter(keep).map(convert).filter(Boolean), ...compact({ next: got.length >= limit ? String(offset + limit) : undefined }) }
}

// ---- 查询 ----

function search(q) {
  if (q.type === 'track') return page('/tracks/search', { query: q.query }, q, track)
  if (q.type === 'playlist') return page('/playlists/search', { query: q.query }, q, collection)
  // 冒名的空账号很多，没有歌的不列出来。
  if (q.type === 'artist') return page('/users/search', { query: q.query }, q, artist, user => user.track_count > 0)
  throw fail('unsupported', t('no_search', 'Audius 不支持搜索这种内容'))
}

function get(q) {
  const { type, id } = q.ref
  if (type === 'track') return seen(track(one(ask('/tracks/' + url.queryEscape(id)))))
  if (type === 'artist') return seen(artist(one(ask('/users/' + url.queryEscape(id)))))
  if (type === 'album' || type === 'playlist') return seen(collection(one(ask('/playlists/' + url.queryEscape(id)))))
  if (type === 'chart') return chart(id)
  throw fail('unsupported', t('no_type', '不支持这种内容'))
}
function seen(item) {
  if (!item) throw fail('not_found', t('hidden', '发布的人把它收起来了'))
  return item
}

function children(q) {
  const id = url.queryEscape(q.ref.id)
  switch (q.ref.type + '.' + q.relation) {
    case 'playlist.tracks':
    case 'album.tracks': { // 这个接口不分页，一次给全部
      const offset = Math.max(Number(q.cursor) || 0, 0), all = rows(ask('/playlists/' + id + '/tracks')).map(track).filter(Boolean)
      const items = all.slice(offset, offset + q.limit).map((item, i) => q.ref.type !== 'album' ? item : { ...item, trackNo: offset + i + 1, album: item.album && { ...item.album, id: q.ref.id } })
      return offset + q.limit < all.length ? { items, next: String(offset + q.limit), total: all.length } : { items, total: all.length }
    }
    case 'chart.tracks': {
      const { time, genre } = chartOf(q.ref.id), offset = Math.max(Number(q.cursor) || 0, 0)
      const got = page('/tracks/trending', { time, genre }, q, track)
      return { ...got, items: got.items.map((item, i) => ({ ...item, rank: offset + i + 1 })) }
    }
    case 'artist.tracks': return page('/users/' + id + '/tracks', { sort: q.sort === 'date' ? 'date' : 'plays' }, q, track)
    case 'artist.albums': return page('/users/' + id + '/albums', {}, q, collection)
    case 'artist.similar': return page('/users/' + id + '/related', {}, q, artist)
    case 'track.similar': return page('/tracks/' + id + '/related', {}, q, track)
  }
  throw fail('unsupported', t('no_type', '不支持这种内容'))
}

// 榜单的编号是「时间」或「时间.流派序号」。序号换了以前收藏的榜单就会变，GENRES 只能往后加。
function chartOf(id) {
  const [, time, index] = /^(week|month|allTime)(?:\.(\d+))?$/.exec(id) || []
  if (!time || index && !GENRES[index]) throw fail('not_found', t('no_chart', '没有这个榜单'))
  const period = PERIODS.find(([key]) => key === time)[1]
  return { time, genre: index && GENRES[index][0], label: index ? /^\w/.test(GENRES[index][1]) ? t('chart_latin', '{period} {genre} 热门', { period, genre: GENRES[index][1] })
    : t('chart_genre', '{period}{genre}热门', { period, genre: GENRES[index][1] }) : t('chart', '{period}热门', { period }) }
}
function chart(id) { return { ref: { type: 'chart', id }, title: chartOf(id).label } }

const PERIOD_FILTER = value => [{ key: 'time', label: t('time', '时间'), options: PERIODS.map(([value, label]) => ({ value, label })), value }]

function browse(q) {
  const time = PERIODS.some(([key]) => key === (q.filters || {}).time) ? q.filters.time : 'week'
  // 不写 omit_tracks 时，每张歌单会把里面的歌一起带回来，慢好几倍。
  const trending = (type, limit) => page('/playlists/trending', { type, time, omit_tracks: true }, { cursor: q.cursor, limit }, collection)
  if (q.node === 'playlists') return { ...trending('playlist', q.limit), filters: PERIOD_FILTER(time) }
  if (q.node === 'albums') return { ...trending('album', q.limit), filters: PERIOD_FILTER(time) }
  if (q.node === 'charts') {
    return { sections: [
      { title: t('all_genres', '全部流派'), layout: 'cards', items: PERIODS.map(([key]) => chart(key)) },
      { title: t('by_genre', '按流派'), layout: 'cards', items: GENRES.map((_, index) => chart('week.' + index)) },
    ] }
  }
  if (q.node !== 'home') throw fail('unsupported', t('no_entry', '没有这个入口'))
  const sections = [{ title: t('week_hits', '本周热门'), layout: 'tracks', items: page('/tracks/trending', { time: 'week' }, { limit: 20 }, track).items, more: { node: 'charts' } }]
  // 接口有时一个就要四五秒。剩下的时间不够时，先给已经有的。
  for (const [title, type, node] of [[t('hot_playlists', '热门歌单'), 'playlist', 'playlists'], [t('hot_albums', '热门专辑'), 'album', 'albums']]) {
    if (remaining() < 3000) break
    try { sections.push({ title, layout: 'cards', items: trending(type, 12).items, more: { node } }) } catch (e) { log('首页没有读到', type, e.message) }
  }
  return { sections: sections.filter(section => section.items.length) }
}

// ---- 播放 ----

const WHY = {
  usdc_purchase: ['purchase', t('need_purchase', '这首歌要在 Audius 上购买才能听')],
  follow_user_id: ['account', t('need_follow', '这首歌要在 Audius 上关注歌手才能听')],
  tip_user_id: ['account', t('need_tip', '这首歌要在 Audius 上打赏歌手才能听')],
}

function resolve(q) {
  const item = one(ask('/tracks/' + url.queryEscape(q.ref.id)))
  if (locked(item)) {
    const key = Object.keys(WHY).find(name => item.stream_conditions && item.stream_conditions[name])
    const [reason, message] = WHY[key] || ['account', t('need_other', '这首歌只给 Audius 上符合条件的听众')]
    return { variants: [], denied: { reason, message } }
  }
  const address = text(ask('/tracks/' + url.queryEscape(q.ref.id) + '/stream', { no_redirect: true }))
  if (!address.startsWith('https://')) throw fail('unavailable', t('no_address', 'Audius 没有给出播放地址'))
  // 只有这一档。地址里有签名和时间，每次播放重新取。
  return { variants: [{
    key: 'mp3', tier: 'high', label: 'MP3', url: address, media: compact({ container: 'mp3', codec: 'mp3', durationMs: item.duration > 0 ? item.duration * 1000 : undefined }),
    cache: { store: 'disk', maxAgeSec: 30 * 86400 },
  }], available: [{ key: 'mp3', tier: 'high', label: 'MP3' }] }
}

// ---- 链接 ----

function parseLink(q) {
  const path = (/^https?:\/\/(?:www\.)?audius\.co(\/[^?#]+)/i.exec(q.url) || [])[1]
  if (!path) return null
  let found
  try { found = ask('/resolve', { url: 'https://audius.co' + path.replace(/\/$/, '') }) } catch (e) {
    if (e.code === 'not_found') return null
    throw e
  }
  const item = Array.isArray(found) ? found[0] : found
  if (!item || !item.id) return null
  return { ref: { type: item.playlist_name !== undefined ? item.is_album ? 'album' : 'playlist' : item.title !== undefined ? 'track' : 'artist', id: item.id } }
}

// ---- 登记 ----

function method(run) { return (q, ctx) => { call = ctx || {}; return { ok: true, data: run(q || {}) } } }

definePlugin({
  music: Object.fromEntries(Object.entries({ search, get, children, browse, resolve, parseLink }).map(([name, run]) => [name, method(run)])),
  test: method(() => {
    const song = page('/tracks/trending', { time: 'week' }, { limit: 10 }, track).items.find(item => item.access === 'free')
    if (!song) throw fail('unavailable', t('test_songs', '连上了 Audius，但读不到热门歌曲'))
    if (!resolve({ ref: song.ref }).variants.length) throw fail('unavailable', t('test_play', '连上了 Audius，但取不到播放地址'))
    return { message: t('connected', '连接正常') }
  }),
})
