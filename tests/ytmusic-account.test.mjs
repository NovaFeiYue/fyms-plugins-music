import assert from 'node:assert/strict'
import test from 'node:test'
import { failure, load } from './host.mjs'

// 登录、账号里的内容、收藏和 256k。样例都是编的：网页的照 2026-12-24 的真实回答，电视 App 的照 2026-12-25 不登录时的真实回答。
const ID = n => String(n).padStart(11, 'v'), MINUTE = 60000, HOUR = 60 * MINUTE
const runs = (...parts) => ({ runs: parts.map(text => ({ text })) })
const state = value => ({ responseContext: { serviceTrackingParams: [{ service: 'GFEEDBACK', params: [{ key: 'logged_in', value }] }] } })
const row = n => ({ musicResponsiveListItemRenderer: { playlistItemData: { videoId: ID(n) }, flexColumns: [runs('歌' + n), runs('某人', ' • ', '3:00')].map(text => ({ musicResponsiveListItemFlexColumnRenderer: { text } })) } })
const card = (title, id, type) => ({ musicTwoRowItemRenderer: { title: runs(title), subtitle: runs('某人'), navigationEndpoint: { browseEndpoint: { browseId: id, browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_' + type } } } } } })
const tvSong = n => ({ tileRenderer: { contentType: 'TILE_CONTENT_TYPE_VIDEO', contentId: ID(n), onSelectCommand: { watchEndpoint: { videoId: ID(n) } },
  header: { tileHeaderRenderer: { thumbnail: { thumbnails: [{ url: 'https://i.ytimg.com/vi/' + ID(n) + '/hqdefault.jpg?x=1', width: 400 }] }, thumbnailOverlays: [{ thumbnailOverlayTimeStatusRenderer: { text: { simpleText: '4:03' } } }] } },
  metadata: { tileMetadataRenderer: { title: runs('歌' + n), lines: [{ lineRenderer: { items: [{ lineItemRenderer: { text: { simpleText: '某人' } } }] } }, { lineRenderer: { items: [{ lineItemRenderer: { text: { simpleText: '1B views' } } }] } }] } } } })
const tvList = (title, id, count) => ({ tileRenderer: { contentType: 'TILE_CONTENT_TYPE_PLAYLIST', onSelectCommand: { browseEndpoint: { browseId: 'VL' + id } }, header: { tileHeaderRenderer: {} },
  metadata: { tileMetadataRenderer: { title: { simpleText: title }, lines: [{ lineRenderer: { items: [{ lineItemRenderer: { text: { simpleText: '某人' } } }] } }, { lineRenderer: { items: [{ lineItemRenderer: { text: { simpleText: count } } }] } }] } } } })
const more = token => token ? { continuations: [{ nextContinuationData: { continuation: token } }] } : {}
const tvPage = (id, songs, token) => ({ contents: { tvBrowseRenderer: { content: { tvSurfaceContentRenderer: { content: { twoColumnRenderer: {
  leftColumn: { entityMetadataRenderer: { title: { simpleText: '我的私密歌单' }, bylines: [{ lineRenderer: { items: [{ lineItemRenderer: { text: { simpleText: '30 songs' } } }] } }] } },
  rightColumn: { playlistVideoListRenderer: { playlistId: id, contents: songs.map(tvSong), ...more(token) } } } } } } } } })
const listPage = (songs, token) => ({ ...state('1'), contents: { musicPlaylistShelfRenderer: { contents: [...songs.map(row), ...(token ? [{ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token } } } }] : [])] } } })
const menu = (value, premium) => value === '1' ? { ...state('1'), actions: [{ activeAccountHeaderRenderer: { accountName: runs('小明'), accountPhoto: { thumbnails: [{ url: 'https://yt3.ggpht.com/a' }] } } }, { icon: { iconType: 'SETTINGS' } }, premium ? {} : { icon: { iconType: 'UNLIMITED' } }] } : state('0')

const COOKIES = { SID: 'sid-value', SAPISID: 'sapisid-value', '__Secure-3PAPISID': 'papisid-value', '__Secure-3PSIDTS': 'ts-old', SIDCC: 'cc-old', LOGIN_INFO: 'info-value' }
const cookieLogin = more => ({ cookies: { ...COOKIES }, savedAt: Date.now(), refreshAfter: Date.now() + HOUR, ...more })
const tvLogin = more => ({ tv: { access: 'access-value', lasting: 'lasting-value', until: Date.now() + HOUR }, refreshAfter: Date.now() + HOUR, ...more })
const SOLVER = 'http://10.0.0.2:8001'

// open 按「身份 接口 编号」准备回答：不登录的没有前缀，Cookie 的是 my，电视 App 的是 tv。
function open(answers, options = {}) {
  const plugin = load('ytmusic', { hosts: ['10.0.0.2'], ...options, reply(request) {
    const at = new URL(request.url), name = at.pathname.replace('/youtubei/v1/', '')
    const who = request.headers.Cookie ? 'my ' : /^Bearer/.test(request.headers.Authorization || '') ? 'tv ' : ''
    if (who || request.headers.Authorization || name.startsWith('/o/oauth2/')) assert.equal(request.redirect, 'manual', name)
    if (at.host === 'music.youtube.com' || at.host === 'www.youtube.com') {
      if (who === 'my ') assert.match(request.headers.Authorization, /^SAPISIDHASH \d+_[0-9a-f]{40}( |$)/)
      if (who === 'tv ') assert.equal(request.json.context.client.clientName, 'TVHTML5', '手机登录的令牌只能用电视 App 的身份')
    } else assert.equal(who, '', 'Cookie 和令牌只能发给 YouTube')
    let got = answers[who + name + ((request.json || {}).browseId ? ':' + request.json.browseId : '')] ?? answers[who + name]
    if (name === '/videoplayback' && !got) got = { status: 206, body: 'x' }
    if (name === '/sw.js_data' && !got) return { body: ")]}'\n" + JSON.stringify([[null, null, [[[...Array(13).fill(null), 'visitor']]]]]) }
    if (typeof got === 'function') got = got(request)
    if (Array.isArray(got)) got = got.length > 1 ? got.shift() : got[0]
    return got && (got.status || got.cookies ? { body: {}, ...got } : { body: got })
  } })
  return plugin
}
const ctx = { account: { id: 'account-1', scope: 'site' } }
const songs = (plugin, node, more) => plugin.data('music.browse', { node, limit: 50, ...more }, ctx)

const tvSite = {
  '/tv': { status: 200, body: '<html><script id="base-js" src="/s/tv/app.js" nonce="x"></script>' },
  '/s/tv/app.js': { status: 200, body: 'a={clientId:"tv-app-id",b:"tv-app-key"}' },
  '/o/oauth2/device/code': { device_code: 'device-value', user_code: 'ABCD-EFGH', expires_in: 1800, interval: 5, verification_url: 'https://www.google.com/device' },
}

test('手机扫码：给出登录码，等确认，拿到令牌', () => {
  const plugin = open({ ...tvSite, '/o/oauth2/token': [{ status: 428, body: { error: 'authorization_pending' } }, { status: 428, body: { error: 'slow_down' } }, { access_token: 'a1', refresh_token: 'r1', expires_in: 3600 }],
    'tv account/accounts_list': { contents: [{ accountItem: { accountName: { simpleText: '别人' } } }, { accountItem: { accountName: { simpleText: '小明' }, isSelected: true } }] } })
  assert.equal(plugin.data('account.methods').items[0].kind, 'qrcode', '最省事的排前面')
  let step = plugin.data('account.start', { method: 'tv' })
  assert.deepEqual([step.step, step.qr.text, step.pollAfterMs], ['qrcode', 'https://www.google.com/device', 5000])
  assert.match(step.message, /google\.com\/device，输入 ABCD-EFGH$/)
  assert.ok(step.expiresAt > Date.now() + 29 * MINUTE)
  const first = plugin.data('account.poll', { state: step.state })
  assert.deepEqual([first.step, first.message, first.expiresAt], ['qrcode', step.message, step.expiresAt])
  const second = plugin.data('account.poll', { state: first.state })
  assert.equal(second.pollAfterMs, 10000, '对方嫌快就慢一点')
  step = plugin.data('account.poll', { state: second.state })
  // 令牌由插件写进凭据，名字要等带着它再问一次才有
  assert.equal(step.step, 'done')
  assert.deepEqual([step.credential.tv.access, step.credential.tv.lasting, step.profile.name], ['a1', 'r1', '小明'])
  assert.ok(step.credential.refreshAfter < Date.now() + 51 * MINUTE && step.credential.refreshAfter > Date.now() + 45 * MINUTE, '到期前十分钟换')
  assert.doesNotMatch(plugin.logs.join('\n'), /a1|r1|tv-app-key/)
})

test('手机扫码：取消、过期、换了写法', () => {
  const ending = token => open({ ...tvSite, '/o/oauth2/token': token }).data('account.poll', { state: JSON.stringify({ way: 'tv', code: 'x', wait: 5000 }) })
  assert.match(ending({ status: 403, body: { error: 'access_denied' } }).message, /取消/)
  assert.match(ending({ status: 400, body: { error: 'expired_token' } }).message, /过期/)
  assert.match(failure(() => open({ ...tvSite, '/s/tv/app.js': { status: 200, body: 'nothing' } }).data('account.start', { method: 'tv' })).message, /更新插件/)
  assert.equal(failure(() => ending({ status: 502, body: '' })).code, 'unavailable', '对方出错不算登录失败')
})

test('粘贴 Cookie：几种写法都认，只留登录用的，没登录的要说出来', () => {
  const line = Object.entries({ ...COOKIES, _ga: 'track', CONSENT: 'YES' }).map(([name, value]) => name + '=' + value).join('; ')
  const paste = (cookie, answer = menu('1', true)) => open({ 'my account/account_menu': answer }).data('account.poll', { state: '{"way":"cookie"}', input: { cookie } })
  for (const input of [line, 'Cookie: ' + line, `curl 'https://music.youtube.com/x' -H 'accept: */*' -b '${line}' --data-raw '{}'`, `curl 'https://music.youtube.com/x' \\\n  -H 'cookie: ${line}'`,
    '# Netscape HTTP Cookie File\n' + Object.entries(COOKIES).map(([name, value]) => (name === 'SID' ? '#HttpOnly_' : '') + ['.youtube.com', 'TRUE', '/', 'TRUE', '0', name, value].join('\t')).join('\r\n') + '\n.google.com\tTRUE\t/\tTRUE\t0\tSID\tother']) {
    const step = paste(input)
    assert.equal(step.step, 'done', input.slice(0, 40))
    assert.deepEqual(step.credential.cookies, COOKIES)
    assert.deepEqual([step.profile.name, step.profile.plan], ['小明', 'Premium'])
  }
  assert.equal(paste(line, menu('1', false)).profile.plan, undefined)
  assert.match(paste('_ga=1; x=2').message, /没有登录信息/)
  assert.match(paste(line, menu('0')).message, /没有登录/)
})

test('重新登录只合并同一账号、同一频道，无法核对时只保留新登录', () => {
  const scan = (identity, credential) => open({
    ...tvSite, '/o/oauth2/token': { access_token: 'a', refresh_token: 'r' },
    'tv account/accounts_list': { accountItem: { ...identity, isSelected: true } },
  }, { credential }).data('account.poll', { state: '{"way":"tv"}' }).credential
  const paste = (identity, credential) => {
    const answer = menu('1')
    Object.assign(answer.actions[0].activeAccountHeaderRenderer, identity)
    return open({ 'my account/account_menu': answer }, { credential }).data('account.poll', { state: '{"way":"cookie"}', input: { cookie: 'SAPISID=s1234' } }).credential
  }
  const one = { accountId: 'one', channelId: 'first' }
  for (const other of [one, {}, { ...one, channelId: 'second' }, { ...one, accountId: 'two' }, { accountId: 'one' }]) {
    assert.equal(!!paste(other, scan(one)).tv, one === other)
    assert.equal(!!scan(other, paste(one)).cookies, one === other)
  }
  const old = open({ 'my like/like': { status: 401 }, 'tv like/like': { responseContext: {} } }, { credential: { ...tvLogin(), ...cookieLogin() } })
  assert.equal(failure(() => old.data('music.favorite', { items: [{ ref: { type: 'track', id: ID(1) } }], on: true }, ctx)).code, 'auth_expired')
  assert.equal(old.requests.length, 1)
})

test('先核对 Cookie，再换令牌，登录请求不跟随跳转', () => {
  for (const status of [302, 502, 200]) {
    const plugin = open({ ...tvSite, 'my account/account_menu': { status, body: {} } }, { credential: { ...tvLogin(), ...cookieLogin(), identity: 'checked' } })
    assert.equal(failure(() => plugin.data('account.refresh', {}, ctx)).code, 'unavailable')
    assert.equal(plugin.requests.length, 1)
    assert.ok(plugin.requests[0].headers.Cookie)
  }
  const revoked = open({ '/o/oauth2/token': { status: 307, body: { access_token: 'new' } }, ...tvSite }, { credential: tvLogin() })
  assert.equal(failure(() => revoked.data('account.refresh', {}, ctx)).code, 'unavailable')
})

test('退出只在正文里发送要撤销的令牌，撤销失败要提示', () => {
  for (const status of [200, 308, 503]) {
    const plugin = open({ '/revoke': { status } }, { credential: tvLogin() })
    const logout = () => plugin.data('account.logout', {}, ctx)
    if (status === 200) logout()
    else assert.equal(failure(logout).code, 'unavailable')
    const [request] = plugin.requests
    assert.equal(request.url, 'https://oauth2.googleapis.com/revoke')
    assert.equal(request.redirect, 'manual')
    assert.equal(request.headers['Content-Type'], 'application/x-www-form-urlencoded')
    assert.equal(new URLSearchParams(request.body).get('token'), tvLogin().tv.lasting)
  }
})

test('续期：换令牌、看 Cookie 还在不在，一种失效时另一种照常', () => {
  const token = { access_token: 'a2', expires_in: 3600 }, gone = { status: 400, body: { error: 'invalid_grant' } }
  const both = { ...tvLogin(), ...cookieLogin(), identity: 'checked' }
  const refresh = (credential, answers) => open({ ...tvSite, ...answers }, { credential }).data('account.refresh', {}, ctx).credential
  const fine = refresh(both, { '/o/oauth2/token': token, 'my account/account_menu': { status: 200, body: menu('1'), cookies: { SIDCC: 'cc-new' } } })
  assert.deepEqual([fine.tv.access, fine.tv.lasting, fine.cookies.SIDCC, fine.lost], ['a2', 'lasting-value', 'cc-new', undefined])
  const half = refresh(both, { '/o/oauth2/token': token, 'my account/account_menu': menu('0') })
  assert.deepEqual([half.cookies, half.lost, half.tv.access], [undefined, ['cookies'], 'a2'])
  const status = open({ 'tv account/accounts_list': {} }, { credential: half }).data('account.status', {}, ctx)
  assert.equal(status.state, 'limited')
  assert.match(status.profile.plan, /Cookie 失效了，请重新粘贴/)
  const other = refresh(both, { '/o/oauth2/token': gone, 'my account/account_menu': menu('1') })
  assert.deepEqual([other.tv, other.lost], [undefined, ['tv']])
  for (const [credential, answers, code] of [
    [cookieLogin(), { 'my account/account_menu': menu('0') }, 'auth_required'], [cookieLogin(), { 'my account/account_menu': { status: 401 } }, 'auth_required'], [tvLogin(), { '/o/oauth2/token': gone }, 'auth_required'],
    [cookieLogin(), { 'my account/account_menu': { status: 503 } }, 'unavailable'], [cookieLogin(), { 'my account/account_menu': { status: 403 } }, 'unavailable'], [tvLogin(), { '/o/oauth2/token': { status: 503 } }, 'unavailable'], [tvLogin(), { '/o/oauth2/token': { status: 400, body: { error: 'invalid_client' } } }, 'unavailable'],
  ]) assert.equal(failure(() => refresh(credential, answers)).code, code)
})

test('账号里的内容：用 Cookie', () => {
  const plugin = open({
    'my browse:VLLM': listPage([1, 2], 'next=='), 'my browse': request => request.json.continuation ? { ...state('1'), onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: [row(3)] } }] } : { ...state('1'), continuationContents: { sectionListContinuation: { contents: [{ musicCarouselShelfRenderer: { contents: [card('后面', 'VLPL9', 'PLAYLIST')] } }] } } },
    'my browse:FEmusic_liked_playlists': { ...state('1'), contents: { gridRenderer: { items: [{ musicTwoRowItemRenderer: { title: runs('新建播放列表') } }, card('我赞过的音乐', 'VLLM', 'PLAYLIST'), card('跑步', 'VLPL1', 'PLAYLIST')] } } },
    'my browse:FEmusic_liked_albums': { ...state('1'), contents: { gridRenderer: { items: [card('专辑', 'MPREb_1', 'ALBUM')] } } },
    'my browse:FEmusic_home': { ...state('1'), contents: { sectionListRenderer: { contents: [{ musicCarouselShelfRenderer: { header: { musicCarouselShelfBasicHeaderRenderer: { title: runs('为你推荐') } }, contents: [card('混音', 'VLPL2', 'PLAYLIST')] } }], ...more('home==') } } },
  }, { credential: cookieLogin() })
  const liked = songs(plugin, 'my.liked')
  assert.deepEqual([liked.items.map(item => item.ref.id), liked.next], [[ID(1), ID(2)], 'my|next=='])
  assert.deepEqual(songs(plugin, 'my.liked', { cursor: liked.next }), { items: [songs(plugin, 'my.liked', { cursor: liked.next }).items[0]] })
  assert.deepEqual(songs(plugin, 'my.playlists').items.map(item => item.ref.id), ['PL1'], '喜欢的歌有单独的入口')
  assert.deepEqual(songs(plugin, 'my.albums').items.map(item => item.ref.id), ['MPREb_1'])
  assert.deepEqual(songs(plugin, 'my.daily').sections.map(one => one.title), ['为你推荐', '推荐'])
})

