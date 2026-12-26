# YouTube Music

Listen to YouTube Music in FYMS: search, charts, artists, albums, playlists, radio, lyrics and playback. **It works without signing in.** Sign in if you want your own playlists and favorites, or 256k with a Premium membership.

## Read this first

- **Whether songs play depends on the network of the server FYMS runs on.** YouTube blocks some data center networks. When blocked, search, charts, playlists and lyrics still work, but songs don’t play. After installing, click “Test connection” first; it tells you separately whether lookups and playback work.
- **In mainland China you need a proxy.**
- **FYMS must be a version with Music (plugin interface 1.2 or later).** If the plugin won’t install, update FYMS first.
- After installation, only admins can use it by default. To let other users listen, turn on “Show to viewers” in Libraries → Music → Music sources.

## What it can do

- Search songs, artists, albums and playlists, with suggestions.
- Browse charts for each country, official playlists by mood and genre, and newly released albums.
- See all of an artist’s songs, albums, singles and similar artists.
- Start from any song and keep playing similar ones.
- Line-by-line lyrics. No translations or word-by-word timing.
- Paste a YouTube or YouTube Music song, playlist, album or artist link to open it directly.

When you search in Japanese, Korean or English, song titles and artists appear in their original spelling. Otherwise YouTube Music returns Japanese songs as “title - romanized title”.

After about 200 searches in a row, YouTube pauses search for a few minutes, which can happen when importing very long playlists. Playback and browsing continue meanwhile, and the import waits and carries on afterwards.

Quality is AAC 128k or Opus at about 135k, depending on what the player supports, plus a data-saving level. With a Premium membership you can get 256k; see below.

## Sign in (optional)

Click “Sign in” under System → Plugins → YouTube Music → Settings. You sign in for this configuration; listeners don’t need to sign in themselves. Account content is hidden by default. In Libraries → Music → Music sources, open YouTube Music, choose “Admins only” or “Everyone” under Account content → Visible to, and save.

| Method | What you get | How long it lasts |
| --- | --- | --- |
| **Scan with your phone** | Liked songs, your playlists, saved albums, followed artists, daily picks and personal picks. Favorites can be synced to the account | Until you remove it in your Google account |
| **Paste cookie** | All of the above, with daily picks replaced by what the YouTube Music home page offers you. Together with a “Decoding service”, also 256k and age-restricted songs | Unpredictable, from a few days to a few weeks |

- Both sign-ins are only kept if they can be confirmed as the same account and channel. Otherwise only the latest one is kept. If both were signed in with an older version, the cookie is used after updating; scan again when you need the phone sign-in.
- Scanning with your phone: scan the code to open google.com/device, sign in to Google and enter the code shown on the page. Google shows “YouTube on TV” as the app signing in. With a phone sign-in, followed artists without their own page don’t appear.
- To sync favorites to the account, turn on “Sync administrator favorites” on the YouTube Music details page and save.

**Getting the cookie**:

1. Sign in to music.youtube.com in a **private window in Firefox or Safari**. Cookies from Chrome often expire within hours.
2. Press F12 and open “Network”, click anything on the page and select a `browse` request.
3. Copy the whole `Cookie` line from the request headers and paste it into FYMS. A complete “Copy as cURL” command or the contents of cookies.txt also work.
4. **Close that window right away** without signing out. While it’s open, the browser replaces the cookie and the one you pasted stops working.

A cookie is equivalent to your signed-in account. Don’t send it to anyone. It’s stored encrypted in FYMS and only sent to YouTube.

## Listen in 256k

You need all three: a Premium membership, a sign-in by “Paste cookie”, and a “Decoding service”.

The addresses YouTube gives members are locked and have to be unlocked with its web player script. The script is 3 MB and changes every few days, too much to run inside FYMS, so you need to install a small separate service, [yt-cipher](https://github.com/kikkia/yt-cipher) (not made by FYMS). It uses about 300 MB of memory:

```yaml
services:
  yt-cipher:
    image: ghcr.io/kikkia/yt-cipher:master
    restart: unless-stopped
    environment:
      API_TOKEN: your-own-password
    ports:
      - "8001:8001"
```

1. In the plugin settings, enter `http://server-local-address:8001` under “Decoding service” and the password under “Advanced settings”.
2. For a local address, turn on “Allow local network access” under the plugin’s “Permissions”.
3. Click “Test connection”. If it says “256k works”, you’re done; otherwise it gives the reason.

Choose “High” or better as the quality when playing; the song info then shows AAC 256k. The decoding service only receives two pieces of text to decode and the script’s address. It doesn’t get your cookie and doesn’t know which song it is. It must also be able to reach YouTube. If this configuration uses a proxy, requests to the decoding service go through it too, so the proxy must be able to reach it.

If the service stops or is outdated, or the membership expires, songs play in normal quality. If 256k suddenly disappears, update its image first.

## Songs don’t play

| Message | What to do |
| --- | --- |
| YouTube Music blocks this server’s network | Set a proxy for this configuration in System → Plugins → YouTube Music → Settings and click “Test connection”. Proxies can be blocked too; try another one |
| A playback address was returned, but the file can’t be downloaded | The proxy’s exit address must be fixed. YouTube refuses if the address was requested from a different exit than the download |
| YouTube Music changed how playback works | Update the plugin. If it’s already the latest, wait for the next version. Search and browsing aren’t affected |
| Not available where the server is | Set a proxy in another region or use another source |
| Needs a YouTube sign-in | Usually an age restriction. It plays after you paste a cookie and enter a decoding service |

After being blocked, the plugin waits a few minutes before trying again, to avoid being blocked for longer. Clicking “Test connection” after changing the settings tries again right away.

## Region

“Region” in the settings affects recommendations, charts and new releases, not whether songs play.

## Notes

This plugin contacts YouTube and YouTube Music and sends search terms and song IDs, plus the account’s sign-in details after you sign in. Signing out of a phone sign-in asks Google to revoke access. If you entered a decoding service, it’s contacted too. File paths and FYMS user information are never sent.

YouTube Music is a product of Google. This plugin isn’t official and isn’t affiliated with it. It doesn’t use a public API, so it may stop working if YouTube changes. YouTube’s terms of service don’t allow getting audio outside its own player, and using your own account may get it restricted. Whether to use it is up to you. The plugin doesn’t use content protected by DRM.

For where the client identities and parameters come from, see [NOTICE.md](https://github.com/NovaFeiYue/fyms-plugins-music/blob/main/plugins/ytmusic/NOTICE.md).
