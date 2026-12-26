// 国外歌单导入：Spotify、Apple Music、Deezer。只读公开歌单里的歌名、歌手和时长，不播放。
// 歌由 FYMS 到别的音乐来源里去找。三家各有一段，互不相干。

// 给人看的话用 t(代码, 原文, 参数) 写，译文在 plugin.json 的 i18n 里。旧版 FYMS 没有 fyms，只显示原文。
const t = typeof fyms === 'undefined' ? (code, text, values) => text.replace(/\{(\w+)\}/g, (slot, name) => [].concat(values[name]).join('、')) : fyms.t

const MAX_HOPS = 5
const SPOTIFY_LIMIT = 100 // 嵌入页最多给这么多
const DEEZER_PAGE = 100

definePlugin({
  music: {
    parseLink(q, ctx) {
      const found = recognize(q.url, ctx)
      return { ok: true, data: found && { list: SITES[found.site](found, q.cursor, ctx) }, cache: { store: 'none' } }
    },
  },
  // 三家分开试，有一家不行就说是哪一家。
  test(q, ctx) {
    const samples = { Spotify: 'https://open.spotify.com/album/3gBVdu4a1MMJVMy6vwPEb8', 'Apple Music': 'https://music.apple.com/us/album/1097862870', Deezer: 'https://www.deezer.com/album/14880539' }
    const broken = []
    for (const name of Object.keys(samples)) {
      try {
        const found = recognize(samples[name], ctx)
        if (!SITES[found.site](found, '', ctx).tracks.length) broken.push(name)
      } catch (e) { broken.push(t('site_failed', '{site}（{reason}）', { site: name, reason: e.message })) }
    }
    if (broken.length) throw fail('forbidden', t('broken', '读不到：{sites}。别的能用', { sites: broken.join(t('separator', '；')) }))
    return { ok: true, data: { message: t('all_good', '三家都能读') } }
  },
})

const SITES = { spotify, apple, deezer }

function fail(code, message) { return Object.assign(new Error(message), { code }) }
function timeout(ctx) { return Math.max(Math.min(ctx.deadlineMs - Date.now() - 300, 7000), 500) }
function text(value) { return value === undefined || value === null ? '' : String(value).trim() }
function compact(object) {
  for (const key of Object.keys(object)) if (object[key] === undefined || object[key] === '') delete object[key]
  return object
}

// ---- 认链接 ----

const SHORT = ['spotify.link', 'link.deezer.com']