test('账号里的内容：用手机登录', () => {
  let page = 0
  const radio = { contents: { playlistPanelRenderer: { contents: [7, 8].map(n => ({ playlistPanelVideoRenderer: { videoId: ID(n), title: runs('歌' + n), longBylineText: runs('某人') } })) } } }
  const plugin = open({
    'tv browse:VLLM': tvPage('LM', [1, 2], 't1'), 'tv browse': request => { page++; return { continuationContents: { playlistVideoListContinuation: { contents: [tvSong(10 + page)], ...more(page < 9 ? 't' + (page + 1) : '') } } } }, next: radio,
    'tv browse:FEmusic_liked_playlists': { contents: { tabs: [{ tabRenderer: { content: {} } }, { tabRenderer: { selected: true, content: { gridRenderer: { items: [tvList('喜欢', 'LM', '9 songs'), tvList('跑步', 'PL1', '1,234 songs')] } } } }] } },
  }, { credential: tvLogin() })
  const liked = songs(plugin, 'my.liked')
  assert.deepEqual([liked.items.length, liked.next], [7, 'tv|t6'], '一次读六页')
  assert.deepEqual([liked.items[0].title, liked.items[0].artists, liked.items[0].durationMs, liked.items[0].cover.url], ['歌1', [{ name: '某人' }], 243000, 'https://i.ytimg.com/vi/' + ID(1) + '/hqdefault.jpg'])
  assert.equal(songs(plugin, 'my.liked', { cursor: 'tv|t6' }).next, undefined)
  assert.deepEqual(songs(plugin, 'my.playlists').items.map(item => [item.ref.id, item.trackCount, item.owner]), [['PL1', 1234, '某人']])
  assert.match(songs(plugin, 'my.daily').sections[0].title, /^和《歌1》相似$/)
  assert.deepEqual(songs(plugin, 'my.radio').items.map(item => item.ref.id), [ID(7), ID(8)])
})

