# Soda Music

Listen to Soda Music in FYMS: search, charts, playlists, artists, albums and word-by-word lyrics. It works without signing in; with an account that has a membership, members-only songs play in full.

> - On 2026-12-25 this was tested with a real account. Signing in by QR code, the text message check after scanning, and playing members-only songs all worked.
> - **Not yet confirmed separately**: lossless, account content, favorites sync, how long automatic renewal keeps you signed in, signing in by phone number, and pasting a cookie.
> - If something goes wrong, tell us which message you saw [here](https://github.com/NovaFeiYue/fyms-plugins-music/issues). **Don’t post cookies, phone numbers or codes.**

## Read this first

- **Without signing in, most popular songs are previews of 30 to 60 seconds.** They need a membership. Of the first 22 songs on the hot songs chart in December 2026, only 3 played in full without signing in. Covers, adaptations, soundtracks and internet songs are free more often, and free songs play in full.
- **After signing in, what you can listen to depends on the account’s membership.** Some songs may need the higher SVIP level.
- If you have other music sources installed, FYMS first looks there for the full version of the same song and only plays the preview if none has it.
- **FYMS must be a version with Music (plugin interface 1.2 or later).** If you see “Music” under “Libraries” in the admin area, you have it. If the plugin won’t install, update FYMS first.
- After installation, only admins can use it by default. To let other users listen, turn on “Show to viewers” in Libraries → Music → Music sources.

## What it can do

- Search songs, artists and playlists, with suggestions.
- Browse the hot, new and Western songs charts and playlists, and see an artist’s songs and albums.
- Word-by-word lyrics, with translations where available.
- Paste a Soda Music song, album, artist or playlist link to open it directly.
- When signed in: liked songs, account playlists, saved albums and followed artists. Favorites can be synced to the account.

Album search and similar songs aren’t available yet. You can open albums from an artist or a song.

## Sign in

Click “Sign in” under System → Plugins → Soda Music → Settings. Each configuration signs in to one account. To use several accounts, add more configurations.

| Method | Details |
| --- | --- |
| Scan QR code (try this first) | Scan with the Soda Music or Douyin app and confirm on your phone. The QR code lasts 5 minutes. If a text message check follows, see below |
| Text message code | Enter the phone number linked to the account, then the code you receive. **Soda Music doesn’t always send the message**: in testing it kept answering “too many visits” to requests from a server. If it doesn’t arrive, scan a QR code. For a phone number that isn’t registered, it may create a new account |
| Paste cookie | Use this if a face scan or slider is required. The plugin doesn’t do these for you; sign in with the official app and copy the sign-in details from there |

Sign-in details are stored encrypted in your own FYMS and are only sent to Soda Music.

### Text message check after scanning

After you confirm on your phone, Soda Music sometimes asks for a text message check as well. The sign-in window shows which phone the message goes to (the middle digits are asterisks):

1. Click “Send code”. The message is only sent then.
2. Enter the code and click “Sign in”.

If it doesn’t arrive, click “Resend”, at most once a minute. Older FYMS versions (before plugin interface 1.7) don’t have these two buttons; entering `0` and clicking “Sign in” sends the message. Soda Music limits how many messages are sent. If one can’t be sent, its own explanation is shown and nothing is retried automatically. The phone number and code are only used for this sign-in; they aren’t logged or stored.

If Soda Music doesn’t offer a text message and only accepts a face scan or slider, the plugin can’t do it, because the result only goes to the official app. Use “Paste cookie” instead.

### How to get the cookie

Soda Music has no website to sign in to, so the cookie must come from the official desktop app. The locations below come from the documentation of other open source projects and haven’t been tried with this plugin yet.

1. On a Windows PC, install the official Soda Music app (汽水音乐) and sign in to the account with the membership. Complete any slider or text message check there.
2. Quit the app completely: right-click its icon in the system tray at the bottom right and choose “退出” (Quit). **Don’t click “退出登录” (Sign out)**, or the details you copy stop working too.
3. Press `Win+R`, paste `%AppData%\SodaMusic\Network` and press Enter. The folder contains a file named `Cookies`, without an extension. On a Mac it’s in `~/Library/Containers/com.soda.music/Data/Library/Application Support/SodaMusic/`.
4. Install the free [DB Browser for SQLite](https://sqlitebrowser.org), open the file with it, click “Browse Data” and choose the table `cookies`.
5. Find the row where `host_key` is `.qishui.com` and `name` is `sessionid`, and copy its `value`. It’s a string of letters and digits.
6. Back in FYMS, choose “Paste cookie” as the sign-in method, paste the value and click “Sign in”.

If you also copy the row where `name` is `sid_guard` and paste both as `sessionid=…; sid_guard=…`, FYMS can show when the sign-in expires. If `value` is empty, this version of the app encrypts it and this method doesn’t work.

**This text is equivalent to your account. Don’t send it to anyone.**

### Does the sign-in expire?

The plugin renews it automatically once a day, and also picks up new sign-in details whenever Soda Music issues them (needs FYMS with plugin interface 1.6 or later). If renewal fails and Soda Music says the sign-in has expired, the admin area asks you to sign in again. Until then playback continues as if not signed in: free songs play as usual and members-only songs are previews.

### Is the membership being used?

Click “Test connection” in Settings. It shows the membership name and expiry date, and actually requests a members-only song to tell you whether it plays in full and whether lossless is available.

## Quality

| Quality | Format | Membership needed? |
| --- | --- | --- |
| Hi-Res, lossless | FLAC | Yes, and Soda Music must offer a file in a regular format; see below |
| AAC 256k | M4A | Depends on the song |
| AAC 128k | M4A | Depends on the song |
| AAC 64k | M4A | Depends on the song |

**Only files in regular formats are used. Encrypted files are neither used nor decrypted.** Soda Music’s lossless files are encrypted in the official app. Whether the service this plugin uses offers regular ones after signing in hasn’t been verified yet. If not, AAC 256k plays automatically.

## Changes to the account

Open Soda Music in Libraries → Music → Music sources. Account content → Visible to is “Hidden” by default. You can also choose “Admins only” or “Everyone”.

Only favorites are written to the Soda Music account: adding and removing favorite songs, albums, artists and playlists. First turn on “Sync administrator favorites” and save. It’s off by default, and changes are only written when an admin changes a favorite. Other users’ favorites are only stored in FYMS.

## FAQ

**The original artist can’t be found**: Soda Music’s catalog differs from other services, and some artists aren’t in it.

**A playlist has fewer songs than it says**: songs that were removed aren’t returned.

**The playlists page is different every time**: Soda Music returns a random selection each time.

**Signed in, but members-only songs are still previews**: click “Test connection” and check the membership name. If the account is VIP, the song may need SVIP.

## Notes

This plugin contacts the websites of Soda Music and the Douyin Open Platform, and sends search terms, song IDs and a device ID; when signing in, also the phone number and code you enter; and after signing in, your sign-in details. It doesn’t send file paths or FYMS user information. The device ID is random until you sign in; clicking “Sign in” registers one with Soda Music.

Soda Music is a product of Douyin Group. This plugin isn’t official and isn’t affiliated with it. It doesn’t use a public API, so it may stop working if the service changes. Follow its terms of use and only use your own account.

For where the code and constants come from, see [NOTICE.md](https://github.com/NovaFeiYue/fyms-plugins-music/blob/main/plugins/qishui/NOTICE.md).
