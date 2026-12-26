# Audius

Play [Audius](https://audius.co) in FYMS: songs uploaded by independent artists, mostly electronic, hip-hop and remixes, all in full. **No sign-in needed and no regional limits.**

FYMS needs a version with Music (plugin API 1.2 or later). At first only administrators can use it. To let others listen, turn on Show to viewers under Libraries → Music → Music sources.

- Search songs, artists and playlists. Empty accounts without songs aren’t shown, as most of them are impostors.
- See what’s trending this week, this month and of all time, also by genre.
- Browse trending playlists and albums, and an artist’s songs, albums and similar artists.
- Find songs similar to a song.
- Paste an `audius.co` link to a song, playlist, album or artist to open it.

## Good to know

- **You won’t find mainstream songs here.** It’s good for discovering new music, not for importing playlists from elsewhere.
- A few songs have to be bought, or require following or tipping the artist. The plugin can’t play these and tells you why.
- There is only one quality, MP3. There are no lyrics.

It connects to `api.audius.co`, `creatornode.audius.co` and the Cloudflare storage where Audius keeps its files. It sends search terms and song IDs, never file paths or FYMS user information.

It uses the public Audius API. This plugin isn’t made by Audius.