test('私密歌单：公开的不带账号，看不到时才用账号，没登录的人看不到', () => {
  const playlist = (plugin, cursor) => plugin.data('music.children', { ref: { type: 'playlist', id: 'PLmine' }, relation: 'tracks', limit: 50, cursor }, ctx)
  const open1 = open({ 'browse:VLPLmine': listPage([1]) }, { credential: { ...cookieLogin(), ...tvLogin() } })
  assert.equal(playlist(open1).items.length, 1)
  assert.equal(open1.requests.length, 1)
  assert.equal(playlist(open({ 'browse:VLPLmine': {}, 'my browse:VLPLmine': listPage([1], 'n') }, { credential: cookieLogin() })).next, 'my|n')
  const phone = open({ 'browse:VLPLmine': {}, 'tv browse:VLPLmine': tvPage('PLmine', [1, 2]) }, { credential: tvLogin() })
  assert.equal(playlist(phone).items.length, 2)
  const detail = phone.data('music.get', { ref: { type: 'playlist', id: 'PLmine' } }, ctx)
  assert.deepEqual([detail.title, detail.trackCount], ['我的私密歌单', 30])
  assert.equal(failure(() => playlist(open({ 'browse:VLPLmine': {} }))).code, 'forbidden')
  assert.equal(failure(() => playlist(open({}), 'my|n')).code, 'auth_required')
})