// recognize 认出是哪一家的什么。短链接自己一跳一跳跟，只跟到这三家自己的网址。
function recognize(input, ctx) {
  let address = (/https?:\/\/[^\s<>"'，。）)]+/i.exec(text(input)) || [])[0]
  for (let hop = 0; address && hop < MAX_HOPS; hop++) {
    const [, host, path = ''] = /^https?:\/\/([^/?#:@]+)([^?#]*)/i.exec(address) || []
    const site = text(host).toLowerCase()
    let part
    if (site === 'open.spotify.com') {
      part = /\/(playlist|album|track)\/([A-Za-z0-9]{22})(?:\/|$)/.exec(path)
      return part ? { site: 'spotify', type: part[1], id: part[2] } : null
    }
    if (site === 'music.apple.com' || site === 'itunes.apple.com') {
      part = /^\/(?:([a-z]{2})\/)?(playlist|album)\/(?:[^/]+\/)?(pl\.[\w-]+|(?:id)?\d+)\/?$/.exec(path)
      return part ? { site: 'apple', country: part[1] || 'us', type: part[2], id: part[3].replace(/^id/, ''), song: (/[?&]i=(\d+)/.exec(address) || [])[1] } : null
    }
    if (site === 'www.deezer.com' || site === 'deezer.com') {
      part = /\/(playlist|album|track)\/(\d+)\/?$/.exec(path)
      return part ? { site: 'deezer', type: part[1], id: part[2] } : null
    }
    if (!SHORT.includes(site)) return null
    const response = http.fetch(address.replace(/^http:/i, 'https:'), { redirect: 'manual', timeoutMs: timeout(ctx) })
    const next = response.headers.Location || (/https:\/\/open\.spotify\.com\/(?:playlist|album|track)\/[A-Za-z0-9]{22}/.exec(text(response.body)) || [])[0]
    address = next ? url.resolve(address, next) : ''
  }
  return null
}

function gone(site, type) { return fail('not_found', type === 'playlist' ? t('no_playlist', '{site} 上没有这张歌单，可能删了，或者没有公开', { site })
    : type === 'album' ? t('no_album', '{site} 上没有这张专辑，可能删了，或者没有公开', { site }) : t('no_track', '{site} 上没有这首歌，可能删了，或者没有公开', { site })) }
function odd(site, status) {
  return fail('unavailable', status ? t('odd_status', '{site} 的页面读不出歌名（状态码 {status}），可能是改版了，请更新插件', { site, status }) : t('odd', '{site} 的页面读不出歌名，可能是改版了，请更新插件', { site }))
}

function pageData(address, pattern, site, type, ctx, language = 'en-US,en;q=0.9') {
  const ask = () => http.fetch(address, { timeoutMs: timeout(ctx), headers: { 'Accept-Language': language } })
  let response = ask()
  if (response.status >= 500) response = ask() // 偶尔会这样，再试一次多半就好
  if (response.status === 404 || response.status === 410) throw gone(site, type)
  if (response.status !== 200) throw fail('unavailable', t('bad_status', '{site} 没有正常回答（状态码 {status}）', { site, status: response.status }))
  try { return JSON.parse(pattern.exec(response.body)[1]) } catch (e) { throw odd(site) }
}

// ---- Spotify：官方给别的网站嵌入播放器的页面。没有专辑名，也没有后面几页 ----

function spotifyPage(type, id, ctx, language) {
  const data = pageData('https://open.spotify.com/embed/' + type + '/' + id, /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/, 'Spotify', type, ctx, language)
  return data.props && data.props.pageProps || {}
}

function songsIn(props, type) {
  const entity = props.state && props.state.data && props.state.data.entity || {}
  return type === 'track' ? [{ title: entity.title || entity.name, artists: (entity.artists || []).map(one => one.name), duration: entity.duration }] : entity.trackList
}
// 几位歌手用不断行的空格隔开，歌手名自己带的逗号不受影响。
function singers(song) { return song.artists || text(song.subtitle).split(/,\u00a0/).filter(Boolean) }

// 歌手叫什么跟着网页的语言走：英文网页里周杰倫是 Jay Chou，あいみょん 是 Aimyon，而音乐来源里多半是原名。
// 所以再用中文、日文各读一遍，把几种写法都交给 FYMS。读不到不要紧，少几种写法而已。
const KANA = /[\u3040-\u30ff]/, HAN = /[\u3400-\u9fff]/, HANGUL = /[\uac00-\ud7af]/

function otherLanguages(type, id, songs, ctx) {
  const wanted = ['zh-TW', 'ja', ...(songs.some(song => HANGUL.test(text(song.title))) ? ['ko'] : [])]
  return Object.fromEntries(wanted.map(language => {
    try {
      const found = ctx.deadlineMs - Date.now() > 2500 ? songsIn(spotifyPage(type, id, ctx, language), type) : undefined
      // 两次之间歌单改过的，对不上，不用。
      return [language, Array.isArray(found) && found.length === songs.length && found.every((song, i) => text(song.title) === text(songs[i].title)) ? found.map(singers) : undefined]
    } catch (e) { return [language, undefined] }
  }))
}

// named 选一种写法当歌手名，其余的放进 aliases。跟着歌名的文字选：日文歌用日文名，中文歌用中文名，英文歌用英文名。
function named(song, i, others) {
  const english = singers(song), title = text(song.title), of = language => others[language] && others[language][i] && others[language][i].length === english.length ? others[language][i] : english
  const japanese = of('ja'), chinese = of('zh-TW'), korean = of('ko')
  const artists = english.map((name, at) => {
    if (HANGUL.test(title)) return korean[at]
    if (KANA.test(title)) return japanese[at]
    if (!HAN.test(title)) return name
    // 歌名只有汉字，中文歌、日文歌都有可能。日文名里有汉字或平假名的是日本歌手；全是片假名的，多半是把周杰倫译成了ジェイ・チョウ。
    if (!HAN.test(chinese[at])) return japanese[at]
    return KANA.test(japanese[at]) && /[\u3040-\u309f\u3400-\u9fff]/.test(japanese[at]) ? japanese[at] : chinese[at]
  })
  const aliases = [...new Set([...english, ...chinese, ...japanese, ...korean])].filter(name => !artists.includes(name))
  return { artists, aliases: aliases.length ? aliases : undefined }
}

function spotify({ type, id }, cursor, ctx) {
  const props = spotifyPage(type, id, ctx)
  const entity = props.state && props.state.data && props.state.data.entity
  if (props.status === 404) throw gone('Spotify', type)
  if (!entity) throw odd('Spotify', props.status)
  const songs = songsIn(props, type)
  if (!Array.isArray(songs)) throw odd('Spotify')
  const others = otherLanguages(type, id, songs, ctx)
  const tracks = songs.map((song, i) => (!song.entityType || song.entityType === 'track') && text(song.title) && compact({
    title: text(song.title), durationMs: Number(song.duration) || undefined, ...named(song, i, others),
    album: type === 'album' ? text(entity.title || entity.name) : undefined,
  })).filter(Boolean)
  const image = (entity.coverArt && entity.coverArt.sources || [])[0]
  return compact({
    title: text(entity.title || entity.name) || 'Spotify 歌单', owner: text(entity.subtitle), cover: image && { url: image.url }, tracks, total: tracks.length,
    note: songs.length >= SPOTIFY_LIMIT ? 'Spotify 只让读前 ' + SPOTIFY_LIMIT + ' 首，这张歌单后面还有的话没有导入。可以在 Spotify 里拆成几张歌单，分开导入' : undefined,
  })
}

// ---- Apple Music：歌单网页里带着的数据 ----

function apple({ country, type, id, song }, cursor, ctx) {
  const data = pageData('https://music.apple.com/' + country + '/' + type + '/' + id, /<script[^>]*id="serialized-server-data"[^>]*>([\s\S]*?)<\/script>/, 'Apple Music', type, ctx)
  const page = [].concat(data.data || data)[0]
  const sections = page && page.data && page.data.sections || []
  const header = (sections.find(one => one.itemKind === 'containerDetailHeaderLockup') || { items: [] }).items[0]
  const lists = sections.filter(one => one.itemKind === 'trackLockup') // 几张碟的专辑，一张碟一段
  if (!header || !lists.length) throw odd('Apple Music')
  const title = text(header.title)
  const names = links => (links || []).map(link => text(link.title)).filter(Boolean)
  const all = lists.flatMap(one => one.items).filter(item => text(item.title))
  const chosen = song ? all.filter(item => item.contentDescriptor && item.contentDescriptor.identifiers && item.contentDescriptor.identifiers.storeAdamID === song) : []
  const tracks = (chosen.length ? chosen : all).map(item => compact({
    title: text(item.title), durationMs: Number(item.duration) || undefined, album: type === 'album' ? title : names(item.tertiaryLinks)[0],
    artists: names(item.subtitleLinks).length ? names(item.subtitleLinks) : [text(item.artistName) || names(header.subtitleLinks)[0]].filter(Boolean),
  }))
  const image = header.artwork && header.artwork.dictionary && header.artwork.dictionary.url
  const total = Number(header.trackCount) || tracks.length
  return compact({
    title: chosen.length ? tracks[0].title : title || 'Apple Music 歌单', owner: names(header.subtitleLinks)[0],
    cover: image && { url: image.replace('{w}', '600').replace('{h}', '600').replace('{f}', 'jpg') }, tracks, total: chosen.length || total,
    note: !chosen.length && total > all.length ? 'Apple Music 的网页只给了前 ' + all.length + ' 首，这张歌单一共有 ' + total + ' 首，后面的没有导入' : undefined,
  })
}

// ---- Deezer：官方公开接口，能翻页 ----

// 歌名和歌手的写法跟着请求的语言走，不写语言时看服务器在哪个国家：在日本，Daft Punk 会变成ダフト・パンク。
// 所以按英文读，再按日文读一遍。日文名里有汉字或平假名的是日本歌手，用原来的写法；全是片假名的多半是译名，不用。
function nativeSongs(items, path, type, ctx) {
  try {
    const answer = items.length && ctx.deadlineMs - Date.now() > 2500 ? deezerAsk(path, type, ctx, 'ja') : {}
    return new Map((answer.data || [answer]).filter(item => item.id && /[\u3040-\u309f\u3400-\u9fff]/.test(text(item.artist && item.artist.name))).map(item => [item.id, item]))
  } catch (e) { return new Map() } // 只是少一种写法
}

function deezer({ type, id }, cursor, ctx) {
  const head = deezerAsk('/' + type + '/' + id + (type === 'track' ? '' : '?limit=1'), type, ctx)
  const singer = item => text(item && item.artist && item.artist.name)
  const song = (item, native, album) => {
    const shown = native.get(item.id) || item, other = shown === item ? '' : singer(item)
    return compact({
      title: text(shown.title), artists: [singer(shown)].filter(Boolean), aliases: other && other !== singer(shown) ? [other] : undefined,
      album: album || text(item.album && item.album.title), durationMs: Number(item.duration) * 1000 || undefined, isrc: item.isrc,
    })
  }
  if (type === 'track') return compact({ title: text(head.title), cover: head.album && { url: head.album.cover_xl }, tracks: [song(head, nativeSongs([head], '/track/' + id, type, ctx))], total: 1 })
  const start = Number(cursor) || 0
  const path = '/' + type + '/' + id + '/tracks?index=' + start + '&limit=' + DEEZER_PAGE, page = deezerAsk(path, type, ctx)
  // 少了这一页的歌或总数，或者说后面还有却给了空的，都是没有取到，不能当成到底了。
  const items = page.data, total = Number(page.total)
  if (!Array.isArray(items) || page.total === null || !(total >= 0) || !items.length && start < total) throw fail('unavailable', t('incomplete', 'Deezer 的回答缺了一部分，稍后再试'))
  const native = nativeSongs(items, path, type, ctx), end = start + items.length
  return compact({
    title: text(head.title) || 'Deezer 歌单', owner: text(head.creator && head.creator.name || head.artist && head.artist.name),
    cover: (head.picture_xl || head.cover_xl) && { url: head.picture_xl || head.cover_xl },
    tracks: items.filter(item => text(item.title)).map(item => song(item, native, type === 'album' ? text(head.title) : '')), total, next: items.length && end < total ? String(end) : undefined,
  })
}

// 出错时状态码也是 200，要看 error。
function deezerAsk(path, type, ctx, language = 'en') {
  const response = http.fetch('https://api.deezer.com' + path, { timeoutMs: timeout(ctx), headers: { 'Accept-Language': language } })
  let answer
  try { answer = JSON.parse(response.body) } catch (e) { answer = null }
  if (response.status !== 200 || !answer) throw fail('unavailable', t('bad_status', '{site} 没有正常回答（状态码 {status}）', { site: 'Deezer', status: response.status }))
  const code = answer.error && answer.error.code
  if (code === 800) throw gone('Deezer', type)
  if (code === 200) throw fail('forbidden', t('deezer_private', 'Deezer 说这张歌单没有公开，请先改成公开'))
  if (answer.error) throw fail('unavailable', t('bad_code', 'Deezer 没有正常回答（代码 {code}）', { code: code || '?' }))
  return answer
}
