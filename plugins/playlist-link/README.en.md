# Playlist importer

Brings public playlists from Spotify, Apple Music and Deezer into FYMS. FYMS needs plugin API 1.3 or later. If it won’t install, update FYMS first.

1. Share a playlist in one of these apps and copy the link.
2. In FYMS, go to Music → Playlists, select Import link and paste it.
3. FYMS reads the titles and artists, finds the same songs in the music sources you already have, and creates a new playlist.

| Site | What can be read | Note |
| --- | --- | --- |
| Spotify | Playlists, albums, songs | **Only the first 100 songs of a playlist can be read.** This is a Spotify limit. Split longer playlists in Spotify first and import them separately |
| Apple Music | Playlists, albums, songs | Very long playlists may be incomplete. You’re told how many songs there are and how many were read. Your own playlists have a public page only after you share them |
| Deezer | Playlists, albums, songs | No length limit |

- It only reads titles, artists, albums and lengths. It doesn’t play from these sites, so you need another music source, such as the YouTube Music plugin, the QQ Music plugin or local songs.
- Spotify lists artists in several spellings, so both 周杰倫 and Jay Chou can be used to find songs.
- How many songs are found depends on your FYMS version. The nightly from 2026-12-24 doesn’t yet treat Traditional and Simplified Chinese as the same name, so some Chinese and Japanese songs are missed. Later versions are much better. You can choose uncertain matches yourself after the import. Songs that weren’t found stay in the playlist and are added automatically once a source has them.
- Private playlists can’t be read. Make them public first.
- There is no sign-in and nothing to set up. If your server is in mainland China, set a proxy.
- It only connects to these three sites and only sends the playlist link and ID.

Spotify, Apple Music and Deezer are products of their respective companies. This plugin isn’t official and has no connection with them. Spotify and Apple Music are read from public web pages, so the plugin needs an update when those pages change.