test('登录失效时：账号里的内容报出来，让 FYMS 去检查；有手机登录就接着用', () => {
  const dead = { 'my browse:VLLM': { ...listPage([1]), ...state('0') } }
  assert.equal(failure(() => songs(open(dead, { credential: cookieLogin() }), 'my.liked')).code, 'auth_expired')
  assert.equal(failure(() => songs(open({ 'my browse': state('0') }, { credential: cookieLogin() }), 'my.playlists')).code, 'auth_expired')
  assert.equal(failure(() => songs(open({ 'tv browse:VLLM': { status: 401 } }, { credential: tvLogin() }), 'my.liked')).code, 'auth_expired')
  assert.equal(songs(open({ ...dead, 'tv browse:VLLM': tvPage('LM', [5]) }, { credential: { ...tvLogin(), ...cookieLogin(), identity: 'checked' } }), 'my.liked').items[0].ref.id, ID(5))
  assert.equal(failure(() => songs(open({}), 'my.playlists')).code, 'auth_required')
})

test('收藏：歌、歌单、歌手、专辑各用各的写法，来不及的留到下一次', () => {
  const ok = { responseContext: {} }
  const plugin = open({ 'tv like/like': ok, 'tv like/removelike': ok, 'tv subscription/subscribe': ok, 'browse:MPREb_1': { x: { playlistId: 'OLAK5uy_abc' } } }, { credential: tvLogin() })
  const save = (items, on, more) => plugin.data('music.favorite', { items: items.map(([type, id]) => ({ ref: { type, id } })), on }, { ...ctx, ...more })
  assert.deepEqual(save([['track', ID(1)], ['playlist', 'PL1'], ['album', 'MPREb_1'], ['artist', 'UC1']], true), { done: [ID(1), 'PL1', 'MPREb_1', 'UC1'], failed: [] })
  const sent = plugin.requests.filter(request => request.headers.Authorization).map(({ json: { context, ...body } }) => body)
  assert.deepEqual(sent, [{ target: { videoId: ID(1) } }, { target: { playlistId: 'PL1' } }, { target: { playlistId: 'OLAK5uy_abc' } }, { channelIds: ['UC1'] }])
  save([['track', ID(1)]], false)
  assert.match(plugin.requests.at(-1).url, /like\/removelike/)
  const late = save([['track', ID(1)], ['track', ID(2)]], true, { deadlineMs: Date.now() + 1500 })
  assert.deepEqual([late.done, late.failed[0].later], [[ID(1)], true])
  const busy = open({ 'tv like/like': [ok, { status: 429 }] }, { credential: tvLogin() }).data('music.favorite', { items: [1, 2, 3].map(n => ({ ref: { type: 'track', id: ID(n) } })), on: true }, ctx)
  assert.deepEqual([busy.done, busy.failed.map(item => item.later), busy.retryAfterMs > 0], [[ID(1)], [true, true], true])
})

