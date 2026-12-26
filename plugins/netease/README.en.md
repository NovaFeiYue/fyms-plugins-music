# NetEase Cloud Music

Listen to NetEase Cloud Music in FYMS: search, charts, playlists, daily picks, lyrics, and the favorites in your own account.

> - On 2026-12-25 this was tested with a real member account and a mainland China proxy. Signing in and playing members-only songs both worked.
> - Lossless and Hi-Res, daily picks, account favorites and playlists, favorites sync, and long-term automatic renewal haven’t been confirmed separately yet.
> - If something goes wrong, tell us what you saw [here](https://github.com/NovaFeiYue/fyms-plugins-music/issues). **Don’t post cookies or sign-in details.**

## Read this first

- **If the server is outside mainland China, enter a mainland China proxy**, otherwise most songs won’t play. Without a proxy you can still search and view charts and lyrics. Enter it under “Proxy” in System → Plugins → NetEase Cloud Music → Settings. Lookups and song downloads both use it, and it only affects this configuration.
- **It works without signing in**, for free songs. Members-only songs need an account with a membership.
- **FYMS must be a version with Music (plugin interface 1.2 or later).** If you see “Music” under “Libraries” in the admin area, you have it. If the plugin won’t install, update FYMS first.
- **With this plugin you no longer need “NetEase playlist import”.** Its features are built in here, so uninstall it. If both are installed, playlist import uses the old one first and matches songs by title, which is slow and may find the wrong ones.

When you’re done, click “Test connection”. It tells you how many songs on the hot songs chart can’t be played from your region.

## What it can do

- Search songs, artists, albums and playlists, or find a song by a line of its lyrics. Trending searches and suggestions are included.
- Browse charts, playlists, new songs, new albums and artists, and listen to similar songs.
- Word-by-word lyrics with translations and romanization. Songs without word-by-word timing show regular lyrics.
- The best available quality is picked automatically: Hi-Res, lossless FLAC, MP3 320k, MP3 128k. If one isn’t available, the next is used.
- Paste a NetEase playlist, album, song or chart link to import it. `163cn.tv` short links shared from a phone work too.
- Watch music videos at up to 1080p. This needs a FYMS version with music videos (plugin interface 1.4). In Libraries → Music → Music sources, open NetEase Cloud Music, choose a resolution under Playback → Music videos, and save. Videos pass through the FYMS server; a 1080p video is about 100 MB. If the server is outside mainland China, some videos need a mainland China proxy, just like songs. Skipping ahead in a 1080p video may take a while; a lower resolution is much faster.
- When signed in: daily picks, personal radio, liked songs, account playlists, saved albums and followed artists. You can add favorites, create playlists, and add or remove songs.

## Sign in

Sign in under System → Plugins → NetEase Cloud Music → Settings. Each configuration signs in to one account. To use several accounts, add more configurations.

| Method | Details |
| --- | --- |
| Scan QR code | Scan with the NetEase Cloud Music app and confirm on your phone |
| Paste cookie | The cookie from the signed-in website. It must contain `MUSIC_U`. You can also paste just the value of `MUSIC_U` |

Sign-in details are stored encrypted in your own FYMS and are only sent to NetEase Cloud Music.

After signing in, only admins can use it by default. To let other users listen, turn on “Show to viewers” in Libraries → Music → Music sources. Daily picks, liked songs and account playlists are hidden by default. Open NetEase Cloud Music, choose “Admins only” or “Everyone” under Account content → Visible to, and save.

## Quality and membership

- What you can listen to depends on the account. Without a membership, members-only songs play the official preview if there is one, marked as a preview.
- Songs that must be bought separately, such as digital albums, only play with an account that has bought them.
- Only regular audio formats are played. Encrypted downloads aren’t decrypted.

## Import playlists

Share a playlist in NetEase Cloud Music, copy the link, then go to Music → Playlists in FYMS, click “Import link” and paste it.

Imported songs play from NetEase Cloud Music. If one can’t be played there, FYMS looks for the same song in your other sources, such as the QQ Music plugin or local songs.

Private playlists can only be read when signed in to an account that has access. When “Visible to” is set to “Admins only”, only admins can import them. With “Everyone” selected and “Show to viewers” turned on, other users can import them too.

## Changes to the account

Adding favorites, creating playlists, and adding or removing songs really do change the NetEase Cloud Music account, and only happen when an admin does them. To sync favorites, first turn on “Sync administrator favorites” on the NetEase Cloud Music details page and save. Other users’ favorites and playlists are only stored in FYMS and are never written to the account.

## Notes

This plugin contacts the NetEase Cloud Music website and sends search terms, song IDs and your sign-in details. It doesn’t send file paths or FYMS user information.

NetEase Cloud Music is a product of NetEase. This plugin isn’t official and isn’t affiliated with it. It doesn’t use a public API, so it may stop working if NetEase Cloud Music changes its interface. Follow its terms of use.

For where the code and constants come from, see [NOTICE.md](https://github.com/NovaFeiYue/fyms-plugins-music/blob/main/plugins/netease/NOTICE.md).
