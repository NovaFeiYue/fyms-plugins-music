# Kugou Music

Listen to Kugou Music in FYMS: search, charts, playlists, artists, radio, lyrics, and the favorites in your own account.

> **This is a beta version.**
> - **Tested with the real service**: search, charts, playlists, lyrics and playback without signing in. For Kugou Concept: getting a QR code, waiting for a scan, QR code expiry and search without signing in.
> - **Not yet tested with a real member account**: signing in, automatic renewal, members-only songs, lossless and Hi-Res (the parts that need an account), and account favorites and playlists. Some of these may need fixes before they work well.
> - If something goes wrong, tell us what you saw [here](https://github.com/NovaFeiYue/fyms-plugins-music/issues). **Don’t post cookies or sign-in details.**

## Read this first

- **It works without signing in.** Free songs play in full, some of them lossless; members-only songs are previews of about a minute. It also works when the server is outside mainland China.
- **To listen to members-only songs, sign in with your own Kugou Music account.** What you can listen to depends on the account’s membership.
- **FYMS must be a version with Music (plugin interface 1.2 or later).** If you see “Music” under “Libraries” in the admin area, you have it. If the plugin won’t install, update FYMS first.
- After installation, only admins can use it by default. To let other users listen, turn on “Show to viewers” in Libraries → Music → Music sources.

## What it can do

- Search songs, artists, albums and playlists, or find a song by a line of its lyrics. Trending searches and suggestions are included.
- Browse charts (including past issues), playlists, new songs, new albums, artists and radio, and see other versions of a song.
- Word-by-word lyrics with translations and romanization.
- Paste a Kugou Music playlist, album, artist, song or chart link to open it directly.
- When signed in: liked songs, account playlists, followed artists and daily picks. You can add favorites, create playlists, and add or remove songs.

Similar songs and similar artists aren’t available: without signing in, Kugou’s recommendations return random songs.

## Sign in

Sign in under System → Plugins → Kugou Music → Settings. Each configuration signs in to one account.

| Method | Details |
| --- | --- |
| Kugou Music | The default. Scan with the Kugou Music app. Existing accounts don’t need to sign in again |
| Kugou Concept | Scan with the Kugou Concept app (酷狗概念版) and confirm. Choose this if you bought Concept VIP |
| Paste credential | Only for the regular Kugou Music app. Paste a cookie or JSON that contains `token` and `userid` |

**Check the app’s name first.** Some people call [Kugou Concept (酷狗概念版)](https://app.mi.com/details?id=com.kugou.android.lite) the “light version”. [Kugou Free (酷狗免费版)](https://app.mi.com/details?id=com.kugou.android.elder) is a different app. It was formerly Kugou’s large-text edition and shares membership with 酷狗畅听版 on iOS. This plugin doesn’t support it. “Listen for free” slogans don’t tell the two apps apart.

After signing in, the settings page shows the nickname, membership name and expiry date. Concept VIP and the regular app’s Luxury VIP are shown separately. If Concept membership details can’t be read for the moment, you’ll see “Membership unavailable”. If you used the wrong app, click “Sign in again” and choose the other one.

Sign-in details are stored encrypted in FYMS. Kugou Music renews automatically once a week. For Kugou Concept, sign-in and membership are only rechecked weekly; “Renew now” in the admin area also just rechecks and can’t extend the sign-in. Scan again when it expires.

## Quality

| Quality | Format |
| --- | --- |
| Hi-Res | FLAC, 24-bit |
| Lossless | FLAC, 16-bit |
| MP3 320k | MP3 |
| MP3 128k | MP3 |

Only files in regular formats are used. Viper master quality, Dolby Atmos and similar aren’t offered. Without signing in, free songs play at whatever quality Kugou makes available, mostly 128k, sometimes lossless.

The FYMS server downloads songs and passes them to the player.

To check quality, open this configuration in Libraries → Music → Music sources and click “Test playback”. Search for a song that needs a membership in the app and start with “Best (24-bit)”. Look at the actual quality shown under “Returned” and after clicking “Play”. Kugou Concept tries one quality after another, stops at the first full song, and lists only what was confirmed this time. A “Preview” doesn’t count as a full song. Some digital albums may need a separate purchase.

## Changes to the account

On the Kugou Music details page, Account content → Visible to is “Hidden” by default. You can also choose “Admins only” or “Everyone”.

Adding favorites, following artists, creating playlists, and adding or removing songs really do change the Kugou Music account, and only happen when an admin does them. To sync favorites, first turn on “Sync administrator favorites” on the details page and save. Other users’ favorites and playlists are only stored in FYMS and are never written to the account.

## FAQ

**“Couldn’t register a device with Kugou Music”**: before the first playback, the plugin asks Kugou for a device ID, which occasionally fails. Wait a minute and play again.

**“Isn’t responding to this kind of request for now”**: either there were too many requests and you’re temporarily limited, or the device ID is no longer valid. The plugin can’t tell which. Try again in a while. If it keeps happening, turn on “Register device again” under Settings → Advanced settings and proxy, and click “Save and test”. The ID is only changed this once.

## Notes

This plugin contacts the Kugou Music website and sends search terms, song IDs, a randomly generated device ID and your sign-in details. It doesn’t send file paths or FYMS user information.

Kugou Music is a product of Tencent Music Entertainment Group. This plugin isn’t official and isn’t affiliated with it. It doesn’t use a public API, so it may stop working if Kugou changes its interface. Follow its terms of use.

For where the code and constants come from, see [NOTICE.md](https://github.com/NovaFeiYue/fyms-plugins-music/blob/main/plugins/kugou/NOTICE.md).