test('收藏结果不明或歌单缺续页时不能当成成功', () => {
  const plugin = open({ 'tv like/like': {} }, { credential: tvLogin() })
  assert.equal(failure(() => plugin.data('music.favorite', { items: [{ ref: { type: 'track', id: ID(1) } }], on: true }, ctx)).code, 'unavailable')
  assert.equal(plugin.requests.length, 1)
  const page = listPage([1], 'more')
  delete page.contents.musicPlaylistShelfRenderer.contents[1].continuationItemRenderer.continuationEndpoint
  assert.equal(failure(() => songs(open({ 'my browse:VLLM': page }, { credential: cookieLogin() }), 'my.liked')).code, 'unavailable')
  const tv = tvPage('LM', [1])
  const box = open({ 'tv browse:VLLM': tv, 'tv browse': { continuationContents: { playlistVideoListContinuation: {} } } }, { credential: tvLogin() })
  assert.equal(failure(() => songs(box, 'my.liked', { cursor: 'tv|more' })).code, 'unavailable')
})

test('查有没有收藏：说得清才答', () => {
  const button = status => ({ likeButtonRenderer: { target: { videoId: ID(1) }, likeStatus: status } })
  const check = answer => open({ 'tv next': answer }, { credential: tvLogin() }).data('music.isFavorite', { items: [{ ref: { type: 'track', id: ID(1) } }] }, ctx).ids
  assert.deepEqual([check(button('LIKE')), check(button('INDIFFERENT'))], [[ID(1)], []])
  assert.equal(failure(() => check({})).code, 'unavailable')
})

