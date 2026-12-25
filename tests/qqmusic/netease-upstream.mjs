// 编出来的网易云音乐，字段照真实响应的写法。账号、编号、内容全是假的。
// 只用最基本的语法，这样也能整个放进 FYMS 的解释器里跑，核对返回格式。
export function fakeUpstream() {
  const ME = 9001, TOKEN = 'FAKE_MUSIC_U_' + '0'.repeat(80), VIP_UNTIL = 1893456000000
  const song = (id, more) => Object.assign({ id, name: '歌' + id, ar: [{ id: 11, name: '甲' }, { id: 0, name: '乙' }], al: { id: 21, name: '专辑', picUrl: 'http://p1.music.126.net/a.jpg' }, dt: 200000 + id, fee: 8, no: 2, cd: '01', publishTime: 1700000000000,
    sq: { size: 30000000, br: 900000 }, h: { size: 8000000, br: 320000 }, l: { size: 3000000, br: 128000 }, alia: [], tns: [] }, more || {})
  const old = id => ({ id, name: '歌' + id, artists: [{ id: 11, name: '甲' }], album: { id: 21, name: '专辑', picUrl: 'http://p1.music.126.net/a.jpg' }, duration: 200000, fee: 1, hMusic: { size: 8000000 }, lMusic: { size: 3000000 } })
  const file = (id, level, more) => Object.assign({ id, url: 'http://m701.music.126.net/x/' + id + '-' + level + '.mp3?vuutv=fake', br: 320000, size: 8000000, md5: 'abcdef0123456789', code: 200, expi: 1200, type: 'mp3', level, time: 200000, sr: 44100, peak: 1, gain: -8.5, freeTrialInfo: null }, more || {})
  const state = {
    token: TOKEN, scans: 0, liked: [1, 2, 3], albums: [21], artists: [11], writes: [], deleted: [],
    lists: [{ id: 100, name: '示例用户喜欢的音乐', creator: { userId: ME }, trackCount: 3 }, { id: 101, name: '自己的歌单', creator: { userId: ME }, trackCount: 1 }, { id: 102, name: '收藏的歌单', creator: { userId: 5 }, trackCount: 9 }],
  }
  const ok = data => Object.assign({ code: 200 }, data)
  const need = { code: 301, message: '需要登录' }
  const detail = id => ({ code: 200, songs: id === 404 ? [] : [song(id, id === 61 ? { fee: 1 } : id === 62 ? { fee: 4 } : {})], privileges: [{ id, st: id === 60 ? -100 : id === 63 ? -200 : 0 }] })
  // answer 返回 { body, cookies?, setCookie? }
  function answer(path, p, cookies) {
    const me = cookies.MUSIC_U === state.token, write = make => { if (!me) return need; state.writes.push([path, p]); return make() }
    switch (path) {
      case '/cloudsearch/pc': return ok({ result: p.type === 1 ? { songCount: 3, songs: [song(1), song(2)] } : p.type === 1006 ? { songCount: 1, songs: [song(1, { lyrics: ['第一句', '<b>命中</b>的一句'] })] }
        : p.type === 10 ? { albumCount: 1, albums: [{ id: 21, name: '专辑', artist: { id: 11, name: '甲' }, picUrl: 'http://p1.music.126.net/a.jpg', size: 10, type: 'EP/Single', publishTime: 1700000000000 }] } : p.type === 100 ? { artistCount: 1, artists: [{ id: 11, name: '甲', alias: ['别名'] }] } : { playlistCount: 0 } })
      case '/v3/song/detail': { const ids = JSON.parse(p.c).map(one => one.id); if (ids.length === 1) return detail(ids[0]); const known = ids.filter(id => id !== 404); return ok({ songs: known.map(id => song(id)).reverse(), privileges: ids.map(id => ({ id, st: id % 2 ? -100 : 0 })) }) }
      case '/song/enhance/player/url/v1': {
        const id = JSON.parse(p.ids)[0], level = p.level
        if ([60, 61, 62, 63, 404].includes(id)) return ok({ data: [{ id, url: null, code: 404 }] })
        if (id === 70) return ok({ data: [file(id, 'standard', { freeTrialInfo: { start: 60, end: 90 } })] })
        if (id === 71) return ok({ data: [file(id, level, { type: 'ncm' })] })
        if (id === 72 && (level === 'lossless' || level === 'hires')) return ok({ data: [file(id, level, { type: 'flac', br: 900000, md5: 'ffff0000' })] })
        return ok({ data: [file(id, level === 'standard' ? 'standard' : 'exhigh')] })
      }
      case '/song/lyric/v1': return ok(p.id === 5 ? { lrc: { lyric: '[00:00.000]纯音乐，请欣赏' } } : p.id === 6 ? { lrc: { lyric: '没有时间的歌词' } } : p.id === 7 ? {} : {
        lrc: { lyric: '{"t":0,"c":[{"tx":"作词: "}]}\n[00:01.00]第一句\n[00:02.00]第二句' }, tlyric: { lyric: '[00:01.00]\n[00:02.00]' }, romalrc: { lyric: '[00:01.00]di yi ju' },
        yrc: p.id === 8 ? { lyric: '{"t":0,"c":[{"tx":"作词: "}]}\n[1000,900](1000,300,0)第(1300,300,0)一(1600,300,0)句(笑)\n坏行' } : undefined })
      case '/v6/playlist/detail': {
        if (p.id === 404) return { code: 404 }
        if (p.id === 103 && !me) return { code: 401 }
        const mine = state.lists.find(one => one.id === p.id)
        return ok({ playlist: { id: p.id, name: mine ? mine.name : '示例歌单', creator: { userId: 5, nickname: '示例用户' }, trackCount: p.id === 100 ? state.liked.length : 250, trackIds: p.id === 100 ? state.liked.map(id => ({ id })) : Array.from({ length: 250 }, (_, i) => ({ id: i + 1000 })) } })
      }
      case '/v1/album/21': return ok({ album: { id: 21, name: '专辑', artists: [{ id: 11, name: '甲' }], size: 2, type: '专辑' }, songs: [song(1), song(2)] })
      case '/discovery/simiArtist': return me ? ok({ artists: [{ id: 12, name: '丙' }] }) : need
      case '/login/qrcode/unikey': return ok({ unikey: 'fake-key' })
      case '/login/qrcode/client/login': {
        if (p.key !== 'fake-key') return { code: 800 }
        state.scans++
        return state.scans === 1 ? { code: 801 } : state.scans === 2 ? { code: 802 } : { body: { code: 803 }, cookies: { MUSIC_U: state.token, __csrf: 'fakecsrf' }, setCookie: ['MUSIC_U=; Max-Age=0; Path=/old', 'MUSIC_U=' + state.token + '; Max-Age=1296000; Path=/; HTTPOnly', '__csrf=fakecsrf; Max-Age=1296010'] }
      }
      case '/w/nuser/account/get': return ok(me ? { account: { id: ME }, profile: { nickname: '示例用户', avatarUrl: 'http://p1.music.126.net/me.jpg' } } : { account: null, profile: null })
      case '/music-vip-membership/front/vip/info': return me ? ok({ data: { associator: { expireTime: VIP_UNTIL }, redplus: { expireTime: 0 }, musicPackage: null } }) : need
      case '/login/token/refresh': {
        if (!me) return need
        state.token = 'NEW_' + TOKEN
        return { body: { code: 200 }, cookies: { MUSIC_U: state.token, __csrf: 'newcsrf' }, setCookie: ['MUSIC_U=' + state.token + '; Expires=Tue, 01 Jan 2030 00:00:00 GMT; Path=/'] }
      }
      case '/v3/discovery/recommend/songs': return me ? ok({ data: { dailySongs: [song(31), song(32)] } }) : need
      case '/v1/radio/get': return me ? ok({ data: [old(41), old(42), old(43)] }) : need
      case '/user/playlist': return me ? ok({ more: false, playlist: state.lists.slice(p.offset, p.offset + p.limit) }) : need
      case '/song/like/get': return me ? ok({ ids: state.liked }) : need
      case '/album/sublist': return me ? ok({ count: state.albums.length, hasMore: false, data: state.albums.map(id => ({ id, name: '专辑' + id, artists: [{ id: 11, name: '甲' }] })) }) : need
      case '/artist/sublist': return me ? ok({ count: state.artists.length, hasMore: false, data: state.artists.map(id => ({ id, name: '歌手' + id })) }) : need
      case '/song/like': return write(() => { if (p.trackId === '66') return { code: 400, message: '喜欢失败' }; state.liked = state.liked.filter(id => String(id) !== p.trackId).concat(p.like === 'true' ? [Number(p.trackId)] : []); return ok({}) })
      case '/album/sub': case '/album/unsub': case '/artist/sub': case '/artist/unsub': case '/playlist/subscribe': case '/playlist/unsubscribe': return write(() => ok({}))
      case '/playlist/create': return write(() => { state.lists.splice(1, 0, { id: 110, name: p.name, creator: { userId: ME } }); return ok({ id: 110 }) })
      case '/playlist/remove': return write(() => ok({}))
      case '/playlist/manipulate/tracks': return write(() => p.trackIds === '[1]' && p.op === 'add' ? { code: 502, message: '歌单内歌曲重复' } : ok({}))
    }
    return undefined
  }
  const credential = { token: TOKEN, csrf: 'fakecsrf', uid: String(ME) }
  return { state, credential, answer: (path, param, cookies) => { const got = answer(path, param, cookies); return got && (got.body ? got : { body: got }) } }
}
