// 网易云歌单导入。只读歌单里的歌名、歌手和时长，不播放。歌由 FYMS 到别的音乐来源里去找。

// 给人看的话用 t(代码, 原文, 参数) 写，译文在 plugin.json 的 i18n 里。旧版 FYMS 没有 fyms，只显示原文。
const t = typeof fyms === 'undefined' ? (code, text, values) => text.replace(/\{(\w+)\}/g, (slot, name) => [].concat(values[name]).join('、')) : fyms.t

const SITE = 'https://music.163.com'
const PAGE = 100          // 一次读几首的资料。一首约 2 KB，再多容易碰到内存上限
const MAX_HOPS = 5
const KEEP_SECONDS = 1800 // 导入时要翻很多页，歌单里有哪些歌先存着，不用每页重读

definePlugin({
  music: {
    parseLink(q, ctx) {
      const id = playlistID(q.url, ctx)
      if (!id) return { ok: true, data: null }
      return { ok: true, data: { list: readList(id, Math.max(Math.trunc(Number(q.cursor)) || 0, 0), ctx) }, cache: { store: 'none' } }
    },
  },
  test(q, ctx) {
    const list = readList('3778678', 0, ctx) // 热歌榜，一定有
    return { ok: true, data: { message: t('connected', '连接正常，读到了「{title}」', { title: list.title }) } }
  },
})

function fail(code, message) { return Object.assign(new Error(message), { code }) }
function timeout(ctx) { return Math.max(Math.min(ctx.deadlineMs - Date.now() - 300, 10000), 500) }

// playlistID 从链接里认出歌单编号。短链接自己一跳一跳跟，只跟到网易云自己的网址。
function playlistID(input, ctx) {
  let address = (/https?:\/\/[^\s<>"'，。）)]+/i.exec(String(input || '')) || [])[0]
  for (let hop = 0; address && hop < MAX_HOPS; hop++) {
    const host = (/^https?:\/\/([^/?#:@]+)(?=[/?#:]|$)/i.exec(address) || ['', ''])[1].toLowerCase()
    if (host !== '163cn.tv' && host !== 'music.163.com' && !host.endsWith('.music.163.com')) return ''
    const found = /\/playlist\/(\d+)|[/#](?:my\/m\/music\/)?playlist\/?\?(?:[^#]*&)?id=(\d+)/.exec(address)
    if (found) return found[1] || found[2]
    if (host !== '163cn.tv') return ''
    const response = http.fetch(address.replace(/^http:/i, 'https:'), { redirect: 'manual', timeoutMs: timeout(ctx) })
    const next = response.headers.Location
    address = next ? url.resolve(address, next) : ''
  }
  return ''
}

function ask(path, form, ctx) {
  const response = http.fetch(SITE + path, {
    method: 'POST', body: form, timeoutMs: timeout(ctx), headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: SITE + '/' },
  })
  let answer
  try { answer = JSON.parse(response.body) } catch (e) { answer = null }
  if (response.status !== 200 || !answer) throw fail('unavailable', t('bad_status', '网易云音乐没有正常回答（状态码 {status}）', { status: response.status }))
  if (answer.code === 404) throw fail('not_found', t('gone', '这张歌单不存在，或者设成了私密'))
  if (answer.code === 401 || answer.code === 20001) throw fail('forbidden', t('private', '这张歌单设成了私密，读不到'))
  if (answer.code !== 200) throw fail('unavailable', t('bad_code', '网易云音乐没有正常回答（代码 {code}）', { code: answer.code }))
  return answer
}

function readList(id, begin, ctx) {
  const list = readHead(id, ctx)
  const ids = list.ids.slice(begin, begin + PAGE)
  const tracks = ids.length ? readTracks(ids, ctx) : []
  const at = begin + ids.length
  const result = { title: list.title, tracks, total: list.ids.length }
  if (list.owner) result.owner = list.owner
  if (list.cover) result.cover = { url: list.cover }
  if (at < list.ids.length) result.next = String(at)
  return result
}

// readHead 读歌单本身。没登录时 tracks 不完整，trackIds 才是全部。
function readHead(id, ctx) {
  const key = 'list:' + id
  const saved = store.get(key)
  if (saved) return saved
  const found = ask('/api/v6/playlist/detail', 'id=' + id + '&n=1', ctx).playlist
  if (!found || !Array.isArray(found.trackIds) || !found.trackIds.length && found.trackCount > 0) throw fail('unavailable', t('no_content', '网易云音乐没有给出歌单内容'))
  const list = {
    title: String(found.name || '网易云歌单'), owner: String(found.creator && found.creator.nickname || ''),
    cover: String(found.coverImgUrl || '').replace(/^http:/, 'https:'), ids: found.trackIds.map(item => item.id),
  }
  store.set(key, list, KEEP_SECONDS)
  return list
}

// readTracks 按编号查歌名，次序照歌单里的来。查不到的跳过。
function readTracks(ids, ctx) {
  const { songs, privileges } = ask('/api/v3/song/detail', 'c=' + encodeURIComponent(JSON.stringify(ids.map(id => ({ id })))), ctx)
  const known = new Map((songs || []).map(song => [song.id, song])), told = new Set((privileges || []).map(one => one.id))
  // 没有了的歌不在 songs 里，但 privileges 里照样有它；两边都没有，就是回答残缺，不能当成歌单变短了。
  if (ids.some(id => !known.has(id) && !told.has(id))) throw fail('unavailable', t('incomplete', '网易云音乐的回答缺了一部分，稍后再试'))
  return ids.map(id => known.get(id)).filter(song => song && song.name).map(song => {
    const track = { title: song.name, artists: (song.ar || []).map(artist => artist.name).filter(Boolean) }
    if (song.al && song.al.name) track.album = song.al.name
    if (song.dt) track.durationMs = song.dt
    return track
  })
}