// ---- 256k ----

const MEDIA = 'https://rr1---sn-x.googlevideo.com/videoplayback'
const locked = (itag, more) => ({ itag, contentLength: '9000', approxDurationMs: '270000', averageBitrate: itag === 141 ? 256000 : 129000, signatureCipher: 's=' + encodeURIComponent('SIG=') + '&sp=sig&url=' + encodeURIComponent(MEDIA + '?itag=' + itag + '&n=LOCK&x=1'), ...more })
const signedPlay = (...formats) => ({ ...state('1'), playabilityStatus: { status: 'OK' }, videoDetails: { musicVideoType: 'MUSIC_VIDEO_TYPE_ATV' }, streamingData: { expiresInSeconds: '21540', adaptiveFormats: formats } })
const plain = { playabilityStatus: { status: 'OK' }, streamingData: { expiresInSeconds: '21540', adaptiveFormats: [{ itag: 140, url: MEDIA + '?itag=140', contentLength: '1000' }] } }
const service = { '/iframe_api': { status: 200, body: 'x="https:\\/\\/www.youtube.com\\/s\\/player\\/e03ac44d\\/www-widgetapi.js"' }, '/get_sts': { sts: '20802' }, '/decrypt_signature': { decrypted_signature: 'OPEN+', decrypted_n_sig: 'FREE' } }
const premium = (answers, options) => open({ ...service, player: plain, 'my player': signedPlay(locked(141), locked(140)), ...answers }, { credential: cookieLogin(), config: { solver: SOLVER + '/', solver_token: 'pass' }, ...options })
const play = (plugin, more) => plugin.data('music.resolve', { ref: { type: 'track', id: ID(1) }, tier: 'lossless', ...more }, ctx)
const keys = got => got.variants.map(item => item.key)

