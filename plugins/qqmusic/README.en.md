# QQ Music

Listen to QQ Music in FYMS: search, charts, playlists, artists, radio, lyrics, and the favorites in your own account.

## Read this first

- **Sign in with your own QQ Music account.** You can search and browse without signing in, but only free songs play in full; members-only songs are previews.
- **If the server is outside mainland China, most songs are previews unless you sign in**, and lists can’t show which songs need a membership. After signing in, playback follows the account’s membership.
- **FYMS must be a version with Music (plugin interface 1.2 or later).** If you see “Music” under “Libraries” in the admin area, you have it. If the plugin won’t install, update FYMS first.
- After signing in, only admins can use it by default. To let other users listen, turn on “Show to viewers” in Libraries → Music → Music sources.

## What it can do

- Search songs, artists, albums and playlists, or find a song by a line of its lyrics. Trending searches and suggestions are included.
- Browse charts (including past issues), playlists, new songs, new albums, artists and radio, and listen to similar songs.
- Word-by-word lyrics with translations and romanization.
- The best available quality is picked automatically: lossless FLAC, OGG 640k, MP3 320k, and so on down to 48k. If one isn’t available, the next is used.
- Paste a QQ Music playlist, album or song link to open it directly.
- Watch music videos. See “Music videos” below.
- When signed in: liked songs, your playlists, saved albums, followed artists and personal picks. You can add favorites, create playlists, and add or remove songs.

## Sign in

Sign in under System → Plugins → QQ Music → Settings. Each configuration signs in to one account. To use several accounts, add more configurations.

| Method | Details |
| --- | --- |
| QQ Music app | Scan with the QQ Music app on your phone. You sign in to whichever account the app uses. Needs plugin interface 1.5; older FYMS versions don’t show it. The full sign-in hasn’t been tried with a real phone yet |
| QQ, WeChat | Scan with whichever one you normally use to sign in to QQ Music |
| Paste credential | The cookie from the signed-in website (it must contain `uin` and `qm_keyst`), or credential JSON exported from another tool. Credentials are exported together with device info, so enter that too |

Sign-in details are stored encrypted in FYMS. They expire after three days, and FYMS renews them automatically before that. A cookie without refresh details can’t be renewed, so you’ll need to sign in again when it expires.

Liked songs, playlists and personal picks from the account are hidden by default. In Libraries → Music → Music sources, open QQ Music, choose “Admins only” or “Everyone” under Account content → Visible to, and save.

## Quality and membership

What you can listen to depends on the account:

- Accounts with a membership can play members-only songs, up to lossless. Master quality and Dolby Atmos aren’t available.
- If a song needs a membership or a separate purchase and the account doesn’t have it, the official preview plays if there is one, marked as a preview.

The FYMS server downloads songs and passes them to the player, because QQ Music’s playback addresses contain account information and can’t be given to the player directly.

## Music videos

This needs a FYMS version with music videos (plugin interface 1.4). Off by default. In Libraries → Music → Music sources, open QQ Music, choose a resolution under Playback → Music videos, and save. Songs and artists with music videos then show a link.

- Up to 720p. Some videos only come in lower resolutions.
- **If the server is outside mainland China, signing in is recommended.** Without it, many videos can’t be played because of copyright restrictions, and song lists can’t show which songs have a video.
- Videos pass through the FYMS server. A 720p video is about 50 MB.

## Changes to the account

Adding favorites, creating playlists, and adding or removing songs really do change the QQ Music account, and only happen when an admin does them. To sync favorites, first turn on “Sync administrator favorites” on the QQ Music details page and save. Other users’ favorites and playlists are only stored in FYMS and are never written to the account.

## FAQ

**Search says “Song search is limited for now”**: without signing in, QQ Music strictly limits how often you can search for songs. It recovers in a few minutes and doesn’t affect playback, browsing, or searching for artists, albums and playlists. After you sign in, searches use the account and work much better.

**A song doesn’t show up or says it’s restricted by copyright**: some songs are only available in certain regions. You can set a separate proxy for this configuration.

## Notes

This plugin contacts QQ Music and the websites used to sign in with QQ and WeChat, and sends search terms, song IDs and your sign-in details. It doesn’t send file paths or FYMS user information.

QQ Music is a product of Tencent Music Entertainment Group. This plugin isn’t official and isn’t affiliated with it. It doesn’t use a public API, so it may stop working if QQ Music changes its interface. Follow its terms of use.

For where the code and constants come from, see [NOTICE.md](https://github.com/NovaFeiYue/fyms-plugins-music/blob/main/plugins/qqmusic/NOTICE.md).
