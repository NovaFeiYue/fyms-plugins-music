# Bilibili Music

Listen to videos from Bilibili’s music section in FYMS. It works as soon as it’s installed, with no sign-in. FYMS needs plugin API 1.3.

## Finding songs

- Search by song or performer. Songs are videos from the music section, and artists are the uploaders of those videos. Opening an uploader shows their music videos found by name and checked against their user ID. The list may not be complete.
- The home page shows popular music videos. The charts also include top songs, which play the matching music video if there is one, or otherwise the video linked by the chart, which may be an edit or a cover.
- Video titles written like “artist - song” or “artist《song》” are split into the two. If unsure, the original title is kept and the uploader is shown as the artist.

## Importing playlists

Go to Music → Playlists → Import link and paste one of these public links.

| Link | What is imported |
| --- | --- |
| A favorites folder in a user’s space, or a favorites playback page with an `ml` number | Its available videos. Removed ones are skipped |
| A series in a user’s space, including old `collectiondetail` links | Its videos in the same order as on the site |
| A video with a BV number | Each part becomes a song. For just one part, use a link with `?p=number` |

b23.tv short links that lead directly to these pages also work. A video in search results, favorites or a series plays its first part by default. For the full list of parts, import that video on its own or open a multi-part video under playlists in the search results.

## Playback

Only AAC audio available without signing in is used, in three levels: data saver, standard and high. The actual bitrate depends on the video. There is no premium quality, no lyrics and no account. Audio is relayed by FYMS and isn’t downloaded or stored by the plugin.

Bilibili sometimes limits requests. The affected feature then pauses, and you can try again after the time shown. Videos that are private, paid, need a sign-in or are limited by region may not play.

This plugin has no connection with Bilibili. Please follow the site’s terms of use and only play content you may use.