test('256k：用账号要地址，解算服务解开，结尾也取得到才给', () => {
  const plugin = premium(), got = play(plugin)
  assert.deepEqual([keys(got), got.variants[0].tier, got.variants[0].media.bitrate], [['aac_256'], 'high', 256000])
  assert.equal(got.variants[0].url, MEDIA + '?itag=141&n=FREE&x=1&sig=OPEN%2B&range=0-8999')
  assert.deepEqual(plugin.requests.find(request => request.url.includes('decrypt')).json, { player_url: 'https://www.youtube.com/s/player/e03ac44d/player_ias.vflset/en_US/base.js', encrypted_signature: 'SIG=', n_param: 'LOCK' })
  assert.equal(plugin.requests.find(request => request.url.includes('decrypt')).headers.Authorization, 'pass')
  assert.equal(plugin.requests.find(request => request.headers.Cookie).json.playbackContext.contentPlaybackContext.signatureTimestamp, 20802)
  assert.match(plugin.requests.at(-1).url, /&range=8000-8999$/)
  play(plugin)
  assert.equal(plugin.requests.filter(request => request.url.includes('get_sts')).length, 1, '播放器版本记着')
})

test('256k：没登录、没填解算服务、只要普通音质时，和以前一样', () => {
  for (const [options, more] of [[{ credential: null }], [{ config: {} }], [{ credential: tvLogin() }], [{}, { tier: 'standard' }], [{}, { tier: 'low' }]]) {
    const plugin = premium({}, options)
    assert.deepEqual(keys(play(plugin, more)), ['aac_128'])
    assert.ok(plugin.requests.every(request => !request.headers.Cookie && !request.url.startsWith(SOLVER)))
  }
})

test('256k：哪一步不行都照不登录的方式放，并歇一阵', () => {
  const refuse = (reason, status = 'UNPLAYABLE') => ({ ...state('1'), playabilityStatus: { status, reason } })
  for (const [answers, rests] of [
    [{ '/get_sts': { status: 500 } }, true], [{ '/decrypt_signature': { status: 401 } }, true], [{ '/decrypt_signature': { decrypted_signature: '', decrypted_n_sig: '' } }, true], [{ '/iframe_api': { status: 200, body: '' } }, true],
    [{ 'my player': { ...signedPlay(locked(141)), ...state('0') } }, true], [{ 'my player': { status: 401 } }, true], [{ '/videoplayback': { status: 403, body: '' } }, true], [{ 'my player': refuse('x') }, false],
  ]) {
    const plugin = premium(answers)
    assert.deepEqual(keys(play(plugin)), ['aac_128'], JSON.stringify(answers))
    const before = plugin.requests.length
    play(plugin)
    if (rests) assert.ok(plugin.requests.slice(before).every(request => !request.headers.Cookie && !request.url.startsWith(SOLVER)), '歇着时不再问：' + JSON.stringify(answers))
  }
  const plugin = premium()
  assert.deepEqual(keys(play(plugin, { exclude: ['aac_256'] })), ['aac_128'], '下不来时换普通的')
})

test('256k：没有会员的账号不每首都问', () => {
  const plugin = premium({ 'my player': signedPlay(locked(140)) })
  play(plugin); play(plugin)
  assert.equal(plugin.requests.filter(request => request.headers.Cookie).length, 1)
})

test('不登录放不了的，用账号放', () => {
  const age = { playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm your age' } }, bot = { playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you’re not a bot' } }
  for (const player of [age, bot]) assert.deepEqual(keys(play(premium({ player, 'my player': signedPlay(locked(140), locked(251)) }))), ['aac_128'])
  assert.equal(play(premium({ player: age }, { credential: null })).denied.reason, 'account')
  assert.match(failure(() => play(premium({ player: bot, 'my player': state('0') }))).message, /拦住了这台服务器/)
})

test('对方换了 Cookie 就交给 FYMS 存；不要紧的一小时存一次；结果里别处没有它', () => {
  const answer = cookies => ({ 'my browse:VLLM': { status: 200, body: listPage([1]), cookies } })
  const ask = (cookies, credential = cookieLogin()) => open(answer(cookies), { credential }).run('music.browse', { node: 'my.liked', limit: 50 }, ctx)
  const got = ask({ '__Secure-3PSIDTS': 'ts-new', SIDCC: 'cc-new', other: 'x' })
  assert.deepEqual(got.credential.cookies, { ...COOKIES, '__Secure-3PSIDTS': 'ts-new', SIDCC: 'cc-new' })
  assert.doesNotMatch(JSON.stringify(got.data), /ts-new|sid-value/)
  assert.equal(ask({ SIDCC: 'cc-new' }).credential, undefined)
  const plugin = open(answer({ '__Secure-3PSIDTS': 'ts-new' }), { credential: cookieLogin() })
  songs(plugin, 'my.liked')
  assert.deepEqual(plugin.logs, ['YouTube 换了 Cookie：__Secure-3PSIDTS'], '日志里只有名字')
  assert.equal(ask({ SIDCC: 'cc-new' }, cookieLogin({ savedAt: Date.now() - 2 * HOUR })).credential.cookies.SIDCC, 'cc-new')
  assert.equal(ask({}).credential, undefined)
  assert.equal(failure(() => ask({ LOGIN_INFO: '' })).code, 'auth_expired', '对方清掉登录就是失效了，不能存')
})

test('测试连接：说清楚 256k 能不能用、为什么', () => {
  const search = { contents: { musicShelfRenderer: { contents: [row(1)] } } }
  const say = (answers, options) => premium({ search, ...answers }, options).run('test', {}, ctx).data.message
  assert.equal(say(), '能搜索，也能播放。256k 可以用')
  assert.equal(say({}, { credential: null }), '能搜索，也能播放')
  assert.match(say({}, { credential: tvLogin() }), /再用「粘贴 Cookie」登录一次/)
  assert.match(say({}, { config: {} }), /填「解算服务」/)
  assert.match(say({ 'my player': signedPlay(locked(140)) }), /没有 Premium 会员/)
  assert.match(say({ '/get_sts': { status: 500 } }), /解算服务没有正常回答/)
  assert.match(say({ player: { playabilityStatus: { status: 'UNPLAYABLE', reason: 'not a bot' } } }), /不登录放不了，用账号能放。256k 可以用/)
})
